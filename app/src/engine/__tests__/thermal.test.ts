import { describe, expect, it } from 'vitest';
import {
  computeMaekawaInsertionLoss,
  computeRoomAirRejection,
  evaluateAcousticCompliance,
  evaluateFireUpsGate,
  evaluateFreezeLoop,
  evaluateLl77WaterGate,
  evaluateStructuralSlab,
  solveDryCoolerOperatingPoint,
} from '../thermal';

describe('Thermal (e-NTU), Acoustic, Structural, Water & Fire Engine', () => {
  it('reproduces enthalpy room-air rejection proof (500 kW @ 15 K -> 59,297 CFM @ 25°C / 61,317 CFM @ 35°C)', () => {
    const air25 = computeRoomAirRejection(500, 15, 25);
    const air35 = computeRoomAirRejection(500, 15, 35);

    expect(Math.round(air25.flowCfm)).toBeGreaterThanOrEqual(59280);
    expect(Math.round(air25.flowCfm)).toBeLessThanOrEqual(59315);
    expect(Math.round(air35.flowCfm)).toBeGreaterThanOrEqual(61300);
    expect(Math.round(air35.flowCfm)).toBeLessThanOrEqual(61335);
    expect(air25.totalDuctAreaSqFt).toBeGreaterThan(70); // Exceeds 70 sq ft pod footprint
    expect(air25.feasibleRoomAir).toBe(false);
  });

  it('counterflow e-NTU solver with PG40 (f_g=0.92) + 3 K CDU reproduces all Aug 96°F benchmarks within +-2%', () => {
    // Arch A1: 600 kW Dry + W45 @ 96°F -> 448.4 kW (-10.3% derate)
    const archA1 = solveDryCoolerOperatingPoint({
      podItKw: 500,
      catalogRatingKw: 600,
      itClass: 'W45',
      ambientF: 96.0,
      wetBulbF: 76.5,
      fwsGlycolPct: 40,
    });
    expect(archA1.glycolDerateFactor).toBeCloseTo(0.92, 3);
    expect(archA1.deratePct).toBeCloseTo(10.3, 0);
    expect(Math.abs(archA1.podItActualKw - 448.4) / 448.4).toBeLessThanOrEqual(0.02);

    // Arch A2: 1,000 kW Dry + W45 @ 96°F -> 0% derate, PUE ~1.082, fan ~55% (-13 dB)
    const archA2 = solveDryCoolerOperatingPoint({
      podItKw: 500,
      catalogRatingKw: 1000,
      itClass: 'W45',
      ambientF: 96.0,
      wetBulbF: 76.5,
      fwsGlycolPct: 40,
    });
    expect(archA2.deratePct).toBe(0);
    expect(Math.abs(archA2.pue - 1.082) / 1.082).toBeLessThanOrEqual(0.02);
    expect(archA2.fanSpeedRatio).toBeGreaterThanOrEqual(0.51);
    expect(archA2.fanSpeedRatio).toBeLessThanOrEqual(0.59);
    expect(archA2.fanAcousticDeltaDb).toBeLessThanOrEqual(-11.5);
    expect(archA2.fanAcousticDeltaDb).toBeGreaterThanOrEqual(-14.5);

    // Arch B: 1,000 kW Dry + W40 @ 96°F -> 242.8 kW (-51.4% derate)
    const archB = solveDryCoolerOperatingPoint({
      podItKw: 500,
      catalogRatingKw: 1000,
      itClass: 'W40',
      ambientF: 96.0,
      wetBulbF: 76.5,
      fwsGlycolPct: 40,
    });
    expect(Math.abs(archB.deratePct - 51.4)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(archB.podItActualKw - 242.8) / 242.8).toBeLessThanOrEqual(0.02);

    // Arch C: 600 kW Adiabatic (eta=0.78) + W40 @ 96°F -> 0% derate
    const archC = solveDryCoolerOperatingPoint({
      podItKw: 500,
      catalogRatingKw: 600,
      itClass: 'W40',
      ambientF: 96.0,
      wetBulbF: 76.5,
      fwsGlycolPct: 40,
      isAdiabatic: true,
    });
    expect(archC.deratePct).toBe(0);

    // Arch D: 600 kW Trim Chiller + W32 @ 96°F -> PUE ~1.344, ~672 kW peak facility draw
    const archD = solveDryCoolerOperatingPoint({
      podItKw: 500,
      catalogRatingKw: 600,
      itClass: 'W32',
      ambientF: 96.0,
      wetBulbF: 76.5,
      fwsGlycolPct: 40,
      hasTrimChiller: true,
    });
    expect(archD.deratePct).toBe(0);
    expect(Math.abs(archD.pue - 1.344) / 1.344).toBeLessThanOrEqual(0.02);
    expect(Math.abs(archD.totalFacilityKw - 672) / 672).toBeLessThanOrEqual(0.02);
  });

  it('enforces PG40 outdoor freeze protection vs PG25 winter coil rupture FAIL', () => {
    const pg25 = evaluateFreezeLoop(25);
    expect(pg25.status).toBe('FAIL');
    expect(pg25.freezePointC).toBeCloseTo(-10.0, 1);

    const pg40 = evaluateFreezeLoop(40);
    expect(pg40.status).toBe('PASS');
    expect(pg40.freezePointC).toBeCloseTo(-21.1, 1);
  });

  it('enforces hemispherical Q=2 (-8 dB), 50*log10(r_fan), Maekawa 125 Hz (IL=0 when overlooked), NYC §24-227/232/ZR §42-414 & NJ 50 dBA', () => {
    // Maekawa benchmark: 4.0 m wall, 3 m from 2.5 m source, receiver 50 m away
    const m125 = computeMaekawaInsertionLoss({
      frequencyHz: 125,
      distTotalM: 50,
      barrierHeightM: 4.0,
      sourceHeightM: 2.5,
      receiverHeightM: 2.5,
      sourceToBarrierM: 3.0,
      resOverlooks: false,
    });
    const m1000 = computeMaekawaInsertionLoss({
      frequencyHz: 1000,
      distTotalM: 50,
      barrierHeightM: 4.0,
      sourceHeightM: 2.5,
      receiverHeightM: 2.5,
      sourceToBarrierM: 3.0,
      resOverlooks: false,
    });
    expect(m125.pathDiffM).toBeCloseTo(0.378, 2);
    expect(m125.insertionLossDb).toBeCloseTo(9.3, 0);
    expect(m1000.insertionLossDb).toBeCloseTo(16.7, 0);

    // Overlooking residential windows collapse barrier IL to strictly 0 dB!
    const mOverlook = computeMaekawaInsertionLoss({
      frequencyHz: 125,
      distTotalM: 50,
      barrierHeightM: 4.0,
      sourceHeightM: 2.5,
      receiverHeightM: 12.0,
      sourceToBarrierM: 3.0,
      resOverlooks: true,
    });
    expect(mOverlook.insertionLossDb).toBe(0);

    // NYC hemispherical Q=2 check against 42 dBA & 53 dB (47 dB adjoining R via ZR § 42-414)
    const nycClose = evaluateAcousticCompliance({
      jur: 'NYC',
      distToResFt: 100,
      baseLwDba: 92,
      fanSpeedRatio: 1.0,
      directivityQ: 2,
      adjResZone: true,
      resOverlooks: true,
      hasAcousticBarrier: true,
    });
    expect(nycClose.geomAttenDb).toBeCloseTo(8.0, 1);
    expect(nycClose.broadbandLimitDba).toBe(42);
    expect(nycClose.octave125HzLimitDb).toBe(53); // § 24-232 residential window = 53 dB; ZR § 42-414 lot-line = 68 dB (M1 - 6 dB)
    expect(nycClose.zrLotLine125HzLimitDb).toBe(68);
    expect(nycClose.barrierIl125HzDb).toBe(0);
    expect(nycClose.passesBroadband).toBe(false);
    expect(nycClose.passes125HzOctave).toBe(false);
    expect(nycClose.status).toBe('FAIL');

    // Oversized 1,000 kW low-noise EC at 55% fan speed (-13 dB) clears NYC at 150 ft
    const nycQuiet = evaluateAcousticCompliance({
      jur: 'NYC',
      distToResFt: 150,
      baseLwDba: 85,
      fanSpeedRatio: 0.55,
      directivityQ: 2,
      adjResZone: false,
      resOverlooks: false,
    });
    expect(nycQuiet.fanSpeedDeltaDb).toBeCloseTo(-13.0, 0);
    expect(nycQuiet.passesBroadband).toBe(true);
    expect(nycQuiet.passes125HzOctave).toBe(true);

    // NJ N.J.A.C. 7:29 limit = 50 dBA
    const njCheck = evaluateAcousticCompliance({
      jur: 'NJ',
      distToResFt: 150,
      baseLwDba: 85,
      fanSpeedRatio: 0.8,
      directivityQ: 2,
    });
    expect(njCheck.broadbandLimitDba).toBe(50);
    expect(njCheck.passesBroadband).toBe(true);
  });

  it('enforces NYC 1 RCNY § 3616-07 1 kWh indoor Li-ion FAIL vs <=70 kWh VRLA PASS, LL77/LL159 FAIL, and 70 sq ft slab load', () => {
    // 1 RCNY § 3616-07 Table 1.3
    const liIonNyc = evaluateFireUpsGate({ jur: 'NYC', ups: 'liion_bess', upsKwh: 10.2 });
    expect(liIonNyc.status).toBe('FAIL');
    expect(liIonNyc.nycLimitKwh).toBe(1.0);
    expect(liIonNyc.violatedStatute).toContain('3616-07');

    const vrlaNyc = evaluateFireUpsGate({ jur: 'NYC', ups: 'vrla_65kwh', upsKwh: 66.8 });
    expect(vrlaNyc.status).toBe('PASS');
    expect(vrlaNyc.nycLimitKwh).toBe(70.0);

    const flywheelNyc = evaluateFireUpsGate({ jur: 'NYC', ups: 'flywheel' });
    expect(flywheelNyc.status).toBe('PASS');

    // LL77 / LL159 (2025) monthly Legionella FAIL on open evap tower in NYC
    const evapNyc = evaluateLl77WaterGate('NYC', 'evap_tower');
    expect(evapNyc.status).toBe('FAIL');
    expect(evapNyc.ll77Regulated).toBe(true);
    expect(evapNyc.violatedStatute).toContain('159');

    const dryNyc = evaluateLl77WaterGate('NYC', 'dry_yard_1000');
    expect(dryNyc.status).toBe('PASS');
    expect(dryNyc.wueLitersPerKwh).toBe(0);

    // 70 sq ft slab loading (214–493 psf)
    const pod300 = evaluateStructuralSlab({ podItKw: 300, floorLevel: 0 });
    expect(pod300.floorLoadPsf).toBeCloseTo(214.3, 1);
    expect(pod300.status).toBe('PASS');

    const pod500Full = evaluateStructuralSlab({
      podItKw: 500,
      includesSkiddedXfmrSwgr: true,
      includesColocatedVrlaUps: true,
      floorLevel: 0,
    });
    expect(pod500Full.floorLoadPsf).toBeCloseTo(492.9, 1);

    const pod500Upper = evaluateStructuralSlab({ podItKw: 500, floorLevel: 2 });
    expect(pod500Upper.floorLoadPsf).toBeCloseTo(292.9, 1);
    expect(pod500Upper.status).toBe('FAIL');
  });
});
