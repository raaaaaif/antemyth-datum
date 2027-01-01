/**
 * Deterministic Legal, LL97 Carbon, DOB EPR / NJ UCC, Zoning, NYC CRT,
 * CapEx Sales Tax, NJ Loft Lien, Anti-Resale & Compliance Engine.
 * Models enacted NY/NJ statutory thresholds, municipal administrative rules, and project-finance shields.
 */

import { POD_POWER_FACTOR } from './electrical';
import {
  formatComplianceRegime,
  formatDisplayComparison,
  formatOccupancyContract,
  formatPowerBilling,
  formatTapTopology,
} from './formatters';
import { formatIntCommas } from './prng';
import type {
  ComplianceRegime,
  ElectricalTapTopology,
  GateStatus,
  Jurisdiction,
  Ll97Strategy,
  OccupancyContract,
  ParcelRecord,
  PodStackConfig,
  PowerBillingStructure,
  SourceProof,
  UtilityCode,
} from './types';

export const LL97_PENALTY_PER_TON_USD = 268.0;
export const LL97_GRID_COEFF_2024_T_PER_KWH = 0.000288962; // 0.288962 tCO2e / MWh
export const LL97_GRID_COEFF_2030_T_PER_KWH = 0.000145; // 0.145 tCO2e / MWh
export const TIER4_REC_PRICE_USD_MWH = 35.52; // NYSERDA Aug 2026 verified
export const NJ_SALES_TAX_RATE = 0.06625;
export const NJ_UEZ_ANNUAL_PURCHASE_CAP_USD = 100000;
export const NJ_UEZ_MAX_SAVINGS_USD_YR = 6625; // 6.625% * $100k per entity/yr (P.L. 2021, c. 197)
export const NY_SALES_TAX_RATE = 0.08875;
export const NYC_CRT_EFFECTIVE_RATE = 0.039; // 6% * 65%
export const NYC_CRT_THRESHOLD_USD = 250000;

/**
 * Canonical submarket space-rent benchmark ($/kW-mo IT) when baseRentUsdYr is not explicitly overridden.
 */
export function computeHostRentKwMo(
  parcel: Pick<ParcelRecord, 'jur' | 'submarket'>,
): number {
  if (parcel.jur === 'NJ') return 26;
  if (parcel.submarket === 'MN') return 58;
  if (parcel.submarket === 'BK' || parcel.submarket === 'QN') return 38;
  return 34;
}

/**
 * Resolves unified annual host space rent ($/yr) identically across Mode 1, Atlas Batch, Mode 2 Simulator, and Export Packet.
 */
export function resolveAnnualSpaceRentUsd(
  parcel: Pick<ParcelRecord, 'jur' | 'submarket'>,
  podItKw: number,
  stack?: Pick<PodStackConfig, 'baseRentUsdYr'>,
): number {
  return stack?.baseRentUsdYr ?? computeHostRentKwMo(parcel) * podItKw * 12;
}

/**
 * Runtime Manhattan south-of-96th-Street Commercial Rent Tax boundary predicate
 * incorporating the inclined (~29° tilted) Manhattan avenue grid centerline along 96th St
 * so Upper West Side parcels below 96th St (e.g. 137 W 89th St, BBL 1012200010) are accurately included
 * without modifying immutable parcels.json.
 */
export function isManhattanCrtZone(
  parcel: Pick<ParcelRecord, 'jur' | 'submarket' | 'lat' | 'lon' | 'crtZone'>,
): boolean {
  if (parcel.jur !== 'NYC') return false;
  if (parcel.submarket !== 'MN') return parcel.crtZone;
  // 96th Street Hudson-to-East-River centerline: W 96th @ Riverside (-73.9746, 40.7959) to E 96th @ FDR (-73.9422, 40.7824)
  const centerline96thLat = 40.7959 - 0.417 * (parcel.lon - -73.9746);
  return parcel.lat < centerline96thLat;
}

/**
 * NEC 215.2(A)(1) 125% continuous feeder OCPD apparent power rating (kVA) for NYC DOB EPR (1 RCNY § 4000-01).
 * A single 350–500 kW box is ~480–718 kVA (< 1,000 kVA LME-eligible), whereas an 820 kW 2-box cluster
 * is ~922 kVA operating / ~1,152 kVA continuous feeder OCPD rating (>= 1,000 kVA -> triggers DOB EPR).
 */
export function computePodInstallationKva(
  envelopePeakFacilityKw: number,
  podPowerFactor = POD_POWER_FACTOR,
): number {
  return (1.25 * envelopePeakFacilityKw) / podPowerFactor;
}

/**
 * Exact utility anti-resale statutory/tariff citation (zero PSE&G leak onto RECO, JCPL, or MUNI).
 */
export function getUtilityAntiResaleCitation(utility: UtilityCode): {
  readonly citation: string;
  readonly isModelledProxy: boolean;
  readonly verbatimExcerpt?: string;
} {
  switch (utility) {
    case 'CONED':
      return {
        citation:
          'ConEd P.S.C. No. 10 SC-9 Special Prov. (A)/(B) (Leaves 456–457) & Rider G (Prohibition on Resale of Electricity)',
        isModelledProxy: false,
      };
    case 'PSEG':
      return {
        citation:
          'PSE&G B.P.U.N.J. No. 17 Sheet 147 Special Prov. (c) ("Service under this rate schedule is not available for resale.")',
        isModelledProxy: false,
        verbatimExcerpt: 'Service under this rate schedule is not available for resale.',
      };
    case 'RECO':
      return {
        citation:
          'Rockland Electric B.P.U.N.J. Commercial General Provisions — Prohibition on Unauthorized Resale [MODELLED PROXY]',
        isModelledProxy: true,
      };
    case 'JCPL':
      return {
        citation:
          'JCP&L B.P.U.N.J. No. 13 Part III Standard Terms & Conditions — Prohibition on Unauthorized Resale [MODELLED PROXY]',
        isModelledProxy: true,
      };
    case 'MUNI':
      return {
        citation:
          'Borough of Park Ridge Municipal Electric Ordinance — Prohibition on Commercial Electricity Markup [MODELLED PROXY]',
        isModelledProxy: true,
      };
  }
}

export type EspmCategory =
  | 'NonRefrigeratedWarehouse'
  | 'SelfStorage'
  | 'DistributionCenter'
  | 'Manufacturing'
  | 'Office'
  | 'FinancialOffice'
  | 'DataCenter';

export const LL97_ESPM_FACTORS: Record<
  EspmCategory,
  { readonly y2024: number; readonly y2030: number }
> = {
  NonRefrigeratedWarehouse: { y2024: 0.00426, y2030: 0.000883187 },
  SelfStorage: { y2024: 0.00426, y2030: 0.00061183 },
  DistributionCenter: { y2024: 0.00574, y2030: 0.0009916 },
  Manufacturing: { y2024: 0.00758, y2030: 0.00141703 },
  Office: { y2024: 0.00758, y2030: 0.002690852 },
  FinancialOffice: { y2024: 0.00846, y2030: 0.003697004 },
  DataCenter: { y2024: 0.02381, y2030: 0.014791131 },
};

const ESPM_MAP_CACHE = new Map<string, EspmCategory>();

export function mapRawEspmType(raw: string | null): EspmCategory {
  if (!raw) return 'NonRefrigeratedWarehouse';
  const hit = ESPM_MAP_CACHE.get(raw);
  if (hit) return hit;
  const s = raw.toLowerCase();
  let mapped: EspmCategory = 'NonRefrigeratedWarehouse';
  if (s.includes('data center')) mapped = 'DataCenter';
  else if (s.includes('financial')) mapped = 'FinancialOffice';
  else if (s.includes('office')) mapped = 'Office';
  else if (s.includes('self-storage') || s.includes('self storage')) mapped = 'SelfStorage';
  else if (s.includes('distribution')) mapped = 'DistributionCenter';
  else if (s.includes('manufacturing') || s.includes('industrial')) mapped = 'Manufacturing';
  if (ESPM_MAP_CACHE.size < 256) ESPM_MAP_CACHE.set(raw, mapped);
  return mapped;
}

/**
 * Immutable positional scalar LL97 2024 & 2030 effective annual cost + gate status calculator
 * (100% algebraically identical to computeLl97Exposure; returns an independent immutable result object per call).
 */
export function computeFastLl97Scalar(
  jur: Jurisdiction,
  buildingGsf: number,
  sameLotGsf: number,
  espmType: string | null,
  baselineTco2e: number | null,
  ownerHasDecarbPlan: boolean,
  boxWallKw: number,
  loadFactor: number,
  boxFootprintSf: number,
  strategy: Ll97Strategy,
): {
  readonly covered: boolean;
  readonly gateStatus: GateStatus;
  readonly cost2024Usd: number;
  readonly cost2030Usd: number;
  readonly failReason: string | null;
} {
  if (jur === 'NJ' || (buildingGsf <= 25000 && sameLotGsf <= 50000)) {
    return FAST_LL97_EXEMPT;
  }

  const espm = mapRawEspmType(espmType);
  const hostFactor = LL97_ESPM_FACTORS[espm];
  const dcFactor = LL97_ESPM_FACTORS.DataCenter;
  const hostAreaMinusBox = Math.max(0, buildingGsf - boxFootprintSf);

  const capWithoutBox2024 = buildingGsf * hostFactor.y2024;
  const capWithBox2024 =
    hostAreaMinusBox * hostFactor.y2024 + boxFootprintSf * dcFactor.y2024;
  const capWithoutBox2030 = buildingGsf * hostFactor.y2030;
  const capWithBox2030 =
    hostAreaMinusBox * hostFactor.y2030 + boxFootprintSf * dcFactor.y2030;

  const boxMwhYr = boxWallKw * 8.76 * loadFactor;
  const boxEmissions2024 = boxMwhYr * (LL97_GRID_COEFF_2024_T_PER_KWH * 1000);
  const boxEmissions2030 = boxMwhYr * (LL97_GRID_COEFF_2030_T_PER_KWH * 1000);
  const baseline = baselineTco2e ?? capWithoutBox2024 * 0.55;

  const inc2024 = Math.max(
    0,
    Math.max(0, baseline + boxEmissions2024 - capWithBox2024) -
      Math.max(0, baseline - capWithoutBox2024),
  );
  const inc2030 = Math.max(
    0,
    Math.max(0, baseline + boxEmissions2030 - capWithBox2030) -
      Math.max(0, baseline - capWithoutBox2030),
  );

  const raw2024 = inc2024 * LL97_PENALTY_PER_TON_USD;
  const raw2030 = inc2030 * LL97_PENALTY_PER_TON_USD;
  const recBlocked =
    strategy === 'tier4_rec' && ownerHasDecarbPlan && inc2024 > 0;

  let cost2024Usd = raw2024;
  let cost2030Usd = raw2030;
  if (strategy === 'tier4_rec') {
    if (!recBlocked) {
      cost2024Usd = Math.min(
        raw2024,
        (inc2024 / (LL97_GRID_COEFF_2024_T_PER_KWH * 1000)) * TIER4_REC_PRICE_USD_MWH,
      );
    }
    cost2030Usd = Math.min(
      raw2030,
      (inc2030 / (LL97_GRID_COEFF_2030_T_PER_KWH * 1000)) * TIER4_REC_PRICE_USD_MWH,
    );
  }

  let gateStatus: GateStatus;
  let failReason: string | null = null;
  if (inc2024 === 0 && inc2030 === 0) {
    gateStatus = 'PASS';
  } else if (recBlocked) {
    gateStatus = 'FAIL';
    failReason = '1 RCNY § 103-14 (2024–2029 GFE Decarbonization Plan REC Prohibition)';
  } else if (strategy === 'unshielded') {
    gateStatus = 'FAIL';
    failReason = 'NYC Admin. Code § 28-320.6 & 1 RCNY § 103-14 (Unshielded LL97 Penalty)';
  } else {
    gateStatus = 'WARN';
  }

  return {
    covered: true,
    gateStatus,
    cost2024Usd,
    cost2030Usd,
    failReason,
  };
}

export function computeFastLl97Summary(params: {
  readonly jur: Jurisdiction;
  readonly buildingGsf: number;
  readonly sameLotGsf: number;
  readonly espmType: string | null;
  readonly baselineTco2e: number | null;
  readonly ownerHasDecarbPlan: boolean;
  readonly boxWallKw: number;
  readonly loadFactor: number;
  readonly boxFootprintSf: number;
  readonly strategy: Ll97Strategy;
}): {
  readonly covered: boolean;
  readonly gateStatus: GateStatus;
  readonly cost2024Usd: number;
  readonly cost2030Usd: number;
  readonly failReason: string | null;
} {
  return computeFastLl97Scalar(
    params.jur,
    params.buildingGsf,
    params.sameLotGsf,
    params.espmType,
    params.baselineTco2e,
    params.ownerHasDecarbPlan,
    params.boxWallKw,
    params.loadFactor,
    params.boxFootprintSf,
    params.strategy,
  );
}

const FAST_LL97_EXEMPT: {
  readonly covered: boolean;
  readonly gateStatus: GateStatus;
  readonly cost2024Usd: number;
  readonly cost2030Usd: number;
  readonly failReason: string | null;
} = Object.freeze({
  covered: false,
  gateStatus: 'PASS' as GateStatus,
  cost2024Usd: 0,
  cost2030Usd: 0,
  failReason: null,
});

export interface Ll97Input {
  readonly jur: Jurisdiction;
  readonly buildingGsf: number;
  readonly sameLotTotalGsf?: number;
  readonly espmCategory?: EspmCategory;
  readonly baselineTco2e?: number;
  readonly ownerHasDecarbPlan?: boolean;
  readonly boxWallKw: number;
  readonly loadFactor: number;
  readonly boxFootprintSf?: number; // default 70 sq ft (10x7) * boxCount
  readonly tier4RecPriceMwh?: number; // default $35.52/MWh
  readonly strategy?: Ll97Strategy;
  readonly skipProof?: boolean;
}

const BATCH_OMITTED_LEGAL_PROOF: SourceProof = {
  id: 'legal-batch-omitted',
  metric: 'Batch Gate Audit',
  formula: '',
  substitutedInputs: '',
  resultFormatted: '',
  provenanceTier: 'STAT',
  citation: '1 RCNY § 103-14 / 1 RCNY § 4000-01 / N.J.A.C. 5:23-2.16(a)',
  statutoryBasis: 'Batch gate compliance evaluation.',
};

export interface Ll97Result {
  readonly statusCode: 'EXEMPT_NJ' | 'EXEMPT_NYC_SMALL' | 'COVERED_ARTICLE_320';
  readonly gateStatus: GateStatus;
  readonly boxFootprintSf: number;
  readonly boxMwhYr: number;
  readonly capWithoutBox2024: number;
  readonly capWithBox2024: number;
  readonly netCapAdded2024: number;
  readonly capWithoutBox2030: number;
  readonly capWithBox2030: number;
  readonly netCapAdded2030: number;
  readonly boxEmissions2024Tco2e: number;
  readonly boxEmissions2030Tco2e: number;
  readonly rawBoxPenalty2024Usd: number;
  readonly rawBoxPenalty2030Usd: number;
  readonly incrementalOverage2024Tco2e: number;
  readonly incrementalOverage2030Tco2e: number;
  readonly incrementalRawPenalty2024Usd: number;
  readonly incrementalRawPenalty2030Usd: number;
  readonly recBlockedByDecarbPlan: boolean;
  readonly grossBoxTier4RecCost2024Usd: number;
  readonly tier4RecCost2024Usd: number;
  readonly tier4RecCost2030Usd: number;
  readonly effectiveAnnualCost2024Usd: number;
  readonly effectiveAnnualCost2030Usd: number;
  readonly beneficialElectrificationCreditTco2e: 0;
  readonly violatedStatute: string | null;
  readonly warnings: readonly string[];
  readonly proof: SourceProof;
}

/**
 * Exact 1 RCNY § 103-14 LL97 area-weighted cap & penalty calculator.
 * - 70 sf DC inside 100k sf warehouse adds +1.37 tCO2e net cap (140 sf 2-box adds +2.74 tCO2e)
 * - May 1, 2025 GFE Decarbonization Plan REC prohibition applies strictly to 2024–2029 (1 RCNY § 103-14(e)),
 *   and never penalizes buildings with zero 2024–2029 overage.
 */
export function computeLl97Exposure(input: Ll97Input): Ll97Result {
  const boxFootprintSf = input.boxFootprintSf ?? 70;
  const sameLotGsf = input.sameLotTotalGsf ?? input.buildingGsf;
  const recPriceMwh = input.tier4RecPriceMwh ?? TIER4_REC_PRICE_USD_MWH;
  const espm = input.espmCategory ?? 'NonRefrigeratedWarehouse';
  const boxMwhYr = input.boxWallKw * 8.76 * input.loadFactor;
  const ownerHasDecarbPlan = input.ownerHasDecarbPlan ?? false;
  const strategy = input.strategy ?? 'tier4_rec';

  if (input.jur === 'NJ') {
    return {
      statusCode: 'EXEMPT_NJ',
      gateStatus: 'PASS',
      boxFootprintSf,
      boxMwhYr,
      capWithoutBox2024: 0,
      capWithBox2024: 0,
      netCapAdded2024: 0,
      capWithoutBox2030: 0,
      capWithBox2030: 0,
      netCapAdded2030: 0,
      boxEmissions2024Tco2e: 0,
      boxEmissions2030Tco2e: 0,
      rawBoxPenalty2024Usd: 0,
      rawBoxPenalty2030Usd: 0,
      incrementalOverage2024Tco2e: 0,
      incrementalOverage2030Tco2e: 0,
      incrementalRawPenalty2024Usd: 0,
      incrementalRawPenalty2030Usd: 0,
      recBlockedByDecarbPlan: false,
      grossBoxTier4RecCost2024Usd: 0,
      tier4RecCost2024Usd: 0,
      tier4RecCost2030Usd: 0,
      effectiveAnnualCost2024Usd: 0,
      effectiveAnnualCost2030Usd: 0,
      beneficialElectrificationCreditTco2e: 0,
      violatedStatute: null,
      warnings: [],
      proof: input.skipProof
        ? BATCH_OMITTED_LEGAL_PROOF
        : {
            id: 'legal-ll97-nj',
            metric: 'Building Carbon Cap (LL97 Equivalent)',
            formula: 'Jurisdiction === NJ -> $0/yr carbon cap (Class 4B industrial also exempt from NJBPU benchmarking)',
            substitutedInputs: `Jur=NJ, GSF=${formatIntCommas(input.buildingGsf)} sf`,
            resultFormatted: '$0 / yr (EXEMPT — Northern NJ PJM)',
            provenanceTier: 'STAT',
            citation: 'NJ Clean Energy Act P.L. 2018, c. 17 (N.J.S.A. 48:3-87.9) — Zero carbon cap; Class 4B exempt',
            statutoryBasis:
              'New Jersey imposes zero building-level carbon emissions caps or civil penalties under P.L. 2018, c. 17; Class 4B industrial buildings are further exempt from NJBPU energy benchmarking.',
          },
    };
  }

  if (input.buildingGsf <= 25000 && sameLotGsf <= 50000) {
    return {
      statusCode: 'EXEMPT_NYC_SMALL',
      gateStatus: 'PASS',
      boxFootprintSf,
      boxMwhYr,
      capWithoutBox2024: 0,
      capWithBox2024: 0,
      netCapAdded2024: 0,
      capWithoutBox2030: 0,
      capWithBox2030: 0,
      netCapAdded2030: 0,
      boxEmissions2024Tco2e: 0,
      boxEmissions2030Tco2e: 0,
      rawBoxPenalty2024Usd: 0,
      rawBoxPenalty2030Usd: 0,
      incrementalOverage2024Tco2e: 0,
      incrementalOverage2030Tco2e: 0,
      incrementalRawPenalty2024Usd: 0,
      incrementalRawPenalty2030Usd: 0,
      recBlockedByDecarbPlan: false,
      grossBoxTier4RecCost2024Usd: 0,
      tier4RecCost2024Usd: 0,
      tier4RecCost2030Usd: 0,
      effectiveAnnualCost2024Usd: 0,
      effectiveAnnualCost2030Usd: 0,
      beneficialElectrificationCreditTco2e: 0,
      violatedStatute: null,
      warnings: [],
      proof: input.skipProof
        ? BATCH_OMITTED_LEGAL_PROOF
        : {
            id: 'legal-ll97-nyc-small',
            metric: 'NYC Local Law 97 Small-Building Exemption',
            formula: 'building_gsf <= 25,000 AND same_lot_gsf <= 50,000 -> EXEMPT ($0/yr)',
            substitutedInputs: `Jur=NYC, building_gsf=${formatIntCommas(input.buildingGsf)} sf, same_lot_gsf=${formatIntCommas(sameLotGsf)} sf`,
            resultFormatted: '$0 / yr (EXEMPT — NYC Standalone <= 25,000 GSF)',
            provenanceTier: 'STAT',
            citation: 'NYC Admin. Code § 28-320.1 (Article 320 Covered Building Definition)',
            statutoryBasis:
              'Under NYC Admin. Code § 28-320.1, standalone buildings <= 25,000 DOF gross square feet (not aggregated on a >50,000 gsf tax lot or condominium board) are statutorily exempt from Article 320 emissions limits.',
          },
    };
  }

  const hostFactor = LL97_ESPM_FACTORS[espm];
  const dcFactor = LL97_ESPM_FACTORS.DataCenter;
  const hostAreaMinusBox = Math.max(0, input.buildingGsf - boxFootprintSf);

  const capWithoutBox2024 = input.buildingGsf * hostFactor.y2024;
  const capWithBox2024 =
    hostAreaMinusBox * hostFactor.y2024 + boxFootprintSf * dcFactor.y2024;
  const netCapAdded2024 = capWithBox2024 - capWithoutBox2024;

  const capWithoutBox2030 = input.buildingGsf * hostFactor.y2030;
  const capWithBox2030 =
    hostAreaMinusBox * hostFactor.y2030 + boxFootprintSf * dcFactor.y2030;
  const netCapAdded2030 = capWithBox2030 - capWithoutBox2030;

  const boxEmissions2024Tco2e = boxMwhYr * (LL97_GRID_COEFF_2024_T_PER_KWH * 1000);
  const boxEmissions2030Tco2e = boxMwhYr * (LL97_GRID_COEFF_2030_T_PER_KWH * 1000);

  const rawBoxPenalty2024Usd = boxEmissions2024Tco2e * LL97_PENALTY_PER_TON_USD;
  const rawBoxPenalty2030Usd = boxEmissions2030Tco2e * LL97_PENALTY_PER_TON_USD;

  const baselineTco2e = input.baselineTco2e ?? capWithoutBox2024 * 0.55;

  const incrementalOverage2024Tco2e = Math.max(
    0,
    Math.max(0, baselineTco2e + boxEmissions2024Tco2e - capWithBox2024) -
      Math.max(0, baselineTco2e - capWithoutBox2024),
  );
  const incrementalOverage2030Tco2e = Math.max(
    0,
    Math.max(0, baselineTco2e + boxEmissions2030Tco2e - capWithBox2030) -
      Math.max(0, baselineTco2e - capWithoutBox2030),
  );

  const incrementalRawPenalty2024Usd =
    incrementalOverage2024Tco2e * LL97_PENALTY_PER_TON_USD;
  const incrementalRawPenalty2030Usd =
    incrementalOverage2030Tco2e * LL97_PENALTY_PER_TON_USD;

  const recMwh2024 =
    incrementalOverage2024Tco2e / (LL97_GRID_COEFF_2024_T_PER_KWH * 1000);
  const recMwh2030 =
    incrementalOverage2030Tco2e / (LL97_GRID_COEFF_2030_T_PER_KWH * 1000);
  const grossBoxTier4RecCost2024Usd = boxMwhYr * recPriceMwh;
  const tier4RecCost2024Usd = recMwh2024 * recPriceMwh;
  const tier4RecCost2030Usd = recMwh2030 * recPriceMwh;

  // May 1, 2025 GFE Decarbonization Plan REC lockout applies strictly to 2024–2029 when strategy === 'tier4_rec' and 2024–2029 overage > 0
  const recBlockedByDecarbPlan =
    strategy === 'tier4_rec' && ownerHasDecarbPlan && incrementalOverage2024Tco2e > 0;

  let effectiveAnnualCost2024Usd = incrementalRawPenalty2024Usd;
  let effectiveAnnualCost2030Usd = incrementalRawPenalty2030Usd;
  if (strategy === 'tier4_rec') {
    if (!recBlockedByDecarbPlan) {
      effectiveAnnualCost2024Usd = Math.min(
        incrementalRawPenalty2024Usd,
        tier4RecCost2024Usd,
      );
    }
    // 2030–2034 retains Tier 4 REC eligibility (GFE Decarbonization Plan lockout governs 2024–2029 targets only)
    effectiveAnnualCost2030Usd = Math.min(
      incrementalRawPenalty2030Usd,
      tier4RecCost2030Usd,
    );
  }

  const warnings: string[] = [];
  let violatedStatute: string | null = null;
  let gateStatus: GateStatus;

  if (
    incrementalOverage2024Tco2e === 0 &&
    incrementalOverage2030Tco2e === 0
  ) {
    gateStatus = 'PASS';
  } else if (recBlockedByDecarbPlan) {
    warnings.push(
      '1 RCNY § 103-14 REC Lockout (2024–2029): Host filed a May 1, 2025 GFE Decarbonization Plan — legally BARRED from purchasing Tier 4 RECs for 2024–2029 compliance; full $268/tCO2e penalty applies in 2024–2029 (2030–2034 retains Tier 4 REC eligibility).',
    );
    gateStatus = 'FAIL';
    violatedStatute = '1 RCNY § 103-14 (2024–2029 GFE Decarbonization Plan REC Prohibition)';
  } else if (strategy === 'unshielded') {
    if (!input.skipProof) {
      warnings.push(
        `Unshielded LL97 Trap: Host building faces $${formatIntCommas(incrementalRawPenalty2024Usd)}/yr (2024–29) and $${formatIntCommas(incrementalRawPenalty2030Usd)}/yr (2030–34) whole-building penalty with zero tenant carve-out.`,
      );
    }
    gateStatus = 'FAIL';
    violatedStatute = 'NYC Admin. Code § 28-320.6 & 1 RCNY § 103-14 (Unshielded LL97 Penalty)';
  } else {
    gateStatus = 'WARN';
    if (!input.skipProof && (effectiveAnnualCost2024Usd > 220000 || effectiveAnnualCost2030Usd > 140000)) {
      warnings.push(
        `Severe LL97 Carbon Drag: ${boxFootprintSf} sf DC adds only +${netCapAdded2024.toFixed(2)} tCO2e cap while pod adds +${boxEmissions2024Tco2e.toFixed(1)} tCO2e/yr ($${formatIntCommas(effectiveAnnualCost2024Usd)}/yr effective).`,
      );
    }
  }

  const baselineTag =
    input.baselineTco2e === undefined
      ? '[MOD 55% cap proxy — no LL84 GHG record]'
      : '[REC LL84]';
  const proof: SourceProof = input.skipProof
    ? BATCH_OMITTED_LEGAL_PROOF
    : {
        id: 'legal-ll97-area-weight',
        metric: '1 RCNY § 103-14 Area-Weighted LL97 Exposure',
        formula: `Cap_with = (GSF - ${boxFootprintSf})*f_host + ${boxFootprintSf}*f_DC; ΔOverage = max(0, E_base + E_box - Cap_with) - max(0, E_base - Cap_without); Penalty = ΔOverage * $268/t (or Tier 4 REC @ $35.52/MWh)`,
        substitutedInputs: `GSF=${formatIntCommas(input.buildingGsf)} sf (${espm}), Footprint=${boxFootprintSf} sf, E_base=${baselineTco2e.toFixed(1)} t ${baselineTag} vs Cap_without=${capWithoutBox2024.toFixed(1)} t, Box=${input.boxWallKw.toFixed(0)} kW @ ${(input.loadFactor * 100).toFixed(0)}% LF (${boxMwhYr.toFixed(0)} MWh/yr, +${boxEmissions2024Tco2e.toFixed(1)} t vs +${netCapAdded2024.toFixed(2)} t cap) -> ΔOverage_2024=${incrementalOverage2024Tco2e.toFixed(1)} t`,
        resultFormatted: `2024–29: $${formatIntCommas(effectiveAnnualCost2024Usd)}/yr (Incremental Raw $${formatIntCommas(incrementalRawPenalty2024Usd)}; Gross Pod $${formatIntCommas(rawBoxPenalty2024Usd)}) · 2030–34: $${formatIntCommas(effectiveAnnualCost2030Usd)}/yr`,
        provenanceTier: input.baselineTco2e === undefined ? 'MOD' : 'STAT',
        citation: 'NYC Admin. Code §§ 28-320.1, 28-320.6; 1 RCNY § 103-14; NYSERDA Aug 2026 Tier 4 REC ($35.52/MWh)',
        statutoryBasis:
          '1 RCNY § 103-14 area-weights building emissions limits strictly by ESPM gross floor area; incremental pod liability equals post-pod overage minus any pre-existing host building overage; owners electing the May 1, 2025 Good Faith Efforts Decarbonization Plan pathway are barred from using RECs to satisfy 2024–2029 compliance targets.',
      };

  return {
    statusCode: 'COVERED_ARTICLE_320',
    gateStatus,
    boxFootprintSf,
    boxMwhYr,
    capWithoutBox2024,
    capWithBox2024,
    netCapAdded2024,
    capWithoutBox2030,
    capWithBox2030,
    netCapAdded2030,
    boxEmissions2024Tco2e,
    boxEmissions2030Tco2e,
    rawBoxPenalty2024Usd,
    rawBoxPenalty2030Usd,
    incrementalOverage2024Tco2e,
    incrementalOverage2030Tco2e,
    incrementalRawPenalty2024Usd,
    incrementalRawPenalty2030Usd,
    recBlockedByDecarbPlan,
    grossBoxTier4RecCost2024Usd,
    tier4RecCost2024Usd,
    tier4RecCost2030Usd,
    effectiveAnnualCost2024Usd,
    effectiveAnnualCost2030Usd,
    beneficialElectrificationCreditTco2e: 0,
    violatedStatute,
    warnings,
    proof,
  };
}

export interface PermittingClockResult {
  readonly jur: Jurisdiction;
  readonly triggersDobEpr: boolean;
  readonly triggerReason: string;
  readonly peSealRequired: boolean;
  readonly eprFeeUsd: number;
  readonly statutoryClockBusinessDays: number | null;
  readonly minCalendarDays: number;
  readonly modalCalendarDays: number;
  readonly maxCalendarDays: number;
  readonly status: GateStatus;
  readonly citation: string;
  readonly proof: SourceProof;
}

/**
 * Evaluates NYC 1 RCNY § 4000-01 DOB EPR triggers:
 *   1. New installation >= 1,000 kVA (using 125% NEC 215.2(A)(1) continuous feeder OCPD rating)
 *   2. Addition to an existing < 1,000 kVA installation crossing >= 1,000 kVA cumulative capacity
 *   3. Modification to an existing >= 1,000 kVA service at or upstream of the 2nd-level OCPD
 *   4. High-tension > 600V
 * vs NJ N.J.A.C. 5:23-2.16(a) 20-business-day statutory permit clock.
 */
export function evaluatePermittingClock(params: {
  readonly jur: Jurisdiction;
  readonly podKva: number;
  readonly hostServiceKva: number;
  readonly existingLoadKva?: number;
  readonly tapTopology: ElectricalTapTopology;
  readonly isHighTension?: boolean;
  readonly skipProof?: boolean;
}): PermittingClockResult {
  if (params.jur === 'NJ') {
    return {
      jur: 'NJ',
      triggersDobEpr: false,
      triggerReason:
        'NJ Uniform Construction Code: local subcode electrical review capped at 20 business days (no NYC EPR board).',
      peSealRequired: true,
      eprFeeUsd: 0,
      statutoryClockBusinessDays: 20,
      minCalendarDays: 14,
      modalCalendarDays: 24,
      maxCalendarDays: 28,
      status: 'PASS',
      citation: 'N.J.A.C. 5:23-2.16(a) & 5:23-3.16 (NJ UCC 20-Business-Day Statutory Clock)',
      proof: params.skipProof
        ? BATCH_OMITTED_LEGAL_PROOF
        : {
            id: 'legal-permit-nj-ucc',
            metric: 'NJ UCC Electrical Permit Clock',
            formula: 'Statutory max review = 20 business days (~28 cal days); zero EPR >= 1,000 kVA cliff',
            substitutedInputs: `Jur=NJ, Pod=${params.podKva.toFixed(0)} kVA, Host=${params.hostServiceKva.toFixed(0)} kVA`,
            resultFormatted: 'PASS (<= 20 business days / ~24 cal days modal)',
            provenanceTier: 'STAT',
            citation: 'N.J.A.C. 5:23-2.16(a) & 5:23-3.16 (2023 NEC)',
            statutoryBasis:
              'Under N.J.A.C. 5:23-2.16(a), local NJ construction and electrical subcode officials must approve or deny a complete permit application within 20 business days, with no 1,000 kVA state EPR board.',
          },
    };
  }

  const triggersByPodSize = params.podKva >= 1000;
  const triggersByCumulativeCrossing =
    params.existingLoadKva !== undefined &&
    params.existingLoadKva < 1000 &&
    params.existingLoadKva + params.podKva >= 1000 &&
    !(params.hostServiceKva >= 1000 && params.tapTopology === 'downstream_2nd_ocpd' && params.podKva < 1000);
  const triggersBySecondOcpd =
    params.hostServiceKva >= 1000 && params.tapTopology === 'upstream_2nd_ocpd';
  const triggersByVoltage = params.isHighTension === true;
  const triggersDobEpr =
    triggersByPodSize ||
    triggersByCumulativeCrossing ||
    triggersBySecondOcpd ||
    triggersByVoltage;

  if (triggersDobEpr) {
    let triggerReason = 'MANDATORY NYC DOB EPR — zero work prior to PE-sealed approval ($650 fee, 6–14+ wks).';
    if (!params.skipProof) {
      const reasons: string[] = [];
      if (triggersByPodSize) {
        const [pKvaStr, limKvaStr] = formatDisplayComparison(params.podKva, '>=', 1000, 0);
        reasons.push(`pod feeder rating ${pKvaStr} kVA >= ${Number(limKvaStr).toLocaleString('en-US')} kVA`);
      }
      if (triggersByCumulativeCrossing && params.existingLoadKva !== undefined) {
        const cumKva = params.existingLoadKva + params.podKva;
        const [cumStr, limStr] = formatDisplayComparison(cumKva, '>=', 1000, 0);
        reasons.push(
          `cumulative load ${params.existingLoadKva.toFixed(0)} + ${params.podKva.toFixed(0)} = ${cumStr} kVA crosses ${Number(limStr).toLocaleString('en-US')} kVA threshold`,
        );
      }
      if (triggersBySecondOcpd) {
        const [hKvaStr] = formatDisplayComparison(params.hostServiceKva, '>=', 1000, 0);
        reasons.push(
          `host service ${hKvaStr} kVA >= 1,000 kVA tapped at/upstream of 2nd-level OCPD`,
        );
      }
      if (triggersByVoltage) reasons.push('high-tension service > 600V');
      triggerReason = `MANDATORY NYC DOB EPR (${reasons.join('; ')}) — zero work prior to PE-sealed approval ($650 fee, 6–14+ wks).`;
    }

    return {
      jur: 'NYC',
      triggersDobEpr: true,
      triggerReason,
      peSealRequired: true,
      eprFeeUsd: 650,
      statutoryClockBusinessDays: null,
      minCalendarDays: 42,
      modalCalendarDays: 55,
      maxCalendarDays: 98,
      status: 'WARN',
      citation: '1 RCNY § 4000-01 & 2025 NYC Electrical Code (LL 128/2024, eff. Dec 21, 2025)',
      proof: params.skipProof
        ? BATCH_OMITTED_LEGAL_PROOF
        : {
            id: 'legal-permit-nyc-epr',
            metric: 'NYC DOB Electrical Plan Review (EPR)',
            formula:
              'Trigger = (podKva >= 1000) OR (existKva < 1000 AND existKva + podKva >= 1000 on <1000 kVA service) OR (hostKva >= 1000 AND tap <= 2nd-level OCPD) OR (V > 600V)',
            substitutedInputs: `Pod=${params.podKva.toFixed(0)} kVA${params.existingLoadKva !== undefined ? `, Existing=${params.existingLoadKva.toFixed(0)} kVA` : ''}, Host=${params.hostServiceKva.toFixed(0)} kVA, Tap=${formatTapTopology(params.tapTopology)}`,
            resultFormatted: 'EPR TRIGGERED (+55d modal / 6–14+ wks; $650 fee; zero work prior)',
            provenanceTier: 'STAT',
            citation: '1 RCNY § 4000-01; 2025 NYC Electrical Code (LL 128/2024)',
            statutoryBasis:
              '1 RCNY § 4000-01 requires PE/RA-sealed DOB Electrical Plan Review approval prior to commencing work for any >=1,000 kVA installation, any addition bringing an <1,000 kVA installation to >=1,000 kVA, any modification to an existing >=1,000 kVA installation up to and including the 2nd-level OCPD, or >600V.',
          },
    };
  }

  return {
    jur: 'NYC',
    triggersDobEpr: false,
    triggerReason: params.skipProof
      ? 'NYC LME Fast-Track'
      : params.hostServiceKva < 1000
        ? `NYC LME Fast-Track: service ${formatDisplayComparison(params.hostServiceKva, '<', 1000, 0)[0]} kVA < 1,000 kVA and pod ${formatDisplayComparison(params.podKva, '<', 1000, 0)[0]} kVA < 1,000 kVA (DOB NOW LME filing, 2–4 wks).`
        : 'NYC LME Fast-Track: tap downstream of 2nd-level OCPD with zero equipment-room clearance changes (3–5 wks; verify original EPR record).',
    peSealRequired: false,
    eprFeeUsd: 0,
    statutoryClockBusinessDays: null,
    minCalendarDays: 14,
    modalCalendarDays: 24,
    maxCalendarDays: 35,
    status: 'PASS',
    citation: '2025 NYC Electrical Code (LL 128/2024) & 1 RCNY § 4000-01 Non-EPR LME Path',
    proof: params.skipProof
      ? BATCH_OMITTED_LEGAL_PROOF
      : {
          id: 'legal-permit-nyc-lme',
          metric: 'NYC DOB NOW LME Electrical Permit',
          formula: 'podKva < 1000 AND (hostKva < 1000 without >=1000 kVA crossing OR tap downstream of 2nd-level OCPD)',
          substitutedInputs: `Pod=${params.podKva.toFixed(0)} kVA, Host=${params.hostServiceKva.toFixed(0)} kVA, Tap=${formatTapTopology(params.tapTopology)}`,
          resultFormatted: 'PASS (EPR Bypassed · 2–5 wks LME filing)',
          provenanceTier: 'STAT',
          citation: '1 RCNY § 4000-01 Non-EPR Pathway',
          statutoryBasis:
            'Work <1,000 kVA (<=600V) or strictly downstream of the second-level OCPD on an existing >=1,000 kVA service without clearance changes files via DOB NOW Licensed Master Electrician without EPR pre-approval.',
        },
  };
}

export interface ZoningGateResult {
  readonly status: GateStatus;
  readonly districtClass: string;
  readonly citation: string;
  readonly note: string;
}

const NYC_ZONING_STATUS_CACHE = new Map<string, GateStatus>();

/**
 * Zero-allocation zoning status predicate (100% identical to evaluateZoningGate(parcel).status).
 */
export function evaluateZoningStatusFast(
  parcel: Pick<ParcelRecord, 'jur' | 'zoning'>,
): GateStatus {
  if (parcel.jur === 'NJ') return 'PASS';
  const hit = NYC_ZONING_STATUS_CACHE.get(parcel.zoning);
  if (hit) return hit;
  const z = parcel.zoning.toUpperCase().trim();
  let res: GateStatus = 'FAIL';
  if (z.startsWith('M1') || z.startsWith('M2') || z.startsWith('M3')) {
    res = 'PASS';
  } else if (
    z.startsWith('C4') ||
    z.startsWith('C5') ||
    z.startsWith('C6') ||
    z.startsWith('C7') ||
    z.startsWith('C8')
  ) {
    res = 'WARN';
  }
  if (NYC_ZONING_STATUS_CACHE.size < 256) NYC_ZONING_STATUS_CACHE.set(parcel.zoning, res);
  return res;
}

/**
 * Evaluates NYC ZR §§ 42-191 / 32-193(b) / 12-10 and NJ NJSEA N.J.A.C. 19:4 / MLUL N.J.S.A. 40:55D.
 */
export function evaluateZoningGate(
  parcel: Pick<ParcelRecord, 'jur' | 'zoning' | 'njseaFlag'>,
): ZoningGateResult {
  if (parcel.jur === 'NJ') {
    if (parcel.njseaFlag) {
      return {
        status: 'PASS',
        districtClass: 'NJSEA Meadowlands District',
        citation: 'N.J.A.C. 19:4 (NJSEA Hackensack Meadowlands District Zoning)',
        note: 'Inside NJSEA Meadowlands District (LI-A/LI-B/I-A/I-B): state NJSEA zoning supersedes local municipal anti-data-center ordinances.',
      };
    }
    return {
      status: 'PASS',
      districtClass: 'NJ Class 4B Industrial (MLUL) [MODELLED SCREEN]',
      citation: 'N.J.S.A. 40:55D (NJ Municipal Land Use Law)',
      note: '[MODELLED CLASS 4B INDUSTRIAL SCREEN — VERIFY LOCAL MUNICIPAL ZONING ORDINANCE & ABSENCE OF LOCAL DATA-CENTER MORATORIUM UNDER N.J.S.A. 40:55D PRE-CLOSE; zero diesel genset avoids NJDEP air permits].',
    };
  }

  const z = parcel.zoning.toUpperCase().trim();
  if (z.startsWith('M1') || z.startsWith('M2') || z.startsWith('M3')) {
    return {
      status: 'PASS',
      districtClass: `NYC Manufacturing (${z})`,
      citation: 'NYC ZR § 42-191 (City of Yes 2024 — Use Group IX(A) As-of-Right)',
      note: `Permitted as-of-right as Principal Use Group IX(A) in ${z}; no floor-area cap (completely enclosed in M1/M2).`,
    };
  }
  if (
    z.startsWith('C4') ||
    z.startsWith('C5') ||
    z.startsWith('C6') ||
    z.startsWith('C7') ||
    z.startsWith('C8')
  ) {
    return {
      status: 'WARN',
      districtClass: `NYC Commercial (${z})`,
      citation: 'NYC ZR §§ 32-191 & 32-193(b) (Use Group IX(A), <=5,000 sf ground floor)',
      note: `Conditional pass in ${z}: pod footprint clears 5,000 sf ground-floor cap; verify building C of O (§ 28-118.3.2) and cannot claim ZR § 12-10 accessory status.`,
    };
  }
  return {
    status: 'FAIL',
    districtClass: `NYC Restricted/Residential (${z || 'UNKNOWN'})`,
    citation: 'NYC ZR § 12-10 (Accessory Use 3-Prong Failure)',
    note: `FAIL in ${z || 'R'}: third-party AI inference pod serving remote external customers fails Prongs 2 & 3 of ZR § 12-10 accessory use and is barred in Residential districts.`,
  };
}

export interface CrtTaxResult {
  readonly taxableBaseRentUsdYr: number;
  readonly annualCrtUsd: number;
  readonly powerExcludedBySeparateMetering: boolean;
  readonly citation: string;
  readonly note: string;
}

/**
 * NYC Commercial Rent Tax (NYC Admin. Code § 11-701(6) & 19 RCNY § 7-01).
 */
export function computeCrtLiability(params: {
  readonly jur: Jurisdiction;
  readonly crtZone: boolean;
  readonly occupancy: OccupancyContract;
  readonly baseSpaceRentUsdYr: number;
  readonly annualPowerReimbUsdYr: number;
  readonly powerBilling: PowerBillingStructure;
}): CrtTaxResult {
  if (params.jur !== 'NYC' || !params.crtZone) {
    return {
      taxableBaseRentUsdYr: 0,
      annualCrtUsd: 0,
      powerExcludedBySeparateMetering: params.powerBilling === 'cost_reimb',
      citation: 'NYC Admin. Code § 11-701 (Manhattan south of 96th St only)',
      note: 'Zero NYC Commercial Rent Tax outside Manhattan south of 96th St (outer boroughs & NJ = $0).',
    };
  }

  const powerExcluded = params.powerBilling === 'cost_reimb';
  const taxableBaseRentUsdYr =
    params.baseSpaceRentUsdYr + (powerExcluded ? 0 : params.annualPowerReimbUsdYr);

  let annualCrtUsd = 0;
  if (taxableBaseRentUsdYr >= 300000) {
    annualCrtUsd = taxableBaseRentUsdYr * NYC_CRT_EFFECTIVE_RATE;
  } else if (taxableBaseRentUsdYr >= NYC_CRT_THRESHOLD_USD) {
    const fraction = (taxableBaseRentUsdYr - 250000) / 50000;
    annualCrtUsd = taxableBaseRentUsdYr * NYC_CRT_EFFECTIVE_RATE * fraction;
  }

  const occLabel = formatOccupancyContract(params.occupancy);

  return {
    taxableBaseRentUsdYr,
    annualCrtUsd,
    powerExcludedBySeparateMetering: powerExcluded,
    citation:
      'NYC Admin. Code § 11-701(6) (Licensees Taxed); 19 RCNY § 7-01 (Separate Metering Exclusion)',
    note:
      annualCrtUsd > 0
        ? `CRT applies to ${occLabel} below 96th St (§ 11-701(6) includes licensees): $${formatIntCommas(annualCrtUsd)}/yr on $${formatIntCommas(taxableBaseRentUsdYr)} taxable base rent${powerExcluded ? ' (electricity excluded via 19 RCNY § 7-01 separate metering)' : ' (includes unmetered electricity)'}.`
        : powerExcluded
          ? `At/below $250k statutory credit threshold ($${formatIntCommas(taxableBaseRentUsdYr)} space rent -> $0 net CRT) with electricity excluded via 19 RCNY § 7-01 separate ANSI C12.20 power metering.`
          : `At/below $250k statutory credit threshold ($${formatIntCommas(taxableBaseRentUsdYr)} Manhattan taxable rent including unmetered power -> $0 net CRT).`,
  };
}

export interface CapexSalesTaxResult {
  readonly jur: Jurisdiction;
  readonly gpuCapexUsd: number;
  readonly effectiveTaxRate: number;
  readonly taxUsd: number;
  readonly uezReliefUsd: number;
  readonly citation: string;
  readonly note: string;
}

/**
 * Computes NY vs NJ CapEx sales/use tax arbitrage on GPU pod hardware.
 * Note: NJ UEZ $100,000/yr exempt purchase cap ($6,625 max annual relief) applies per certified business entity (never doubled on 2-box deployments).
 */
export function computeCapexSalesTax(params: {
  readonly jur: Jurisdiction;
  readonly gpuCapexUsd: number;
  readonly njUezFlag: boolean;
  readonly podMw?: number;
  readonly qualifiesNyInternetDcExemption?: boolean;
  readonly skipProof?: boolean;
}): CapexSalesTaxResult {
  const podMw = params.podMw ?? 0.5;
  if (params.jur === 'NJ') {
    const grossTax = params.gpuCapexUsd * NJ_SALES_TAX_RATE;
    const uezReliefUsd = params.njUezFlag
      ? Math.min(grossTax, NJ_UEZ_MAX_SAVINGS_USD_YR)
      : 0;
    const taxUsd = grossTax - uezReliefUsd;
    return {
      jur: 'NJ',
      gpuCapexUsd: params.gpuCapexUsd,
      effectiveTaxRate: taxUsd / Math.max(1, params.gpuCapexUsd),
      taxUsd,
      uezReliefUsd,
      citation:
        'NJ Sales Tax 6.625% (N.J.S.A. 54:32B-8.13 excludes DCs); UEZ Cap $6,625/yr per entity (P.L. 2021, c. 197 / N.J.S.A. 52:27H-79)',
      note: params.skipProof
        ? ''
        : params.njUezFlag
          ? `NJ 6.625% sales tax minus $6,625/yr entity UEZ cap = $${formatIntCommas(taxUsd)} on $${(params.gpuCapexUsd / 1e6).toFixed(1)}M GPUs [ASSUMED IN RUN — CONFIRM UEZ CERTIFICATION PRE-CLOSE].`
          : `NJ imposes 6.625% CapEx sales tax ($${formatIntCommas(taxUsd)} on $${(params.gpuCapexUsd / 1e6).toFixed(1)}M GPUs) — no statewide DC exemption.`,
    };
  }

  const under20Mw = podMw < 20.0;
  const qualifies = under20Mw && (params.qualifiesNyInternetDcExemption ?? true);
  const taxUsd = qualifies ? 0 : params.gpuCapexUsd * NY_SALES_TAX_RATE;
  return {
    jur: 'NYC',
    gpuCapexUsd: params.gpuCapexUsd,
    effectiveTaxRate: qualifies ? 0 : NY_SALES_TAX_RATE,
    taxUsd,
    uezReliefUsd: 0,
    citation:
      'N.Y. Tax Law § 1115(a)(37) & TSB-M-00(7)S (8.875% exemption preserved <20 MW post-S.10642 signed 2026-12-23)',
    note: params.skipProof
      ? ''
      : qualifies
        ? `Sub-20 MW NY pod retains N.Y. Tax Law § 1115(a)(37) exemption post-S.10642 (signed 2026-12-23), saving $${formatIntCommas(params.gpuCapexUsd * NY_SALES_TAX_RATE)} vs 8.875% NYC SUT [ASSUMED IN RUN — CONFIRM TSB-M-00(7)S INTERNET-DC QUALIFICATION PRE-CLOSE].`
        : `NY 8.875% sales tax applies ($${formatIntCommas(taxUsd)}) if >=20 MW (S.10642) or non-qualifying private compute.`,
  };
}

export interface LegalShieldAudit {
  readonly status: GateStatus;
  readonly hardFailure: boolean;
  readonly scheduleDaysAdded: number;
  readonly legalCapexUsd: number;
  readonly violatedStatutes: readonly string[];
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly proofs: readonly SourceProof[];
}

/**
 * Unified Legal Shield audit with universal blocker/statute pushing and utility/jurisdiction-accurate citations.
 */
export function evaluateLegalShield(params: {
  readonly parcel: ParcelRecord;
  readonly occupancy: OccupancyContract;
  readonly lienWaiverUcc1: boolean;
  readonly snda: boolean;
  readonly powerBilling: PowerBillingStructure;
  readonly requiresSnda?: boolean;
  readonly requiresLienWaiver?: boolean;
  readonly complianceRegimes?: readonly ComplianceRegime[];
  readonly skipProof?: boolean;
}): LegalShieldAudit {
  const violatedStatutes: string[] = [];
  const blockers: string[] = [];
  const warnings: string[] = [];
  const proofs: SourceProof[] = [];

  let scheduleDaysAdded = 0;
  let legalCapexUsd = 0;
  let hardFailure = false;

  // 1. Anti-resale hard fail (utility-accurate citation; zero PSE&G leak on RECO/JCPL/MUNI)
  if (params.powerBilling === 'flat_markup') {
    hardFailure = true;
    const antiResale = getUtilityAntiResaleCitation(params.parcel.utility);
    violatedStatutes.push(antiResale.citation);
    blockers.push(
      `Illegal Electricity Resale: flat marked-up power fee violates ${antiResale.citation}. Use ANSI C12.20 metered zero-markup cost allocation (confirming host tariff redistribution authorization or direct utility metering).`,
    );
    proofs.push({
      id: 'legal-anti-resale',
      metric: 'Utility Anti-Resale Compliance',
      formula: 'Power Billing === ANSI C12.20 zero-markup pass-through + tariff redistribution authorization',
      substitutedInputs: `Jur=${params.parcel.jur}, Utility=${params.parcel.utility}, Billing=${formatPowerBilling(params.powerBilling)}`,
      resultFormatted: 'FAIL (Prohibited Commercial Resale of Electricity)',
      provenanceTier: antiResale.isModelledProxy ? 'MOD' : 'STAT',
      citation: antiResale.citation,
      statutoryBasis:
        params.parcel.utility === 'CONED'
          ? 'ConEd P.S.C. No. 10 SC-9 Special Provisions (A)/(B) and Rider G prohibit unauthorized for-profit resale of electricity; host energy charges must be structured as separately metered zero-markup pass-through cost allocation (confirming Rider G redistribution eligibility or direct ConEd service).'
          : params.parcel.utility === 'PSEG'
            ? 'PSE&G B.P.U.N.J. No. 17 Electric Tariff Sheet 147 Special Provision (c) prohibits commercial resale of electricity; host energy charges must be structured as ANSI C12.20 metered zero-markup pass-through cost reimbursement or direct utility metering.'
            : 'New Jersey commercial electric utility schedules prohibit unauthorized for-profit resale above utility tariff cost [MODELLED PROXY]; host energy charges must be structured as ANSI C12.20 metered zero-markup pass-through cost reimbursement or direct utility metering.',
      ...(antiResale.verbatimExcerpt ? { verbatimExcerpt: antiResale.verbatimExcerpt } : {}),
    });
  } else {
    scheduleDaysAdded += 3; // ANSI C12.20 submeter tie-in
  }

  // 2. Occupancy contract form (NYC CRT exposure strictly scoped to Manhattan south of 96th St)
  const inCrt = isManhattanCrtZone(params.parcel);
  if (params.occupancy === 'irrevocable_exclusive_license') {
    warnings.push(
      params.parcel.jur === 'NYC'
        ? inCrt
          ? 'Lease Recharacterization Risk (American Jewish Theatre, 203 A.D.2d 155; Nextel, 297 A.D.2d 282): calling exclusive irrevocable possession a "License" invites court lease recharacterization AND — in Manhattan south of 96th St above the $250k rent threshold — still incurs NYC CRT under § 11-701(6). Use Non-Exclusive Equipment Hosting License + wrongful-revocation LDs.'
          : 'Lease Recharacterization Risk (American Jewish Theatre, 203 A.D.2d 155; Nextel, 297 A.D.2d 282): calling exclusive irrevocable possession a "License" invites court lease recharacterization and prime-mortgage covenant breach. Use Non-Exclusive Equipment Hosting License + wrongful-revocation LDs.'
        : 'Lease Recharacterization Risk (Thiokol Chem. Corp. v. Morris Cnty. Bd. of Tax., 41 N.J. 405): exclusive irrevocable possession risks NJ leasehold recharacterization and prime-mortgage covenant breach. Use Non-Exclusive Equipment Hosting License + wrongful-revocation LDs.',
    );
  } else if (params.occupancy === 'sublease') {
    scheduleDaysAdded += 14;
    legalCapexUsd += 15000;
    warnings.push(
      params.parcel.jur === 'NYC'
        ? 'Commercial Sublease triggers prime-mortgage lender consent (+14d) and NY RPTT leasehold review.'
        : 'Commercial Sublease triggers prime-mortgage lender consent (+14d) and NJ commercial leasehold due diligence.',
    );
  }

  // 3. Lien Waiver + Pre-Delivery UCC-1
  if (params.lienWaiverUcc1) {
    scheduleDaysAdded += 3;
    legalCapexUsd += 4000;
  } else if (params.parcel.jur === 'NJ') {
    hardFailure = true;
    const njLienStatute =
      'N.J.S.A. § 2A:44-166 (NJ Manufacturing Loft Lien) & § 2A:33-1 (Commercial Distraint)';
    violatedStatutes.push(njLienStatute);
    blockers.push(
      'Asset Attachment Risk in NJ: Without signed Landlord Lien Waiver + pre-delivery UCC-1 (N.J.S.A. 12A:9-505), NJ exposes delivered GPU hardware to statewide commercial distraint (§ 2A:33-1) and — where Class 4B premises qualify as manufacturing — a super-priority 6-month statutory loft lien (§ 2A:44-166).',
    );
  } else if (params.requiresLienWaiver) {
    hardFailure = true;
    violatedStatutes.push('N.Y. U.C.C. §§ 9-334 & 9-505 (Equipment vs Fixture Priority — Mandatory RFP Lien Waiver)');
    blockers.push(
      'Contractual Collateral Breach: Missing mandatory Landlord Lien Waiver & Precautionary UCC-1 required by customer RFP.',
    );
  } else {
    warnings.push(
      'No Precautionary UCC-1 (N.Y. U.C.C. § 9-505) or Lien Waiver: bolted modular enclosure risks fixture priority disputes with building mortgagee.',
    );
  }

  // 4. Tri-Party Mortgagee SNDA (jurisdiction-specific NY RPAPL § 1311 vs NJ N.J.S.A. 2A:50-1 et seq.)
  if (params.snda) {
    scheduleDaysAdded += 9;
    legalCapexUsd += 12000;
  } else if (params.requiresSnda) {
    hardFailure = true;
    const sndaStatute =
      params.parcel.jur === 'NYC'
        ? 'NY RPAPL § 1311 (Necessary-Party Mortgage Foreclosure Joinder — Mandatory Tri-Party SNDA)'
        : 'N.J.S.A. 2A:50-1 et seq. (NJ Senior Mortgage Foreclosure Extinguishment — Mandatory Tri-Party SNDA)';
    violatedStatutes.push(sndaStatute);
    blockers.push(
      `Contractual Non-Disturbance Breach: Missing mandatory Tri-Party Mortgagee SNDA (foreclosure extinction risk under ${params.parcel.jur === 'NYC' ? 'NY RPAPL § 1311' : 'N.J.S.A. 2A:50-1 et seq.'}) exposes subordinate hosting license to termination upon landlord default.`,
    );
  } else {
    warnings.push(
      params.parcel.jur === 'NYC'
        ? 'No Tri-Party Mortgagee SNDA (NY RPAPL § 1311 foreclosure risk): exposed to subordinate license wipe-out in Year-2 landlord refinancing distress.'
        : 'No Tri-Party Mortgagee SNDA (N.J.S.A. 2A:50-1 et seq. foreclosure risk): exposed to senior mortgage foreclosure extinguishment in Year-2 landlord refinancing distress.',
    );
  }

  // 5. Dedicated Collateral, Non-Disturbance & Anti-Resale Shield Proof (never falls back to electrical permit proof!)
  if (!params.skipProof) {
    const antiResale = getUtilityAntiResaleCitation(params.parcel.utility);
    const shieldResult = hardFailure
      ? `FAIL (${violatedStatutes.join(' · ')})`
      : warnings.length > 0
        ? `WARN (+${scheduleDaysAdded}d close, $${formatIntCommas(legalCapexUsd)} legal CapEx)`
        : `ASSUMED IN RUN (+${scheduleDaysAdded}d close, $${formatIntCommas(legalCapexUsd)} legal CapEx)`;
    proofs.push({
      id: 'legal-collateral-shield',
      metric: '4-Layer Hardware Collateral, Non-Disturbance & Anti-Resale Shield',
      formula:
        params.parcel.jur === 'NJ'
          ? 'Shield = NonExclLicense + LienDistraintWaiver (§§ 2A:33-1, 2A:44-166) + PreDeliveryUCC1 (12A:9-505) + SeniorSNDA (2A:50-1) + ANSI_C12.20_PassThru'
          : 'Shield = NonExclLicense + FixtureSeverabilityUCC1 (U.C.C. §§ 9-334, 9-505) + SeniorSNDA (RPAPL § 1311) + ANSI_C12.20_PassThru',
      substitutedInputs: `Jur=${params.parcel.jur}, Contract=${formatOccupancyContract(params.occupancy)}, LienWaiver/UCC1=${params.lienWaiverUcc1 ? 'ASSUMED' : 'MISSING'}, SNDA=${params.snda ? 'ASSUMED' : 'MISSING'}, Billing=${formatPowerBilling(params.powerBilling)}`,
      resultFormatted: shieldResult,
      provenanceTier: antiResale.isModelledProxy ? 'MOD' : 'STAT',
      citation:
        params.parcel.jur === 'NJ'
          ? `N.J.S.A. §§ 2A:33-1 & 2A:44-166; N.J.S.A. 12A:9-505 & 9-334; N.J.S.A. 2A:50-1 et seq.; ${antiResale.citation}`
          : `NY RPAPL § 1311; N.Y. U.C.C. §§ 9-334 & 9-505; American Jewish Theatre, 203 A.D.2d 155; ${antiResale.citation}`,
      statutoryBasis:
        params.parcel.jur === 'NJ'
          ? 'Protecting modular GPU hardware in New Jersey requires a landlord Lien & Distraint Waiver (addressing statewide commercial distraint under § 2A:33-1 and Class 4B manufacturing-premises Loft Lien fact questions under § 2A:44-166), pre-delivery precautionary UCC-1 filing (12A:9-505), senior mortgagee Tri-Party SNDA (2A:50-1 et seq.), and zero-markup ANSI C12.20 electricity cost reimbursement.'
          : 'Protecting modular GPU hardware in New York requires a genuine Non-Exclusive Equipment Hosting License, pre-delivery precautionary UCC-1 & trade-fixture severability agreement (N.Y. U.C.C. §§ 9-334, 9-505), senior mortgagee Tri-Party SNDA against RPAPL § 1311 foreclosure joinder, and separately metered ANSI C12.20 electricity pass-through.',
    });
  }

  // 6. Compliance regimes proofs (strictly tailored to each active regime — zero cross-regime bundling!)
  const regimes = params.skipProof ? [] : (params.complianceRegimes ?? []);

  if (regimes.includes('HIPAA')) {
    proofs.push({
      id: 'legal-hipaa',
      metric: 'HIPAA Business Associate Requirement',
      formula: 'ePHI on encrypted bare metal -> BAA mandatory (no "mere conduit" exception)',
      substitutedInputs: 'Regime=HIPAA (45 CFR Parts 160 & 164; HHS Oct 2016 Cloud Guidance)',
      resultFormatted: 'BAA + Physical Enclosure Locks + NIST SP 800-88 Erasure Required',
      provenanceTier: 'STAT',
      citation: '45 CFR §§ 160.103, 164.502(e); HHS/OCR Cloud Computing Guidance (Oct 2016)',
      statutoryBasis:
        'Under HHS/OCR Oct 2016 Cloud Computing Guidance, a bare-metal or cloud vendor maintaining encrypted ePHI without decryption keys remains a HIPAA Business Associate requiring a signed BAA (the mere-conduit exception is unavailable).',
    });
  }
  if (regimes.includes('FINRA_SEC')) {
    proofs.push({
      id: 'legal-finra-sec',
      metric: 'Broker-Dealer Books, Records & BCP Supervision',
      formula: 'Regime in {FINRA 4511/3110/4370, SEC 17a-4} -> WORM / Audit-Trail & Regulatory Access',
      substitutedInputs: 'Regime=FINRA Rule 4511 / SEC Rule 17a-4 (17 CFR § 240.17a-4)',
      resultFormatted: 'Immutable Audit-Trail Retention & D3P / Executive Undertaking Required',
      provenanceTier: 'STAT',
      citation: 'FINRA Rules 4511, 3110, 4370; SEC Rule 17a-4 (17 CFR § 240.17a-4)',
      statutoryBasis:
        'SEC Rule 17a-4 (modernized Oct 2022) and FINRA Rules 4511/4370 require immutable WORM or complete time-stamped audit-trail retention, business-continuity failover documentation, and designated regulatory access undertakings.',
    });
  }
  if (regimes.includes('NYDFS_500')) {
    proofs.push({
      id: 'legal-nydfs-500',
      metric: 'NYDFS 23 NYCRR Part 500 Third-Party Vendor Controls',
      formula: 'Covered Financial Entity -> § 500.11 Vendor Policy + Universal MFA + § 500.17 72-Hr Notice',
      substitutedInputs: 'Regime=NYDFS 23 NYCRR Part 500 (Second Amendment eff. Nov 1, 2025)',
      resultFormatted: 'Universal MFA + Asset Inventory + 72-Hr Incident SLA Required',
      provenanceTier: 'STAT',
      citation: '23 NYCRR Part 500 (§§ 500.11, 500.12, 500.17; Second Amendment eff. Nov 1, 2025)',
      statutoryBasis:
        'NYDFS 23 NYCRR Part 500 (Nov 1, 2025 final Second Amendment phase-in) mandates universal MFA across all administrative access, comprehensive hardware asset inventory, § 500.11 third-party service-provider controls, and 72-hour cybersecurity event reporting.',
    });
  }
  if (regimes.includes('GDPR_CLOUD_ACT')) {
    proofs.push({
      id: 'legal-gdpr-cloud-act',
      metric: 'EU GDPR / US CLOUD Act Data-Sovereignty Ring-Fence',
      formula: 'EU Operating Subsidiary + Customer-Exclusive Bare-Metal Root + Customer-Managed HSM CMEK',
      substitutedInputs: `Regime=${formatComplianceRegime('GDPR_CLOUD_ACT')}`,
      resultFormatted: 'EU Subsidiary Ring-Fence & Customer-Exclusive CMEK Required Pre-Close',
      provenanceTier: 'STAT',
      citation: '18 U.S.C. § 2713 (US CLOUD Act); EU GDPR Reg. (EU) 2016/679 Arts. 28 & 48',
      statutoryBasis:
        'Contracting via a ring-fenced EU operating subsidiary with customer-exclusive bare-metal root and customer-managed HSM keys materially reduces — though cannot categorically immunize against — US-parent possession, custody, or control exposure under 18 U.S.C. § 2713 alongside GDPR Arts. 28/48 transfer governance.',
    });
  }
  if (regimes.includes('DORA')) {
    proofs.push({
      id: 'legal-eu-dora',
      metric: 'EU DORA ICT Third-Party Contractual Addendum',
      formula: 'Regime === DORA -> Art. 30 Audit/Inspection + Sub-Processor Notice + Incident & Exit SLAs',
      substitutedInputs: `Regime=${formatComplianceRegime('DORA')}`,
      resultFormatted: 'DORA Art. 30 ICT Third-Party Addendum Required Pre-Close',
      provenanceTier: 'STAT',
      citation: 'EU DORA Reg. (EU) 2022/2554 Arts. 28–30',
      statutoryBasis:
        'EU DORA Reg. (EU) 2022/2554 Arts. 28–30 mandate explicit contractual audit and inspection rights, sub-processor location disclosures, ICT incident reporting timelines, and tested exit/transition schedules for financial-entity ICT infrastructure providers.',
    });
  }
  if (regimes.includes('EU_AI_ACT')) {
    proofs.push({
      id: 'legal-eu-ai-act',
      metric: 'EU AI Act Compute-Infrastructure Role Allocation',
      formula: 'Regime === EU_AI_ACT -> Art. 25 Infrastructure vs Customer GPAI / Annex III Provider Split',
      substitutedInputs: `Regime=${formatComplianceRegime('EU_AI_ACT')}`,
      resultFormatted: 'Art. 25 Value-Chain Role Allocation Schedule Required Pre-Close',
      provenanceTier: 'STAT',
      citation: 'EU AI Act Reg. (EU) 2024/1689 as amended by Reg. (EU) 2026/1744 (Art. 25)',
      statutoryBasis:
        'EU AI Act Reg. (EU) 2024/1689 as amended by Reg. (EU) 2026/1744 (extending Annex III high-risk enforcement to Dec 2, 2027) separates bare-metal compute-infrastructure hosting from Art. 25 GPAI and Annex III high-risk AI provider compliance duties.',
    });
  }

  let status: GateStatus = 'PASS';
  if (hardFailure || blockers.length > 0) status = 'FAIL';
  else if (warnings.length > 0) status = 'WARN';

  return {
    status,
    hardFailure,
    scheduleDaysAdded,
    legalCapexUsd,
    violatedStatutes,
    blockers,
    warnings,
    proofs,
  };
}

/**
 * Evaluates guaranteed-date liquidated-damages commercial outside-cap mechanics alongside
 * NY Truck Rent-A-Center (41 N.Y.2d 420) / NJ Wasserman's (137 N.J. 238) two-prong proportionality doctrine.
 * Explicitly separates commercial underwriting screening heuristics from fact-specific judicial enforceability.
 */
export function evaluateLdEnforceability(params: {
  readonly ldPerDayUsd: number;
  readonly monthlyRecurringChargeUsd: number;
  readonly capDays: number;
  readonly jur?: Jurisdiction;
}): {
  readonly withinCommercialHeuristic: boolean;
  readonly dailyToMrcRatio: number;
  readonly maxLdCapUsd: number;
  readonly citation: string;
  readonly doctrineSummary: string;
} {
  const dailyMrc = params.monthlyRecurringChargeUsd / 30;
  const ratio = params.ldPerDayUsd / Math.max(1, dailyMrc);
  const withinCommercialHeuristic = ratio <= 4.0 && params.capDays <= 60;
  const citation =
    params.jur === 'NJ'
      ? "Wasserman's Inc. v. Twp. of Middletown, 137 N.J. 238 (1994) (NJ Law) / Truck Rent-A-Center, Inc. v. Puritan Farms 2nd, Inc., 41 N.Y.2d 420 (1977) (NY Choice-of-Law)"
      : 'Truck Rent-A-Center, Inc. v. Puritan Farms 2nd, Inc., 41 N.Y.2d 420 (1977)';
  return {
    withinCommercialHeuristic,
    dailyToMrcRatio: ratio,
    maxLdCapUsd: params.ldPerDayUsd * params.capDays,
    citation,
    doctrineSummary: `[MODELLED COMMERCIAL SCREEN — NOT A JUDICIAL SAFE HARBOR] Courts apply a fact-specific two-prong test at contract formation: (1) actual delay harm must be incapable or difficult of precise estimation, and (2) the daily rate (${ratio.toFixed(2)}x daily MRC) must bear a reasonable proportion to probable loss rather than act as a punitive penalty (separate from the commercial ${params.capDays}-day outside termination cap).`,
  };
}
