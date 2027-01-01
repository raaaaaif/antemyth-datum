/**
 * Deterministic Electrical, Service Headroom & 2026–2027 Tariff Engine.
 * Models NEC 220.87 / 120.87 continuous feeder headroom, ConEd P.S.C. No. 10 SC-9 / Rider G,
 * PSE&G LPL-S / LPL-P (Sheet 147), and Northern NJ commercial tariff schedules.
 * Zero non-deterministic RNG; zero placeholder approximations.
 */

import { computeRoutedL3RttMs, computeSmf28FloorRttMs } from './fiber';
import { formatDisplayComparison, formatTariffSchedule } from './formatters';
import { formatIntCommas } from './prng';
import type {
  GateStatus,
  ParcelRecord,
  PodStackConfig,
  ProofTier,
  SourceProof,
  UtilityCode,
} from './types';

export const SQRT_3 = Math.sqrt(3);
export const HOURS_PER_YEAR = 8760;
export const HOURS_PER_MONTH = HOURS_PER_YEAR / 12; // 730
export const POD_POWER_FACTOR = 0.98;
export const HOST_DEFAULT_POWER_FACTOR = 0.9;

export type NominalVoltage = 208 | 460 | 480;

/**
 * Canonical predicate determining whether 12-month 15-min utility demand records exist
 * (either verified metered LL84 kWh + peak records, or explicit diligence assumption in PodStackConfig).
 * Shared identically across Mode 1 Underwriter, Atlas Batch, and Mode 2 Simulator.
 */
export function hasVerifiedDemandRecords(
  parcel: Pick<ParcelRecord, 'kwhProv' | 'peakProv'>,
  stack?: Pick<PodStackConfig, 'assumesHost12MoIdr'>,
): boolean {
  return (
    (parcel.kwhProv === 'MET' && parcel.peakProv === 'MET') ||
    stack?.assumesHost12MoIdr === true
  );
}

export interface ServiceRatingResult {
  readonly voltageV: NominalVoltage;
  readonly mainAmps: number;
  readonly nameplateKva: number;
  readonly continuousMaxKw: number;
  readonly kvaDeltaVs480Pct: number;
}

export interface NecHeadroomInput {
  readonly serviceKva: number;
  readonly hostPeakKw?: number;
  readonly hostAvgKw?: number;
  readonly hostLoadFactor?: number;
  readonly hostPowerFactor?: number;
  readonly podPowerFactor?: number;
  readonly ocpdRatedPct?: 0.8 | 1.0;
  readonly has12MoAmiData?: boolean;
  readonly skipProof?: boolean;
}

export interface NecHeadroomResult {
  readonly serviceNameplateKva: number;
  readonly hostPeakKw: number;
  readonly hostPeakKva: number;
  readonly necCommittedKva: number;
  readonly signedRemainingBusKva: number;
  readonly signedLegalSpareKw: number;
  readonly remainingBusKva: number;
  readonly fCont: number;
  readonly maxLegalPodKw: number;
  readonly loadStudyDaysAdded: number;
  readonly proof: SourceProof;
}

export interface VoltageCompatibilityResult {
  readonly compatible: boolean;
  readonly voltageV: NominalVoltage;
  readonly mainAmps: number;
  readonly serviceNameplateKva: number;
  readonly maxContinuousZeroHostKw: number;
  readonly requiredPodAmpsContinuous: number;
  readonly triggersNec24087ArcEnergy: boolean;
  readonly needsStepUpTransformer: boolean;
  readonly reasons: readonly string[];
}

export type ConEdSchedule =
  | 'SC9_R1_LT_2027'
  | 'SC9_R1_HT_2027'
  | 'SC9_R1_LT_2026'
  | 'SC9_R1_LT_JUN26_SPIKE'
  | 'SC9_R3_LT_2027'
  | 'SC9_R2_LT_2027'
  | 'SC9_R2_HT_2027'
  | 'SC9_R1_WESTCHESTER_2027';

export type PsegSchedule = 'LPL_S_RSCP' | 'LPL_S_CIEP' | 'LPL_P_CIEP';

export interface TariffComputation {
  readonly utility: UtilityCode;
  readonly scheduleCode: string;
  readonly provenanceTier: ProofTier;
  readonly wallKw: number;
  readonly billingDemandKw: number;
  readonly loadFactor: number;
  readonly monthlyKwh: number;
  readonly annualKwh: number;
  readonly deliveryUsdKwh: number;
  readonly supplyUsdKwh: number;
  readonly salesTaxRate: number;
  readonly allInUsdKwh: number;
  readonly monthlyCostUsd: number;
  readonly annualCostUsd: number;
  readonly cipUsdKwMo: number;
  readonly proof: SourceProof;
}

export interface TariffCliffAudit {
  readonly totalSitePeakKw: number;
  readonly triggers500KwHourlyCliff: boolean;
  readonly triggersRate2TodCliff: boolean;
  readonly rate2ThresholdKw: number;
  readonly riderJBirConflict: boolean;
  readonly triggersReactivePowerRule: boolean;
  readonly reactivePowerPenaltyUsdMo: number;
  readonly rule92LoadLetterRequired: boolean;
  readonly lossOfDiversityWarning: boolean;
  readonly warnings: readonly string[];
  readonly blockers: readonly string[];
}

export type FeederTopology =
  | 'CONED_UNDERGROUND_NETWORK'
  | 'CONED_RADIAL'
  | 'PSEG_SUBURBAN_OVERHEAD'
  | 'NJ_OTHER_UTILITY';

export interface ReliabilityAssessment {
  readonly topology: FeederTopology;
  readonly saifiRange: readonly [number, number];
  readonly caidiHoursRange: readonly [number, number];
  readonly annualSaidiMinRange: readonly [number, number];
  readonly rawAvailabilityPct: number;
  readonly maxHonestSinglePodSlaPct: number;
  readonly meetsRequestedSlaSingleSite: boolean;
  readonly requiresDualIsoFailover: boolean;
  readonly summary: string;
}

export interface ParcelElectricalModel {
  readonly estimatedServiceAmps: number;
  readonly nominalVoltageV: NominalVoltage;
  readonly estimatedServiceKva: number;
  readonly dobFilingKvaDiscrepancyNote: string | null;
  readonly hostAvgKw: number;
  readonly hostPeakKw: number;
  readonly hostLoadFactor: number;
  readonly headroom: NecHeadroomResult;
  readonly voltageCheck: VoltageCompatibilityResult;
  readonly tariff: TariffComputation;
  readonly stressTariff: TariffComputation;
  readonly cliffs: TariffCliffAudit;
  readonly reliability: ReliabilityAssessment;
  readonly status: GateStatus;
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
}

export const NAIVE_BENCHMARK_WATTS_PER_SF = 4.0;

/**
 * 3-phase nameplate kVA and 80%-rated continuous kW capacity.
 * ConEd nominal high secondary = 265/460V (-4.17% kVA/A vs PSE&G 480Y/277V).
 */
export function computeServiceRating(
  voltageV: NominalVoltage,
  mainAmps: number,
  ocpdRatedPct: 0.8 | 1.0 = 0.8,
  podPowerFactor = POD_POWER_FACTOR,
): ServiceRatingResult {
  const nameplateKva = (SQRT_3 * voltageV * mainAmps) / 1000;
  const fCont = ocpdRatedPct === 1.0 ? 1.0 : 1.25;
  const continuousMaxKw = (nameplateKva / fCont) * podPowerFactor;
  const kvaAt480 = (SQRT_3 * 480 * mainAmps) / 1000;
  const kvaDeltaVs480Pct = ((nameplateKva - kvaAt480) / kvaAt480) * 100;
  return {
    voltageV,
    mainAmps,
    nameplateKva,
    continuousMaxKw,
    kvaDeltaVs480Pct,
  };
}

const BATCH_OMITTED_NEC_PROOF: SourceProof = {
  id: 'elec-nec-22087',
  metric: 'NEC 220.87 Legal Spare Capacity',
  formula: 'P_pod,max = max(0, (S_service - 1.25 * (P_host,peak / PF_host)) / f_cont) * PF_pod',
  substitutedInputs: '',
  resultFormatted: '',
  provenanceTier: 'PHYS',
  citation: 'NEC 220.87 (2023) / NEC 120.87 (2026); NEC 215.2 & 230.42 (125% continuous)',
  statutoryBasis: 'NEC 220.87 continuous feeder spare calculation.',
};

/**
 * NEC 220.87 (2023) / NEC 120.87 (2026) + NEC 215.2 / 230.42 125% continuous OCPD solver.
 * Worked benchmark: 500 kVA, 100 kW avg (1 W/sf on 100k sf), LF=0.40, PF=0.90 -> 119.8 kW.
 */
export function computeNec22087Headroom(
  input: NecHeadroomInput,
): NecHeadroomResult {
  const hostLf = Math.min(1.0, Math.max(0.15, input.hostLoadFactor ?? 0.4));
  const hostPf = Math.min(1.0, Math.max(0.7, input.hostPowerFactor ?? HOST_DEFAULT_POWER_FACTOR));
  const podPf = Math.min(1.0, Math.max(0.85, input.podPowerFactor ?? POD_POWER_FACTOR));
  const fCont = input.ocpdRatedPct === 1.0 ? 1.0 : 1.25;

  const hostPeakKw =
    input.hostPeakKw !== undefined
      ? Math.max(0, input.hostPeakKw)
      : Math.max(0, (input.hostAvgKw ?? 0) / hostLf);

  const hostPeakKva = hostPeakKw / hostPf;
  const necCommittedKva = 1.25 * hostPeakKva;
  const signedRemainingBusKva = input.serviceKva - necCommittedKva;
  const signedLegalSpareKw = (signedRemainingBusKva / fCont) * podPf;
  const remainingBusKva = Math.max(0, signedRemainingBusKva);
  const maxLegalPodKw = Math.max(0, signedLegalSpareKw);
  const loadStudyDaysAdded = input.has12MoAmiData ? 0 : 35;

  let proof: SourceProof;
  if (input.skipProof) {
    proof = BATCH_OMITTED_NEC_PROOF;
  } else {
    const resultFormatted =
      signedLegalSpareKw < -0.05
        ? `0.0 kW legal spare (existing NEC deficit ${signedLegalSpareKw.toFixed(1)} kW / ${signedRemainingBusKva.toFixed(1)} kVA)`
        : `${maxLegalPodKw.toFixed(1)} kW legal spare (${remainingBusKva.toFixed(1)} kVA bus left)`;

    proof = {
      id: 'elec-nec-22087',
      metric: 'NEC 220.87 Legal Spare Capacity',
      formula:
        'P_pod,max = max(0, (S_service - 1.25 * (P_host,peak / PF_host)) / f_cont) * PF_pod',
      substitutedInputs: `S_service=${input.serviceKva.toFixed(1)} kVA, P_host,peak=${hostPeakKw.toFixed(1)} kW, PF_host=${hostPf.toFixed(2)}, f_cont=${fCont.toFixed(2)}, PF_pod=${podPf.toFixed(2)}`,
      resultFormatted,
      provenanceTier: 'PHYS',
      citation: 'NEC 220.87 (2023) / NEC 120.87 (2026); NEC 215.2 & 230.42 (125% continuous)',
      statutoryBasis:
        'NEC 220.87 requires adding 125% of existing maximum 15-minute demand kVA to 125% of new continuous feeder load kVA (on standard 80%-rated OCPD) within main service nameplate kVA; when 12-month utility demand records are unavailable, NEC 220.87(2) mandates a 30-day continuous load recording (plus +5d [MOD] PE load-letter synthesis = +35d).',
    };
  }

  return {
    serviceNameplateKva: input.serviceKva,
    hostPeakKw,
    hostPeakKva,
    necCommittedKva,
    signedRemainingBusKva,
    signedLegalSpareKw,
    remainingBusKva,
    fCont,
    maxLegalPodKw,
    loadStudyDaysAdded,
    proof,
  };
}

/**
 * Formats (lhs < rhs) kW comparisons so decimal rounding never collapses a strict inequality
 * into a false tie or inversion (expanding up to 12 decimals + directional fallback).
 */
export function formatStrictLessKw(lhs: number, rhs: number, minDecimals = 1): readonly [string, string] {
  return formatDisplayComparison(lhs, '<', rhs, minDecimals, 12);
}

/**
 * Evaluates 208Y/120V vs ConEd 265/460V vs PSE&G 480Y/277V physical compatibility.
 * Rejects 500 kW pod on 1,500A 208Y/120V service (540.4 kVA / 423.7 kW cont max) even at 0 host load.
 */
export function evaluateVoltageCompatibility(
  voltageV: NominalVoltage,
  mainAmps: number,
  podWallKw: number,
  hostPeakKw = 0,
  ocpdRatedPct: 0.8 | 1.0 = 0.8,
  podPowerFactor = POD_POWER_FACTOR,
): VoltageCompatibilityResult {
  const rating = computeServiceRating(
    voltageV,
    mainAmps,
    ocpdRatedPct,
    podPowerFactor,
  );
  const fCont = ocpdRatedPct === 1.0 ? 1.0 : 1.25;
  const requiredPodAmpsContinuous =
    (fCont * podWallKw * 1000) / (SQRT_3 * voltageV * podPowerFactor);
  const triggersNec24087ArcEnergy = requiredPodAmpsContinuous >= 1200;
  const needsStepUpTransformer = voltageV === 208 && podWallKw > 150;

  const headroom = computeNec22087Headroom({
    serviceKva: rating.nameplateKva,
    hostPeakKw,
    podPowerFactor,
    ocpdRatedPct,
  });

  const reasons: string[] = [];
  let compatible = true;

  if (podWallKw > rating.continuousMaxKw) {
    compatible = false;
    const [maxContStr, reqKwStr] = formatStrictLessKw(rating.continuousMaxKw, podWallKw, 1);
    reasons.push(
      `IMPOSSIBLE even at 0 host load: ${mainAmps}A @ ${voltageV}V yields ${rating.nameplateKva.toFixed(1)} kVA (${maxContStr} kW max continuous @ ${ocpdRatedPct * 100}% OCPD) < ${reqKwStr} kW pod.`,
    );
  } else if (podWallKw > headroom.maxLegalPodKw) {
    compatible = false;
    const [spareKwStr, reqKwStr] = formatStrictLessKw(headroom.maxLegalPodKw, podWallKw, 1);
    reasons.push(
      `NEC 220.87 headroom fail: ${spareKwStr} kW legal spare < ${reqKwStr} kW required with ${hostPeakKw.toFixed(0)} kW host peak.`,
    );
  }

  if (voltageV === 208 && podWallKw > 300) {
    compatible = false;
    reasons.push(
      `208Y/120V hard penalty: ${podWallKw.toFixed(0)} kW requires ${requiredPodAmpsContinuous.toFixed(0)} A continuous (parallel 500 kcmil Cu + 800–1,000 kVA 208→480V step-up transformer, 12–26 wk lead time).`,
    );
  }

  if (triggersNec24087ArcEnergy) {
    reasons.push(
      `NEC 240.87 Arc Energy Reduction triggered: pod OCPD ${requiredPodAmpsContinuous.toFixed(0)} A >= 1,200 A (requires maintenance switch/ZSI + IEEE 1584 arc-flash study).`,
    );
  }

  return {
    compatible,
    voltageV,
    mainAmps,
    serviceNameplateKva: rating.nameplateKva,
    maxContinuousZeroHostKw: rating.continuousMaxKw,
    requiredPodAmpsContinuous,
    triggersNec24087ArcEnergy,
    needsStepUpTransformer,
    reasons,
  };
}

/**
 * ConEd P.S.C. No. 10 SC-9 exact componentized tariff engine (Case 25-E-0072 RY1/RY2).
 * Demand charges ($/kW-mo) bill on billingDemandKw (defaults to wallKw);
 * volumetric energy (kWh) bills on wallKw * 8760 * loadFactor.
 */
export function computeConEdSc9Tariff(params: {
  readonly schedule: ConEdSchedule;
  readonly wallKw: number;
  readonly billingDemandKw?: number;
  readonly loadFactor: number;
  readonly birDiscountPct?: 0 | 0.34 | 0.39;
  readonly icapUsdKwMo?: number;
  readonly supplyEnergyUsdKwh?: number;
  readonly skipProof?: boolean;
}): TariffComputation {
  const { schedule, wallKw, loadFactor } = params;
  const demandKw = params.billingDemandKw ?? wallKw;
  const bir = params.birDiscountPct ?? 0;
  const monthlyKwh = wallKw * HOURS_PER_MONTH * loadFactor;
  const annualKwh = monthlyKwh * 12;

  let cCust = 75.0;
  let dSum = 46.31;
  let dWin = 36.26;
  let eDeliv = 0.0154;
  let sSbcKw = 1.45;
  let sSbcKwh = 0.0033;
  const sDlm = 0.6;
  let sMac = 0.005;
  let sRdm = 0.0;
  let grtD = 0.023784;
  let grtS = 0.024066;
  let salesTax = 0.08875;
  let icap = params.icapUsdKwMo ?? 10.0;
  let supplyEnergy = params.supplyEnergyUsdKwh ?? 0.072;
  let citation = 'ConEd P.S.C. No. 10 SC-9 Rate I (Leaf 445, RY2 eff. 01/01/2027); Case 25-E-0072';

  switch (schedule) {
    case 'SC9_R1_LT_2027':
      break;
    case 'SC9_R1_HT_2027':
      cCust = 75.0;
      dSum = 31.96;
      dWin = 22.24;
      eDeliv = 0.0143;
      supplyEnergy = params.supplyEnergyUsdKwh ?? 0.06955; // HT lower line-loss factor
      citation =
        'ConEd P.S.C. No. 10 SC-9 Rate I High Tension (Leaf 445, RY2 eff. 01/01/2027); Case 25-E-0072';
      break;
    case 'SC9_R1_LT_2026':
      cCust = 72.0;
      dSum = 44.05;
      dWin = 34.5;
      sSbcKw = 1.61;
      sSbcKwh = 0.0039;
      sMac = 0.00882;
      sRdm = -0.00576;
      citation = 'ConEd P.S.C. No. 10 SC-9 Rate I (Leaf 445, RY1 eff. 02/01/2026); MAC Stmt 179 + RDM Aug 2026';
      break;
    case 'SC9_R1_LT_JUN26_SPIKE':
      cCust = 72.0;
      dSum = 44.05;
      dWin = 34.5;
      sSbcKw = 1.61;
      sSbcKwh = 0.0039;
      sMac = 0.00882;
      sRdm = -0.00576;
      icap = params.icapUsdKwMo ?? 27.58;
      supplyEnergy = params.supplyEnergyUsdKwh ?? 0.08205;
      citation = 'ConEd SC-9 Rate I RY1 + Rider M MSC-Cap Stmt 134 (Jun 2026 pre-CHPE ICAP $27.58/kW-mo)';
      break;
    case 'SC9_R3_LT_2027':
      cCust = 75.0;
      dSum = 13.38 + 29.98 + 28.62; // $71.98/kW
      dWin = 19.02 + 7.41; // $26.43/kW
      eDeliv = 0.0079;
      citation = 'ConEd P.S.C. No. 10 SC-9 Rate III Voluntary TOD (Leaves 450–451, RY2 eff. 01/01/2027)';
      break;
    case 'SC9_R2_LT_2027':
      cCust = 540.0;
      dSum = 11.69 + 23.54 + 21.26; // $56.49/kW
      dWin = 21.02 + 6.33; // $27.35/kW
      eDeliv = 0.0079;
      citation = 'ConEd P.S.C. No. 10 SC-9 Rate II Mandatory TOD LT (Leaves 447–449, RY2 eff. 01/01/2027)';
      break;
    case 'SC9_R2_HT_2027':
      cCust = 540.0;
      dSum = 11.69 + 23.54; // $35.23/kW
      dWin = 21.02;
      eDeliv = 0.0079;
      supplyEnergy = params.supplyEnergyUsdKwh ?? 0.06955; // HT lower line-loss factor
      citation = 'ConEd P.S.C. No. 10 SC-9 Rate II Mandatory TOD HT (Leaf 449, RY2 eff. 01/01/2027)';
      break;
    case 'SC9_R1_WESTCHESTER_2027':
      grtD = 0.009826;
      grtS = 0.010101;
      salesTax = 0.08375;
      icap = params.icapUsdKwMo ?? 5.59;
      supplyEnergy = params.supplyEnergyUsdKwh ?? 0.0682;
      citation = 'ConEd P.S.C. No. 10 SC-9 Rate I Westchester (Zones H–I, GRT Stmt 33)';
      break;
  }

  const dAvg = (4 * dSum + 8 * dWin) / 12;
  const rdmApplied = bir > 0 ? 0 : sRdm;
  const delivRaw =
    cCust +
    (1 - bir) * (demandKw * dAvg + monthlyKwh * eDeliv) +
    demandKw * (sSbcKw + sDlm) +
    monthlyKwh * (sSbcKwh + sMac + rdmApplied);
  const delivPreTax = delivRaw * (1 + grtD);

  const supplyRaw = demandKw * icap + monthlyKwh * supplyEnergy;
  const supplyPreTax = supplyRaw * (1 + grtS);

  const monthlyCostUsd = (delivPreTax + supplyPreTax) * (1 + salesTax);
  const annualCostUsd = monthlyCostUsd * 12;
  const deliveryUsdKwh = delivPreTax / monthlyKwh;
  const supplyUsdKwh = supplyPreTax / monthlyKwh;
  const allInUsdKwh = annualCostUsd / annualKwh;

  let proof: SourceProof;
  if (params.skipProof) {
    proof = BATCH_OMITTED_NEC_PROOF;
  } else {
    const is2026 = schedule === 'SC9_R1_LT_2026' || schedule === 'SC9_R1_LT_JUN26_SPIKE';
    const isWestchester = schedule === 'SC9_R1_WESTCHESTER_2027';
    const macTag =
      sMac === 0.005
        ? `, MAC=$${sMac.toFixed(4)}/kWh [MOD 12-mo blend; Jan 2027 Stmt 180 = $0.00186]`
        : `, MAC=$${sMac.toFixed(5)}/kWh [Stmt 179; RDM=${rdmApplied.toFixed(5)}/kWh]`;
    const statutoryBasis = is2026
      ? 'Componentized from ConEd P.S.C. No. 10 Case 25-E-0072 Order (01/22/2026) RY1 (eff. 02/01/2026) base demand/energy delivery + SBC Stmt 18 + DLM + 2026 MAC/RDM statements (Stmt 179 $0.00882/kWh & Aug 2026 RDM -$0.00576/kWh) + NYC GRT Stmt 33 + NYISO Zone J ICAP & LBMP + 8.875% NYC SUT.'
      : isWestchester
        ? 'Componentized from ConEd P.S.C. No. 10 Case 25-E-0072 Order (01/22/2026) RY2 (eff. 01/01/2027) base demand/energy delivery + SBC Stmt 19 + DLM + MAC [MOD 12-mo blend vs Stmt 180 $0.00186/kWh] + Westchester GRT Stmt 33 + NYISO Zones H–I ICAP & LBMP + 8.375% Westchester SUT.'
        : 'Componentized from ConEd P.S.C. No. 10 Case 25-E-0072 Order (01/22/2026) RY2 (eff. 01/01/2027) base demand/energy delivery + SBC Stmt 19 + DLM + MAC [MOD 12-mo blend vs Stmt 180 $0.00186/kWh] + NYC GRT Stmt 33 + NYISO Zone J ICAP & LBMP + 8.875% NYC SUT.';

    proof = {
      id: `tariff-${schedule.toLowerCase()}`,
      metric: `${formatTariffSchedule(schedule, 'CONED')} All-In Power`,
      formula: 'AllIn = ((Deliv_preTax(P_dem, E_mo) + Supply_preTax(P_dem, E_mo)) * (1 + SalesTax)) / E_mo',
      substitutedInputs: `P_energy=${wallKw.toFixed(1)} kW, P_demand=${demandKw.toFixed(1)} kW, LF=${(loadFactor * 100).toFixed(0)}%, D_avg=$${dAvg.toFixed(2)}/kW, ICAP=$${icap.toFixed(2)}/kW${macTag}, Deliv=$${deliveryUsdKwh.toFixed(4)}/kWh, Supply=$${supplyUsdKwh.toFixed(4)}/kWh, SUT=${(salesTax * 100).toFixed(3)}%`,
      resultFormatted: `$${allInUsdKwh.toFixed(4)}/kWh ($${formatIntCommas(annualCostUsd)}/yr)`,
      provenanceTier: 'TAR',
      citation,
      statutoryBasis,
    };
  }

  return {
    utility: 'CONED',
    scheduleCode: schedule,
    provenanceTier: 'TAR',
    wallKw,
    billingDemandKw: demandKw,
    loadFactor,
    monthlyKwh,
    annualKwh,
    deliveryUsdKwh,
    supplyUsdKwh,
    salesTaxRate: salesTax,
    allInUsdKwh,
    monthlyCostUsd,
    annualCostUsd,
    cipUsdKwMo: 0,
    proof,
  };
}

/**
 * PSE&G B.P.U.N.J. No. 17 LPL-S (BGS-RSCP <500 kW / BGS-CIEP >=500 kW) & LPL-P BGS-CIEP
 * exact componentized tariff (eff. Oct 1, 2026, incl. 6.625% NJ SUT).
 */
export function computePsegLplTariff(params: {
  readonly schedule: PsegSchedule;
  readonly wallKw: number;
  readonly billingDemandKw?: number;
  readonly loadFactor: number;
  readonly lmpUsdMwh?: number;
  readonly zecRefundEnded?: boolean;
  readonly skipProof?: boolean;
}): TariffComputation {
  const { schedule, wallKw, loadFactor } = params;
  const demandKw = params.billingDemandKw ?? wallKw;
  const isPrimary = schedule === 'LPL_P_CIEP';
  const isRscp = schedule === 'LPL_S_RSCP';
  const lmpUsdKwh = (params.lmpUsdMwh ?? 52.0) / 1000;
  const monthlyKwh = wallKw * HOURS_PER_MONTH * loadFactor;
  const annualKwh = monthlyKwh * 12;

  const serviceCharge = 370.81;
  const dAnn = isPrimary ? 2.6424 : 4.0472;
  const dSum = isPrimary ? 12.7773 : 14.1702;
  const cip = isPrimary ? 0.0 : 1.9133; // LPL-P is statutorily exempt from CIP (Sheet 144)!

  const sSbc = isPrimary ? 0.010265 : 0.010443;
  const sNgc = isPrimary ? -0.000063 : -0.000065;
  const sZec = params.zecRefundEnded ? 0.004265 : -0.004265;
  const sGprc = 0.008049;
  const sTac = isPrimary ? -0.000836 : -0.001458;
  const sCiepStandby = isRscp ? 0.0 : 0.00016;

  const deliveryMo =
    serviceCharge +
    demandKw * (dAnn + (4 / 12) * dSum + cip) +
    monthlyKwh * (sSbc + sNgc + sZec + sGprc + sTac + sCiepStandby);

  const bgsCap = 21.995; // Sheet 82: $677.73/MW-day * 30.4375 / 1000 * 1.06625
  const nitsTrans = 15.0881; // Sheet 83: eff. 10/01/2026
  const lossTariff = isPrimary ? 0.033153 : 0.058327;
  const lambdaNet = 1 + (lossTariff - 0.0092504);
  const njSut = 0.06625;
  const bgsRscpRatePreTax = 0.10938; // NJBPU Docket ER25040190 certified 2026 BGS-RSCP 3-yr auction closing (10.938¢/kWh)

  const supplyMo = isRscp
    ? monthlyKwh * bgsRscpRatePreTax * (1 + njSut)
    : demandKw * (bgsCap + nitsTrans) +
      monthlyKwh * (lmpUsdKwh + 0.006) * lambdaNet * (1 + njSut);

  const monthlyCostUsd = deliveryMo + supplyMo;
  const annualCostUsd = monthlyCostUsd * 12;
  const deliveryUsdKwh = deliveryMo / monthlyKwh;
  const supplyUsdKwh = supplyMo / monthlyKwh;
  const allInUsdKwh = annualCostUsd / annualKwh;

  const proof: SourceProof = params.skipProof
    ? BATCH_OMITTED_NEC_PROOF
    : {
        id: `tariff-pseg-${schedule.toLowerCase()}`,
        metric: `${formatTariffSchedule(schedule, 'PSEG')} All-In Power`,
        formula: isRscp
          ? 'AllIn = (Service + P_dem*(D_ann + 4/12*D_sum + CIP) + E*Riders + E*BGS_RSCP*1.06625) / E_mo'
          : 'AllIn = (Service + P_dem*(D_ann + 4/12*D_sum + CIP) + E*Riders + P_dem*(BGS_Cap + NITS) + E*(LMP + 0.006)*lambda_net*1.06625) / E_mo',
        substitutedInputs: isRscp
          ? `P_energy=${wallKw.toFixed(1)} kW, P_demand=${demandKw.toFixed(1)} kW, LF=${(loadFactor * 100).toFixed(0)}%, BGS_RSCP=10.938¢/kWh, CIP=$${cip.toFixed(4)}/kW`
          : `P_energy=${wallKw.toFixed(1)} kW, P_demand=${demandKw.toFixed(1)} kW, LF=${(loadFactor * 100).toFixed(0)}%, LMP=$${(lmpUsdKwh * 1000).toFixed(0)}/MWh, CIP=$${cip.toFixed(4)}/kW, BGS+NITS=$${(bgsCap + nitsTrans).toFixed(2)}/kW`,
        resultFormatted: `$${allInUsdKwh.toFixed(4)}/kWh ($${formatIntCommas(annualCostUsd)}/yr)`,
        provenanceTier: 'TAR',
        citation:
          'PSE&G B.P.U.N.J. No. 17 Sheets 57–83, 142–147 (eff. 10/01/2026); NJBPU Docket ER25040190 (6.625% NJ SUT included)',
        statutoryBasis: isPrimary
          ? 'PSE&G LPL-Primary (2.4–13.2 kV) is statutorily exempt from the Conservation Incentive Program (CIP = $0.00/kW, Sheet 144) and carries a 3.3153% primary loss factor under mandatory BGS-CIEP.'
          : isRscp
            ? 'PSE&G LPL-Secondary accounts with total site Peak Load Share < 500 kW as of Nov 1 remain eligible for fixed 3-year BGS-RSCP auction supply (10.938¢/kWh pre-SUT per NJBPU Docket ER25040190).'
            : 'PSE&G LPL-Secondary (>150 kW) triggers mandatory hourly BGS-CIEP when total site Peak Load Share >= 500 kW as of Nov 1 (Sheet 145); BGS-CIEP capacity $21.995/kW-mo + NITS $15.0881/kW-mo.',
      };

  return {
    utility: 'PSEG',
    scheduleCode: schedule,
    provenanceTier: 'TAR',
    wallKw,
    billingDemandKw: demandKw,
    loadFactor,
    monthlyKwh,
    annualKwh,
    deliveryUsdKwh,
    supplyUsdKwh,
    salesTaxRate: njSut,
    allInUsdKwh,
    monthlyCostUsd,
    annualCostUsd,
    cipUsdKwMo: cip,
    proof,
  };
}

/**
 * Other NJ utility territories verified by NJDEP Utilities/MapServer/10 spatial join:
 * RECO (Rockland Electric / PJM RECO), JCPL (FirstEnergy / PJM JCPL), and MUNI (Park Ridge Municipal Electric).
 * Explicitly tagged [MODELLED PROXY] / [MOD] under the recorded-vs-modelled provenance boundary.
 */
export function computeOtherNjUtilityTariff(params: {
  readonly utility: 'RECO' | 'JCPL' | 'MUNI';
  readonly wallKw: number;
  readonly billingDemandKw?: number;
  readonly loadFactor: number;
  readonly isPrimary?: boolean;
  readonly lmpUsdMwh?: number;
  readonly skipProof?: boolean;
}): TariffComputation {
  const { utility, wallKw, loadFactor } = params;
  const demandKw = params.billingDemandKw ?? wallKw;
  const isPrimary = params.isPrimary ?? false;
  const lmpUsdKwh = (params.lmpUsdMwh ?? 52.0) / 1000;
  const monthlyKwh = wallKw * HOURS_PER_MONTH * loadFactor;
  const annualKwh = monthlyKwh * 12;
  const njSut = 0.06625;

  let scheduleCode: string;
  let deliveryUsdKwh: number;
  let capTransKwMo: number;
  let lossFactor: number;
  let citation: string;
  let basis: string;

  if (utility === 'RECO') {
    scheduleCode = isPrimary ? 'RECO_SC7_PRI_CIEP' : 'RECO_SC2_SEC_CIEP';
    deliveryUsdKwh = isPrimary ? 0.0345 : 0.0418;
    capTransKwMo = 37.8; // PJM RECO EMAAC capacity ($329.17/MW-day cap) + NITS
    lossFactor = isPrimary ? 1.028 : 1.055;
    citation =
      '[MODELLED PROXY] Rockland Electric B.P.U.N.J. SC-2/SC-7 (PJM RECO zone; modelled from PJM BRA $329.17/MW-day + 6.625% NJ SUT)';
    basis =
      '[MODELLED PROXY] Northern Bergen parcels inside NJDEP RECO territory take ConEd-affiliated Rockland Electric service under PJM RECO zone rates; verify exact SC-2/SC-7 tariff leaves pre-close.';
  } else if (utility === 'JCPL') {
    scheduleCode = isPrimary ? 'JCPL_GP_PRI_CIEP' : 'JCPL_GSD_SEC_CIEP';
    deliveryUsdKwh = isPrimary ? 0.0268 : 0.0328;
    capTransKwMo = 36.4; // PJM JCPL EMAAC capacity + NITS
    lossFactor = isPrimary ? 1.025 : 1.052;
    citation =
      '[MODELLED PROXY] JCP&L B.P.U.N.J. No. 13 Part III GSD/GP (FirstEnergy, PJM JCPL zone; modelled from PJM BRA $329.17/MW-day + 6.625% NJ SUT)';
    basis =
      '[MODELLED PROXY] Western Union County parcels inside NJDEP JCP&L territory take FirstEnergy PJM JCPL GSD/GP service with mandatory BGS-CIEP >= 500 kW; verify exact Part III tariff sheets pre-close.';
  } else {
    // Park Ridge Municipal Electric (1 Class 4B parcel in Bergen County)
    scheduleCode = 'PARK_RIDGE_MUNI_IND';
    deliveryUsdKwh = 0.031;
    capTransKwMo = 34.2; // PJM wholesale municipal requirements contract
    lossFactor = 1.045;
    citation =
      '[MODELLED PROXY] Borough of Park Ridge Municipal Electric Ordinance (PJM RECO transmission zone; NJBPU rate-exempt municipal schedule)';
    basis =
      '[MODELLED PROXY] Park Ridge operates an independent municipal electric utility exempt from NJBPU tariff regulation; industrial >= 300 kW tie-ins require direct Borough Engineer substation load approval.';
  }

  const deliveryMo = monthlyKwh * deliveryUsdKwh;
  const supplyMo =
    demandKw * capTransKwMo +
    monthlyKwh * (lmpUsdKwh + 0.006) * lossFactor * (1 + njSut);
  const monthlyCostUsd = deliveryMo + supplyMo;
  const annualCostUsd = monthlyCostUsd * 12;
  const supplyUsdKwh = supplyMo / monthlyKwh;
  const allInUsdKwh = annualCostUsd / annualKwh;

  const proof: SourceProof = params.skipProof
    ? BATCH_OMITTED_NEC_PROOF
    : {
        id: `tariff-${utility.toLowerCase()}`,
        metric: `${formatTariffSchedule(scheduleCode, utility)} All-In Power`,
        formula: 'AllIn = Deliv_rate + (P_dem*(Cap+NITS) + E*(LMP+0.006)*loss*(1+SUT)) / E_mo',
        substitutedInputs: `Utility=${utility}, P_energy=${wallKw.toFixed(1)} kW, P_demand=${demandKw.toFixed(1)} kW, LF=${(loadFactor * 100).toFixed(0)}%, LMP=$${(lmpUsdKwh * 1000).toFixed(0)}/MWh`,
        resultFormatted: `$${allInUsdKwh.toFixed(4)}/kWh ($${formatIntCommas(annualCostUsd)}/yr) [MODELLED PROXY]`,
        provenanceTier: 'MOD',
        citation,
        statutoryBasis: basis,
      };

  return {
    utility,
    scheduleCode,
    provenanceTier: 'MOD',
    wallKw,
    billingDemandKw: demandKw,
    loadFactor,
    monthlyKwh,
    annualKwh,
    deliveryUsdKwh,
    supplyUsdKwh,
    salesTaxRate: njSut,
    allInUsdKwh,
    monthlyCostUsd,
    annualCostUsd,
    cipUsdKwMo: 0,
    proof,
  };
}

/**
 * Vector-summed site power factor combining existing host peak (@ 0.90 PF) and pod draw (@ POD_POWER_FACTOR = 0.98).
 */
export function computeVectorSitePowerFactor(
  hostPeakKw: number,
  podWallKw: number,
  hostPf = HOST_DEFAULT_POWER_FACTOR,
  podPf = POD_POWER_FACTOR,
): number {
  const totalP = Math.max(0, hostPeakKw) + Math.max(0, podWallKw);
  if (totalP <= 0) return podPf;
  const qHost = Math.max(0, hostPeakKw) * Math.tan(Math.acos(Math.min(1, Math.max(0.5, hostPf))));
  const qPod = Math.max(0, podWallKw) * Math.tan(Math.acos(Math.min(1, Math.max(0.5, podPf))));
  const totalQ = qHost + qPod;
  return totalP / Math.hypot(totalP, totalQ);
}

/**
 * Audits utility tariff cliffs & host traps:
 * - 500 kW Rider M / BGS-CIEP hourly cliff (utility-specific citations, zero PSE&G leak onto RECO/JCPL/MUNI)
 * - 900 kW (BIR) / 1,500 kW (standard) ConEd Rate II Mandatory TOD cliff
 * - Rider J BIR Leaf 200 (G)(8) standalone data center exclusion
 * - ConEd Rule 10.11 Reactive Power penalty ($2.56/kVar below 0.90 PF)
 * - ConEd General Rule 9.2 Load Letter & Loss-of-Diversity thermal warning
 */
export function auditTariffCliffs(params: {
  readonly utility: UtilityCode;
  readonly hostPeakKw: number;
  readonly podWallKw: number;
  readonly hostHasRiderJBIR?: boolean;
  readonly isHighTension?: boolean;
  readonly sitePowerFactor?: number;
  readonly podLoadFactor?: number;
}): TariffCliffAudit {
  const { utility, hostPeakKw, podWallKw } = params;
  const hostHasRiderJBIR = params.hostHasRiderJBIR ?? false;
  const isHighTension = params.isHighTension ?? false;
  const sitePf =
    params.sitePowerFactor ??
    computeVectorSitePowerFactor(hostPeakKw, podWallKw, HOST_DEFAULT_POWER_FACTOR, POD_POWER_FACTOR);
  const podLf = params.podLoadFactor ?? 0.9;
  const totalSitePeakKw = hostPeakKw + podWallKw;

  const warnings: string[] = [];
  const blockers: string[] = [];

  // ConEd Rider M (Leaf 216) applies when maximum demand EXCEEDS 500 kW (> 500 kW),
  // whereas ConEd Rule 10.11 Reactive Power (Leaves 92-94) and NJ BGS-CIEP PLS (Sheet 145) apply at >= 500 kW.
  const triggers500KwHourlyCliff =
    utility === 'CONED' ? totalSitePeakKw > 500 : totalSitePeakKw >= 500;
  const rate2ThresholdKw = hostHasRiderJBIR ? 900 : 1500;
  const triggersRate2TodCliff =
    utility === 'CONED' && totalSitePeakKw > rate2ThresholdKw;
  const riderJBirConflict = utility === 'CONED' && hostHasRiderJBIR;

  const triggersReactivePowerRule =
    utility === 'CONED' && totalSitePeakKw >= 500;
  // Rule 10.11: $2.56/kVar on kVar exceeding 0.90 PF (tan(acos(0.90)) = 0.484322)
  let reactivePowerPenaltyUsdMo = 0;
  if (triggersReactivePowerRule && sitePf < 0.9) {
    const tanActual = Math.tan(Math.acos(Math.max(0.5, sitePf)));
    const tanLimit = Math.tan(Math.acos(0.9));
    const excessKvar = Math.max(0, totalSitePeakKw * (tanActual - tanLimit));
    reactivePowerPenaltyUsdMo = excessKvar * 2.56;
  }

  const rule92LoadLetterRequired =
    utility === 'CONED' && podWallKw >= 100;
  const lossOfDiversityWarning =
    utility === 'CONED' && podWallKw >= 250 && podLf >= 0.8;

  if (riderJBirConflict) {
    blockers.push(
      'ConEd Rider J BIR Exclusion (P.S.C. No. 10 Leaf 200 (G)(8)): standalone data centers are verbatim ineligible; attaching GPU pod risks revoking landlord 34–39% delivery discount.',
    );
  }
  if (triggers500KwHourlyCliff) {
    if (utility === 'CONED') {
      const [totStr, lim500Str] = formatDisplayComparison(totalSitePeakKw, '>', 500, 0, 12);
      warnings.push(
        `500 kW Cliff (${totStr} kW > ${lim500Str} kW): triggers mandatory ConEd Rider M Day-Ahead Hourly Pricing (Leaf 216) + Rule 10.11 Reactive Power ($2.56/kVar < 0.90 PF).`,
      );
    } else if (utility === 'PSEG') {
      const [totStr, lim500Str] = formatDisplayComparison(totalSitePeakKw, '>=', 500, 0, 12);
      warnings.push(
        `500 kW BGS-CIEP Cliff (${totStr} kW >= ${lim500Str} kW total): projected >= 500 kW PLS (evaluated Nov 1 for next Jun 1 delivery year) triggers mandatory hourly BGS-CIEP pricing (PSE&G B.P.U.N.J. No. 17 Sheet 145).`,
      );
    } else if (utility === 'RECO') {
      const [totStr, lim500Str] = formatDisplayComparison(totalSitePeakKw, '>=', 500, 0, 12);
      warnings.push(
        `500 kW BGS-CIEP Cliff (${totStr} kW >= ${lim500Str} kW total) [MODELLED PROXY]: projected >= 500 kW PLS triggers mandatory hourly BGS-CIEP pricing under Rockland Electric B.P.U.N.J. commercial general provisions.`,
      );
    } else if (utility === 'JCPL') {
      const [totStr, lim500Str] = formatDisplayComparison(totalSitePeakKw, '>=', 500, 0, 12);
      warnings.push(
        `500 kW BGS-CIEP Cliff (${totStr} kW >= ${lim500Str} kW total) [MODELLED PROXY]: projected >= 500 kW PLS triggers mandatory hourly BGS-CIEP pricing under JCP&L B.P.U.N.J. No. 13 Part III.`,
      );
    } else if (utility === 'MUNI') {
      const [totStr, lim500Str] = formatDisplayComparison(totalSitePeakKw, '>=', 500, 0, 12);
      warnings.push(
        `500 kW Municipal Load Threshold (${totStr} kW >= ${lim500Str} kW total) [MODELLED PROXY]: combined load >= 500 kW requires Borough of Park Ridge Municipal Electric wholesale PJM capacity review.`,
      );
    }
  } else if (triggersReactivePowerRule) {
    const [totStr, lim500Str] = formatDisplayComparison(totalSitePeakKw, '>=', 500, 0, 12);
    warnings.push(
      `ConEd Rule 10.11 Reactive Power Threshold (${totStr} kW >= ${lim500Str} kW): reactive demand below 0.90 PF billed at $2.56/kVar (Rider M hourly pricing triggers strictly > 500 kW).`,
    );
  }
  if (triggersRate2TodCliff) {
    const todDemandNote = isHighTension
      ? '+10% summer demand to $35.23/kW HT'
      : '+22% summer demand to $56.49/kW LT';
    const [totTodStr, limTodStr] = formatDisplayComparison(
      totalSitePeakKw,
      '>',
      rate2ThresholdKw,
      0,
      12,
    );
    warnings.push(
      `ConEd Rate II Mandatory TOD Cliff (Leaf 447): projected ${totTodStr} kW > ${limTodStr} kW threshold — reclassifies host to Rate II TOD (${todDemandNote}; effective after Dec 31 following Sep 30 measurement period).`,
    );
  }
  if (reactivePowerPenaltyUsdMo > 0) {
    const [pfStr, limPfStr] = formatDisplayComparison(sitePf, '<', 0.9, 2, 12);
    warnings.push(
      `ConEd Rule 10.11 Reactive Power Charge: site PF ${pfStr} < ${limPfStr} incurs $${reactivePowerPenaltyUsdMo.toFixed(0)}/mo ($2.56/kVar excess).`,
    );
  }
  if (rule92LoadLetterRequired) {
    warnings.push(
      `ConEd General Rule 9.2 (Leaf 81): +${podWallKw.toFixed(0)} kW continuous load (>= 100 kW) is a material demand addition requiring ConEd Project Center Load Letter before energization.`,
    );
  }
  if (lossOfDiversityWarning) {
    warnings.push(
      `ConEd Loss-of-Diversity Thermal Trap: 24/7 ${(podLf * 100).toFixed(0)}% LF GPU load eliminates overnight vault transformer oil cool-down (vs. 55–65% cyclic commercial design).`,
    );
  }

  return {
    totalSitePeakKw,
    triggers500KwHourlyCliff,
    triggersRate2TodCliff,
    rate2ThresholdKw,
    riderJBirConflict,
    triggersReactivePowerRule,
    reactivePowerPenaltyUsdMo,
    rule92LoadLetterRequired,
    lossOfDiversityWarning,
    warnings,
    blockers,
  };
}

/**
 * Evaluates raw grid reliability & zero-generator single-pod SLA feasibility.
 * Grounded in NYPSC Cases 25-E-0031 / 26-E-0017 & NJBPU N.J.A.C. 14:5-8.1.
 */
export function assessFeederReliability(
  parcel: Pick<ParcelRecord, 'jur' | 'utility' | 'submarket' | 'conedNet'>,
  requestedSlaPct = 99.95,
): ReliabilityAssessment {
  const isConEdUnderground =
    parcel.utility === 'CONED' &&
    parcel.conedNet !== null &&
    parcel.submarket !== 'SI';

  if (isConEdUnderground) {
    const maxHonestSinglePodSlaPct = 99.99;
    return {
      topology: 'CONED_UNDERGROUND_NETWORK',
      saifiRange: [0.01, 0.02],
      caidiHoursRange: [6.1, 6.3],
      annualSaidiMinRange: [4, 8],
      rawAvailabilityPct: 99.9988,
      maxHonestSinglePodSlaPct,
      meetsRequestedSlaSingleSite: requestedSlaPct <= maxHonestSinglePodSlaPct,
      requiresDualIsoFailover: requestedSlaPct > maxHonestSinglePodSlaPct,
      summary:
        'ConEd Underground Network (SAIFI 0.01–0.02/yr, SAIDI 4–8 min/yr): supports 99.95%–99.99% single-pod SLA with ride-through UPS (no diesel genset).',
    };
  }

  if (parcel.utility === 'CONED') {
    const maxHonestSinglePodSlaPct = 99.9;
    return {
      topology: 'CONED_RADIAL',
      saifiRange: [0.4, 0.49],
      caidiHoursRange: [1.8, 2.0],
      annualSaidiMinRange: [43, 59],
      rawAvailabilityPct: 99.989,
      maxHonestSinglePodSlaPct,
      meetsRequestedSlaSingleSite: requestedSlaPct <= maxHonestSinglePodSlaPct,
      requiresDualIsoFailover: requestedSlaPct > maxHonestSinglePodSlaPct,
      summary:
        'ConEd Radial/Fringe Feeder (SAIFI 0.40–0.49/yr, SAIDI 43–59 min/yr): single-site SLA capped at 99.9%; >99.95% requires active-active dual-ISO failover.',
    };
  }

  if (parcel.utility === 'PSEG') {
    const maxHonestSinglePodSlaPct = 99.9;
    return {
      topology: 'PSEG_SUBURBAN_OVERHEAD',
      saifiRange: [0.5, 0.7],
      caidiHoursRange: [1.08, 1.42],
      annualSaidiMinRange: [34, 55],
      rawAvailabilityPct: 99.99,
      maxHonestSinglePodSlaPct,
      meetsRequestedSlaSingleSite: requestedSlaPct <= maxHonestSinglePodSlaPct,
      requiresDualIsoFailover: requestedSlaPct > maxHonestSinglePodSlaPct,
      summary:
        'PSE&G Suburban Overhead (SAIFI 0.5–0.7/yr, SAIDI 34–55 min/yr ex-MED): single-site SLA capped at 99.9%; pair with NYISO ConEd underground pod for 99.999% dual-ISO SLA.',
    };
  }

  const maxHonestSinglePodSlaPct = 99.9;
  return {
    topology: 'NJ_OTHER_UTILITY',
    saifiRange: [0.6, 0.85],
    caidiHoursRange: [1.2, 1.8],
    annualSaidiMinRange: [45, 75],
    rawAvailabilityPct: 99.986,
    maxHonestSinglePodSlaPct,
    meetsRequestedSlaSingleSite: requestedSlaPct <= maxHonestSinglePodSlaPct,
    requiresDualIsoFailover: requestedSlaPct > maxHonestSinglePodSlaPct,
    summary: `${parcel.utility} Overhead Distribution: single-site SLA capped at 99.9% without dual-site failover.`,
  };
}

const GT_1200A_LT_STEPS = [2000, 2500, 3000, 4000] as const;

function isRefrigeratedEspm(espmType: string | null): boolean {
  if (!espmType) return false;
  const s = espmType.toLowerCase();
  if (
    s.includes('non-refrigerated') ||
    s.includes('non refrigerated') ||
    s.includes('unrefrigerated')
  ) {
    return false;
  }
  return s.includes('refrigerated') || s.includes('cold storage');
}

type ParcelServiceEstimate = {
  readonly nominalVoltageV: NominalVoltage;
  readonly mainAmps: number;
  readonly serviceKva: number;
  readonly dobFilingKvaDiscrepancyNote: string | null;
  readonly hostAvgKw: number;
  readonly hostPeakKw: number;
  readonly hostLoadFactor: number;
};

const LT_SERVICE_ESTIMATE_CACHE = new WeakMap<ParcelRecord, ParcelServiceEstimate>();
const HT_SERVICE_ESTIMATE_CACHE = new WeakMap<ParcelRecord, ParcelServiceEstimate>();

/**
 * Estimates installed secondary service size & voltage class for a real corridor parcel,
 * strictly enforcing algebraic consistency (serviceKva === sqrt(3)*V*I/1000) and
 * capping individual 460V/480V switchboards (both low-tension and HT unit-substation secondary lineups)
 * to physical UL 891 bus ratings (<= 4,000A).
 */
export function estimateParcelService(
  parcel: ParcelRecord,
  options?: { readonly isHighTension?: boolean },
): ParcelServiceEstimate {
  const isHighTension = options?.isHighTension ?? false;
  const cache = isHighTension ? HT_SERVICE_ESTIMATE_CACHE : LT_SERVICE_ESTIMATE_CACHE;
  const cached = cache.get(parcel);
  if (cached) return cached;

  let nominalVoltageV: NominalVoltage;
  if (parcel.jur === 'NJ') {
    nominalVoltageV = 480;
  } else {
    const hasNearby460v =
      parcel.coned460vCount250m > 0 ||
      (parcel.coned460vDistFt !== null && parcel.coned460vDistFt <= 900);
    const hasLargeDob =
      parcel.dobSwitchTier === '>1200A' ||
      parcel.dobSwitchTier === '601-1200A' ||
      parcel.dobFloorKva >= 500;
    nominalVoltageV =
      hasNearby460v || hasLargeDob || isHighTension || parcel.bldgSf >= 22000 ? 460 : 208;
  }

  const kvaPerAmp = (SQRT_3 * nominalVoltageV) / 1000;
  let mainAmps: number;
  let serviceKva: number;
  let dobFilingKvaDiscrepancyNote: string | null = null;

  if (parcel.jur === 'NYC' && parcel.dobSwitchTier !== 'NONE') {
    if (parcel.dobSwitchTier === '>1200A') {
      mainAmps = parcel.bldgSf >= 120000 ? 3000 : 2000;
    } else if (parcel.dobSwitchTier === '601-1200A') {
      mainAmps = 1200;
    } else {
      mainAmps = 600;
    }

    const baseKva = kvaPerAmp * mainAmps;
    if (parcel.dobFloorKva > baseKva) {
      if (parcel.dobSwitchTier === '>1200A' || isHighTension) {
        let steppedAmps = Math.max(mainAmps, 2000);
        for (const candidateAmps of GT_1200A_LT_STEPS) {
          if (candidateAmps < mainAmps) continue;
          steppedAmps = candidateAmps;
          if (kvaPerAmp * candidateAmps >= parcel.dobFloorKva) {
            break;
          }
        }
        mainAmps = steppedAmps;
      }
      serviceKva = kvaPerAmp * mainAmps;
      if (parcel.dobFloorKva > serviceKva + 0.5) {
        dobFilingKvaDiscrepancyNote = isHighTension
          ? `DOB NOW filing reports ${parcel.dobFloorKva.toFixed(0)} kVA campus high-tension capacity; individual ${nominalVoltageV}V secondary unit-substation switchboard capped to physical ${mainAmps}A UL 891 bus rating (${serviceKva.toFixed(0)} kVA) unless dedicated MV-to-480V pod transformer is installed.`
          : `DOB NOW filing reports ${parcel.dobFloorKva.toFixed(0)} kVA vs single low-tension ${mainAmps}A @ ${nominalVoltageV}V switchboard physical ceiling (${serviceKva.toFixed(0)} kVA) — capped to UL 891 bus rating pending multi-service / high-tension field verification.`;
      }
    } else {
      serviceKva = baseKva;
    }
  } else {
    const targetKva = Math.max(400, Math.min(3500, parcel.bldgSf * 0.0065));
    const rawAmps = targetKva / kvaPerAmp;
    mainAmps =
      rawAmps <= 600
        ? 600
        : rawAmps <= 800
          ? 800
          : rawAmps <= 1200
            ? 1200
            : rawAmps <= 1600
              ? 1600
              : rawAmps <= 2000
                ? 2000
                : rawAmps <= 2500
                  ? 2500
                  : rawAmps <= 3000
                    ? 3000
                    : 4000;
    if (parcel.jur === 'NYC' && parcel.bldgSf <= 25000 && mainAmps > 1600) {
      mainAmps = 1200;
    }
    serviceKva = kvaPerAmp * mainAmps;
  }

  const hostLoadFactor =
    parcel.loadFactor !== null && parcel.loadFactor > 0.05 && parcel.loadFactor <= 1.0
      ? parcel.loadFactor
      : 0.426;

  let hostAvgKw: number;
  let hostPeakKw: number;
  if (parcel.peakKw !== null && parcel.peakKw > 0) {
    hostPeakKw = parcel.peakKw;
    hostAvgKw =
      parcel.annualKwh !== null && parcel.annualKwh > 0
        ? parcel.annualKwh / HOURS_PER_YEAR
        : hostPeakKw * hostLoadFactor;
  } else if (parcel.annualKwh !== null && parcel.annualKwh > 0) {
    hostAvgKw = parcel.annualKwh / HOURS_PER_YEAR;
    hostPeakKw = hostAvgKw / hostLoadFactor;
  } else {
    const isCold = isRefrigeratedEspm(parcel.espmType);
    const peakWattsPerSf = isCold ? 4.8 : 1.208;
    hostPeakKw = (parcel.bldgSf * peakWattsPerSf) / 1000;
    hostAvgKw = hostPeakKw * hostLoadFactor;
  }

  const result: ParcelServiceEstimate = {
    nominalVoltageV,
    mainAmps,
    serviceKva,
    dobFilingKvaDiscrepancyNote,
    hostAvgKw,
    hostPeakKw,
    hostLoadFactor,
  };
  cache.set(parcel, result);
  return result;
}

export interface PrecomputedDatasetServiceTable {
  readonly length: number;
  readonly snapshotRefs: readonly (ParcelRecord | undefined)[];
  readonly nominalVoltageV: Uint16Array;
  readonly mainAmps: Uint16Array;
  readonly serviceKva: Float64Array;
  readonly hostAvgKw: Float64Array;
  readonly hostPeakKw: Float64Array;
  readonly necCommittedKva: Float64Array;
  readonly realitySpareKw: Float64Array;
  readonly maxContZeroHostKw: Float64Array;
  readonly naiveSpareKw: Float64Array;
  readonly distAttenDb: Float64Array;
  readonly barrierIl125Db: Float64Array;
  readonly barrierIlBroadbandDb: Float64Array;
  readonly zrLotLimitDb: Float64Array;
  readonly zrLotAttenNoBarrierDb: Float64Array;
  readonly zrLotBarrierIl125Db: Float64Array;
  readonly floorRttMs: Float64Array;
  readonly l3RttMs: Float64Array;
  readonly zoningStatusCode: Uint8Array; // 0 = PASS, 1 = WARN, 2 = FAIL
  readonly isHeavyIndustrial: Uint8Array; // 0 or 1
}

const LT_DATASET_SOA_CACHE = new WeakMap<
  readonly ParcelRecord[],
  PrecomputedDatasetServiceTable
>();
const HT_DATASET_SOA_CACHE = new WeakMap<
  readonly ParcelRecord[],
  PrecomputedDatasetServiceTable
>();

/**
 * Precomputes dense typed-array service & static geometric acoustic/zoning columns once per array order,
 * validating element-by-element reference identity on cache hits so in-place array mutations
 * (e.g. `arr.reverse()`, `arr.sort()`) never pair parcel `i` with stale service metrics.
 */
export function estimateDatasetServicesFast(
  parcels: readonly ParcelRecord[],
  isHighTension = false,
): PrecomputedDatasetServiceTable {
  const cache = isHighTension ? HT_DATASET_SOA_CACHE : LT_DATASET_SOA_CACHE;
  const hit = cache.get(parcels);
  if (hit && hit.length === parcels.length) {
    const refs = hit.snapshotRefs;
    let orderIntact = true;
    for (let i = 0; i < hit.length; i++) {
      if (refs[i] !== parcels[i]) {
        orderIntact = false;
        break;
      }
    }
    if (orderIntact) return hit;
  }

  const n = parcels.length;
  const siblingCache = isHighTension ? LT_DATASET_SOA_CACHE : HT_DATASET_SOA_CACHE;
  let siblingGeom = siblingCache.get(parcels);
  if (siblingGeom && siblingGeom.length === n) {
    const sRefs = siblingGeom.snapshotRefs;
    for (let i = 0; i < n; i++) {
      if (sRefs[i] !== parcels[i]) {
        siblingGeom = undefined;
        break;
      }
    }
  } else {
    siblingGeom = undefined;
  }

  const snapshotRefs = siblingGeom ? siblingGeom.snapshotRefs : parcels.slice();
  const nominalVoltageV = new Uint16Array(n);
  const mainAmps = new Uint16Array(n);
  const serviceKva = new Float64Array(n);
  const hostAvgKw = new Float64Array(n);
  const hostPeakKw = new Float64Array(n);
  const necCommittedKva = new Float64Array(n);
  const realitySpareKw = new Float64Array(n);
  const maxContZeroHostKw = new Float64Array(n);
  const naiveSpareKw = new Float64Array(n);
  const distAttenDb = siblingGeom ? siblingGeom.distAttenDb : new Float64Array(n);
  const barrierIl125Db = siblingGeom ? siblingGeom.barrierIl125Db : new Float64Array(n);
  const barrierIlBroadbandDb = siblingGeom
    ? siblingGeom.barrierIlBroadbandDb
    : new Float64Array(n);
  const zrLotLimitDb = siblingGeom ? siblingGeom.zrLotLimitDb : new Float64Array(n);
  const zrLotAttenNoBarrierDb = siblingGeom
    ? siblingGeom.zrLotAttenNoBarrierDb
    : new Float64Array(n);
  const zrLotBarrierIl125Db = siblingGeom
    ? siblingGeom.zrLotBarrierIl125Db
    : new Float64Array(n);
  const floorRttMs = siblingGeom ? siblingGeom.floorRttMs : new Float64Array(n);
  const l3RttMs = siblingGeom ? siblingGeom.l3RttMs : new Float64Array(n);
  const zoningStatusCode = siblingGeom ? siblingGeom.zoningStatusCode : new Uint8Array(n);
  const isHeavyIndustrial = siblingGeom ? siblingGeom.isHeavyIndustrial : new Uint8Array(n);
  const opts = isHighTension ? ({ isHighTension: true } as const) : undefined;
  const FT_M = 0.3048;
  const SOUND_MS = 343.0;

  for (let i = 0; i < n; i++) {
    const p = parcels[i];
    if (!p) continue;
    const est = estimateParcelService(p, opts);
    nominalVoltageV[i] = est.nominalVoltageV;
    mainAmps[i] = est.mainAmps;
    serviceKva[i] = est.serviceKva;
    hostAvgKw[i] = est.hostAvgKw;
    hostPeakKw[i] = est.hostPeakKw;

    const necComm = 1.25 * (est.hostPeakKw / HOST_DEFAULT_POWER_FACTOR);
    necCommittedKva[i] = necComm;
    realitySpareKw[i] = Math.max(0, ((est.serviceKva - necComm) / 1.25) * POD_POWER_FACTOR);
    maxContZeroHostKw[i] = (est.serviceKva / 1.25) * POD_POWER_FACTOR;
    const naiveWired = Math.max(
      est.serviceKva * 0.95,
      (p.bldgSf * NAIVE_BENCHMARK_WATTS_PER_SF) / 1000,
    );
    naiveSpareKw[i] = Math.max(0, naiveWired - est.hostAvgKw);

    if (siblingGeom) continue;

    floorRttMs[i] = computeSmf28FloorRttMs(p.nearestIxpKm);
    l3RttMs[i] = computeRoutedL3RttMs(p.nearestIxpKm);

    const distMeters = Math.max(3.0, p.distToResFt * FT_M);
    distAttenDb[i] = 20 * Math.log10(distMeters);
    if (!p.resOverlooks) {
      const dSb = Math.max(0.5, Math.min(3.0, distMeters - 0.5));
      const dBr = Math.max(0.5, distMeters - dSb);
      const pd = Math.hypot(dSb, 1.5) + Math.hypot(dBr, 1.5) - (dSb + dBr);
      if (pd > 0) {
        barrierIl125Db[i] = Math.min(20, 10 * Math.log10(3 + (40 * pd * 125) / SOUND_MS));
        barrierIlBroadbandDb[i] =
          0.72 * Math.min(20, 10 * Math.log10(3 + (40 * pd * 1000) / SOUND_MS));
      }
    }

    if (p.jur === 'NJ') {
      zoningStatusCode[i] = 0;
      zrLotLimitDb[i] = -1;
    } else {
      const zUp = p.zoning.toUpperCase().trim();
      if (zUp.startsWith('M1') || zUp.startsWith('M2') || zUp.startsWith('M3')) {
        zoningStatusCode[i] = 0;
      } else if (
        zUp.startsWith('C4') ||
        zUp.startsWith('C5') ||
        zUp.startsWith('C6') ||
        zUp.startsWith('C7') ||
        zUp.startsWith('C8')
      ) {
        zoningStatusCode[i] = 1;
      } else {
        zoningStatusCode[i] = 2;
      }

      if (zUp.startsWith('M')) {
        const isM2OrM3 = zUp.startsWith('M2') || zUp.startsWith('M3');
        zrLotLimitDb[i] = (isM2OrM3 ? 75.0 : 74.0) - (p.adjResZone ? 6.0 : 0.0);
        const inferredHalfFt = p.lotSf > 0 ? Math.max(35.0, 0.5 * Math.sqrt(p.lotSf)) : 50.0;
        const zrLotFt = p.adjResZone
          ? Math.max(10.0, Math.min(inferredHalfFt, Math.max(35.0, p.distToResFt)))
          : Math.max(15.0, inferredHalfFt);
        const zrLotMeters = Math.max(3.0, zrLotFt * FT_M);
        zrLotAttenNoBarrierDb[i] = 20 * Math.log10(zrLotMeters);
        const dSbLot = Math.max(0.5, Math.min(3.0, zrLotMeters - 0.5));
        const dBrLot = Math.max(0.5, zrLotMeters - dSbLot);
        const pdLot = Math.hypot(dSbLot, 1.5) + Math.hypot(dBrLot, 1.5) - (dSbLot + dBrLot);
        if (pdLot > 0) {
          zrLotBarrierIl125Db[i] = Math.min(20, 10 * Math.log10(3 + (40 * pdLot * 125) / SOUND_MS));
        }
      } else {
        zrLotLimitDb[i] = -1;
      }
    }

    const bc0 = p.bldgClass ? p.bldgClass.charCodeAt(0) : 69;
    const bc1 = p.bldgClass ? p.bldgClass.charCodeAt(1) : 49;
    isHeavyIndustrial[i] =
      bc0 === 70 ||
      bc0 === 102 ||
      bc0 === 69 ||
      bc0 === 101 ||
      (bc0 === 52 && (bc1 === 66 || bc1 === 98))
        ? 1
        : 0;
  }

  const table: PrecomputedDatasetServiceTable = {
    length: n,
    snapshotRefs,
    nominalVoltageV,
    mainAmps,
    serviceKva,
    hostAvgKw,
    hostPeakKw,
    necCommittedKva,
    realitySpareKw,
    maxContZeroHostKw,
    naiveSpareKw,
    distAttenDb,
    barrierIl125Db,
    barrierIlBroadbandDb,
    zrLotLimitDb,
    zrLotAttenNoBarrierDb,
    zrLotBarrierIl125Db,
    floorRttMs,
    l3RttMs,
    zoningStatusCode,
    isHeavyIndustrial,
  };
  cache.set(parcels, table);
  return table;
}

/**
 * Computes full parcel electrical underwriting (headroom, voltage, tariff, stress tariff, cliffs, reliability).
 */
export function evaluateParcelElectrical(
  parcel: ParcelRecord,
  params: {
    readonly podWallKw: number;
    readonly annualWallKw?: number;
    readonly billingDemandKw?: number;
    readonly loadFactor: number;
    readonly isHighTension?: boolean;
    readonly hostHasRiderJBIR?: boolean;
    readonly assumesHost12MoIdr?: boolean;
    readonly requestedSlaPct?: number;
    readonly skipProof?: boolean;
  },
): ParcelElectricalModel {
  const isHT = params.isHighTension ?? false;
  const est = estimateParcelService(parcel, { isHighTension: isHT });
  const has12MoAmiData = hasVerifiedDemandRecords(parcel, params);
  const energyWallKw = params.annualWallKw ?? params.podWallKw;
  const billingDemandKw = params.billingDemandKw ?? params.podWallKw;

  const headroom = computeNec22087Headroom({
    serviceKva: est.serviceKva,
    hostPeakKw: est.hostPeakKw,
    hostLoadFactor: est.hostLoadFactor,
    hostPowerFactor: HOST_DEFAULT_POWER_FACTOR,
    podPowerFactor: POD_POWER_FACTOR,
    ocpdRatedPct: 0.8,
    has12MoAmiData,
    skipProof: params.skipProof,
  });

  const maxContinuousZeroHostKw = (est.serviceKva / 1.25) * POD_POWER_FACTOR;
  const fastCompatible =
    billingDemandKw <= maxContinuousZeroHostKw &&
    billingDemandKw <= headroom.maxLegalPodKw &&
    !(est.nominalVoltageV === 208 && billingDemandKw > 300);
  const fastReqAmps =
    (1.25 * billingDemandKw * 1000) / (SQRT_3 * est.nominalVoltageV * POD_POWER_FACTOR);

  const voltageCheck: VoltageCompatibilityResult = params.skipProof
    ? {
        compatible: fastCompatible,
        voltageV: est.nominalVoltageV,
        mainAmps: est.mainAmps,
        serviceNameplateKva: est.serviceKva,
        maxContinuousZeroHostKw,
        requiredPodAmpsContinuous: fastReqAmps,
        triggersNec24087ArcEnergy: fastReqAmps >= 1200,
        needsStepUpTransformer: est.nominalVoltageV === 208 && billingDemandKw > 150,
        reasons: fastCompatible ? [] : ['HEADROOM_OR_VOLTAGE_FAIL'],
      }
    : evaluateVoltageCompatibility(
        est.nominalVoltageV,
        est.mainAmps,
        billingDemandKw,
        est.hostPeakKw,
        0.8,
        POD_POWER_FACTOR,
      );

  let tariff: TariffComputation;
  let stressTariff: TariffComputation;
  const totalPeak = est.hostPeakKw + billingDemandKw;

  if (parcel.utility === 'CONED') {
    const todThresholdKw = params.hostHasRiderJBIR ? 900 : 1500;
    const schedule: ConEdSchedule =
      totalPeak > todThresholdKw
        ? isHT
          ? 'SC9_R2_HT_2027'
          : 'SC9_R2_LT_2027'
        : isHT
          ? 'SC9_R1_HT_2027'
          : 'SC9_R1_LT_2027';
    tariff = computeConEdSc9Tariff({
      schedule,
      wallKw: energyWallKw,
      billingDemandKw,
      loadFactor: params.loadFactor,
      skipProof: params.skipProof,
    });
    // Stress scenario preserves the customer's actual Rate I/II & LT/HT delivery schedule while applying Jun 2026 pre-CHPE ICAP ($27.58/kW-mo) & supply stress
    stressTariff = params.skipProof
      ? tariff
      : computeConEdSc9Tariff({
          schedule: schedule === 'SC9_R1_LT_2027' ? 'SC9_R1_LT_JUN26_SPIKE' : schedule,
          wallKw: energyWallKw,
          billingDemandKw,
          loadFactor: params.loadFactor,
          icapUsdKwMo: 27.58,
          supplyEnergyUsdKwh: isHT ? 0.07925 : 0.08205,
        });
  } else if (parcel.utility === 'PSEG') {
    const schedule: PsegSchedule = isHT
      ? 'LPL_P_CIEP'
      : totalPeak < 500
        ? 'LPL_S_RSCP'
        : 'LPL_S_CIEP';
    tariff = computePsegLplTariff({
      schedule,
      wallKw: energyWallKw,
      billingDemandKw,
      loadFactor: params.loadFactor,
      lmpUsdMwh: 52.0,
      skipProof: params.skipProof,
    });
    // Preserve customer's actual RSCP vs CIEP service classification under $65/MWh LMP + ZEC expiration stress
    stressTariff = params.skipProof
      ? tariff
      : computePsegLplTariff({
          schedule,
          wallKw: energyWallKw,
          billingDemandKw,
          loadFactor: params.loadFactor,
          lmpUsdMwh: 65.0,
          zecRefundEnded: true,
        });
  } else {
    tariff = computeOtherNjUtilityTariff({
      utility: parcel.utility,
      wallKw: energyWallKw,
      billingDemandKw,
      loadFactor: params.loadFactor,
      isPrimary: isHT,
      lmpUsdMwh: 52.0,
      skipProof: params.skipProof,
    });
    stressTariff = params.skipProof
      ? tariff
      : computeOtherNjUtilityTariff({
          utility: parcel.utility,
          wallKw: energyWallKw,
          billingDemandKw,
          loadFactor: params.loadFactor,
          isPrimary: isHT,
          lmpUsdMwh: 65.0,
        });
  }

  const todThresh = params.hostHasRiderJBIR ? 900 : 1500;
  const cliffs: TariffCliffAudit = params.skipProof
    ? {
        totalSitePeakKw: totalPeak,
        triggers500KwHourlyCliff:
          parcel.utility === 'CONED' ? totalPeak > 500 : totalPeak >= 500,
        triggersRate2TodCliff: parcel.utility === 'CONED' && totalPeak > todThresh,
        rate2ThresholdKw: todThresh,
        riderJBirConflict: parcel.utility === 'CONED' && (params.hostHasRiderJBIR ?? false),
        triggersReactivePowerRule: parcel.utility === 'CONED' && totalPeak >= 500,
        reactivePowerPenaltyUsdMo: 0,
        rule92LoadLetterRequired: parcel.utility === 'CONED' && billingDemandKw >= 100,
        lossOfDiversityWarning: params.loadFactor >= 0.8,
        warnings: [],
        blockers:
          parcel.utility === 'CONED' && (params.hostHasRiderJBIR ?? false)
            ? ['RIDER_J_CONFLICT']
            : [],
      }
    : auditTariffCliffs({
        utility: parcel.utility,
        hostPeakKw: est.hostPeakKw,
        podWallKw: billingDemandKw,
        hostHasRiderJBIR: params.hostHasRiderJBIR ?? false,
        isHighTension: isHT,
        podLoadFactor: params.loadFactor,
      });

  const reliability = assessFeederReliability(
    parcel,
    params.requestedSlaPct ?? 99.95,
  );

  const blockers: string[] = [...cliffs.blockers];
  const warnings: string[] = [];

  if (!voltageCheck.compatible) {
    blockers.push(...voltageCheck.reasons.filter((r) => !r.startsWith('NEC 240.87')));
  } else if (headroom.maxLegalPodKw < billingDemandKw) {
    const [spareStr, reqStr] = formatStrictLessKw(headroom.maxLegalPodKw, billingDemandKw, 1);
    blockers.push(
      params.skipProof
        ? 'NEC_SPARE_FAIL'
        : `NEC 220.87 legal spare (${spareStr} kW) < required ${reqStr} kW envelope peak wall draw.`,
    );
  }

  if (!params.skipProof) {
    warnings.push(...cliffs.warnings);
    if (voltageCheck.triggersNec24087ArcEnergy) {
      warnings.push(
        `NEC 240.87 Arc Energy Reduction required: pod continuous OCPD ${voltageCheck.requiredPodAmpsContinuous.toFixed(0)} A >= 1,200 A (provide maintenance switch / ZSI + IEEE 1584 arc-flash study).`,
      );
    }
    if (est.dobFilingKvaDiscrepancyNote) {
      warnings.push(est.dobFilingKvaDiscrepancyNote);
    }
    if (parcel.conedNws) {
      warnings.push(
        `ConEd NWS load-constrained network (${parcel.conedNet ?? 'NYC'}): high risk of Rule 9.2 vault reinforcement delay (95d modal / 222d P99 / 240d max tail).`,
      );
    } else if (parcel.conedLsrv) {
      warnings.push(
        `ConEd LSRV Tier-1 constrained network (${parcel.conedNet ?? 'NYC'}): verify street vault thermal reserve.`,
      );
    }
    if (parcel.utility === 'MUNI') {
      warnings.push(
        'Park Ridge Municipal Electric (MUNI) [MODELLED PROXY]: verify municipal substation capacity directly with Borough Engineer.',
      );
    }
    if (headroom.loadStudyDaysAdded > 0) {
      warnings.push(
        `No 12-mo 15-min utility IDR peak record (${parcel.peakProv}): statutory 30-day NEC 220.87(2) load study + 5d [MOD] PE report adds +${headroom.loadStudyDaysAdded} days.`,
      );
    }
  }

  let status: GateStatus = 'PASS';
  if (blockers.length > 0) {
    status = 'FAIL';
  } else if (
    parcel.conedNws ||
    cliffs.triggersRate2TodCliff ||
    headroom.maxLegalPodKw < billingDemandKw * 1.15
  ) {
    status = 'WARN';
  }

  return {
    estimatedServiceAmps: est.mainAmps,
    nominalVoltageV: est.nominalVoltageV,
    estimatedServiceKva: est.serviceKva,
    dobFilingKvaDiscrepancyNote: est.dobFilingKvaDiscrepancyNote,
    hostAvgKw: est.hostAvgKw,
    hostPeakKw: est.hostPeakKw,
    hostLoadFactor: est.hostLoadFactor,
    headroom,
    voltageCheck,
    tariff,
    stressTariff,
    cliffs,
    reliability,
    status,
    blockers,
    warnings,
  };
}
