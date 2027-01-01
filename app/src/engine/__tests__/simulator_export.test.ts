import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  evaluateAtlasBatch,
  presetsToPodStack,
  type BatterySpecPreset,
  type CoolingSpecPreset,
  type PodCapacityOption,
} from '../../atlas/atlasModel';
import {
  buildLegalShieldChecklist,
  buildOriginationFilename,
  buildOriginationMarkdown,
  buildOriginationSchedule,
  buildPhysicalSiteWalkProtocol,
} from '../../atlas/exportPacket';
import {
  buildOptimalDiffArc,
  buildStarterSimStack,
  computeBidCurveLayout,
  pickNj4bParcelForRfp,
  pickNycExemptForRfp,
  pickTrapParcelForRfp,
} from '../../atlas/simHelpers';
import {
  decodeHashToAppState,
  encodeAppStateToHash,
  type UrlHashState,
} from '../../atlas/urlHash';
import {
  buildOptimalStackForParcel,
  computeThermalEnvelope,
  coolingTopologyToParams,
  CUSTOMER_RFPS,
  evaluateAcousticCompliance,
  evaluateFireUpsGate,
  evaluateFreezeLoop,
  evaluateLl77WaterGate,
  evaluateParcelThermalPhysical,
  evaluatePeakAcousticMitigation,
  evaluateStructuralSlab,
  runSimulation,
  solveParetoOptimal,
  underwriteParcel,
  unpackParcelsDataset,
  type GateStatus,
  type ProvenanceManifest,
  type RawParcelsJson,
  type RfpId,
} from '../index';

const parcelsPath = resolve(import.meta.dirname, '../../../public/data/parcels.json');
const provPath = resolve(import.meta.dirname, '../../../public/data/provenance.json');
const rawJson = JSON.parse(readFileSync(parcelsPath, 'utf8')) as RawParcelsJson;
const provenance = JSON.parse(readFileSync(provPath, 'utf8')) as ProvenanceManifest;
const allParcels = unpackParcelsDataset(rawJson).parcels;

describe('URL Hash Deep-Linking, Mode 2 Simulator, Export Packet & 131,568-Pair G2 Parity', () => {
  it('encodes and decodes Mode 2 & Mode 1 URL hashes deterministically and handles malformed hashes cleanly', () => {
    const simState: UrlHashState = {
      mode: 'simulator',
      theme: 'light',
      parcelId: '4004250005',
      viewMode: 'reality',
      atlasKw: 500,
      atlasCooling: 'dry_1000_w45',
      atlasBattery: 'vrla_68',
      rfpId: 'RFP-03',
      cooling: 'adiabatic_600',
      itClass: 'W45',
      battery: 'flywheel',
      tapTopology: 'upstream_2nd_ocpd',
      contract: 'sublease',
      lienWaiverUcc1: false,
      snda: true,
      ll97Strategy: 'antemyth_indemnity',
      ownerHasDecarbPlan: true,
      powerBilling: 'flat_markup',
      acousticPkg: false,
      bidDays: 118,
      showOptimalDiff: true,
      seedHex: '#8F4A2C10',
    };

    const encoded = encodeAppStateToHash(simState);
    expect(encoded.startsWith('#')).toBe(true);
    expect(encoded).toContain('mode=sim');
    expect(encoded).toContain('rfp=RFP-03');
    expect(encoded).toContain('parcel=4004250005');
    expect(encoded).toContain('bid=118');
    expect(encoded).toContain('theme=light');

    const decoded = decodeHashToAppState(encoded);
    expect(decoded.mode).toBe('simulator');
    expect(decoded.theme).toBe('light');
    expect(decoded.parcelId).toBe('4004250005');
    expect(decoded.rfpId).toBe('RFP-03');
    expect(decoded.cooling).toBe('adiabatic_600');
    expect(decoded.battery).toBe('flywheel');
    expect(decoded.tapTopology).toBe('upstream_2nd_ocpd');
    expect(decoded.contract).toBe('sublease');
    expect(decoded.lienWaiverUcc1).toBe(false);
    expect(decoded.snda).toBe(true);
    expect(decoded.ll97Strategy).toBe('antemyth_indemnity');
    expect(decoded.ownerHasDecarbPlan).toBe(true);
    expect(decoded.powerBilling).toBe('flat_markup');
    expect(decoded.acousticPkg).toBe(false);
    expect(decoded.bidDays).toBe(118);
    expect(decoded.showOptimalDiff).toBe(true);
    expect(decoded.seedHex).toBe('#8F4A2C10');

    // Mode 1 Atlas round-trip
    const atlasEncoded = encodeAppStateToHash({
      ...simState,
      mode: 'atlas',
      viewMode: 'naive',
      atlasKw: 820,
      atlasCooling: 'trim_w32',
      atlasBattery: 'liion_gt1',
      theme: 'dark',
    });
    const atlasDecoded = decodeHashToAppState(atlasEncoded);
    expect(atlasDecoded.mode).toBe('atlas');
    expect(atlasDecoded.viewMode).toBe('naive');
    expect(atlasDecoded.atlasKw).toBe(820);
    expect(atlasDecoded.atlasCooling).toBe('trim_w32');
    expect(atlasDecoded.atlasBattery).toBe('liion_gt1');
    expect(atlasDecoded.theme).toBe('dark');

    // Resilience against invalid/malformed hashes and out-of-range bid clamps
    expect(decodeHashToAppState('')).toEqual({});
    expect(decodeHashToAppState('#')).toEqual({});
    const badDecoded = decodeHashToAppState(
      '#mode=invalid&rfp=RFP-99&cooling=fusion&battery=nuclear&bid=NaN&theme=neon&lien=maybe',
    );
    expect(badDecoded.mode).toBeUndefined();
    expect(badDecoded.rfpId).toBeUndefined();
    expect(badDecoded.cooling).toBeUndefined();
    expect(badDecoded.battery).toBeUndefined();
    expect(badDecoded.bidDays).toBeUndefined();
    expect(badDecoded.theme).toBeUndefined();
    expect(badDecoded.lienWaiverUcc1).toBeUndefined();

    expect(decodeHashToAppState('#bid=999').bidDays).toBe(240);
    expect(decodeHashToAppState('#bid=5').bidDays).toBe(30);
  });

  it('generates complete 7-section Site Origination Packet Markdown for both NYC and NJ parcels', () => {
    const nycParcel = allParcels.find(
      (p) => p.jur === 'NYC' && p.bldgSf > 40000 && p.kwhProv === 'MET',
    );
    const njParcel = allParcels.find(
      (p) => p.jur === 'NJ' && p.utility === 'PSEG' && !p.sfha,
    );
    expect(nycParcel).toBeDefined();
    expect(njParcel).toBeDefined();
    if (!nycParcel || !njParcel) return;

    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const nycReport = underwriteParcel(nycParcel, { podItKw: 350, includeMonteCarlo: true });
    const nycSim = runSimulation(
      rfp1,
      nycParcel,
      buildOptimalStackForParcel(rfp1, nycParcel, 60),
      allParcels,
    );
    const nycMd = buildOriginationMarkdown(nycReport, provenance, nycSim);

    // Check all 7 required sections
    expect(nycMd).toContain('## 1. Parcel Identity & Provenance Ledger');
    expect(nycMd).toContain('## 2. 6-Gate Underwriting Verdict Matrix');
    expect(nycMd).toContain('## 3. Parametric 10×7 Enclosure');
    expect(nycMd).toContain('## 4. 2027–2036 Go-Live Tariff, Space Rent, CapEx Sales Tax & LL97 Cashflow Schedule');
    expect(nycMd).toContain('## 5. Legal Shield Checklist');
    expect(nycMd).toContain('## 6. 5-Step Physical Site-Walk Verification Protocol');
    expect(nycMd).toContain('## 7. Data Provenance & SHA-256 Digest Stamp');

    // Verify 10-year Go-Live schedule 2027..2036 (2024-2029, 2030-2034, and 2035-2039 [MOD Floor])
    const schedNyc = buildOriginationSchedule(nycReport, nycSim);
    expect(schedNyc.rows).toHaveLength(10);
    expect(schedNyc.rows[0]?.year).toBe(2027);
    expect(schedNyc.rows[9]?.year).toBe(2036);
    expect(nycMd).toContain('| 2027 | 2024–2029 |');
    expect(nycMd).toContain('| 2030 | 2030–2034 |');
    expect(nycMd).toContain('| 2036 | 2035–2039 [MOD Floor] |');

    // Verify key Legal Shield citations & 5-step site walk & SHA-256 stamp
    expect(nycMd).toContain('N.J.S.A. § 2A:44-166');
    expect(nycMd).toContain('RPAPL § 1311');
    expect(nycMd).toContain('Non-Exclusive Equipment Hosting License');
    expect(nycMd).toContain('19 RCNY § 7-01');
    expect(nycMd).toContain('1 RCNY § 4000-01');
    expect(nycMd).toContain('N.Y. Tax Law § 1115(a)(37)');
    expect(nycMd).toContain(provenance.artifacts['parcels.json']!.sha256);

    const walkNyc = buildPhysicalSiteWalkProtocol(nycReport);
    expect(walkNyc).toHaveLength(5);
    expect(buildLegalShieldChecklist(nycReport, nycSim)).toHaveLength(8);
    expect(buildOriginationFilename(nycParcel, nycSim.seedHex)).toMatch(
      /^antemyth-origination-.*\.md$/,
    );

    // NJ parcel check: Daniel's Law redaction & NJ 6.625% sales tax
    const njReport = underwriteParcel(njParcel, { podItKw: 400, includeMonteCarlo: true });
    const njMd = buildOriginationMarkdown(njReport, provenance, null);
    expect(njMd).toContain("REDACTED — NJ DANIEL'S LAW");
    expect(njMd).toContain('NJ 6.625%');
    expect(njMd).toContain('N.J.S.A. 12A:9-505');
    expect(njMd).toContain(provenance.buildTimestamp);
  });

  it('exercises all 4 RFPs, Mode 2 stack toggle sensitivity, Pareto Optimal Diff arc & BidCurveSvg layout', () => {
    const rfpIds: readonly RfpId[] = ['RFP-01', 'RFP-02', 'RFP-03', 'RFP-04'];
    for (const id of rfpIds) {
      const rfp = CUSTOMER_RFPS[id];
      const trap = pickTrapParcelForRfp(id, allParcels);
      const nycExempt = pickNycExemptForRfp(id, allParcels);
      const nj4b = pickNj4bParcelForRfp(id, allParcels);
      expect(trap).not.toBeNull();
      expect(nycExempt).not.toBeNull();
      expect(nj4b).not.toBeNull();
      if (!trap) continue;

      const opt = solveParetoOptimal(rfp, allParcels);
      expect(opt).not.toBeNull();
      const trapStack = buildStarterSimStack(id, trap, 'trap');
      const simA = runSimulation(rfp, trap, trapStack, allParcels, opt);
      const simB = runSimulation(rfp, trap, trapStack, allParcels, opt);

      // Bit-for-bit playback determinism
      expect(simA.seedHex).toBe(simB.seedHex);
      expect(simA.events).toHaveLength(6);
      expect(simA.events.map((e) => e.summary)).toEqual(simB.events.map((e) => e.summary));

      // Optimal Diff Arc & Bid Curve geometry
      const arc = buildOptimalDiffArc(simA);
      expect(arc).not.toBeNull();
      if (arc) {
        expect(arc.label).toContain('OPTIMAL DIFF');
        expect(arc.deltaSummary).toBeTruthy();
        expect(arc.from).toEqual([trap.lon, trap.lat]);
      }

      const bidLay = computeBidCurveLayout(simA.monteCarlo, trapStack.bidDays, rfp.targetLiveDays);
      expect(bidLay.bars).toHaveLength(10);
      expect(bidLay.cdfPath.startsWith('M ')).toBe(true);
      expect(Number.isFinite(bidLay.bidX)).toBe(true);
    }

    // Explicit individual stack toggle sensitivity on a covered NYC >1,200A warehouse (30k–100k sf)
    const nycLarge = allParcels.find(
      (p) =>
        p.jur === 'NYC' &&
        p.bldgSf > 30000 &&
        p.bldgSf < 100000 &&
        p.dobSwitchTier === '>1200A' &&
        !p.sfha &&
        p.zoning.startsWith('M'),
    );
    expect(nycLarge).toBeDefined();
    if (!nycLarge) return;

    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const baseStack = buildOptimalStackForParcel(rfp1, nycLarge, 90);
    const opt1 = solveParetoOptimal(rfp1, allParcels);
    const baseSim = runSimulation(rfp1, nycLarge, baseStack, allParcels, opt1);

    // 1. Li-Ion >1kWh toggle -> 1 RCNY § 3616-07 hard fail
    const liionSim = runSimulation(rfp1, nycLarge, { ...baseStack, ups: 'liion_bess', upsKwh: 51.1 }, allParcels, opt1);
    expect(liionSim.violatedStatutes.some((s) => s.includes('3616-07'))).toBe(true);
    expect(liionSim.actualLiveDays).toBeGreaterThan(baseSim.actualLiveDays);

    // 2. 2nd-Level OCPD tap -> 1 RCNY § 4000-01 DOB EPR (+55d)
    const eprSim = runSimulation(rfp1, nycLarge, { ...baseStack, tapTopology: 'upstream_2nd_ocpd' }, allParcels, opt1);
    expect(eprSim.violatedStatutes.some((s) => s.includes('4000-01'))).toBe(true);
    expect(eprSim.actualLiveDays).toBeGreaterThanOrEqual(baseSim.actualLiveDays + 55);

    // 3. Flat kWh Markup -> Anti-Resale hard fail
    const flatSim = runSimulation(rfp1, nycLarge, { ...baseStack, powerBilling: 'flat_markup' }, allParcels, opt1);
    expect(flatSim.grade).toBe('F');
    expect(flatSim.violatedStatutes.some((s) => s.includes('Rider G'))).toBe(true);

    // 4. Evap Tower -> LL77 / LL159 hard fail
    const evapSim = runSimulation(rfp1, nycLarge, { ...baseStack, cooling: 'evap_tower' }, allParcels, opt1);
    expect(evapSim.violatedStatutes.some((s) => s.includes('159') || s.includes('LL77'))).toBe(true);

    // 5. May 1 2025 Decarb Plan -> 1 RCNY § 103-14 REC Lockout FAIL in 2024–2029 ONLY (2030–2034 retains REC eligibility)
    const decarbSim = runSimulation(rfp1, nycLarge, { ...baseStack, ownerHasDecarbPlan: true }, allParcels, opt1);
    expect(decarbSim.grade).toBe('F');
    expect(decarbSim.violatedStatutes.some((s) => s.includes('103-14'))).toBe(true);
    expect(decarbSim.ll97Annual2024Usd).toBeGreaterThan(baseSim.ll97Annual2024Usd);
    expect(decarbSim.ll97Annual2030Usd).toBeCloseTo(baseSim.ll97Annual2030Usd, 2);
  });

  it('guarantees 100% G2 acoustic margin parity across all 131,568 preset pairs (4 kW × 3 cooling × 2 battery × 5,482 parcels)', () => {
    // Direct unit check on the < 3 dB acoustic margin warning fix in thermal.ts
    const tightMargin = evaluateAcousticCompliance({
      jur: 'NYC',
      distToResFt: 120,
      baseLwDba: 80,
      fanSpeedRatio: 0.95,
      directivityQ: 2,
      adjResZone: false,
      resOverlooks: false,
    });
    const targetSpl = 40.5;
    const reqDistM = Math.pow(10, (tightMargin.effectiveLwDba - tightMargin.geomAttenDb - targetSpl) / 20);
    const tightCheck = evaluateAcousticCompliance({
      jur: 'NYC',
      distToResFt: reqDistM / 0.3048,
      baseLwDba: 80,
      fanSpeedRatio: 0.95,
      directivityQ: 2,
      adjResZone: false,
      resOverlooks: false,
    });
    expect(tightCheck.passesBroadband).toBe(true);
    expect(tightCheck.broadbandLimitDba - tightCheck.splDbaAtReceiver).toBeLessThan(3.0);
    expect(tightCheck.status).toBe('WARN');
    expect(tightCheck.warnings.length).toBeGreaterThan(0);
    expect(tightCheck.warnings.some((w) => w.includes('Narrow acoustic margin'))).toBe(true);

    // Exhaustive 131,568-pair G2 parity verification across ALL 24 Atlas presets × 5,482 real parcels
    const capacities: readonly PodCapacityOption[] = [350, 500, 820, 1000];
    const coolings: readonly CoolingSpecPreset[] = ['dry_1000_w45', 'dry_600_w45', 'trim_w32'];
    const batteries: readonly BatterySpecPreset[] = ['vrla_68', 'liion_gt1'];

    let totalPairsChecked = 0;
    let g2Mismatches = 0;
    let narrowMarginParcelsVerifiedFull = 0;

    for (const kw of capacities) {
      for (const cooling of coolings) {
        for (const battery of batteries) {
          const batch = evaluateAtlasBatch(allParcels, kw, cooling, battery);
          const stack = presetsToPodStack(cooling, battery);
          const spec = coolingTopologyToParams(stack.cooling);
          const boxScale = Math.max(1, Math.ceil(kw / 500));
          const envNyc = computeThermalEnvelope({
            podItKw: kw,
            boxCount: boxScale,
            cooling: stack.cooling,
            itClass: stack.itClass,
            fwsGlycolPct: stack.fwsGlycolPct,
            jur: 'NYC',
          });
          const envNj = computeThermalEnvelope({
            podItKw: kw,
            boxCount: boxScale,
            cooling: stack.cooling,
            itClass: stack.itClass,
            fwsGlycolPct: stack.fwsGlycolPct,
            jur: 'NJ',
          });
          const freeze = evaluateFreezeLoop(stack.fwsGlycolPct);
          const waterNyc = evaluateLl77WaterGate('NYC', stack.cooling);
          const waterNj = evaluateLl77WaterGate('NJ', stack.cooling);
          const fireNyc = evaluateFireUpsGate({
            jur: 'NYC',
            ups: stack.ups,
            upsKwh: stack.upsKwh,
            boxCount: boxScale,
            podItKw: kw,
          });
          const fireNj = evaluateFireUpsGate({
            jur: 'NJ',
            ups: stack.ups,
            upsKwh: stack.upsKwh,
            boxCount: boxScale,
            podItKw: kw,
          });
          const struct = evaluateStructuralSlab({
            podItKw: kw / boxScale,
            boxCount: boxScale,
            floorLevel: stack.floorLevel ?? 0,
            bldgClass: 'E1',
            roofMountedCooler: spec.roofMounted,
          });

          for (let i = 0; i < allParcels.length; i++) {
            const p = allParcels[i]!;
            const ev = batch[i]!;
            const env = p.jur === 'NYC' ? envNyc : envNj;
            const rawAc = evaluateAcousticCompliance({
              jur: p.jur,
              zoning: p.zoning,
              distToResFt: p.distToResFt,
              lotSf: p.lotSf,
              deviceCount: boxScale,
              baseLwDba: spec.baseLwDba + 10 * Math.log10(boxScale),
              fanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
              directivityQ: 2,
              adjResZone: p.adjResZone,
              resOverlooks: p.resOverlooks,
              hasAcousticBarrier: stack.acousticPkg || spec.roofMounted,
              hasDischargeSilencer: stack.acousticPkg,
              skipProof: true,
            });
            const mit = evaluatePeakAcousticMitigation({
              parcel: p,
              cooling: stack.cooling,
              hasAcousticPkg: stack.acousticPkg,
              boxCount: boxScale,
              peakEnvelopeFanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
              envelopePeakAcoustic: rawAc,
              skipProof: true,
            });
            const acHasBlocker = rawAc.blockers.length > 0 || mit.hardFailure;
            const acHasWarning = !acHasBlocker && rawAc.warnings.length > 0;
            const fire = p.jur === 'NYC' ? fireNyc : fireNj;
            const water = p.jur === 'NYC' ? waterNyc : waterNj;

            const hasBlocker =
              env.aug96Point.deratePct > 25 ||
              freeze.status === 'FAIL' ||
              water.status === 'FAIL' ||
              fire.status === 'FAIL' ||
              acHasBlocker ||
              struct.status === 'FAIL';
            const hasWarning =
              env.aug96Point.deratePct > 0.5 ||
              freeze.status === 'WARN' ||
              water.status === 'WARN' ||
              fire.status === 'WARN' ||
              acHasWarning ||
              struct.status === 'WARN';
            const expectedG2: GateStatus = hasBlocker ? 'FAIL' : hasWarning ? 'WARN' : 'PASS';

            totalPairsChecked++;
            if (ev.g2 !== expectedG2) {
              g2Mismatches++;
            }

            // On EVERY narrow-margin (< 3 dB) boundary parcel (and every unmitigable peak-envelope escalation), run full evaluateParcelThermalPhysical end-to-end!
            if (
              (!acHasBlocker &&
                rawAc.passesBroadband &&
                rawAc.broadbandLimitDba - rawAc.splDbaAtReceiver < 3.0) ||
              (mit.hardFailure && rawAc.blockers.length === 0)
            ) {
              const fullTherm = evaluateParcelThermalPhysical(p, {
                podItKw: kw,
                cooling: stack.cooling,
                itClass: stack.itClass,
                fwsGlycolPct: stack.fwsGlycolPct,
                ups: stack.ups,
                upsKwh: stack.upsKwh,
                acousticPkg: stack.acousticPkg,
                floorLevel: stack.floorLevel ?? 0,
              });
              if (mit.hardFailure && rawAc.blockers.length === 0) {
                expect(fullTherm.acoustic.blockers.length).toBeGreaterThan(0);
              } else {
                expect(fullTherm.acoustic.warnings.length).toBeGreaterThan(0);
              }
              if (ev.g2 !== fullTherm.status) {
                g2Mismatches++;
              }
              narrowMarginParcelsVerifiedFull++;
            }
          }
        }
      }
    }

    expect(totalPairsChecked).toBe(131568);
    expect(narrowMarginParcelsVerifiedFull).toBeGreaterThan(0);
    expect(g2Mismatches).toBe(0);
  });
});
