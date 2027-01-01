/**
 * Unified 6-Gate Reality Engine, Canonical Batch Evaluator, Naive 4.0 W/sq ft vs Reality Flip,
 * and Seeded 500-Draw Monte Carlo Go-Live Date Solver.
 * Zero non-deterministic RNG; bit-reproducible across browsers and Vitest.
 */

import { registerDatasetWarmupHook } from './dataLoader';
import {
  computeConEdSc9Tariff,
  computeOtherNjUtilityTariff,
  computePsegLplTariff,
  estimateDatasetServicesFast,
  evaluateParcelElectrical,
  formatStrictLessKw,
  hasVerifiedDemandRecords,
  NAIVE_BENCHMARK_WATTS_PER_SF,
  type ParcelElectricalModel,
} from './electrical';
import {
  buildTargetIxpFiberEvaluation,
  CANONICAL_IXP_COORDS,
  evaluateParcelFiber,
  type FiberEvaluation,
} from './fiber';
import {
  formatDeratePct,
  formatDisplayComparison,
  formatLl97Status,
  formatTariffSchedule,
  formatUpsArchitecture,
} from './formatters';
import {
  computeCapexSalesTax,
  computeCrtLiability,
  computeFastLl97Scalar,
  computeLl97Exposure,
  computePodInstallationKva,
  evaluateLegalShield,
  evaluatePermittingClock,
  evaluateZoningGate,
  isManhattanCrtZone,
  mapRawEspmType,
  resolveAnnualSpaceRentUsd,
  type CapexSalesTaxResult,
  type CrtTaxResult,
  type LegalShieldAudit,
  type Ll97Result,
  type PermittingClockResult,
  type ZoningGateResult,
} from './legal';
import {
  createSeededRng,
  fnv1a32,
  formatIntCommas,
  percentileSorted,
  sampleTriangular,
} from './prng';
import {
  computeThermalEnvelope,
  coolingTopologyToParams,
  evaluateFireUpsGate,
  evaluateFreezeLoop,
  evaluateLl77WaterGate,
  evaluateParcelThermalPhysical,
  evaluatePeakAcousticMitigation,
  evaluateStructuralSlab,
  type AcousticResult,
  type ParcelThermalEvaluation,
} from './thermal';
import type {
  ComplianceRegime,
  GateResult,
  GateStatus,
  IxpId,
  MonteCarloSchedule,
  ParcelRecord,
  PodStackConfig,
  RfpId,
} from './types';

export { NAIVE_BENCHMARK_WATTS_PER_SF };
export const PARETO_MAX_P90_DAYS = 90;

export const DEFAULT_POD_STACK: PodStackConfig = {
  cooling: 'dry_yard_1000',
  itClass: 'W45',
  fwsGlycolPct: 40,
  ups: 'vrla_65kwh',
  occupancy: 'non_exclusive_license',
  tapTopology: 'downstream_2nd_ocpd',
  lienWaiverUcc1: true,
  snda: true,
  ll97Strategy: 'tier4_rec',
  powerBilling: 'cost_reimb',
  bidDays: 60,
  acousticPkg: true,
  ownerHasDecarbPlan: false,
  hostHasRiderJBIR: false,
  isHighTension: false,
  floorLevel: 0,
  assumesHost12MoIdr: false,
  dualIsoFailover: false,
};

export type ParcelVerdict = 'CLEARED' | 'MITIGABLE' | 'FAIL';
export type CanonicalGateId = 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6';

export interface UnderwritingReport {
  readonly parcel: ParcelRecord;
  readonly podItKw: number;
  readonly boxCount: number;
  readonly podWallKw: number;
  readonly annualWallKw: number;
  readonly loadFactor: number;
  readonly stack: PodStackConfig;
  readonly overallVerdict: ParcelVerdict;
  readonly naivePass4W: boolean;
  readonly naiveSpareKw: number;
  readonly realitySpareKw: number;
  readonly electrical: ParcelElectricalModel;
  readonly thermal: ParcelThermalEvaluation;
  readonly ll97: Ll97Result;
  readonly permit: PermittingClockResult;
  readonly zoning: ZoningGateResult;
  readonly crt: CrtTaxResult;
  readonly capexTax: CapexSalesTaxResult;
  readonly legalShield: LegalShieldAudit;
  readonly fiber: FiberEvaluation;
  readonly gates: readonly [
    GateResult,
    GateResult,
    GateResult,
    GateResult,
    GateResult,
    GateResult,
  ];
  readonly monteCarlo: MonteCarloSchedule | null;
}

export interface FastParcelVerdict {
  readonly id: string;
  readonly jur: 'NYC' | 'NJ';
  readonly naivePass: boolean;
  readonly naiveSpareKw: number;
  readonly realityVerdict: ParcelVerdict;
  readonly realitySpareKw: number;
  readonly primaryFailReason: string | null;
  readonly allInUsdKwh: number;
  readonly ll97Annual2024Usd: number;
  readonly p90ApproxDays: number;
  readonly isParetoCandidate: boolean;
}

export interface RealityFlipSummary {
  readonly totalAudited: number;
  readonly naivePassCount: number;
  readonly realityClearedCount: number;
  readonly realityMitigableCount: number;
  readonly realityFailCount: number;
  readonly paretoCount: number;
  readonly naivePaperMw: number;
  readonly realityClearedMw: number;
  readonly paperMwEliminatedPct: number;
  readonly verdicts: readonly FastParcelVerdict[];
}

export interface CanonicalBatchParcelEval {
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
  readonly primaryFailGate: CanonicalGateId | null;
  readonly primaryFailReason: string | null;
  readonly allInUsdKwh: number;
  readonly ll97Annual2024Usd: number;
  readonly p90ApproxDays: number;
  readonly isPareto: boolean;
  readonly isNycLl97ExemptSmall: boolean;
  readonly floorRttMs: number;
  readonly l3RttMs: number;
}

/**
 * Canonical schedule-only Monte Carlo RNG seed key.
 * Keys strictly on parcel identity and actual physical/utility/permitting/legal schedule component parameters
 * so economically or physically non-schedule toggles (e.g. ll97Strategy on exempt sites, rent, CapEx, bidDays)
 * can NEVER perturb Monte Carlo random draws.
 */
export function buildCanonicalMcScheduleKey(params: {
  readonly parcel: Pick<ParcelRecord, 'id' | 'jur' | 'conedNws' | 'conedLsrv'>;
  readonly loadStudyDaysAdded: number;
  readonly permitMin: number;
  readonly permitMode: number;
  readonly permitMax: number;
  readonly structAcoustBase: number;
  readonly legalDays: number;
}): string {
  const isNyc = params.parcel.jur === 'NYC';
  const utilMin = isNyc ? 14 : 10;
  const utilMode = params.parcel.conedNws
    ? 95
    : params.parcel.conedLsrv
      ? 38
      : isNyc
        ? 24
        : 15;
  const utilMax = params.parcel.conedNws
    ? 240
    : params.parcel.conedLsrv
      ? 85
      : isNyc
        ? 45
        : 28;
  return `MC|${params.parcel.id}|${params.loadStudyDaysAdded}|${utilMin},${utilMode},${utilMax}|${params.permitMin},${params.permitMode},${params.permitMax}|${params.structAcoustBase}|${params.legalDays}`;
}

/**
 * Fast 500-draw Monte Carlo breach-probability evaluator executing the 100% bit-identical
 * FNV-1a + Mulberry32 + Triangular RNG stream as runMonteCarloSchedule() without sorting or histogram allocation.
 */
export function computeMonteCarloBreachProbFast(params: {
  readonly parcel: ParcelRecord;
  readonly cooling: PodStackConfig['cooling'];
  readonly itClass: PodStackConfig['itClass'];
  readonly fwsGlycolPct: number;
  readonly ups: PodStackConfig['ups'];
  readonly upsKwh?: number;
  readonly occupancy: PodStackConfig['occupancy'];
  readonly tapTopology: PodStackConfig['tapTopology'];
  readonly lienWaiverUcc1: boolean;
  readonly snda: boolean;
  readonly ll97Strategy: PodStackConfig['ll97Strategy'];
  readonly powerBilling: PodStackConfig['powerBilling'];
  readonly acousticPkg: boolean;
  readonly assumesHost12MoIdr: boolean;
  readonly isHighTension: boolean;
  readonly floorLevel: number;
  readonly podWallKw: number;
  readonly bidDays: number;
  readonly targetLiveDays?: number;
  readonly loadStudyDaysAdded: number;
  readonly permitMin: number;
  readonly permitMode: number;
  readonly permitMax: number;
  readonly structAcoustBase: number;
  readonly legalDays: number;
  readonly draws?: number;
}): number {
  const draws = params.draws ?? 500;
  const canonicalKey = buildCanonicalMcScheduleKey({
    parcel: params.parcel,
    loadStudyDaysAdded: params.loadStudyDaysAdded,
    permitMin: params.permitMin,
    permitMode: params.permitMode,
    permitMax: params.permitMax,
    structAcoustBase: params.structAcoustBase,
    legalDays: params.legalDays,
  });

  const { next } = createSeededRng(canonicalKey);
  const isNyc = params.parcel.jur === 'NYC';
  const utilityBaseMin = isNyc ? 14 : 10;
  const utilityBaseMode = params.parcel.conedNws
    ? 95
    : params.parcel.conedLsrv
      ? 38
      : isNyc
        ? 24
        : 15;
  const utilityBaseMax = params.parcel.conedNws
    ? 240
    : params.parcel.conedLsrv
      ? 85
      : isNyc
        ? 45
        : 28;

  const necLoadStudyDays = params.loadStudyDaysAdded;
  const permitMin = params.permitMin;
  const permitMode = params.permitMode;
  const permitMax = params.permitMax;
  const structAcoustBase = params.structAcoustBase;
  const legalDays = params.legalDays;
  const contractualDeadlineDays =
    params.targetLiveDays !== undefined
      ? Math.min(params.bidDays, params.targetLiveDays)
      : params.bidDays;

  let breachCount = 0;
  for (let i = 0; i < draws; i++) {
    const loadStudy = necLoadStudyDays > 0 ? sampleTriangular(next, 30, 35, 42) : 0;
    const utilReview = sampleTriangular(next, utilityBaseMin, utilityBaseMode, utilityBaseMax);
    const permitReview = sampleTriangular(next, permitMin, permitMode, permitMax);
    const permitAndUtility =
      Math.max(utilReview, permitReview) + 0.35 * Math.min(utilReview, permitReview);
    const siteBuild =
      sampleTriangular(next, 10, 14, 24) +
      (structAcoustBase > 0
        ? sampleTriangular(next, structAcoustBase * 0.85, structAcoustBase, structAcoustBase * 1.25)
        : 0);
    const legalClose =
      legalDays > 0 ? sampleTriangular(next, legalDays * 0.7, legalDays, legalDays * 1.4) : 0;
    const commissioning = sampleTriangular(next, 5, 7, 11);

    const totalDays =
      loadStudy +
      Math.max(permitAndUtility, legalClose) +
      siteBuild * 0.55 +
      commissioning;
    if (totalDays > contractualDeadlineDays) {
      breachCount++;
    }
  }
  return breachCount / draws;
}

const SHARED_BID_GT_COUNTS = new Uint16Array(260);

/**
 * Single-pass 500-draw Monte Carlo suffix-bucket evaluator returning exact bit-identical
 * breachProbAtBid(b) across ALL integer bidDays b in [minBid, maxBid] simultaneously (~25 us).
 * Uses a module-private Uint16Array scratch buffer (`outBreachCounts[b - minBid] = #{draws > b}`).
 */
export function computeMonteCarloBidSweepFast(
  params: {
    readonly parcel: ParcelRecord;
    readonly cooling: PodStackConfig['cooling'];
    readonly itClass: PodStackConfig['itClass'];
    readonly fwsGlycolPct: number;
    readonly ups: PodStackConfig['ups'];
    readonly upsKwh?: number;
    readonly occupancy: PodStackConfig['occupancy'];
    readonly tapTopology: PodStackConfig['tapTopology'];
    readonly lienWaiverUcc1: boolean;
    readonly snda: boolean;
    readonly ll97Strategy: PodStackConfig['ll97Strategy'];
    readonly powerBilling: PodStackConfig['powerBilling'];
    readonly acousticPkg: boolean;
    readonly assumesHost12MoIdr: boolean;
    readonly isHighTension: boolean;
    readonly floorLevel: number;
    readonly podWallKw: number;
    readonly loadStudyDaysAdded: number;
    readonly permitMin: number;
    readonly permitMode: number;
    readonly permitMax: number;
    readonly structAcoustBase: number;
    readonly legalDays: number;
    readonly minBid: number;
    readonly maxBid: number;
    readonly draws?: number;
    readonly canonicalKey?: string;
    readonly maxAllowedBreaches?: Int16Array;
  },
  outBreachCounts: Uint16Array,
): number {
  const draws = params.draws ?? 500;
  const minBid = params.minBid;
  const maxBid = params.maxBid;
  SHARED_BID_GT_COUNTS.fill(0, minBid, maxBid + 2);

  const canonicalKey =
    params.canonicalKey ??
    buildCanonicalMcScheduleKey({
      parcel: params.parcel,
      loadStudyDaysAdded: params.loadStudyDaysAdded,
      permitMin: params.permitMin,
      permitMode: params.permitMode,
      permitMax: params.permitMax,
      structAcoustBase: params.structAcoustBase,
      legalDays: params.legalDays,
    });

  let a = fnv1a32(canonicalKey) >>> 0;
  const isNyc = params.parcel.jur === 'NYC';
  const utilMin = isNyc ? 14 : 10;
  const utilMode = params.parcel.conedNws
    ? 95
    : params.parcel.conedLsrv
      ? 38
      : isNyc
        ? 24
        : 15;
  const utilMax = params.parcel.conedNws
    ? 240
    : params.parcel.conedLsrv
      ? 85
      : isNyc
        ? 45
        : 28;
  const utilSpan = utilMax - utilMin;
  const utilFc = (utilMode - utilMin) / utilSpan;
  const utilL = utilSpan * (utilMode - utilMin);
  const utilR = utilSpan * (utilMax - utilMode);

  const necLoadStudyDays = params.loadStudyDaysAdded;
  const pMin = params.permitMin;
  const pMode = Math.min(Math.max(params.permitMode, pMin), params.permitMax);
  const pMax = params.permitMax;
  const pSpan = pMax - pMin;
  const pFc = pSpan > 0 ? (pMode - pMin) / pSpan : 0;
  const pL = pSpan * (pMode - pMin);
  const pR = pSpan * (pMax - pMode);

  const saBase = params.structAcoustBase;
  const saMin = saBase * 0.85;
  const saMax = saBase * 1.25;
  const saSpan = saMax - saMin;
  const saFc = saBase > 0 ? (saBase - saMin) / saSpan : 0;
  const saL = saSpan * (saBase - saMin);
  const saR = saSpan * (saMax - saBase);

  const legBase = params.legalDays;
  const legMin = legBase * 0.7;
  const legMax = legBase * 1.4;
  const legSpan = legMax - legMin;
  const legFc = legBase > 0 ? (legBase - legMin) / legSpan : 0;
  const legL = legSpan * (legBase - legMin);
  const legR = legSpan * (legMax - legBase);

  // Hoist constant triangular parameters for loadStudy [30,35,42], siteBuild [10,14,24], commissioning [5,7,11]
  const lsFc = 5 / 12;
  const sbFc = 4 / 14;
  const cmFc = 2 / 6;

  for (let i = 0; i < draws; i++) {
    let loadStudy = 0;
    if (necLoadStudyDays > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      loadStudy = u < lsFc ? 30 + Math.sqrt(u * 60) : 42 - Math.sqrt((1 - u) * 84);
    }

    a = (a + 0x6d2b79f5) | 0;
    let t1 = Math.imul(a ^ (a >>> 15), 1 | a);
    t1 = (t1 + Math.imul(t1 ^ (t1 >>> 7), 61 | t1)) ^ t1;
    const u1 = ((t1 ^ (t1 >>> 14)) >>> 0) / 4294967296;
    const utilReview =
      u1 < utilFc ? utilMin + Math.sqrt(u1 * utilL) : utilMax - Math.sqrt((1 - u1) * utilR);

    let permitReview = pMin;
    if (pSpan > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t2 = Math.imul(a ^ (a >>> 15), 1 | a);
      t2 = (t2 + Math.imul(t2 ^ (t2 >>> 7), 61 | t2)) ^ t2;
      const u2 = ((t2 ^ (t2 >>> 14)) >>> 0) / 4294967296;
      permitReview = u2 < pFc ? pMin + Math.sqrt(u2 * pL) : pMax - Math.sqrt((1 - u2) * pR);
    }

    const permitAndUtility =
      Math.max(utilReview, permitReview) + 0.35 * Math.min(utilReview, permitReview);

    a = (a + 0x6d2b79f5) | 0;
    let t3 = Math.imul(a ^ (a >>> 15), 1 | a);
    t3 = (t3 + Math.imul(t3 ^ (t3 >>> 7), 61 | t3)) ^ t3;
    const u3 = ((t3 ^ (t3 >>> 14)) >>> 0) / 4294967296;
    let siteBuild = u3 < sbFc ? 10 + Math.sqrt(u3 * 56) : 24 - Math.sqrt((1 - u3) * 140);

    if (saBase > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t4 = Math.imul(a ^ (a >>> 15), 1 | a);
      t4 = (t4 + Math.imul(t4 ^ (t4 >>> 7), 61 | t4)) ^ t4;
      const u4 = ((t4 ^ (t4 >>> 14)) >>> 0) / 4294967296;
      siteBuild += u4 < saFc ? saMin + Math.sqrt(u4 * saL) : saMax - Math.sqrt((1 - u4) * saR);
    }

    let legalClose = 0;
    if (legBase > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t5 = Math.imul(a ^ (a >>> 15), 1 | a);
      t5 = (t5 + Math.imul(t5 ^ (t5 >>> 7), 61 | t5)) ^ t5;
      const u5 = ((t5 ^ (t5 >>> 14)) >>> 0) / 4294967296;
      legalClose =
        u5 < legFc ? legMin + Math.sqrt(u5 * legL) : legMax - Math.sqrt((1 - u5) * legR);
    }

    a = (a + 0x6d2b79f5) | 0;
    let t6 = Math.imul(a ^ (a >>> 15), 1 | a);
    t6 = (t6 + Math.imul(t6 ^ (t6 >>> 7), 61 | t6)) ^ t6;
    const u6 = ((t6 ^ (t6 >>> 14)) >>> 0) / 4294967296;
    const commissioning = u6 < cmFc ? 5 + Math.sqrt(u6 * 12) : 11 - Math.sqrt((1 - u6) * 24);

    const totalDays =
      loadStudy +
      Math.max(permitAndUtility, legalClose) +
      siteBuild * 0.55 +
      commissioning;

    const maxIntBelow = Number.isInteger(totalDays) ? totalDays - 1 : Math.floor(totalDays);
    if (maxIntBelow >= minBid) {
      const idx = maxIntBelow > maxBid ? maxBid + 1 : maxIntBelow;
      SHARED_BID_GT_COUNTS[idx]!++;
    }

    // Exact integer-monotone branch-and-bound checkpoint every 64 draws (0 approximation error)
    if (params.maxAllowedBreaches && (i & 63) === 63) {
      let run = SHARED_BID_GT_COUNTS[maxBid + 1]!;
      let anyBidStillViable = false;
      for (let b = maxBid; b >= minBid; b--) {
        run += SHARED_BID_GT_COUNTS[b]!;
        if (run <= params.maxAllowedBreaches[b - minBid]!) {
          anyBidStillViable = true;
          break;
        }
      }
      if (!anyBidStillViable) {
        return -1;
      }
    }
  }

  let running = SHARED_BID_GT_COUNTS[maxBid + 1]!;
  for (let b = maxBid; b >= minBid; b--) {
    running += SHARED_BID_GT_COUNTS[b]!;
    outBreachCounts[b - minBid] = running;
  }
  return draws;
}

interface CachedMcBase {
  readonly seed: number;
  readonly seedHex: string;
  readonly sortedSamples: Float64Array;
  readonly p10Days: number;
  readonly p50Days: number;
  readonly p90Days: number;
  readonly p99Days: number;
  readonly minDays: number;
  readonly maxDays: number;
  readonly histogramBins: MonteCarloSchedule['histogramBins'];
}

const MC_SCHEDULE_CACHE = new Map<string, CachedMcBase>();
const MAX_MC_SCHEDULE_CACHE = 4096;

function countSamplesStrictlyAbove(sorted: Float64Array, threshold: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((sorted[mid] ?? 0) > threshold) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  return sorted.length - lo;
}

export function runMonteCarloSchedule(params: {
  readonly parcel: ParcelRecord;
  readonly stack: PodStackConfig;
  readonly podWallKw: number;
  readonly hostServiceKva: number;
  readonly loadStudyDaysAdded: number;
  readonly permit: PermittingClockResult;
  readonly thermal: ParcelThermalEvaluation;
  readonly legalShield: LegalShieldAudit;
  readonly requiresZoneX?: boolean;
  readonly targetLiveDays?: number;
  readonly draws?: number;
}): MonteCarloSchedule {
  const draws = params.draws ?? 500;
  const necLoadStudyDays = params.loadStudyDaysAdded;
  const utilityBaseMin = params.parcel.jur === 'NYC' ? 14 : 10;
  const utilityBaseMode =
    params.parcel.conedNws
      ? 95
      : params.parcel.conedLsrv
        ? 38
        : params.parcel.jur === 'NYC'
          ? 24
          : 15;
  const utilityBaseMax =
    params.parcel.conedNws
      ? 240
      : params.parcel.conedLsrv
        ? 85
        : params.parcel.jur === 'NYC'
          ? 45
          : 28;

  const permitMin = params.permit.minCalendarDays;
  const permitMode = params.permit.modalCalendarDays;
  const permitMax = params.permit.maxCalendarDays;

  const acMitigation = evaluatePeakAcousticMitigation({
    parcel: params.parcel,
    cooling: params.stack.cooling,
    hasAcousticPkg: params.stack.acousticPkg,
    boxCount: params.thermal.structural.boxCount,
    peakEnvelopeFanSpeedRatio: params.thermal.peakEnvelopeFanSpeedRatio,
    envelopePeakAcoustic: params.thermal.envelopePeakAcoustic,
    skipProof: true,
  });

  const sfhaPlatformFeasible =
    !params.requiresZoneX &&
    params.parcel.sfha &&
    params.parcel.floodZone !== 'VE' &&
    (params.parcel.bfeFt ?? 9) + 2 <= 14;
  const structAcoustBase =
    params.thermal.structural.scheduleDaysAdded +
    params.thermal.waterLl77.scheduleDaysAdded +
    params.thermal.fireUps.scheduleDaysAdded +
    acMitigation.retrofitDays +
    (sfhaPlatformFeasible ? 15 : 0);

  const legalDays = params.legalShield.scheduleDaysAdded;

  const canonicalKey = buildCanonicalMcScheduleKey({
    parcel: params.parcel,
    loadStudyDaysAdded: necLoadStudyDays,
    permitMin,
    permitMode,
    permitMax,
    structAcoustBase,
    legalDays,
  });

  const contractualDeadlineDays =
    params.targetLiveDays !== undefined
      ? Math.min(params.stack.bidDays, params.targetLiveDays)
      : params.stack.bidDays;

  const cacheKey = `${canonicalKey}|${draws}`;
  let base = MC_SCHEDULE_CACHE.get(cacheKey);
  if (!base) {
    const { seed, seedHex, next } = createSeededRng(canonicalKey);
    const samples = new Float64Array(draws);

    for (let i = 0; i < draws; i++) {
      const loadStudy = necLoadStudyDays > 0 ? sampleTriangular(next, 30, 35, 42) : 0;
      const utilReview = sampleTriangular(next, utilityBaseMin, utilityBaseMode, utilityBaseMax);
      const permitReview = sampleTriangular(next, permitMin, permitMode, permitMax);
      const permitAndUtility =
        Math.max(utilReview, permitReview) + 0.35 * Math.min(utilReview, permitReview);
      const siteBuild =
        sampleTriangular(next, 10, 14, 24) +
        (structAcoustBase > 0
          ? sampleTriangular(
              next,
              structAcoustBase * 0.85,
              structAcoustBase,
              structAcoustBase * 1.25,
            )
          : 0);
      const legalClose =
        legalDays > 0 ? sampleTriangular(next, legalDays * 0.7, legalDays, legalDays * 1.4) : 0;
      const commissioning = sampleTriangular(next, 5, 7, 11);

      samples[i] =
        loadStudy + Math.max(permitAndUtility, legalClose) + siteBuild * 0.55 + commissioning;
    }

    samples.sort();
    const p10Days = percentileSorted(samples, 0.1);
    const p50Days = percentileSorted(samples, 0.5);
    const p90Days = percentileSorted(samples, 0.9);
    const p99Days = percentileSorted(samples, 0.99);
    const minDays = samples[0] ?? 0;
    const maxDays = samples[draws - 1] ?? minDays;

    const numBins = 10;
    const span = Math.max(10, maxDays - minDays);
    const binWidth = span / numBins;
    const counts = new Array<number>(numBins).fill(0);
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i] ?? minDays;
      const idx = Math.min(numBins - 1, Math.floor((v - minDays) / binWidth));
      counts[idx] = (counts[idx] ?? 0) + 1;
    }
    const histogramBins = counts.map((count, i) => ({
      binStart: Math.round(minDays + i * binWidth),
      binEnd: Math.round(minDays + (i + 1) * binWidth),
      count,
    }));

    base = {
      seed,
      seedHex,
      sortedSamples: samples,
      p10Days,
      p50Days,
      p90Days,
      p99Days,
      minDays,
      maxDays,
      histogramBins,
    };
    if (MC_SCHEDULE_CACHE.size >= MAX_MC_SCHEDULE_CACHE) {
      MC_SCHEDULE_CACHE.clear();
    }
    MC_SCHEDULE_CACHE.set(cacheKey, base);
  }

  const breachCount = countSamplesStrictlyAbove(base.sortedSamples, contractualDeadlineDays);

  return {
    seed: base.seed,
    seedHex: base.seedHex,
    draws,
    p10Days: base.p10Days,
    p50Days: base.p50Days,
    p90Days: base.p90Days,
    p99Days: base.p99Days,
    minDays: base.minDays,
    maxDays: base.maxDays,
    breachProbAtBid: breachCount / draws,
    histogramBins: base.histogramBins,
    components: {
      necLoadStudyDays,
      utilityAdequacyDays: utilityBaseMode,
      permitReviewDays: permitMode,
      structuralAcousticDays: structAcoustBase,
      commissioningDays: 7,
    },
  };
}

export interface Mode2UnderwriteContext {
  readonly rfpId: RfpId;
  readonly targetIxpIds: readonly IxpId[];
  readonly maxLatencyMs: number;
  readonly maxAllInPowerUsdKwh: number;
  readonly targetLiveDays: number;
  readonly requiredSlaPct: number;
  readonly requiresZoneX: boolean;
  readonly requiresSnda: boolean;
  readonly requiresLienWaiver: boolean;
  readonly complianceRegimes: readonly ComplianceRegime[];
  readonly floodMitigated: boolean;
  readonly acousticMitigated: boolean;
  readonly acousticHardFailed: boolean;
  readonly acousticRetrofitDays?: number;
  readonly mitigatedAcoustic?: AcousticResult;
  readonly slippageDays: number;
}

/**
 * Full 6-Gate Underwriting Engine for a single parcel.
 */
export function underwriteParcel(
  parcel: ParcelRecord,
  options?: {
    readonly podItKw?: number;
    readonly boxCount?: number;
    readonly loadFactor?: number;
    readonly stack?: PodStackConfig;
    readonly includeMonteCarlo?: boolean;
    readonly mode2Context?: Mode2UnderwriteContext;
  },
): UnderwritingReport {
  const podItKw = options?.podItKw ?? 400;
  const loadFactor = options?.loadFactor ?? 0.9;
  const stack = options?.stack ?? DEFAULT_POD_STACK;
  const m2 = options?.mode2Context;
  const boxCount = Math.max(1, options?.boxCount ?? Math.ceil(podItKw / 500));
  const totalFootprintSf = 70 * boxCount;

  const thermal = evaluateParcelThermalPhysical(parcel, {
    podItKw,
    boxCount,
    cooling: stack.cooling,
    itClass: stack.itClass,
    fwsGlycolPct: stack.fwsGlycolPct,
    ups: stack.ups,
    upsKwh: stack.upsKwh,
    acousticPkg: stack.acousticPkg,
    floorLevel: stack.floorLevel ?? 0,
  });

  const annualWallKw = thermal.annualWallKw;
  const peakWallKw = thermal.envelopePeakFacilityKw;

  const electrical = evaluateParcelElectrical(parcel, {
    podWallKw: peakWallKw,
    annualWallKw,
    billingDemandKw: peakWallKw,
    loadFactor,
    isHighTension: stack.isHighTension,
    hostHasRiderJBIR: stack.hostHasRiderJBIR,
    assumesHost12MoIdr: stack.assumesHost12MoIdr,
    ...(m2 ? { requestedSlaPct: m2.requiredSlaPct } : {}),
  });

  const espmCategory = mapRawEspmType(parcel.espmType);
  const ll97 = computeLl97Exposure({
    jur: parcel.jur,
    buildingGsf: parcel.bldgSf,
    sameLotTotalGsf: parcel.sameLotGsf,
    espmCategory,
    baselineTco2e: parcel.ghgTons ?? undefined,
    ownerHasDecarbPlan: stack.ownerHasDecarbPlan,
    boxWallKw: annualWallKw,
    loadFactor,
    boxFootprintSf: totalFootprintSf,
    strategy: stack.ll97Strategy,
  });

  const podKva = computePodInstallationKva(peakWallKw);
  const permit = evaluatePermittingClock({
    jur: parcel.jur,
    podKva,
    hostServiceKva: electrical.estimatedServiceKva,
    existingLoadKva: electrical.headroom.necCommittedKva,
    tapTopology: stack.tapTopology,
    isHighTension: stack.isHighTension,
  });

  const zoning = evaluateZoningGate(parcel);

  const resolvedAnnualRentUsd = resolveAnnualSpaceRentUsd(parcel, podItKw, stack);
  const crt = computeCrtLiability({
    jur: parcel.jur,
    crtZone: isManhattanCrtZone(parcel),
    occupancy: stack.occupancy,
    baseSpaceRentUsdYr: resolvedAnnualRentUsd,
    annualPowerReimbUsdYr: electrical.tariff.annualCostUsd,
    powerBilling: stack.powerBilling,
  });

  const capexTax = computeCapexSalesTax({
    jur: parcel.jur,
    gpuCapexUsd: stack.gpuCapexUsd ?? 3_000_000 * boxCount,
    njUezFlag: parcel.njUezFlag,
    podMw: peakWallKw / 1000,
  });

  const legalShield = evaluateLegalShield({
    parcel,
    occupancy: stack.occupancy,
    lienWaiverUcc1: stack.lienWaiverUcc1,
    snda: stack.snda,
    powerBilling: stack.powerBilling,
    ...(m2
      ? {
          requiresSnda: m2.requiresSnda,
          requiresLienWaiver: m2.requiresLienWaiver,
          complianceRegimes: m2.complianceRegimes,
        }
      : {}),
  });

  const baseFiber = evaluateParcelFiber(parcel);
  const fiber: FiberEvaluation = m2
    ? buildTargetIxpFiberEvaluation(parcel, baseFiber, m2.targetIxpIds, m2.rfpId)
    : baseFiber;

  // Exact 4.0 W/sq ft Naive pitch benchmark (matching "NAIVE 4 W/SF" label!)
  const naiveWiredKw = Math.max(
    electrical.estimatedServiceKva * 0.95,
    (parcel.bldgSf * NAIVE_BENCHMARK_WATTS_PER_SF) / 1000,
  );
  const naiveSpareKw = Math.max(0, naiveWiredKw - electrical.hostAvgKw);
  const naivePass4W = naiveSpareKw >= podItKw;

  // Assemble the 6 Gates (using human-readable formatters, zero snake_case, zero -0.0%)
  const g1Blockers: string[] = [...electrical.blockers];
  const g1Warnings: string[] = [...electrical.warnings];
  if (m2) {
    if (!electrical.reliability.meetsRequestedSlaSingleSite) {
      const [slaLhs, slaRhs] = formatDisplayComparison(
        electrical.reliability.maxHonestSinglePodSlaPct,
        '<',
        m2.requiredSlaPct,
        2,
      );
      if (!stack.dualIsoFailover) {
        g1Blockers.push(
          `Single-site radial feeder ceiling (${slaLhs}%) < ${m2.rfpId} mandatory ${slaRhs}% SLA without dual-ISO active-active failover.`,
        );
      } else {
        g1Warnings.push(
          `[ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA] Single-site radial feeder ceiling is ${slaLhs}%; paired active-active secondary ISO pod required to satisfy ${m2.rfpId} ${slaRhs}% SLA.`,
        );
      }
    }
    if (electrical.tariff.allInUsdKwh > m2.maxAllInPowerUsdKwh) {
      const [pwrLhs, pwrRhs] = formatDisplayComparison(
        electrical.tariff.allInUsdKwh,
        '>',
        m2.maxAllInPowerUsdKwh,
        4,
      );
      g1Blockers.push(
        `All-in power $${pwrLhs}/kWh exceeds ${m2.rfpId} ceiling ($${pwrRhs}/kWh).`,
      );
    }
  }
  const g1Status: GateStatus =
    g1Blockers.length > 0
      ? 'FAIL'
      : electrical.status === 'WARN' || g1Warnings.length > electrical.warnings.length
        ? 'WARN'
        : electrical.status;
  const g1: GateResult = {
    id: 'G1',
    name: 'Electrical & Tariff',
    status: g1Status,
    headline: `${electrical.headroom.maxLegalPodKw.toFixed(0)} kW spare · $${electrical.tariff.allInUsdKwh.toFixed(4)}/kWh`,
    detail: `${electrical.estimatedServiceAmps}A @ ${electrical.nominalVoltageV}V (${electrical.estimatedServiceKva.toFixed(0)} kVA); ${formatTariffSchedule(electrical.tariff.scheduleCode, parcel.utility)}`,
    blockers: g1Blockers,
    warnings: g1Warnings,
    proofs: [electrical.headroom.proof, electrical.tariff.proof],
  };

  let g2Status: GateStatus = thermal.status;
  const g2Blockers: string[] = [];
  const g2Warnings: string[] = [];
  const activeAc = m2
    ? (m2.mitigatedAcoustic ?? thermal.envelopePeakAcoustic)
    : thermal.acoustic;

  if (!m2) {
    g2Blockers.push(...thermal.blockers);
    g2Warnings.push(...thermal.warnings);
  } else {
    if (thermal.aug96Point.deratePct > 25) {
      g2Blockers.push(
        `August 96°F Thermal Collapse: ${thermal.aug96Point.deratePct.toFixed(1)}% GPU derating (${thermal.aug96Point.podItActualKw.toFixed(0)}/${podItKw} kW).`,
      );
    } else if (thermal.aug96Point.deratePct > 0.5) {
      g2Warnings.push(
        `August 96°F Thermal Derating: ${formatDeratePct(thermal.aug96Point.deratePct)} (${thermal.aug96Point.podItActualKw.toFixed(0)}/${podItKw} kW).`,
      );
    }
    if (thermal.freezeLoop.status === 'FAIL') g2Blockers.push(thermal.freezeLoop.reason);
    else if (thermal.freezeLoop.status === 'WARN') g2Warnings.push(thermal.freezeLoop.reason);
    if (thermal.waterLl77.status === 'FAIL') g2Blockers.push(thermal.waterLl77.reason);
    else if (thermal.waterLl77.status === 'WARN') g2Warnings.push(thermal.waterLl77.reason);
    if (thermal.fireUps.status === 'FAIL') g2Blockers.push(thermal.fireUps.reason);
    else if (thermal.fireUps.status === 'WARN') g2Warnings.push(thermal.fireUps.reason);
    if (thermal.structural.status === 'FAIL') g2Blockers.push(...thermal.structural.reasons);
    else if (thermal.structural.status === 'WARN') g2Warnings.push(...thermal.structural.reasons);

    if (m2.acousticHardFailed) {
      if (activeAc.blockers.length > 0) {
        g2Blockers.push(...activeAc.blockers);
      } else if (activeAc.warnings.length > 0) {
        g2Blockers.push(...activeAc.warnings);
      } else {
        const [acLhs, acRhs] = formatDisplayComparison(
          activeAc.splDbaAtReceiver,
          '>',
          activeAc.broadbandLimitDba,
          1,
        );
        const acDisp =
          activeAc.splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${acLhs} dBA`;
        g2Blockers.push(
          `Peak-envelope acoustic breach (${acDisp} > ${acRhs} dBA) persists across 20-year operating envelope.`,
        );
      }
      g2Status = 'FAIL';
    } else if (m2.acousticMitigated) {
      const retroDays = m2.acousticRetrofitDays ?? 14;
      g2Warnings.push(
        `Mode 2 acoustic exceedance mitigated to ${activeAc.splDisplayFormatted} via barrier + discharge silencer retrofit (+${retroDays}d).`,
      );
      g2Warnings.push(...activeAc.warnings);
      g2Status = g2Blockers.length > 0 ? 'FAIL' : 'WARN';
    } else {
      g2Blockers.push(...activeAc.blockers);
      g2Warnings.push(...activeAc.warnings);
      g2Status = g2Blockers.length > 0 ? 'FAIL' : g2Warnings.length > 0 ? 'WARN' : 'PASS';
    }
  }
  const perUnitUpsKwh =
    thermal.fireUps.ups === 'flywheel'
      ? undefined
      : thermal.fireUps.upsKwh / Math.max(1, thermal.fireUps.upsUnits);
  const g2: GateResult = {
    id: 'G2',
    name: 'Thermal, Acoustic & Fire',
    status: g2Status,
    headline: `96°F PUE ${Number.isFinite(thermal.aug96Point.pue) ? thermal.aug96Point.pue.toFixed(3) : 'TRIP'} · ${activeAc.splDisplayFormatted}`,
    detail: `Derate ${formatDeratePct(thermal.aug96Point.deratePct)} · ${formatUpsArchitecture(thermal.fireUps.ups, perUnitUpsKwh)} (${thermal.fireUps.status}) · LL77 ${thermal.waterLl77.status}`,
    blockers: g2Blockers,
    warnings: g2Warnings,
    proofs: [
      thermal.aug96Point.proof,
      activeAc.proof,
      thermal.fireUps.proof,
      thermal.waterLl77.proof,
    ],
  };

  const g3Blockers: string[] = [];
  const g3Warnings: string[] = [...ll97.warnings];
  if (ll97.gateStatus === 'FAIL') {
    g3Blockers.push(ll97.violatedStatute ?? 'LL97 Failure');
  } else if (ll97.gateStatus === 'WARN' && g3Warnings.length === 0) {
    const ll97StrategyCostLabel = ll97.recBlockedByDecarbPlan
      ? 'statutory penalty (Decarb Plan REC lockout)'
      : stack.ll97Strategy === 'tier4_rec'
        ? 'Tier 4 REC offset cost'
        : stack.ll97Strategy === 'antemyth_indemnity'
          ? 'Antemyth carbon indemnity ($268/tCO2e)'
          : 'unshielded $268/tCO2e statutory penalty';
    g3Warnings.push(
      `LL97 Article 320 covered (1 RCNY § 103-14): $${formatIntCommas(ll97.effectiveAnnualCost2024Usd)}/yr ${ll97StrategyCostLabel} (2024–29) · $${formatIntCommas(ll97.effectiveAnnualCost2030Usd)}/yr (2030–34).`,
    );
  }
  if (crt.annualCrtUsd > 0 && !crt.powerExcludedBySeparateMetering) {
    g3Warnings.push(crt.note);
  }
  const g3Status: GateStatus =
    g3Blockers.length > 0 ? 'FAIL' : g3Warnings.length > 0 ? 'WARN' : 'PASS';
  const g3: GateResult = {
    id: 'G3',
    name: 'LL97 Carbon & Tax',
    status: g3Status,
    headline:
      ll97.statusCode === 'COVERED_ARTICLE_320'
        ? `$${Math.round(ll97.effectiveAnnualCost2024Usd / 1000)}k/yr LL97 · $${Math.round(capexTax.taxUsd / 1000)}k SUT`
        : `$0 LL97 (${ll97.statusCode === 'EXEMPT_NJ' ? 'NJ' : '<=25k'}) · $${Math.round(capexTax.taxUsd / 1000)}k SUT`,
    detail: `${formatLl97Status(ll97.statusCode)}; CapEx Tax $${formatIntCommas(capexTax.taxUsd)}; CRT $${formatIntCommas(crt.annualCrtUsd)}/yr`,
    blockers: g3Blockers,
    warnings: g3Warnings,
    proofs: [ll97.proof],
  };

  const g4Blockers: string[] = [];
  const g4Warnings: string[] = [];
  if (thermal.structural.status === 'FAIL') g4Blockers.push(...thermal.structural.reasons);
  else if (thermal.structural.status === 'WARN') g4Warnings.push(...thermal.structural.reasons);
  if (parcel.sfha) {
    if (m2 && m2.floodMitigated) {
      const reqDfe = (parcel.bfeFt ?? 9) + 2;
      const bfeBasis =
        parcel.bfeFt !== null ? `BFE ${parcel.bfeFt} ft` : 'unrecorded BFE [9 ft proxy]';
      g4Warnings.push(
        `FEMA ${parcel.floodZone} SFHA mitigated via ASCE 24 Class 4 elevated steel platform to DFE ${reqDfe} ft NAVD88 (${bfeBasis} + 2 ft freeboard, +15d, +$${formatIntCommas(55000 * boxCount)}).`,
      );
    } else {
      g4Blockers.push(
        `FEMA 100-yr Flood Hazard (${parcel.floodZone}${parcel.bfeFt !== null ? `, BFE ${parcel.bfeFt} ft NAVD88` : ', BFE unrecorded in NFHL'}): electrical gear & ground-floor GPUs exposed to storm surge.`,
      );
    }
  } else if (parcel.floodZone === 'X500') {
    g4Warnings.push('FEMA 500-yr shaded Zone X500: elevate exterior dry-cooler/electrical pads.');
  }
  const g4Status: GateStatus =
    g4Blockers.length > 0 ? 'FAIL' : g4Warnings.length > 0 ? 'WARN' : 'PASS';
  const g4: GateResult = {
    id: 'G4',
    name: 'Structural & Flood',
    status: g4Status,
    headline: `${thermal.structural.floorLoadPsf.toFixed(0)} psf · FEMA ${parcel.floodZone}`,
    detail: parcel.sfha
      ? m2 && m2.floodMitigated
        ? `SFHA ${parcel.floodZone} Mitigated (Elevated Platform)`
        : `SFHA ${parcel.floodZone} Flood Hazard`
      : `Flood Zone ${parcel.floodZone} · Slab ${thermal.structural.status}`,
    blockers: g4Blockers,
    warnings: g4Warnings,
    proofs: [thermal.structural.proof],
  };

  const fiberHubLabel =
    CANONICAL_IXP_COORDS[fiber.nearestIxpId]?.shortName ??
    fiber.nearestIxpId.replace(/_/g, ' ');
  const g5Status: GateStatus = m2
    ? fiber.nearestRoutedL3RttMs <= m2.maxLatencyMs
      ? 'PASS'
      : 'FAIL'
    : fiber.nearestRoutedL3RttMs <= 3.0
      ? 'PASS'
      : fiber.nearestRoutedL3RttMs <= 6.0
        ? 'WARN'
        : 'FAIL';
  const g5: GateResult = {
    id: 'G5',
    name: 'Optical Fiber RTT',
    status: g5Status,
    headline: `${fiber.nearestFloorRttMs.toFixed(2)} ms floor / ${fiber.nearestRoutedL3RttMs.toFixed(2)} ms L3`,
    detail: `${fiber.nearestDistanceKm.toFixed(1)} km to ${fiberHubLabel} · 60 Hud ${fiber.rtt60HudL3Ms.toFixed(2)} ms`,
    blockers:
      g5Status === 'FAIL'
        ? [
            m2
              ? (() => {
                  const [rLhs, rRhs] = formatDisplayComparison(
                    fiber.nearestRoutedL3RttMs,
                    '>',
                    m2.maxLatencyMs,
                    2,
                  );
                  return `Routed L3 RTT ${rLhs} ms exceeds ${m2.rfpId} ceiling (${rRhs} ms)`;
                })()
              : 'Exceeds metro corridor low-latency band',
          ]
        : [],
    warnings: g5Status === 'WARN' ? ['Outer corridor fiber distance (>3 ms L3)'] : [],
    proofs: [fiber.proof],
  };

  const g6Blockers: string[] = [...legalShield.blockers];
  const g6Warnings: string[] = [...legalShield.warnings];
  if (zoning.status === 'FAIL') g6Blockers.push(zoning.note);
  else if (zoning.status === 'WARN') g6Warnings.push(zoning.note);
  if (permit.triggersDobEpr) g6Warnings.push(permit.triggerReason);
  if (m2) {
    if (stack.bidDays > m2.targetLiveDays) {
      g6Blockers.push(
        `Bid ${stack.bidDays}d exceeds ${m2.rfpId} maximum guaranteed delivery window (${m2.targetLiveDays}d).`,
      );
    }
    if (m2.slippageDays > 30) {
      g6Blockers.push(
        `Guaranteed-Date breach: +${m2.slippageDays}d slip exceeds 30-day commercial outside termination cap.`,
      );
    }
  }
  const g6Status: GateStatus =
    g6Blockers.length > 0 ? 'FAIL' : g6Warnings.length > 0 ? 'WARN' : 'PASS';
  const g6: GateResult = {
    id: 'G6',
    name: 'Legal, Zoning & EPR',
    status: g6Status,
    headline: permit.triggersDobEpr
      ? 'DOB EPR (+55d) · ' + zoning.districtClass
      : `${permit.jur === 'NJ' ? 'NJ 20d UCC' : 'NYC LME'} · ${zoning.districtClass}`,
    detail: permit.triggerReason,
    blockers: g6Blockers,
    warnings: g6Warnings,
    proofs: [permit.proof, ...legalShield.proofs],
  };

  const gates: readonly [
    GateResult,
    GateResult,
    GateResult,
    GateResult,
    GateResult,
    GateResult,
  ] = [g1, g2, g3, g4, g5, g6];

  const anyFail = gates.some((g) => g.status === 'FAIL');
  const anyWarn = gates.some((g) => g.status === 'WARN');
  const overallVerdict: ParcelVerdict = anyFail
    ? 'FAIL'
    : anyWarn
      ? 'MITIGABLE'
      : 'CLEARED';

  const monteCarlo =
    options?.includeMonteCarlo === false
      ? null
      : runMonteCarloSchedule({
          parcel,
          stack,
          podWallKw: peakWallKw,
          hostServiceKva: electrical.estimatedServiceKva,
          loadStudyDaysAdded: electrical.headroom.loadStudyDaysAdded,
          permit,
          thermal,
          legalShield,
          requiresZoneX: m2?.requiresZoneX ?? false,
          ...(m2 ? { targetLiveDays: m2.targetLiveDays } : {}),
        });

  return {
    parcel,
    podItKw,
    boxCount,
    podWallKw: peakWallKw,
    annualWallKw,
    loadFactor,
    stack,
    overallVerdict,
    naivePass4W,
    naiveSpareKw,
    realitySpareKw: electrical.headroom.maxLegalPodKw,
    electrical,
    thermal,
    ll97,
    permit,
    zoning,
    crt,
    capexTax,
    legalShield,
    fiber,
    gates,
    monteCarlo,
  };
}

class FastParcelVerdictRow implements FastParcelVerdict {
  readonly id: string;
  readonly jur: ParcelRecord['jur'];
  readonly naivePass: boolean;
  readonly naiveSpareKw: number;
  readonly realityVerdict: ParcelVerdict;
  readonly realitySpareKw: number;
  readonly primaryFailReason: string | null;
  readonly allInUsdKwh: number;
  readonly ll97Annual2024Usd: number;
  readonly p90ApproxDays: number;
  readonly isParetoCandidate: boolean;

  constructor(
    id: string,
    jur: ParcelRecord['jur'],
    naivePass: boolean,
    naiveSpareKw: number,
    realityVerdict: ParcelVerdict,
    realitySpareKw: number,
    primaryFailReason: string | null,
    allInUsdKwh: number,
    ll97Annual2024Usd: number,
    p90ApproxDays: number,
    isParetoCandidate: boolean,
  ) {
    this.id = id;
    this.jur = jur;
    this.naivePass = naivePass;
    this.naiveSpareKw = naiveSpareKw;
    this.realityVerdict = realityVerdict;
    this.realitySpareKw = realitySpareKw;
    this.primaryFailReason = primaryFailReason;
    this.allInUsdKwh = allInUsdKwh;
    this.ll97Annual2024Usd = ll97Annual2024Usd;
    this.p90ApproxDays = p90ApproxDays;
    this.isParetoCandidate = isParetoCandidate;
  }
}

const SHARED_MC_TOP51 = new Float64Array(51);
const MC_P90_FAST_CACHE = new Map<string, number>();

/**
 * Zero-allocation, zero-full-sort 500-draw Monte Carlo P90 solver (~4 us per parcel),
 * maintaining only the sorted top-51 order statistics (`sorted[449..499]`) with inlined
 * Mulberry32 arithmetic so IEEE-754 output is bit-for-bit identical to `runMonteCarloSchedule().p90Days`.
 */
function computeMonteCarloP90Fast(params: {
  readonly parcel: ParcelRecord;
  readonly stack: PodStackConfig;
  readonly podWallKw: number;
  readonly loadStudyDaysAdded: number;
  readonly permitMin: number;
  readonly permitMode: number;
  readonly permitMax: number;
  readonly structAcoustBase: number;
  readonly legalDays: number;
}): number {
  const canonicalKey = buildCanonicalMcScheduleKey({
    parcel: params.parcel,
    loadStudyDaysAdded: params.loadStudyDaysAdded,
    permitMin: params.permitMin,
    permitMode: params.permitMode,
    permitMax: params.permitMax,
    structAcoustBase: params.structAcoustBase,
    legalDays: params.legalDays,
  });
  const cachedP90 = MC_P90_FAST_CACHE.get(canonicalKey);
  if (cachedP90 !== undefined) return cachedP90;

  let a = fnv1a32(canonicalKey) >>> 0;
  const isNyc = params.parcel.jur === 'NYC';
  const utilMin = isNyc ? 14 : 10;
  const utilMode = params.parcel.conedNws
    ? 95
    : params.parcel.conedLsrv
      ? 38
      : isNyc
        ? 24
        : 15;
  const utilMax = params.parcel.conedNws
    ? 240
    : params.parcel.conedLsrv
      ? 85
      : isNyc
        ? 45
        : 28;
  const utilSpan = utilMax - utilMin;
  const utilFc = (utilMode - utilMin) / utilSpan;
  const utilL = utilSpan * (utilMode - utilMin);
  const utilR = utilSpan * (utilMax - utilMode);

  const necLoadStudyDays = params.loadStudyDaysAdded;
  const pMin = params.permitMin;
  const pMode = Math.min(Math.max(params.permitMode, pMin), params.permitMax);
  const pMax = params.permitMax;
  const pSpan = pMax - pMin;
  const pFc = pSpan > 0 ? (pMode - pMin) / pSpan : 0;
  const pL = pSpan * (pMode - pMin);
  const pR = pSpan * (pMax - pMode);

  const saBase = params.structAcoustBase;
  const saMin = saBase * 0.85;
  const saMax = saBase * 1.25;
  const saSpan = saMax - saMin;
  const saFc = saBase > 0 ? (saBase - saMin) / saSpan : 0;
  const saL = saSpan * (saBase - saMin);
  const saR = saSpan * (saMax - saBase);

  const legBase = params.legalDays;
  const legMin = legBase * 0.7;
  const legMax = legBase * 1.4;
  const legSpan = legMax - legMin;
  const legFc = legBase > 0 ? (legBase - legMin) / legSpan : 0;
  const legL = legSpan * (legBase - legMin);
  const legR = legSpan * (legMax - legBase);

  const lsFc = 5 / 12;
  const sbFc = 4 / 14;
  const cmFc = 2 / 6;

  for (let i = 0; i < 500; i++) {
    let loadStudy = 0;
    if (necLoadStudyDays > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      loadStudy = u < lsFc ? 30 + Math.sqrt(u * 60) : 42 - Math.sqrt((1 - u) * 84);
    }

    a = (a + 0x6d2b79f5) | 0;
    let t1 = Math.imul(a ^ (a >>> 15), 1 | a);
    t1 = (t1 + Math.imul(t1 ^ (t1 >>> 7), 61 | t1)) ^ t1;
    const u1 = ((t1 ^ (t1 >>> 14)) >>> 0) / 4294967296;
    const utilReview =
      u1 < utilFc ? utilMin + Math.sqrt(u1 * utilL) : utilMax - Math.sqrt((1 - u1) * utilR);

    let permitReview = pMin;
    if (pSpan > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t2 = Math.imul(a ^ (a >>> 15), 1 | a);
      t2 = (t2 + Math.imul(t2 ^ (t2 >>> 7), 61 | t2)) ^ t2;
      const u2 = ((t2 ^ (t2 >>> 14)) >>> 0) / 4294967296;
      permitReview = u2 < pFc ? pMin + Math.sqrt(u2 * pL) : pMax - Math.sqrt((1 - u2) * pR);
    }

    const permitAndUtility =
      Math.max(utilReview, permitReview) + 0.35 * Math.min(utilReview, permitReview);

    a = (a + 0x6d2b79f5) | 0;
    let t3 = Math.imul(a ^ (a >>> 15), 1 | a);
    t3 = (t3 + Math.imul(t3 ^ (t3 >>> 7), 61 | t3)) ^ t3;
    const u3 = ((t3 ^ (t3 >>> 14)) >>> 0) / 4294967296;
    let siteBuild = u3 < sbFc ? 10 + Math.sqrt(u3 * 56) : 24 - Math.sqrt((1 - u3) * 140);

    if (saBase > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t4 = Math.imul(a ^ (a >>> 15), 1 | a);
      t4 = (t4 + Math.imul(t4 ^ (t4 >>> 7), 61 | t4)) ^ t4;
      const u4 = ((t4 ^ (t4 >>> 14)) >>> 0) / 4294967296;
      siteBuild += u4 < saFc ? saMin + Math.sqrt(u4 * saL) : saMax - Math.sqrt((1 - u4) * saR);
    }

    let legalClose = 0;
    if (legBase > 0) {
      a = (a + 0x6d2b79f5) | 0;
      let t5 = Math.imul(a ^ (a >>> 15), 1 | a);
      t5 = (t5 + Math.imul(t5 ^ (t5 >>> 7), 61 | t5)) ^ t5;
      const u5 = ((t5 ^ (t5 >>> 14)) >>> 0) / 4294967296;
      legalClose =
        u5 < legFc ? legMin + Math.sqrt(u5 * legL) : legMax - Math.sqrt((1 - u5) * legR);
    }

    a = (a + 0x6d2b79f5) | 0;
    let t6 = Math.imul(a ^ (a >>> 15), 1 | a);
    t6 = (t6 + Math.imul(t6 ^ (t6 >>> 7), 61 | t6)) ^ t6;
    const u6 = ((t6 ^ (t6 >>> 14)) >>> 0) / 4294967296;
    const commissioning = u6 < cmFc ? 5 + Math.sqrt(u6 * 12) : 11 - Math.sqrt((1 - u6) * 24);

    const totalDays =
      loadStudy +
      Math.max(permitAndUtility, legalClose) +
      siteBuild * 0.55 +
      commissioning;

    if (i < 51) {
      let k = i;
      while (k > 0 && SHARED_MC_TOP51[k - 1]! > totalDays) {
        SHARED_MC_TOP51[k] = SHARED_MC_TOP51[k - 1]!;
        k--;
      }
      SHARED_MC_TOP51[k] = totalDays;
    } else if (totalDays > SHARED_MC_TOP51[0]!) {
      let j = 0;
      while (j < 50 && SHARED_MC_TOP51[j + 1]! < totalDays) {
        SHARED_MC_TOP51[j] = SHARED_MC_TOP51[j + 1]!;
        j++;
      }
      SHARED_MC_TOP51[j] = totalDays;
    }
  }
  const idx = 0.9 * 499;
  const loVal = SHARED_MC_TOP51[0]!;
  const hiVal = SHARED_MC_TOP51[1]!;
  const p90 = loVal + (hiVal - loVal) * (idx - 449);
  if (MC_P90_FAST_CACHE.size >= 32768) {
    MC_P90_FAST_CACHE.clear();
  }
  MC_P90_FAST_CACHE.set(canonicalKey, p90);
  return p90;
}

function runCanonicalGateBatchInternal(
  parcels: readonly ParcelRecord[],
  podItKw: number,
  stack: PodStackConfig,
  loadFactor: number,
  forRealityFlip: boolean,
  explicitBoxCount?: number,
): {
  readonly atlasResults: CanonicalBatchParcelEval[] | null;
  readonly flipSummary: RealityFlipSummary | null;
} {
  const isHT = stack.isHighTension ?? false;
  const spec = coolingTopologyToParams(stack.cooling);
  const boxScale = Math.max(1, explicitBoxCount ?? Math.ceil(podItKw / 500));
  const totalFootprintSf = 70 * boxScale;
  const compactFailReasons = forRealityFlip;

  // Hoist exact thermal envelopes once per jurisdiction (KLGA 102.4°F vs KEWR 103.8°F)
  const envNyc = computeThermalEnvelope({
    podItKw,
    boxCount: boxScale,
    cooling: stack.cooling,
    itClass: stack.itClass,
    fwsGlycolPct: stack.fwsGlycolPct,
    jur: 'NYC',
  });
  const envNj = computeThermalEnvelope({
    podItKw,
    boxCount: boxScale,
    cooling: stack.cooling,
    itClass: stack.itClass,
    fwsGlycolPct: stack.fwsGlycolPct,
    jur: 'NJ',
  });

  // Precompute exact utility rates using annualWallKw for energy and envelopePeakFacilityKw for demand
  const conedR1Lt = computeConEdSc9Tariff({
    schedule: isHT ? 'SC9_R1_HT_2027' : 'SC9_R1_LT_2027',
    wallKw: envNyc.annualWallKw,
    billingDemandKw: envNyc.envelopePeakFacilityKw,
    loadFactor,
    skipProof: true,
  });
  const conedR2Lt = computeConEdSc9Tariff({
    schedule: isHT ? 'SC9_R2_HT_2027' : 'SC9_R2_LT_2027',
    wallKw: envNyc.annualWallKw,
    billingDemandKw: envNyc.envelopePeakFacilityKw,
    loadFactor,
    skipProof: true,
  });
  const psegRscp = computePsegLplTariff({
    schedule: isHT ? 'LPL_P_CIEP' : 'LPL_S_RSCP',
    wallKw: envNj.annualWallKw,
    billingDemandKw: envNj.envelopePeakFacilityKw,
    loadFactor,
    lmpUsdMwh: 52.0,
    skipProof: true,
  });
  const psegCiep = computePsegLplTariff({
    schedule: isHT ? 'LPL_P_CIEP' : 'LPL_S_CIEP',
    wallKw: envNj.annualWallKw,
    billingDemandKw: envNj.envelopePeakFacilityKw,
    loadFactor,
    lmpUsdMwh: 52.0,
    skipProof: true,
  });
  const recoTariff = computeOtherNjUtilityTariff({
    utility: 'RECO',
    wallKw: envNj.annualWallKw,
    billingDemandKw: envNj.envelopePeakFacilityKw,
    loadFactor,
    isPrimary: isHT,
    lmpUsdMwh: 52.0,
    skipProof: true,
  });
  const jcplTariff = computeOtherNjUtilityTariff({
    utility: 'JCPL',
    wallKw: envNj.annualWallKw,
    billingDemandKw: envNj.envelopePeakFacilityKw,
    loadFactor,
    isPrimary: isHT,
    lmpUsdMwh: 52.0,
    skipProof: true,
  });
  const muniTariff = computeOtherNjUtilityTariff({
    utility: 'MUNI',
    wallKw: envNj.annualWallKw,
    billingDemandKw: envNj.envelopePeakFacilityKw,
    loadFactor,
    isPrimary: isHT,
    lmpUsdMwh: 52.0,
    skipProof: true,
  });

  // Hoist jurisdiction-invariant gates
  const freezeLoop = evaluateFreezeLoop(stack.fwsGlycolPct);
  const waterNyc = evaluateLl77WaterGate('NYC', stack.cooling);
  const waterNj = evaluateLl77WaterGate('NJ', stack.cooling);
  const fireNyc = evaluateFireUpsGate({
    jur: 'NYC',
    ups: stack.ups,
    upsKwh: stack.upsKwh,
    boxCount: boxScale,
    podItKw,
  });
  const fireNj = evaluateFireUpsGate({
    jur: 'NJ',
    ups: stack.ups,
    upsKwh: stack.upsKwh,
    boxCount: boxScale,
    podItKw,
  });
  const podKvaNyc = computePodInstallationKva(envNyc.envelopePeakFacilityKw);
  const podKvaNj = computePodInstallationKva(envNj.envelopePeakFacilityKw);
  const todThresholdKw = stack.hostHasRiderJBIR ? 900 : 1500;
  const baseLwDba = spec.baseLwDba + 10 * Math.log10(boxScale);
  const hasAcousticBarrier = stack.acousticPkg || spec.roofMounted;

  // Hoist structural slab evaluations across the 4 (jur, heavyIndustrial) buckets
  const structNycHeavy = evaluateStructuralSlab({
    podItKw: podItKw / boxScale,
    boxCount: boxScale,
    jur: 'NYC',
    floorLevel: stack.floorLevel ?? 0,
    bldgClass: 'E1',
    roofMountedCooler: spec.roofMounted,
  });
  const structNycLight = evaluateStructuralSlab({
    podItKw: podItKw / boxScale,
    boxCount: boxScale,
    jur: 'NYC',
    floorLevel: stack.floorLevel ?? 0,
    bldgClass: 'G9',
    roofMountedCooler: spec.roofMounted,
  });
  const structNjHeavy = evaluateStructuralSlab({
    podItKw: podItKw / boxScale,
    boxCount: boxScale,
    jur: 'NJ',
    floorLevel: stack.floorLevel ?? 0,
    bldgClass: '4B',
    roofMountedCooler: spec.roofMounted,
  });
  const structNjLight = evaluateStructuralSlab({
    podItKw: podItKw / boxScale,
    boxCount: boxScale,
    jur: 'NJ',
    floorLevel: stack.floorLevel ?? 0,
    bldgClass: '4A',
    roofMountedCooler: spec.roofMounted,
  });

  // Hoist LegalShield evaluations across the 6 (jur/crtZone, utility) slots (zero per-parcel string allocations)
  let legalNycCrt: LegalShieldAudit | null = null;
  let legalNycNonCrt: LegalShieldAudit | null = null;
  let legalNjPseg: LegalShieldAudit | null = null;
  let legalNjReco: LegalShieldAudit | null = null;
  let legalNjJcpl: LegalShieldAudit | null = null;
  let legalNjMuni: LegalShieldAudit | null = null;
  const evalLegal = (p: ParcelRecord): LegalShieldAudit =>
    evaluateLegalShield({
      parcel: p,
      occupancy: stack.occupancy,
      lienWaiverUcc1: stack.lienWaiverUcc1,
      snda: stack.snda,
      powerBilling: stack.powerBilling,
    });
  const getHoistedLegalShield = (p: ParcelRecord): LegalShieldAudit => {
    if (p.jur === 'NYC') {
      return isManhattanCrtZone(p)
        ? (legalNycCrt ??= evalLegal(p))
        : (legalNycNonCrt ??= evalLegal(p));
    }
    if (p.utility === 'PSEG') return (legalNjPseg ??= evalLegal(p));
    if (p.utility === 'RECO') return (legalNjReco ??= evalLegal(p));
    if (p.utility === 'JCPL') return (legalNjJcpl ??= evalLegal(p));
    return (legalNjMuni ??= evalLegal(p));
  };

  const results: CanonicalBatchParcelEval[] | null = forRealityFlip
    ? null
    : new Array<CanonicalBatchParcelEval>(parcels.length);
  const flipVerdicts: FastParcelVerdict[] | null = forRealityFlip
    ? new Array<FastParcelVerdict>(parcels.length)
    : null;

  let naivePassCount = 0;
  let realityClearedCount = 0;
  let realityMitigableCount = 0;
  let realityFailCount = 0;
  let paretoCount = 0;
  let naivePaperKw = 0;
  let realityClearedKw = 0;

  // Hoist peak-envelope acoustic propagation constants per jurisdiction (exact IEEE-754 equivalence with Mode 2 peak-envelope fan speed)
  const FT_M = 0.3048;
  const geomAttenDb = 10 * Math.log10((4 * Math.PI) / 2);
  const silencerDelta = stack.acousticPkg ? 7.0 : 0.0;
  const fanRatioNyc = Math.min(1.0, Math.max(0.2, envNyc.peakEnvelopeFanSpeedRatio));
  const fanRatioNj = Math.min(1.0, Math.max(0.2, envNj.peakEnvelopeFanSpeedRatio));
  const fanDeltaNyc = 50 * Math.log10(fanRatioNyc);
  const fanDeltaNj = 50 * Math.log10(fanRatioNj);
  const effLwDbaNyc = baseLwDba + fanDeltaNyc - silencerDelta;
  const effLw125Nyc = baseLwDba + 4.0 + fanDeltaNyc - silencerDelta * 0.65;
  const effLwDbaNj = baseLwDba + fanDeltaNj - silencerDelta;
  const effLw125Nj = baseLwDba + 4.0 + fanDeltaNj - silencerDelta * 0.65;
  const mitLwDbaNyc = baseLwDba + fanDeltaNyc - 7.0;
  const mitLw125Nyc = baseLwDba + 4.0 + fanDeltaNyc - 7.0 * 0.65;
  const mitLwDbaNj = baseLwDba + fanDeltaNj - 7.0;
  const mitLw125Nj = baseLwDba + 4.0 + fanDeltaNj - 7.0 * 0.65;
  const fullyMitigatedAcPkg = hasAcousticBarrier && stack.acousticPkg;

  // Provably exact zero-approximation distance bounds (even with 0 dB barrier IL, SPL <= limit - 3.0 dBA and 125 Hz <= limit)
  const reqAttenNyc = Math.max(effLwDbaNyc - (42.0 - 3.0), effLw125Nyc - 53.0) - geomAttenDb;
  const safePassDistFtNyc = Math.pow(10, reqAttenNyc / 20) / FT_M + 0.01;
  const reqAttenNj = Math.max(effLwDbaNj - (50.0 - 3.0), effLw125Nj - 60.0) - geomAttenDb;
  const safePassDistFtNj = Math.pow(10, reqAttenNj / 20) / FT_M + 0.01;
  const zrAlwaysPassesNyc = effLw125Nyc - (20 * Math.log10(3.0) + geomAttenDb) <= 68.0;

  const svcTable = estimateDatasetServicesFast(parcels, isHT);

  for (let i = 0; i < parcels.length; i++) {
    const p = parcels[i];
    if (!p) continue;

    const isNyc = p.jur === 'NYC';
    const env = isNyc ? envNyc : envNj;
    const podWallKw = env.envelopePeakFacilityKw;
    const annualWallKw = env.annualWallKw;
    const nominalVoltageV = svcTable.nominalVoltageV[i]!;
    const mainAmps = svcTable.mainAmps[i]!;
    const serviceKva = svcTable.serviceKva[i]!;
    const hostPeakKw = svcTable.hostPeakKw[i]!;
    const naiveSpareKw = svcTable.naiveSpareKw[i]!;
    const naivePass = naiveSpareKw >= podItKw;
    const necCommittedKva = svcTable.necCommittedKva[i]!;
    const realitySpareKw = svcTable.realitySpareKw[i]!;
    const maxContinuousZeroHostKw = svcTable.maxContZeroHostKw[i]!;

    const voltCompatible =
      podWallKw <= maxContinuousZeroHostKw &&
      podWallKw <= realitySpareKw &&
      !(nominalVoltageV === 208 && podWallKw > 300);

    const totalPeak = hostPeakKw + podWallKw;
    const triggersRate2TodCliff = p.utility === 'CONED' && totalPeak > todThresholdKw;
    const riderJBirConflict = p.utility === 'CONED' && stack.hostHasRiderJBIR === true;

    // G1: Electrical & Tariff
    let g1: GateStatus = 'PASS';
    if (riderJBirConflict || !voltCompatible || realitySpareKw < podWallKw) {
      g1 = 'FAIL';
    } else if (
      p.conedNws ||
      triggersRate2TodCliff ||
      realitySpareKw < podWallKw * 1.15
    ) {
      g1 = 'WARN';
    }

    // G2: Thermal, Acoustic & Fire (100% IEEE-754 identity with evaluateParcelThermalPhysical peak-envelope + mitigation check)
    const safeDistFt = isNyc ? safePassDistFtNyc : safePassDistFtNj;
    let acHasBlocker = false;
    let acHasWarn = false;
    let acRetroDays = 0;
    let splDba = 0;
    let spl125 = 0;
    let zrLotSpl125 = 0;
    let zrLotLimit = 999.0;
    const limitDba = isNyc ? 42.0 : 50.0;
    const limit125 = isNyc ? 53.0 : 60.0;
    let passesBroadband = true;
    let passes125 = true;

    if (p.resOverlooks || p.distToResFt < safeDistFt || (isNyc && !zrAlwaysPassesNyc)) {
      const distAtten = svcTable.distAttenDb[i]!;
      const effLwDba = isNyc ? effLwDbaNyc : effLwDbaNj;
      const effLw125 = isNyc ? effLw125Nyc : effLw125Nj;
      splDba =
        effLwDba -
        distAtten -
        geomAttenDb -
        (hasAcousticBarrier ? svcTable.barrierIlBroadbandDb[i]! : 0);
      spl125 =
        effLw125 -
        distAtten -
        geomAttenDb -
        (hasAcousticBarrier ? svcTable.barrierIl125Db[i]! : 0);

      if (isNyc && !zrAlwaysPassesNyc) {
        const preZrLim = svcTable.zrLotLimitDb[i]!;
        if (preZrLim > 0) {
          zrLotLimit = preZrLim;
          zrLotSpl125 =
            effLw125 -
            svcTable.zrLotAttenNoBarrierDb[i]! -
            geomAttenDb -
            (hasAcousticBarrier ? svcTable.zrLotBarrierIl125Db[i]! : 0);
        }
      }

      const multiSub = boxScale > 1 ? 10 * Math.log10(boxScale) : 0;
      passesBroadband = splDba <= limitDba;
      const passesStatutoryBroadband = isNyc
        ? splDba - multiSub <= 42.0 && splDba <= 45.0
        : passesBroadband;
      passes125 = spl125 <= limit125;
      const passesZr = !isNyc || zrAlwaysPassesNyc || zrLotSpl125 <= zrLotLimit;

      const bbExcess = splDba - limitDba;
      const octExcess = spl125 - limit125;
      const zrExcess = zrLotSpl125 - zrLotLimit;

      let unmitigableExceedance = false;
      if (!passesBroadband || (isNyc && (!passes125 || !passesZr))) {
        if (fullyMitigatedAcPkg) {
          unmitigableExceedance = true;
        } else if (!stack.acousticPkg) {
          const mitSplDba =
            (isNyc ? mitLwDbaNyc : mitLwDbaNj) -
            distAtten -
            geomAttenDb -
            svcTable.barrierIlBroadbandDb[i]!;
          const mitSpl125 =
            (isNyc ? mitLw125Nyc : mitLw125Nj) -
            distAtten -
            geomAttenDb -
            svcTable.barrierIl125Db[i]!;
          let mitPassesZr = true;
          if (isNyc && zrLotLimit < 900) {
            const mitZrSpl125 =
              mitLw125Nyc -
              svcTable.zrLotAttenNoBarrierDb[i]! -
              geomAttenDb -
              svcTable.zrLotBarrierIl125Db[i]!;
            mitPassesZr = mitZrSpl125 <= zrLotLimit;
          }
          const mitClears =
            mitSplDba <= limitDba &&
            (!isNyc ||
              (mitSplDba - multiSub <= 42.0 &&
                mitSplDba <= 45.0 &&
                mitSpl125 <= limit125 &&
                mitPassesZr));
          if (!mitClears) {
            unmitigableExceedance = true;
          } else {
            const unmitRawFail =
              (!passesBroadband &&
                (passesStatutoryBroadband && isNyc
                  ? p.distToResFt < 60 && p.resOverlooks
                  : bbExcess > 6 || (p.distToResFt < 60 && p.resOverlooks))) ||
              (isNyc && !passes125 && octExcess > 5) ||
              (isNyc && !passesZr && zrExcess > 5);
            acRetroDays = unmitRawFail ? 21 : 14;
          }
        }
      }

      const bbIsBlocker =
        !passesBroadband &&
        (unmitigableExceedance ||
          (passesStatutoryBroadband && isNyc
            ? p.distToResFt < 60 && p.resOverlooks
            : bbExcess > 6 || (p.distToResFt < 60 && p.resOverlooks)));

      acHasBlocker =
        unmitigableExceedance ||
        bbIsBlocker ||
        (isNyc && !passes125 && octExcess > 5) ||
        (isNyc && !passesZr && zrExcess > 5);

      acHasWarn =
        !acHasBlocker &&
        ((!passesBroadband && !bbIsBlocker) ||
          (isNyc && !passes125 && octExcess <= 5) ||
          (isNyc && !passesZr && zrExcess <= 5) ||
          (p.resOverlooks &&
            hasAcousticBarrier &&
            (limitDba - splDba < 10.0 || (isNyc && limit125 - spl125 < 10.0))) ||
          (passesBroadband && limitDba - splDba < 3.0));
    }

    const isHeavy = svcTable.isHeavyIndustrial[i] === 1;
    const structural = isNyc
      ? isHeavy
        ? structNycHeavy
        : structNycLight
      : isHeavy
        ? structNjHeavy
        : structNjLight;
    const fireGate = isNyc ? fireNyc : fireNj;
    const waterGate = isNyc ? waterNyc : waterNj;

    let g2: GateStatus = 'PASS';
    if (
      fireGate.status === 'FAIL' ||
      env.aug96Point.deratePct > 25 ||
      freezeLoop.status === 'FAIL' ||
      waterGate.status === 'FAIL' ||
      acHasBlocker ||
      structural.status === 'FAIL'
    ) {
      g2 = 'FAIL';
    } else if (
      env.aug96Point.deratePct > 0.5 ||
      freezeLoop.status === 'WARN' ||
      waterGate.status === 'WARN' ||
      fireGate.status === 'WARN' ||
      acHasWarn ||
      structural.status === 'WARN'
    ) {
      g2 = 'WARN';
    }

    // Tariff selection
    const activeTariff =
      p.utility === 'CONED'
        ? triggersRate2TodCliff
          ? conedR2Lt
          : conedR1Lt
        : p.utility === 'PSEG'
          ? !isHT && totalPeak < 500
            ? psegRscp
            : psegCiep
          : p.utility === 'JCPL'
            ? jcplTariff
            : p.utility === 'MUNI'
              ? muniTariff
              : recoTariff;
    const allInUsdKwh = activeTariff.allInUsdKwh;

    // G3: LL97 Carbon & Tax (zero-allocation scalar summary)
    const fastLl97 =
      isNyc && (p.bldgSf > 25000 || p.sameLotGsf > 50000)
        ? computeFastLl97Scalar(
            'NYC',
            p.bldgSf,
            p.sameLotGsf,
            p.espmType,
            p.ghgTons,
            stack.ownerHasDecarbPlan ?? false,
            annualWallKw,
            loadFactor,
            totalFootprintSf,
            stack.ll97Strategy,
          )
        : null;
    const isLl97Covered = fastLl97 !== null;
    const ll97GateStatus: GateStatus = fastLl97 ? fastLl97.gateStatus : 'PASS';
    const ll97ViolatedStatute = fastLl97 ? fastLl97.failReason : null;
    const ll97Annual2024Usd = fastLl97 ? Math.round(fastLl97.cost2024Usd) : 0;

    const powerExcludedBySeparateMetering = stack.powerBilling === 'cost_reimb';
    const hasUnmeteredCrtWarn =
      !powerExcludedBySeparateMetering &&
      isNyc &&
      isManhattanCrtZone(p) &&
      resolveAnnualSpaceRentUsd(p, podItKw, stack) + activeTariff.annualCostUsd >= 250000;

    let g3: GateStatus = 'PASS';
    if (ll97GateStatus === 'FAIL') {
      g3 = 'FAIL';
    } else if (ll97GateStatus === 'WARN' || hasUnmeteredCrtWarn) {
      g3 = 'WARN';
    }

    // G4: Structural & Flood
    let g4: GateStatus = 'PASS';
    if (structural.status === 'FAIL' || p.sfha) {
      g4 = 'FAIL';
    } else if (structural.status === 'WARN' || p.floodZone === 'X500') {
      g4 = 'WARN';
    }

    // G5: Optical Fiber RTT (zero-allocation precomputed SoA column)
    const floorRttMs = svcTable.floorRttMs[i]!;
    const l3RttMs = svcTable.l3RttMs[i]!;
    const g5: GateStatus = l3RttMs <= 3.0 ? 'PASS' : l3RttMs <= 6.0 ? 'WARN' : 'FAIL';

    // G6: Legal, Zoning & EPR (zero string allocation via precomputed zoningStatusCode)
    const zCode = svcTable.zoningStatusCode[i]!;
    const zoningStatus: GateStatus = zCode === 0 ? 'PASS' : zCode === 1 ? 'WARN' : 'FAIL';
    const legalShield = getHoistedLegalShield(p);
    const podKva = isNyc ? podKvaNyc : podKvaNj;
    const triggersDobEpr =
      isNyc &&
      (podKva >= 1000 ||
        (necCommittedKva < 1000 &&
          necCommittedKva + podKva >= 1000 &&
          !(serviceKva >= 1000 && stack.tapTopology === 'downstream_2nd_ocpd' && podKva < 1000)) ||
        (serviceKva >= 1000 && stack.tapTopology === 'upstream_2nd_ocpd') ||
        isHT);

    let g6: GateStatus = 'PASS';
    if (legalShield.blockers.length > 0 || zoningStatus === 'FAIL') {
      g6 = 'FAIL';
    } else if (
      legalShield.warnings.length > 0 ||
      zoningStatus === 'WARN' ||
      triggersDobEpr
    ) {
      g6 = 'WARN';
    }

    // Format primaryFailReason lazily ONLY for the single winning primaryFailGate!
    let primaryFailGate: CanonicalGateId | null = null;
    let primaryFailReason: string | null = null;
    if (g1 === 'FAIL') {
      primaryFailGate = 'G1';
      if (riderJBirConflict) {
        primaryFailReason = 'ConEd Rider J BIR standalone data center exclusion';
      } else if (nominalVoltageV === 208 && podWallKw > 300) {
        primaryFailReason = '208Y/120V voltage class';
      } else if (podWallKw > maxContinuousZeroHostKw) {
        if (compactFailReasons) {
          primaryFailReason = 'Main switchboard amps < pod continuous load';
        } else {
          const [maxContStr, reqKwStr] = formatStrictLessKw(
            maxContinuousZeroHostKw,
            podWallKw,
            0,
          );
          primaryFailReason = `${mainAmps}A @ ${nominalVoltageV}V max ${maxContStr} < ${reqKwStr} kW`;
        }
      } else {
        if (compactFailReasons) {
          primaryFailReason = 'NEC 220.87 spare < pod wall kW';
        } else {
          const [spareStr, reqKwStr] = formatStrictLessKw(realitySpareKw, podWallKw, 0);
          primaryFailReason = `NEC 220.87 spare ${spareStr} < ${reqKwStr} kW`;
        }
      }
    } else if (g2 === 'FAIL') {
      primaryFailGate = 'G2';
      if (fireGate.status === 'FAIL') {
        primaryFailReason =
          fireGate.violatedStatute !== null
            ? '1 RCNY § 3616-07 (NYC 1 kWh indoor Li-ion cliff)'
            : 'Insufficient UPS 5-minute ride-through autonomy';
      } else if (env.aug96Point.deratePct > 25) {
        primaryFailReason = compactFailReasons
          ? 'Aug 96°F thermal collapse (>25% derate)'
          : `Aug 96°F thermal collapse (${formatDeratePct(env.aug96Point.deratePct)} derate)`;
      } else if (freezeLoop.status === 'FAIL') {
        primaryFailReason = 'Outdoor FWS glycol freeze rupture risk';
      } else if (waterGate.status === 'FAIL') {
        primaryFailReason = 'NYC LL77 / LL159 open cooling tower';
      } else if (acHasBlocker) {
        if (compactFailReasons) {
          primaryFailReason = isNyc
            ? 'NYC § 24-227 / § 24-232 residential acoustic limit'
            : 'NJ N.J.A.C. 7:29 residential acoustic limit';
        } else if (isNyc) {
          if (!passesBroadband) {
            const [splLhs, limRhs] = formatDisplayComparison(splDba, '>', limitDba, 1);
            const splDisp = splDba < 20.0 ? '< 20.0 dBA (below ambient)' : `${splLhs} dBA`;
            primaryFailReason = `NYC § 24-227 acoustic (${splDisp} > ${limRhs})`;
          } else if (!passes125) {
            const [octLhs, octRhs] = formatDisplayComparison(spl125, '>', limit125, 1);
            primaryFailReason = `NYC § 24-232 125 Hz (${octLhs} dB > ${octRhs})`;
          } else {
            const [zrLhs, zrRhs] = formatDisplayComparison(zrLotSpl125, '>', zrLotLimit, 1);
            primaryFailReason = `NYC ZR §§ 42-413/414 lot-line 125 Hz (${zrLhs} dB > ${zrRhs})`;
          }
        } else {
          const [splLhs, limRhs] = formatDisplayComparison(splDba, '>', limitDba, 1);
          const splDisp = splDba < 20.0 ? '< 20.0 dBA (below ambient)' : `${splLhs} dBA`;
          primaryFailReason = `NJ N.J.A.C. 7:29 acoustic (${splDisp} > ${limRhs})`;
        }
      } else {
        primaryFailReason = isNyc
          ? 'NYCBC Table 1607.1 structural slab limit'
          : 'NJ UCC / IBC Table 1607.1 structural slab limit';
      }
    } else if (g3 === 'FAIL') {
      primaryFailGate = 'G3';
      primaryFailReason = ll97ViolatedStatute ?? 'LL97 Carbon Compliance Failure';
    } else if (g4 === 'FAIL') {
      primaryFailGate = 'G4';
      primaryFailReason =
        structural.status === 'FAIL'
          ? isNyc
            ? 'NYCBC Table 1607.1 slab live-load failure'
            : 'NJ UCC / IBC Table 1607.1 slab live-load failure'
          : compactFailReasons
            ? 'FEMA 100-yr SFHA Flood Hazard'
            : `FEMA ${p.floodZone} 100-yr SFHA Flood Hazard`;
    } else if (g5 === 'FAIL') {
      primaryFailGate = 'G5';
      if (compactFailReasons) {
        primaryFailReason = 'Fiber RTT > 6.0 ms';
      } else {
        const [rttLhs, rttRhs] = formatDisplayComparison(l3RttMs, '>', 6.0, 2);
        primaryFailReason = `Fiber RTT ${rttLhs} ms > ${rttRhs} ms`;
      }
    } else if (g6 === 'FAIL') {
      primaryFailGate = 'G6';
      primaryFailReason =
        legalShield.blockers[0] ??
        (compactFailReasons
          ? 'NYC ZR § 12-10 restricted zoning'
          : `NYC ZR § 12-10 restricted zoning (${p.zoning || 'UNKNOWN'})`);
    }

    const anyFail = primaryFailGate !== null;
    const anyWarn =
      g1 === 'WARN' ||
      g2 === 'WARN' ||
      g3 === 'WARN' ||
      g4 === 'WARN' ||
      g5 === 'WARN' ||
      g6 === 'WARN';
    const verdict: GateStatus = anyFail ? 'FAIL' : anyWarn ? 'WARN' : 'PASS';

    // Unified cross-jurisdiction NEC 220.87 load study clock (zero NJ exemption unless assumesHost12MoIdr!)
    const hasDemandRecords = hasVerifiedDemandRecords(p, stack);
    const studyDays = hasDemandRecords ? 0 : 35;
    const sfhaPlatformFeasible =
      p.sfha && p.floodZone !== 'VE' && (p.bfeFt ?? 9) + 2 <= 14;
    let p90ApproxDays =
      p.jur === 'NJ'
        ? 50 + (studyDays > 0 ? 37 : 0) + (sfhaPlatformFeasible ? 11 : 0) + fireGate.scheduleDaysAdded
        : 56 +
          (studyDays > 0 ? 38 : 0) +
          (p.conedNws ? 146 : p.conedLsrv ? 22 : 0) +
          (triggersDobEpr ? 48 : 0) +
          fireGate.scheduleDaysAdded;

    const isNycLl97ExemptSmall =
      p.jur === 'NYC' &&
      !isLl97Covered &&
      verdict !== 'FAIL' &&
      zoningStatus === 'PASS';

    // Exact 500-draw Monte Carlo P90 screening against PARETO_MAX_P90_DAYS (90-day / 1-quarter ceiling):
    // computes true MC p90Days on all candidate parcels so p90ApproxDays & isPareto match runMonteCarloSchedule() directly.
    let isPareto = false;
    if (
      verdict === 'PASS' &&
      ll97Annual2024Usd === 0 &&
      p.nearestIxpKm <= 14 &&
      allInUsdKwh <= 0.195
    ) {
      const exactMcP90 = computeMonteCarloP90Fast({
        parcel: p,
        stack,
        podWallKw,
        loadStudyDaysAdded: studyDays,
        permitMin: isNyc ? (triggersDobEpr ? 42 : 14) : 14,
        permitMode: isNyc ? (triggersDobEpr ? 55 : 24) : 24,
        permitMax: isNyc ? (triggersDobEpr ? 98 : 35) : 28,
        structAcoustBase:
          structural.scheduleDaysAdded +
          waterGate.scheduleDaysAdded +
          fireGate.scheduleDaysAdded +
          acRetroDays +
          (sfhaPlatformFeasible ? 15 : 0),
        legalDays: legalShield.scheduleDaysAdded,
      });
      p90ApproxDays = Math.round(exactMcP90);
      isPareto = exactMcP90 <= PARETO_MAX_P90_DAYS;
    }

    if (flipVerdicts !== null) {
      if (naivePass) {
        naivePassCount++;
        naivePaperKw += Math.min(podItKw, naiveSpareKw);
      }
      const realityVerdict: ParcelVerdict =
        verdict === 'PASS' ? 'CLEARED' : verdict === 'WARN' ? 'MITIGABLE' : 'FAIL';
      if (realityVerdict === 'CLEARED') {
        realityClearedCount++;
        realityClearedKw += podItKw;
      } else if (realityVerdict === 'MITIGABLE') {
        realityMitigableCount++;
      } else {
        realityFailCount++;
      }
      if (isPareto) paretoCount++;

      flipVerdicts[i] = new FastParcelVerdictRow(
        p.id,
        p.jur,
        naivePass,
        naiveSpareKw,
        realityVerdict,
        realitySpareKw,
        primaryFailReason,
        allInUsdKwh,
        ll97Annual2024Usd,
        p90ApproxDays,
        isPareto,
      );
    } else {
      results![i] = {
        id: p.id,
        naivePass,
        naiveSpareKw,
        realitySpareKw,
        podWallKw,
        verdict,
        g1,
        g2,
        g3,
        g4,
        g5,
        g6,
        primaryFailGate,
        primaryFailReason,
        allInUsdKwh,
        ll97Annual2024Usd,
        p90ApproxDays,
        isPareto,
        isNycLl97ExemptSmall,
        floorRttMs,
        l3RttMs,
      };
    }
  }

  if (flipVerdicts !== null) {
    const naivePaperMw = naivePaperKw / 1000;
    const realityClearedMw = realityClearedKw / 1000;
    const paperMwEliminatedPct =
      naivePaperMw > 0
        ? Math.max(0, ((naivePaperMw - realityClearedMw) / naivePaperMw) * 100)
        : 0;
    return {
      atlasResults: null,
      flipSummary: {
        totalAudited: parcels.length,
        naivePassCount,
        realityClearedCount,
        realityMitigableCount,
        realityFailCount,
        paretoCount,
        naivePaperMw,
        realityClearedMw,
        paperMwEliminatedPct,
        verdicts: flipVerdicts,
      },
    };
  }

  return {
    atlasResults: results!,
    flipSummary: null,
  };
}

/**
 * Canonical high-speed 6-Gate batch evaluator across all ~5,482 real parcels (< 10 ms),
 * shared identically by evaluateAtlasBatch() and evaluateRealityFlipBatch() with 100% gate-by-gate
 * mathematical parity to underwriteParcel().
 */
export function evaluateCanonicalGateBatch(
  parcels: readonly ParcelRecord[],
  podItKw: number,
  stack: PodStackConfig,
  loadFactor = 0.9,
  boxCount?: number,
): CanonicalBatchParcelEval[] {
  return runCanonicalGateBatchInternal(
    parcels,
    podItKw,
    stack,
    loadFactor,
    false,
    boxCount,
  ).atlasResults!;
}

/**
 * Deterministic Naive 4.0 W/sf vs 6-Gate Reality Flip batch evaluator across all ~5,482 corridor parcels,
 * executing the identical single-pass canonical 6-gate core so zero verdict discrepancies exist vs underwriteParcel().
 */
export function evaluateRealityFlipBatch(
  parcels: readonly ParcelRecord[],
  podItKw = 400,
  stack: PodStackConfig = DEFAULT_POD_STACK,
  boxCount?: number,
): RealityFlipSummary {
  return runCanonicalGateBatchInternal(
    parcels,
    podItKw,
    stack,
    0.9,
    true,
    boxCount,
  ).flipSummary!;
}

registerDatasetWarmupHook((parcels) => {
  estimateDatasetServicesFast(parcels, false);
  const mixedWarmup: ParcelRecord[] = [];
  for (let i = 0; i < parcels.length; i += 3) {
    mixedWarmup.push(parcels[i]!);
  }
  const muni = parcels.find((p) => p.utility === 'MUNI');
  if (muni) mixedWarmup.push(muni);
  evaluateRealityFlipBatch(mixedWarmup, 400);
  evaluateRealityFlipBatch(mixedWarmup, 400);
});
