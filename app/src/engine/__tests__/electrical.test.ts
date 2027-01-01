import { describe, expect, it } from 'vitest';
import {
  assessFeederReliability,
  auditTariffCliffs,
  computeConEdSc9Tariff,
  computeNec22087Headroom,
  computeOtherNjUtilityTariff,
  computePsegLplTariff,
  computeServiceRating,
  evaluateVoltageCompatibility,
} from '../electrical';

describe('Electrical & Tariff Engine', () => {
  it('reproduces NEC 220.87 / 125% OCPD collapse benchmark (119.8 kW +- 0.5 kW)', () => {
    // 100k sf warehouse, 500 kVA wired, 1.0 W/sf avg (100 kW avg), LF=0.40, PF=0.90
    const res = computeNec22087Headroom({
      serviceKva: 500,
      hostAvgKw: 100,
      hostLoadFactor: 0.4,
      hostPowerFactor: 0.9,
      podPowerFactor: 0.98,
      ocpdRatedPct: 0.8,
      has12MoAmiData: false,
    });

    expect(res.hostPeakKw).toBeCloseTo(250.0, 2);
    expect(res.hostPeakKva).toBeCloseTo(277.78, 1);
    expect(res.necCommittedKva).toBeCloseTo(347.22, 1);
    expect(res.remainingBusKva).toBeCloseTo(152.78, 1);
    expect(res.maxLegalPodKw).toBeGreaterThanOrEqual(119.3);
    expect(res.maxLegalPodKw).toBeLessThanOrEqual(120.3);
    expect(res.loadStudyDaysAdded).toBe(35);
  });

  it('models ConEd 265/460V (-4.2% vs PSE&G 480V) and rejects 500 kW pod on 1,500A 208V even at 0 host load', () => {
    const coned1500 = computeServiceRating(460, 1500);
    const pseg1500 = computeServiceRating(480, 1500);
    const v208_1500 = computeServiceRating(208, 1500);

    expect(coned1500.nameplateKva).toBeCloseTo(1195.1, 1);
    expect(coned1500.continuousMaxKw).toBeCloseTo(937.0, 0);
    expect(pseg1500.nameplateKva).toBeCloseTo(1247.1, 1);
    expect(pseg1500.continuousMaxKw).toBeCloseTo(977.7, 0);
    expect(coned1500.kvaDeltaVs480Pct).toBeCloseTo(-4.17, 1);

    expect(v208_1500.nameplateKva).toBeCloseTo(540.4, 1);
    expect(v208_1500.continuousMaxKw).toBeCloseTo(423.7, 1);

    const check208 = evaluateVoltageCompatibility(208, 1500, 500, 0);
    expect(check208.compatible).toBe(false);
    expect(check208.triggersNec24087ArcEnergy).toBe(true);
    expect(check208.needsStepUpTransformer).toBe(true);

    const check460 = evaluateVoltageCompatibility(460, 1500, 500, 150);
    expect(check460.compatible).toBe(true);
  });

  it('reproduces all verified 2026–2027 ConEd SC-9 & PSE&G LPL 500 kW @ 90% LF benchmarks within +-1.5%', () => {
    const within15Pct = (actual: number, expected: number) => {
      const relErr = Math.abs(actual - expected) / expected;
      expect(relErr).toBeLessThanOrEqual(0.015);
    };

    const r1Lt2027 = computeConEdSc9Tariff({
      schedule: 'SC9_R1_LT_2027',
      wallKw: 500,
      loadFactor: 0.9,
    });
    within15Pct(r1Lt2027.allInUsdKwh, 0.1946);
    expect(r1Lt2027.allInUsdKwh).toBeCloseTo(0.1946, 3);

    const r3Lt2027 = computeConEdSc9Tariff({
      schedule: 'SC9_R3_LT_2027',
      wallKw: 500,
      loadFactor: 0.9,
    });
    within15Pct(r3Lt2027.allInUsdKwh, 0.1896);
    expect(r3Lt2027.allInUsdKwh).toBeLessThan(r1Lt2027.allInUsdKwh);

    const r2Ht2027 = computeConEdSc9Tariff({
      schedule: 'SC9_R2_HT_2027',
      wallKw: 500,
      loadFactor: 0.9,
    });
    within15Pct(r2Ht2027.allInUsdKwh, 0.1616);

    const jun26Spike = computeConEdSc9Tariff({
      schedule: 'SC9_R1_LT_JUN26_SPIKE',
      wallKw: 500,
      loadFactor: 0.9,
    });
    within15Pct(jun26Spike.allInUsdKwh, 0.2311);

    const psegLplS = computePsegLplTariff({
      schedule: 'LPL_S_CIEP',
      wallKw: 500,
      loadFactor: 0.9,
      lmpUsdMwh: 52,
    });
    within15Pct(psegLplS.allInUsdKwh, 0.1516);
    expect(psegLplS.cipUsdKwMo).toBeCloseTo(1.9133, 4);

    const psegLplP = computePsegLplTariff({
      schedule: 'LPL_P_CIEP',
      wallKw: 500,
      loadFactor: 0.9,
      lmpUsdMwh: 52,
    });
    within15Pct(psegLplP.allInUsdKwh, 0.1447);
    expect(psegLplP.cipUsdKwMo).toBe(0);

    // Other NJ territories verified in NJDEP utility territory spatial join: RECO, JCPL, MUNI (Park Ridge)
    const reco = computeOtherNjUtilityTariff({ utility: 'RECO', wallKw: 500, loadFactor: 0.9 });
    const jcpl = computeOtherNjUtilityTariff({ utility: 'JCPL', wallKw: 500, loadFactor: 0.9 });
    const muni = computeOtherNjUtilityTariff({ utility: 'MUNI', wallKw: 500, loadFactor: 0.9 });
    expect(reco.provenanceTier).toBe('MOD');
    expect(reco.allInUsdKwh).toBeGreaterThan(psegLplS.allInUsdKwh);
    expect(jcpl.allInUsdKwh).toBeGreaterThan(0.14);
    expect(muni.scheduleCode).toBe('PARK_RIDGE_MUNI_IND');
    expect(muni.allInUsdKwh).toBeGreaterThan(0.13);
  });

  it('enforces 500 kW Rider M / BGS-CIEP cliff, 900/1,500 kW Rate II cliff, Rider J BIR exclusion & Rule 10.11 reactive power', () => {
    const coned500 = auditTariffCliffs({
      utility: 'CONED',
      hostPeakKw: 150,
      podWallKw: 400,
      sitePowerFactor: 0.85,
    });
    expect(coned500.triggers500KwHourlyCliff).toBe(true);
    expect(coned500.triggersRate2TodCliff).toBe(false);
    expect(coned500.triggersReactivePowerRule).toBe(true);
    expect(coned500.reactivePowerPenaltyUsdMo).toBeGreaterThan(150);
    expect(coned500.rule92LoadLetterRequired).toBe(true);
    expect(coned500.lossOfDiversityWarning).toBe(true);

    const conedBir = auditTariffCliffs({
      utility: 'CONED',
      hostPeakKw: 550,
      podWallKw: 400,
      hostHasRiderJBIR: true,
    });
    expect(conedBir.riderJBirConflict).toBe(true);
    expect(conedBir.rate2ThresholdKw).toBe(900);
    expect(conedBir.triggersRate2TodCliff).toBe(true);
    expect(conedBir.blockers.length).toBeGreaterThan(0);

    const coned1500 = auditTariffCliffs({
      utility: 'CONED',
      hostPeakKw: 1150,
      podWallKw: 450,
    });
    expect(coned1500.rate2ThresholdKw).toBe(1500);
    expect(coned1500.triggersRate2TodCliff).toBe(true);

    const pseg500 = auditTariffCliffs({
      utility: 'PSEG',
      hostPeakKw: 120,
      podWallKw: 420,
    });
    expect(pseg500.triggers500KwHourlyCliff).toBe(true);
  });

  it('distinguishes ConEd Underground Network (SAIFI 0.01-0.02) vs Radial & PSE&G Overhead SLA match', () => {
    const ug = assessFeederReliability(
      { jur: 'NYC', utility: 'CONED', submarket: 'QN', conedNet: 'Long Island City' },
      99.95,
    );
    expect(ug.topology).toBe('CONED_UNDERGROUND_NETWORK');
    expect(ug.saifiRange).toEqual([0.01, 0.02]);
    expect(ug.meetsRequestedSlaSingleSite).toBe(true);
    expect(ug.requiresDualIsoFailover).toBe(false);

    const radial = assessFeederReliability(
      { jur: 'NYC', utility: 'CONED', submarket: 'SI', conedNet: null },
      99.95,
    );
    expect(radial.topology).toBe('CONED_RADIAL');
    expect(radial.meetsRequestedSlaSingleSite).toBe(false);
    expect(radial.requiresDualIsoFailover).toBe(true);

    const pseg = assessFeederReliability(
      { jur: 'NJ', utility: 'PSEG', submarket: 'HUDSON', conedNet: null },
      99.95,
    );
    expect(pseg.topology).toBe('PSEG_SUBURBAN_OVERHEAD');
    expect(pseg.meetsRequestedSlaSingleSite).toBe(false);
    expect(pseg.requiresDualIsoFailover).toBe(true);
  });
});
