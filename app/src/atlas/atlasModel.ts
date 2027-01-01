/**
 * Atlas spatial underwriting batch model, 10-Stage Waterfall Attrition Engine,
 * geodesic SMF-28 fiber arc builder, search/shortlist engine, and inline citation headline proofs.
 * Pure deterministic TypeScript — zero Math.random(), zero synthetic parcels.
 */

import {
  DEFAULT_POD_STACK,
  evaluateCanonicalGateBatch,
  formatTariffSchedule,
  isManhattanCrtZone,
  type CoolingTopology,
  type GateStatus,
  type ItLiquidClass,
  type Jurisdiction,
  type ParcelRecord,
  type PodStackConfig,
  type SourceProof,
  type UnderwritingReport,
  type UpsArchitecture,
  type UtilityCode,
} from '../engine';

export type PodCapacityOption = 350 | 500 | 820 | 1000;
export type CoolingSpecPreset = 'dry_1000_w45' | 'dry_600_w45' | 'trim_w32';
export type BatterySpecPreset = 'vrla_68' | 'liion_gt1';
export type RealityViewMode = 'naive' | 'reality';
export type VerdictFilter = 'ALL' | 'PASS' | 'WARN' | 'FAIL';
export type JurFilter = 'ALL' | Jurisdiction;
export type UtilityFilter = 'ALL' | UtilityCode;
export type GateId = 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6';
export type WaterfallStageId = 'CORRIDOR' | 'NAIVE' | GateId | 'WARN' | 'CLEARED';

export interface OverlayToggles {
  readonly conedNetworks: boolean;
  readonly njUtilities: boolean;
  readonly floodSfha: boolean;
  readonly ixpFiber: boolean;
  readonly hudsonSeam: boolean;
}

export interface AtlasFilters {
  readonly podItKw: PodCapacityOption;
  readonly jur: JurFilter;
  readonly utility: UtilityFilter;
  readonly verdict: VerdictFilter;
  readonly coolingPreset: CoolingSpecPreset;
  readonly batteryPreset: BatterySpecPreset;
  readonly searchQuery: string;
  readonly waterfallGateFilter: GateId | null;
}

export const DEFAULT_OVERLAY_TOGGLES: OverlayToggles = {
  conedNetworks: false,
  njUtilities: false,
  floodSfha: false,
  ixpFiber: true,
  hudsonSeam: true,
};

export const DEFAULT_ATLAS_FILTERS: AtlasFilters = {
  podItKw: 500,
  jur: 'ALL',
  utility: 'ALL',
  verdict: 'ALL',
  coolingPreset: 'dry_1000_w45',
  batteryPreset: 'vrla_68',
  searchQuery: '',
  waterfallGateFilter: null,
};

export function presetsToPodStack(
  coolingPreset: CoolingSpecPreset,
  batteryPreset: BatterySpecPreset,
): PodStackConfig {
  let cooling: CoolingTopology = 'dry_yard_1000';
  let itClass: ItLiquidClass = 'W45';
  if (coolingPreset === 'dry_600_w45') {
    cooling = 'dry_yard_600';
    itClass = 'W45';
  } else if (coolingPreset === 'trim_w32') {
    cooling = 'trim_chiller_600';
    itClass = 'W32';
  }

  const ups: UpsArchitecture = batteryPreset === 'liion_gt1' ? 'liion_bess' : 'vrla_65kwh';

  return {
    ...DEFAULT_POD_STACK,
    cooling,
    itClass,
    ups,
    upsKwh: undefined,
  };
}

export interface AtlasParcelEval {
  readonly id: string;
  readonly naivePass: boolean;
  readonly naiveSpareKw: number;
  readonly realitySpareKw: number;
  readonly podWallKw: number;
  readonly verdict: GateStatus;
  readonly g1: GateStatus;
  readonly g2: GateStatus;
  readonly g3: GateStatus;
  readonly g4: GateStatus;
  readonly g5: GateStatus;
  readonly g6: GateStatus;
  readonly primaryFailGate: GateId | null;
  readonly primaryFailReason: string | null;
  readonly allInUsdKwh: number;
  readonly ll97Annual2024Usd: number;
  readonly p90ApproxDays: number;
  readonly isPareto: boolean;
  readonly isNycLl97ExemptSmall: boolean;
  readonly floorRttMs: number;
  readonly l3RttMs: number;
}

export interface WaterfallStage {
  readonly id: WaterfallStageId;
  readonly label: string;
  readonly shortLabel: string;
  readonly remainingCount: number;
  readonly eliminatedHere: number;
  readonly failedGateCount: number;
  readonly pctOfCorridor: number;
  readonly filterableGate: GateId | null;
}

export interface WaterfallSummary {
  readonly totalInScope: number;
  readonly naivePassCount: number;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly paretoCount: number;
  readonly naivePaperMw: number;
  readonly realityClearedMw: number;
  readonly paperMwEliminatedPct: number;
  readonly stages: readonly WaterfallStage[];
}

/**
 * High-speed deterministic 6-gate evaluator across all ~5,482 real parcels (< 12 ms),
 * delegating directly to evaluateCanonicalGateBatch() for exact gate equivalence with underwriteParcel().
 */
export function evaluateAtlasBatch(
  parcels: readonly ParcelRecord[],
  podItKw: PodCapacityOption,
  coolingPreset: CoolingSpecPreset,
  batteryPreset: BatterySpecPreset,
): AtlasParcelEval[] {
  const stack = presetsToPodStack(coolingPreset, batteryPreset);
  return evaluateCanonicalGateBatch(parcels, podItKw, stack, 0.9);
}

export function parcelFailsGate(ev: AtlasParcelEval, gate: GateId): boolean {
  switch (gate) {
    case 'G1':
      return ev.g1 === 'FAIL';
    case 'G2':
      return ev.g2 === 'FAIL';
    case 'G3':
      return ev.g3 === 'FAIL';
    case 'G4':
      return ev.g4 === 'FAIL';
    case 'G5':
      return ev.g5 === 'FAIL';
    case 'G6':
      return ev.g6 === 'FAIL';
  }
}

/**
 * Computes exact live 10-stage sequential Waterfall Attrition step-down counts,
 * explicitly accounting for WARN / MITIGABLE attrition between G6 survival and CLEARED.
 */
export function computeWaterfallSummary(
  evals: readonly AtlasParcelEval[],
  scopeIndices: readonly number[],
  podItKw: number,
): WaterfallSummary {
  const totalInScope = scopeIndices.length;
  let naivePassCount = 0;
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;
  let paretoCount = 0;
  let naivePaperKw = 0;
  let realityClearedKw = 0;

  let survG1 = 0;
  let survG2 = 0;
  let survG3 = 0;
  let survG4 = 0;
  let survG5 = 0;
  let survG6 = 0;
  let naiveClearedCount = 0;

  let failG1 = 0;
  let failG2 = 0;
  let failG3 = 0;
  let failG4 = 0;
  let failG5 = 0;
  let failG6 = 0;

  for (let idx = 0; idx < scopeIndices.length; idx++) {
    const i = scopeIndices[idx];
    if (i === undefined) continue;
    const ev = evals[i];
    if (!ev) continue;

    if (ev.g1 === 'FAIL') failG1++;
    if (ev.g2 === 'FAIL') failG2++;
    if (ev.g3 === 'FAIL') failG3++;
    if (ev.g4 === 'FAIL') failG4++;
    if (ev.g5 === 'FAIL') failG5++;
    if (ev.g6 === 'FAIL') failG6++;

    if (ev.verdict === 'PASS') {
      passCount++;
      realityClearedKw += podItKw;
    } else if (ev.verdict === 'WARN') {
      warnCount++;
    } else {
      failCount++;
    }
    if (ev.isPareto) paretoCount++;

    if (ev.naivePass) {
      naivePassCount++;
      naivePaperKw += Math.min(podItKw, ev.naiveSpareKw);
      if (ev.g1 !== 'FAIL') {
        survG1++;
        if (ev.g2 !== 'FAIL') {
          survG2++;
          if (ev.g3 !== 'FAIL') {
            survG3++;
            if (ev.g4 !== 'FAIL') {
              survG4++;
              if (ev.g5 !== 'FAIL') {
                survG5++;
                if (ev.g6 !== 'FAIL') {
                  survG6++;
                  if (ev.verdict === 'PASS') {
                    naiveClearedCount++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  const denom = Math.max(1, totalInScope);
  const stages: WaterfallStage[] = [
    {
      id: 'CORRIDOR',
      label: 'CORRIDOR',
      shortLabel: 'CORRIDOR',
      remainingCount: totalInScope,
      eliminatedHere: 0,
      failedGateCount: 0,
      pctOfCorridor: 100,
      filterableGate: null,
    },
    {
      id: 'NAIVE',
      label: 'NAIVE 4W/SF',
      shortLabel: 'NAIVE 4W',
      remainingCount: naivePassCount,
      eliminatedHere: Math.max(0, totalInScope - naivePassCount),
      failedGateCount: 0,
      pctOfCorridor: (naivePassCount / denom) * 100,
      filterableGate: null,
    },
    {
      id: 'G1',
      label: 'G1 ELEC',
      shortLabel: 'G1 ELEC',
      remainingCount: survG1,
      eliminatedHere: Math.max(0, naivePassCount - survG1),
      failedGateCount: failG1,
      pctOfCorridor: (survG1 / denom) * 100,
      filterableGate: 'G1',
    },
    {
      id: 'G2',
      label: 'G2 THERM/FIRE',
      shortLabel: 'G2 THERM',
      remainingCount: survG2,
      eliminatedHere: Math.max(0, survG1 - survG2),
      failedGateCount: failG2,
      pctOfCorridor: (survG2 / denom) * 100,
      filterableGate: 'G2',
    },
    {
      id: 'G3',
      label: 'G3 LL97/TAX',
      shortLabel: 'G3 LL97',
      remainingCount: survG3,
      eliminatedHere: Math.max(0, survG2 - survG3),
      failedGateCount: failG3,
      pctOfCorridor: (survG3 / denom) * 100,
      filterableGate: 'G3',
    },
    {
      id: 'G4',
      label: 'G4 FLOOD/SLAB',
      shortLabel: 'G4 FLOOD',
      remainingCount: survG4,
      eliminatedHere: Math.max(0, survG3 - survG4),
      failedGateCount: failG4,
      pctOfCorridor: (survG4 / denom) * 100,
      filterableGate: 'G4',
    },
    {
      id: 'G5',
      label: 'G5 FIBER',
      shortLabel: 'G5 FIBER',
      remainingCount: survG5,
      eliminatedHere: Math.max(0, survG4 - survG5),
      failedGateCount: failG5,
      pctOfCorridor: (survG5 / denom) * 100,
      filterableGate: 'G5',
    },
    {
      id: 'G6',
      label: 'G6 LEGAL/EPR',
      shortLabel: 'G6 LEGAL',
      remainingCount: survG6,
      eliminatedHere: Math.max(0, survG5 - survG6),
      failedGateCount: failG6,
      pctOfCorridor: (survG6 / denom) * 100,
      filterableGate: 'G6',
    },
    {
      id: 'WARN',
      label: 'WARN / MITIGABLE',
      shortLabel: 'WARN',
      remainingCount: naiveClearedCount,
      eliminatedHere: Math.max(0, survG6 - naiveClearedCount),
      failedGateCount: warnCount,
      pctOfCorridor: (naiveClearedCount / denom) * 100,
      filterableGate: null,
    },
    {
      id: 'CLEARED',
      label: 'CLEARED',
      shortLabel: 'CLEARED',
      remainingCount: passCount,
      eliminatedHere: Math.max(0, naiveClearedCount - passCount),
      failedGateCount: 0,
      pctOfCorridor: (passCount / denom) * 100,
      filterableGate: null,
    },
  ];

  const naivePaperMw = naivePaperKw / 1000;
  const realityClearedMw = realityClearedKw / 1000;
  const paperMwEliminatedPct =
    naivePaperMw > 0
      ? Math.max(0, ((naivePaperMw - realityClearedMw) / naivePaperMw) * 100)
      : 0;

  return {
    totalInScope,
    naivePassCount,
    passCount,
    warnCount,
    failCount,
    paretoCount,
    naivePaperMw,
    realityClearedMw,
    paperMwEliminatedPct,
    stages,
  };
}

/**
 * Deterministic curved geodesic arc between two [lon, lat] endpoints for WebGL SMF-28 fiber links.
 */
export function buildGeodesicArc(
  from: readonly [number, number],
  to: readonly [number, number],
  steps = 28,
): [number, number][] {
  const [x0, y0] = from;
  const [x1, y1] = to;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return [
      [x0, y0],
      [x1, y1],
    ];
  }

  const mx = (x0 + x1) * 0.5;
  const my = (y0 + y1) * 0.5;
  let nx = -dy / dist;
  let ny = dx / dist;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const bow = Math.min(0.055, dist * 0.18);
  const cx = mx + nx * bow;
  const cy = my + ny * bow;

  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const lon = u * u * x0 + 2 * u * t * cx + t * t * x1;
    const lat = u * u * y0 + 2 * u * t * cy + t * t * y1;
    coords.push([Number(lon.toFixed(6)), Number(lat.toFixed(6))]);
  }
  return coords;
}

export function matchesParcelSearch(p: ParcelRecord, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  return (
    p.addr.toLowerCase().includes(normalizedQuery) ||
    p.id.toLowerCase().includes(normalizedQuery) ||
    p.muni.toLowerCase().includes(normalizedQuery) ||
    p.submarket.toLowerCase().includes(normalizedQuery) ||
    (p.conedNet !== null && p.conedNet.toLowerCase().includes(normalizedQuery)) ||
    p.zoning.toLowerCase().includes(normalizedQuery) ||
    p.owner.toLowerCase().includes(normalizedQuery)
  );
}

/**
 * Deterministically selects a compelling real NYC industrial parcel on initial desk load.
 */
export function pickDefaultParcel(
  parcels: readonly ParcelRecord[],
  evals: readonly AtlasParcelEval[],
): ParcelRecord | null {
  let bestParcel: ParcelRecord | null = null;
  let bestScore = -1;

  for (let i = 0; i < parcels.length; i++) {
    const p = parcels[i];
    const ev = evals[i];
    if (!p || !ev) continue;
    if (p.jur !== 'NYC') continue;

    let score = 0;
    if (p.kwhProv === 'MET') score += 35;
    if (p.dobSwitchTier === '>1200A') score += 30;
    else if (p.dobSwitchTier === '601-1200A') score += 15;
    if (p.coned460vDistFt !== null && p.coned460vDistFt < 350) score += 25;
    if (!p.sfha) score += 20;
    if (p.zoning.startsWith('M')) score += 15;
    if (p.conedNet && !p.conedNws) score += 10;
    if (p.owner && !p.owner.includes('UNAVAILABLE')) score += 10;
    if (ev.verdict !== 'FAIL') score += 20;
    if (p.distToResFt >= 150) score += 10;

    if (
      score > bestScore ||
      (score === bestScore && bestParcel !== null && p.id < bestParcel.id)
    ) {
      bestScore = score;
      bestParcel = p;
    }
  }
  return bestParcel ?? parcels[0] ?? null;
}

export interface ShortlistEntry {
  readonly parcel: ParcelRecord;
  readonly evalData: AtlasParcelEval;
  readonly tag: 'NYC <25K' | 'NJ 4B' | 'NYC MET' | 'PARETO';
}

export function buildHighSignalShortlist(
  parcels: readonly ParcelRecord[],
  evals: readonly AtlasParcelEval[],
  activeIndices: readonly number[],
  limit = 18,
): ShortlistEntry[] {
  const nycExemptSites: { idx: number; score: number }[] = [];
  const njTop: { idx: number; score: number }[] = [];
  const others: { idx: number; score: number }[] = [];

  for (let k = 0; k < activeIndices.length; k++) {
    const i = activeIndices[k];
    if (i === undefined) continue;
    const p = parcels[i];
    const ev = evals[i];
    if (!p || !ev) continue;

    const verdictBoost = ev.verdict === 'PASS' ? 100 : ev.verdict === 'WARN' ? 40 : 0;
    const spareScore = Math.min(40, ev.realitySpareKw / 25);
    const rttScore = Math.max(0, 25 - ev.l3RttMs * 4);
    const dobScore = p.dobSwitchTier === '>1200A' ? 25 : p.dobSwitchTier === '601-1200A' ? 12 : 0;
    const score = verdictBoost + spareScore + rttScore + dobScore - (p.sfha ? 40 : 0);

    if (ev.isNycLl97ExemptSmall) {
      nycExemptSites.push({ idx: i, score });
    } else if (p.jur === 'NJ' && ev.verdict !== 'FAIL') {
      njTop.push({ idx: i, score: score + (p.utility === 'PSEG' ? 8 : 0) });
    } else {
      others.push({ idx: i, score: score + (p.kwhProv === 'MET' ? 15 : 0) });
    }
  }

  const byScoreDesc = (a: { idx: number; score: number }, b: { idx: number; score: number }) =>
    b.score - a.score || (parcels[a.idx]?.id ?? '').localeCompare(parcels[b.idx]?.id ?? '');

  nycExemptSites.sort(byScoreDesc);
  njTop.sort(byScoreDesc);
  others.sort(byScoreDesc);

  const chosen: ShortlistEntry[] = [];
  const seen = new Set<number>();

  const pushEntry = (idx: number, tag: ShortlistEntry['tag']) => {
    if (seen.has(idx) || chosen.length >= limit) return;
    const p = parcels[idx];
    const ev = evals[idx];
    if (!p || !ev) return;
    seen.add(idx);
    chosen.push({ parcel: p, evalData: ev, tag });
  };

  const maxEach = Math.ceil(limit / 2);
  let u = 0;
  let n = 0;
  while (
    chosen.length < limit &&
    (u < Math.min(nycExemptSites.length, maxEach) || n < Math.min(njTop.length, maxEach))
  ) {
    const uItem = nycExemptSites[u];
    if (uItem && u < maxEach) {
      pushEntry(uItem.idx, 'NYC <25K');
      u++;
    }
    const nItem = njTop[n];
    if (nItem && n < maxEach) {
      const ev = evals[nItem.idx];
      pushEntry(nItem.idx, ev?.isPareto ? 'PARETO' : 'NJ 4B');
      n++;
    }
  }

  for (const item of others) {
    if (chosen.length >= limit) break;
    const p = parcels[item.idx];
    pushEntry(item.idx, p?.jur === 'NJ' ? 'NJ 4B' : 'NYC MET');
  }

  return chosen;
}

/**
 * Formats a NYC BBL as B-BBBBB-LLLL or returns NJ PAMS PIN (replacing underscores with hyphens when formatted for prose if needed, or verbatim ID).
 */
export function formatParcelId(parcel: ParcelRecord): string {
  if (parcel.jur === 'NYC' && /^\d{10}$/.test(parcel.id)) {
    return `${parcel.id.slice(0, 1)}-${parcel.id.slice(1, 6)}-${parcel.id.slice(6, 10)}`;
  }
  return parcel.id;
}

/**
 * Builds supplementary inline citation proofs for parcel headline metrics.
 */
export function buildParcelHeadlineProofs(report: UnderwritingReport): {
  readonly allIn5Yr: SourceProof;
  readonly p90GoLive: SourceProof;
  readonly floodHazard: SourceProof;
  readonly identityArea: SourceProof;
  readonly capexTaxCrt: SourceProof;
} {
  const p = report.parcel;
  const annualKwh = report.electrical.tariff.annualKwh;
  const avgLl97AnnualUsd =
    (3 * report.ll97.effectiveAnnualCost2024Usd + 2 * report.ll97.effectiveAnnualCost2030Usd) / 5;
  const ll97PerKwh = annualKwh > 0 ? avgLl97AnnualUsd / annualKwh : 0;
  const capexTaxPerKwh = annualKwh > 0 ? report.capexTax.taxUsd / (5 * annualKwh) : 0;
  const allIn5YrUsdKwh = report.electrical.tariff.allInUsdKwh + ll97PerKwh + capexTaxPerKwh;

  const allIn5Yr: SourceProof = {
    id: 'headline-5yr-allin',
    metric: '5-Year Effective All-In Energy + Carbon + CapEx Tax',
    formula: 'AllIn_5yr = Tariff_$/kWh + Avg_LL97_2027_31 / kWh_yr + CapEx_SUT / (5 * kWh_yr)',
    substitutedInputs: `Tariff=$${report.electrical.tariff.allInUsdKwh.toFixed(4)}/kWh (${formatTariffSchedule(report.electrical.tariff.scheduleCode, p.utility)}), LL97_avg=$${Math.round(avgLl97AnnualUsd).toLocaleString('en-US')}/yr (+$${ll97PerKwh.toFixed(4)}), CapEx_SUT=$${Math.round(report.capexTax.taxUsd).toLocaleString('en-US')} (+$${capexTaxPerKwh.toFixed(4)})`,
    resultFormatted: `$${allIn5YrUsdKwh.toFixed(4)}/kWh (base tariff $${report.electrical.tariff.allInUsdKwh.toFixed(4)}/kWh)`,
    provenanceTier: report.electrical.tariff.provenanceTier,
    citation: `${report.electrical.tariff.proof.citation} + ${report.ll97.proof.citation}`,
    statutoryBasis:
      p.jur === 'NJ'
        ? 'Northern NJ avoids NYC LL97 entirely ($0/yr) while incurring 6.625% GPU CapEx sales tax (N.J.S.A. 54:32B-3; UEZ capped at $6,625/yr per certified entity), amortized across 60 months.'
        : 'NYC sub-20 MW pods are modelled at $0 GPU sales tax under N.Y. Tax Law § 1115(a)(37) post-S.10642 [ASSUMED IN RUN — subject to TSB-M-00(7)S 24/7 Internet-DC hosting qualification], while >25k GSF buildings face 1 RCNY § 103-14 LL97 carbon compliance.',
  };

  const mc = report.monteCarlo;
  const p90GoLive: SourceProof = {
    id: 'headline-p90-golive',
    metric: 'Monte Carlo P90 Guaranteed Online Date',
    formula: 'T_live = LoadStudy + max(max(Util, Permit) + 0.35·min(Util, Permit), Legal) + 0.55·SiteBuild + Comm',
    substitutedInputs: mc
      ? `Seed=${mc.seedHex} (${mc.draws} draws): LoadStudy=${mc.components.necLoadStudyDays}d, UtilMode=${mc.components.utilityAdequacyDays}d, PermitMode=${mc.components.permitReviewDays}d, Struct/Acoust=${mc.components.structuralAcousticDays}d`
      : 'Monte Carlo not computed',
    resultFormatted: mc
      ? `P50 ${Math.round(mc.p50Days)}d · P90 ${Math.round(mc.p90Days)}d · P99 ${Math.round(mc.p99Days)}d`
      : 'N/A',
    provenanceTier: 'MOD',
    citation:
      p.jur === 'NJ'
        ? 'N.J.A.C. 5:23-2.16(a) (20-business-day statutory UCC review) + NEC 220.87'
        : 'NYC Electrical Code / 1 RCNY § 4000-01 (DOB EPR) + ConEd General Rule 9.2',
    statutoryBasis:
      p.jur === 'NJ'
        ? 'NJ Uniform Construction Code N.J.A.C. 5:23-2.16(a) mandates municipal subcode plan review within 20 business days; NEC 220.87(2) adds a 30-day load logger study (+5d PE report) unless 12-month utility IDR demand bills are obtained pre-close.'
        : 'Under 1 RCNY § 4000-01, NYC DOB Electrical Plan Review prohibits work prior to approval (6–14+ weeks) whenever installation >= 1,000 kVA or tapping >= 1,000 kVA at/upstream of the 2nd-level OCPD.',
  };

  const floodHazard: SourceProof = {
    id: 'headline-fema-flood',
    metric: 'FEMA / NJDEP 100-Year Flood Hazard (SFHA)',
    formula: 'SFHA === (FloodZone in {AE, VE, A, AO, AH}) from PLUTO firm07/pfirm15 + FEMA NFHL L28 / NJDEP L43',
    substitutedInputs: `Zone=${p.floodZone}, SFHA=${p.sfha ? 'YES' : 'NO'}, BFE=${p.bfeFt !== null ? `${p.bfeFt} ft NAVD88` : 'N/A'}, SourceProv=${p.floodProv}`,
    resultFormatted: p.sfha
      ? `FAIL — FEMA ${p.floodZone} SFHA`
      : `Zone ${p.floodZone} (${p.floodZone === 'X500' ? '500-yr' : 'Minimal Flood Risk'})`,
    provenanceTier: 'REC',
    citation:
      p.jur === 'NYC'
        ? 'NYC PLUTO firm07_flag / pfirm15_flag + FEMA NFHL MapServer/28 + 2022 NYCBC Appendix G'
        : 'NJDEP Hydrography/MapServer/43 + FEMA NFHL MapServer/28 (N.J.A.C. 7:13 Flood Hazard Area Control Act)',
    statutoryBasis:
      '2022 NYCBC Appendix G, NJDEP N.J.A.C. 7:13, and ASCE 24 Class 4 require electrical switchgear and critical mechanical gear in Special Flood Hazard Areas to be elevated at or above Design Flood Elevation (BFE + 2 ft freeboard).',
  };

  const identityArea: SourceProof = {
    id: 'headline-identity-area',
    metric: 'Parcel Identity, Owner & Floor Area Provenance',
    formula:
      p.jur === 'NYC'
        ? 'Direct public record from NYC DCP PLUTO (64uk-42ks): bldgarea, lotarea, ownername, zonedist1'
        : 'NJGIN MOD-IV Lot Acres & Improvement Value -> GSF = min(sqrt(0.42·LotSf·(Imprvt/85)), LotSf·FAR, 2.5·Imprvt/85)',
    substitutedInputs:
      p.jur === 'NYC'
        ? `BBL=${formatParcelId(p)}, BuildingArea=${p.bldgSf.toLocaleString('en-US')} sf [REC], LotArea=${p.lotSf.toLocaleString('en-US')} sf [REC], Zoning=${p.zoning}, Owner=${p.owner}`
        : `ParcelPin=${p.id.replace(/_/g, '-')}, LotAcres=${(p.lotSf / 43560).toFixed(2)} ac [REC], ImprovementVal=$${(p.imprvtVal ?? 0).toLocaleString('en-US')} [REC], ModelledArea=${p.bldgSf.toLocaleString('en-US')} sf [MOD], Owner=REDACTED`,
    resultFormatted: `${p.bldgSf.toLocaleString('en-US')} sq ft [${p.areaProv}] · Owner [${p.ownerProv}]`,
    provenanceTier: p.areaProv === 'REC' ? 'REC' : 'MOD',
    citation:
      p.jur === 'NYC'
        ? 'NYC Department of City Planning PLUTO (Socrata 64uk-42ks)'
        : "NJGIN Composite MOD-IV Parcels + NJ Daniel's Law (P.L. 2020, c. 125)",
    statutoryBasis:
      p.jur === 'NJ'
        ? "NJGIN MOD-IV public parcel feeds leave OWNER_NAME blank statewide consistent with NJ Daniel's Law (P.L. 2020, c. 125) privacy redaction policy, and runtime/export layers suppress NJ mailing street addresses to prevent covered-person residential address exposure. Because NJGIN omits numeric square footage, gross floor area is transparently modelled from recorded lot acreage and tax-assessed improvement value (never unprojected Web Mercator polygon area)."
        : 'NYC PLUTO records authoritative tax-lot gross floor area (bldgarea), zoning district, building class, and recorded owner entity name.',
  };

  const inCrtZone = isManhattanCrtZone(p);
  const capexTaxCrt: SourceProof = {
    id: 'headline-tax-crt',
    metric: 'GPU CapEx Sales Tax & NYC Commercial Rent Tax (CRT)',
    formula:
      p.jur === 'NJ'
        ? 'NJ Sales Tax = 6.625% * GpuCapex - (UEZ ? $6,625 : $0); CRT = $0'
        : 'NY Sales Tax = $0 [ASSUMED IN RUN: <20 MW Internet-DC per Tax Law § 1115(a)(37)]; CRT = 3.9% * R_tax * min(1, max(0, (R_tax - $250k) / $50k)) if Manhattan <96th St',
    substitutedInputs: `Jur=${p.jur}, GpuCapex=$${report.capexTax.gpuCapexUsd.toLocaleString('en-US')}, UEZ=${p.njUezFlag ? 'YES' : 'NO'}, CrtZone=${inCrtZone ? 'YES' : 'NO'}, TaxableRent=$${Math.round(report.crt.taxableBaseRentUsdYr).toLocaleString('en-US')}/yr`,
    resultFormatted: `CapEx SUT $${Math.round(report.capexTax.taxUsd).toLocaleString('en-US')} · CRT $${Math.round(report.crt.annualCrtUsd).toLocaleString('en-US')}/yr`,
    provenanceTier: 'STAT',
    citation:
      p.jur === 'NJ'
        ? 'N.J.S.A. 54:32B-3 (6.625% SUT) & N.J.S.A. 52:27H-79 (UEZ $100k/yr purchase cap)'
        : 'N.Y. Tax Law § 1115(a)(37) (sub-20 MW exemption post-S.10642) & NYC Admin. Code § 11-701(6) / 19 RCNY § 7-01',
    statutoryBasis:
      p.jur === 'NJ'
        ? 'New Jersey provides no general data center sales tax exemption; UEZ relief is capped at $100,000/yr of exempt purchases ($6,625/yr maximum tax savings per certified entity).'
        : 'Sub-20 MW Internet-facing edge compute hardware is eligible for NY 8.875% sales tax exemption under § 1115(a)(37) & TSB-M-00(7)S [ASSUMED IN RUN — confirm qualifying 24/7 Internet-DC API hosting vs non-exempt private enterprise compute pre-close]; separately metered power (19 RCNY § 7-01) is excluded from NYC CRT base rent while § 11-701(6) includes licensees in the definition of Tenant.',
    ...(p.jur === 'NYC' ? { verbatimExcerpt: 'lessee, sublessee, licensee, or concessionaire' } : {}),
  };

  return {
    allIn5Yr,
    p90GoLive,
    floodHazard,
    identityArea,
    capexTaxCrt,
  };
}
