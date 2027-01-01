/**
 * Tactical Deployment Strategist Simulator ("02 GUARANTEE THE DATE").
 * 4 calibrated customer RFPs, 6 deterministic Day-0->Year-5 shock events,
 * institutional credit-rating scorecard (A+ to F), and true exhaustive <50 ms
 * Pareto optimizer across all ~5,482 real corridor parcels.
 * Zero non-deterministic RNG; 100% pure synchronous & bit-reproducible.
 */

import { registerDatasetWarmupHook } from './dataLoader';
import {
  computeConEdSc9Tariff,
  computeOtherNjUtilityTariff,
  computePsegLplTariff,
  estimateDatasetServicesFast,
  evaluateParcelElectrical,
  POD_POWER_FACTOR,
} from './electrical';
import {
  evaluateTargetIxpRoutedL3MsFast,
  evaluateTargetIxpRtt,
} from './fiber';
import {
  formatDeratePct,
  formatDisplayComparison,
  formatLl97Strategy,
  formatOccupancyContract,
} from './formatters';
import {
  computeCapexSalesTax,
  computeCrtLiability,
  computeFastLl97Scalar,
  computeLl97Exposure,
  computePodInstallationKva,
  evaluateLdEnforceability,
  evaluateLegalShield,
  evaluatePermittingClock,
  evaluateZoningGate,
  evaluateZoningStatusFast,
  isManhattanCrtZone,
  mapRawEspmType,
  NJ_SALES_TAX_RATE,
  NJ_UEZ_MAX_SAVINGS_USD_YR,
  NYC_CRT_EFFECTIVE_RATE,
  resolveAnnualSpaceRentUsd,
} from './legal';
import { createSeededRng, formatIntCommas } from './prng';
import {
  computeThermalEnvelope,
  coolingTopologyToParams,
  evaluateFireUpsGate,
  evaluateParcelThermalPhysical,
  evaluatePeakAcousticMitigation,
  evaluateStructuralSlab,
  resolvePerUnitUpsKwh,
  type ThermalEnvelope,
} from './thermal';
import type {
  CoolingTopology,
  Ll97Strategy,
  ParcelRecord,
  ParetoCandidate,
  PodStackConfig,
  RfpId,
  RfpSpec,
  ShockEvent,
  SimGrade,
  SimResult,
  UpsArchitecture,
} from './types';
import {
  buildCanonicalMcScheduleKey,
  computeMonteCarloBidSweepFast,
  runMonteCarloSchedule,
} from './underwrite';

const RFP03_ENV_NYC = computeThermalEnvelope({
  podItKw: 820,
  boxCount: 2,
  cooling: 'dry_yard_1000',
  itClass: 'W45',
  fwsGlycolPct: 40,
  jur: 'NYC',
});
const RFP03_ENV_NJ = computeThermalEnvelope({
  podItKw: 820,
  boxCount: 2,
  cooling: 'dry_yard_1000',
  itClass: 'W45',
  fwsGlycolPct: 40,
  jur: 'NJ',
});
const RFP03_OP_KVA_NYC = RFP03_ENV_NYC.envelopePeakFacilityKw / POD_POWER_FACTOR;
const RFP03_FEEDER_KVA_NYC = computePodInstallationKva(RFP03_ENV_NYC.envelopePeakFacilityKw);
const RFP03_OP_KVA_NJ = RFP03_ENV_NJ.envelopePeakFacilityKw / POD_POWER_FACTOR;
const RFP03_FEEDER_KVA_NJ = computePodInstallationKva(RFP03_ENV_NJ.envelopePeakFacilityKw);

export const CUSTOMER_RFPS: Record<RfpId, RfpSpec> = {
  'RFP-01': {
    id: 'RFP-01',
    name: 'Midtown Quant Desk — Low-Latency Alpha',
    customerArchetype: 'Prop Trading / Inference Alpha',
    podItKw: 350,
    boxCount: 1,
    loadFactor: 0.9,
    targetIxpIds: ['60HUD'],
    maxLatencyMs: 2.0,
    maxAllInPowerUsdKwh: 0.21,
    targetLiveDays: 60,
    ldPerDayUsd: 10000,
    revenuePerKwMoUsd: 325,
    gpuCapexUsd: 2800000,
    requiredSlaPct: 99.95,
    requiresZoneX: false,
    requiresSnda: false,
    requiresLienWaiver: true,
    complianceRegimes: ['FINRA_SEC'],
    defaultStagedHint: 'Long Island City >25k sf M1 warehouse (LL97 + ConEd + Acoustic trap)',
    trapSummary:
      'LIC/Manhattan >25k sf warehouses sit <1.2 ms to 60 Hudson but erode margin on § 24-227 noise and LL97 carbon drag, while single-site NJ radial feeders (99.90%) fail the mandatory 99.95% SLA without dual-ISO failover. Winners: NYC <=25k sf LL97-exempt ConEd Underground Network sites (99.99% SLA, ~$0.195–$0.197/kWh).',
  },
  'RFP-02': {
    id: 'RFP-02',
    name: 'NYC Academic Medical Center — Sovereign Clinical AI',
    customerArchetype: 'Hospital System / HIPAA ePHI',
    podItKw: 400,
    boxCount: 1,
    loadFactor: 0.85,
    targetIxpIds: ['111_8TH'],
    maxLatencyMs: 4.0,
    maxAllInPowerUsdKwh: 0.24,
    targetLiveDays: 75,
    ldPerDayUsd: 12000,
    revenuePerKwMoUsd: 315,
    gpuCapexUsd: 3200000,
    requiredSlaPct: 99.95,
    requiresZoneX: true,
    requiresSnda: true,
    requiresLienWaiver: true,
    complianceRegimes: ['HIPAA'],
    defaultStagedHint: 'Red Hook / Meadowlands AE flood parcel without SNDA',
    trapSummary:
      'Skipping SNDA or Lien Waiver breaches mandatory collateral protection on Year-2 Mortgage Default; FEMA AE flood parcels fail Day-38 Zone X gate; single-site radial feeders fail 99.95% SLA; HIPAA mandates a signed BAA (no mere-conduit exception).',
  },
  'RFP-03': {
    id: 'RFP-03',
    name: 'Generative Video Lab — 1,000 kVA EPR Cliff Arbitrage',
    customerArchetype: 'Multimodal Video Inference',
    podItKw: 820,
    boxCount: 2,
    loadFactor: 0.9,
    targetIxpIds: ['60HUD', '111_8TH', 'EQX_NY4', '165HALSEY'],
    maxLatencyMs: 8.0,
    maxAllInPowerUsdKwh: 0.175,
    targetLiveDays: 65,
    ldPerDayUsd: 15000,
    revenuePerKwMoUsd: 265,
    gpuCapexUsd: 6000000,
    requiredSlaPct: 99.9,
    requiresZoneX: false,
    requiresSnda: false,
    requiresLienWaiver: true,
    complianceRegimes: [],
    defaultStagedHint: 'Brooklyn M1 >1,000 kVA EPR cliff + ConEd ~$0.197/kWh',
    trapSummary: `Two boxes (820 kW IT -> ${RFP03_OP_KVA_NYC.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / ${RFP03_FEEDER_KVA_NYC.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kVA NEC 215.2(A)(1) 125% continuous feeder OCPD rating in NYC [${RFP03_OP_KVA_NJ.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} / ${RFP03_FEEDER_KVA_NJ.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kVA in NJ], >= 1,000 kVA) trigger NYC 1 RCNY § 4000-01 DOB EPR (+55d, $650 fee) + 2×66.8 kWh VRLA fire-area separation (+14d) AND exceed $0.175/kWh on ConEd SC-9 LT. Northern NJ (PSE&G LPL-S BGS-CIEP + 99.9% SLA + NJ 20-day UCC) clears all gates.`,
  },
  'RFP-04': {
    id: 'RFP-04',
    name: 'Transatlantic FinTech — US–EU Dual Sovereignty',
    customerArchetype: 'Cross-Border Bank (NYDFS 500 + DORA)',
    podItKw: 450,
    boxCount: 1,
    loadFactor: 0.9,
    targetIxpIds: ['60HUD', 'EQX_NY4'],
    maxLatencyMs: 3.0,
    maxAllInPowerUsdKwh: 0.2,
    targetLiveDays: 55,
    ldPerDayUsd: 10000,
    revenuePerKwMoUsd: 310,
    gpuCapexUsd: 3500000,
    requiredSlaPct: 99.95,
    requiresZoneX: false,
    requiresSnda: true,
    requiresLienWaiver: true,
    complianceRegimes: ['NYDFS_500', 'GDPR_CLOUD_ACT', 'DORA', 'EU_AI_ACT'],
    defaultStagedHint: 'Aggressive 55d bid tempted by flat power markup or evap tower',
    trapSummary:
      'Tight 55-day target tempts flat power markup (prohibited resale FAIL) or evap tower (LL77/LL159 FAIL), while 99.95% SLA requires ConEd Underground Network (~$0.195–$0.197 <= $0.200/kWh) or dual-ISO failover. Benchmarked against Ashburn NoVA (1,460d wait) and Milan EU (62d Terna).',
  },
};

export const RFP_LIST: readonly RfpSpec[] = [
  CUSTOMER_RFPS['RFP-01'],
  CUSTOMER_RFPS['RFP-02'],
  CUSTOMER_RFPS['RFP-03'],
  CUSTOMER_RFPS['RFP-04'],
];

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Pure utility formula used by both runSimulation and solveParetoOptimal:
 * Recalibrated for post-GPU-amortization net margins ([-$60, +$80/kW-mo] -> [0, 1]).
 */
function computeCompositeUtility(params: {
  readonly netMargin5YrKwMo: number;
  readonly slippageDays: number;
  readonly breachProbAtBid: number;
  readonly spareHeadroomRatio: number;
}): number {
  const normMargin = clamp((params.netMargin5YrKwMo + 60) / 140, 0, 1);
  const normSched = clamp(
    1 - params.slippageDays / 35 - params.breachProbAtBid * 0.45,
    0,
    1,
  );
  const normHeadroom = clamp((params.spareHeadroomRatio - 1.0) / 1.0, 0, 1);
  return 0.55 * normMargin + 0.3 * normSched + 0.15 * normHeadroom;
}

/**
 * Builds the canonical compliant optimal PodStackConfig for a given parcel & RFP.
 * - Sets snda: true across both NYC and NJ (avoiding $180k/box Year-2 emergency migration drag for +$12k upfront legal fee).
 * - Leaves baseRentUsdYr and gpuCapexUsd undefined so market space rent and RFP CapEx resolve dynamically without stale carryover.
 * - Explicitly sets assumesHost12MoIdr: true (surfaced in site-walk & legal shield preconditions).
 */
export function buildOptimalStackForParcel(
  _rfp: RfpSpec,
  _parcel: ParcelRecord,
  bidDays: number,
): PodStackConfig {
  return {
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
    bidDays,
    acousticPkg: true,
    ownerHasDecarbPlan: false,
    hostHasRiderJBIR: false,
    isHighTension: false,
    floorLevel: 0,
    assumesHost12MoIdr: true,
    dualIsoFailover: false,
  };
}

interface FeasibleDetCandidate {
  readonly parcel: ParcelRecord;
  readonly stackRank: number;
  readonly cooling: CoolingTopology;
  readonly ups: UpsArchitecture;
  readonly ll97Strategy: Ll97Strategy;
  readonly isHighTension: boolean;
  readonly dualIsoFailover: boolean;
  readonly actualLiveDays: number;
  readonly minCompliantBid: number;
  readonly maxCompliantBid: number;
  readonly baseMarginBeforeBidAndLdKwMo: number;
  readonly maxDetNetMarginKwMo: number;
  readonly maxPossibleUtility: number;
  readonly allInPowerUsdKwh: number;
  readonly routedL3RttMs: number;
  readonly maxLegalPodKw: number;
  readonly spareHeadroomRatio: number;
  readonly peakWallKw: number;
  readonly hasAcousticPkg: boolean;
  readonly hasSnda: boolean;
  readonly triggersDobEpr: boolean;
  readonly structAcoustBaseMc: number;
  readonly legalDays: number;
}

function compareParcelId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareCandidateOrder(a: FeasibleDetCandidate, b: FeasibleDetCandidate): number {
  return compareParcelId(a.parcel.id, b.parcel.id) || a.stackRank - b.stackRank;
}

const BID_BREACH_SCRATCH = new Uint16Array(260);
const MAX_ALLOWED_BREACH_SCRATCH = new Int16Array(260);
const GEOM_ATTEN_Q2_DB = 10 * Math.log10((4 * Math.PI) / 2);

const DISCRETE_COOLING_CANDIDATES: readonly CoolingTopology[] = [
  'dry_yard_600',
  'dry_yard_1000',
  'adiabatic_600',
  'dry_roof_1000',
  'trim_chiller_600',
  'evap_tower',
];
const DISCRETE_UPS_CANDIDATES: readonly UpsArchitecture[] = [
  'vrla_65kwh',
  'flywheel',
  'liion_bess',
];
const DISCRETE_LL97_CANDIDATES: readonly Ll97Strategy[] = ['tier4_rec', 'antemyth_indemnity'];
const SINGLE_LL97_TIER4: readonly Ll97Strategy[] = ['tier4_rec'];

interface PrecomputedCoolingOption {
  readonly cooling: CoolingTopology;
  readonly coolingIdx: number;
  readonly envNyc: ThermalEnvelope;
  readonly envNj: ThermalEnvelope;
  readonly nycFeasible: boolean;
  readonly njFeasible: boolean;
  readonly podKvaNyc: number;
  readonly baseClusterLwDba: number;
  readonly fanDeltaNyc: number;
  readonly fanDeltaNj: number;
  readonly roofMounted: boolean;
  readonly coolerCapexTotalUsd: number;
  readonly roofDunnageDays: number;
  readonly roofDunnageCapexUsd: number;
  readonly waterDaysNyc: number;
  readonly waterDaysNj: number;
  readonly waterOpexNycUsdYr: number;
  readonly waterOpexNjUsdYr: number;
  readonly derateCreditOpexNycUsdYr: number;
  readonly derateCreditOpexNjUsdYr: number;
  readonly conedR1Lt: ReturnType<typeof computeConEdSc9Tariff>;
  readonly conedR2Lt: ReturnType<typeof computeConEdSc9Tariff>;
  readonly conedR1Ht: ReturnType<typeof computeConEdSc9Tariff>;
  readonly conedR2Ht: ReturnType<typeof computeConEdSc9Tariff>;
  readonly psegRscp: ReturnType<typeof computePsegLplTariff>;
  readonly psegCiep: ReturnType<typeof computePsegLplTariff>;
  readonly psegPriCiep: ReturnType<typeof computePsegLplTariff>;
  readonly recoTar: ReturnType<typeof computeOtherNjUtilityTariff>;
  readonly recoPriTar: ReturnType<typeof computeOtherNjUtilityTariff>;
  readonly jcplTar: ReturnType<typeof computeOtherNjUtilityTariff>;
  readonly jcplPriTar: ReturnType<typeof computeOtherNjUtilityTariff>;
  readonly muniTar: ReturnType<typeof computeOtherNjUtilityTariff>;
  readonly muniPriTar: ReturnType<typeof computeOtherNjUtilityTariff>;
}

const SOLVER_COOLING_TABLE_CACHE = new Map<string, readonly PrecomputedCoolingOption[]>();

function getPrecomputedCoolingOptionsForRfp(
  podItKw: number,
  boxCount: number,
  loadFactor: number,
  revenuePerKwMoUsd: number,
): readonly PrecomputedCoolingOption[] {
  const key = `${String(podItKw)}|${String(boxCount)}|${String(loadFactor)}|${String(revenuePerKwMoUsd)}`;
  const hit = SOLVER_COOLING_TABLE_CACHE.get(key);
  if (hit) return hit;

  const multiDeviceLwAdd = 10 * Math.log10(boxCount);
  const table: PrecomputedCoolingOption[] = [];

  for (let cIdx = 0; cIdx < DISCRETE_COOLING_CANDIDATES.length; cIdx++) {
    const cooling = DISCRETE_COOLING_CANDIDATES[cIdx]!;
    const spec = coolingTopologyToParams(cooling);
    const envNyc = computeThermalEnvelope({
      podItKw,
      boxCount,
      cooling,
      itClass: 'W45',
      fwsGlycolPct: 40,
      jur: 'NYC',
    });
    const envNj = computeThermalEnvelope({
      podItKw,
      boxCount,
      cooling,
      itClass: 'W45',
      fwsGlycolPct: 40,
      jur: 'NJ',
    });

    const slabNyc = evaluateStructuralSlab({
      podItKw: podItKw / boxCount,
      boxCount,
      jur: 'NYC',
      floorLevel: 0,
      roofMountedCooler: spec.roofMounted,
    });
    const slabNj = evaluateStructuralSlab({
      podItKw: podItKw / boxCount,
      boxCount,
      jur: 'NJ',
      floorLevel: 0,
      roofMountedCooler: spec.roofMounted,
    });
    const nycFeasible =
      cooling !== 'evap_tower' &&
      envNyc.aug96Point.deratePct <= 25 &&
      slabNyc.status !== 'FAIL';
    const njFeasible = envNj.aug96Point.deratePct <= 25 && slabNj.status !== 'FAIL';
    const fanDeltaNyc = 50 * Math.log10(Math.min(1.0, Math.max(0.2, envNyc.peakEnvelopeFanSpeedRatio)));
    const fanDeltaNj = 50 * Math.log10(Math.min(1.0, Math.max(0.2, envNj.peakEnvelopeFanSpeedRatio)));

    const derateCreditOpexNycUsdYr =
      envNyc.aug96Point.deratePct > 0.5
        ? (envNyc.aug96Point.deratePct / 100) * podItKw * revenuePerKwMoUsd * 1.5
        : 0;
    const derateCreditOpexNjUsdYr =
      envNj.aug96Point.deratePct > 0.5
        ? (envNj.aug96Point.deratePct / 100) * podItKw * revenuePerKwMoUsd * 1.5
        : 0;

    table.push({
      cooling,
      coolingIdx: cIdx,
      envNyc,
      envNj,
      nycFeasible,
      njFeasible,
      podKvaNyc: computePodInstallationKva(envNyc.envelopePeakFacilityKw),
      baseClusterLwDba: spec.baseLwDba + multiDeviceLwAdd,
      fanDeltaNyc,
      fanDeltaNj,
      roofMounted: spec.roofMounted,
      coolerCapexTotalUsd: spec.capexDeltaUsd * boxCount,
      roofDunnageDays: spec.roofMounted ? 42 : 0,
      roofDunnageCapexUsd: spec.roofMounted ? 85000 * boxCount : 0,
      waterDaysNyc: cooling === 'adiabatic_600' ? 8 : cooling === 'evap_tower' ? 28 : 0,
      waterDaysNj: cooling === 'adiabatic_600' ? 8 : cooling === 'evap_tower' ? 12 : 0,
      waterOpexNycUsdYr: cooling === 'adiabatic_600' ? 2500 : cooling === 'evap_tower' ? 22000 : 0,
      waterOpexNjUsdYr: cooling === 'adiabatic_600' ? 2500 : cooling === 'evap_tower' ? 14000 : 0,
      derateCreditOpexNycUsdYr,
      derateCreditOpexNjUsdYr,
      conedR1Lt: computeConEdSc9Tariff({
        schedule: 'SC9_R1_LT_2027',
        wallKw: envNyc.annualWallKw,
        billingDemandKw: envNyc.envelopePeakFacilityKw,
        loadFactor,
        skipProof: true,
      }),
      conedR2Lt: computeConEdSc9Tariff({
        schedule: 'SC9_R2_LT_2027',
        wallKw: envNyc.annualWallKw,
        billingDemandKw: envNyc.envelopePeakFacilityKw,
        loadFactor,
        skipProof: true,
      }),
      conedR1Ht: computeConEdSc9Tariff({
        schedule: 'SC9_R1_HT_2027',
        wallKw: envNyc.annualWallKw,
        billingDemandKw: envNyc.envelopePeakFacilityKw,
        loadFactor,
        skipProof: true,
      }),
      conedR2Ht: computeConEdSc9Tariff({
        schedule: 'SC9_R2_HT_2027',
        wallKw: envNyc.annualWallKw,
        billingDemandKw: envNyc.envelopePeakFacilityKw,
        loadFactor,
        skipProof: true,
      }),
      psegRscp: computePsegLplTariff({
        schedule: 'LPL_S_RSCP',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      psegCiep: computePsegLplTariff({
        schedule: 'LPL_S_CIEP',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      psegPriCiep: computePsegLplTariff({
        schedule: 'LPL_P_CIEP',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      recoTar: computeOtherNjUtilityTariff({
        utility: 'RECO',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        isPrimary: false,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      recoPriTar: computeOtherNjUtilityTariff({
        utility: 'RECO',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        isPrimary: true,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      jcplTar: computeOtherNjUtilityTariff({
        utility: 'JCPL',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        isPrimary: false,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      jcplPriTar: computeOtherNjUtilityTariff({
        utility: 'JCPL',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        isPrimary: true,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      muniTar: computeOtherNjUtilityTariff({
        utility: 'MUNI',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        isPrimary: false,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
      muniPriTar: computeOtherNjUtilityTariff({
        utility: 'MUNI',
        wallKw: envNj.annualWallKw,
        billingDemandKw: envNj.envelopePeakFacilityKw,
        loadFactor,
        isPrimary: true,
        lmpUsdMwh: 52.0,
        skipProof: true,
      }),
    });
  }

  if (SOLVER_COOLING_TABLE_CACHE.size > 64) SOLVER_COOLING_TABLE_CACHE.clear();
  SOLVER_COOLING_TABLE_CACHE.set(key, table);
  return table;
}

/**
 * Zero-transcendental scalar acoustic evaluator using precomputed distance/Maekawa typed-array columns:
 *   0 = passes all statutory limits & 42 dBA cluster target
 *   1 = exceeds statutory limit (WARN tier)
 *   2 = exceeds statutory limit (FAIL blocker tier)
 *   3 = multi-device NYC cluster satisfies § 24-227(a) (<=42) & § 24-227(b) (<=45) + 125 Hz + ZR, but >42 dBA design target
 */
function evalPrecomputedAcousticFast(
  isNyc: boolean,
  distToResFt: number,
  resOverlooks: boolean,
  multiDeviceSubDb: number,
  effLwDba: number,
  effLw125: number,
  distAttenDb: number,
  barrierIlBroadbandDb: number,
  barrierIl125Db: number,
  zrLotLimitDb: number,
  zrLotAttenNoBarrierDb: number,
  zrLotBarrierIl125Db: number,
  hasBarrier: boolean,
): 0 | 1 | 2 | 3 {
  const splDba = effLwDba - distAttenDb - GEOM_ATTEN_Q2_DB - (hasBarrier ? barrierIlBroadbandDb : 0);
  const spl125 = effLw125 - distAttenDb - GEOM_ATTEN_Q2_DB - (hasBarrier ? barrierIl125Db : 0);

  const limitDba = isNyc ? 42.0 : 50.0;
  const limit125 = isNyc ? 53.0 : 60.0;
  const passesBb = splDba <= limitDba;
  const singleSplDba = multiDeviceSubDb > 0 ? splDba - multiDeviceSubDb : splDba;
  const passesStatutoryBb = isNyc ? singleSplDba <= 42.0 && splDba <= 45.0 : passesBb;
  const passes125 = spl125 <= limit125;

  let passesZr = true;
  let zrExcess = -999;
  if (isNyc && zrLotLimitDb > 0) {
    const zrSpl125 =
      effLw125 -
      zrLotAttenNoBarrierDb -
      GEOM_ATTEN_Q2_DB -
      (hasBarrier ? zrLotBarrierIl125Db : 0);
    passesZr = zrSpl125 <= zrLotLimitDb;
    zrExcess = zrSpl125 - zrLotLimitDb;
  }

  const passesOctaves = !isNyc || (passes125 && passesZr);
  if (passesBb && passesOctaves) {
    return 0;
  }
  if (passesStatutoryBb && passesOctaves) {
    return 3;
  }
  const bbExcess = splDba - limitDba;
  const octExcess = spl125 - limit125;
  const hasBlocker =
    (!passesStatutoryBb && (bbExcess > 6 || (distToResFt < 60 && resOverlooks))) ||
    (isNyc && !passes125 && octExcess > 5) ||
    (isNyc && !passesZr && zrExcess > 5);
  return hasBlocker ? 2 : 1;
}

function buildStackFromFeasibleCandidate(
  cand: FeasibleDetCandidate,
  bidDays: number,
): PodStackConfig {
  return {
    cooling: cand.cooling,
    itClass: 'W45',
    fwsGlycolPct: 40,
    ups: cand.ups,
    occupancy: 'non_exclusive_license',
    tapTopology: 'downstream_2nd_ocpd',
    lienWaiverUcc1: true,
    snda: cand.hasSnda,
    ll97Strategy: cand.ll97Strategy,
    powerBilling: 'cost_reimb',
    bidDays,
    acousticPkg: cand.hasAcousticPkg,
    ownerHasDecarbPlan: false,
    hostHasRiderJBIR: false,
    isHighTension: cand.isHighTension,
    floorLevel: 0,
    assumesHost12MoIdr: true,
    dualIsoFailover: cand.dualIsoFailover,
  };
}

/**
 * True exhaustive, permutation-invariant deterministic global discrete-stack & integer-bid utility optimizer
 * across ALL ~5,482 real corridor parcels, full admissible discrete equipment/service/strategy configurations
 * (cooling topology x service tension LT/HT x UPS chemistry x acoustic package x SNDA x LL97 strategy),
 * AND all compliant integer bidDays (< 12 ms).
 */
export function solveParetoOptimal(
  rfp: RfpSpec,
  allParcels: readonly ParcelRecord[],
  options?: { readonly allowDualIsoFailover?: boolean },
): ParetoCandidate | null {
  if (allParcels.length === 0) return null;

  const allowDualIso = options?.allowDualIsoFailover === true;
  const boxCount = rfp.boxCount ?? Math.max(1, Math.ceil(rfp.podItKw / 500));
  const totalFootprintSf = 70 * boxCount;
  const multiDeviceSubDb = boxCount > 1 ? 10 * Math.log10(boxCount) : 0;
  const gpuAmortKwMo = rfp.gpuCapexUsd / (60 * rfp.podItKw);
  const njGrossSut = rfp.gpuCapexUsd * NJ_SALES_TAX_RATE;
  const njUezSut = njGrossSut - Math.min(njGrossSut, NJ_UEZ_MAX_SAVINGS_USD_YR);
  const coolingOptions = getPrecomputedCoolingOptionsForRfp(
    rfp.podItKw,
    boxCount,
    rfp.loadFactor,
    rfp.revenuePerKwMoUsd,
  );
  const upsEvalNyc = DISCRETE_UPS_CANDIDATES.map((ups) => ({
    ups,
    fire: evaluateFireUpsGate({ jur: 'NYC', ups, boxCount, podItKw: rfp.podItKw }),
  })).filter((x) => x.fire.status !== 'FAIL');
  const upsEvalNj = DISCRETE_UPS_CANDIDATES.map((ups) => ({
    ups,
    fire: evaluateFireUpsGate({ jur: 'NJ', ups, boxCount, podItKw: rfp.podItKw }),
  })).filter((x) => x.fire.status !== 'FAIL');

  const svcTableLt = estimateDatasetServicesFast(allParcels, false);
  const svcTableHt = estimateDatasetServicesFast(allParcels, true);
  const maxCompliantBid = Math.max(30, rfp.targetLiveDays);
  const sndaFlags: readonly boolean[] = rfp.requiresSnda ? [true] : [true, false];

  let minPeakWallNyc = Number.POSITIVE_INFINITY;
  let minPeakWallNj = Number.POSITIVE_INFINITY;
  for (let cIdx = 0; cIdx < coolingOptions.length; cIdx++) {
    const cOpt = coolingOptions[cIdx]!;
    if (
      cOpt.nycFeasible &&
      Math.min(
        cOpt.conedR1Lt.allInUsdKwh,
        cOpt.conedR2Lt.allInUsdKwh,
        cOpt.conedR1Ht.allInUsdKwh,
        cOpt.conedR2Ht.allInUsdKwh,
      ) <= rfp.maxAllInPowerUsdKwh
    ) {
      if (cOpt.envNyc.envelopePeakFacilityKw < minPeakWallNyc) {
        minPeakWallNyc = cOpt.envNyc.envelopePeakFacilityKw;
      }
    }
    if (cOpt.njFeasible) {
      const minNjTar = Math.min(
        cOpt.psegRscp.allInUsdKwh,
        cOpt.psegCiep.allInUsdKwh,
        cOpt.psegPriCiep.allInUsdKwh,
        cOpt.recoTar.allInUsdKwh,
        cOpt.recoPriTar.allInUsdKwh,
        cOpt.jcplTar.allInUsdKwh,
        cOpt.jcplPriTar.allInUsdKwh,
        cOpt.muniTar.allInUsdKwh,
        cOpt.muniPriTar.allInUsdKwh,
      );
      if (minNjTar <= rfp.maxAllInPowerUsdKwh) {
        if (cOpt.envNj.envelopePeakFacilityKw < minPeakWallNj) {
          minPeakWallNj = cOpt.envNj.envelopePeakFacilityKw;
        }
      }
    }
  }

  const feasible: FeasibleDetCandidate[] = [];
  let runningFloorU = -1;
  let highestProbedUpperU = -1;

  for (let i = 0; i < allParcels.length; i++) {
    const p = allParcels[i];
    if (!p) continue;
    const isNyc = p.jur === 'NYC';
    const minReqWallKw = isNyc ? minPeakWallNyc : minPeakWallNj;
    if (!Number.isFinite(minReqWallKw)) continue;

    const maxLegalLt = svcTableLt.realitySpareKw[i]!;
    const maxLegalHt = svcTableHt.realitySpareKw[i]!;
    const maxContLt = svcTableLt.maxContZeroHostKw[i]!;
    const maxContHt = svcTableHt.maxContZeroHostKw[i]!;
    if (
      Math.max(maxLegalLt, maxLegalHt) < minReqWallKw ||
      Math.max(maxContLt, maxContHt) < minReqWallKw
    ) {
      continue;
    }

    const upsList = isNyc ? upsEvalNyc : upsEvalNj;
    if (upsList.length === 0) continue;

    // Gate 1: Single-site SLA feasibility (or explicit dual-ISO failover mode)
    const singleSiteMeetsSla =
      rfp.requiredSlaPct <= 99.9 ||
      (rfp.requiredSlaPct <= 99.99 &&
        p.utility === 'CONED' &&
        p.conedNet !== null &&
        p.submarket !== 'SI');
    if (!singleSiteMeetsSla && !allowDualIso) {
      continue;
    }
    const dualIsoFailover = !singleSiteMeetsSla;

    // Gate 2: FEMA Flood Zone X / Zone VE / DFE <= 14 ft
    if (p.sfha) {
      if (rfp.requiresZoneX || p.floodZone === 'VE' || (p.bfeFt ?? 9) + 2 > 14) {
        continue;
      }
    }

    // Gate 3: Precomputed zoning prohibition
    if (svcTableLt.zoningStatusCode[i] === 2) continue;

    // Gate 5: Target-IXP Haversine RTT check across all 6 hubs (runs only on power-feasible parcels!)
    const routedL3RttMs = evaluateTargetIxpRoutedL3MsFast(p.lat, p.lon, rfp.targetIxpIds);
    if (routedL3RttMs > rfp.maxLatencyMs) continue;

    const distAttenDb = svcTableLt.distAttenDb[i]!;
    const barrierIlBbDb = svcTableLt.barrierIlBroadbandDb[i]!;
    const barrierIl125Db = svcTableLt.barrierIl125Db[i]!;
    const zrLotLimDb = svcTableLt.zrLotLimitDb[i]!;
    const zrLotAttenDb = svcTableLt.zrLotAttenNoBarrierDb[i]!;
    const zrLotIl125Db = svcTableLt.zrLotBarrierIl125Db[i]!;

    const resolvedRentYr = resolveAnnualSpaceRentUsd(p, rfp.podItKw);
    const hostRentKwMo = resolvedRentYr / (12 * rfp.podItKw);
    let crtAnnualUsd = 0;
    if (isNyc && resolvedRentYr >= 250000 && isManhattanCrtZone(p)) {
      crtAnnualUsd =
        resolvedRentYr >= 300000
          ? resolvedRentYr * NYC_CRT_EFFECTIVE_RATE
          : resolvedRentYr * NYC_CRT_EFFECTIVE_RATE * ((resolvedRentYr - 250000) / 50000);
    }
    const capexTaxUsd = isNyc ? 0 : p.njUezFlag ? njUezSut : njGrossSut;
    const isLl97Covered = isNyc && (p.bldgSf > 25000 || p.sameLotGsf > 50000);
    const ll97Strategies = isLl97Covered ? DISCRETE_LL97_CANDIDATES : SINGLE_LL97_TIER4;

    const d38FloodDelay = p.sfha ? 15 : 0;
    const d38FloodCapex = p.sfha ? 55000 * boxCount : 0;
    const nwsDelay = p.conedNws ? 71 : 0;

    for (let htFlag = 0; htFlag <= 1; htFlag++) {
      const isHighTension = htFlag === 1;
      const svcTable = isHighTension ? svcTableHt : svcTableLt;
      const nominalVoltageV = svcTable.nominalVoltageV[i]!;
      const serviceKva = svcTable.serviceKva[i]!;
      const hostPeakKw = svcTable.hostPeakKw[i]!;
      const necCommittedKva = svcTable.necCommittedKva[i]!;
      const maxLegalPodKw = svcTable.realitySpareKw[i]!;
      const maxContZeroHostKw = svcTable.maxContZeroHostKw[i]!;
      if (maxLegalPodKw < minReqWallKw || maxContZeroHostKw < minReqWallKw) continue;

      for (let cIdx = 0; cIdx < coolingOptions.length; cIdx++) {
        const cOpt = coolingOptions[cIdx]!;
        if (isNyc ? !cOpt.nycFeasible : !cOpt.njFeasible) continue;

        const env = isNyc ? cOpt.envNyc : cOpt.envNj;
        const peakWallKw = env.envelopePeakFacilityKw;
        if (nominalVoltageV === 208 && peakWallKw > 300) continue;
        if (peakWallKw > maxContZeroHostKw || maxLegalPodKw < peakWallKw) continue;

        const totalPeak = hostPeakKw + peakWallKw;
        const activeTar =
          p.utility === 'CONED'
            ? totalPeak > 1500
              ? isHighTension
                ? cOpt.conedR2Ht
                : cOpt.conedR2Lt
              : isHighTension
                ? cOpt.conedR1Ht
                : cOpt.conedR1Lt
            : p.utility === 'PSEG'
              ? isHighTension
                ? cOpt.psegPriCiep
                : totalPeak < 500
                  ? cOpt.psegRscp
                  : cOpt.psegCiep
              : p.utility === 'JCPL'
                ? isHighTension
                  ? cOpt.jcplPriTar
                  : cOpt.jcplTar
                : p.utility === 'MUNI'
                  ? isHighTension
                    ? cOpt.muniPriTar
                    : cOpt.muniTar
                  : isHighTension
                    ? cOpt.recoPriTar
                    : cOpt.recoTar;
        if (activeTar.allInUsdKwh > rfp.maxAllInPowerUsdKwh) continue;

        const triggersDobEpr =
          isNyc &&
          (isHighTension ||
            cOpt.podKvaNyc >= 1000 ||
            (necCommittedKva < 1000 &&
              necCommittedKva + cOpt.podKvaNyc >= 1000 &&
              !(serviceKva >= 1000 && cOpt.podKvaNyc < 1000)));
        const waterDays = isNyc ? cOpt.waterDaysNyc : cOpt.waterDaysNj;
        const minLegalDaysCool = rfp.requiresSnda ? 15 : 6;
        const minLiveDaysCool = Math.round(
          (isNyc ? 36 : 32) +
            minLegalDaysCool +
            (triggersDobEpr ? 55 : 0) +
            waterDays +
            nwsDelay +
            cOpt.roofDunnageDays +
            d38FloodDelay,
        );
        if (minLiveDaysCool - maxCompliantBid > 30) continue;

        const waterOpexUsdYr = isNyc ? cOpt.waterOpexNycUsdYr : cOpt.waterOpexNjUsdYr;
        const derateCreditUsdYr = isNyc
          ? cOpt.derateCreditOpexNycUsdYr
          : cOpt.derateCreditOpexNjUsdYr;
        const extraAnnualOpexUsd = waterOpexUsdYr + crtAnnualUsd + derateCreditUsdYr;
        const spareHeadroomRatio = maxLegalPodKw / Math.max(1, peakWallKw);
        const powerCostKwMo = activeTar.monthlyCostUsd / rfp.podItKw;

        // Exact cooling-level branch-and-bound pruning before acoustic & LL97 evaluations:
        // minLegalCapex >= $16k (SNDA=$12k < $180k*boxCount migration), avgLl97AnnualUsd >= 0, acoustic CapEx >= 0.
        if (runningFloorU > 0) {
          const minExtraCapexCool =
            cOpt.coolerCapexTotalUsd +
            16000 +
            capexTaxUsd +
            (triggersDobEpr ? 650 : 0) +
            cOpt.roofDunnageCapexUsd +
            d38FloodCapex;
          const bCool = Math.min(maxCompliantBid, Math.max(30, minLiveDaysCool));
          const slipCool = Math.max(0, minLiveDaysCool - bCool);
          const bonusCool = slipCool === 0 ? clamp(rfp.targetLiveDays - bCool, 0, 15) * 0.6 : 0;
          const ldCool = (Math.min(slipCool, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
          const maxMarginCool =
            rfp.revenuePerKwMoUsd -
            powerCostKwMo -
            hostRentKwMo -
            extraAnnualOpexUsd / (12 * rfp.podItKw) -
            minExtraCapexCool / (60 * rfp.podItKw) -
            gpuAmortKwMo +
            bonusCool -
            ldCool;
          const uMaxCool = computeCompositeUtility({
            netMargin5YrKwMo: maxMarginCool,
            slippageDays: slipCool,
            breachProbAtBid: 0,
            spareHeadroomRatio,
          });
          if (uMaxCool + 1e-11 < runningFloorU) continue;
        }

        const fanDelta = isNyc ? cOpt.fanDeltaNyc : cOpt.fanDeltaNj;
        const lwNoSil = cOpt.baseClusterLwDba + fanDelta;
        const lw125NoSil = cOpt.baseClusterLwDba + 4.0 + fanDelta;
        const lwWithSil = lwNoSil - 7.0;
        const lw125WithSil = lw125NoSil - 7.0 * 0.65;

        const acWithPkg = evalPrecomputedAcousticFast(
          isNyc,
          p.distToResFt,
          p.resOverlooks,
          multiDeviceSubDb,
          lwWithSil,
          lw125WithSil,
          distAttenDb,
          barrierIlBbDb,
          barrierIl125Db,
          zrLotLimDb,
          zrLotAttenDb,
          zrLotIl125Db,
          true,
        );
        // If even full barrier + discharge silencer fails peak acoustics, neither acousticPkg=true nor false can pass!
        if (acWithPkg !== 0) continue;

        const acWithoutPkg = evalPrecomputedAcousticFast(
          isNyc,
          p.distToResFt,
          p.resOverlooks,
          multiDeviceSubDb,
          lwNoSil,
          lw125NoSil,
          distAttenDb,
          barrierIlBbDb,
          barrierIl125Db,
          zrLotLimDb,
          zrLotAttenDb,
          zrLotIl125Db,
          cOpt.roofMounted,
        );

        for (let lIdx = 0; lIdx < ll97Strategies.length; lIdx++) {
          const ll97Strategy = ll97Strategies[lIdx]!;
          let avgLl97AnnualUsd = 0;
          if (isLl97Covered) {
            const fastLl97 = computeFastLl97Scalar(
              'NYC',
              p.bldgSf,
              p.sameLotGsf,
              p.espmType,
              p.ghgTons,
              false,
              env.annualWallKw,
              rfp.loadFactor,
              totalFootprintSf,
              ll97Strategy,
            );
            if (fastLl97.gateStatus === 'FAIL') continue;
            avgLl97AnnualUsd = (3 * fastLl97.cost2024Usd + 2 * fastLl97.cost2030Usd) / 5;
          }

          for (let sIdx = 0; sIdx < sndaFlags.length; sIdx++) {
            const hasSnda = sndaFlags[sIdx]!;
            const legalDays = hasSnda ? 15 : 6;
            const legalAndY2Capex = hasSnda ? 16000 : 4000 + 180000 * boxCount;

            for (let acFlag = 0; acFlag <= 1; acFlag++) {
              const hasAcousticPkg = acFlag === 1;
              let d52Delay = 0;
              let d52Capex = 0;
              if (!hasAcousticPkg && acWithoutPkg !== 0) {
                d52Delay = acWithoutPkg === 2 ? 21 : 14;
                d52Capex = (acWithoutPkg === 2 ? 55000 : 28000) * boxCount;
              }

              const extraCapexUsd =
                cOpt.coolerCapexTotalUsd +
                legalAndY2Capex +
                capexTaxUsd +
                (hasAcousticPkg ? 28000 * boxCount : 0) +
                (triggersDobEpr ? 650 : 0) +
                cOpt.roofDunnageCapexUsd +
                d38FloodCapex +
                d52Capex;

              const baseMarginBeforeBidAndLdKwMo =
                rfp.revenuePerKwMoUsd -
                powerCostKwMo -
                hostRentKwMo -
                avgLl97AnnualUsd / (12 * rfp.podItKw) -
                extraAnnualOpexUsd / (12 * rfp.podItKw) -
                extraCapexUsd / (60 * rfp.podItKw) -
                gpuAmortKwMo;

              for (let uIdx = 0; uIdx < upsList.length; uIdx++) {
                const upsEntry = upsList[uIdx]!;
                const ups = upsEntry.ups;
                const upsRank = ups === 'vrla_65kwh' ? 0 : ups === 'flywheel' ? 1 : 2;
                const fireDays = upsEntry.fire.scheduleDaysAdded;
                const d14Delay = (triggersDobEpr ? 55 : 0) + fireDays + waterDays + nwsDelay;
                const d38Delay = cOpt.roofDunnageDays + d38FloodDelay;
                const actualLiveDays = Math.round(
                  (isNyc ? 36 : 32) + legalDays + d14Delay + d38Delay + d52Delay,
                );
                if (actualLiveDays - maxCompliantBid > 30) {
                  continue;
                }
                const minCompliantBid = Math.max(30, actualLiveDays - 30);

                const bStar = Math.min(maxCompliantBid, Math.max(minCompliantBid, actualLiveDays));
                const slipStar = Math.max(0, actualLiveDays - bStar);
                const earlyBonusStar =
                  slipStar === 0 ? clamp(rfp.targetLiveDays - bStar, 0, 15) * 0.6 : 0;
                const ldKwMoStar = (Math.min(slipStar, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
                const maxDetNetMarginKwMo =
                  baseMarginBeforeBidAndLdKwMo + earlyBonusStar - ldKwMoStar;
                const maxPossibleUtility = computeCompositeUtility({
                  netMargin5YrKwMo: maxDetNetMarginKwMo,
                  slippageDays: slipStar,
                  breachProbAtBid: 0,
                  spareHeadroomRatio,
                });

                if (maxPossibleUtility + 1e-11 < runningFloorU) {
                  continue;
                }

                const permitMin = isNyc ? (triggersDobEpr ? 42 : 14) : 14;
                const permitMode = isNyc ? (triggersDobEpr ? 55 : 24) : 24;
                const permitMax = isNyc ? (triggersDobEpr ? 98 : 35) : 28;
                const structAcoustBaseMc =
                  cOpt.roofDunnageDays + waterDays + fireDays + d52Delay + d38FloodDelay;

                if (maxPossibleUtility > highestProbedUpperU + 1e-6) {
                  highestProbedUpperU = maxPossibleUtility;
                  const quickKey = buildCanonicalMcScheduleKey({
                    parcel: p,
                    loadStudyDaysAdded: 0,
                    permitMin,
                    permitMode,
                    permitMax,
                    structAcoustBase: structAcoustBaseMc,
                    legalDays,
                  });
                  const qDraws = computeMonteCarloBidSweepFast(
                    {
                      parcel: p,
                      cooling: cOpt.cooling,
                      itClass: 'W45',
                      fwsGlycolPct: 40,
                      ups,
                      occupancy: 'non_exclusive_license',
                      tapTopology: 'downstream_2nd_ocpd',
                      lienWaiverUcc1: true,
                      snda: hasSnda,
                      ll97Strategy,
                      powerBilling: 'cost_reimb',
                      acousticPkg: hasAcousticPkg,
                      assumesHost12MoIdr: true,
                      isHighTension,
                      floorLevel: 0,
                      podWallKw: peakWallKw,
                      loadStudyDaysAdded: 0,
                      permitMin,
                      permitMode,
                      permitMax,
                      structAcoustBase: structAcoustBaseMc,
                      legalDays,
                      minBid: minCompliantBid,
                      maxBid: maxCompliantBid,
                      canonicalKey: quickKey,
                    },
                    BID_BREACH_SCRATCH,
                  );
                  if (qDraws > 0) {
                    for (let b = minCompliantBid; b <= maxCompliantBid; b++) {
                      const slip = Math.max(0, actualLiveDays - b);
                      const earlyBonus =
                        slip === 0 ? clamp(rfp.targetLiveDays - b, 0, 15) * 0.6 : 0;
                      const ldKwMo = (Math.min(slip, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
                      const netMarginB = baseMarginBeforeBidAndLdKwMo + earlyBonus - ldKwMo;
                      const uExact = computeCompositeUtility({
                        netMargin5YrKwMo: netMarginB,
                        slippageDays: slip,
                        breachProbAtBid: BID_BREACH_SCRATCH[b - minCompliantBid]! / qDraws,
                        spareHeadroomRatio,
                      });
                      if (uExact - 1e-9 > runningFloorU) {
                        runningFloorU = uExact - 1e-9;
                      }
                    }
                  }
                  if (maxPossibleUtility + 1e-11 < runningFloorU) {
                    continue;
                  }
                }

                const stackRank =
                  ((((htFlag * 6 + cIdx) * 2 + lIdx) * 2 + sIdx) * 2 + acFlag) * 3 + upsRank;
                feasible.push({
                  parcel: p,
                  stackRank,
                  cooling: cOpt.cooling,
                  ups,
                  ll97Strategy,
                  isHighTension,
                  dualIsoFailover,
                  actualLiveDays,
                  minCompliantBid,
                  maxCompliantBid,
                  baseMarginBeforeBidAndLdKwMo,
                  maxDetNetMarginKwMo,
                  maxPossibleUtility,
                  allInPowerUsdKwh: activeTar.allInUsdKwh,
                  routedL3RttMs,
                  maxLegalPodKw,
                  spareHeadroomRatio,
                  peakWallKw,
                  hasAcousticPkg,
                  hasSnda,
                  triggersDobEpr,
                  structAcoustBaseMc,
                  legalDays,
                });
              }
            }
          }
        }
      }
    }
  }

  if (feasible.length === 0) {
    return null;
  }

  // Exact global branch-and-bound over all feasible (parcel, discrete stack) candidates ordered by deterministic upper bound:
  // maxPossibleUtility evaluates breachProbAtBid = 0 across all compliant integer bids, providing a strict provable upper bound.
  feasible.sort(
    (a, b) =>
      b.maxPossibleUtility - a.maxPossibleUtility ||
      compareCandidateOrder(a, b),
  );

  let bestCandidate = null as FeasibleDetCandidate | null;
  let bestUtility = -1;
  let bestWinnerResult: ParetoCandidate | null = null;

  for (let idx = 0; idx < feasible.length; idx++) {
    const f = feasible[idx]!;
    if (
      bestCandidate !== null &&
      (f.maxPossibleUtility + 1e-11 < bestUtility ||
        (Math.abs(f.maxPossibleUtility - bestUtility) <= 1e-11 &&
          f.maxPossibleUtility <= bestUtility &&
          compareCandidateOrder(f, bestCandidate) > 0))
    ) {
      break;
    }

    const isNyc = f.parcel.jur === 'NYC';
    let maxAllowedArg: Int16Array | undefined;
    if (bestCandidate !== null) {
      const normHeadroom = clamp((f.spareHeadroomRatio - 1.0) / 1.0, 0, 1);
      const canTie = compareCandidateOrder(f, bestCandidate) < 0;
      const targetU = canTie ? bestUtility - 1e-12 : bestUtility + 1e-12;
      let anyViable = false;
      for (let b = f.minCompliantBid; b <= f.maxCompliantBid; b++) {
        const slip = Math.max(0, f.actualLiveDays - b);
        const earlyBonus = slip === 0 ? clamp(rfp.targetLiveDays - b, 0, 15) * 0.6 : 0;
        const ldKwMo = (Math.min(slip, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
        const netMarginB = f.baseMarginBeforeBidAndLdKwMo + earlyBonus - ldKwMo;
        const fixedPart = 0.55 * clamp((netMarginB + 60) / 140, 0, 1) + 0.15 * normHeadroom;
        const neededSchedContrib = targetU - fixedPart;
        const maxSchedContrib = 0.3 * clamp(1 - slip / 35, 0, 1);
        let maxCount: number;
        if (neededSchedContrib <= 0) {
          maxCount = 500;
        } else if (neededSchedContrib > maxSchedContrib + 1e-12) {
          maxCount = -1;
        } else {
          const maxProb = ((1 - slip / 35) - neededSchedContrib / 0.3) / 0.45;
          maxCount = Math.min(500, Math.floor(maxProb * 500 + 1e-7));
        }
        MAX_ALLOWED_BREACH_SCRATCH[b - f.minCompliantBid] = maxCount;
        if (maxCount >= 0) anyViable = true;
      }
      if (!anyViable) continue;
      maxAllowedArg = MAX_ALLOWED_BREACH_SCRATCH;
    }

    const permitMin = isNyc ? (f.triggersDobEpr ? 42 : 14) : 14;
    const permitMode = isNyc ? (f.triggersDobEpr ? 55 : 24) : 24;
    const permitMax = isNyc ? (f.triggersDobEpr ? 98 : 35) : 28;
    const canonicalKey = buildCanonicalMcScheduleKey({
      parcel: f.parcel,
      loadStudyDaysAdded: 0,
      permitMin,
      permitMode,
      permitMax,
      structAcoustBase: f.structAcoustBaseMc,
      legalDays: f.legalDays,
    });

    const draws = computeMonteCarloBidSweepFast(
      {
        parcel: f.parcel,
        cooling: f.cooling,
        itClass: 'W45',
        fwsGlycolPct: 40,
        ups: f.ups,
        occupancy: 'non_exclusive_license',
        tapTopology: 'downstream_2nd_ocpd',
        lienWaiverUcc1: true,
        snda: f.hasSnda,
        ll97Strategy: f.ll97Strategy,
        powerBilling: 'cost_reimb',
        acousticPkg: f.hasAcousticPkg,
        assumesHost12MoIdr: true,
        isHighTension: f.isHighTension,
        floorLevel: 0,
        podWallKw: f.peakWallKw,
        loadStudyDaysAdded: 0,
        permitMin,
        permitMode,
        permitMax,
        structAcoustBase: f.structAcoustBaseMc,
        legalDays: f.legalDays,
        minBid: f.minCompliantBid,
        maxBid: f.maxCompliantBid,
        canonicalKey,
        maxAllowedBreaches: maxAllowedArg,
      },
      BID_BREACH_SCRATCH,
    );
    if (draws <= 0) continue;

    let localBestBid = f.maxCompliantBid;
    let localBestUtil = -1;
    for (let b = f.minCompliantBid; b <= f.maxCompliantBid; b++) {
      const slip = Math.max(0, f.actualLiveDays - b);
      const earlyBonus =
        slip === 0 ? clamp(rfp.targetLiveDays - b, 0, 15) * 0.6 : 0;
      const ldKwMo = (Math.min(slip, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
      const netMarginB = f.baseMarginBeforeBidAndLdKwMo + earlyBonus - ldKwMo;
      const breachProb = BID_BREACH_SCRATCH[b - f.minCompliantBid]! / draws;
      const utilB = computeCompositeUtility({
        netMargin5YrKwMo: netMarginB,
        slippageDays: slip,
        breachProbAtBid: breachProb,
        spareHeadroomRatio: f.spareHeadroomRatio,
      });
      if (utilB > localBestUtil) {
        localBestUtil = utilB;
        localBestBid = b;
      }
    }

    if (
      bestCandidate === null ||
      localBestUtil > bestUtility + 1e-12 ||
      (Math.abs(localBestUtil - bestUtility) <= 1e-12 &&
        compareCandidateOrder(f, bestCandidate) < 0)
    ) {
      const optStack = buildStackFromFeasibleCandidate(f, localBestBid);
      const fullEval = evaluateSingleSimulationCore(rfp, f.parcel, optStack, true, false);
      if (fullEval.hardBreaches.length > 0 || fullEval.events.some((e) => e.hardFailure)) {
        continue;
      }
      if (
        bestCandidate === null ||
        fullEval.utilityScore > bestUtility ||
        (fullEval.utilityScore === bestUtility && compareCandidateOrder(f, bestCandidate) < 0)
      ) {
        bestCandidate = f;
        bestUtility = fullEval.utilityScore;
        bestWinnerResult = {
          parcelId: f.parcel.id,
          jur: f.parcel.jur,
          submarket: f.parcel.submarket,
          addr: f.parcel.addr,
          lat: f.parcel.lat,
          lon: f.parcel.lon,
          stack: optStack,
          utilityScore: fullEval.utilityScore,
          netMargin5YrKwMo: fullEval.netMargin5YrKwMo,
          allInPowerUsdKwh: fullEval.allInPowerUsdKwh,
          actualLiveDays: fullEval.actualLiveDays,
          p90Days: fullEval.monteCarlo!.p90Days,
          fiberRttMs: fullEval.routedL3RttMs,
          ll97AnnualUsd: fullEval.ll97Annual2024Usd,
          capexSalesTaxUsd: fullEval.capexSalesTaxUsd,
        };
      }
    }
  }

  return bestWinnerResult;
}

interface CoreSimEval {
  readonly seed: number;
  readonly seedHex: string;
  readonly effectiveBidDays: number;
  readonly events: readonly ShockEvent[];
  readonly hardBreaches: readonly string[];
  readonly violatedStatutes: readonly string[];
  readonly actualLiveDays: number;
  readonly slippageDays: number;
  readonly totalLdUsd: number;
  readonly allInPowerUsdKwh: number;
  readonly ll97Annual2024Usd: number;
  readonly ll97Annual2030Usd: number;
  readonly capexSalesTaxUsd: number;
  readonly crtAnnualUsd: number;
  readonly fiberFloorRttMs: number;
  readonly routedL3RttMs: number;
  readonly peakDeratePct: number;
  readonly infraContributionMarginKwMo: number;
  readonly gpuAmortizationKwMo: number;
  readonly netMargin5YrKwMo: number;
  readonly spareHeadroomRatio: number;
  readonly utilityScore: number;
  readonly p90Approx: number;
  readonly mcInput: Parameters<typeof runMonteCarloSchedule>[0];
  readonly monteCarlo: ReturnType<typeof runMonteCarloSchedule> | null;
}

function evaluateSingleSimulationCore(
  rfp: RfpSpec,
  parcel: ParcelRecord,
  stack: PodStackConfig,
  withMonteCarlo: boolean,
  autoOptimizeBidDays = false,
): CoreSimEval {
  const fastSolverMode = !withMonteCarlo && autoOptimizeBidDays;
  const boxCount = rfp.boxCount ?? Math.max(1, Math.ceil(rfp.podItKw / 500));
  const totalFootprintSf = 70 * boxCount;

  const thermal = evaluateParcelThermalPhysical(parcel, {
    podItKw: rfp.podItKw,
    boxCount,
    cooling: stack.cooling,
    itClass: stack.itClass,
    fwsGlycolPct: stack.fwsGlycolPct,
    ups: stack.ups,
    upsKwh: stack.upsKwh,
    acousticPkg: stack.acousticPkg,
    floorLevel: stack.floorLevel ?? 0,
    skipProof: fastSolverMode,
  });

  const annualWallKw = thermal.annualWallKw;
  const peakWallKw = thermal.envelopePeakFacilityKw;
  const podKva = computePodInstallationKva(peakWallKw);

  const electrical = evaluateParcelElectrical(parcel, {
    podWallKw: peakWallKw,
    annualWallKw,
    billingDemandKw: peakWallKw,
    loadFactor: rfp.loadFactor,
    isHighTension: stack.isHighTension,
    hostHasRiderJBIR: stack.hostHasRiderJBIR,
    assumesHost12MoIdr: stack.assumesHost12MoIdr,
    requestedSlaPct: rfp.requiredSlaPct,
    skipProof: fastSolverMode,
  });

  const permit = evaluatePermittingClock({
    jur: parcel.jur,
    podKva,
    hostServiceKva: electrical.estimatedServiceKva,
    existingLoadKva: electrical.headroom.necCommittedKva,
    tapTopology: stack.tapTopology,
    isHighTension: stack.isHighTension,
    skipProof: fastSolverMode,
  });

  const zoning = fastSolverMode
    ? {
        status: evaluateZoningStatusFast(parcel),
        districtClass: '',
        citation: '',
        note: '',
      }
    : evaluateZoningGate(parcel);

  const ll97 = computeLl97Exposure({
    jur: parcel.jur,
    buildingGsf: parcel.bldgSf,
    sameLotTotalGsf: parcel.sameLotGsf,
    espmCategory: mapRawEspmType(parcel.espmType),
    baselineTco2e: parcel.ghgTons ?? undefined,
    ownerHasDecarbPlan: stack.ownerHasDecarbPlan,
    boxWallKw: annualWallKw,
    loadFactor: rfp.loadFactor,
    boxFootprintSf: totalFootprintSf,
    strategy: stack.ll97Strategy,
    skipProof: fastSolverMode,
  });

  const resolvedAnnualRentUsd = resolveAnnualSpaceRentUsd(parcel, rfp.podItKw, stack);
  const crt = computeCrtLiability({
    jur: parcel.jur,
    crtZone: isManhattanCrtZone(parcel),
    occupancy: stack.occupancy,
    baseSpaceRentUsdYr: resolvedAnnualRentUsd,
    annualPowerReimbUsdYr: electrical.tariff.annualCostUsd,
    powerBilling: stack.powerBilling,
  });

  const resolvedGpuCapexUsd = stack.gpuCapexUsd ?? rfp.gpuCapexUsd;
  const capexTax = computeCapexSalesTax({
    jur: parcel.jur,
    gpuCapexUsd: resolvedGpuCapexUsd,
    njUezFlag: parcel.njUezFlag,
    podMw: peakWallKw / 1000,
    skipProof: fastSolverMode,
  });

  const legalShield = evaluateLegalShield({
    parcel,
    occupancy: stack.occupancy,
    lienWaiverUcc1: stack.lienWaiverUcc1,
    snda: stack.snda,
    powerBilling: stack.powerBilling,
    requiresSnda: rfp.requiresSnda,
    requiresLienWaiver: rfp.requiresLienWaiver,
    complianceRegimes: rfp.complianceRegimes,
    skipProof: fastSolverMode,
  });

  const rtt = evaluateTargetIxpRtt(parcel, rfp.targetIxpIds);

  const events: ShockEvent[] = [];
  const hardBreaches: string[] = [];
  const violatedStatutes: string[] = [];

  const pushStatute = (s: string | null) => {
    if (s && !violatedStatutes.includes(s)) violatedStatutes.push(s);
  };

  // Canonical cross-mode NEC 220.87 load study clock (zero silent NJ jurisdiction override!)
  const effectiveLoadStudyDays = electrical.headroom.loadStudyDaysAdded;

  let cumulativeDays =
    (parcel.jur === 'NJ' ? 32 : 36) + legalShield.scheduleDaysAdded;
  const coolingSpec = coolingTopologyToParams(stack.cooling);
  let extraCapexUsd =
    coolingSpec.capexDeltaUsd * boxCount +
    legalShield.legalCapexUsd +
    capexTax.taxUsd +
    (stack.acousticPkg ? 28000 * boxCount : 0) +
    permit.eprFeeUsd;
  let extraAnnualOpexUsd = thermal.waterLl77.annualComplianceUsd + crt.annualCrtUsd;

  const eventExplicitBreachFlags: boolean[] = [];

  // =========================================================================
  // EVENT 1 — DAY 14 // PERMITTING, DOB EPR, FDNY BESS, LL77 & CONED QUEUE
  // =========================================================================
  const d14BreachStart = hardBreaches.length;
  let d14Delay = 0;
  let d14Hard = false;
  const d14Issues: string[] = [];
  let d14Statute: string | null = null;

  if (effectiveLoadStudyDays > 0) {
    d14Delay += effectiveLoadStudyDays;
    d14Issues.push(
      `NEC 220.87(2) 30-day continuous logger study + 5d [MOD] PE report (+${effectiveLoadStudyDays}d; waive only with 12-mo utility IDR bills)`,
    );
  }
  if (permit.triggersDobEpr) {
    d14Delay += 55;
    d14Issues.push(
      `NYC DOB EPR triggered under 1 RCNY § 4000-01 (+55d, $650 fee; feeder ${podKva.toFixed(0)} kVA)`,
    );
    if (
      parcel.jur === 'NYC' &&
      electrical.estimatedServiceKva >= 1000 &&
      stack.tapTopology === 'upstream_2nd_ocpd'
    ) {
      d14Hard = true;
      const eprTrapStatute =
        '1 RCNY § 4000-01 (NYC DOB EPR Pre-Approval Work Prohibition — 2nd-Level OCPD Tap on >= 1,000 kVA Service)';
      d14Statute = d14Statute ?? eprTrapStatute;
      pushStatute(eprTrapStatute);
      hardBreaches.push(
        'NYC 1 RCNY § 4000-01 2nd-level OCPD tap on >= 1,000 kVA service without prior DOB EPR approval',
      );
    }
  }
  if (thermal.fireUps.status === 'FAIL') {
    d14Delay += thermal.fireUps.scheduleDaysAdded;
    d14Hard = true;
    d14Statute = thermal.fireUps.violatedStatute;
    pushStatute(d14Statute);
    d14Issues.push(thermal.fireUps.reason);
    hardBreaches.push(
      thermal.fireUps.violatedStatute
        ? 'NYC 1 RCNY § 3616-07 1 kWh indoor Li-ion BESS delay'
        : thermal.fireUps.reason,
    );
  } else if (thermal.fireUps.scheduleDaysAdded > 0) {
    d14Delay += thermal.fireUps.scheduleDaysAdded;
    d14Issues.push(thermal.fireUps.reason);
  }
  if (thermal.waterLl77.status === 'FAIL') {
    d14Delay += thermal.waterLl77.scheduleDaysAdded;
    d14Hard = true;
    d14Statute = d14Statute ?? thermal.waterLl77.violatedStatute;
    pushStatute(thermal.waterLl77.violatedStatute);
    d14Issues.push(thermal.waterLl77.reason);
    hardBreaches.push('NYC LL77 / LL159 (2025) open cooling tower Legionella mandate');
  } else if (thermal.waterLl77.scheduleDaysAdded > 0) {
    d14Delay += thermal.waterLl77.scheduleDaysAdded;
    d14Issues.push(thermal.waterLl77.reason);
  }
  if (electrical.status === 'FAIL') {
    d14Delay += 75;
    d14Hard = true;
    const elecStat =
      parcel.jur === 'NYC'
        ? '2025 NYC Electrical Code (LL 128/2024) / NEC 220.87 & 215.2 (Service Headroom / Voltage Failure)'
        : 'NJ UCC Electrical Subcode (N.J.A.C. 5:23-3.16) / 2023 NEC 220.87 & 215.2 (Service Headroom Failure)';
    d14Statute = d14Statute ?? elecStat;
    pushStatute(elecStat);
    d14Issues.push(...electrical.blockers);
    hardBreaches.push(electrical.blockers[0] ?? 'Electrical headroom failure');
  }
  if (parcel.conedNws) {
    // Unconditional NWS utility review queue alignment (+71d incremental over 24d base = 95d modal; 222d P99 / 240d max)
    d14Delay += 71;
    d14Issues.push(
      `ConEd NWS constrained network (${parcel.conedNet ?? 'NYC'}) adds +71d load-letter queue (95d modal / 222d P99 / 240d max ConEd Rule 9.2 vault reinforcement tail).`,
    );
  }
  if (zoning.status === 'FAIL') {
    d14Hard = true;
    d14Statute = d14Statute ?? zoning.citation;
    pushStatute(zoning.citation);
    d14Issues.push(zoning.note);
    hardBreaches.push(`Zoning prohibition: ${zoning.districtClass}`);
  }

  cumulativeDays += d14Delay;
  eventExplicitBreachFlags.push(hardBreaches.length > d14BreachStart);
  if (!fastSolverMode) {
    events.push({
      stepIndex: 0,
      timeLabel: 'DAY 14',
      dayOffset: 14,
      title: 'PERMITTING, UTILITY & CODE QUEUE',
      status: d14Hard ? 'FAIL' : d14Delay > 0 ? 'WARN' : 'PASS',
      delayDaysAdded: d14Delay,
      capexDeltaUsd: permit.eprFeeUsd,
      annualOpexDeltaUsd: thermal.waterLl77.annualComplianceUsd,
      throughputDeratePct: 0,
      hardFailure: d14Hard,
      violatedStatute: d14Statute,
      summary:
        d14Issues.length > 0
          ? d14Issues.join(' | ')
          : `Cleared ${permit.jur === 'NJ' ? 'NJ UCC 20-day clock' : 'NYC LME fast-track'}; ${electrical.headroom.maxLegalPodKw.toFixed(0)} kW NEC 220.87 spare vs ${peakWallKw.toFixed(0)} kW envelope peak.`,
      proof: permit.proof,
    });
  }

  // =========================================================================
  // EVENT 2 — DAY 38 // STRUCTURAL SLAB & FEMA FLOOD AUDIT
  // =========================================================================
  const d38BreachStart = hardBreaches.length;
  let d38Delay = thermal.structural.scheduleDaysAdded;
  let d38Capex = thermal.structural.capexAdderUsd;
  let d38Hard = thermal.structural.status === 'FAIL';
  let d38Statute: string | null = d38Hard
    ? parcel.jur === 'NYC'
      ? '2022 NYCBC Table 1607.1 (Upper-Floor Slab Live-Load Exceeded)'
      : 'NJ UCC / IBC Table 1607.1 (Upper-Floor Slab Live-Load Exceeded)'
    : null;
  const d38Issues: string[] = [];

  if (thermal.structural.status !== 'PASS') {
    d38Issues.push(...thermal.structural.reasons);
    if (d38Hard) {
      pushStatute(d38Statute);
      hardBreaches.push(
        thermal.structural.floorLoadPsf > 250
          ? 'Structural slab live-load failure (70 sq ft pod > 250 psf Heavy Mfg upper-floor benchmark)'
          : 'Structural slab live-load failure (70 sq ft pod > 125 psf non-heavy upper-floor benchmark)',
      );
    }
  }
  if (parcel.sfha) {
    const floodStatuteBase =
      parcel.jur === 'NYC'
        ? `2022 NYCBC Appendix G / FEMA NFHL Special Flood Hazard Area (${parcel.floodZone})`
        : `N.J.A.C. 7:13 Flood Hazard Area Control Act / FEMA NFHL (${parcel.floodZone})`;
    const bfeNote =
      parcel.bfeFt !== null
        ? `BFE ${parcel.bfeFt} ft`
        : 'unrecorded BFE [9 ft proxy]';
    const requiredDfeFt = (parcel.bfeFt ?? 9) + 2; // ASCE 24 Class 4 +2 ft freeboard
    if (rfp.requiresZoneX) {
      d38Hard = true;
      d38Statute = floodStatuteBase;
      pushStatute(d38Statute);
      hardBreaches.push(`FEMA ${parcel.floodZone} flood zone violates ${rfp.id} mandatory Zone X requirement`);
      d38Issues.push(`Parcel sits in FEMA ${parcel.floodZone} 100-yr SFHA; ${rfp.id} mandates Flood Zone X.`);
    } else if (parcel.floodZone === 'VE') {
      d38Hard = true;
      d38Statute = `${floodStatuteBase} — Coastal Velocity Wave Action`;
      pushStatute(d38Statute);
      hardBreaches.push('FEMA Zone VE coastal high-hazard velocity wave zone is unmitigable for ground-level pod');
      d38Issues.push('FEMA Zone VE coastal velocity wave action cannot be mitigated with a yard platform.');
    } else if (requiredDfeFt > 14) {
      d38Hard = true;
      d38Statute = `${floodStatuteBase} — ASCE 24 DFE ${requiredDfeFt} ft > 14 ft Platform Limit [MOD]`;
      pushStatute(d38Statute);
      hardBreaches.push(
        `FEMA ${parcel.floodZone} required DFE (${requiredDfeFt} ft = ${bfeNote} + 2 ft ASCE 24 Class 4) exceeds 14 ft [MOD] elevated steel platform feasibility limit`,
      );
      d38Issues.push(
        `Required ASCE 24 Class 4 DFE (${requiredDfeFt} ft NAVD88 from ${bfeNote}) exceeds 14 ft [MOD] structural steel platform feasibility limit.`,
      );
    } else {
      d38Delay += 15;
      d38Capex += 55000 * boxCount;
      d38Issues.push(
        `FEMA ${parcel.floodZone} SFHA mitigated via elevated steel platform to DFE ${requiredDfeFt} ft NAVD88 (${bfeNote} + 2 ft ASCE 24 Class 4, +15d, +$${formatIntCommas(55000 * boxCount)}).`,
      );
    }
  }

  cumulativeDays += d38Delay;
  extraCapexUsd += d38Capex;
  eventExplicitBreachFlags.push(hardBreaches.length > d38BreachStart);
  if (!fastSolverMode) {
    events.push({
      stepIndex: 1,
      timeLabel: 'DAY 38',
      dayOffset: 38,
      title: 'STRUCTURAL SLAB & FEMA FLOOD AUDIT',
      status: d38Hard ? 'FAIL' : d38Delay > 0 || d38Capex > 0 ? 'WARN' : 'PASS',
      delayDaysAdded: d38Delay,
      capexDeltaUsd: d38Capex,
      annualOpexDeltaUsd: 0,
      throughputDeratePct: 0,
      hardFailure: d38Hard,
      violatedStatute: d38Statute,
      summary:
        d38Issues.length > 0
          ? d38Issues.join(' | ')
          : `Ground-floor slab (${thermal.structural.podEnclosurePsf.toFixed(1)} psf bare / ${thermal.structural.integratedSkidPsf.toFixed(1)} psf skid) & FEMA Flood Zone ${parcel.floodZone} cleared.`,
      proof: thermal.structural.proof,
    });
  }

  // =========================================================================
  // EVENT 3 — DAY 52 // 10 PM ACOUSTIC COMPLIANCE AUDIT (PEAK ENVELOPE + POST-MITIGATION)
  // =========================================================================
  const d52BreachStart = hardBreaches.length;
  const ac = thermal.envelopePeakAcoustic;
  const acOutcome = evaluatePeakAcousticMitigation({
    parcel,
    cooling: stack.cooling,
    hasAcousticPkg: stack.acousticPkg,
    boxCount,
    peakEnvelopeFanSpeedRatio: thermal.peakEnvelopeFanSpeedRatio,
    envelopePeakAcoustic: ac,
    skipProof: fastSolverMode,
  });
  const d52Delay = acOutcome.retrofitDays;
  const d52Capex = acOutcome.retrofitCapexUsd;
  const d52Hard = acOutcome.hardFailure;
  const activeEventAc = acOutcome.effectiveAcoustic;
  const attemptedRetrofitAc = acOutcome.attemptedRetrofitAcoustic;
  const hasNonBlockingAcWarn = !d52Hard && activeEventAc.warnings.length > 0;
  let d52Statute: string | null = null;
  let d52Summary = `Cleared ${parcel.jur === 'NYC' ? `NYC § 24-227 (42/45 dBA), § 24-232 (53 dB @ 125 Hz)${ac.zrLotLine125HzLimitDb !== null ? ' & ZR § 42-413/414 lot-line' : ''}` : 'NJ N.J.A.C. 7:29 (50 dBA)'} across full 20-yr thermal envelope: ${ac.splDisplayFormatted} at ${Math.round(parcel.distToResFt)} ft${hasNonBlockingAcWarn ? ` (${activeEventAc.warnings.join(' | ')})` : ''}.`;

  if (acOutcome.retrofitApplied) {
    const unmitDetail = !ac.passesBroadband
      ? (() => {
          const [uL, uR] = formatDisplayComparison(ac.splDbaAtReceiver, '>', ac.broadbandLimitDba, 1);
          const uDisp = ac.splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${uL} dBA`;
          return `${uDisp} > ${uR} dBA`;
        })()
      : !ac.passes125HzOctave
        ? (() => {
            const [oL, oR] = formatDisplayComparison(ac.spl125HzDb, '>', ac.octave125HzLimitDb, 1);
            return `${oL} dB > ${oR} dB @ 125 Hz`;
          })()
        : ac.zrLotLine125HzLimitDb !== null && !ac.passesZrLotLine125Hz
          ? (() => {
              const [zL, zR] = formatDisplayComparison(
                ac.zrLotLineSpl125HzDb,
                '>',
                ac.zrLotLine125HzLimitDb,
                1,
              );
              return `${zL} dB > ${zR} dB @ lot line`;
            })()
          : ac.splDisplayFormatted;
    const mitigatedAc = activeEventAc;
    const mitOp = mitigatedAc.passesBroadband ? '<=' : '>';
    const [mitLhs, mitRhs] = formatDisplayComparison(
      mitigatedAc.splDbaAtReceiver,
      mitOp,
      mitigatedAc.broadbandLimitDba,
      1,
    );
    const mitDisplay =
      mitigatedAc.splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${mitLhs} dBA`;
    d52Summary = `Peak-envelope acoustic exceedance (${unmitDetail} / ${ac.spl125HzDb.toFixed(1)} dB @ 125 Hz) mitigated to ${mitDisplay} ${mitOp} ${mitRhs} dBA via barrier + discharge silencer retrofit (+${d52Delay}d, +$${formatIntCommas(d52Capex)}).`;
  } else if (d52Hard) {
    // Statutory compliance check on the configured stack `ac`:
    // If all statutory thresholds (§ 24-227(a) <=42, § 24-227(b) <=45, § 24-232 <=53, ZR lot line) pass on `ac`
    // and rejection is strictly on the conservative 42.0 dBA combined-cluster host-HVAC underwriting target [MOD],
    // NEVER record a false statutory violation in `violatedStatutes`.
    const configuredSatisfiesAllStatutes =
      parcel.jur === 'NYC' &&
      ac.passesStatutoryBroadband &&
      !ac.passesBroadband &&
      ac.passes125HzOctave &&
      ac.passesZrLotLine125Hz;

    if (configuredSatisfiesAllStatutes) {
      d52Statute = null;
      const [rawClusterLhs, rawLim42Rhs] = formatDisplayComparison(
        ac.splDbaAtReceiver,
        '>',
        ac.broadbandLimitDba,
        1,
      );
      const [rawCumLhs] = formatDisplayComparison(
        ac.splDbaAtReceiver,
        '<=',
        ac.cumulativeLotLimitDba,
        1,
      );
      const dCluster = Math.max(
        rawClusterLhs.split('.')[1]?.length ?? 1,
        rawCumLhs.split('.')[1]?.length ?? 1,
      );
      const [clusterLhs, lim42Rhs] =
        dCluster > (rawClusterLhs.split('.')[1]?.length ?? 1)
          ? formatDisplayComparison(ac.splDbaAtReceiver, '>', ac.broadbandLimitDba, dCluster)
          : [rawClusterLhs, rawLim42Rhs];
      const [singleLhs, singleRhs] = formatDisplayComparison(
        ac.singleDeviceSplDba,
        '<=',
        ac.broadbandLimitDba,
        1,
      );
      const [cumLhs, cumRhs] = formatDisplayComparison(
        ac.splDbaAtReceiver,
        '<=',
        ac.cumulativeLotLimitDba,
        dCluster,
      );
      const failMsg = `Unmitigable peak-envelope cluster acoustic exceedance at ${Math.round(parcel.distToResFt)} ft: ${boxCount}-pod cluster ${clusterLhs} dBA > ${lim42Rhs} dBA combined-cluster target [MOD] (single pod ${singleLhs} dBA <= ${singleRhs} dBA § 24-227(a), cluster ${cumLhs} dBA <= ${cumRhs} dBA § 24-227(b); insufficient <3 dB host-HVAC margin).`;
      hardBreaches.push(failMsg);
      d52Summary = failMsg;
    } else {
      d52Statute =
        parcel.jur === 'NYC'
          ? ac.zrLotLine125HzLimitDb !== null
            ? 'NYC Admin. Code § 24-227 (42/45 dBA), § 24-232 (53 dB @ 125 Hz) & ZR §§ 42-413/42-414'
            : 'NYC Admin. Code § 24-227 (42/45 dBA) & § 24-232 (53 dB @ 125 Hz)'
          : 'NJ Noise Control Regulation N.J.A.C. 7:29 (50 dBA)';
      pushStatute(d52Statute);

      const formatStatutoryExceedance = (cand: typeof ac): string => {
        const parts: string[] = [];
        if (!cand.passesBroadband) {
          const lim =
            parcel.jur === 'NYC' &&
            boxCount > 1 &&
            cand.singleDeviceSplDba <= cand.broadbandLimitDba &&
            !cand.passesCumulativeLotBroadband
              ? cand.cumulativeLotLimitDba
              : cand.broadbandLimitDba;
          const [bL, bR] = formatDisplayComparison(cand.splDbaAtReceiver, '>', lim, 1);
          const bDisp = cand.splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${bL} dBA`;
          parts.push(
            `${bDisp} > ${bR} dBA (${parcel.jur === 'NYC' ? (lim === 45 ? '§ 24-227(b)' : '§ 24-227(a)') : 'N.J.A.C. 7:29'})`,
          );
        }
        if (parcel.jur === 'NYC' && !cand.passes125HzOctave) {
          const [oL, oR] = formatDisplayComparison(cand.spl125HzDb, '>', cand.octave125HzLimitDb, 1);
          parts.push(`${oL} dB > ${oR} dB @ 125 Hz (§ 24-232)`);
        }
        if (
          parcel.jur === 'NYC' &&
          cand.zrLotLine125HzLimitDb !== null &&
          !cand.passesZrLotLine125Hz
        ) {
          const [zL, zR] = formatDisplayComparison(
            cand.zrLotLineSpl125HzDb,
            '>',
            cand.zrLotLine125HzLimitDb,
            1,
          );
          parts.push(`${zL} dB > ${zR} dB @ lot line (ZR §§ 42-413/414)`);
        }
        return parts.length > 0
          ? parts.join('; ')
          : `${cand.splDisplayFormatted} / ${cand.spl125HzDb.toFixed(1)} dB @ 125 Hz`;
      };

      let retrofitNote = '';
      if (!stack.acousticPkg) {
        const attemptedOnlyClusterMargin =
          parcel.jur === 'NYC' &&
          attemptedRetrofitAc.passesStatutoryBroadband &&
          !attemptedRetrofitAc.passesBroadband &&
          attemptedRetrofitAc.passes125HzOctave &&
          attemptedRetrofitAc.passesZrLotLine125Hz;
        if (attemptedOnlyClusterMargin) {
          const [attLhs, attLim] = formatDisplayComparison(
            attemptedRetrofitAc.splDbaAtReceiver,
            '>',
            attemptedRetrofitAc.broadbandLimitDba,
            1,
          );
          retrofitNote = ` (even with hypothetical barrier + silencer retrofit, ${boxCount}-pod cluster reaches ${attLhs} dBA > ${attLim} dBA combined-cluster target [MOD])`;
        } else {
          retrofitNote = ` (even with hypothetical barrier + silencer retrofit: ${formatStatutoryExceedance(attemptedRetrofitAc)})`;
        }
      }
      const failMsg = `Unmitigable peak-envelope acoustic breach at ${Math.round(parcel.distToResFt)} ft: configured ${formatStatutoryExceedance(ac)}${retrofitNote}.`;
      hardBreaches.push(failMsg);
      d52Summary = failMsg;
    }
  }

  cumulativeDays += d52Delay;
  extraCapexUsd += d52Capex;
  eventExplicitBreachFlags.push(hardBreaches.length > d52BreachStart);
  if (!fastSolverMode) {
    events.push({
      stepIndex: 2,
      timeLabel: 'DAY 52',
      dayOffset: 52,
      title: '10 PM ACOUSTIC COMPLIANCE AUDIT',
      status: d52Hard
        ? 'FAIL'
        : d52Delay > 0 || !activeEventAc.passesBroadband || hasNonBlockingAcWarn
          ? 'WARN'
          : 'PASS',
      delayDaysAdded: d52Delay,
      capexDeltaUsd: d52Capex,
      annualOpexDeltaUsd: 0,
      throughputDeratePct: 0,
      hardFailure: d52Hard,
      violatedStatute: d52Statute,
      summary: d52Summary,
      proof: activeEventAc.proof,
    });
  }

  // =========================================================================
  // EVENT 4 — DAY 78 (AUGUST) // 96°F HEATWAVE & COUPLED BREAKER ENVELOPE
  // =========================================================================
  const d78BreachStart = hardBreaches.length;
  const aug = thermal.aug96Point;
  const augPueFormatted = Number.isFinite(aug.pue) ? `PUE ${aug.pue.toFixed(3)}` : 'PUE TRIP';
  const freezeFail = thermal.freezeLoop.status === 'FAIL';
  const effectiveAllInUsdKwh = electrical.tariff.allInUsdKwh;
  const d78Hard = aug.deratePct > 25 || freezeFail;
  let d78Statute: string | null = null;
  if (freezeFail) {
    d78Statute = 'ASHRAE 20-Yr NYC/NJ Extreme Min (-20.8°C) — PG25 Outdoor Freeze Rupture [PHYS]';
    pushStatute(d78Statute);
    hardBreaches.push(thermal.freezeLoop.reason);
  }
  if (aug.deratePct > 25) {
    d78Statute = 'ASHRAE TC 9.9 Thermal Collapse (>25% Aug 96°F GPU Derating) [PHYS]';
    pushStatute(d78Statute);
    hardBreaches.push(`August 96°F thermal collapse (${formatDeratePct(aug.deratePct)} IT derate)`);
  }

  const derateCreditOpexUsdYr =
    aug.deratePct > 0.5 ? (aug.deratePct / 100) * rfp.podItKw * rfp.revenuePerKwMoUsd * 1.5 : 0;
  extraAnnualOpexUsd += derateCreditOpexUsdYr;
  eventExplicitBreachFlags.push(hardBreaches.length > d78BreachStart);

  if (!fastSolverMode) {
    events.push({
      stepIndex: 3,
      timeLabel: 'DAY 78 (AUG)',
      dayOffset: 78,
      title: '96°F HEATWAVE & SUMMER PEAK DEMAND RATCHET',
      status: d78Hard ? 'FAIL' : aug.deratePct > 0.5 || aug.trimChillerKw > 50 ? 'WARN' : 'PASS',
      delayDaysAdded: 0,
      capexDeltaUsd: 0,
      annualOpexDeltaUsd: derateCreditOpexUsdYr,
      throughputDeratePct: aug.deratePct,
      hardFailure: d78Hard,
      violatedStatute: d78Statute,
      summary:
        aug.deratePct > 0.5
          ? `96°F dry-bulb pinch: ${formatDeratePct(aug.deratePct)} GPU derate (${aug.podItActualKw.toFixed(0)}/${rfp.podItKw} kW), ${augPueFormatted} (envelope peak ${peakWallKw.toFixed(0)} kW), steady-state $${effectiveAllInUsdKwh.toFixed(4)}/kWh (stress telemetry $${electrical.stressTariff.allInUsdKwh.toFixed(4)}/kWh).`
          : `${formatDeratePct(0)} thermal derating @ 96°F (${augPueFormatted}, ${aug.totalFacilityKw.toFixed(0)} kW @ 96°F / ${peakWallKw.toFixed(0)} kW envelope peak, fan ${(aug.fanSpeedRatio * 100).toFixed(0)}%); steady-state $${effectiveAllInUsdKwh.toFixed(4)}/kWh (stress telemetry $${electrical.stressTariff.allInUsdKwh.toFixed(4)}/kWh).`,
      proof: aug.proof,
    });
  }

  // =========================================================================
  // EVENT 5 — YEAR 2 // LANDLORD MORTGAGE DEFAULT & RESALE COMPLIANCE AUDIT
  // =========================================================================
  const y2BreachStart = hardBreaches.length;
  let y2Hard = legalShield.hardFailure;
  let y2Capex = 0;
  for (const s of legalShield.violatedStatutes) pushStatute(s);
  for (const b of legalShield.blockers) {
    if (!hardBreaches.includes(b)) hardBreaches.push(b);
  }

  const y2Notes: string[] = [];
  if (stack.powerBilling === 'flat_markup') {
    y2Hard = true;
    y2Notes.push('Illegal electricity resale audit failed — utility termination order.');
  }
  if (!stack.lienWaiverUcc1) {
    if (parcel.jur === 'NJ') {
      y2Hard = true;
      y2Notes.push(
        'NJ Landlord invokes statewide N.J.S.A. § 2A:33-1 commercial distraint (and asserts § 2A:44-166 Loft Lien exposure where Class 4B premises qualify as manufacturing) against GPU racks.',
      );
    } else if (rfp.requiresLienWaiver) {
      y2Hard = true;
      y2Notes.push(`Missing mandatory Landlord Lien Waiver & UCC-1 violates ${rfp.id} collateral covenant.`);
    }
  }
  if (!stack.snda && rfp.requiresSnda) {
    y2Hard = true;
    y2Notes.push(
      parcel.jur === 'NYC'
        ? 'Foreclosing lender extinguishes subordinate occupancy rights via NY RPAPL § 1311 joinder — forced GPU eviction.'
        : 'Foreclosing senior mortgagee extinguishes subordinate occupancy rights under N.J.S.A. 2A:50-1 et seq. — forced GPU eviction.',
    );
  }
  if (!y2Hard && (!stack.snda || !stack.lienWaiverUcc1)) {
    y2Capex = 180000 * boxCount;
    y2Notes.push(
      `Missing optional SNDA/UCC-1: landlord refinancing forces -$${formatIntCommas(y2Capex)} emergency hot-standby migration.`,
    );
  }
  if (y2Notes.length === 0) {
    y2Notes.push(
      `4-Layer Hardware Security Stack (${formatOccupancyContract(stack.occupancy)} + Lien Waiver + UCC-1 + SNDA) & ANSI C12.20 pass-through billing withstand Year-2 host refinancing audit.`,
    );
  }
  const y2Statute: string | null = legalShield.violatedStatutes[0] ?? null;
  extraCapexUsd += y2Capex;
  eventExplicitBreachFlags.push(hardBreaches.length > y2BreachStart);

  if (!fastSolverMode) {
    events.push({
      stepIndex: 4,
      timeLabel: 'YEAR 2',
      dayOffset: 730,
      title: 'LANDLORD MORTGAGE DEFAULT & RESALE AUDIT',
      status: y2Hard ? 'FAIL' : y2Capex > 0 ? 'WARN' : 'PASS',
      delayDaysAdded: 0,
      capexDeltaUsd: y2Capex,
      annualOpexDeltaUsd: 0,
      throughputDeratePct: 0,
      hardFailure: y2Hard,
      violatedStatute: y2Statute,
      summary: y2Notes.join(' | '),
      proof: legalShield.proofs[0] ?? permit.proof,
    });
  }

  // =========================================================================
  // EVENT 6 — YEAR 4 (2030) // NYC LOCAL LAW 97 2030–2034 CAP CLIFF
  // =========================================================================
  const y4BreachStart = hardBreaches.length;
  const y4Hard = ll97.gateStatus === 'FAIL';
  if (y4Hard) {
    pushStatute(ll97.violatedStatute);
    hardBreaches.push(ll97.violatedStatute ?? 'Unshielded LL97 host termination');
  }
  eventExplicitBreachFlags.push(hardBreaches.length > y4BreachStart);
  if (!fastSolverMode) {
    events.push({
      stepIndex: 5,
      timeLabel: 'YEAR 4 (2030)',
      dayOffset: 1460,
      title: 'NYC LOCAL LAW 97 2030–2034 CAP CLIFF',
      status: ll97.gateStatus,
      delayDaysAdded: 0,
      capexDeltaUsd: 0,
      annualOpexDeltaUsd: ll97.effectiveAnnualCost2030Usd,
      throughputDeratePct: 0,
      hardFailure: y4Hard,
      violatedStatute: ll97.violatedStatute,
      summary:
        ll97.statusCode === 'COVERED_ARTICLE_320'
          ? `2024–29: $${formatIntCommas(ll97.effectiveAnnualCost2024Usd)}/yr -> 2030–34: $${formatIntCommas(ll97.effectiveAnnualCost2030Usd)}/yr (${ll97.recBlockedByDecarbPlan ? '2024–29 REC LOCKOUT; 2030–34 REC ELIGIBLE' : formatLl97Strategy(stack.ll97Strategy)}).`
          : `${ll97.statusCode === 'EXEMPT_NJ' ? 'Northern NJ PJM' : 'NYC <=25k GSF Exempt'}: $0/yr LL97 liability across 2024–2034.`,
      proof: ll97.proof,
    });
  }

  if (
    (d14Hard || d38Hard || d52Hard || d78Hard || y2Hard || y4Hard) &&
    hardBreaches.length === 0
  ) {
    hardBreaches.push('Simulation gate hard failure');
  }

  // =========================================================================
  // STRUCTURAL EVENT -> HARD BREACH INVARIANT (zero duplicate breach entries)
  // =========================================================================
  for (let idx = 0; idx < events.length; idx++) {
    const ev = events[idx]!;
    if (ev.hardFailure) {
      if (ev.violatedStatute) pushStatute(ev.violatedStatute);
      if (!eventExplicitBreachFlags[idx]) {
        const tag = `${ev.timeLabel} ${ev.title}: ${ev.summary}`;
        if (!hardBreaches.includes(tag)) {
          hardBreaches.push(tag);
        }
      }
    }
  }

  // =========================================================================
  // RFP HARD SPECIFICATION CHECKS (SLA, LATENCY, POWER CAP, BID WINDOW & LDs)
  // =========================================================================
  if (!electrical.reliability.meetsRequestedSlaSingleSite && !stack.dualIsoFailover) {
    const [slaL, slaR] = formatDisplayComparison(
      electrical.reliability.maxHonestSinglePodSlaPct,
      '<',
      rfp.requiredSlaPct,
      2,
    );
    hardBreaches.push(
      `Single-site radial feeder ceiling (${slaL}%) < ${rfp.id} mandatory ${slaR}% SLA without dual-ISO active-active failover / N+1 generation.`,
    );
  }
  if (rtt.routedL3RttMs > rfp.maxLatencyMs) {
    const [rL, rR] = formatDisplayComparison(rtt.routedL3RttMs, '>', rfp.maxLatencyMs, 2);
    hardBreaches.push(
      `Fiber RTT ${rL} ms L3 exceeds ${rfp.id} ceiling (${rR} ms).`,
    );
  }
  if (effectiveAllInUsdKwh > rfp.maxAllInPowerUsdKwh) {
    const [pL, pR] = formatDisplayComparison(
      effectiveAllInUsdKwh,
      '>',
      rfp.maxAllInPowerUsdKwh,
      4,
    );
    hardBreaches.push(
      `All-in power $${pL}/kWh exceeds ${rfp.id} cap ($${pR}/kWh).`,
    );
  }

  const actualLiveDays = Math.round(cumulativeDays);
  const effectiveBidDays = autoOptimizeBidDays
    ? clamp(actualLiveDays, 30, Math.max(30, rfp.targetLiveDays))
    : stack.bidDays;

  if (effectiveBidDays > rfp.targetLiveDays) {
    hardBreaches.push(
      `Bid ${effectiveBidDays}d exceeds ${rfp.id} maximum guaranteed delivery window (${rfp.targetLiveDays}d).`,
    );
  }

  let seed = 0;
  let seedHex = '';
  if (!fastSolverMode) {
    const canonicalKey = [
      'SIM',
      rfp.id,
      String(rfp.podItKw),
      String(boxCount),
      String(rfp.loadFactor),
      rfp.targetIxpIds.join(','),
      String(rfp.maxLatencyMs),
      String(rfp.maxAllInPowerUsdKwh),
      String(rfp.targetLiveDays),
      String(rfp.ldPerDayUsd),
      String(rfp.revenuePerKwMoUsd),
      String(rfp.requiredSlaPct),
      rfp.requiresZoneX ? '1' : '0',
      rfp.requiresSnda ? '1' : '0',
      rfp.requiresLienWaiver ? '1' : '0',
      rfp.complianceRegimes.join(','),
      parcel.id,
      stack.cooling,
      stack.itClass,
      String(stack.fwsGlycolPct),
      stack.ups,
      String(resolvePerUnitUpsKwh(stack.ups, stack.upsKwh)),
      stack.occupancy,
      stack.tapTopology,
      stack.lienWaiverUcc1 ? '1' : '0',
      stack.snda ? '1' : '0',
      stack.ll97Strategy,
      stack.powerBilling,
      String(effectiveBidDays),
      stack.acousticPkg ? '1' : '0',
      stack.ownerHasDecarbPlan ? '1' : '0',
      stack.hostHasRiderJBIR ? '1' : '0',
      stack.isHighTension ? '1' : '0',
      String(stack.floorLevel ?? 0),
      stack.assumesHost12MoIdr ? '1' : '0',
      stack.dualIsoFailover ? '1' : '0',
      String(resolvedAnnualRentUsd),
      String(resolvedGpuCapexUsd),
    ].join('|');
    const rngInfo = createSeededRng(canonicalKey);
    seed = rngInfo.seed;
    seedHex = rngInfo.seedHex;
  }

  // Measure contractual LDs against min(effectiveBidDays, rfp.targetLiveDays) with 30-day outside cap
  const contractualDeadlineDays = Math.min(effectiveBidDays, rfp.targetLiveDays);
  const slippageDays = Math.max(0, actualLiveDays - contractualDeadlineDays);
  const ldAudit = evaluateLdEnforceability({
    ldPerDayUsd: rfp.ldPerDayUsd,
    monthlyRecurringChargeUsd: rfp.podItKw * rfp.revenuePerKwMoUsd,
    capDays: 30,
    jur: parcel.jur,
  });
  const totalLdUsd = Math.min(slippageDays * rfp.ldPerDayUsd, ldAudit.maxLdCapUsd);
  if (slippageDays > 30) {
    hardBreaches.push(
      `Guaranteed-Date breach: +${slippageDays}d slip beyond ${contractualDeadlineDays}d commitment exceeds 30-day commercial outside termination cap (LDs capped at $${formatIntCommas(ldAudit.maxLdCapUsd)}; daily LD = ${ldAudit.dailyToMrcRatio.toFixed(2)}x daily MRC — subject to fact-specific two-prong proportionality review under ${ldAudit.citation}).`,
    );
  }

  // 5-Year Economics ($/kW-mo over 60 months: 2027–2031 = 3 yrs @ 2024–29 LL97 + 2 yrs @ 2030–34 LL97)
  // infraContributionMarginKwMo represents 5-year pre-GPU net infrastructure contribution (after amortized infra/legal/SUT CapEx & LDs, before GPU hardware amortization).
  const earlyBidDays = clamp(rfp.targetLiveDays - effectiveBidDays, 0, 15);
  const earlyBidBonusKwMo =
    slippageDays === 0 && effectiveBidDays <= rfp.targetLiveDays ? earlyBidDays * 0.6 : 0;
  const powerCostKwMo = electrical.tariff.monthlyCostUsd / rfp.podItKw;
  const hostRentKwMo = resolvedAnnualRentUsd / (12 * rfp.podItKw);
  const avgLl97AnnualUsd =
    (3 * ll97.effectiveAnnualCost2024Usd + 2 * ll97.effectiveAnnualCost2030Usd) / 5;
  const ll97KwMo = avgLl97AnnualUsd / (12 * rfp.podItKw);
  const otherOpexKwMo = extraAnnualOpexUsd / (12 * rfp.podItKw);
  const amortizedCapexKwMo = extraCapexUsd / (60 * rfp.podItKw);
  const ldKwMo = totalLdUsd / (60 * rfp.podItKw);

  const infraContributionMarginKwMo =
    rfp.revenuePerKwMoUsd +
    earlyBidBonusKwMo -
    powerCostKwMo -
    hostRentKwMo -
    ll97KwMo -
    otherOpexKwMo -
    amortizedCapexKwMo -
    ldKwMo;

  const gpuAmortizationKwMo = resolvedGpuCapexUsd / (60 * rfp.podItKw);
  const netMargin5YrKwMo = infraContributionMarginKwMo - gpuAmortizationKwMo;

  const stackForMc =
    effectiveBidDays === stack.bidDays ? stack : { ...stack, bidDays: effectiveBidDays };

  const mcInput: Parameters<typeof runMonteCarloSchedule>[0] = {
    parcel,
    stack: stackForMc,
    podWallKw: peakWallKw,
    hostServiceKva: electrical.estimatedServiceKva,
    loadStudyDaysAdded: effectiveLoadStudyDays,
    permit,
    thermal,
    legalShield,
    requiresZoneX: rfp.requiresZoneX,
    targetLiveDays: rfp.targetLiveDays,
  };

  const shouldRunMc = withMonteCarlo && !(autoOptimizeBidDays && hardBreaches.length > 0);
  const monteCarlo = shouldRunMc ? runMonteCarloSchedule(mcInput) : null;

  const p90Approx = monteCarlo?.p90Days ?? actualLiveDays * 1.12;
  const breachProbAtBid = monteCarlo?.breachProbAtBid ?? (slippageDays > 0 ? 0.8 : 0.15);
  const spareHeadroomRatio = electrical.headroom.maxLegalPodKw / Math.max(1, peakWallKw);

  const utilityScore = computeCompositeUtility({
    netMargin5YrKwMo,
    slippageDays,
    breachProbAtBid,
    spareHeadroomRatio,
  });

  return {
    seed,
    seedHex,
    effectiveBidDays,
    events,
    hardBreaches,
    violatedStatutes,
    actualLiveDays,
    slippageDays,
    totalLdUsd,
    allInPowerUsdKwh: effectiveAllInUsdKwh,
    ll97Annual2024Usd: ll97.effectiveAnnualCost2024Usd,
    ll97Annual2030Usd: ll97.effectiveAnnualCost2030Usd,
    capexSalesTaxUsd: capexTax.taxUsd,
    crtAnnualUsd: crt.annualCrtUsd,
    fiberFloorRttMs: rtt.floorRttMs,
    routedL3RttMs: rtt.routedL3RttMs,
    peakDeratePct: aug.deratePct,
    infraContributionMarginKwMo,
    gpuAmortizationKwMo,
    netMargin5YrKwMo,
    spareHeadroomRatio,
    utilityScore,
    p90Approx,
    mcInput,
    monteCarlo,
  };
}

/**
 * Pure synchronous deterministic simulation entrypoint for Mode 2 ("02 GUARANTEE THE DATE").
 */
export function runSimulation(
  rfp: RfpSpec,
  parcel: ParcelRecord,
  stack: PodStackConfig,
  allParcels: readonly ParcelRecord[],
  precomputedOptimal?: ParetoCandidate | null,
): SimResult {
  const t0 = performance.now();
  const core = evaluateSingleSimulationCore(rfp, parcel, stack, true);
  const hasHardBreach =
    core.hardBreaches.length > 0 || core.events.some((e) => e.hardFailure);

  let optimalCandidate =
    precomputedOptimal !== undefined
      ? precomputedOptimal
      : solveParetoOptimal(rfp, allParcels);

  if (
    optimalCandidate === null &&
    stack.dualIsoFailover === true &&
    (precomputedOptimal === undefined || allParcels.length > 0)
  ) {
    optimalCandidate = solveParetoOptimal(
      rfp,
      allParcels.length > 0 ? allParcels : [parcel],
      { allowDualIsoFailover: true },
    );
  }
  if (optimalCandidate === null && !hasHardBreach && precomputedOptimal === undefined) {
    optimalCandidate = {
      parcelId: parcel.id,
      jur: parcel.jur,
      submarket: parcel.submarket,
      addr: parcel.addr,
      lat: parcel.lat,
      lon: parcel.lon,
      stack,
      utilityScore: core.utilityScore,
      netMargin5YrKwMo: core.netMargin5YrKwMo,
      allInPowerUsdKwh: core.allInPowerUsdKwh,
      actualLiveDays: core.actualLiveDays,
      p90Days: core.monteCarlo!.p90Days,
      fiberRttMs: core.routedL3RttMs,
      ll97AnnualUsd: core.ll97Annual2024Usd,
      capexSalesTaxUsd: core.capexSalesTaxUsd,
    };
  }

  const noFeasibleOptimum = optimalCandidate === null;

  let paretoEfficiencyPct: number | null;
  if (!optimalCandidate) {
    paretoEfficiencyPct = null;
  } else {
    const optUtil = Math.max(
      1e-6,
      Math.max(optimalCandidate.utilityScore, hasHardBreach ? 0 : core.utilityScore),
    );
    const rawPct = clamp((core.utilityScore / optUtil) * 100, 0, 100);
    paretoEfficiencyPct = hasHardBreach ? Math.min(45, rawPct) : rawPct;
  }

  let grade: SimGrade;
  let gradeLabel: string;
  if (hasHardBreach) {
    grade = 'F';
    gradeLabel = 'CONTRACT / STATUTORY BREACH';
  } else if (noFeasibleOptimum) {
    const feasibleEcon =
      core.infraContributionMarginKwMo > 0 &&
      core.netMargin5YrKwMo >= 0 &&
      core.slippageDays === 0;
    grade = feasibleEcon ? 'A' : 'C';
    gradeLabel = feasibleEcon ? 'FEASIBLE (NO BENCHMARK)' : 'MARGIN ERODED / LOW YIELD';
  } else if (
    core.infraContributionMarginKwMo <= 0 ||
    core.netMargin5YrKwMo < 0 ||
    (paretoEfficiencyPct ?? 0) < 55
  ) {
    grade = 'C';
    gradeLabel = 'MARGIN ERODED / LOW YIELD';
  } else if (
    (paretoEfficiencyPct ?? 0) >= 95 &&
    core.slippageDays === 0 &&
    core.monteCarlo!.breachProbAtBid <= 0.5
  ) {
    grade = 'A+';
    gradeLabel = 'PARETO FRONTIER';
  } else if ((paretoEfficiencyPct ?? 0) >= 85 && core.slippageDays <= 3) {
    grade = 'A';
    gradeLabel = 'INVESTMENT GRADE';
  } else if ((paretoEfficiencyPct ?? 0) >= 70) {
    grade = 'B';
    gradeLabel = 'SUB-OPTIMAL ARBITRAGE';
  } else {
    grade = 'C';
    gradeLabel = 'MARGIN ERODED / LOW YIELD';
  }

  const optimalDiff = optimalCandidate
    ? {
        marginGainKwMo: optimalCandidate.netMargin5YrKwMo - core.netMargin5YrKwMo,
        daySavings: core.actualLiveDays - optimalCandidate.actualLiveDays,
        ll97SavingsYr: core.ll97Annual2024Usd - optimalCandidate.ll97AnnualUsd,
        powerDeltaUsdKwh: optimalCandidate.allInPowerUsdKwh - core.allInPowerUsdKwh,
      }
    : null;

  const solveTimeMs = performance.now() - t0;

  return {
    seed: core.seed,
    seedHex: core.seedHex,
    rfp,
    parcel,
    stack,
    events: core.events,
    hardBreaches: core.hardBreaches,
    violatedStatutes: core.violatedStatutes,
    actualLiveDays: core.actualLiveDays,
    slippageDays: core.slippageDays,
    totalLdUsd: core.totalLdUsd,
    allInPowerUsdKwh: core.allInPowerUsdKwh,
    ll97Annual2024Usd: core.ll97Annual2024Usd,
    ll97Annual2030Usd: core.ll97Annual2030Usd,
    capexSalesTaxUsd: core.capexSalesTaxUsd,
    crtAnnualUsd: core.crtAnnualUsd,
    fiberFloorRttMs: core.fiberFloorRttMs,
    routedL3RttMs: core.routedL3RttMs,
    peakDeratePct: core.peakDeratePct,
    infraContributionMarginKwMo: core.infraContributionMarginKwMo,
    gpuAmortizationKwMo: core.gpuAmortizationKwMo,
    netMargin5YrKwMo: core.netMargin5YrKwMo,
    utilityScore: core.utilityScore,
    paretoEfficiencyPct,
    noFeasibleOptimum,
    grade,
    gradeLabel,
    monteCarlo: core.monteCarlo!,
    optimalCandidate,
    optimalDiff,
    solveTimeMs,
  };
}

registerDatasetWarmupHook((parcels) => {
  const mixedWarmup: ParcelRecord[] = [];
  for (let i = 0; i < parcels.length; i += 3) {
    mixedWarmup.push(parcels[i]!);
  }
  for (let rIdx = 0; rIdx < RFP_LIST.length; rIdx++) {
    solveParetoOptimal(RFP_LIST[rIdx]!, mixedWarmup);
  }
});
