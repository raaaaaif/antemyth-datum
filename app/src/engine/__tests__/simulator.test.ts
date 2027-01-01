import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { unpackParcelsDataset, type RawParcelsJson } from '../dataLoader';
import { ASHBURN_NOVA_DIST_60HUD_KM, computeSmf28FloorRttMs } from '../fiber';
import { fnv1a32, formatSeedHex, mulberry32 } from '../prng';
import {
  buildOptimalStackForParcel,
  CUSTOMER_RFPS,
  runSimulation,
  solveParetoOptimal,
} from '../simulator';
import {
  DEFAULT_POD_STACK,
  evaluateRealityFlipBatch,
  underwriteParcel,
} from '../underwrite';

const parcelsPath = resolve(import.meta.dirname, '../../../public/data/parcels.json');
const rawJson = JSON.parse(readFileSync(parcelsPath, 'utf8')) as RawParcelsJson;
const dataset = unpackParcelsDataset(rawJson);
const allParcels = dataset.parcels;

describe('Fiber RTT, Real-Corridor Underwriting, Monte Carlo Determinism & Pareto Simulator', () => {
  it('unpacks all 5,482 real NY–NJ parcels cleanly with zero corrupt utility/jurisdiction codes', () => {
    expect(allParcels.length).toBe(5482);
    const nycCount = allParcels.filter((p) => p.jur === 'NYC').length;
    const njCount = allParcels.filter((p) => p.jur === 'NJ').length;
    const muniCount = allParcels.filter((p) => p.utility === 'MUNI').length;
    expect(nycCount).toBe(2956);
    expect(njCount).toBe(2526);
    expect(muniCount).toBe(1); // Park Ridge Municipal Electric edge case!

    // Underwrite the 1 MUNI parcel cleanly without throwing
    const muniParcel = allParcels.find((p) => p.utility === 'MUNI');
    expect(muniParcel).toBeDefined();
    if (muniParcel) {
      const report = underwriteParcel(muniParcel);
      expect(report.electrical.tariff.utility).toBe('MUNI');
      expect(report.electrical.tariff.allInUsdKwh).toBeGreaterThan(0.12);
      expect(report.ll97.effectiveAnnualCost2024Usd).toBe(0);
    }
  });

  it('reproduces SMF-28 physical RTT floor for Ashburn NoVA (~5.08 ms)', () => {
    const ashburnFloor = computeSmf28FloorRttMs(ASHBURN_NOVA_DIST_60HUD_KM);
    expect(ashburnFloor).toBeCloseTo(5.075, 2);
  });

  it('fnv1a32 + mulberry32 produces bit-identical P50/P90 Monte Carlo and 6-event SimResult across repeated runs', () => {
    const seedA = fnv1a32('ANTEMYTH-DET-TEST');
    const seedB = fnv1a32('ANTEMYTH-DET-TEST');
    expect(seedA).toBe(seedB);
    expect(formatSeedHex(seedA)).toMatch(/^#[0-9A-F]{8}$/);

    const rng1 = mulberry32(seedA);
    const rng2 = mulberry32(seedB);
    for (let i = 0; i < 50; i++) {
      expect(rng1()).toBe(rng2());
    }

    const nycLarge = allParcels.find((p) => p.jur === 'NYC' && p.bldgSf > 60000);
    expect(nycLarge).toBeDefined();
    if (!nycLarge) return;

    const rfp = CUSTOMER_RFPS['RFP-01'];
    const optimal = solveParetoOptimal(rfp, allParcels);
    const run1 = runSimulation(rfp, nycLarge, DEFAULT_POD_STACK, allParcels, optimal);
    const run2 = runSimulation(rfp, nycLarge, DEFAULT_POD_STACK, allParcels, optimal);

    expect(run1.seedHex).toBe(run2.seedHex);
    expect(run1.events).toHaveLength(6);
    expect(run1.monteCarlo.p50Days).toBe(run2.monteCarlo.p50Days);
    expect(run1.monteCarlo.p90Days).toBe(run2.monteCarlo.p90Days);
    expect(run1.monteCarlo.p99Days).toBe(run2.monteCarlo.p99Days);
    expect(run1.actualLiveDays).toBe(run2.actualLiveDays);
    expect(run1.netMargin5YrKwMo).toBe(run2.netMargin5YrKwMo);
    expect(run1.paretoEfficiencyPct).toBe(run2.paretoEfficiencyPct);
    expect(run1.grade).toBe(run2.grade);
  });

  it('Reality Flip eliminates substantial naive 4 W/sf paper MW across all 5,482 real parcels in < 50 ms', () => {
    const t0 = performance.now();
    const flip = evaluateRealityFlipBatch(allParcels, 400);
    const elapsedMs = performance.now() - t0;

    expect(flip.totalAudited).toBe(5482);
    expect(flip.naivePassCount).toBeGreaterThan(2000);
    expect(flip.realityClearedCount).toBeLessThan(flip.naivePassCount);
    expect(flip.paperMwEliminatedPct).toBeGreaterThan(25);
    expect(flip.paretoCount).toBeGreaterThan(10);
    expect(elapsedMs).toBeLessThan(50);
  });

  it('solveParetoOptimal finds feasible winners for all 4 RFPs across all 5,482 corridor parcels in < 50 ms each', () => {
    for (const rfp of Object.values(CUSTOMER_RFPS)) {
      const t0 = performance.now();
      const winner = solveParetoOptimal(rfp, allParcels);
      const elapsedMs = performance.now() - t0;

      expect(elapsedMs).toBeLessThan(50);
      expect(winner).not.toBeNull();
      if (!winner) continue;

      expect(winner.fiberRttMs).toBeLessThanOrEqual(rfp.maxLatencyMs);
      expect(winner.allInPowerUsdKwh).toBeLessThanOrEqual(rfp.maxAllInPowerUsdKwh);

      const winnerParcel = allParcels.find((p) => p.id === winner.parcelId);
      expect(winnerParcel).toBeDefined();
      if (!winnerParcel) continue;

      if (rfp.requiresZoneX) {
        expect(winnerParcel.sfha).toBe(false);
      }

      // Running the winner achieves A+ / A grade with 0 hard breaches
      const sim = runSimulation(rfp, winnerParcel, winner.stack, allParcels, winner);
      expect(sim.hardBreaches).toHaveLength(0);
      expect(['A+', 'A']).toContain(sim.grade);
      expect(sim.paretoEfficiencyPct).toBeGreaterThanOrEqual(95);
    }
  });

  it('enforces RFP-02 Flood & SNDA traps and RFP-04 illegal resale & Li-ion BESS traps with F grade + violated statutes', () => {
    const sfhaParcel = allParcels.find((p) => p.sfha && p.dist111EighthKm < 12);
    expect(sfhaParcel).toBeDefined();
    if (sfhaParcel) {
      const rfp2 = CUSTOMER_RFPS['RFP-02'];
      const badStack = {
        ...buildOptimalStackForParcel(rfp2, sfhaParcel, 75),
        snda: false,
      };
      const sim2 = runSimulation(rfp2, sfhaParcel, badStack, allParcels);
      expect(sim2.grade).toBe('F');
      expect(sim2.hardBreaches.length).toBeGreaterThan(0);
      expect(sim2.violatedStatutes.some((s) => s.includes('FEMA'))).toBe(true);
      const expectedSndaStatute = sfhaParcel.jur === 'NYC' ? 'RPAPL § 1311' : '2A:50-1';
      expect(sim2.violatedStatutes.some((s) => s.includes(expectedSndaStatute))).toBe(true);
    }

    const nycParcel = allParcels.find((p) => p.jur === 'NYC' && p.dist60HudKm < 8);
    expect(nycParcel).toBeDefined();
    if (nycParcel) {
      const rfp4 = CUSTOMER_RFPS['RFP-04'];
      const trapStack = {
        ...buildOptimalStackForParcel(rfp4, nycParcel, 55),
        ups: 'liion_bess' as const,
        cooling: 'evap_tower' as const,
        powerBilling: 'flat_markup' as const,
      };
      const sim4 = runSimulation(rfp4, nycParcel, trapStack, allParcels);
      expect(sim4.grade).toBe('F');
      expect(sim4.violatedStatutes.some((s) => s.includes('3616-07'))).toBe(true);
      expect(sim4.violatedStatutes.some((s) => s.includes('159'))).toBe(true);
      expect(sim4.violatedStatutes.some((s) => s.includes('Rider G'))).toBe(true);
    }
  });
});
