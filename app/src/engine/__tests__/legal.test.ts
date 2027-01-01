import { describe, expect, it } from 'vitest';
import {
  computeCapexSalesTax,
  computeCrtLiability,
  computeLl97Exposure,
  evaluateLegalShield,
  evaluatePermittingClock,
  evaluateZoningGate,
} from '../legal';
import type { ParcelRecord } from '../types';

function makeSyntheticFixtureParcel(overrides: Partial<ParcelRecord>): ParcelRecord {
  return {
    id: '4000000001',
    jur: 'NYC',
    submarket: 'QN',
    muni: 'QUEENS',
    addr: 'TEST FIXTURE',
    lat: 40.74,
    lon: -73.94,
    owner: 'TEST LLC',
    ownerProv: 'REC',
    mailAddr: null,
    zoning: 'M1-4',
    bldgClass: 'E1',
    landUse: '06',
    bldgSf: 100000,
    areaProv: 'REC',
    lotSf: 100000,
    floors: 1,
    yearBuilt: 1965,
    imprvtVal: 4000000,
    njseaFlag: false,
    njUezFlag: false,
    crtZone: false,
    ll84Year: 2025,
    espmType: 'Non-Refrigerated Warehouse',
    annualKwh: 876000,
    kwhProv: 'MET',
    peakKw: 250,
    peakProv: 'MET',
    loadFactor: 0.4,
    peakMonth: 'Aug',
    augSeasonality: 1.15,
    ghgTons: 250,
    isCampusAlloc: false,
    sameLotGsf: 100000,
    utility: 'CONED',
    isoZone: 'NYISO_J',
    conedNet: 'Long Island City',
    conedLsrv: false,
    conedNws: false,
    coned460vDistFt: 120,
    coned460vCap: '> 1000 kVA',
    coned460vCount250m: 3,
    gridProv: 'REC',
    dobSwitchTier: '>1200A',
    dobFloorKva: 1500,
    dobUtilNotify: false,
    dobJobCount: 1,
    dobLatestDate: '2025-01-01',
    serviceProv: 'REC',
    floodZone: 'X',
    sfha: false,
    bfeFt: null,
    floodProv: 'REC',
    distToResFt: 250,
    nearestResZone: 'R6B',
    adjResZone: false,
    resOverlooks: false,
    nearestIxpId: '60HUD',
    nearestIxpKm: 4.5,
    dist60HudKm: 4.5,
    dist111EighthKm: 4.0,
    distNy4Km: 9.5,
    ...overrides,
  };
}

describe('Legal, LL97, Permitting, Tax & Security Stack Engine', () => {
  it('reproduces exact 1 RCNY § 103-14 LL97 area-weighting trap, Decarb Plan REC lockout & <=25k / NJ $0 exemptions', () => {
    // 100,000 sf Non-Refrigerated Warehouse + 70 sf DC + 500 kW wall @ 100% LF
    const covered = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 100000,
      sameLotTotalGsf: 100000,
      espmCategory: 'NonRefrigeratedWarehouse',
      baselineTco2e: 427.4, // Baseline already at warehouse cap to verify pure incremental box penalty
      ownerHasDecarbPlan: false,
      boxWallKw: 500,
      loadFactor: 1.0,
      boxFootprintSf: 70,
      strategy: 'tier4_rec',
    });

    expect(covered.statusCode).toBe('COVERED_ARTICLE_320');
    expect(covered.netCapAdded2024).toBeCloseTo(1.37, 2);
    expect(covered.boxMwhYr).toBeCloseTo(4380.0, 1);
    expect(covered.boxEmissions2024Tco2e).toBeCloseTo(1265.65, 1);
    expect(covered.rawBoxPenalty2024Usd).toBeCloseTo(339195, -1);
    expect(covered.rawBoxPenalty2030Usd).toBeCloseTo(170207, -1);
    expect(covered.grossBoxTier4RecCost2024Usd).toBeCloseTo(155578, -1);
    // Net incremental REC subtracts the exact 70 sf DC area-weighted cap credit (+1.3685 tCO2e = $168.22)
    expect(covered.tier4RecCost2024Usd).toBeCloseTo(155409, -1);
    expect(covered.effectiveAnnualCost2024Usd).toBeCloseTo(155409, -1);
    expect(covered.beneficialElectrificationCreditTco2e).toBe(0);

    // May 1, 2025 Decarbonization Plan blocks Tier 4 RECs -> full $268/t penalty & FAIL!
    const decarbBlocked = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 100000,
      sameLotTotalGsf: 100000,
      espmCategory: 'NonRefrigeratedWarehouse',
      baselineTco2e: 427.4,
      ownerHasDecarbPlan: true,
      boxWallKw: 500,
      loadFactor: 1.0,
      strategy: 'tier4_rec',
    });
    expect(decarbBlocked.recBlockedByDecarbPlan).toBe(true);
    expect(decarbBlocked.gateStatus).toBe('FAIL');
    expect(decarbBlocked.rawBoxPenalty2024Usd).toBeCloseTo(339195, -1);
    // Incremental raw penalty = $339,195.15 minus ($268 * 1.3685 tCO2e 70 sf DC cap credit = $366.76) = $338,828.40
    expect(decarbBlocked.effectiveAnnualCost2024Usd).toBeCloseTo(338828, -1);

    // <= 25,000 gsf NYC standalone (sameLot <= 50,000) -> $0 EXEMPT
    const nycSmall = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 22000,
      sameLotTotalGsf: 22000,
      boxWallKw: 500,
      loadFactor: 1.0,
    });
    expect(nycSmall.statusCode).toBe('EXEMPT_NYC_SMALL');
    expect(nycSmall.effectiveAnnualCost2024Usd).toBe(0);
    expect(nycSmall.effectiveAnnualCost2030Usd).toBe(0);

    // Northern NJ any size -> $0 EXEMPT
    const njAny = computeLl97Exposure({
      jur: 'NJ',
      buildingGsf: 250000,
      boxWallKw: 500,
      loadFactor: 1.0,
    });
    expect(njAny.statusCode).toBe('EXEMPT_NJ');
    expect(njAny.effectiveAnnualCost2024Usd).toBe(0);
  });

  it('enforces 1 RCNY § 4000-01 DOB EPR trigger on BOTH pod >= 1,000 kVA AND existing >= 1,000 kVA upstream 2nd-level OCPD tap vs NJ 20-day clock', () => {
    // Trigger 1: pod >= 1,000 kVA
    const eprByPod = evaluatePermittingClock({
      jur: 'NYC',
      podKva: 1050,
      hostServiceKva: 900,
      tapTopology: 'downstream_2nd_ocpd',
    });
    expect(eprByPod.triggersDobEpr).toBe(true);
    expect(eprByPod.eprFeeUsd).toBe(650);

    // Trigger 2: 400 kW pod (< 1,000 kVA) tapping existing >= 1,000 kVA service at/upstream of 2nd-level OCPD
    const eprBy2ndOcpd = evaluatePermittingClock({
      jur: 'NYC',
      podKva: 450,
      hostServiceKva: 1200,
      tapTopology: 'upstream_2nd_ocpd',
    });
    expect(eprBy2ndOcpd.triggersDobEpr).toBe(true);

    // Bypass: tapping downstream of 2nd-level OCPD with pod < 1,000 kVA
    const nycBypass = evaluatePermittingClock({
      jur: 'NYC',
      podKva: 450,
      hostServiceKva: 1200,
      tapTopology: 'downstream_2nd_ocpd',
    });
    expect(nycBypass.triggersDobEpr).toBe(false);
    expect(nycBypass.status).toBe('PASS');

    // NJ N.J.A.C. 5:23-2.16(a) 20-business-day statutory clock even above 1,000 kVA
    const njClock = evaluatePermittingClock({
      jur: 'NJ',
      podKva: 1100,
      hostServiceKva: 2500,
      tapTopology: 'upstream_2nd_ocpd',
    });
    expect(njClock.triggersDobEpr).toBe(false);
    expect(njClock.statutoryClockBusinessDays).toBe(20);
    expect(njClock.status).toBe('PASS');
  });

  it('enforces NYC CRT § 11-701(6) licensee inclusion + 19 RCNY § 7-01 separate metering carve-out', () => {
    // Below 96th St: calling it a License does NOT exempt CRT when taxable base rent >= $250k
    const crtUnmetered = computeCrtLiability({
      jur: 'NYC',
      crtZone: true,
      occupancy: 'non_exclusive_license',
      baseSpaceRentUsdYr: 150000,
      annualPowerReimbUsdYr: 500000,
      powerBilling: 'flat_markup',
    });
    expect(crtUnmetered.powerExcludedBySeparateMetering).toBe(false);
    expect(crtUnmetered.taxableBaseRentUsdYr).toBe(650000);
    expect(crtUnmetered.annualCrtUsd).toBeCloseTo(650000 * 0.039, 1);

    // Separate ANSI C12.20 metering (19 RCNY § 7-01) excludes $500k power -> base rent $150k < $250k -> $0 CRT!
    const crtMetered = computeCrtLiability({
      jur: 'NYC',
      crtZone: true,
      occupancy: 'non_exclusive_license',
      baseSpaceRentUsdYr: 150000,
      annualPowerReimbUsdYr: 500000,
      powerBilling: 'cost_reimb',
    });
    expect(crtMetered.powerExcludedBySeparateMetering).toBe(true);
    expect(crtMetered.taxableBaseRentUsdYr).toBe(150000);
    expect(crtMetered.annualCrtUsd).toBe(0);

    // Direct >= $300k base space rent on License below 96th St IS taxed at 3.9%
    const crtLicenseDirect = computeCrtLiability({
      jur: 'NYC',
      crtZone: true,
      occupancy: 'non_exclusive_license',
      baseSpaceRentUsdYr: 320000,
      annualPowerReimbUsdYr: 500000,
      powerBilling: 'cost_reimb',
    });
    expect(crtLicenseDirect.annualCrtUsd).toBeCloseTo(320000 * 0.039, 1);
  });

  it('enforces NJ 6.625% CapEx sales tax (UEZ $6,625/yr cap) vs NY § 1115(a)(37) (<20 MW), NJ Loft Lien & Anti-Resale hard fail', () => {
    const njTax = computeCapexSalesTax({
      jur: 'NJ',
      gpuCapexUsd: 3000000,
      njUezFlag: false,
    });
    expect(njTax.taxUsd).toBeCloseTo(198750, 0);

    const njUezTax = computeCapexSalesTax({
      jur: 'NJ',
      gpuCapexUsd: 3000000,
      njUezFlag: true,
    });
    expect(njUezTax.uezReliefUsd).toBe(6625);
    expect(njUezTax.taxUsd).toBeCloseTo(192125, 0);

    const nyTax = computeCapexSalesTax({
      jur: 'NYC',
      gpuCapexUsd: 3000000,
      njUezFlag: false,
      podMw: 0.5,
    });
    expect(nyTax.taxUsd).toBe(0);

    // NJ Loft Lien N.J.S.A. § 2A:44-166 without Lien Waiver + UCC-1 -> HARD FAIL
    const njParcel = makeSyntheticFixtureParcel({
      jur: 'NJ',
      utility: 'PSEG',
      isoZone: 'PJM_PS',
      njseaFlag: true,
      zoning: 'NJSEA-MEADOWLANDS',
    });
    const njNoWaiver = evaluateLegalShield({
      parcel: njParcel,
      occupancy: 'non_exclusive_license',
      lienWaiverUcc1: false,
      snda: true,
      powerBilling: 'cost_reimb',
    });
    expect(njNoWaiver.hardFailure).toBe(true);
    expect(njNoWaiver.violatedStatutes.some((s) => s.includes('2A:44-166'))).toBe(true);

    // Anti-Resale flat markup -> HARD FAIL in both NYC and NJ
    const nycResale = evaluateLegalShield({
      parcel: makeSyntheticFixtureParcel({}),
      occupancy: 'non_exclusive_license',
      lienWaiverUcc1: true,
      snda: true,
      powerBilling: 'flat_markup',
    });
    expect(nycResale.hardFailure).toBe(true);
    expect(nycResale.violatedStatutes.some((s) => s.includes('Rider G'))).toBe(true);

    // Zoning checks: NJSEA overrides local bans; NYC R-zone fails ZR § 12-10
    expect(evaluateZoningGate(njParcel).status).toBe('PASS');
    expect(evaluateZoningGate({ jur: 'NYC', zoning: 'R7A', njseaFlag: false }).status).toBe('FAIL');
  });
});
