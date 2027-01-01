/**
 * Pure TypeScript Site Origination Packet generator (.md deal memo +
 * structured data tables for the 2-page @media print architectural PDF).
 * Zero external PDF dependencies, deterministic, strict recorded-vs-modelled provenance tagging.
 */

import {
  CANONICAL_IXP_COORDS,
  computePodInstallationKva,
  createSeededRng,
  evaluatePeakAcousticMitigation,
  formatComplianceRegime,
  formatCoolingTopology,
  formatCurrency,
  formatDeratePct,
  formatDisplayComparison,
  formatIsoZone,
  formatLl97Status,
  formatLl97Strategy,
  formatOccupancyContract,
  formatPowerBilling,
  formatSignedCurrency,
  formatSignedDeficitKw,
  formatTapTopology,
  formatTariffSchedule,
  formatUpsArchitecture,
  formatUtilityName,
  getUtilityAntiResaleCitation,
  isManhattanCrtZone,
  POD_POWER_FACTOR,
  pluralize,
  resolveAnnualSpaceRentUsd,
  resolvePerUnitUpsKwh,
  underwriteParcel,
  type AcousticResult,
  type ComparisonOp,
  type ComplianceRegime,
  type GateStatus,
  type ParcelRecord,
  type ProvenanceManifest,
  type SimResult,
  type UnderwritingReport,
} from '../engine';
import { formatParcelId } from './atlasModel';

// Verified immutable SHA-256 digest & exact byte size of app/public/data/provenance.json (self-manifest 6th artifact)
export const PROVENANCE_JSON_SHA256 =
  '2f0d70a0663de2e82e1ee76a8a96d01245c2d0831a1ebbcda8f102655f9abdac';
export const PROVENANCE_JSON_RAW_BYTES = 11229;

type CmpOp = ComparisonOp;

export type CashflowLl97Period =
  | '2024–2029'
  | '2030–2034'
  | '2035–2039 [MOD Floor]';

export interface AnnualCashflowRow {
  readonly year: number;
  readonly period: CashflowLl97Period;
  readonly wallMwh: number;
  readonly spaceRentUsd: number;
  readonly utilityEnergyUsd: number;
  readonly ll97Usd: number;
  readonly capexSutUsd: number;
  readonly crtUsd: number;
  readonly totalOutflowUsd: number;
  readonly effectiveUsdKwh: number;
}

export interface OriginationScheduleSummary {
  readonly startYear: number;
  readonly endYear: number;
  readonly rows: readonly AnnualCashflowRow[];
  readonly totalMwh: number;
  readonly totalSpaceRentUsd: number;
  readonly totalUtilityUsd: number;
  readonly totalLl97Usd: number;
  readonly totalCapexSutUsd: number;
  readonly totalCrtUsd: number;
  readonly grandTotalUsd: number;
  readonly blendedUsdKwh: number;
}

export type LegalShieldStatus =
  | 'REQUIRED PRE-CLOSE'
  | 'ASSUMED IN RUN'
  | 'ACTION REQUIRED'
  | 'STATUTORY EXEMPT'
  | 'N/A';

export interface LegalShieldItem {
  readonly id: string;
  readonly clause: string;
  readonly statute: string;
  readonly status: LegalShieldStatus;
  readonly detail: string;
}

export interface SiteWalkStep {
  readonly stepNumber: 1 | 2 | 3 | 4 | 5;
  readonly title: string;
  readonly targetCheck: string;
  readonly requirement: string;
  readonly modelledSummary: string;
  readonly modelledStatus: GateStatus;
  readonly passCriterion: string;
}

const resolvedMode2Cache = new WeakMap<SimResult, UnderwritingReport>();

/**
 * Computes a unique deterministic scenario seed across both Mode 1 and Mode 2 so distinct
 * rent, CapEx, LL97, or electrical overrides never collide on the Monte Carlo schedule seed.
 */
export function computeExportScenarioSeedHex(
  eff: UnderwritingReport,
  simResult?: SimResult | null,
): string {
  if (simResult) return simResult.seedHex;
  const s = eff.stack;
  const resolvedRent = resolveAnnualSpaceRentUsd(eff.parcel, eff.podItKw, s);
  const resolvedGpuCapex = s.gpuCapexUsd ?? 3_000_000 * eff.boxCount;
  const key = [
    'M1',
    eff.parcel.id,
    String(eff.podItKw),
    String(eff.boxCount),
    String(eff.loadFactor),
    s.cooling,
    s.itClass,
    String(s.fwsGlycolPct),
    s.ups,
    String(resolvePerUnitUpsKwh(s.ups, s.upsKwh)),
    s.occupancy,
    s.tapTopology,
    s.lienWaiverUcc1 ? '1' : '0',
    s.snda ? '1' : '0',
    s.ll97Strategy,
    s.powerBilling,
    String(s.bidDays),
    s.acousticPkg ? '1' : '0',
    s.ownerHasDecarbPlan ? '1' : '0',
    s.hostHasRiderJBIR ? '1' : '0',
    s.isHighTension ? '1' : '0',
    String(s.floorLevel ?? 0),
    s.assumesHost12MoIdr ? '1' : '0',
    s.dualIsoFailover ? '1' : '0',
    String(resolvedRent),
    String(resolvedGpuCapex),
  ].join('|');
  return createSeededRng(key).seedHex;
}

/**
 * Resolves a single unified UnderwritingReport so Mode 1 and Mode 2 never mix different
 * PodStackConfig states, RFP SLAs, target IXPs, or mitigation outcomes inside the same Origination Packet.
 */
export function resolveExportReport(
  report: UnderwritingReport,
  simResult?: SimResult | null,
): UnderwritingReport {
  if (!simResult) return report;
  const cached = resolvedMode2Cache.get(simResult);
  if (cached) return cached;

  const boxCount = simResult.rfp.boxCount ?? Math.max(1, Math.ceil(simResult.rfp.podItKw / 500));
  const mergedStack = {
    ...simResult.stack,
    gpuCapexUsd: simResult.stack.gpuCapexUsd ?? simResult.rfp.gpuCapexUsd,
  };
  const preThermalReport = underwriteParcel(simResult.parcel, {
    podItKw: simResult.rfp.podItKw,
    boxCount,
    loadFactor: simResult.rfp.loadFactor,
    stack: mergedStack,
    includeMonteCarlo: false,
  });
  const acMit = evaluatePeakAcousticMitigation({
    parcel: simResult.parcel,
    cooling: mergedStack.cooling,
    hasAcousticPkg: mergedStack.acousticPkg,
    boxCount,
    peakEnvelopeFanSpeedRatio: preThermalReport.thermal.peakEnvelopeFanSpeedRatio,
    envelopePeakAcoustic: preThermalReport.thermal.envelopePeakAcoustic,
  });

  const acousticMitigated = acMit.retrofitApplied && !simResult.events[2]?.hardFailure;
  const acousticRetrofitDays = simResult.events[2]?.delayDaysAdded ?? acMit.retrofitDays;
  const floodMitigated =
    simResult.parcel.sfha && !simResult.events[1]?.hardFailure;

  const rawResolved = underwriteParcel(simResult.parcel, {
    podItKw: simResult.rfp.podItKw,
    boxCount,
    loadFactor: simResult.rfp.loadFactor,
    stack: mergedStack,
    includeMonteCarlo: true,
    mode2Context: {
      rfpId: simResult.rfp.id,
      targetIxpIds: simResult.rfp.targetIxpIds,
      maxLatencyMs: simResult.rfp.maxLatencyMs,
      maxAllInPowerUsdKwh: simResult.rfp.maxAllInPowerUsdKwh,
      targetLiveDays: simResult.rfp.targetLiveDays,
      requiredSlaPct: simResult.rfp.requiredSlaPct,
      requiresZoneX: simResult.rfp.requiresZoneX,
      requiresSnda: simResult.rfp.requiresSnda,
      requiresLienWaiver: simResult.rfp.requiresLienWaiver,
      complianceRegimes: simResult.rfp.complianceRegimes,
      floodMitigated,
      acousticMitigated,
      acousticHardFailed: simResult.events[2]?.hardFailure === true,
      acousticRetrofitDays,
      mitigatedAcoustic: acMit.effectiveAcoustic,
      slippageDays: simResult.slippageDays,
    },
  });

  const resolved: UnderwritingReport =
    simResult.grade === 'F' && rawResolved.overallVerdict !== 'FAIL'
      ? { ...rawResolved, overallVerdict: 'FAIL' }
      : rawResolved;

  resolvedMode2Cache.set(simResult, resolved);
  return resolved;
}

/**
 * Generates the coherent 10-year Go-Live horizon (2027–2036 by default) annualized space rent,
 * utility tariff, CapEx sales tax (booked in Year 1 = 2027), NYC CRT, and Local Law 97 cashflow schedule.
 * Years 1–5 (2027–2031 = 3 yrs 2024–29 + 2 yrs 2030–34) reconcile 100% with the 3:2 LL97 weighting in Mode 2.
 */
export function buildOriginationSchedule(
  report: UnderwritingReport,
  simResult?: SimResult | null,
  startYear = 2027,
): OriginationScheduleSummary {
  const eff = resolveExportReport(report, simResult);
  const endYear = startYear + 9; // 10-year horizon: 2027–2036
  const annualKwh = eff.electrical.tariff.annualKwh;
  const wallMwh = annualKwh / 1000;

  // Penny-exact reconciliation with report.electrical.tariff.annualCostUsd AND simResult.allInPowerUsdKwh * annualKwh
  const utilityAnnualUsd = simResult
    ? simResult.allInPowerUsdKwh * annualKwh
    : eff.electrical.tariff.annualCostUsd;
  const spaceRentAnnualUsd = resolveAnnualSpaceRentUsd(eff.parcel, eff.podItKw, eff.stack);

  const ll97_2024 = simResult ? simResult.ll97Annual2024Usd : eff.ll97.effectiveAnnualCost2024Usd;
  const ll97_2030 = simResult ? simResult.ll97Annual2030Usd : eff.ll97.effectiveAnnualCost2030Usd;
  const capexSutUpfront = simResult ? simResult.capexSalesTaxUsd : eff.capexTax.taxUsd;
  const crtAnnual = simResult ? simResult.crtAnnualUsd : eff.crt.annualCrtUsd;

  const rows: AnnualCashflowRow[] = [];
  let totalMwh = 0;
  let totalSpaceRentUsd = 0;
  let totalUtilityUsd = 0;
  let totalLl97Usd = 0;
  let totalCapexSutUsd = 0;
  let totalCrtUsd = 0;
  let grandTotalUsd = 0;

  for (let year = startYear; year <= endYear; year++) {
    const period: CashflowLl97Period =
      year <= 2029
        ? '2024–2029'
        : year <= 2034
          ? '2030–2034'
          : '2035–2039 [MOD Floor]';
    const ll97Usd = period === '2024–2029' ? ll97_2024 : ll97_2030;
    const capexSutUsd = year === startYear ? capexSutUpfront : 0;
    const totalOutflowUsd =
      spaceRentAnnualUsd + utilityAnnualUsd + ll97Usd + capexSutUsd + crtAnnual;
    const effectiveUsdKwh = annualKwh > 0 ? totalOutflowUsd / annualKwh : 0;

    rows.push({
      year,
      period,
      wallMwh,
      spaceRentUsd: spaceRentAnnualUsd,
      utilityEnergyUsd: utilityAnnualUsd,
      ll97Usd,
      capexSutUsd,
      crtUsd: crtAnnual,
      totalOutflowUsd,
      effectiveUsdKwh,
    });

    totalMwh += wallMwh;
    totalSpaceRentUsd += spaceRentAnnualUsd;
    totalUtilityUsd += utilityAnnualUsd;
    totalLl97Usd += ll97Usd;
    totalCapexSutUsd += capexSutUsd;
    totalCrtUsd += crtAnnual;
    grandTotalUsd += totalOutflowUsd;
  }

  return {
    startYear,
    endYear,
    rows,
    totalMwh,
    totalSpaceRentUsd,
    totalUtilityUsd,
    totalLl97Usd,
    totalCapexSutUsd,
    totalCrtUsd,
    grandTotalUsd,
    blendedUsdKwh: totalMwh > 0 ? grandTotalUsd / (totalMwh * 1000) : 0,
  };
}

function buildRegimeSpecificSummary(regimes: readonly ComplianceRegime[]): {
  readonly statute: string;
  readonly detail: string;
} {
  const statutes: string[] = [];
  const actions: string[] = [];

  if (regimes.includes('HIPAA')) {
    statutes.push('45 CFR §§ 160.103 & 164.502(e) (HHS Oct 2016 Cloud Guidance)');
    actions.push(
      'execute HIPAA Business Associate Agreement (no mere-conduit exception for encrypted bare metal)',
    );
  }
  if (regimes.includes('FINRA_SEC')) {
    statutes.push('FINRA Rules 4511/3110/4370 & SEC Rule 17a-4 (17 CFR § 240.17a-4)');
    actions.push(
      'implement immutable WORM / audit-trail log retention, BCP runbook, and SEC Rule 17a-4 designated access undertaking',
    );
  }
  if (regimes.includes('NYDFS_500')) {
    statutes.push('23 NYCRR Part 500 (§§ 500.11, 500.12, 500.17; Nov 1, 2025 Second Amendment)');
    actions.push(
      'enforce universal administrative MFA, hardware asset inventory, § 500.11 vendor security addendum, and 72-hr cyber notice',
    );
  }
  if (regimes.includes('GDPR_CLOUD_ACT')) {
    statutes.push('GDPR Arts. 28/48 & US CLOUD Act (18 U.S.C. § 2713)');
    actions.push(
      'ring-fence via EU operating subsidiary + customer-exclusive root + customer-managed HSM CMEK (materially reduces — though cannot categorically immunize against — US-parent possession/custody/control compulsion under 18 U.S.C. § 2713)',
    );
  }
  if (regimes.includes('DORA')) {
    statutes.push('EU DORA Reg. (EU) 2022/2554 Arts. 28–30');
    actions.push(
      'attach DORA Art. 30 ICT third-party audit/inspection, sub-processor disclosure, incident SLA, and exit-transition schedule',
    );
  }
  if (regimes.includes('EU_AI_ACT')) {
    statutes.push('EU AI Act Reg. (EU) 2024/1689 as amended by Reg. (EU) 2026/1744');
    actions.push(
      'allocate Art. 25 compute-infrastructure role vs customer GPAI/Annex III high-risk provider obligations (Dec 2, 2027 Annex III deadline)',
    );
  }

  const labelList = regimes.map(formatComplianceRegime).join(', ');
  return {
    statute: statutes.join('; '),
    detail: `[REQUIRED PRE-CLOSE] Active run mandates ${labelList}: ${actions.join('; ')}.`,
  };
}

function fmtUsd(val: number): string {
  return formatCurrency(val, 0);
}

function isDualIsoFailoverOverridingRadialSla(
  eff: UnderwritingReport,
  simResult?: SimResult | null,
): boolean {
  if (eff.stack.dualIsoFailover !== true) return false;
  const requiredSlaPct = simResult ? simResult.rfp.requiredSlaPct : 99.95;
  return (
    !eff.electrical.reliability.meetsRequestedSlaSingleSite ||
    eff.electrical.reliability.maxHonestSinglePodSlaPct < requiredSlaPct
  );
}

/**
 * Generates the honest, jurisdiction- and regime-accurate 8-clause Legal Shield Checklist.
 * Never claims unexecuted legal instruments are already executed or "CLEARED".
 */
export function buildLegalShieldChecklist(
  report: UnderwritingReport,
  simResult?: SimResult | null,
): readonly LegalShieldItem[] {
  const eff = resolveExportReport(report, simResult);
  const p = eff.parcel;
  const stack = eff.stack;
  const regimes = simResult ? simResult.rfp.complianceRegimes : [];
  const antiResale = getUtilityAntiResaleCitation(p.utility);
  const inCrtZone = isManhattanCrtZone(p);
  const resolvedRent = resolveAnnualSpaceRentUsd(p, eff.podItKw, stack);
  const hasPublicMeteredIdr = p.kwhProv === 'MET' && p.peakProv === 'MET';
  const idrAssumed = stack.assumesHost12MoIdr === true && !hasPublicMeteredIdr;
  const dualIsoAssumed = isDualIsoFailoverOverridingRadialSla(eff, simResult);

  const taxPreconditionNote =
    p.jur === 'NYC'
      ? '[ASSUMED IN RUN — CONFIRM QUALIFICATION PRE-CLOSE: N.Y. Tax Law § 1115(a)(37) & TSB-M-00(7)S 24/7 Internet-DC API-hosting eligibility at <20 MW post-S.10642 signed 2026-12-23]'
      : p.njUezFlag
        ? '[ASSUMED IN RUN — CONFIRM QUALIFICATION PRE-CLOSE: Active NJ UEZ business certification under N.J.S.A. 52:27H-79 for $100k/yr ($6,625/yr max) entity purchase cap]'
        : 'NJ 6.625% Sales & Use Tax (N.J.S.A. 54:32B-3; N.J.S.A. 54:32B-8.13 excludes data centers) budgeted in Year 1.';

  const regimeInfo = regimes.length > 0 ? buildRegimeSpecificSummary(regimes) : null;

  return [
    {
      id: 'LS-01',
      clause: 'NJ Manufacturing Loft Lien & Commercial Distraint Waiver',
      statute:
        p.jur === 'NJ'
          ? 'N.J.S.A. § 2A:44-166 (Loft Lien) & N.J.S.A. § 2A:33-1 (Commercial Distraint)'
          : 'NJ N.J.S.A. § 2A:44-166 & § 2A:33-1 (Inapplicable in New York)',
      status:
        p.jur === 'NYC'
          ? 'N/A'
          : stack.lienWaiverUcc1
            ? 'ASSUMED IN RUN'
            : 'ACTION REQUIRED',
      detail:
        p.jur === 'NJ'
          ? stack.lienWaiverUcc1
            ? '[ASSUMED IN RUN — REQUIRED PRE-CLOSE] Obtain landlord-signed Lien & Distraint Waiver prior to GPU dock arrival (§ 2A:44-166 manufacturing-premises scope is a fact question on Class 4B warehouses, while § 2A:33-1 commercial distraint applies statewide).'
            : 'ACTION REQUIRED: Obtain landlord-signed Lien & Distraint Waiver prior to hardware delivery — NJ § 2A:33-1 commercial distraint applies statewide and, where Class 4B premises qualify as manufacturing (a site-specific fact question), § 2A:44-166 imposes a 6-month super-priority statutory loft lien.'
          : 'N/A — NJ Loft Lien is inapplicable in New York (NY has no statutory commercial landlord distraint lien; address contractual prime-lease/mortgage fixture waivers under LS-02).',
    },
    {
      id: 'LS-02',
      clause: 'Pre-Delivery Precautionary UCC-1 & Trade-Fixture Severability',
      statute:
        p.jur === 'NJ' ? 'N.J.S.A. 12A:9-505 & 12A:9-334' : 'N.Y. U.C.C. §§ 9-505 & 9-334',
      status: stack.lienWaiverUcc1 ? 'ASSUMED IN RUN' : 'ACTION REQUIRED',
      detail: stack.lienWaiverUcc1
        ? '[ASSUMED IN RUN — REQUIRED PRE-CLOSE] File Secretary of State precautionary bailor/owner UCC-1 and county fixture-severability notice classifying the bolted 10×7 ft GPU enclosure & CDU as removable personalty before dock arrival.'
        : 'ACTION REQUIRED: Missing precautionary UCC-1 and fixture waiver exposes bolted modular hardware to real-estate mortgagee fixture priority claims.',
    },
    {
      id: 'LS-03',
      clause: 'Tri-Party Mortgagee SNDA (Non-Disturbance & Removal Agreement)',
      statute:
        p.jur === 'NYC'
          ? 'NY RPAPL § 1311 (Necessary-Party Foreclosure Joinder)'
          : 'N.J.S.A. 2A:50-1 et seq. (NJ Senior Mortgage Foreclosure Extinguishment)',
      status: stack.snda ? 'ASSUMED IN RUN' : 'ACTION REQUIRED',
      detail: stack.snda
        ? p.jur === 'NYC'
          ? '[ASSUMED IN RUN — REQUIRED PRE-CLOSE] Obtain senior mortgagee Tri-Party SNDA & Equipment Removal Agreement pre-close so hosting rights are not extinguished via NY RPAPL § 1311 foreclosure joinder.'
          : '[ASSUMED IN RUN — REQUIRED PRE-CLOSE] Obtain senior mortgagee Tri-Party SNDA & Equipment Removal Agreement pre-close so hosting rights survive N.J.S.A. 2A:50-1 et seq. senior mortgage foreclosure.'
        : `ACTION REQUIRED: Missing contractual SNDA exposes subordinate hosting license to foreclosure extinguishment (${p.jur === 'NYC' ? 'NY RPAPL § 1311' : 'N.J.S.A. 2A:50-1 et seq.'}) upon landlord default.`,
    },
    {
      id: 'LS-04',
      clause: 'Non-Exclusive Equipment Hosting License & LD Proportionality',
      statute:
        p.jur === 'NYC'
          ? 'American Jewish Theatre, 203 A.D.2d 155; Nextel, 297 A.D.2d 282 (License Form) · Truck Rent-A-Center, 41 N.Y.2d 420 (1977) (NY LD Proportionality)'
          : "Thiokol Chem. Corp. v. Morris Cnty. Bd. of Tax., 41 N.J. 405 (1964) (License Form) · Wasserman's Inc. v. Twp. of Middletown, 137 N.J. 238 (1994) (NJ LD Reasonableness) / Truck Rent-A-Center, 41 N.Y.2d 420 (NY SLA Choice-of-Law)",
      status: stack.occupancy === 'non_exclusive_license' ? 'REQUIRED PRE-CLOSE' : 'ACTION REQUIRED',
      detail:
        stack.occupancy === 'non_exclusive_license'
          ? p.jur === 'NYC'
            ? '[REQUIRED PRE-CLOSE] Draft as genuine Non-Exclusive Equipment Hosting License preserving landlord safety access/relocation rights (avoiding exclusive-possession lease recharacterization); structure wrongful-revocation & guaranteed-date LDs under Truck Rent-A-Center two-prong proportionality (distinct from commercial 30-day termination outside date).'
            : "[REQUIRED PRE-CLOSE] Draft as genuine Non-Exclusive Equipment Hosting License preserving landlord safety access/relocation rights (Thiokol); structure NJ site-license LDs under Wasserman's Inc. (137 N.J. 238) reasonableness standard and NY-governed customer SLA LDs under Truck Rent-A-Center (41 N.Y.2d 420) proportionality."
          : `ACTION REQUIRED: ${formatOccupancyContract(stack.occupancy)} risks lease recharacterization or +14d prime-lender sublease consent delay.`,
    },
    {
      id: 'LS-05',
      clause: 'NYC Commercial Rent Tax & ANSI C12.20 Separate Utility Metering',
      statute: inCrtZone
        ? 'NYC Admin. Code § 11-701(6) (Licensees Taxed) & 19 RCNY § 7-01 (Separate Metering Exclusion)'
        : p.jur === 'NYC'
          ? 'NYC Admin. Code § 11-701 (Inapplicable Outside Manhattan South of 96th St)'
          : 'NYC Admin. Code § 11-701 (Inapplicable in New Jersey)',
      status: !inCrtZone
        ? 'N/A'
        : stack.powerBilling === 'cost_reimb'
          ? 'REQUIRED PRE-CLOSE'
          : 'ACTION REQUIRED',
      detail: !inCrtZone
        ? p.jur === 'NYC'
          ? 'N/A — Parcel is outside Manhattan south of the 96th Street centerline ($0 NYC Commercial Rent Tax); install revenue-grade ANSI C12.20 submeter for utility cost allocation.'
          : 'N/A — New Jersey imposes zero Commercial Rent Tax ($0 CRT); install revenue-grade ANSI C12.20 check-meter for exact pass-through utility billing.'
        : stack.powerBilling === 'cost_reimb'
          ? `[REQUIRED PRE-CLOSE] Manhattan <96th St CRT zone: install dedicated ANSI C12.20 submeter so electricity is excluded from CRT Base Rent (19 RCNY § 7-01); space rent ${fmtUsd(resolvedRent)}/yr incurs ${fmtUsd(eff.crt.annualCrtUsd)}/yr CRT (§ 11-701(6) taxes licensees >= $250k with $250k–$300k sliding credit).`
          : `ACTION REQUIRED: Unmetered/flat power fee is pulled into Manhattan CRT Base Rent (3.9% effective rate, ${fmtUsd(eff.crt.annualCrtUsd)}/yr CRT) and violates utility anti-resale tariffs.`,
    },
    {
      id: 'LS-06',
      clause: 'Electrical Tap Topology, NEC 220.87 IDR Precondition & Permitting Pathway',
      statute:
        p.jur === 'NYC'
          ? '1 RCNY § 4000-01 & 2025 NYC Electrical Code (LL 128/2024); NEC 220.87'
          : 'N.J.A.C. 5:23-2.16(a) (NJ UCC 20-Business-Day Clock); NEC 220.87',
      status: eff.permit.triggersDobEpr
        ? 'ACTION REQUIRED'
        : idrAssumed || dualIsoAssumed
          ? 'ASSUMED IN RUN'
          : 'REQUIRED PRE-CLOSE',
      detail: `${
        p.jur === 'NJ'
          ? '[REQUIRED PRE-CLOSE] File NJ UCC electrical permit (20-business-day statutory subcode review; zero NYC 1,000 kVA EPR board).'
          : eff.permit.triggersDobEpr
            ? `ACTION REQUIRED: ${eff.permit.triggerReason}`
            : `[REQUIRED PRE-CLOSE] File DOB NOW LME electrical permit for ${formatTapTopology(stack.tapTopology)} (${formatDisplayComparison(computePodInstallationKva(eff.podWallKw), '<', 1000, 0)[0]} kVA 125% continuous feeder rating < 1,000 kVA).`
      }${idrAssumed ? ' [ASSUMED IN RUN — OBTAIN 12-MO UTILITY IDR BILLS PRE-CLOSE OR ADD +35D NEC 220.87(2) LOGGER STUDY]' : ''}${dualIsoAssumed ? ' [ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA]' : ''}`,
    },
    {
      id: 'LS-07',
      clause: 'Utility Anti-Resale Tariff & CapEx Sales Tax Qualification',
      statute: `${antiResale.citation}; ${p.jur === 'NYC' ? 'N.Y. Tax Law § 1115(a)(37) & S.10642' : 'N.J.S.A. 54:32B-3 & 52:27H-79'}`,
      status: stack.powerBilling === 'cost_reimb' ? 'ASSUMED IN RUN' : 'ACTION REQUIRED',
      detail:
        stack.powerBilling === 'cost_reimb'
          ? `[REQUIRED PRE-CLOSE] Bill electricity strictly as zero-markup ANSI C12.20 pass-through reimbursement (${formatPowerBilling(stack.powerBilling)}) and verify host utility tariff redistribution authorization (${p.utility === 'CONED' ? 'ConEd SC-9 / Rider G submetering eligibility vs direct ConEd account' : `${formatUtilityName(p.utility)} submetering / non-resale rules`}). ${taxPreconditionNote}`
          : `ACTION REQUIRED: ${formatPowerBilling(stack.powerBilling)} constitutes prohibited commercial resale of electricity under ${antiResale.citation}. ${taxPreconditionNote}`,
    },
    {
      id: 'LS-08',
      clause:
        regimes.length > 0
          ? `Sectoral Sovereignty & Regulatory Addendum (${regimes.map(formatComplianceRegime).join(' · ')})`
          : 'Baseline Physical Security & Media Sanitization Protocol',
      statute:
        regimeInfo?.statute ??
        'NIST SP 800-88 Rev. 1 (Media Sanitization) & Contractual Bare-Metal Access Control',
      status: 'REQUIRED PRE-CLOSE',
      detail:
        regimeInfo?.detail ??
        '[REQUIRED PRE-CLOSE] No sectoral regulated-data addendum mandated in active run; execute physical dual-custody enclosure access controls and NIST SP 800-88 cryptographic erasure protocol.',
    },
  ];
}

function resolveActiveAcousticForExport(
  eff: UnderwritingReport,
  simResult?: SimResult | null,
): {
  readonly ac: AcousticResult;
  readonly retrofittedInMode2: boolean;
  readonly retrofitDays: number;
} {
  if (!simResult) {
    return { ac: eff.thermal.acoustic, retrofittedInMode2: false, retrofitDays: 0 };
  }
  const acMit = evaluatePeakAcousticMitigation({
    parcel: eff.parcel,
    cooling: eff.stack.cooling,
    hasAcousticPkg: eff.stack.acousticPkg,
    boxCount: eff.boxCount,
    peakEnvelopeFanSpeedRatio: eff.thermal.peakEnvelopeFanSpeedRatio,
    envelopePeakAcoustic: eff.thermal.envelopePeakAcoustic,
  });
  if (acMit.retrofitApplied && !simResult.events[2]?.hardFailure) {
    const days = simResult.events[2]?.delayDaysAdded ?? acMit.retrofitDays;
    return { ac: acMit.effectiveAcoustic, retrofittedInMode2: true, retrofitDays: days };
  }
  return { ac: acMit.effectiveAcoustic, retrofittedInMode2: false, retrofitDays: 0 };
}

/**
 * Generates the 5-Step Physical Site-Walk Verification Protocol for field engineers.
 * Strictly enforces recorded-vs-modelled provenance separation: zero "Confirmed..." or "Verified..." claims,
 * and exact direction-correct inequalities (<= vs >) with zero rounded false equalities.
 */
export function buildPhysicalSiteWalkProtocol(
  report: UnderwritingReport,
  simResult?: SimResult | null,
): readonly SiteWalkStep[] {
  const eff = resolveExportReport(report, simResult);
  const p = eff.parcel;
  const est = eff.electrical;
  const struct = eff.thermal.structural;
  const { ac, retrofittedInMode2, retrofitDays } = resolveActiveAcousticForExport(eff, simResult);
  const requiredKva125 = Math.round(computePodInstallationKva(eff.podWallKw));
  const requiredOperatingKva = Math.round(eff.podWallKw / POD_POWER_FACTOR);
  const hasPublicMeteredIdr = p.kwhProv === 'MET' && p.peakProv === 'MET';
  const idrAssumed = eff.stack.assumesHost12MoIdr === true && !hasPublicMeteredIdr;
  const dualIsoAssumed = isDualIsoFailoverOverridingRadialSla(eff, simResult);

  // Step 1: NEC 220.87 Spare vs Envelope Peak Draw (never emit rounded "392 kW < 392 kW" or "-0 kW"!)
  const signedSpare = est.headroom.signedLegalSpareKw;
  const spareCmp: CmpOp = signedSpare >= eff.podWallKw ? '>=' : '<';
  const [spareDispKw, reqDispKw] =
    signedSpare >= 0
      ? formatDisplayComparison(eff.realitySpareKw, spareCmp, eff.podWallKw, 0)
      : ['0', Math.round(eff.podWallKw).toString()];
  const step1Status: GateStatus = est.status;
  const step1Req = `[ ] VERIFY ON SITE: Photograph main service OCPD nameplate & pull 12-mo 15-min utility IDR peak bills to confirm NEC 220.87 continuous spare >= ${reqDispKw} kW (${requiredOperatingKva} kVA operating @ ${POD_POWER_FACTOR.toFixed(2)} PF / ${requiredKva125} kVA 125% continuous feeder rating)${idrAssumed ? ' [ASSUMED IN RUN — OBTAIN 12-MO UTILITY IDR BILLS PRE-CLOSE OR ADD +35D NEC 220.87(2) LOGGER STUDY]' : ''}`;
  const step1Mod = `[MODELLED: ${signedSpare < 0 ? `${formatSignedDeficitKw(signedSpare)} kW existing NEC deficit (0 kW legal spare)` : `${spareDispKw} kW legal spare`} ${spareCmp} ${reqDispKw} kW envelope peak on ${est.estimatedServiceAmps}A @ ${est.nominalVoltageV}V -> ${step1Status}]`;

  // Step 2: Voltage & Tap Topology
  const voltOk = est.voltageCheck.compatible && est.nominalVoltageV >= 460;
  const step2Status: GateStatus = !est.voltageCheck.compatible
    ? 'FAIL'
    : eff.permit.triggersDobEpr || dualIsoAssumed
      ? 'WARN'
      : 'PASS';
  const tapLabel = formatTapTopology(eff.stack.tapTopology);
  const dualIsoStepNote = dualIsoAssumed
    ? ' [ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA]'
    : '';
  const step2Req =
    p.jur === 'NYC'
      ? `[ ] VERIFY ON SITE: Confirm 265/460V 3-phase busbar (no 208Y/120V step-up) and trace spare breaker (${tapLabel}) to verify 1 RCNY § 4000-01 filing path${dualIsoStepNote}`
      : `[ ] VERIFY ON SITE: Confirm ${formatUtilityName(p.utility)} 480Y/277V 3-phase transformer nameplate, spare distribution breaker slot (${tapLabel}), and ANSI C12.20 CT clearance${dualIsoStepNote}`;
  const step2Mod = `[MODELLED: ${est.nominalVoltageV}V (${voltOk ? 'compatible 3-phase' : 'incompatible / headroom fail'}) · ${eff.permit.triggersDobEpr ? 'NYC DOB EPR required (+55d)' : p.jur === 'NYC' ? 'DOB NOW LME fast-track' : 'NJ 20-day UCC'} -> ${step2Status}]`;

  // Step 3: Structural Slab / Upper-Floor Framing & FEMA DFE (distinguishes 125 psf Light Mfg/Whse vs 250 psf Heavy Mfg)
  const step3Status: GateStatus = eff.gates[3].status;
  const floorLevel = eff.stack.floorLevel ?? 0;
  const bldgClassUp = (p.bldgClass || '').toUpperCase().trim();
  const isHeavyClass =
    bldgClassUp.startsWith('F') ||
    bldgClassUp.startsWith('E') ||
    bldgClassUp.startsWith('4B');
  const upperFloorBenchmarkPsf = isHeavyClass ? 250 : 125;
  const upperFloorOccDesc = isHeavyClass
    ? '250 psf Heavy Mfg/Storage design live-load benchmark'
    : `125 psf Light Mfg/Whse (class ${p.bldgClass || 'non-heavy'}) design live-load benchmark`;
  const bldgCodeRef =
    p.jur === 'NYC' ? '2022 NYCBC Table 1607.1' : 'NJ UCC / IBC Table 1607.1';
  const floodMitigated =
    p.sfha && Boolean(simResult && !simResult.events[1]?.hardFailure);
  const bfeDisplay =
    p.bfeFt !== null
      ? `BFE ${p.bfeFt} ft -> required ASCE 24 DFE ${p.bfeFt + 2} ft NAVD88`
      : 'BFE unrecorded in NFHL [9 ft conservative proxy -> 11 ft proxy ASCE 24 DFE; field-survey FEMA FIS profile]';
  const dfeText = p.sfha
    ? floodMitigated
      ? `FEMA Zone ${p.floodZone} SFHA mitigated via ASCE 24 Class 4 elevated steel platform to ${p.bfeFt !== null ? `DFE ${p.bfeFt + 2} ft NAVD88 (BFE ${p.bfeFt} ft + 2 ft)` : 'proxy DFE 11 ft NAVD88 (unrecorded BFE; 9 ft proxy + 2 ft)'} (+15d)`
      : `FEMA Zone ${p.floodZone} SFHA (${bfeDisplay})`
    : `FEMA Zone ${p.floodZone} (outside 100-yr SFHA)`;
  const step3Req =
    floorLevel === 0
      ? `[ ] VERIFY ON SITE: Core/verify >=6 in reinforced slab-on-grade (>=3,500–4,000 psi) stamped for >= ${struct.podEnclosurePsf.toFixed(1)} psf bare pod (>= ${struct.integratedSkidPsf.toFixed(1)} psf integrated skid w/ VRLA & Xfmr/SWGR on 70 sq ft/box; ${bldgCodeRef}) and survey finished-floor elevation vs FEMA BFE`
      : `[ ] VERIFY ON SITE: Inspect Floor ${floorLevel} structural framing & PE steel dunnage design against ${struct.floorLoadPsf.toFixed(1)} psf concentrated load (${bldgCodeRef} ${upperFloorOccDesc}) and survey building flood entry vs FEMA BFE`;
  const step3Mod = `[MODELLED: ${floorLevel === 0 ? `Ground-floor slab ${struct.podEnclosurePsf.toFixed(1)} psf bare / ${struct.integratedSkidPsf.toFixed(1)} psf integrated skid` : `Floor ${floorLevel} framing ${struct.floorLoadPsf.toFixed(1)} psf vs ${upperFloorBenchmarkPsf} psf design live load (${struct.podEnclosurePsf.toFixed(1)} psf bare / ${struct.integratedSkidPsf.toFixed(1)} psf integrated skid)`} (${pluralize(eff.boxCount, 'box', 'boxes')}) · ${dfeText} -> ${step3Status}]`;

  // Step 4: Heat-Rejection Footprint & Hemispherical / Maekawa Acoustics
  const coolingLabel = formatCoolingTopology(eff.stack.cooling);
  const glycolTag = `PG${eff.stack.fwsGlycolPct}`;
  const mode2AcousticHardFail =
    Boolean(simResult) &&
    (simResult?.events[2]?.hardFailure === true ||
      !ac.passesStatutoryBroadband ||
      !ac.passesBroadband ||
      (p.jur === 'NYC' && (!ac.passes125HzOctave || !ac.passesZrLotLine125Hz)));
  const step4Status: GateStatus =
    ac.blockers.length > 0 || mode2AcousticHardFail
      ? 'FAIL'
      : retrofittedInMode2 || ac.warnings.length > 0 || simResult?.events[2]?.status === 'WARN'
        ? 'WARN'
        : 'PASS';

  const bbOp: CmpOp = ac.passesBroadband ? '<=' : '>';
  const [bbLhs, bbRhs] = formatDisplayComparison(
    ac.splDbaAtReceiver,
    bbOp,
    ac.broadbandLimitDba,
    1,
  );
  const bbDisplay =
    ac.splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${bbLhs} dBA`;

  const octOp: CmpOp = ac.passes125HzOctave ? '<=' : '>';
  const [octLhs, octRhs] = formatDisplayComparison(
    ac.spl125HzDb,
    octOp,
    ac.octave125HzLimitDb,
    1,
  );
  const spl125Disp = ac.spl125HzDb < 20.0 ? '< 20.0 dB' : `${octLhs} dB`;

  let zrClause = '';
  if (p.jur === 'NYC' && ac.zrLotLine125HzLimitDb !== null) {
    const zrOp: CmpOp = ac.passesZrLotLine125Hz ? '<=' : '>';
    const [zrLhs, zrRhs] = formatDisplayComparison(
      ac.zrLotLineSpl125HzDb,
      zrOp,
      ac.zrLotLine125HzLimitDb,
      1,
    );
    const zrSplDisp = ac.zrLotLineSpl125HzDb < 20.0 ? '< 20.0 dB' : `${zrLhs} dB`;
    zrClause = ` & ${zrSplDisp} ${zrOp} ${zrRhs} dB @ ${Math.round(ac.zrLotLineDistFt)} ft lot line (ZR §§ 42-413/42-414)`;
  }

  let nonBlockingWarnTag = '';
  if (
    step4Status === 'WARN' &&
    !retrofittedInMode2 &&
    ac.passesBroadband &&
    (p.jur !== 'NYC' || (ac.passes125HzOctave && ac.passesZrLotLine125Hz))
  ) {
    if (p.resOverlooks && ac.warnings.some((w) => w.includes('Overlooking'))) {
      nonBlockingWarnTag = ' [overlooking R-zone windows: parapet IL = 0 dB]';
    } else if (ac.warnings.some((w) => w.includes('Narrow acoustic margin'))) {
      nonBlockingWarnTag = ' [narrow <3.0 dB margin]';
    }
  }
  const retrofitTag = retrofittedInMode2 ? ` [after barrier + silencer retrofit, +${retrofitDays}d]` : '';

  let nycBroadbandClause: string;
  if (p.jur === 'NYC' && eff.boxCount > 1) {
    const sOp: CmpOp = ac.singleDeviceSplDba <= ac.broadbandLimitDba ? '<=' : '>';
    const [sLhs, sRhs] = formatDisplayComparison(
      ac.singleDeviceSplDba,
      sOp,
      ac.broadbandLimitDba,
      1,
    );
    const sDisp =
      ac.singleDeviceSplDba < 20.0 ? '< 20.0 dBA (below ambient)' : `${sLhs} dBA`;
    const cOp: CmpOp = ac.splDbaAtReceiver <= ac.cumulativeLotLimitDba ? '<=' : '>';
    const [rawCLhs] = formatDisplayComparison(
      ac.splDbaAtReceiver,
      cOp,
      ac.cumulativeLotLimitDba,
      1,
    );
    const dCluster = Math.max(
      bbLhs.split('.')[1]?.length ?? 1,
      rawCLhs.split('.')[1]?.length ?? 1,
    );
    const [, alignedBbRhs] =
      dCluster > (bbLhs.split('.')[1]?.length ?? 1)
        ? formatDisplayComparison(ac.splDbaAtReceiver, bbOp, ac.broadbandLimitDba, dCluster)
        : [bbLhs, bbRhs];
    const [cLhs, cRhs] = formatDisplayComparison(
      ac.splDbaAtReceiver,
      cOp,
      ac.cumulativeLotLimitDba,
      dCluster,
    );
    const cDisp =
      ac.splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${cLhs} dBA`;
    const marginTargetNote =
      ac.passesStatutoryBroadband && !ac.passesBroadband
        ? `, > ${alignedBbRhs} dBA conservative host-HVAC cluster target [MOD]`
        : '';
    nycBroadbandClause = `single ${sDisp} ${sOp} ${sRhs} dBA (§ 24-227(a)), cluster ${cDisp} ${cOp} ${cRhs} dBA (§ 24-227(b))${marginTargetNote}`;
  } else {
    nycBroadbandClause = `${bbDisplay} ${bbOp} ${bbRhs} dBA (§ 24-227(a))`;
  }

  const step4Req =
    p.jur === 'NYC'
      ? eff.boxCount > 1
        ? `[ ] VERIFY ON SITE: Measure ${coolingLabel} pad sightline to nearest residential window (${Math.round(p.distToResFt)} ft) and lot line (${Math.round(ac.zrLotLineDistFt)} ft), and log 10 PM ambient + host HVAC floor against 42.0 dBA single-device (§ 24-227(a)), 45.0 dBA cumulative-lot (§ 24-227(b); 42.0 dBA conservative cluster target [MOD]), & 53.0 dB @ 125 Hz (§ 24-232) limits`
        : `[ ] VERIFY ON SITE: Measure ${coolingLabel} pad sightline to nearest residential window (${Math.round(p.distToResFt)} ft) and lot line (${Math.round(ac.zrLotLineDistFt)} ft), and log 10 PM ambient floor against 42.0 dBA (§ 24-227(a)) & 53.0 dB @ 125 Hz (§ 24-232) statutory limits`
      : `[ ] VERIFY ON SITE: Measure ${coolingLabel} pad setback to nearest residential property line (${Math.round(p.distToResFt)} ft) and log 10 PM ambient floor against 50.0 dBA nighttime limit (N.J.A.C. 7:29)`;
  const step4Mod =
    p.jur === 'NYC'
      ? `[MODELLED: ${nycBroadbandClause}, ${spl125Disp} ${octOp} ${octRhs} dB @ 125 Hz (§ 24-232)${zrClause}${nonBlockingWarnTag}${retrofitTag} -> ${step4Status}]`
      : `[MODELLED: ${bbDisplay} ${bbOp} ${bbRhs} dBA (N.J.A.C. 7:29)${nonBlockingWarnTag}${retrofitTag} -> ${step4Status}]`;

  // Step 5: Dark Fiber MPOE & Dual-Path Conduit (honors Mode 2 RFP targetIxpIds & maxLatencyMs!)
  const step5Status: GateStatus = eff.gates[4].status;
  const activeHubId = eff.fiber.nearestIxpId;
  const activeDistKm = eff.fiber.nearestDistanceKm;
  const hubLabel =
    CANONICAL_IXP_COORDS[activeHubId]?.shortName ?? activeHubId.replace(/_/g, ' ');
  const latencyTargetMs = simResult ? simResult.rfp.maxLatencyMs : 3.0;
  const latencyTargetLabel = simResult ? `${simResult.rfp.id} ceiling` : 'metro target';
  const rttOp: CmpOp = eff.fiber.nearestRoutedL3RttMs <= latencyTargetMs ? '<=' : '>';
  const [rttLhs, rttRhs] = formatDisplayComparison(
    eff.fiber.nearestRoutedL3RttMs,
    rttOp,
    latencyTargetMs,
    2,
  );
  const step5Req = `[ ] VERIFY ON SITE: Inspect MPOE & two physically diverse street telecom vaults toward ${hubLabel} with carrier splice lead time <= 30 calendar days`;
  const step5Mod = `[MODELLED: ${activeDistKm.toFixed(1)} km to ${hubLabel} · ${eff.fiber.nearestFloorRttMs.toFixed(2)} ms SMF-28 floor / ${rttLhs} ms L3 (${rttOp} ${rttRhs} ms ${latencyTargetLabel}) -> ${step5Status}]`;

  return [
    {
      stepNumber: 1,
      title: 'Main Switchboard Nameplate & 12-Month Interval Data Pull (NEC 220.87)',
      targetCheck: `Inspect main OCPD nameplate (modelled ${est.estimatedServiceAmps}A @ ${est.nominalVoltageV}V / ${Math.round(est.estimatedServiceKva)} kVA [${p.serviceProv}]) and pull 12 months of 15-min utility IDR peak demand bills (${hasPublicMeteredIdr ? 'LL84 metered baseline present' : idrAssumed ? 'ASSUMED IN RUN — obtain 12-mo utility IDR bills pre-close or add +35d NEC 220.87(2) logger study' : 'public peak absent — obtain IDR bills or run 30-day NEC 220.87(2) logger + 5d PE report'}).`,
      requirement: step1Req,
      modelledSummary: step1Mod,
      modelledStatus: step1Status,
      passCriterion: `${step1Req} · ${step1Mod}`,
    },
    {
      stepNumber: 2,
      title:
        p.jur === 'NYC'
          ? 'ConEd 265/460V Vault & 2nd-Level OCPD Line-Side Walk'
          : `${formatUtilityName(p.utility)} 480Y/277V Pad Transformer & Feeder Tap Walk`,
      targetCheck:
        p.jur === 'NYC'
          ? `Inspect ConEd street vault proximity (${p.coned460vDistFt !== null ? `${Math.round(p.coned460vDistFt)} ft` : 'verify >250m'} on ${p.conedNet ?? 'ConEd'} network${p.conedNws ? ' [NWS CONSTRAINED — 95d modal / 222d P99 / 240d max Rule 9.2 tail]' : ''}), trace 1st/2nd-level OCPD breakers, and verify ${tapLabel}.`
          : `Inspect ${formatUtilityName(p.utility)} secondary transformer nameplate (480Y/277V), main distribution panel spare breaker slots (${tapLabel}), and dedicated ANSI C12.20 submeter CT installation clearance.`,
      requirement: step2Req,
      modelledSummary: step2Mod,
      modelledStatus: step2Status,
      passCriterion: `${step2Req} · ${step2Mod}`,
    },
    {
      stepNumber: 3,
      title:
        floorLevel === 0
          ? `Ground-Floor Slab Core (${struct.podEnclosurePsf.toFixed(0)} / ${struct.integratedSkidPsf.toFixed(0)} psf) & FEMA DFE Survey`
          : `Floor ${floorLevel} Structural Framing Survey (${struct.floorLoadPsf.toFixed(0)} psf vs ${upperFloorBenchmarkPsf} psf Design Live Load) & FEMA DFE Survey`,
      targetCheck:
        floorLevel === 0
          ? `Inspect slab-on-grade concrete thickness/rebar (>=6" 4,000 psi slab) for ${pluralize(eff.boxCount, '10×7 ft (70 sq ft) enclosure', '10×7 ft (70 sq ft) enclosures')} (${struct.podEnclosurePsf.toFixed(1)} psf bare pod / ${struct.integratedSkidPsf.toFixed(1)} psf integrated skid; elevated lofts benchmarked at ${upperFloorBenchmarkPsf} psf design live load per ${bldgCodeRef}) and survey finished-floor elevation vs FEMA Zone ${p.floodZone}${p.bfeFt !== null ? ` (BFE ${p.bfeFt} ft NAVD88)` : ''}.`
          : `Inspect Floor ${floorLevel} structural bay capacity and steel dunnage framing for ${pluralize(eff.boxCount, '10×7 ft (70 sq ft) enclosure', '10×7 ft (70 sq ft) enclosures')} (${struct.podEnclosurePsf.toFixed(1)} psf bare pod / ${struct.integratedSkidPsf.toFixed(1)} psf integrated skid against ${bldgCodeRef} ${upperFloorOccDesc}) and survey building flood entry vs FEMA Zone ${p.floodZone}${p.bfeFt !== null ? ` (BFE ${p.bfeFt} ft NAVD88)` : ''}.`,
      requirement: step3Req,
      modelledSummary: step3Mod,
      modelledStatus: step3Status,
      passCriterion: `${step3Req} · ${step3Mod}`,
    },
    {
      stepNumber: 4,
      title: `${coolingLabel} Footprint, Sightline / Overlooking R-Zone Window & 125 Hz Acoustic Survey`,
      targetCheck: `Measure yard pad or roof dunnage clearance for ${glycolTag} dual-loop ${coolingLabel}, inspect line-of-sight to nearest residential receiver (${Math.round(p.distToResFt)} ft${p.nearestResZone ? ` · ${p.nearestResZone}` : ''}${p.resOverlooks ? ' · OVERLOOKING WINDOWS' : ''}), and log ambient 10 PM 125 Hz / dBA floor.`,
      requirement: step4Req,
      modelledSummary: step4Mod,
      modelledStatus: step4Status,
      passCriterion: `${step4Req} · ${step4Mod}`,
    },
    {
      stepNumber: 5,
      title: 'Dark Fiber Entry Vault & Dual-Path Conduit Walk',
      targetCheck: `Inspect street telecom vault / MPOE conduit entry, check active lit/dark carrier presence (Zayo, Crown Castle, Lightpath, Cross River) and diverse dual-entry pathways toward ${hubLabel} (${activeDistKm.toFixed(1)} km · ${eff.fiber.nearestFloorRttMs.toFixed(2)} ms SMF-28 floor / ${eff.fiber.nearestRoutedL3RttMs.toFixed(2)} ms L3).`,
      requirement: step5Req,
      modelledSummary: step5Mod,
      modelledStatus: step5Status,
      passCriterion: `${step5Req} · ${step5Mod}`,
    },
  ];
}

export function buildOriginationFilename(parcel: ParcelRecord, seedHex: string): string {
  const cleanId = parcel.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  const cleanSeed = seedHex.replace(/^#/, '').toLowerCase();
  return `antemyth-origination-${cleanId}-${cleanSeed}.md`;
}

/**
 * Generates the complete Site Origination Packet Markdown covering all 7 sections
 * with zero raw snake_case tokens, zero -0.0%, zero NJ mailAddr leaks, and full 6-artifact SHA-256 stamps.
 */
export function buildOriginationMarkdown(
  report: UnderwritingReport,
  provenance: ProvenanceManifest,
  simResult?: SimResult | null,
): string {
  const eff = resolveExportReport(report, simResult);
  const p = eff.parcel;
  // Format NJ PAMS PIN cleanly with hyphens in prose/tables so zero snake_case tokens leak
  const formattedId =
    p.jur === 'NYC' ? formatParcelId(p) : p.id.replace(/_/g, '-');
  const mcSeedHex = eff.monteCarlo ? eff.monteCarlo.seedHex : 'N/A (MC disabled)';
  const scenarioSeedHex = computeExportScenarioSeedHex(eff, simResult);
  const schedule = buildOriginationSchedule(eff, simResult, 2027);
  const legalItems = buildLegalShieldChecklist(eff, simResult);
  const siteWalk = buildPhysicalSiteWalkProtocol(eff, simResult);
  const { ac: activeAc } = resolveActiveAcousticForExport(eff, simResult);
  const isRedactedOwner = p.ownerProv === 'REDACTED' || p.jur === 'NJ' || !p.owner.trim();
  // NJ Daniel's Law (P.L. 2020, c. 125): strictly suppress mailAddr on all NJ / REDACTED parcels
  const ownerDisplay = isRedactedOwner
    ? `[REDACTED — NJ DANIEL'S LAW P.L. 2020, c. 125]`
    : `${p.owner} [${p.ownerProv}]`;

  const paretoText =
    simResult === null || simResult === undefined
      ? ''
      : simResult.paretoEfficiencyPct !== null
        ? `${simResult.paretoEfficiencyPct.toFixed(1)}% Pareto`
        : 'N/A (No Feasible Benchmark)';

  const bldgCodeRef =
    p.jur === 'NYC' ? '2022 NYCBC Table 1607.1' : 'NJ UCC / IBC Table 1607.1';
  const spl125Disp =
    activeAc.spl125HzDb < 20.0 ? '< 20.0 dB' : `${activeAc.spl125HzDb.toFixed(1)} dB`;
  const zrLotDisp =
    activeAc.zrLotLineSpl125HzDb < 20.0
      ? '< 20.0 dB'
      : `${activeAc.zrLotLineSpl125HzDb.toFixed(1)} dB`;

  const lines: string[] = [
    `# ANTEMYTH // DATUM — SITE ORIGINATION PACKET`,
    ``,
    `> **Parcel:** ${p.addr} (${p.muni}, ${p.submarket} · ${p.jur})  `,
    `> **Identifier:** ${p.jur === 'NYC' ? 'NYC BBL' : 'NJ PAMS PIN'} \`${formattedId}\` · **Overall Verdict:** \`${eff.overallVerdict}\`${simResult ? ` · **Simulator Rating:** \`${simResult.grade} (${simResult.gradeLabel})\` (${simResult.rfp.id})` : ''}  `,
    `> **Scenario Seed:** \`${scenarioSeedHex} [DET]\` · **Monte Carlo Seed:** \`${mcSeedHex} [DET]\` · **Data Snapshot:** \`${provenance.buildTimestamp}\``,
    ``,
    `---`,
    ``,
    `## 1. Parcel Identity & Provenance Ledger`,
    ``,
    `| Field | Recorded / Modelled Value | Provenance |`,
    `| :--- | :--- | :---: |`,
    `| Street Address & Municipality | ${p.addr}, ${p.muni} (${p.submarket}, ${p.jur}) | [REC] |`,
    `| Tax Parcel ID (${p.jur === 'NYC' ? 'BBL' : 'PAMS PIN'}) | \`${formattedId}\` (\`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}\`) | [REC] |`,
    `| Zoning & Building Class | \`${p.zoning}\` · Class \`${p.bldgClass}\` · Land Use \`${p.landUse}\`${p.njseaFlag ? ' · NJSEA Meadowlands' : ''}${p.njUezFlag ? ' · NJ UEZ' : ''} | [REC] |`,
    `| Gross Building Area / Lot Area | ${p.bldgSf.toLocaleString('en-US')} sq ft / ${p.lotSf.toLocaleString('en-US')} sq ft | [${p.areaProv}] |`,
    `| Recorded Owner Entity | ${ownerDisplay} | [${p.ownerProv}] |`,
    `| Electric Utility & ISO Zone | ${formatUtilityName(p.utility)} (${formatIsoZone(p.isoZone)})${p.conedNet ? ` · ConEd Network: ${p.conedNet}${p.conedNws ? ' [NWS]' : p.conedLsrv ? ' [LSRV]' : ''}` : ''} | [${p.gridProv}] |`,
    `| ConEd 460V Vault / Service Tier | ${p.jur === 'NYC' ? `460V Vault: ${p.coned460vDistFt !== null ? `${Math.round(p.coned460vDistFt)} ft` : 'None <250m'} · DOB Tier: ${p.dobSwitchTier}` : `NJDEP Utility Territory Polygon [REC]; Feeder Headroom [UNAVAIL]; Secondary Bus Modelled [MOD]`} | [${p.serviceProv}] |`,
    `| Annual Electricity / Peak Demand | ${p.annualKwh !== null ? `${Math.round(p.annualKwh).toLocaleString('en-US')} kWh/yr` : 'Modelled'} [${p.kwhProv}] · Peak: ${p.peakKw !== null ? `${Math.round(p.peakKw)} kW` : 'Modelled'} [${p.peakProv}] | [${p.peakProv}] |`,
    `| FEMA Flood Hazard / Res Setback | FEMA Zone \`${p.floodZone}\`${p.sfha ? ' (100-yr SFHA)' : ''} [${p.floodProv}] · Nearest Residential: ${Math.round(p.distToResFt)} ft [DER] | [${p.floodProv}] |`,
    ``,
    `## 2. 6-Gate Underwriting Verdict Matrix`,
    ``,
    `| Gate | Domain | Status | Metric Summary | Primary Citation / Basis |`,
    `| :---: | :--- | :---: | :--- | :--- |`,
  ];

  for (const g of eff.gates) {
    const primaryCitation = g.proofs[0]?.citation ?? g.detail;
    lines.push(
      `| **${g.id}** | ${g.name} | **${g.status}** | ${g.headline} | ${primaryCitation} |`,
    );
  }

  const spareLine =
    eff.electrical.headroom.signedLegalSpareKw < 0
      ? `0 kW legal spare (${formatSignedDeficitKw(eff.electrical.headroom.signedLegalSpareKw)} kW existing NEC deficit)`
      : `${Math.round(eff.realitySpareKw)} kW`;

  lines.push(
    ``,
    `- **Naive 4.0 W/sq ft vs. Reality Spare Delta:** Naive \`${Math.round(eff.naiveSpareKw)} kW\` → NEC 220.87 Reality \`${spareLine}\` (Pod Envelope Peak Wall Draw: \`${Math.round(eff.podWallKw)} kW\` across ${pluralize(eff.boxCount, 'enclosure', 'enclosures')}).${eff.electrical.dobFilingKvaDiscrepancyNote ? ` *Note: ${eff.electrical.dobFilingKvaDiscrepancyNote}*` : ''}`,
    eff.monteCarlo
      ? `- **Monte Carlo Go-Live (N=${eff.monteCarlo.draws}, ${mcSeedHex}):** P50 \`${Math.round(eff.monteCarlo.p50Days)}d\` · P90 \`${Math.round(eff.monteCarlo.p90Days)}d\` · P99 \`${Math.round(eff.monteCarlo.p99Days)}d\` (NEC 220.87 Study: \`${eff.monteCarlo.components.necLoadStudyDays}d\`).`
      : `- **Monte Carlo Go-Live:** \`N/A (Monte Carlo schedule disabled in caller options)\`.`,
  );

  const dualIsoAssumed = isDualIsoFailoverOverridingRadialSla(eff, simResult);
  if (simResult) {
    const cleanedBreaches = simResult.hardBreaches.map((b) => b.replace(/\.+$/, ''));
    const breachNote =
      cleanedBreaches.length > 0
        ? ` · Hard Breaches (${cleanedBreaches.length}): ${cleanedBreaches.join('; ')}`
        : '';
    const dualIsoNote = dualIsoAssumed
      ? ` · SLA Override: \`[ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA]\` (single-site radial feeder ceiling is \`${eff.electrical.reliability.maxHonestSinglePodSlaPct.toFixed(2)}%\`; paired secondary ISO site reservation/replication cost excluded from single-pod P&L)`
      : '';
    lines.push(
      `- **Mode 2 Simulator (${simResult.rfp.id} — ${simResult.rfp.name}):** Grade \`${simResult.grade} (${simResult.gradeLabel})\` (${paretoText}), 5-Yr Net Margin \`${formatSignedCurrency(simResult.netMargin5YrKwMo, 1)}/kW-mo\` (Pre-GPU Infra Margin \`${formatSignedCurrency(simResult.infraContributionMarginKwMo, 1)}/kW-mo\` minus GPU Amortization \`$${simResult.gpuAmortizationKwMo.toFixed(1)}/kW-mo\`), Bid \`${simResult.stack.bidDays}d\` vs Det Live \`${simResult.actualLiveDays}d\` (LD \`${fmtUsd(simResult.totalLdUsd)}\`)${dualIsoNote}${breachNote}.`,
    );
  } else if (dualIsoAssumed) {
    lines.push(
      `- **Feeder SLA Precondition:** \`[ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA]\` (single-site radial feeder ceiling is \`${eff.electrical.reliability.maxHonestSinglePodSlaPct.toFixed(2)}%\`; paired secondary ISO site reservation/replication cost excluded from single-pod P&L).`,
    );
  }

  const totalPodSqFt = 70 * eff.boxCount;
  const footprintSummary =
    eff.boxCount === 1
      ? '`10\'-0" × 7\'-0"` (`70 sq ft`) pod'
      : `${eff.boxCount} × \`10'-0" × 7'-0"\` pods (\`${totalPodSqFt} sq ft\` total)`;

  lines.push(
    ``,
    `## 3. Parametric 10×7 Enclosure, Thermal (ε-NTU), Acoustic & Fire Specification`,
    ``,
    `- **Enclosure Footprint & Slab Loading:** ${footprintSummary} · Bare Pod \`${eff.thermal.structural.podEnclosurePsf.toFixed(1)} psf\` / Integrated Skid \`${eff.thermal.structural.integratedSkidPsf.toFixed(1)} psf\` · Status: \`${eff.thermal.structural.status}\` (${bldgCodeRef}).`,
    `- **Thermal Loop (ε-NTU Counterflow + Outdoor PG${eff.stack.fwsGlycolPct} ${eff.thermal.freezeLoop.freezePointC.toFixed(1)}°C [${eff.thermal.freezeLoop.status}]):** Cooling \`${formatCoolingTopology(eff.stack.cooling)}\` · IT Class \`${eff.stack.itClass}\` · Annual Mean PUE \`${eff.thermal.annualMeanPue.toFixed(3)}\` · August 96°F PUE \`${Number.isFinite(eff.thermal.aug96Point.pue) ? eff.thermal.aug96Point.pue.toFixed(3) : 'TRIP'}\` · Envelope Peak Draw \`${eff.podWallKw.toFixed(0)} kW\` · Aug 96°F GPU Derate \`${formatDeratePct(eff.thermal.aug96Point.deratePct)}\` · EC Fan \`${Math.round(eff.thermal.aug96Point.fanSpeedRatio * 100)}%\` RPM.`,
    `- **Hemispherical Acoustic Compliance (Q=2, -8 dB + Maekawa 125 Hz):** \`${activeAc.splDisplayFormatted}\` vs \`${activeAc.broadbandLimitDba.toFixed(0)} dBA\` limit at \`${Math.round(p.distToResFt)} ft\` · 125 Hz Octave \`${spl125Disp}\` vs \`${activeAc.octave125HzLimitDb.toFixed(0)} dB\`${p.jur === 'NYC' && activeAc.zrLotLine125HzLimitDb !== null ? ` (§ 24-232) · Lot-Line 125 Hz \`${zrLotDisp}\` vs \`${activeAc.zrLotLine125HzLimitDb.toFixed(0)} dB\` @ \`${Math.round(activeAc.zrLotLineDistFt)} ft\` (ZR §§ 42-413/42-414)` : ''} (${p.resOverlooks ? 'Overlooking R-Zone Windows: Parapet IL = 0 dB' : 'Non-Overlooked'}).`,
    `- **UPS / Fire Chemistry (${p.jur === 'NYC' ? '1 RCNY § 3616-07' : 'NJ UCC / NFPA 855'}):** \`${formatUpsArchitecture(eff.stack.ups, eff.stack.ups === 'flywheel' ? undefined : eff.thermal.fireUps.upsKwh / Math.max(1, eff.thermal.fireUps.upsUnits))}\` (\`${eff.thermal.fireUps.upsKwh.toFixed(1)} kWh\` across ${pluralize(eff.thermal.fireUps.upsUnits, 'unit', 'units')}) — Status: \`${eff.thermal.fireUps.status}\`.`,
    `- **Water / Legionella Gate (${p.jur === 'NYC' ? 'NYC LL77 & LL159/2025' : 'ASHRAE 188 / NJ Plumbing Subcode'}):** Status \`${eff.thermal.waterLl77.status}\` (${eff.thermal.waterLl77.reason}).`,
    ``,
    `## 4. 2027–2036 Go-Live Tariff, Space Rent, CapEx Sales Tax & LL97 Cashflow Schedule`,
    ``,
    `- **Tariff Basis:** \`${formatTariffSchedule(eff.electrical.tariff.scheduleCode, p.utility)}\` @ \`$${(simResult ? simResult.allInPowerUsdKwh : eff.electrical.tariff.allInUsdKwh).toFixed(4)}/kWh\` · **Space Rent:** ${fmtUsd(schedule.rows[0]?.spaceRentUsd ?? 0)}/yr · **CapEx Sales Tax (Yr 1):** ${fmtUsd(schedule.totalCapexSutUsd)} (${p.jur === 'NYC' ? 'N.Y. Tax Law § 1115(a)(37) <20 MW post-S.10642 [ASSUMED IN RUN — CONFIRM TSB-M-00(7)S PRE-CLOSE]' : p.njUezFlag ? 'NJ 6.625% SUT minus $6,625 UEZ cap [ASSUMED IN RUN — CONFIRM UEZ CERT PRE-CLOSE]' : 'NJ 6.625% SUT / N.J.S.A. 54:32B-3'}) · **LL97 Status:** \`${formatLl97Status(eff.ll97.statusCode)}\`${eff.ll97.statusCode === 'COVERED_ARTICLE_320' ? ` — Strategy: \`${formatLl97Strategy(eff.stack.ll97Strategy)}\`` : ''}.`,
    `- **Constant-Dollar Tariff & Eligibility Horizon Note:** \`2027–2036\` utility rates (${
      p.utility === 'CONED'
        ? 'ConEd RY2 delivery/ICAP/MAC blend'
        : p.utility === 'PSEG'
          ? eff.electrical.tariff.scheduleCode === 'LPL_S_RSCP'
            ? 'PSE&G LPL-Secondary delivery (incl. temporary ZEC refund schedule) & 10.938¢/kWh BGS-RSCP fixed 3-yr auction supply; <500 kW BGS-RSCP vs >=500 kW BGS-CIEP classification uses modelled site peak as a proxy for PJM Nov 1 Peak Load Share (PLS)'
            : 'PSE&G LPL delivery (incl. temporary ZEC refund schedule) & BGS-CIEP $52/MWh PJM LMP supply; 500 kW BGS-RSCP vs BGS-CIEP classification uses modelled site peak as a proxy for PJM Nov 1 Peak Load Share (PLS)'
          : `${formatUtilityName(p.utility)} [MODELLED PROXY] tariff & $52/MWh PJM LMP`
    })${eff.ll97.statusCode === 'COVERED_ARTICLE_320' && eff.stack.ll97Strategy === 'tier4_rec' ? ' and `$35.52/MWh` Tier 4 REC pricing' : ''} are modelled in constant 2027 real terms \`[MOD]\`.`,
    `- **Post-2034 Statutory Floor Note:** Years \`2035–2036\` carry the verified \`2030–2034\` \`1 RCNY § 103-14\` emissions factor floor tagged \`[MOD: § 28-320.3.4 rulemaking pending]\` ($0 on NJ and LL97-exempt NYC parcels).`,
    ``,
    `| Year | LL97 Period | Wall MWh | Space Rent | Utility Energy | LL97 Compliance | CapEx SUT | NYC CRT | Total Outflow | Eff. $/kWh |`,
    `| :---: | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
  );

  for (const r of schedule.rows) {
    lines.push(
      `| ${r.year} | ${r.period} | ${Math.round(r.wallMwh).toLocaleString('en-US')} | ${fmtUsd(r.spaceRentUsd)} | ${fmtUsd(r.utilityEnergyUsd)} | ${fmtUsd(r.ll97Usd)} | ${fmtUsd(r.capexSutUsd)} | ${fmtUsd(r.crtUsd)} | ${fmtUsd(r.totalOutflowUsd)} | $${r.effectiveUsdKwh.toFixed(4)} |`,
    );
  }

  lines.push(
    `| **TOTAL** | **${schedule.startYear}–${schedule.endYear}** | **${Math.round(schedule.totalMwh).toLocaleString('en-US')}** | **${fmtUsd(schedule.totalSpaceRentUsd)}** | **${fmtUsd(schedule.totalUtilityUsd)}** | **${fmtUsd(schedule.totalLl97Usd)}** | **${fmtUsd(schedule.totalCapexSutUsd)}** | **${fmtUsd(schedule.totalCrtUsd)}** | **${fmtUsd(schedule.grandTotalUsd)}** | **$${schedule.blendedUsdKwh.toFixed(4)}** |`,
    ``,
    `## 5. Legal Shield Checklist`,
    ``,
    `| ID | Clause / Shield | Status | Statutory Authority | Origination Action |`,
    `| :---: | :--- | :---: | :--- | :--- |`,
  );

  for (const item of legalItems) {
    lines.push(
      `| ${item.id} | ${item.clause} | **${item.status}** | ${item.statute} | ${item.detail} |`,
    );
  }

  lines.push(
    ``,
    `## 6. 5-Step Physical Site-Walk Verification Protocol`,
    ``,
  );

  for (const step of siteWalk) {
    lines.push(
      `${step.stepNumber}. **${step.title}**  `,
      `   - *Field Inspection:* ${step.targetCheck}  `,
      `   - *Verification Gate:* ${step.passCriterion}`,
    );
  }

  lines.push(
    ``,
    `## 7. Data Provenance & SHA-256 Digest Stamp (All 6 Static Artifacts + Seeds)`,
    ``,
    `- **Project / Schema:** \`${provenance.project}\` · Schema \`v${provenance.schemaVersion}\` · Build Timestamp \`${provenance.buildTimestamp}\``,
    `- **Deterministic Seeds:** Scenario Seed \`${scenarioSeedHex}\` · Monte Carlo Schedule Seed \`${mcSeedHex}\`${eff.monteCarlo ? ` (\`${eff.monteCarlo.draws}\` Mulberry32 draws)` : ''}`,
    `- **Corridor Snapshot:** \`${provenance.counts.totalParcels.toLocaleString('en-US')}\` real parcels (\`${provenance.counts.nycTotal.toLocaleString('en-US')}\` NYC · \`${provenance.counts.njTotal.toLocaleString('en-US')}\` NJ) · \`${provenance.upstreamSources.length}\` zero-key public endpoints`,
  );

  for (const [artifactName, info] of Object.entries(provenance.artifacts)) {
    lines.push(
      `- \`${artifactName}\` · \`sha256:${info.sha256}\` (${(info.gzipBytes / 1024).toFixed(1)} KB gz)`,
    );
  }
  if (!('provenance.json' in provenance.artifacts)) {
    lines.push(
      `- \`provenance.json\` · \`sha256:${PROVENANCE_JSON_SHA256}\` (${(PROVENANCE_JSON_RAW_BYTES / 1024).toFixed(1)} KB raw manifest)`,
    );
  }

  lines.push(``);
  return lines.join('\n');
}
