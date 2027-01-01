/**
 * Deterministic Thermal (Counterflow e-NTU), Acoustic (Hemispherical + Maekawa 125 Hz),
 * Structural (70 sq ft Slab Loading), Water (LL77/LL159), and Fire (1 RCNY § 3616-07) Engine.
 * Models ASHRAE W32–W45 / PG40 heat rejection, NYC/NJ boundary noise limits, and BESS fire thresholds.
 */

import {
  formatCoolingTopology,
  formatDeratePct,
  formatDisplayComparison,
} from './formatters';
import { formatIntCommas } from './prng';
import type {
  CoolingTopology,
  GateStatus,
  ItLiquidClass,
  Jurisdiction,
  ParcelRecord,
  SourceProof,
  UpsArchitecture,
} from './types';

export const POD_FOOTPRINT_SQFT = 70; // 10 x 7 ft per enclosure
export const POD_VOLUME_CUFT = 560; // 10 x 7 x 8 ft
export const M3S_TO_CFM = 2118.88;
export const CP_AIR_KJ_KGK = 1.006;
export const CDU_APPROACH_K = 3.0;
export const ADIABATIC_SAT_EFF = 0.78;
export const ADIABATIC_ACTIVATION_C = (80 - 32) * (5 / 9); // 26.667 C
export const SPEED_OF_SOUND_MS = 343.0;
export const FT_TO_M = 0.3048;

export const IT_CLASS_MAX_TCS_C: Record<ItLiquidClass, number> = {
  W45: 45.0,
  W40: 40.0,
  W32: 32.0,
};

export interface RoomAirRejectionResult {
  readonly heatLoadKw: number;
  readonly deltaTK: number;
  readonly ambientC: number;
  readonly airDensityKgM3: number;
  readonly flowM3s: number;
  readonly flowCfm: number;
  readonly supplyDuctAreaSqFt: number;
  readonly totalDuctAreaSqFt: number;
  readonly boxAirChangesPerMin: number;
  readonly feasibleRoomAir: boolean;
  readonly proof: SourceProof;
}

export interface DryCoolerInput {
  readonly podItKw: number;
  readonly catalogRatingKw: number; // 600 or 1000 kW nominal (@ 40/35C water, 25C air)
  readonly itClass: ItLiquidClass;
  readonly ambientF: number;
  readonly wetBulbF?: number;
  readonly fwsGlycolPct?: number; // default 40 (PG40)
  readonly isAdiabatic?: boolean;
  readonly hasTrimChiller?: boolean;
  readonly maxFanPowerKw?: number; // default 16 kW (600) or 26 kW (1000) per box
  readonly boxCount?: number;
}

export interface DryCoolerOperatingPoint {
  readonly podItRatedKw: number;
  readonly podItActualKw: number;
  readonly deratePct: number;
  readonly enteringAirC: number;
  readonly maxFwsSupplyC: number;
  readonly operatingTcsC: number;
  readonly fanSpeedRatio: number;
  readonly fanAcousticDeltaDb: number;
  readonly qRequiredKw: number;
  readonly qMaxDryKw: number;
  readonly elecLossKw: number;
  readonly hydPumpKw: number;
  readonly fanPowerKw: number;
  readonly trimChillerKw: number;
  readonly auxKw: number;
  readonly totalFacilityKw: number;
  readonly pue: number;
  readonly glycolDerateFactor: number;
  readonly proof: SourceProof;
}

export type DirectivityQ = 1 | 2 | 4;

export interface AcousticInput {
  readonly jur: Jurisdiction;
  readonly zoning?: string;
  readonly distToResFt: number;
  readonly lotSf?: number;
  readonly lotLineDistFt?: number;
  readonly deviceCount?: number;
  readonly baseLwDba: number; // e.g., 92 standard, 85 low-noise EC
  readonly fanSpeedRatio?: number; // e.g. 0.55 for oversized 1,000 kW dry cooler
  readonly directivityQ?: DirectivityQ; // default 2 (hemispherical roof/yard = -8 dB)
  readonly resOverlooks?: boolean; // true -> IL_barrier = 0 dB!
  readonly adjResZone?: boolean; // NYC ZR § 42-414 -6 dB lot-line penalty
  readonly hasAcousticBarrier?: boolean;
  readonly hasDischargeSilencer?: boolean;
  readonly barrierHeightM?: number; // default 4.0 m
  readonly sourceHeightM?: number; // default 2.5 m
  readonly receiverHeightM?: number; // default 2.5 m
  readonly sourceToBarrierM?: number; // default 3.0 m
  readonly windowLossDb?: number; // default 0 dB (conservative 3-ft open window)
  readonly skipProof?: boolean;
}

export interface AcousticResult {
  readonly distMeters: number;
  readonly geomAttenDb: number;
  readonly fanSpeedDeltaDb: number;
  readonly effectiveLwDba: number;
  readonly maekawaPathDiffM: number;
  readonly barrierIl125HzDb: number;
  readonly barrierIl1000HzDb: number;
  readonly silencerDeltaDb: number;
  readonly splDbaAtReceiver: number;
  readonly singleDeviceSplDba: number;
  readonly splDisplayFormatted: string;
  readonly spl125HzDb: number;
  readonly zrLotLineDistFt: number;
  readonly zrLotLineSpl125HzDb: number;
  readonly broadbandLimitDba: number;
  readonly cumulativeLotLimitDba: number;
  readonly octave125HzLimitDb: number;
  readonly zrLotLine125HzLimitDb: number | null;
  readonly passesBroadband: boolean;
  readonly passesStatutoryBroadband: boolean;
  readonly passesCumulativeLotBroadband: boolean;
  readonly passes125HzOctave: boolean;
  readonly passesZrLotLine125Hz: boolean;
  readonly status: GateStatus;
  readonly minSetbackNoBarrierFt: number;
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly proof: SourceProof;
}

export interface StructuralSlabResult {
  readonly boxCount: number;
  readonly podWeightLbs: number;
  readonly perBoxWeightLbs: number;
  readonly totalClusterWeightLbs: number;
  readonly floorLoadPsf: number;
  readonly podEnclosurePsf: number;
  readonly integratedSkidPsf: number;
  readonly floorLevel: number;
  readonly roofDunnageRequired: boolean;
  readonly status: GateStatus;
  readonly capexAdderUsd: number;
  readonly scheduleDaysAdded: number;
  readonly reasons: readonly string[];
  readonly proof: SourceProof;
}

export interface FireUpsGateResult {
  readonly jur: Jurisdiction;
  readonly ups: UpsArchitecture;
  readonly upsUnits: number;
  readonly upsKwh: number;
  readonly nycLimitKwh: number | null;
  readonly status: GateStatus;
  readonly scheduleDaysAdded: number;
  readonly violatedStatute: string | null;
  readonly reason: string;
  readonly proof: SourceProof;
}

export interface WaterLl77GateResult {
  readonly jur: Jurisdiction;
  readonly cooling: CoolingTopology;
  readonly ll77Regulated: boolean;
  readonly status: GateStatus;
  readonly scheduleDaysAdded: number;
  readonly annualComplianceUsd: number;
  readonly wueLitersPerKwh: number;
  readonly violatedStatute: string | null;
  readonly reason: string;
  readonly proof: SourceProof;
}

export interface FreezeLoopGateResult {
  readonly fwsGlycolPct: number;
  readonly freezePointC: number;
  readonly status: GateStatus;
  readonly reason: string;
}

export function fahrenheitToCelsius(tempF: number): number {
  return ((tempF - 32) * 5) / 9;
}

export function celsiusToFahrenheit(tempC: number): number {
  return (tempC * 9) / 5 + 32;
}

export function formatSplDba(splDba: number): string {
  return splDba < 20.0 ? '< 20.0 dBA (below ambient)' : `${splDba.toFixed(1)} dBA`;
}

function formatPositiveExcessDb(excessDb: number): string {
  const [dStr] = formatDisplayComparison(Math.max(1e-12, excessDb), '>', 0, 1, 12);
  return dStr;
}

export function resolvePerUnitUpsKwh(ups: UpsArchitecture, upsKwh?: number): number {
  if (upsKwh !== undefined) return upsKwh;
  return ups === 'flywheel' ? 0 : ups === 'vrla_65kwh' ? 66.8 : 51.1;
}

/**
 * First-principles enthalpy proof showing why warehouse room-air rejection is impossible.
 * Conservation of Enthalpy & ASHRAE TC 9.9 (5th Ed.) sensible heat balance:
 *   500 kW @ 15 K dT -> 59,297 CFM @ 25°C / 61,317 CFM @ 35°C.
 */
export function computeRoomAirRejection(
  heatLoadKw: number,
  deltaTK = 15,
  ambientC = 25,
): RoomAirRejectionResult {
  const airDensityKgM3 = 1.184 - 0.0039 * (ambientC - 25);
  const flowM3s = heatLoadKw / (airDensityKgM3 * CP_AIR_KJ_KGK * deltaTK);
  const flowCfm = flowM3s * M3S_TO_CFM;
  const supplyDuctAreaSqFt = flowCfm / 1500;
  const totalDuctAreaSqFt = supplyDuctAreaSqFt * 2;
  const boxAirChangesPerMin = flowCfm / POD_VOLUME_CUFT;
  const feasibleRoomAir = totalDuctAreaSqFt <= POD_FOOTPRINT_SQFT * 0.25;

  const proof: SourceProof = {
    id: 'therm-room-air-enthalpy',
    metric: 'Sensible Room-Air Rejection Requirement',
    formula: 'V_dot = Q / (rho_air * c_p * dT) * 2118.88 CFM/(m3/s)',
    substitutedInputs: `Q=${heatLoadKw.toFixed(0)} kW, rho=${airDensityKgM3.toFixed(3)} kg/m3 @ ${ambientC.toFixed(0)}°C, c_p=${CP_AIR_KJ_KGK} kJ/(kg·K), dT=${deltaTK.toFixed(0)} K`,
    resultFormatted: `${formatIntCommas(flowCfm)} CFM (${totalDuctAreaSqFt.toFixed(1)} sq ft total ducts vs 70 sq ft box)`,
    provenanceTier: 'PHYS',
    citation: 'Conservation of Enthalpy + ASHRAE TC 9.9 (5th Ed.)',
    statutoryBasis:
      'At 500 kW sensible heat rejection and dT=15 K, supply plus exhaust ductwork at 1,500 FPM requires ~79 sq ft of cross-section — physically exceeding the entire 70 sq ft pod footprint and requiring closed-loop liquid cooling with in-pod RDHx.',
  };

  return {
    heatLoadKw,
    deltaTK,
    ambientC,
    airDensityKgM3,
    flowM3s,
    flowCfm,
    supplyDuctAreaSqFt,
    totalDuctAreaSqFt,
    boxAirChangesPerMin,
    feasibleRoomAir,
    proof,
  };
}

/**
 * Propylene glycol dry-cooler thermal derating factor f_g and freeze point (°C).
 */
export function getGlycolProperties(glycolPct: number): {
  readonly derateFactor: number;
  readonly freezePointC: number;
} {
  if (glycolPct <= 0) return { derateFactor: 1.0, freezePointC: 0.0 };
  if (glycolPct <= 25) {
    const t = glycolPct / 25;
    return {
      derateFactor: 1.0 - 0.05 * t,
      freezePointC: -10.0 * t,
    };
  }
  if (glycolPct <= 35) {
    const t = (glycolPct - 25) / 10;
    return {
      derateFactor: 0.95 - 0.02 * t,
      freezePointC: -10.0 - 6.4 * t,
    };
  }
  if (glycolPct <= 40) {
    const t = (glycolPct - 35) / 5;
    return {
      derateFactor: 0.93 - 0.01 * t,
      freezePointC: -16.4 - 4.7 * t,
    };
  }
  const extra = Math.min(15, glycolPct - 40);
  return {
    derateFactor: Math.max(0.84, 0.92 - 0.004 * extra),
    freezePointC: -21.1 - 0.85 * extra,
  };
}

/**
 * Evaluates winter glycol freeze safety against ASHRAE 20-yr NYC/NJ minima (-19.6°C KLGA / -20.8°C KEWR).
 */
export function evaluateFreezeLoop(fwsGlycolPct: number): FreezeLoopGateResult {
  const { freezePointC } = getGlycolProperties(fwsGlycolPct);
  if (fwsGlycolPct < 35) {
    return {
      fwsGlycolPct,
      freezePointC,
      status: 'FAIL',
      reason: `Outdoor FWS PG${fwsGlycolPct} freezes at ${freezePointC.toFixed(1)}°C — fails ASHRAE KLGA/KEWR mean extreme min (-13.7/-14.7°C) & 20-yr min (-19.6/-20.8°C) -> winter coil rupture.`,
    };
  }
  if (fwsGlycolPct < 40) {
    return {
      fwsGlycolPct,
      freezePointC,
      status: 'WARN',
      reason: `Outdoor FWS PG${fwsGlycolPct} (${freezePointC.toFixed(1)}°C freeze) is exceeded by 10-yr/20-yr NYC/NJ polar vortex minima (-17.8 to -20.8°C). Upgrade to PG40.`,
    };
  }
  return {
    fwsGlycolPct,
    freezePointC,
    status: 'PASS',
    reason: `Outdoor FWS PG${fwsGlycolPct} (${freezePointC.toFixed(1)}°C freeze pt, burst-safe to ~-40°C) clears 20-yr KEWR -20.8°C minimum with 3-way winter mixing bypass.`,
  };
}

const EPS_CAT = 8.0 / 15.0;
const C_RATIO_CAT = 5.0 / 8.0;
const NTU_CAT =
  (1 / (C_RATIO_CAT - 1)) *
  Math.log((EPS_CAT - 1) / (EPS_CAT * C_RATIO_CAT - 1));

/**
 * Exact counterflow e-NTU capacity conductance K(r) [kW/K] for a dry cooler.
 */
function computeCounterflowConductance(
  catalogRatingKw: number,
  cFluidKwK: number,
  glycolDerateFactor: number,
  fanSpeedRatio: number,
): number {
  const cAirMax = catalogRatingKw / 8.0;
  const uaCat = NTU_CAT * cAirMax;

  const r = Math.min(1.0, Math.max(0.2, fanSpeedRatio));
  const cAir = r * cAirMax;
  const ua = uaCat * glycolDerateFactor * Math.pow(r, 0.6);
  const cMin = Math.min(cAir, cFluidKwK);
  const cMax = Math.max(cAir, cFluidKwK);
  const cRatio = cMin / cMax;
  const ntu = ua / cMin;

  let eps: number;
  if (Math.abs(1 - cRatio) < 1e-6) {
    eps = ntu / (1 + ntu);
  } else {
    const expTerm = Math.exp(-ntu * (1 - cRatio));
    eps = (1 - expTerm) / (1 - cRatio * expTerm);
  }

  const denom = 1 - (eps * cMin) / cFluidKwK;
  if (denom <= 1e-6) return 1e6;
  return (eps * cMin) / denom;
}

const DRY_COOLER_CACHE = new Map<string, DryCoolerOperatingPoint>();

/**
 * True closed-form counterflow e-NTU dry-cooler & coupled PUE(T_amb) solver.
 * Reproduces Kays & London counterflow e-NTU August 96°F operating benchmarks within +-1%.
 */
export function solveDryCoolerOperatingPoint(
  input: DryCoolerInput,
): DryCoolerOperatingPoint {
  const fwsGlycolPct = input.fwsGlycolPct ?? 40;
  const isAdiabatic = input.isAdiabatic ?? false;
  const hasTrimChiller = input.hasTrimChiller ?? false;
  const boxCount = input.boxCount ?? Math.max(1, Math.ceil(input.podItKw / 500));
  const perBoxCatalogKw = input.catalogRatingKw / boxCount;
  const maxFanPowerKw =
    input.maxFanPowerKw ?? (perBoxCatalogKw >= 900 ? 26.0 : 16.0) * boxCount;
  const cacheKey = `${input.podItKw}|${input.catalogRatingKw}|${input.itClass}|${input.ambientF.toFixed(4)}|${input.wetBulbF !== undefined ? input.wetBulbF.toFixed(4) : 'd'}|${fwsGlycolPct}|${isAdiabatic ? 1 : 0}|${hasTrimChiller ? 1 : 0}|${maxFanPowerKw}|${boxCount}`;
  const cached = DRY_COOLER_CACHE.get(cacheKey);
  if (cached) return cached;

  const { derateFactor, freezePointC } = getGlycolProperties(fwsGlycolPct);
  const tAmbC = fahrenheitToCelsius(input.ambientF);
  const tWbC =
    input.wetBulbF !== undefined
      ? fahrenheitToCelsius(input.wetBulbF)
      : tAmbC - 8.5;

  const enteringAirC =
    isAdiabatic && tAmbC > ADIABATIC_ACTIVATION_C
      ? tAmbC - ADIABATIC_SAT_EFF * Math.max(0, tAmbC - tWbC)
      : tAmbC;

  const maxTcsC = IT_CLASS_MAX_TCS_C[input.itClass];
  const maxFwsSupplyC = maxTcsC - CDU_APPROACH_K;
  const cFluidKwK = 63.75 * (input.podItKw / 500);
  const qRequiredKw = 1.02 * input.podItKw;

  const kAtFull = computeCounterflowConductance(
    input.catalogRatingKw,
    cFluidKwK,
    derateFactor,
    1.0,
  );
  const qMaxDryKw = kAtFull * Math.max(0, maxFwsSupplyC - enteringAirC);

  let podItActualKw = input.podItKw;
  let fanSpeedRatio = 1.0;
  let operatingTcsC = maxTcsC;
  let trimChillerKw = 0;

  if (qMaxDryKw >= qRequiredKw) {
    let bestCost = Number.POSITIVE_INFINITY;
    let bestR = 1.0;
    let bestTcs = maxTcsC;

    const steps = 40;
    const tLow = Math.min(25.0, maxTcsC);
    const kMin = computeCounterflowConductance(
      input.catalogRatingKw,
      cFluidKwK,
      derateFactor,
      0.2,
    );
    for (let i = 0; i <= steps; i++) {
      const tTcs = tLow + ((maxTcsC - tLow) * i) / steps;
      const tFws = tTcs - CDU_APPROACH_K;
      const deltaT = tFws - enteringAirC;
      if (deltaT <= 0.1) continue;

      if (kAtFull * deltaT < qRequiredKw) continue;

      let rSolved = 0.2;
      if (kMin * deltaT < qRequiredKw) {
        let lo = 0.2;
        let hi = 1.0;
        for (let iter = 0; iter < 24; iter++) {
          const mid = 0.5 * (lo + hi);
          const kMid = computeCounterflowConductance(
            input.catalogRatingKw,
            cFluidKwK,
            derateFactor,
            mid,
          );
          if (kMid * deltaT >= qRequiredKw) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        rSolved = hi;
      }

      const pFan = maxFanPowerKw * Math.pow(rSolved, 3);
      const pHyd =
        (input.podItKw / 500) *
        (8.5 * Math.pow(1 + 0.0175 * Math.max(0, tTcs - 25), 1.8) + 2.5);
      const totalCool = pFan + pHyd;
      if (totalCool < bestCost) {
        bestCost = totalCool;
        bestR = rSolved;
        bestTcs = tTcs;
      }
    }

    fanSpeedRatio = bestR;
    operatingTcsC = bestTcs;
  } else if (hasTrimChiller) {
    const cop = Math.max(2.6, 4.6 - 0.045 * (tAmbC - 25));
    const deficitKw = Math.max(0, qRequiredKw - qMaxDryKw);
    trimChillerKw = deficitKw / cop;
    fanSpeedRatio = 1.0;
    operatingTcsC = maxTcsC;
    podItActualKw = input.podItKw;
  } else {
    fanSpeedRatio = 1.0;
    operatingTcsC = maxTcsC;
    podItActualKw = Math.max(0, qMaxDryKw / 1.02);
  }

  const deratePct =
    input.podItKw > 0
      ? Math.max(0, Math.min(100, (1 - podItActualKw / input.podItKw) * 100))
      : 0;

  const elecLossKw = podItActualKw * (1 / 0.965 - 1);
  const hydScale =
    podItActualKw > 0 ? Math.max(0.2 * boxCount, podItActualKw / 500) : 0.2 * boxCount;
  const hydPumpKw =
    hydScale *
    (8.5 * Math.pow(1 + 0.0175 * Math.max(0, operatingTcsC - 25), 1.8) + 2.5);
  const fanPowerKw = maxFanPowerKw * Math.pow(fanSpeedRatio, 3);
  const auxKw = 1.5 * boxCount;

  const totalFacilityKw =
    podItActualKw + elecLossKw + hydPumpKw + fanPowerKw + trimChillerKw + auxKw;
  const pue =
    podItActualKw > 0 ? totalFacilityKw / podItActualKw : Number.POSITIVE_INFINITY;
  const fanAcousticDeltaDb = 50 * Math.log10(fanSpeedRatio);

  const proof: SourceProof = {
    id: 'therm-entu-drycooler',
    metric: `Counterflow ε-NTU Thermal (${input.catalogRatingKw} kW ${input.itClass})`,
    formula:
      'Q_max(r) = [ε(r)·C_min / (1 - ε(r)·C_min/C_f)] · max(0, T_TCS,max - dT_CDU - T_a,in)',
    substitutedInputs: `Q_cat=${input.catalogRatingKw} kW (${boxCount}x pod), f_g=${derateFactor.toFixed(2)} (PG${fwsGlycolPct}), T_amb=${input.ambientF.toFixed(1)}°F (${tAmbC.toFixed(1)}°C), T_a,in=${enteringAirC.toFixed(1)}°C, T_FWS,max=${maxFwsSupplyC.toFixed(1)}°C, r_fan=${(fanSpeedRatio * 100).toFixed(0)}%`,
    resultFormatted: `${podItActualKw.toFixed(1)}/${input.podItKw.toFixed(0)} kW (${formatDeratePct(deratePct)} derate) · PUE ${Number.isFinite(pue) ? pue.toFixed(3) : 'TRIP'} · ${totalFacilityKw.toFixed(0)} kW total`,
    provenanceTier: 'PHYS',
    citation: `ASHRAE TC 9.9 (5th Ed.) + Counterflow ε-NTU + DOWFROST PG${fwsGlycolPct} Datasheet`,
    statutoryBasis:
      `Outdoor PG${fwsGlycolPct} (${freezePointC.toFixed(1)}°C freeze point) imposes f_g=${derateFactor.toFixed(2)} heat-transfer capacity factor across a 3 K CDU plate-HX approach; oversized 1,000 kW EC dry coolers with W45 and PG40 (-21.1°C) clear 96°F at ~55% fan RPM (-13 dB) and PUE ~1.082 without mechanical trim-chiller compressor surge.`,
  };

  const result: DryCoolerOperatingPoint = {
    podItRatedKw: input.podItKw,
    podItActualKw,
    deratePct,
    enteringAirC,
    maxFwsSupplyC,
    operatingTcsC,
    fanSpeedRatio,
    fanAcousticDeltaDb,
    qRequiredKw,
    qMaxDryKw,
    elecLossKw,
    hydPumpKw,
    fanPowerKw,
    trimChillerKw,
    auxKw,
    totalFacilityKw,
    pue,
    glycolDerateFactor: derateFactor,
    proof,
  };
  if (DRY_COOLER_CACHE.size > 1024) DRY_COOLER_CACHE.clear();
  DRY_COOLER_CACHE.set(cacheKey, result);
  return result;
}

/**
 * Computes annual mean PUE across NYC LGA representative weather bins.
 */
export function computeAnnualMeanPue(params: {
  readonly podItKw: number;
  readonly catalogRatingKw: number;
  readonly itClass: ItLiquidClass;
  readonly fwsGlycolPct: number;
  readonly isAdiabatic: boolean;
  readonly hasTrimChiller: boolean;
  readonly maxFanPowerKw?: number;
  readonly boxCount?: number;
}): number {
  const bins: readonly { readonly dbF: number; readonly wbF: number; readonly weight: number }[] = [
    { dbF: 28, wbF: 24, weight: 0.2 },
    { dbF: 48, wbF: 42, weight: 0.28 },
    { dbF: 65, wbF: 58, weight: 0.27 },
    { dbF: 80, wbF: 69, weight: 0.2 },
    { dbF: 91, wbF: 74, weight: 0.05 },
  ];

  const boxScale = params.boxCount ?? Math.max(1, Math.ceil(params.podItKw / 500));
  const perBoxCatalogKw = params.catalogRatingKw / boxScale;
  const scaledMaxFanPowerKw =
    params.maxFanPowerKw ?? (perBoxCatalogKw >= 900 ? 26.0 : 16.0) * boxScale;

  let weightedFacility = 0;
  let weightedIt = 0;
  for (const bin of bins) {
    const pt = solveDryCoolerOperatingPoint({
      podItKw: params.podItKw,
      catalogRatingKw: params.catalogRatingKw,
      itClass: params.itClass,
      ambientF: bin.dbF,
      wetBulbF: bin.wbF,
      fwsGlycolPct: params.fwsGlycolPct,
      isAdiabatic: params.isAdiabatic,
      hasTrimChiller: params.hasTrimChiller,
      maxFanPowerKw: scaledMaxFanPowerKw,
      boxCount: boxScale,
    });
    weightedFacility += pt.totalFacilityKw * bin.weight;
    weightedIt += Math.max(1, pt.podItActualKw) * bin.weight;
  }
  return weightedFacility / weightedIt;
}

/**
 * Maekawa acoustic barrier diffraction insertion loss at frequency f (Hz).
 * Returns strictly 0 dB when receiver windows overlook roof/barrier OR when
 * barrier height fails to break the direct source-to-receiver line of sight.
 */
export function computeMaekawaInsertionLoss(params: {
  readonly frequencyHz: number;
  readonly distTotalM: number;
  readonly barrierHeightM: number;
  readonly sourceHeightM: number;
  readonly receiverHeightM: number;
  readonly sourceToBarrierM: number;
  readonly resOverlooks: boolean;
}): { readonly pathDiffM: number; readonly insertionLossDb: number } {
  if (params.resOverlooks) {
    return { pathDiffM: 0, insertionLossDb: 0 };
  }
  const totalHorizM = Math.max(1.0, params.distTotalM);
  const dSb = Math.max(0.5, Math.min(params.sourceToBarrierM, totalHorizM - 0.5));
  const dBr = Math.max(0.5, totalHorizM - dSb);
  const losHeightM =
    params.sourceHeightM +
    (params.receiverHeightM - params.sourceHeightM) * (dSb / (dSb + dBr));
  if (params.barrierHeightM <= losHeightM) {
    return { pathDiffM: 0, insertionLossDb: 0 };
  }
  const direct = Math.hypot(dSb + dBr, params.receiverHeightM - params.sourceHeightM);
  const overBarrier =
    Math.hypot(dSb, params.barrierHeightM - params.sourceHeightM) +
    Math.hypot(dBr, params.barrierHeightM - params.receiverHeightM);
  const pathDiffM = overBarrier - direct;
  if (pathDiffM <= 0) {
    return { pathDiffM: 0, insertionLossDb: 0 };
  }
  const fresnelN = (2 * pathDiffM * params.frequencyHz) / SPEED_OF_SOUND_MS;
  const insertionLossDb = Math.min(20, 10 * Math.log10(3 + 20 * fresnelN));
  return { pathDiffM, insertionLossDb };
}

const BATCH_OMITTED_ACOUSTIC_PROOF: SourceProof = {
  id: 'therm-acoustic-lp',
  metric: 'Hemispherical + Maekawa Acoustic Compliance',
  formula: 'L_p(r) = (L_w + 50·log10(r_fan)) - 20·log10(r_m) - 10·log10(4π/Q) - IL_Maekawa(f)',
  substitutedInputs: '',
  resultFormatted: '',
  provenanceTier: 'STAT',
  citation: 'NYC Admin. Code §§ 24-227(a), 24-232 & ZR §§ 42-413/414 / NJ N.J.A.C. 7:29',
  statutoryBasis: 'Hemispherical and Maekawa diffraction acoustic compliance check.',
};

/**
 * Hemispherical (Q=2, -8 dB) + fan-speed law (50*log10(r_fan)) + Maekawa 125 Hz octave acoustic solver.
 * Explicitly separates:
 * - NYC Admin. Code § 24-227(a) (42 dBA interior open window)
 * - NYC Admin. Code § 24-232 (53.0 dB @ 125 Hz interior open window)
 * - NYC ZR §§ 42-413 & 42-414 (74 dB M1 / 75 dB M2-M3 lot-line 75–150 Hz band, minus 6 dB adjoining R -> 68/69 dB)
 * - NJ N.J.A.C. 7:29 (50 dBA residential property line)
 */
export function evaluateAcousticCompliance(
  input: AcousticInput,
): AcousticResult {
  const q: DirectivityQ = input.directivityQ ?? 2;
  const geomAttenDb = 10 * Math.log10((4 * Math.PI) / q);
  const distMeters = Math.max(3.0, input.distToResFt * FT_TO_M);
  const fanRatio = Math.min(1.0, Math.max(0.2, input.fanSpeedRatio ?? 1.0));
  const fanSpeedDeltaDb = 50 * Math.log10(fanRatio);
  const windowLossDb = input.windowLossDb ?? 0;
  const silencerDeltaDb = input.hasDischargeSilencer ? 7.0 : 0.0;
  const resOverlooks = input.resOverlooks ?? false;
  const adjResZone = input.adjResZone ?? false;
  const deviceCount = Math.max(1, input.deviceCount ?? 1);

  const effectiveLwDba = input.baseLwDba + fanSpeedDeltaDb - silencerDeltaDb;
  const effectiveLw125Hz =
    input.baseLwDba + 4.0 + fanSpeedDeltaDb - silencerDeltaDb * 0.65;

  let maekawaPathDiffM = 0;
  let barrierIl125HzDb = 0;
  let barrierIl1000HzDb = 0;

  if (input.hasAcousticBarrier) {
    const b125 = computeMaekawaInsertionLoss({
      frequencyHz: 125,
      distTotalM: distMeters,
      barrierHeightM: input.barrierHeightM ?? 4.0,
      sourceHeightM: input.sourceHeightM ?? 2.5,
      receiverHeightM: input.receiverHeightM ?? 2.5,
      sourceToBarrierM: input.sourceToBarrierM ?? 3.0,
      resOverlooks,
    });
    const b1000 = computeMaekawaInsertionLoss({
      frequencyHz: 1000,
      distTotalM: distMeters,
      barrierHeightM: input.barrierHeightM ?? 4.0,
      sourceHeightM: input.sourceHeightM ?? 2.5,
      receiverHeightM: input.receiverHeightM ?? 2.5,
      sourceToBarrierM: input.sourceToBarrierM ?? 3.0,
      resOverlooks,
    });
    maekawaPathDiffM = b125.pathDiffM;
    barrierIl125HzDb = b125.insertionLossDb;
    barrierIl1000HzDb = b1000.insertionLossDb;
  }

  const barrierIlBroadbandDb = input.hasAcousticBarrier
    ? 0.72 * barrierIl1000HzDb
    : 0;

  const splDbaAtReceiver =
    effectiveLwDba -
    20 * Math.log10(distMeters) -
    geomAttenDb -
    barrierIlBroadbandDb -
    windowLossDb;
  const singleDeviceSplDba =
    deviceCount > 1 ? splDbaAtReceiver - 10 * Math.log10(deviceCount) : splDbaAtReceiver;

  const splDisplayFormatted =
    input.skipProof && splDbaAtReceiver <= (input.jur === 'NYC' ? 42.0 : 50.0)
      ? ''
      : formatSplDba(splDbaAtReceiver);

  const spl125HzDb =
    effectiveLw125Hz -
    20 * Math.log10(distMeters) -
    geomAttenDb -
    barrierIl125HzDb -
    windowLossDb;

  // Manufacturing lot-line distance & SPL for NYC ZR §§ 42-413 / 42-414 (distinct from distant residential window!)
  const inferredLotHalfWidthFt =
    input.lotLineDistFt ??
    (input.lotSf !== undefined && input.lotSf > 0
      ? Math.max(35.0, 0.5 * Math.sqrt(input.lotSf))
      : 50.0);
  const zrLotLineDistFt = adjResZone
    ? Math.max(10.0, Math.min(inferredLotHalfWidthFt, Math.max(35.0, input.distToResFt)))
    : Math.max(15.0, inferredLotHalfWidthFt);
  const zrLotLineDistMeters = Math.max(3.0, zrLotLineDistFt * FT_TO_M);
  let zrLotLineBarrierIl125Db = 0;
  if (input.hasAcousticBarrier) {
    zrLotLineBarrierIl125Db = computeMaekawaInsertionLoss({
      frequencyHz: 125,
      distTotalM: zrLotLineDistMeters,
      barrierHeightM: input.barrierHeightM ?? 4.0,
      sourceHeightM: input.sourceHeightM ?? 2.5,
      receiverHeightM: 2.5, // lot-line boundary plane at 2.5m elevation
      sourceToBarrierM: input.sourceToBarrierM ?? 3.0,
      resOverlooks: false, // lot-line boundary is at grade/fence height, not upper-story overlooking window
    }).insertionLossDb;
  }
  const zrLotLineSpl125HzDb =
    effectiveLw125Hz -
    20 * Math.log10(zrLotLineDistMeters) -
    geomAttenDb -
    zrLotLineBarrierIl125Db;

  const broadbandLimitDba = input.jur === 'NYC' ? 42.0 : 50.0;
  const cumulativeLotLimitDba = input.jur === 'NYC' ? 45.0 : 50.0;
  // NYC Admin. Code § 24-232 residential open-window 125 Hz octave limit is strictly 53.0 dB
  const octave125HzLimitDb = input.jur === 'NYC' ? 53.0 : 60.0;
  // NYC ZR §§ 42-413 / 42-414 apply strictly to Manufacturing Districts (M1: 74 dB, M2/M3: 75 dB, -6 dB adjoining R).
  // Standalone calls omitting `zoning` default to M1; explicit non-M districts (C*, R*, BPC, etc.) have null ZR lot-line limit.
  const zUp = input.zoning === undefined ? 'M1' : input.zoning.toUpperCase().trim();
  const isManufacturingDistrict = zUp.startsWith('M');
  const zrBase75To150Db = zUp.startsWith('M2') || zUp.startsWith('M3') ? 75.0 : 74.0;
  const zrLotLine125HzLimitDb =
    input.jur === 'NYC' && isManufacturingDistrict
      ? zrBase75To150Db - (adjResZone ? 6.0 : 0.0)
      : null;

  const passesBroadband = splDbaAtReceiver <= broadbandLimitDba;
  const passesCumulativeLotBroadband = splDbaAtReceiver <= cumulativeLotLimitDba;
  const passesStatutoryBroadband =
    input.jur === 'NYC'
      ? singleDeviceSplDba <= broadbandLimitDba && passesCumulativeLotBroadband
      : passesBroadband;
  const passes125HzOctave = spl125HzDb <= octave125HzLimitDb;
  const passesZrLotLine125Hz =
    zrLotLine125HzLimitDb === null || zrLotLineSpl125HzDb <= zrLotLine125HzLimitDb;

  const minSetbackNoBarrierM = input.skipProof
    ? 0
    : Math.pow(
        10,
        (effectiveLwDba - geomAttenDb - windowLossDb - broadbandLimitDba) / 20,
      );
  const minSetbackNoBarrierFt = minSetbackNoBarrierM / FT_TO_M;

  const blockers: string[] = [];
  const warnings: string[] = [];
  const fullyMitigatedConfig =
    Boolean(input.hasAcousticBarrier) && Boolean(input.hasDischargeSilencer);

  if (!passesBroadband) {
    const excess = splDbaAtReceiver - broadbandLimitDba;
    if (input.jur === 'NYC' && passesStatutoryBroadband) {
      // Multi-device cluster where single device <= 42.0 dBA (§ 24-227(a)) AND combined cluster <= 45.0 dBA (§ 24-227(b)):
      // both modeled statutory limits are satisfied, but combined cluster exceeds 42.0 dBA underwriting allowance for unmodelled host HVAC.
      const [singleSplStr, singleLimStr] = formatDisplayComparison(
        singleDeviceSplDba,
        '<=',
        broadbandLimitDba,
        1,
      );
      const [rawClusterSpl, rawTargetLim] = formatDisplayComparison(
        splDbaAtReceiver,
        '>',
        broadbandLimitDba,
        1,
      );
      const [rawCumSpl] = formatDisplayComparison(
        splDbaAtReceiver,
        '<=',
        cumulativeLotLimitDba,
        1,
      );
      const dCluster = Math.max(
        rawClusterSpl.split('.')[1]?.length ?? 1,
        rawCumSpl.split('.')[1]?.length ?? 1,
      );
      const [clusterSplStr, targetLimStr] =
        dCluster > (rawClusterSpl.split('.')[1]?.length ?? 1)
          ? formatDisplayComparison(splDbaAtReceiver, '>', broadbandLimitDba, dCluster)
          : [rawClusterSpl, rawTargetLim];
      const [clusterCumStr, cumLimStr] = formatDisplayComparison(
        splDbaAtReceiver,
        '<=',
        cumulativeLotLimitDba,
        dCluster,
      );
      const clusterSplLabel =
        splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${clusterSplStr} dBA`;
      const msg = input.skipProof
        ? 'CLUSTER_MARGIN'
        : `NYC Admin. Code § 24-227(b) host-HVAC margin exceedance: single pod ${singleSplStr} dBA <= ${singleLimStr} dBA (§ 24-227(a)) and ${deviceCount}-pod cluster ${clusterCumStr} dBA <= ${cumLimStr} dBA (§ 24-227(b)), exceeding ${targetLimStr} dBA conservative cluster design target (${clusterSplLabel} > ${targetLimStr} dBA, +${formatPositiveExcessDb(excess)} dB; existing host HVAC sound power is unmodelled) at ${Math.round(input.distToResFt)} ft.`;
      if (fullyMitigatedConfig || (input.distToResFt < 60 && resOverlooks)) {
        blockers.push(msg);
      } else {
        warnings.push(msg);
      }
    } else {
      let msg: string;
      if (input.skipProof) {
        msg = 'FAIL';
      } else if (input.jur === 'NYC') {
        if (singleDeviceSplDba > broadbandLimitDba) {
          const [sLhs, sRhs] = formatDisplayComparison(
            singleDeviceSplDba,
            '>',
            broadbandLimitDba,
            1,
          );
          const sDisp =
            singleDeviceSplDba < 20.0 ? '< 20.0 dBA (below ambient)' : `${sLhs} dBA`;
          const [clLhs] = formatDisplayComparison(
            splDbaAtReceiver,
            '>',
            broadbandLimitDba,
            sLhs.split('.')[1]?.length ?? 1,
          );
          const clDisp =
            splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${clLhs} dBA`;
          msg = `NYC Admin. Code § 24-227(a) VIOLATION: single-device ${sDisp} (cluster ${clDisp}) > ${sRhs} dBA single-device cap (+${formatPositiveExcessDb(singleDeviceSplDba - broadbandLimitDba)} dB) at ${Math.round(input.distToResFt)} ft.`;
        } else {
          const [cLhs, cRhs] = formatDisplayComparison(
            splDbaAtReceiver,
            '>',
            cumulativeLotLimitDba,
            1,
          );
          const cDisp =
            splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${cLhs} dBA`;
          msg = `NYC Admin. Code § 24-227(b) VIOLATION: ${deviceCount}-pod cluster ${cDisp} > ${cRhs} dBA cumulative lot cap (+${formatPositiveExcessDb(splDbaAtReceiver - cumulativeLotLimitDba)} dB) at ${Math.round(input.distToResFt)} ft.`;
        }
      } else {
        const [njLhs, njRhs] = formatDisplayComparison(
          splDbaAtReceiver,
          '>',
          broadbandLimitDba,
          1,
        );
        const njDisp =
          splDbaAtReceiver < 20.0 ? '< 20.0 dBA (below ambient)' : `${njLhs} dBA`;
        msg = `NJ N.J.A.C. 7:29 VIOLATION: ${njDisp} > ${njRhs} dBA nighttime residential limit (+${formatPositiveExcessDb(excess)} dB) at ${Math.round(input.distToResFt)} ft.`;
      }
      if (fullyMitigatedConfig || excess > 6 || (input.distToResFt < 60 && resOverlooks)) {
        blockers.push(msg);
      } else {
        warnings.push(msg);
      }
    }
  }

  if (input.jur === 'NYC' && !passes125HzOctave) {
    const excess125 = spl125HzDb - octave125HzLimitDb;
    const [oLhs, oRhs] = input.skipProof
      ? ['', '']
      : formatDisplayComparison(spl125HzDb, '>', octave125HzLimitDb, 1);
    const msg = input.skipProof
      ? 'FAIL_125'
      : `NYC Admin. Code § 24-232 125 Hz VIOLATION: ${oLhs} dB > ${oRhs} dB (+${formatPositiveExcessDb(excess125)} dB).`;
    if (fullyMitigatedConfig || excess125 > 5) {
      blockers.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  if (input.jur === 'NYC' && zrLotLine125HzLimitDb !== null && !passesZrLotLine125Hz) {
    const excessZr = zrLotLineSpl125HzDb - zrLotLine125HzLimitDb;
    const [zLhs, zRhs] = input.skipProof
      ? ['', '']
      : formatDisplayComparison(zrLotLineSpl125HzDb, '>', zrLotLine125HzLimitDb, 1);
    const zrMsg = input.skipProof
      ? 'FAIL_ZR'
      : `NYC ZR §§ 42-413${adjResZone ? ' & 42-414 (-6 dB adjoining R)' : ''} Lot-Line 75–150 Hz VIOLATION at ${Math.round(zrLotLineDistFt)} ft lot line: ${zLhs} dB > ${zRhs} dB (+${formatPositiveExcessDb(excessZr)} dB).`;
    if (fullyMitigatedConfig || excessZr > 5) {
      blockers.push(zrMsg);
    } else {
      warnings.push(zrMsg);
    }
  }

  if (
    resOverlooks &&
    input.hasAcousticBarrier &&
    (broadbandLimitDba - splDbaAtReceiver < 10.0 ||
      (input.jur === 'NYC' && octave125HzLimitDb - spl125HzDb < 10.0))
  ) {
    warnings.push(
      input.skipProof
        ? 'WARN_OVERLOOK'
        : 'Overlooking residential windows (R6–R10): line-of-sight breaks shadow zone -> Maekawa parapet IL collapses to 0 dB.',
    );
  }

  if (passesBroadband && broadbandLimitDba - splDbaAtReceiver < 3.0) {
    const marginDb = Math.max(0, broadbandLimitDba - splDbaAtReceiver);
    const marginLabel =
      marginDb <= 1e-9
        ? '0.0 dB'
        : `${formatDisplayComparison(marginDb, '<', 3.0, 1)[0]} dB`;
    warnings.push(
      input.skipProof
        ? 'WARN_NARROW'
        : `Narrow acoustic margin: ${splDisplayFormatted} is within ${marginLabel} (<3.0 dB) of ${broadbandLimitDba.toFixed(0)} dBA limit.`,
    );
  }

  let status: GateStatus = 'PASS';
  if (blockers.length > 0) {
    status = 'FAIL';
  } else if (warnings.length > 0) {
    status = 'WARN';
  }

  let proof: SourceProof;
  if (input.skipProof) {
    proof = BATCH_OMITTED_ACOUSTIC_PROOF;
  } else {
    const spl125Display = spl125HzDb < 20.0 ? '< 20.0 dB' : `${spl125HzDb.toFixed(1)} dB`;
    const zrSplDisplay =
      zrLotLineSpl125HzDb < 20.0 ? '< 20.0 dB' : `${zrLotLineSpl125HzDb.toFixed(1)} dB`;
    proof = {
      id: 'therm-acoustic-lp',
      metric: 'Hemispherical + Maekawa Acoustic Compliance',
      formula:
        'L_p(r) = (L_w + 50·log10(r_fan)) - 20·log10(r_m) - 10·log10(4π/Q) - IL_Maekawa(f)',
      substitutedInputs: `L_w=${input.baseLwDba.toFixed(1)} dBA, r_fan=${(fanRatio * 100).toFixed(0)}% (${fanSpeedDeltaDb.toFixed(1)} dB), r_res=${distMeters.toFixed(1)} m (${Math.round(input.distToResFt)} ft${input.distToResFt < 10 ? ', min 3.0m near-field floor' : ''}), r_lot=${zrLotLineDistMeters.toFixed(1)} m (${Math.round(zrLotLineDistFt)} ft), Q=${q} (-${geomAttenDb.toFixed(1)} dB), IL_125Hz=${barrierIl125HzDb.toFixed(1)} dB${resOverlooks ? ' [OVERLOOKED=0]' : ''}, raw_Lp=${splDbaAtReceiver.toFixed(1)} dBA`,
      resultFormatted:
        input.jur === 'NYC' && zrLotLine125HzLimitDb !== null
          ? `${splDisplayFormatted} (limit ${broadbandLimitDba.toFixed(0)} dBA § 24-227(a) / 45 dBA § 24-227(b)) · ${spl125Display} @ 125 Hz window (§ 24-232 limit ${octave125HzLimitDb.toFixed(0)} dB) · ${zrSplDisplay} @ lot line (ZR limit ${zrLotLine125HzLimitDb.toFixed(0)} dB)`
          : `${splDisplayFormatted} (limit ${broadbandLimitDba.toFixed(0)} dBA) · ${spl125Display} @ 125 Hz (limit ${octave125HzLimitDb.toFixed(0)} dB)`,
      provenanceTier: 'STAT',
      citation:
        input.jur === 'NYC'
          ? 'NYC Admin. Code § 24-227(a) (42 dBA) & (b) (45 dBA cumulative), § 24-232 (53 dB @ 125 Hz); NYC ZR §§ 42-413 & 42-414 (68/69 dB lot-line adjoining R)'
          : 'NJ Noise Control Regulation N.J.A.C. 7:29 (50 dBA nighttime residential)',
      statutoryBasis:
        input.jur === 'NYC'
          ? 'NYC Admin. Code § 24-227(a) caps any single circulation device at 42 dB(A) and § 24-227(b) caps cumulative lot circulation devices at 45 dB(A) measured 3 ft inside an open residential window (42.0 dBA combined cluster target reserves a 3 dB equal-energy margin for unmodelled host building HVAC; field-verify combined 10 PM ambient + host HVAC); § 24-232 caps 125 Hz at 53 dB at the residential window; in Manufacturing Districts, ZR §§ 42-413 & 42-414 cap 75–150 Hz at the lot line at 74 dB (M1) / 75 dB (M2/M3), reduced by 6 dB to 68/69 dB adjoining a Residence district.'
          : 'NJ N.J.A.C. 7:29-1.2 caps nighttime (10 PM–7 AM) continuous airborne sound from commercial or industrial operations at 50 dBA measured at any residential property line.',
    };
  }

  return {
    distMeters,
    geomAttenDb,
    fanSpeedDeltaDb,
    effectiveLwDba,
    maekawaPathDiffM,
    barrierIl125HzDb,
    barrierIl1000HzDb,
    silencerDeltaDb,
    splDbaAtReceiver,
    singleDeviceSplDba,
    splDisplayFormatted,
    spl125HzDb,
    zrLotLineDistFt,
    zrLotLineSpl125HzDb,
    broadbandLimitDba,
    cumulativeLotLimitDba,
    octave125HzLimitDb,
    zrLotLine125HzLimitDb,
    passesBroadband,
    passesStatutoryBroadband,
    passesCumulativeLotBroadband,
    passes125HzOctave,
    passesZrLotLine125Hz,
    status,
    minSetbackNoBarrierFt,
    blockers,
    warnings,
    proof,
  };
}

export interface PeakAcousticMitigationOutcome {
  readonly retrofitApplied: boolean;
  readonly retrofitDays: 0 | 14 | 21;
  readonly retrofitCapexUsd: number;
  readonly hardFailure: boolean;
  readonly effectiveAcoustic: AcousticResult;
  readonly attemptedRetrofitAcoustic: AcousticResult;
}

/**
 * Single canonical peak-envelope acoustic retrofit & schedule solver shared identically across
 * Mode 2 Simulator Event 3, Monte Carlo schedule (`structuralAcousticDays`), Pareto Optimizer, and Export Packet.
 * When retrofit fails (`retrofitApplied: false`), returns `retrofitDays: 0, retrofitCapexUsd: 0` and keeps
 * `effectiveAcoustic` as the configured stack's actual `envelopePeakAcoustic` (exposing `attemptedRetrofitAcoustic`
 * separately for diagnostic reporting so G2 headline, G2 blockers, Event 3, and Site-Walk Step 4 never contradict).
 */
export function evaluatePeakAcousticMitigation(params: {
  readonly parcel: Pick<
    ParcelRecord,
    'jur' | 'zoning' | 'distToResFt' | 'lotSf' | 'resOverlooks' | 'adjResZone'
  >;
  readonly cooling: CoolingTopology;
  readonly hasAcousticPkg: boolean;
  readonly boxCount: number;
  readonly peakEnvelopeFanSpeedRatio: number;
  readonly envelopePeakAcoustic: AcousticResult;
  readonly skipProof?: boolean;
}): PeakAcousticMitigationOutcome {
  const { parcel, boxCount, envelopePeakAcoustic: ac } = params;
  const clearsAllAcousticTargets = (cand: AcousticResult): boolean =>
    cand.passesBroadband &&
    cand.passesStatutoryBroadband &&
    cand.blockers.length === 0 &&
    (parcel.jur !== 'NYC' || (cand.passes125HzOctave && cand.passesZrLotLine125Hz));

  if (clearsAllAcousticTargets(ac)) {
    return {
      retrofitApplied: false,
      retrofitDays: 0,
      retrofitCapexUsd: 0,
      hardFailure: false,
      effectiveAcoustic: ac,
      attemptedRetrofitAcoustic: ac,
    };
  }

  const spec = coolingTopologyToParams(params.cooling);
  const mitigatedAc = params.hasAcousticPkg
    ? ac
    : evaluateAcousticCompliance({
        jur: parcel.jur,
        zoning: parcel.zoning,
        distToResFt: parcel.distToResFt,
        lotSf: parcel.lotSf,
        deviceCount: boxCount,
        baseLwDba: spec.baseLwDba + 10 * Math.log10(boxCount),
        fanSpeedRatio: params.peakEnvelopeFanSpeedRatio,
        directivityQ: 2,
        resOverlooks: parcel.resOverlooks,
        adjResZone: parcel.adjResZone,
        hasAcousticBarrier: true,
        hasDischargeSilencer: true,
        skipProof: params.skipProof,
      });

  if (!params.hasAcousticPkg && clearsAllAcousticTargets(mitigatedAc)) {
    const retrofitDays: 14 | 21 = ac.status === 'FAIL' ? 21 : 14;
    const retrofitCapexUsd = (ac.status === 'FAIL' ? 55000 : 28000) * boxCount;
    return {
      retrofitApplied: true,
      retrofitDays,
      retrofitCapexUsd,
      hardFailure: false,
      effectiveAcoustic: mitigatedAc,
      attemptedRetrofitAcoustic: mitigatedAc,
    };
  }

  return {
    retrofitApplied: false,
    retrofitDays: 0,
    retrofitCapexUsd: 0,
    hardFailure: true,
    effectiveAcoustic: ac,
    attemptedRetrofitAcoustic: mitigatedAc,
  };
}

/**
 * Evaluates 70 sq ft pod slab loading (bare pod vs integrated skid with VRLA + Xfmr/SWGR)
 * against 2022 NYCBC Table 1607.1 (NYC) or NJ UCC / IBC Table 1607.1 (NJ).
 */
export function evaluateStructuralSlab(params: {
  readonly podItKw: number;
  readonly boxCount?: number;
  readonly jur?: Jurisdiction;
  readonly includesSkiddedXfmrSwgr?: boolean;
  readonly includesColocatedVrlaUps?: boolean;
  readonly floorLevel?: number; // 0 = ground floor slab-on-grade
  readonly bldgClass?: string;
  readonly roofMountedCooler?: boolean;
}): StructuralSlabResult {
  const jur = params.jur ?? 'NYC';
  const boxCount = Math.max(1, params.boxCount ?? (params.podItKw > 500 ? Math.ceil(params.podItKw / 500) : 1));
  const perBoxItKw = params.podItKw > 500 && boxCount > 1 ? params.podItKw / boxCount : params.podItKw;
  const floorLevel = params.floorLevel ?? 0;
  const roofDunnageRequired = params.roofMountedCooler ?? false;

  // Bare 10x7 enclosure dead-load mass schedule (2022 NYCBC / IBC Table 1607.1 basis):
  // 300 kW pod = 15,000 lbs (214.3 psf); 410 kW pod = 18,025 lbs (257.5 psf); 500 kW pod = 20,500 lbs (292.9 psf)
  const clampedKw = Math.max(150, Math.min(500, perBoxItKw));
  let bareBoxWeightLbs = 15000 + ((clampedKw - 300) / 200) * (20500 - 15000);
  if (perBoxItKw <= 300) {
    bareBoxWeightLbs = 15000 * (perBoxItKw / 300);
  }

  let perBoxWeightLbs = bareBoxWeightLbs;
  if (params.includesSkiddedXfmrSwgr) {
    perBoxWeightLbs += 5500; // 3,500 lbs xfmr + 2,000 lbs 800A SWGR
  }
  if (params.includesColocatedVrlaUps) {
    perBoxWeightLbs += 8500; // 65 kWh VRLA cabinet
  }

  const podEnclosurePsf = bareBoxWeightLbs / POD_FOOTPRINT_SQFT;
  const integratedSkidPsf = (bareBoxWeightLbs + 5500 + 8500) / POD_FOOTPRINT_SQFT;
  const floorLoadPsf = perBoxWeightLbs / POD_FOOTPRINT_SQFT;
  const totalClusterWeightLbs = perBoxWeightLbs * boxCount;

  const bldgClass = (params.bldgClass ?? 'E1').toUpperCase();
  const isHeavyIndustrial =
    bldgClass.startsWith('F') ||
    bldgClass.startsWith('E') ||
    bldgClass.startsWith('4B');

  const codeLabel =
    jur === 'NYC'
      ? '2022 NYCBC Table 1607.1'
      : 'NJ UCC (N.J.A.C. 5:23-3.14) / IBC Table 1607.1';
  const roofCodeLabel =
    jur === 'NYC'
      ? '2022 NYCBC §§ 1607/1608'
      : 'NJ UCC / IBC §§ 1607/1608';

  const reasons: string[] = [];
  let status: GateStatus = 'PASS';
  let capexAdderUsd = 0;
  let scheduleDaysAdded = 0;

  if (floorLevel === 0) {
    if (floorLoadPsf > 400) {
      status = 'WARN';
      reasons.push(
        `Ground-floor slab load ${floorLoadPsf.toFixed(1)} psf (${formatIntCommas(perBoxWeightLbs)} lbs / 70 sf): verify >=6 in reinforced slab (>=3,500 psi) or split Xfmr/UPS to adjacent bay.`,
      );
    } else {
      reasons.push(
        `Ground-floor slab-on-grade: ${podEnclosurePsf.toFixed(1)} psf bare pod clears typical 400–600 psf industrial slab benchmark; colocated ${integratedSkidPsf.toFixed(1)} psf integrated skid over 70 sf/box requires field slab-core verification (>=6 in reinforced slab, >=3,500–4,000 psi) or bay-split Xfmr/UPS placement.`,
      );
    }
  } else {
    if (floorLoadPsf > 250) {
      status = 'FAIL';
      capexAdderUsd += 95000 * boxCount;
      scheduleDaysAdded += 56;
      const [loadStr, lim250Str] = formatDisplayComparison(floorLoadPsf, '>', 250, 1);
      reasons.push(
        `${codeLabel} FAIL: upper-floor load ${loadStr} psf exceeds both Light Mfg/Whse (125 psf) & Heavy Mfg (${lim250Str} psf) design live-load benchmarks; ground-floor slab-on-grade mandatory.`,
      );
    } else if (!isHeavyIndustrial && floorLoadPsf > 125) {
      status = 'FAIL';
      capexAdderUsd += 95000 * boxCount;
      scheduleDaysAdded += 56;
      const [loadStr, lim125Str] = formatDisplayComparison(floorLoadPsf, '>', 125, 1);
      reasons.push(
        `${codeLabel} FAIL: upper-floor load ${loadStr} psf exceeds non-heavy Light Mfg/Whse (${lim125Str} psf) design live-load benchmark (class ${bldgClass} is not rated for 250 psf Heavy Mfg); ground-floor slab-on-grade mandatory.`,
      );
    } else if (!isHeavyIndustrial) {
      status = 'FAIL';
      capexAdderUsd += 95000 * boxCount;
      scheduleDaysAdded += 56;
      reasons.push(
        `${codeLabel} FAIL: non-heavy upper floor (class ${bldgClass}, 125 psf uniform design live load) unverified for ${floorLoadPsf.toFixed(1)} psf concentrated 70 sq ft pod load; ground-floor slab-on-grade mandatory.`,
      );
    } else {
      status = 'WARN';
      capexAdderUsd += 65000 * boxCount;
      scheduleDaysAdded += 42;
      reasons.push(
        `Upper floor Heavy Mfg (250 psf) marginal for ${floorLoadPsf.toFixed(1)} psf (${codeLabel}): requires PE punching-shear audit + steel spreader beams (+$65k/box, +6–8 wks).`,
      );
    }
  }

  if (roofDunnageRequired) {
    capexAdderUsd += 85000 * boxCount;
    scheduleDaysAdded += 42;
    if (status === 'PASS') status = 'WARN';
    reasons.push(
      `Rooftop dry cooler (40–65 psf wet) exceeds ordinary flat-roof 20–30 psf live / 25 psf snow load (${roofCodeLabel}): requires steel dunnage spanning primary columns + PE structural filing.`,
    );
  }

  const proof: SourceProof = {
    id: 'therm-structural-slab',
    metric: 'Pod Uniform Floor Load (70 sq ft Footprint / Box)',
    formula: `q_slab = PerBox_Weight_lbs / 70 sq ft vs ${codeLabel}`,
    substitutedInputs: `Boxes=${boxCount}, BareWeight=${formatIntCommas(bareBoxWeightLbs)} lbs/box (${podEnclosurePsf.toFixed(1)} psf), IntegratedSkid=${integratedSkidPsf.toFixed(1)} psf, TotalCluster=${formatIntCommas(totalClusterWeightLbs)} lbs, Floor=${floorLevel === 0 ? 'Ground (Slab-on-Grade)' : `Floor ${floorLevel}`}`,
    resultFormatted: `${floorLoadPsf.toFixed(1)} psf active (${podEnclosurePsf.toFixed(1)} psf bare / ${integratedSkidPsf.toFixed(1)} psf skid · ${status})`,
    provenanceTier: 'STAT',
    citation:
      jur === 'NYC'
        ? '2022 NYC Building Code Chapter 16, Table 1607.1 & § 1608 (Snow Loads)'
        : 'NJ Uniform Construction Code (N.J.A.C. 5:23-3.14) / IBC Chapter 16, Table 1607.1 & § 1608',
    statutoryBasis:
      jur === 'NYC'
        ? '2022 NYCBC Table 1607.1 sets minimum uniform live loads at 125 psf (Light Manufacturing/Warehouse), 250 psf (Heavy Manufacturing/Storage), and 20–30 psf ordinary flat roof (25 psf ground snow load under § 1608).'
        : 'NJ UCC Building Subcode (N.J.A.C. 5:23-3.14 adopting IBC Table 1607.1) sets minimum uniform live loads at 125 psf (Light Manufacturing/Storage), 250 psf (Heavy Manufacturing/Storage), and 20 psf ordinary flat roof.',
  };

  return {
    boxCount,
    podWeightLbs: perBoxWeightLbs,
    perBoxWeightLbs,
    totalClusterWeightLbs,
    floorLoadPsf,
    podEnclosurePsf,
    integratedSkidPsf,
    floorLevel,
    roofDunnageRequired,
    status,
    capexAdderUsd,
    scheduleDaysAdded,
    reasons,
    proof,
  };
}

/**
 * NYC 1 RCNY § 3616-07 Table 1.3 (1 kWh Indoor Li-ion cliff vs 70 kWh VRLA cap & flywheel bypass),
 * NJ UCC / NFPA 855 indoor ESS thresholds, multi-box (2 × 66.8 kWh) VRLA scaling, and 5-minute IT ride-through autonomy.
 */
export function evaluateFireUpsGate(params: {
  readonly jur: Jurisdiction;
  readonly ups: UpsArchitecture;
  readonly upsKwh?: number;
  readonly boxCount?: number;
  readonly podItKw?: number;
}): FireUpsGateResult {
  const upsUnits = Math.max(1, params.boxCount ?? 1);
  const defaultPerUnitKwh =
    params.ups === 'flywheel'
      ? 0
      : params.ups === 'vrla_65kwh'
        ? 66.8
        : 51.1;
  // PodStackConfig.upsKwh denotes per-pod UPS string capacity (e.g. 66.8 kWh/box VRLA, 51.1 kWh/box Li-ion),
  // scaling across upsUnits = boxCount so 2-box (820 / 1,000 kW) deployments always replicate 2 x 66.8 = 133.6 kWh.
  const perBoxConfiguredKwh = params.upsKwh ?? defaultPerUnitKwh;
  const upsKwh = params.ups === 'flywheel' ? 0 : perBoxConfiguredKwh * upsUnits;

  if (params.ups === 'flywheel') {
    return {
      jur: params.jur,
      ups: params.ups,
      upsUnits,
      upsKwh: 0,
      nycLimitKwh: null,
      status: 'PASS',
      scheduleDaysAdded: 0,
      violatedStatute: null,
      reason:
        params.jur === 'NYC'
          ? 'Kinetic flywheel / ultracapacitor ride-through bypasses 1 RCNY § 3616-07 battery ESS thresholds completely (pair with FDNY COA FK-5-1-12 clean-agent suppression).'
          : 'Kinetic flywheel / ultracapacitor ride-through bypasses NFPA 855 electrochemical battery ESS thresholds completely.',
      proof: {
        id: 'fire-ups-flywheel',
        metric: 'UPS / ESS Permitting Gate',
        formula: 'Non-electrochemical ride-through -> 0 kWh battery storage',
        substitutedInputs: `Jur=${params.jur}, Chemistry=Flywheel/Ultracap, Units=${upsUnits}, kWh=0`,
        resultFormatted:
          params.jur === 'NYC'
            ? 'PASS (Exempt from 1 RCNY § 3616-07 Table 1.3)'
            : 'PASS (Exempt from NFPA 855 Electrochemical ESS)',
        provenanceTier: 'STAT',
        citation:
          params.jur === 'NYC'
            ? '1 RCNY § 3616-07 Table 1.3; NYC FC 112 & NFPA 2001 (FK-5-1-12)'
            : 'N.J.A.C. 5:23-3.14 / IFC & NFPA 855; NFPA 2001 (FK-5-1-12)',
        statutoryBasis:
          'Mechanical flywheels and non-Li-ion ultracapacitors avoid electrochemical lithium-ion thermal-runaway propagation triggers while pairing with NFPA 2001 FK-5-1-12 clean-agent enclosure suppression.',
      },
    };
  }

  // NYC >1.0 kWh Li-ion statutory cliff takes precedence when evaluating Li-ion in NYC
  if (params.ups === 'liion_bess' && params.jur === 'NYC' && upsKwh > 1.0) {
    const [liLhs, liRhs] = formatDisplayComparison(upsKwh, '>', 1.0, 1);
    return {
      jur: 'NYC',
      ups: 'liion_bess',
      upsUnits,
      upsKwh,
      nycLimitKwh: 1.0,
      status: 'FAIL',
      scheduleDaysAdded: 180,
      violatedStatute: '1 RCNY § 3616-07 Table 1.3 (NYC 1 kWh Indoor Li-Ion ESS Cliff)',
      reason: `NYC Fire Code Blocker: ${liLhs} kWh indoor Li-ion UPS exceeds 1 RCNY § 3616-07 Table 1.3's ${liRhs} kWh (3.6 MJ) cap by ${upsKwh >= 2 ? upsKwh.toFixed(0) : liLhs}x — triggers 6–12+ mo DOB/FDNY UL 9540A + TM-2 COA + peer-review + B-28 C-of-F review.`,
      proof: {
        id: 'fire-ups-liion-nyc-fail',
        metric: 'NYC Indoor Li-Ion ESS Threshold',
        formula: 'UPS_kWh <= 1.0 kWh (3.6 MJ) for NYC indoor Li-ion (1 RCNY § 3616-07)',
        substitutedInputs: `Jur=NYC, Chemistry=Li-Ion, Units=${upsUnits}, UPS_kWh=${liLhs} kWh > ${liRhs} kWh limit`,
        resultFormatted: `FAIL (${liLhs}x over 1 kWh NYC cap; +180–365d delay)`,
        provenanceTier: 'STAT',
        citation: '1 RCNY § 3616-07 Table 1.3; 1 RCNY § 101-19; NYC FC 608',
        statutoryBasis:
          '1 RCNY § 3616-07 Table 1.3 reduced the national NFPA 855 20 kWh indoor lithium-ion threshold down to 1.0 kWh (3.6 MJ) in New York City and expressly includes UPS systems.',
      },
    };
  }

  // Physical 5-minute IT graceful-checkpointing ride-through energy feasibility gate
  const required5MinItKwh = params.podItKw !== undefined ? (params.podItKw * 5) / 60 : 0;
  if (upsKwh <= 0 || (params.podItKw !== undefined && upsKwh + 1e-6 < required5MinItKwh)) {
    const refItKw = Math.max(1, params.podItKw ?? 350 * upsUnits);
    const runtimeSec = Math.max(0, (upsKwh / refItKw) * 3600);
    const reqKwh = Math.max(required5MinItKwh, (refItKw * 5) / 60);
    const [autLhs, autRhs] = formatDisplayComparison(upsKwh, '<', reqKwh, 1);
    const [secLhs, secRhs] = formatDisplayComparison(runtimeSec, '<', 300, 1);
    return {
      jur: params.jur,
      ups: params.ups,
      upsUnits,
      upsKwh,
      nycLimitKwh: params.ups === 'vrla_65kwh' ? 70.0 : params.jur === 'NYC' ? 1.0 : 20.0,
      status: 'FAIL',
      scheduleDaysAdded: 0,
      violatedStatute: null,
      reason: `Insufficient UPS ride-through autonomy: ${autLhs} kWh aggregate storage provides ~${secLhs}s idealized IT runtime at ${refItKw.toFixed(0)} kW (< ${autRhs} kWh 5-minute graceful GPU checkpointing requirement).`,
      proof: {
        id: 'fire-ups-autonomy-fail',
        metric: 'UPS 5-Minute Checkpointing Ride-Through Autonomy',
        formula: 'E_UPS >= P_IT * (5 / 60 hr) minimum usable IT ride-through energy',
        substitutedInputs: `Jur=${params.jur}, Chemistry=${params.ups === 'vrla_65kwh' ? 'VRLA' : 'Li-Ion'}, Units=${upsUnits}, E_UPS=${autLhs} kWh < E_5min=${autRhs} kWh @ P_IT=${refItKw.toFixed(0)} kW`,
        resultFormatted: `FAIL (~${secLhs}s runtime < ${secRhs}s 5-min checkpointing minimum)`,
        provenanceTier: 'PHYS',
        citation: 'Conservation of Energy (E = P_IT * Δt) + Graceful GPU State Checkpointing Requirement',
        statutoryBasis:
          'Electrochemical UPS sizing must satisfy both upper fire-code energy limits and lower physical energy conservation (P_IT * 5/60 hr) required for graceful workload drain and state checkpointing.',
      },
    };
  }

  if (params.ups === 'liion_bess') {
    if (params.jur === 'NYC') {
      // Sub-1.0 kWh NYC Li-ion branch (reachable in standalone fire-threshold unit checks without podItKw): cites NYC 1 RCNY § 3616-07
      return {
        jur: 'NYC',
        ups: 'liion_bess',
        upsUnits,
        upsKwh,
        nycLimitKwh: 1.0,
        status: 'PASS',
        scheduleDaysAdded: 0,
        violatedStatute: null,
        reason: `NYC indoor Li-ion micro-buffer (${upsKwh.toFixed(2)} kWh <= 1.0 kWh / 3.6 MJ) stays within 1 RCNY § 3616-07 Table 1.3 fire-code exemption ceiling (sub-minute transient buffer only).`,
        proof: {
          id: 'fire-ups-liion-nyc-sub1kwh',
          metric: 'NYC Indoor Li-Ion ESS Threshold (<=1.0 kWh)',
          formula: 'UPS_kWh <= 1.0 kWh (3.6 MJ) per 1 RCNY § 3616-07 Table 1.3',
          substitutedInputs: `Jur=NYC, Chemistry=Li-Ion, Units=${upsUnits}, UPS_kWh=${upsKwh.toFixed(2)} kWh <= 1.0 kWh`,
          resultFormatted: 'PASS (<= 1.0 kWh NYC 1 RCNY § 3616-07 Table 1.3 fire-code cap)',
          provenanceTier: 'STAT',
          citation: '1 RCNY § 3616-07 Table 1.3; NYC FC 608',
          statutoryBasis:
            'Under 1 RCNY § 3616-07 Table 1.3, indoor lithium-ion ESS/UPS capacity at or below 1.0 kWh (3.6 MJ) does not trigger full DOB/FDNY indoor ESS peer-review and TM-2 COA proceedings.',
        },
      };
    }

    const njExceeds = upsKwh > 20.0;
    const [njLiLhs, njLiRhs] = formatDisplayComparison(
      upsKwh,
      njExceeds ? '>' : '<=',
      20.0,
      1,
    );
    return {
      jur: 'NJ',
      ups: 'liion_bess',
      upsUnits,
      upsKwh,
      nycLimitKwh: 20.0,
      status: njExceeds ? 'WARN' : 'PASS',
      scheduleDaysAdded: njExceeds ? 22 : 0,
      violatedStatute: njExceeds ? 'NFPA 855 (>20 kWh Indoor Li-Ion ESS)' : null,
      reason: njExceeds
        ? `NJ indoor Li-ion UPS (${njLiLhs} kWh across ${upsUnits} unit${upsUnits === 1 ? '' : 's'} > ${njLiRhs} kWh) exceeds national NFPA 855 20 kWh cap (+22d fire-subcode UL 9540A review).`
        : `NJ indoor Li-ion UPS (${njLiLhs} kWh <= ${njLiRhs} kWh) within 20.0 kWh NFPA 855 threshold.`,
      proof: {
        id: 'fire-ups-liion-nj',
        metric: 'NJ Indoor Li-Ion ESS Threshold',
        formula: 'UPS_kWh <= 20.0 kWh (NJ UCC / NFPA 855)',
        substitutedInputs: `Jur=NJ, Chemistry=Li-Ion, Units=${upsUnits}, UPS_kWh=${njLiLhs} kWh ${njExceeds ? '>' : '<='} ${njLiRhs} kWh`,
        resultFormatted: njExceeds ? 'WARN (+22d NFPA 855 review)' : 'PASS',
        provenanceTier: 'STAT',
        citation: 'N.J.A.C. 5:23 / IFC & NFPA 855 (20 kWh Indoor Li-Ion threshold)',
        statutoryBasis:
          'New Jersey enforces the national NFPA 855 20 kWh indoor lithium-ion threshold under N.J.A.C. 5:23, avoiding NYC 1 RCNY § 3616-07 1 kWh cliff while requiring UL 9540A subcode review above 20 kWh.',
      },
    };
  }

  // VRLA lead-acid (NYC & NFPA 855 cap = 70 kWh / 252 MJ per fire area)
  const perUnitKwh = upsKwh / upsUnits;
  const estRideThroughNote =
    params.podItKw !== undefined
      ? `~${((upsKwh / Math.max(1, params.podItKw)) * 60).toFixed(1)} min IT ride-through`
      : perUnitKwh >= 41.6
        ? '~5 min graceful checkpointing'
        : `${perUnitKwh.toFixed(1)} kWh/unit buffer`;

  if (params.jur === 'NYC' && upsKwh > 70.0 && perUnitKwh <= 70.0 && upsUnits > 1) {
    return {
      jur: 'NYC',
      ups: 'vrla_65kwh',
      upsUnits,
      upsKwh,
      nycLimitKwh: 70.0,
      status: 'WARN',
      scheduleDaysAdded: 14,
      violatedStatute:
        '1 RCNY § 3616-07 Table 1.3 (>70 kWh Aggregate VRLA — Separate 2-Hr Fire Areas Required)',
      reason: `WARN: ${upsUnits} × ${perUnitKwh.toFixed(1)} kWh = ${upsKwh.toFixed(1)} kWh aggregate VRLA exceeds 70 kWh single-fire-area cap in NYC; requires separate 2-hr fire-rated rooms/enclosures (+14d DOB partition verification) or kinetic flywheel (${estRideThroughNote}).`,
      proof: {
        id: 'fire-ups-vrla-multibox-nyc',
        metric: 'Multi-Box VRLA UPS Fire-Area Separation (NYC)',
        formula: 'Per_Fire_Area_VRLA <= 70.0 kWh (252 MJ) per 1 RCNY § 3616-07 Table 1.3',
        substitutedInputs: `Jur=NYC, Chemistry=VRLA Lead-Acid, Strings=${upsUnits} × ${perUnitKwh.toFixed(1)} kWh = ${upsKwh.toFixed(1)} kWh aggregate`,
        resultFormatted: `WARN (${upsUnits} × ${perUnitKwh.toFixed(1)} kWh -> requires separate 2-hr fire areas in NYC)`,
        provenanceTier: 'STAT',
        citation: '1 RCNY § 3616-07 Table 1.3 (Lead-Acid 70 kWh / 252 MJ per fire area); NYC FC 608',
        statutoryBasis:
          `Each ${perUnitKwh.toFixed(1)} kWh VRLA string stays at or below 70.0 kWh, but colocating ${upsUnits} × ${perUnitKwh.toFixed(1)} kWh (${upsKwh.toFixed(1)} kWh) in a single undivided NYC room crosses the 70 kWh indoor ESS fire-area threshold under 1 RCNY § 3616-07 Table 1.3 — requiring separate fire-rated enclosures/rooms or kinetic flywheel ride-through.`,
      },
    };
  }

  const passesVrla = params.jur === 'NYC' ? upsKwh <= 70.0 : perUnitKwh <= 70.0;
  const vrlaOp = passesVrla ? '<=' : '>';
  const [vrlaLhs, vrlaRhs] = formatDisplayComparison(
    params.jur === 'NYC' && upsUnits === 1 ? upsKwh : perUnitKwh,
    vrlaOp,
    70.0,
    1,
  );
  return {
    jur: params.jur,
    ups: 'vrla_65kwh',
    upsUnits,
    upsKwh,
    nycLimitKwh: 70.0,
    status: passesVrla ? 'PASS' : 'WARN',
    scheduleDaysAdded: passesVrla ? 0 : params.jur === 'NYC' ? 84 : 28,
    violatedStatute: passesVrla
      ? null
      : params.jur === 'NYC'
        ? '1 RCNY § 3616-07 Table 1.3 (>70 kWh VRLA Indoor ESS)'
        : 'NFPA 855 (>70 kWh VRLA Unit Threshold)',
    reason: passesVrla
      ? upsUnits > 1
        ? `PASS: ${upsUnits} × ${perUnitKwh.toFixed(1)} kWh (${upsKwh.toFixed(1)} kWh total across ${upsUnits} separate modular enclosures; verify >=3 ft / fire-rated NFPA 855 separation on site) keeps each VRLA cabinet <= 70.0 kWh NFPA 855 threshold (${estRideThroughNote}).`
        : `PASS: ${upsKwh.toFixed(1)} kWh VRLA lead-acid UPS stays under the 70 kWh (252 MJ) ${params.jur === 'NYC' ? '1 RCNY § 3616-07 Table 1.3 & NFPA 855' : 'NJ UCC / NFPA 855'} threshold (${estRideThroughNote}).`
      : `WARN: ${vrlaLhs} kWh VRLA exceeds ${vrlaRhs} kWh indoor ESS threshold (+${params.jur === 'NYC' ? '12 wks' : '4 wks'} NFPA 855 review).`,
    proof: {
      id: 'fire-ups-vrla',
      metric: 'VRLA UPS Indoor Threshold',
      formula:
        params.jur === 'NYC'
          ? 'UPS_kWh <= 70.0 kWh (252 MJ) per 1 RCNY § 3616-07 Table 1.3'
          : 'Per_Enclosure_VRLA_kWh <= 70.0 kWh (252 MJ) per NJ UCC / NFPA 855',
      substitutedInputs:
        upsUnits > 1
          ? `Jur=${params.jur}, Chemistry=VRLA Lead-Acid, Strings=${upsUnits} × ${perUnitKwh.toFixed(1)} kWh (${upsKwh.toFixed(1)} kWh total; ${vrlaLhs} kWh/unit ${vrlaOp} ${vrlaRhs} kWh)`
          : `Jur=${params.jur}, Chemistry=VRLA Lead-Acid, UPS_kWh=${vrlaLhs} kWh ${vrlaOp} ${vrlaRhs} kWh`,
      resultFormatted: passesVrla
        ? `PASS (${((perUnitKwh / 70) * 100).toFixed(0)}% of 70 kWh/unit cap${upsUnits > 1 ? ` · ${upsUnits} separated enclosures` : ''})`
        : `WARN (${vrlaLhs} kWh > ${vrlaRhs} kWh)`,
      provenanceTier: 'STAT',
      citation:
        params.jur === 'NYC'
          ? '1 RCNY § 3616-07 Table 1.3 (Lead-Acid 70 kWh / 252 MJ); NYC FC 608'
          : 'N.J.A.C. 5:23 / IFC & NFPA 855 (Lead-Acid 70 kWh / 252 MJ per separated fire area)',
      statutoryBasis:
        params.jur === 'NYC'
          ? 'Lead-acid (VRLA) stationary batteries are exempt from full NYC indoor ESS peer review up to 70 kWh (252 MJ) per fire area under 1 RCNY § 3616-07 Table 1.3.'
          : 'Under NJ UCC / NFPA 855, self-contained modular enclosures with <= 70 kWh (252 MJ) VRLA lead-acid batteries per physically separated fire area stay below the full ESS fire-subcode threshold (field-verify NFPA 855 enclosure separation pre-energization).',
    },
  };
}

/**
 * NYC Local Law 77 (2015) / Local Law 159 (2025) monthly Legionella cooling tower gate.
 */
export function evaluateLl77WaterGate(
  jur: Jurisdiction,
  cooling: CoolingTopology,
): WaterLl77GateResult {
  const coolingLabel = formatCoolingTopology(cooling);

  if (cooling === 'evap_tower') {
    if (jur === 'NYC') {
      return {
        jur,
        cooling,
        ll77Regulated: true,
        status: 'FAIL',
        scheduleDaysAdded: 28,
        annualComplianceUsd: 22000,
        wueLitersPerKwh: 2.1,
        violatedStatute:
          'NYC Local Law 77 (2015) & Local Law 159 (2025) / 24 RCNY Ch. 8',
        reason:
          'HARD FAIL in NYC: Open wet/evaporative cooling tower triggers DOB registration, MPP, 90-day PE/CWT inspections, and LL159 (2025) MONTHLY (<=31-day) ELAP Legionella sampling (up to $25k criminal penalties).',
        proof: {
          id: 'water-ll77-fail',
          metric: 'NYC LL77 / LL159 Cooling Tower Compliance',
          formula: 'Recirculating wet tower in NYC -> 24 RCNY Ch. 8 regulated',
          substitutedInputs: `Jur=NYC, Cooling=${coolingLabel}, WUE=2.1 L/kWh`,
          resultFormatted: 'FAIL (Monthly <=31d Legionella + $22k/yr ops + 28d delay)',
          provenanceTier: 'STAT',
          citation: 'NYC Admin. Code § 28-317.2 (LL77); Local Law 159 of 2025; 24 RCNY Ch. 8',
          statutoryBasis:
            'Local Law 159 of 2025 amended 24 RCNY Ch. 8 to escalate cooling tower Legionella culture sampling from quarterly to monthly (no more than 31 days between samples) by a NYS ELAP-accredited lab.',
        },
      };
    }
    return {
      jur,
      cooling,
      ll77Regulated: false,
      status: 'WARN',
      scheduleDaysAdded: 12,
      annualComplianceUsd: 14000,
      wueLitersPerKwh: 2.1,
      violatedStatute: null,
      reason:
        'Open evaporative tower in NJ avoids NYC LL77/LL159 but adds water/chemical treatment ($14k/yr), plume risk, and +12d plumbing tie-in.',
      proof: {
        id: 'water-nj-evap',
        metric: 'NJ Evaporative Tower Water Compliance',
        formula: 'Wet tower -> potable makeup + chemical blowdown',
        substitutedInputs: `Jur=NJ, Cooling=${coolingLabel}, WUE=2.1 L/kWh`,
        resultFormatted: 'WARN (+12d tie-in, $14k/yr water/chem)',
        provenanceTier: 'MOD',
        citation: 'ASHRAE 188 Legionella Management & NJ Plumbing Subcode (N.J.A.C. 5:23-3.15)',
        statutoryBasis:
          'New Jersey does not impose NYC LL159 monthly criminal mandates, but open evaporative towers require potable makeup, sewer blowdown discharge, and ASHRAE 188 Legionella water management.',
      },
    };
  }

  if (cooling === 'adiabatic_600') {
    return {
      jur,
      cooling,
      ll77Regulated: false,
      status: jur === 'NYC' ? 'WARN' : 'PASS',
      scheduleDaysAdded: 8,
      annualComplianceUsd: 2500,
      wueLitersPerKwh: 0.16,
      violatedStatute: null,
      reason:
        jur === 'NYC'
          ? 'Once-through drain-down adiabatic dry cooler is generally exempt from 24 RCNY Ch. 8 (no recirculating sump), but verify NYC Plumbing Code § PC 428.1.1 & DEP backflow review (+8d).'
          : 'Once-through adiabatic pre-cooled dry cooler eliminates 96°F derating with low water use (~0.16 L/kWh, >80°F hours only).',
      proof: {
        id: 'water-adiabatic',
        metric: 'Adiabatic Dry Cooler Water / LL77 Status',
        formula: 'Non-recirculating drain-down pad (>80°F only) -> WUE ~0.16 L/kWh',
        substitutedInputs: `Jur=${jur}, Cooling=${coolingLabel}, η_sat=78%`,
        resultFormatted:
          jur === 'NYC'
            ? 'WARN (LL77 Exempt; verify PC 428.1.1 backflow)'
            : 'PASS (0% 96°F derating; low WUE)',
        provenanceTier: 'STAT',
        citation:
          jur === 'NYC'
            ? '24 RCNY Ch. 8 DOHMH Guidance; NYC Plumbing Code § PC 428.1.1'
            : 'NJ Plumbing Subcode (N.J.A.C. 5:23-3.15) Backflow Prevention',
        statutoryBasis:
          jur === 'NYC'
            ? 'Non-recirculating drain-down adiabatic wetting pads without standing water sumps fall outside 24 RCNY Ch. 8 cooling-tower registration rules, subject to potable backflow prevention and NYC Plumbing Code § PC 428.1.1 bleed limits.'
            : 'Non-recirculating drain-down adiabatic pre-coolers operate without standing recirculating sumps; potable water makeup requires reduced-pressure backflow prevention and drainage tie-in under the NJ Plumbing Subcode (N.J.A.C. 5:23-3.15).',
      },
    };
  }

  return {
    jur,
    cooling,
    ll77Regulated: false,
    status: 'PASS',
    scheduleDaysAdded: 0,
    annualComplianceUsd: 0,
    wueLitersPerKwh: 0,
    violatedStatute: null,
    reason:
      jur === 'NYC'
        ? '100% Closed-Loop Air-Cooled Dry Rejection: completely exempt from NYC LL77 / LL159 (24 RCNY Ch. 8), zero water use (WUE = 0.00 L/kWh), zero plumbing hookup.'
        : '100% Closed-Loop Air-Cooled Dry Rejection: zero exposed water basin or aerosol plume (ASHRAE 188 exempt), zero water use (WUE = 0.00 L/kWh), zero plumbing hookup.',
    proof: {
      id: 'water-closed-loop',
      metric:
        jur === 'NYC'
          ? 'Closed-Loop Dry Rejection LL77 Status'
          : 'Closed-Loop Dry Rejection Water / Legionella Status',
      formula: 'Zero exposed water / zero aerosols -> WUE = 0.00 L/kWh',
      substitutedInputs: `Jur=${jur}, Cooling=${coolingLabel}`,
      resultFormatted:
        jur === 'NYC'
          ? 'PASS (100% LL77/LL159 Exempt · WUE 0.00)'
          : 'PASS (ASHRAE 188 Exempt · WUE 0.00)',
      provenanceTier: 'STAT',
      citation:
        jur === 'NYC'
          ? 'NYC Admin. Code § 28-317.2 (LL77); 24 RCNY § 8-02'
          : 'ASHRAE 188 / Closed-Loop Dry Rejection (Zero Water Makeup)',
      statutoryBasis:
        'Closed-loop air-cooled dry coolers have zero water evaporation, zero standing basin, and zero aerosol plume, qualifying for complete exemption from cooling-tower Legionella regulations.',
    },
  };
}

/**
 * Maps CoolingTopology to dry-cooler physical solver parameters (per single 500 kW box).
 */
export function coolingTopologyToParams(cooling: CoolingTopology): {
  readonly catalogRatingKw: number;
  readonly isAdiabatic: boolean;
  readonly hasTrimChiller: boolean;
  readonly roofMounted: boolean;
  readonly baseLwDba: number;
  readonly capexDeltaUsd: number;
} {
  switch (cooling) {
    case 'dry_yard_600':
      return {
        catalogRatingKw: 600,
        isAdiabatic: false,
        hasTrimChiller: false,
        roofMounted: false,
        baseLwDba: 92,
        capexDeltaUsd: 0,
      };
    case 'dry_yard_1000':
      return {
        catalogRatingKw: 1000,
        isAdiabatic: false,
        hasTrimChiller: false,
        roofMounted: false,
        baseLwDba: 85,
        capexDeltaUsd: 38000,
      };
    case 'adiabatic_600':
      return {
        catalogRatingKw: 600,
        isAdiabatic: true,
        hasTrimChiller: false,
        roofMounted: false,
        baseLwDba: 85,
        capexDeltaUsd: 42000,
      };
    case 'dry_roof_1000':
      return {
        catalogRatingKw: 1000,
        isAdiabatic: false,
        hasTrimChiller: false,
        roofMounted: true,
        baseLwDba: 85,
        capexDeltaUsd: 95000,
      };
    case 'trim_chiller_600':
      return {
        catalogRatingKw: 600,
        isAdiabatic: false,
        hasTrimChiller: true,
        roofMounted: false,
        baseLwDba: 90,
        capexDeltaUsd: 115000,
      };
    case 'evap_tower':
      return {
        catalogRatingKw: 1000,
        isAdiabatic: true,
        hasTrimChiller: false,
        roofMounted: false,
        baseLwDba: 88,
        capexDeltaUsd: 60000,
      };
  }
}

export interface ThermalEnvelope {
  readonly aug96Point: DryCoolerOperatingPoint;
  readonly pinchOnsetPoint: DryCoolerOperatingPoint;
  readonly extreme20YrPoint: DryCoolerOperatingPoint;
  readonly annualMeanPue: number;
  readonly annualWallKw: number;
  readonly envelopePeakFacilityKw: number;
  readonly peakEnvelopeFanSpeedRatio: number;
}

export interface ParcelThermalEvaluation {
  readonly aug96Point: DryCoolerOperatingPoint;
  readonly pinchOnsetPoint: DryCoolerOperatingPoint;
  readonly extreme20YrPoint: DryCoolerOperatingPoint;
  readonly extreme102Point: DryCoolerOperatingPoint;
  readonly annualMeanPue: number;
  readonly annualWallKw: number;
  readonly envelopePeakFacilityKw: number;
  readonly peakEnvelopeFanSpeedRatio: number;
  readonly acoustic: AcousticResult;
  readonly aug96Acoustic: AcousticResult;
  readonly envelopePeakAcoustic: AcousticResult;
  readonly structural: StructuralSlabResult;
  readonly fireUps: FireUpsGateResult;
  readonly waterLl77: WaterLl77GateResult;
  readonly freezeLoop: FreezeLoopGateResult;
  readonly status: GateStatus;
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
}

const THERMAL_ENVELOPE_CACHE = new Map<string, ThermalEnvelope>();

/**
 * Computes and caches the full O(1) thermal operating envelope per (podItKw, cooling, itClass, fwsGlycolPct, jur),
 * capturing:
 * - Annual mean PUE & annualWallKw
 * - August 96°F design point (aug96Point)
 * - Pre-throttle pinch onset point (full rated IT + 100% fan speed right before GPU thermal slowdown, e.g. ~94.7°F -> 552.7 kW on 600 kW W45)
 * - ASHRAE 20-year extreme point (102.4°F DB / 79.0°F WB KLGA for NYC; 103.8°F DB / 79.5°F WB KEWR for NJ)
 * - envelopePeakFacilityKw = max(annualWallKw, pinchOnset, aug96, extreme20Yr) for NEC breaker sizing
 */
export function computeThermalEnvelope(params: {
  readonly podItKw: number;
  readonly boxCount?: number;
  readonly cooling: CoolingTopology;
  readonly itClass: ItLiquidClass;
  readonly fwsGlycolPct: number;
  readonly jur: Jurisdiction;
}): ThermalEnvelope {
  const boxScale = Math.max(1, params.boxCount ?? Math.ceil(params.podItKw / 500));
  const key = `${params.podItKw}|${boxScale}|${params.cooling}|${params.itClass}|${params.fwsGlycolPct}|${params.jur}`;
  const hit = THERMAL_ENVELOPE_CACHE.get(key);
  if (hit) return hit;

  const spec = coolingTopologyToParams(params.cooling);
  const scaledCatalogKw = spec.catalogRatingKw * boxScale;
  const maxFanPowerKw = (spec.catalogRatingKw >= 900 ? 26 : 16) * boxScale;

  const aug96Point = solveDryCoolerOperatingPoint({
    podItKw: params.podItKw,
    catalogRatingKw: scaledCatalogKw,
    itClass: params.itClass,
    ambientF: 96.0,
    wetBulbF: 76.5,
    fwsGlycolPct: params.fwsGlycolPct,
    isAdiabatic: spec.isAdiabatic,
    hasTrimChiller: spec.hasTrimChiller,
    maxFanPowerKw,
    boxCount: boxScale,
  });

  // ASHRAE 20-yr extreme: KLGA 102.4°F DB / 79.0°F WB (NYC); KEWR 103.8°F DB / 79.5°F WB (NJ)
  const extremeDbF = params.jur === 'NJ' ? 103.8 : 102.4;
  const extremeWbF = params.jur === 'NJ' ? 79.5 : 79.0;
  const extreme20YrPoint = solveDryCoolerOperatingPoint({
    podItKw: params.podItKw,
    catalogRatingKw: scaledCatalogKw,
    itClass: params.itClass,
    ambientF: extremeDbF,
    wetBulbF: extremeWbF,
    fwsGlycolPct: params.fwsGlycolPct,
    isAdiabatic: spec.isAdiabatic,
    hasTrimChiller: spec.hasTrimChiller,
    maxFanPowerKw,
    boxCount: boxScale,
  });

  // Exact pre-throttle pinch onset point: full rated podItKw + 100% fan speed right before thermal throttling
  const { derateFactor } = getGlycolProperties(params.fwsGlycolPct);
  const maxTcsC = IT_CLASS_MAX_TCS_C[params.itClass];
  const maxFwsSupplyC = maxTcsC - CDU_APPROACH_K;
  const cFluidKwK = 63.75 * (params.podItKw / 500);
  const qRequiredKw = 1.02 * params.podItKw;
  const kAtFull = computeCounterflowConductance(
    scaledCatalogKw,
    cFluidKwK,
    derateFactor,
    1.0,
  );
  const enteringAirPinchC = maxFwsSupplyC - qRequiredKw / kAtFull;

  let pinchOnsetPoint: DryCoolerOperatingPoint;
  if (enteringAirPinchC > extreme20YrPoint.enteringAirC) {
    // Cooler never hits 100% fan pinch within the 20-yr climate envelope
    pinchOnsetPoint = extreme20YrPoint;
  } else if (!spec.isAdiabatic || enteringAirPinchC <= ADIABATIC_ACTIVATION_C) {
    const pinchDbF = Math.min(extremeDbF, celsiusToFahrenheit(enteringAirPinchC) - 1e-4);
    pinchOnsetPoint = solveDryCoolerOperatingPoint({
      podItKw: params.podItKw,
      catalogRatingKw: scaledCatalogKw,
      itClass: params.itClass,
      ambientF: pinchDbF,
      fwsGlycolPct: params.fwsGlycolPct,
      isAdiabatic: false,
      hasTrimChiller: spec.hasTrimChiller,
      maxFanPowerKw,
      boxCount: boxScale,
    });
  } else {
    // Adiabatic cooler reaching pinch <= extreme20YrPoint: bisect DB in [80°F, extremeDbF]
    let loF = 80.0;
    let hiF = extremeDbF;
    for (let iter = 0; iter < 24; iter++) {
      const midF = 0.5 * (loF + hiF);
      const frac = Math.max(0, Math.min(1, (midF - 80.0) / (extremeDbF - 80.0)));
      const midWbF = 69.0 + frac * (extremeWbF - 69.0);
      const tAmb = fahrenheitToCelsius(midF);
      const tWb = fahrenheitToCelsius(midWbF);
      const tEnter = tAmb - ADIABATIC_SAT_EFF * Math.max(0, tAmb - tWb);
      if (tEnter <= enteringAirPinchC) {
        loF = midF;
      } else {
        hiF = midF;
      }
    }
    const frac = Math.max(0, Math.min(1, (loF - 80.0) / (extremeDbF - 80.0)));
    const pinchWbF = 69.0 + frac * (extremeWbF - 69.0);
    pinchOnsetPoint = solveDryCoolerOperatingPoint({
      podItKw: params.podItKw,
      catalogRatingKw: scaledCatalogKw,
      itClass: params.itClass,
      ambientF: loF - 1e-4,
      wetBulbF: pinchWbF,
      fwsGlycolPct: params.fwsGlycolPct,
      isAdiabatic: true,
      hasTrimChiller: spec.hasTrimChiller,
      maxFanPowerKw,
      boxCount: boxScale,
    });
  }

  const annualMeanPue = computeAnnualMeanPue({
    podItKw: params.podItKw,
    catalogRatingKw: scaledCatalogKw,
    itClass: params.itClass,
    fwsGlycolPct: params.fwsGlycolPct,
    isAdiabatic: spec.isAdiabatic,
    hasTrimChiller: spec.hasTrimChiller,
    maxFanPowerKw,
    boxCount: boxScale,
  });

  const annualWallKw = params.podItKw * annualMeanPue;
  const envelopePeakFacilityKw = Math.max(
    annualWallKw,
    pinchOnsetPoint.totalFacilityKw,
    aug96Point.totalFacilityKw,
    extreme20YrPoint.totalFacilityKw,
  );
  const peakEnvelopeFanSpeedRatio = Math.max(
    aug96Point.fanSpeedRatio,
    pinchOnsetPoint.fanSpeedRatio,
    extreme20YrPoint.fanSpeedRatio,
  );

  const computed: ThermalEnvelope = {
    aug96Point,
    pinchOnsetPoint,
    extreme20YrPoint,
    annualMeanPue,
    annualWallKw,
    envelopePeakFacilityKw,
    peakEnvelopeFanSpeedRatio,
  };
  if (THERMAL_ENVELOPE_CACHE.size >= 512) {
    THERMAL_ENVELOPE_CACHE.clear();
  }
  THERMAL_ENVELOPE_CACHE.set(key, computed);
  return computed;
}

const STRUCT_CACHE = new Map<string, StructuralSlabResult>();
const FIRE_CACHE = new Map<string, FireUpsGateResult>();
const WATER_CACHE = new Map<string, WaterLl77GateResult>();
const FREEZE_CACHE = new Map<number, FreezeLoopGateResult>();

export function evaluateParcelThermalPhysical(
  parcel: ParcelRecord,
  params: {
    readonly podItKw: number;
    readonly boxCount?: number;
    readonly cooling: CoolingTopology;
    readonly itClass: ItLiquidClass;
    readonly fwsGlycolPct: number;
    readonly ups: UpsArchitecture;
    readonly upsKwh?: number;
    readonly acousticPkg: boolean;
    readonly floorLevel?: number;
    readonly skipProof?: boolean;
  },
): ParcelThermalEvaluation {
  const spec = coolingTopologyToParams(params.cooling);
  const boxScale = params.boxCount ?? Math.max(1, Math.ceil(params.podItKw / 500));

  const env = computeThermalEnvelope({
    podItKw: params.podItKw,
    boxCount: boxScale,
    cooling: params.cooling,
    itClass: params.itClass,
    fwsGlycolPct: params.fwsGlycolPct,
    jur: parcel.jur,
  });

  const baseClusterLwDba = spec.baseLwDba + 10 * Math.log10(boxScale);
  const envelopePeakAcoustic = evaluateAcousticCompliance({
    jur: parcel.jur,
    zoning: parcel.zoning,
    distToResFt: parcel.distToResFt,
    lotSf: parcel.lotSf,
    deviceCount: boxScale,
    baseLwDba: baseClusterLwDba,
    fanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
    directivityQ: 2,
    resOverlooks: parcel.resOverlooks,
    adjResZone: parcel.adjResZone,
    hasAcousticBarrier: params.acousticPkg || spec.roofMounted,
    hasDischargeSilencer: params.acousticPkg,
    skipProof: params.skipProof,
  });

  const aug96Acoustic =
    Math.abs(env.peakEnvelopeFanSpeedRatio - env.aug96Point.fanSpeedRatio) < 1e-6
      ? envelopePeakAcoustic
      : evaluateAcousticCompliance({
          jur: parcel.jur,
          zoning: parcel.zoning,
          distToResFt: parcel.distToResFt,
          lotSf: parcel.lotSf,
          deviceCount: boxScale,
          baseLwDba: baseClusterLwDba,
          fanSpeedRatio: env.aug96Point.fanSpeedRatio,
          directivityQ: 2,
          resOverlooks: parcel.resOverlooks,
          adjResZone: parcel.adjResZone,
          hasAcousticBarrier: params.acousticPkg || spec.roofMounted,
          hasDischargeSilencer: params.acousticPkg,
          skipProof: params.skipProof,
        });

  const peakMitigation = evaluatePeakAcousticMitigation({
    parcel,
    cooling: params.cooling,
    hasAcousticPkg: params.acousticPkg,
    boxCount: boxScale,
    peakEnvelopeFanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
    envelopePeakAcoustic,
    skipProof: params.skipProof,
  });
  const acoustic =
    peakMitigation.hardFailure && envelopePeakAcoustic.blockers.length === 0
      ? {
          ...envelopePeakAcoustic,
          status: 'FAIL' as GateStatus,
          blockers:
            envelopePeakAcoustic.warnings.length > 0
              ? envelopePeakAcoustic.warnings
              : ['UNMITIGABLE_PEAK_ACOUSTIC'],
          warnings: [],
        }
      : envelopePeakAcoustic;

  const bc0 = parcel.bldgClass ? parcel.bldgClass.charCodeAt(0) : 69;
  const bc1 = parcel.bldgClass ? parcel.bldgClass.charCodeAt(1) : 49;
  const isHeavy =
    bc0 === 70 || bc0 === 102 || bc0 === 69 || bc0 === 101 || (bc0 === 52 && (bc1 === 66 || bc1 === 98));
  const fl = params.floorLevel ?? 0;
  const structKey = `${params.podItKw}|${boxScale}|${parcel.jur}|${fl}|${isHeavy ? 1 : 0}|${spec.roofMounted ? 1 : 0}`;
  let structural = STRUCT_CACHE.get(structKey);
  if (!structural) {
    structural = evaluateStructuralSlab({
      podItKw: params.podItKw / boxScale,
      boxCount: boxScale,
      jur: parcel.jur,
      floorLevel: fl,
      bldgClass: isHeavy ? 'E1' : 'G9',
      roofMountedCooler: spec.roofMounted,
    });
    if (STRUCT_CACHE.size < 256) STRUCT_CACHE.set(structKey, structural);
  }

  const fireKey = `${parcel.jur}|${params.ups}|${params.upsKwh ?? -1}|${boxScale}|${params.podItKw}`;
  let fireUps = FIRE_CACHE.get(fireKey);
  if (!fireUps) {
    fireUps = evaluateFireUpsGate({
      jur: parcel.jur,
      ups: params.ups,
      upsKwh: params.upsKwh,
      boxCount: boxScale,
      podItKw: params.podItKw,
    });
    if (FIRE_CACHE.size < 256) FIRE_CACHE.set(fireKey, fireUps);
  }

  const waterKey = `${parcel.jur}|${params.cooling}`;
  let waterLl77 = WATER_CACHE.get(waterKey);
  if (!waterLl77) {
    waterLl77 = evaluateLl77WaterGate(parcel.jur, params.cooling);
    WATER_CACHE.set(waterKey, waterLl77);
  }

  let freezeLoop = FREEZE_CACHE.get(params.fwsGlycolPct);
  if (!freezeLoop) {
    freezeLoop = evaluateFreezeLoop(params.fwsGlycolPct);
    if (FREEZE_CACHE.size < 32) FREEZE_CACHE.set(params.fwsGlycolPct, freezeLoop);
  }

  const blockers: string[] = [];
  const warnings: string[] = [];

  if (env.aug96Point.deratePct > 25) {
    blockers.push(
      params.skipProof
        ? 'THERM_COLLAPSE'
        : `August 96°F Thermal Collapse: ${env.aug96Point.deratePct.toFixed(1)}% GPU derating (${env.aug96Point.podItActualKw.toFixed(0)}/${params.podItKw} kW) on ${formatCoolingTopology(params.cooling)} + ${params.itClass}.`,
    );
  } else if (env.aug96Point.deratePct > 0.5) {
    warnings.push(
      params.skipProof
        ? 'THERM_DERATE'
        : `August 96°F Thermal Derating: ${formatDeratePct(env.aug96Point.deratePct)} (${env.aug96Point.podItActualKw.toFixed(0)}/${params.podItKw} kW) on ${formatCoolingTopology(params.cooling)} + ${params.itClass}.`,
    );
  }

  if (freezeLoop.status === 'FAIL') blockers.push(freezeLoop.reason);
  else if (freezeLoop.status === 'WARN') warnings.push(freezeLoop.reason);

  if (waterLl77.status === 'FAIL') blockers.push(waterLl77.reason);
  else if (waterLl77.status === 'WARN') warnings.push(waterLl77.reason);

  if (fireUps.status === 'FAIL') blockers.push(fireUps.reason);
  else if (fireUps.status === 'WARN') warnings.push(fireUps.reason);

  blockers.push(...acoustic.blockers);
  warnings.push(...acoustic.warnings);

  if (structural.status === 'FAIL') blockers.push(...structural.reasons);
  else if (structural.status === 'WARN') warnings.push(...structural.reasons);

  let status: GateStatus = 'PASS';
  if (blockers.length > 0) status = 'FAIL';
  else if (warnings.length > 0) status = 'WARN';

  return {
    aug96Point: env.aug96Point,
    pinchOnsetPoint: env.pinchOnsetPoint,
    extreme20YrPoint: env.extreme20YrPoint,
    extreme102Point: env.extreme20YrPoint,
    annualMeanPue: env.annualMeanPue,
    annualWallKw: env.annualWallKw,
    envelopePeakFacilityKw: env.envelopePeakFacilityKw,
    peakEnvelopeFanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
    acoustic,
    aug96Acoustic,
    envelopePeakAcoustic: acoustic,
    structural,
    fireUps,
    waterLl77,
    freezeLoop,
    status,
    blockers,
    warnings,
  };
}
