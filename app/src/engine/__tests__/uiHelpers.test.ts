import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildGeodesicArc,
  buildHighSignalShortlist,
  buildParcelHeadlineProofs,
  computeWaterfallSummary,
  evaluateAtlasBatch,
  formatParcelId,
  pickDefaultParcel,
  presetsToPodStack,
} from '../../atlas/atlasModel';
import {
  computeAcousticContourLayout,
  computeBoxElevationLayout,
  computeMonteCarloChartLayout,
} from '../../atlas/svgGeometry';
import {
  buildOptimalStackForParcel,
  computeAnnualMeanPue,
  CUSTOMER_RFPS,
  evaluateRealityFlipBatch,
  runSimulation,
  solveParetoOptimal,
  underwriteParcel,
  unpackParcelsDataset,
  type ParcelRecord,
  type RawParcelsJson,
} from '../index';

const parcelsPath = resolve(import.meta.dirname, '../../../public/data/parcels.json');
const rawJson = JSON.parse(readFileSync(parcelsPath, 'utf8')) as RawParcelsJson;
const allParcels = unpackParcelsDataset(rawJson).parcels;

describe('Multi-Box Thermal Scaling + Atlas & SVG Blueprint Geometry Helpers', () => {
  it('scales computeAnnualMeanPue maxFanPowerKw properly for multi-box (>500 kW) pods', () => {
    // 1,000 kW IT = 2 boxes of 500 kW IT on 2,000 kW catalog dry cooler (2x 1,000 kW)
    // Should scale maxFanPowerKw = 52 kW automatically, producing essentially identical PUE to 1x 500 kW on 1,000 kW
    const pue1Box = computeAnnualMeanPue({
      podItKw: 500,
      catalogRatingKw: 1000,
      itClass: 'W45',
      fwsGlycolPct: 40,
      isAdiabatic: false,
      hasTrimChiller: false,
    });
    const pue2BoxAuto = computeAnnualMeanPue({
      podItKw: 1000,
      catalogRatingKw: 2000,
      itClass: 'W45',
      fwsGlycolPct: 40,
      isAdiabatic: false,
      hasTrimChiller: false,
    });
    const pue2BoxExplicit = computeAnnualMeanPue({
      podItKw: 1000,
      catalogRatingKw: 2000,
      itClass: 'W45',
      fwsGlycolPct: 40,
      isAdiabatic: false,
      hasTrimChiller: false,
      maxFanPowerKw: 52,
    });

    expect(pue2BoxAuto).toBeCloseTo(pue2BoxExplicit, 6);
    expect(Math.abs(pue2BoxAuto - pue1Box)).toBeLessThan(0.005);
  });

  it('aligns evaluateRealityFlipBatch LL97 lot threshold (bldgSf > 25000 || sameLotGsf > 50000) with legal.ts', () => {
    const baseNyc = allParcels.find(
      (p) =>
        p.jur === 'NYC' &&
        p.bldgSf <= 25000 &&
        p.sameLotGsf <= 25000 &&
        !p.sfha &&
        !p.conedNws &&
        p.zoning.startsWith('M') &&
        p.distToResFt >= 200,
    );
    expect(baseNyc).toBeDefined();
    if (!baseNyc) return;

    const standaloneSmall: ParcelRecord = {
      ...baseNyc,
      bldgSf: 20000,
      sameLotGsf: 20000,
      dobSwitchTier: '>1200A',
      dobFloorKva: 1500,
    };
    const campusLotSmallBldg: ParcelRecord = {
      ...standaloneSmall,
      id: '4999999999',
      sameLotGsf: 65000, // <=25k building on >50k tax lot -> LL97 covered!
    };

    const res = evaluateRealityFlipBatch([standaloneSmall, campusLotSmallBldg], 400);
    const vSmall = res.verdicts[0];
    const vCampus = res.verdicts[1];
    expect(vSmall).toBeDefined();
    expect(vCampus).toBeDefined();
    if (!vSmall || !vCampus) return;

    expect(vSmall.ll97Annual2024Usd).toBe(0);
    expect(vSmall.realityVerdict).toBe('CLEARED');
    expect(vCampus.ll97Annual2024Usd).toBeGreaterThan(0);
    expect(vCampus.realityVerdict).toBe('MITIGABLE');
  });

  it('keeps NJ NEC 220.87 load study timing consistent between actualLiveDays and runMonteCarloSchedule', () => {
    const rfp = CUSTOMER_RFPS['RFP-03'];
    const njWinner = solveParetoOptimal(rfp, allParcels);
    expect(njWinner).not.toBeNull();
    if (!njWinner) return;

    const njParcel = allParcels.find((p) => p.id === njWinner.parcelId);
    expect(njParcel).toBeDefined();
    if (!njParcel) return;

    expect(njParcel.jur).toBe('NJ');
    const sim = runSimulation(
      rfp,
      njParcel,
      buildOptimalStackForParcel(rfp, njParcel, rfp.targetLiveDays),
      allParcels,
      njWinner,
    );
    expect(sim.monteCarlo.components.necLoadStudyDays).toBe(0);
    // Consistent timeline: P50 and actualLiveDays stay tightly aligned without a phantom +35d MC jump
    expect(Math.abs(sim.monteCarlo.p50Days - sim.actualLiveDays)).toBeLessThan(20);
    expect(sim.monteCarlo.p90Days).toBeLessThan(70);
  });

  it('computes live 6-gate Atlas batch, monotonic Waterfall Attrition & NYC 1 kWh Li-Ion battery cliff across all 5,482 parcels', () => {
    const evalVrla = evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'vrla_68');
    expect(evalVrla).toHaveLength(5482);

    const allIdx = allParcels.map((_, i) => i);
    const wf = computeWaterfallSummary(evalVrla, allIdx, 500);
    expect(wf.totalInScope).toBe(5482);
    expect(wf.stages).toHaveLength(10);
    expect(wf.stages[0]?.remainingCount).toBe(5482);
    expect(wf.stages[8]?.id).toBe('WARN');
    expect(wf.stages[9]?.id).toBe('CLEARED');
    // Exact arithmetic step-down reconciliation across all 10 waterfall stages
    for (let s = 1; s < wf.stages.length; s++) {
      expect(wf.stages[s]!.remainingCount).toBe(
        wf.stages[s - 1]!.remainingCount - wf.stages[s]!.eliminatedHere,
      );
    }
    expect(wf.naivePassCount).toBeGreaterThan(1000);
    expect(wf.passCount).toBeLessThan(wf.naivePassCount);
    expect(wf.paperMwEliminatedPct).toBeGreaterThan(20);

    // Lower pod capacity (350 kW) yields strictly higher naive pass count than 500 kW
    const eval350 = evaluateAtlasBatch(allParcels, 350, 'dry_1000_w45', 'vrla_68');
    const wf350 = computeWaterfallSummary(eval350, allIdx, 350);
    expect(wf350.naivePassCount).toBeGreaterThan(wf.naivePassCount);

    // Monotonic sequential survival from CORRIDOR -> NAIVE -> G1..G6
    for (let i = 1; i < wf.stages.length - 1; i++) {
      const prev = wf.stages[i - 1];
      const curr = wf.stages[i];
      if (prev && curr) {
        expect(curr.remainingCount).toBeLessThanOrEqual(prev.remainingCount);
      }
    }

    // Switching UPS to Li-Ion >1kWh triggers NYC 1 RCNY § 3616-07 G2 failure across NYC parcels
    const evalLiIon = evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'liion_gt1');
    const nycLiIonG2Fails = evalLiIon.filter(
      (ev, i) => allParcels[i]?.jur === 'NYC' && ev.g2 === 'FAIL',
    ).length;
    expect(nycLiIonG2Fails).toBe(2956);

    // High-signal shortlist includes both NYC <25k LL97-exempt sites and NJ sites
    const shortlist = buildHighSignalShortlist(allParcels, evalVrla, allIdx, 16);
    expect(shortlist.length).toBeGreaterThan(0);
    expect(shortlist.some((s) => s.parcel.jur === 'NJ')).toBe(true);
  });

  it('builds deterministic geodesic SMF-28 arcs and valid parametric SVG blueprint layouts + SourceProof citations', () => {
    const arc1 = buildGeodesicArc([-74.05, 40.75], [-74.0083, 40.71772], 24);
    const arc2 = buildGeodesicArc([-74.05, 40.75], [-74.0083, 40.71772], 24);
    expect(arc1).toHaveLength(25);
    expect(arc1).toEqual(arc2);

    const evals = evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'vrla_68');
    const defaultNyc = pickDefaultParcel(allParcels, evals);
    expect(defaultNyc).not.toBeNull();
    if (!defaultNyc) return;

    expect(formatParcelId(defaultNyc)).toMatch(/^[1-5]-\d{5}-\d{4}$/);

    const reportNyc = underwriteParcel(defaultNyc, {
      podItKw: 500,
      stack: presetsToPodStack('dry_1000_w45', 'vrla_68'),
      includeMonteCarlo: true,
    });

    // 1. Box Elevation SVG layout
    const boxLay = computeBoxElevationLayout(reportNyc);
    expect(boxLay.slabLoadPsf).toBeGreaterThan(200);
    expect(boxLay.eprMarkerPct).toBeGreaterThan(0);
    expect(boxLay.eprMarkerPct).toBeLessThanOrEqual(96);
    expect(boxLay.fanRpmPct).toBeGreaterThan(20);
    expect(boxLay.fanRpmPct).toBeLessThanOrEqual(100);

    // 2. Acoustic Contour SVG layout (4 iso-dBA rings: 55/50/45/42)
    const acLay = computeAcousticContourLayout(reportNyc);
    expect(acLay.rings.map((r) => r.dba)).toEqual([55, 50, 45, 42]);
    // Outer rings have >= radius of inner rings
    expect(acLay.rings[3]!.radiusFt).toBeGreaterThan(acLay.rings[0]!.radiusFt);
    expect(acLay.broadbandLimitDba).toBe(42);
    expect(Number.isFinite(acLay.receiverX)).toBe(true);

    // 3. Monte Carlo Histogram SVG layout
    expect(reportNyc.monteCarlo).not.toBeNull();
    if (reportNyc.monteCarlo) {
      const mcLay = computeMonteCarloChartLayout(reportNyc.monteCarlo, 60);
      expect(mcLay.bars).toHaveLength(10);
      expect(mcLay.p50X).toBeLessThanOrEqual(mcLay.p90X);
      expect(mcLay.p90X).toBeLessThanOrEqual(mcLay.p99X);
    }

    // 4. SourceProof Headline Proofs on NJ Daniel's Law redacted parcel + SFHA flood parcel
    const njSfha = allParcels.find((p) => p.jur === 'NJ' && p.sfha);
    expect(njSfha).toBeDefined();
    if (njSfha) {
      const reportNj = underwriteParcel(njSfha, { podItKw: 500, includeMonteCarlo: true });
      const boxNj = computeBoxElevationLayout(reportNj);
      expect(boxNj.showFloodWaterline).toBe(true);

      const proofs = buildParcelHeadlineProofs(reportNj);
      expect(proofs.identityArea.statutoryBasis).toContain("Daniel's Law");
      expect(proofs.floodHazard.resultFormatted).toContain('FAIL');
      expect(proofs.allIn5Yr.formula).toContain('AllIn_5yr');
      expect(proofs.p90GoLive.substitutedInputs).toContain('Seed=#');
    }
  });

  it('maintains 100% gate-by-gate and overall verdict parity between evaluateAtlasBatch and underwriteParcel across all 5,482 real parcels', () => {
    const configs: readonly {
      readonly podItKw: 350 | 500 | 820 | 1000;
      readonly cooling: 'dry_1000_w45' | 'dry_600_w45' | 'trim_w32';
      readonly battery: 'vrla_68' | 'liion_gt1';
    }[] = [
      { podItKw: 500, cooling: 'dry_1000_w45', battery: 'vrla_68' },
      { podItKw: 350, cooling: 'dry_600_w45', battery: 'vrla_68' },
      { podItKw: 820, cooling: 'trim_w32', battery: 'liion_gt1' },
    ];

    for (const cfg of configs) {
      const batch = evaluateAtlasBatch(allParcels, cfg.podItKw, cfg.cooling, cfg.battery);
      const stack = presetsToPodStack(cfg.cooling, cfg.battery);
      let mismatches = 0;

      // Full exhaustive check on default 500 kW config across ALL 5,482 parcels; strided + targeted on secondary configs
      const step = cfg.podItKw === 500 ? 1 : 17;
      for (let i = 0; i < allParcels.length; i += step) {
        const p = allParcels[i]!;
        const ev = batch[i]!;
        const rep = underwriteParcel(p, {
          podItKw: cfg.podItKw,
          loadFactor: 0.9,
          stack,
          includeMonteCarlo: false,
        });
        const expectedVerdict =
          rep.overallVerdict === 'CLEARED'
            ? 'PASS'
            : rep.overallVerdict === 'MITIGABLE'
              ? 'WARN'
              : 'FAIL';

        if (
          ev.verdict !== expectedVerdict ||
          ev.g1 !== rep.gates[0].status ||
          ev.g2 !== rep.gates[1].status ||
          ev.g3 !== rep.gates[2].status ||
          ev.g4 !== rep.gates[3].status ||
          ev.g5 !== rep.gates[4].status ||
          ev.g6 !== rep.gates[5].status
        ) {
          mismatches++;
        }
      }
      expect(mismatches).toBe(0);
    }

    // Regression checks on boundary NYC and NJ parcels:
    const batch500 = evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'vrla_68');
    const byId = new Map(batch500.map((e) => [e.id, e]));

    // (a) 2025230061 (distToResFt=46, resOverlooks=true): fails unmitigable peak-envelope acoustics (Mode 1/2 parity), never contradictory "34.1 dBA > 42";
    //     and narrow-margin overlooked parcel with peak-envelope SPL < 42 dBA stays G2 WARN with zero "<42 > 42" contradiction
    const pAcoustic = byId.get('2025230061');
    expect(pAcoustic).toBeDefined();
    expect(pAcoustic?.g2).toBe('FAIL');
    expect(pAcoustic?.primaryFailReason ?? '').not.toContain('34.1 dBA > 42');
    const pWarnAcoustic = batch500.find(
      (e, idx) =>
        allParcels[idx]?.jur === 'NYC' &&
        allParcels[idx]?.resOverlooks &&
        e.g2 === 'WARN',
    );
    expect(pWarnAcoustic).toBeDefined();
    expect(pWarnAcoustic?.primaryFailReason ?? '').not.toMatch(/3\d\.\d+\s*dBA\s*>\s*42/);

    // (b) 1007100029 (NYC C2-8 restricted commercial): G6 FAIL under ZR § 12-10
    const pC2 = byId.get('1007100029');
    expect(pC2).toBeDefined();
    expect(pC2?.g6).toBe('FAIL');
    expect(pC2?.verdict).toBe('FAIL');

    // (c) 3004070052, 3036770015, 4004250005 (LL97 + ConEd NWS): G3 WARN (not G3 FAIL)
    for (const id of ['3004070052', '3036770015', '4004250005']) {
      const ev = byId.get(id);
      expect(ev).toBeDefined();
      expect(ev?.g3).toBe('WARN');
    }
  });
});
