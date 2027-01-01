/**
 * Canonical human-readable enum, currency, derate, negative-zero, and pluralization formatters
 * for ANTEMYTH // DATUM. Eliminates raw snake_case leaks and -0.0% / -0 artifacts.
 */

import type {
  ComplianceRegime,
  CoolingTopology,
  ElectricalTapTopology,
  IsoZone,
  Ll97Strategy,
  OccupancyContract,
  PowerBillingStructure,
  UpsArchitecture,
  UtilityCode,
} from './types';

export function cleanNegZero(value: number, epsilon = 1e-9): number {
  if (!Number.isFinite(value)) return value;
  return Math.abs(value) < epsilon || Object.is(value, -0) ? 0 : value;
}

function roundHalfAwayFromZero(value: number, decimals: number): number {
  if (!Number.isFinite(value)) return value;
  const factor = Math.pow(10, decimals);
  const scaledAbs = Math.abs(value) * factor;
  const roundedInt = Math.floor(scaledAbs + 0.5 + 1e-12);
  if (roundedInt === 0) return 0;
  return ((value < 0 ? -1 : 1) * roundedInt) / factor;
}

export function formatCurrency(value: number, decimals = 0): string {
  const rounded = roundHalfAwayFromZero(value, decimals);
  const absFormatted = Math.abs(rounded).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return rounded < 0 ? `-$${absFormatted}` : `$${absFormatted}`;
}

export function formatSignedCurrency(value: number, decimals = 0): string {
  const rounded = roundHalfAwayFromZero(value, decimals);
  const absFormatted = Math.abs(rounded).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return rounded < 0 ? `-$${absFormatted}` : `+$${absFormatted}`;
}

export function formatDeratePct(deratePct: number, decimals = 1): string {
  const mag = Math.abs(cleanNegZero(deratePct));
  const halfStep = 0.5 * Math.pow(10, -decimals);
  if (mag < Math.max(0.05, halfStep)) {
    return `${(0).toFixed(decimals)}%`;
  }
  return `-${mag.toFixed(decimals)}%`;
}

export type ComparisonOp = '>=' | '<' | '<=' | '>';

function satisfiesComparison(lhs: number, op: ComparisonOp, rhs: number): boolean {
  switch (op) {
    case '>=':
      return lhs >= rhs;
    case '<':
      return lhs < rhs;
    case '<=':
      return lhs <= rhs;
    case '>':
      return lhs > rhs;
  }
}

/**
 * Formats a pair of numbers around an inequality operator so rounded display strings
 * NEVER contradict the true floating-point inequality (expanding up to 12 decimals,
 * with directional 1-ULP decimal rounding fallback for sub-1e-12 strict inequalities).
 */
export function formatDisplayComparison(
  lhs: number,
  op: ComparisonOp,
  rhs: number,
  minDecimals: number,
  maxDecimals = 12,
): readonly [string, string] {
  const upperDecimals = Math.min(12, Math.max(minDecimals, maxDecimals));
  const trueHolds = satisfiesComparison(lhs, op, rhs);

  for (let d = minDecimals; d <= upperDecimals; d++) {
    const lVal = Object.is(lhs, -0) ? 0 : lhs;
    const rVal = Object.is(rhs, -0) ? 0 : rhs;
    let lStr = lVal.toFixed(d);
    let rStr = rVal.toFixed(d);
    if (Number(lStr) === 0) lStr = (0).toFixed(d);
    if (Number(rStr) === 0) rStr = (0).toFixed(d);
    if (satisfiesComparison(Number(lStr), op, Number(rStr)) === trueHolds) {
      return [lStr, rStr];
    }
  }

  // Sub-1e-12 directional decimal rounding fallback so Number(lStr) <op> Number(rStr) always matches trueHolds
  const d = upperDecimals;
  const factor = Math.pow(10, d);
  let rStr = (Object.is(rhs, -0) ? 0 : rhs).toFixed(d);
  if (Number(rStr) === 0) rStr = (0).toFixed(d);
  const rNum = Number(rStr);
  let lDirectional = lhs;
  if (trueHolds && !satisfiesComparison(Number(lhs.toFixed(d)), op, rNum)) {
    if (op === '>' || op === '>=') {
      lDirectional = rNum + 1 / factor;
    } else {
      lDirectional = rNum - 1 / factor;
    }
  }
  let lStr = lDirectional.toFixed(d);
  if (Number(lStr) === 0) lStr = (0).toFixed(d);
  return [lStr, rStr];
}

export function formatSignedDeficitKw(signedSpareKw: number): string {
  if (!(signedSpareKw < 0)) return '0';
  const minDec = Math.abs(signedSpareKw) >= 0.5 ? 0 : 1;
  const [lhs] = formatDisplayComparison(signedSpareKw, '<', 0, minDec, 12);
  return lhs;
}

export function pluralize(count: number, singular: string, plural?: string): string {
  const label = Math.abs(count) === 1 ? singular : (plural ?? `${singular}s`);
  return `${count} ${label}`;
}

export function formatCoolingTopology(cooling: CoolingTopology): string {
  switch (cooling) {
    case 'dry_yard_600':
      return '600 kW Closed-Loop Yard Dry Cooler';
    case 'dry_yard_1000':
      return '1,000 kW Oversized Low-Noise EC Yard Dry Cooler';
    case 'adiabatic_600':
      return '600 kW Once-Through Adiabatic Dry Cooler';
    case 'dry_roof_1000':
      return '1,000 kW Roof-Mounted Dry Cooler (Steel Dunnage)';
    case 'trim_chiller_600':
      return '600 kW Dry Cooler + Mechanical Trim Chiller';
    case 'evap_tower':
      return 'Open Evaporative Cooling Tower';
  }
}

export function formatUpsArchitecture(
  ups: UpsArchitecture,
  perUnitKwh?: number,
): string {
  switch (ups) {
    case 'vrla_65kwh': {
      if (perUnitKwh === undefined) {
        return 'VRLA Lead-Acid UPS';
      }
      if (perUnitKwh <= 70.0) {
        return 'VRLA Lead-Acid UPS (<=70 kWh/unit)';
      }
      const [uLhs, uRhs] = formatDisplayComparison(perUnitKwh, '>', 70.0, 1);
      return `VRLA Lead-Acid UPS (${uLhs} kWh/unit > ${uRhs} kWh cap)`;
    }
    case 'flywheel':
      return 'Kinetic Flywheel / Ultracapacitor (0 kWh ESS)';
    case 'liion_bess':
      return 'Indoor Lithium-Ion BESS / UPS';
  }
}

export function formatOccupancyContract(occupancy: OccupancyContract): string {
  switch (occupancy) {
    case 'non_exclusive_license':
      return 'Non-Exclusive Equipment Hosting License';
    case 'sublease':
      return 'Commercial Sublease';
    case 'irrevocable_exclusive_license':
      return 'Irrevocable Exclusive License';
  }
}

export function formatTapTopology(tap: ElectricalTapTopology): string {
  switch (tap) {
    case 'downstream_2nd_ocpd':
      return 'Downstream of 2nd-Level OCPD (3rd-Tier Feeder)';
    case 'upstream_2nd_ocpd':
      return 'At / Upstream of 2nd-Level OCPD';
  }
}

export function formatLl97Strategy(strategy: Ll97Strategy): string {
  switch (strategy) {
    case 'unshielded':
      return 'Unshielded ($268/tCO2e Host Penalty)';
    case 'antemyth_indemnity':
      return 'Antemyth Carbon Indemnity';
    case 'tier4_rec':
      return 'NYSERDA Tier 4 REC Offset ($35.52/MWh)';
  }
}

export function formatPowerBilling(billing: PowerBillingStructure): string {
  switch (billing) {
    case 'cost_reimb':
      return 'ANSI C12.20 Exact Pass-Through Cost Reimbursement';
    case 'flat_markup':
      return 'Flat Marked-Up Power Fee (Prohibited Resale)';
  }
}

export function formatComplianceRegime(regime: ComplianceRegime): string {
  switch (regime) {
    case 'HIPAA':
      return 'HIPAA (45 CFR Parts 160 & 164)';
    case 'FINRA_SEC':
      return 'FINRA Rule 4511 / SEC Rule 17a-4';
    case 'NYDFS_500':
      return 'NYDFS 23 NYCRR Part 500';
    case 'GDPR_CLOUD_ACT':
      return 'EU GDPR / US CLOUD Act (18 U.S.C. § 2713)';
    case 'DORA':
      return 'EU DORA (Reg. (EU) 2022/2554)';
    case 'EU_AI_ACT':
      return 'EU AI Act (Reg. (EU) 2024/1689 & 2026/1744)';
  }
}

export function formatLl97Status(
  status: 'EXEMPT_NJ' | 'EXEMPT_NYC_SMALL' | 'COVERED_ARTICLE_320',
): string {
  switch (status) {
    case 'EXEMPT_NJ':
      return 'Exempt (Northern NJ — Zero Carbon Cap)';
    case 'EXEMPT_NYC_SMALL':
      return 'Exempt (NYC <= 25,000 GSF Standalone)';
    case 'COVERED_ARTICLE_320':
      return 'Covered (NYC LL97 Article 320 / 1 RCNY § 103-14)';
  }
}

export function formatIsoZone(isoZone: IsoZone): string {
  switch (isoZone) {
    case 'NYISO_J':
      return 'NYISO Zone J';
    case 'PJM_PS':
      return 'PJM PSE&G Zone';
    case 'PJM_RECO':
      return 'PJM RECO Zone';
    case 'PJM_JCPL':
      return 'PJM JCP&L Zone';
  }
}

export function formatUtilityName(utility: UtilityCode): string {
  switch (utility) {
    case 'CONED':
      return 'Con Edison';
    case 'PSEG':
      return 'PSE&G';
    case 'RECO':
      return 'Rockland Electric (RECO)';
    case 'JCPL':
      return 'JCP&L (FirstEnergy)';
    case 'MUNI':
      return 'Park Ridge Municipal Electric';
  }
}

export function formatTariffSchedule(
  scheduleCode: string,
  utility?: UtilityCode,
): string {
  switch (scheduleCode) {
    case 'SC9_R1_LT_2027':
      return 'ConEd SC-9 Rate I Low-Tension (RY2 2027)';
    case 'SC9_R1_HT_2027':
      return 'ConEd SC-9 Rate I High-Tension (RY2 2027)';
    case 'SC9_R1_LT_2026':
      return 'ConEd SC-9 Rate I Low-Tension (RY1 2026)';
    case 'SC9_R1_LT_JUN26_SPIKE':
      return 'ConEd SC-9 Rate I LT + Jun 2026 ICAP Spike';
    case 'SC9_R3_LT_2027':
      return 'ConEd SC-9 Rate III Voluntary TOD LT (RY2 2027)';
    case 'SC9_R2_LT_2027':
      return 'ConEd SC-9 Rate II Mandatory TOD LT (RY2 2027)';
    case 'SC9_R2_HT_2027':
      return 'ConEd SC-9 Rate II Mandatory TOD HT (RY2 2027)';
    case 'SC9_R1_WESTCHESTER_2027':
      return 'ConEd SC-9 Rate I Westchester (RY2 2027)';
    case 'LPL_S_RSCP':
      return 'PSE&G LPL-Secondary BGS-RSCP (<500 kW)';
    case 'LPL_S_CIEP':
      return 'PSE&G LPL-Secondary BGS-CIEP (>=500 kW)';
    case 'LPL_P_CIEP':
      return 'PSE&G LPL-Primary BGS-CIEP';
    case 'RECO_SC2_SEC_CIEP':
      return '[MODELLED PROXY] Rockland Electric SC-2 Secondary BGS-CIEP';
    case 'RECO_SC7_PRI_CIEP':
      return '[MODELLED PROXY] Rockland Electric SC-7 Primary BGS-CIEP';
    case 'JCPL_GSD_SEC_CIEP':
      return '[MODELLED PROXY] JCP&L GSD Secondary BGS-CIEP';
    case 'JCPL_GP_PRI_CIEP':
      return '[MODELLED PROXY] JCP&L GP Primary BGS-CIEP';
    case 'PARK_RIDGE_MUNI_IND':
      return '[MODELLED PROXY] Park Ridge Municipal Electric Industrial';
    default: {
      const cleaned = scheduleCode.replace(/_/g, '-');
      if (utility === 'RECO' || utility === 'JCPL' || utility === 'MUNI') {
        return `[MODELLED PROXY] ${cleaned}`;
      }
      return cleaned;
    }
  }
}
