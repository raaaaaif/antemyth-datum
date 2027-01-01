/**
 * Pure TypeScript parametric geometry & projection calculators for the 3 SVG blueprints:
 *   1. 10x7 ft Enclosure Elevation & Cooling Cutaway (BoxElevationSvg)
 *   2. Hemispherical Q=2 Acoustic Lp(r) Radial Contour (AcousticContourSvg)
 *   3. Seeded 500-Draw Monte Carlo P50/P90/P99 Histogram (MonteCarloHistogramSvg)
 * Deterministic, zero DOM dependencies, unit-testable in Node Vitest.
 */

import type { MonteCarloSchedule, UnderwritingReport } from '../engine';
import { formatDisplayComparison, FT_TO_M, POD_POWER_FACTOR } from '../engine';

export interface BoxElevationLayout {
  readonly supplyTempC: number;
  readonly returnTempC: number;
  readonly pipeTone: 'ice' | 'veridian' | 'amber' | 'crimson';
  readonly coolerLabel: string;
  readonly coolerMountedOnRoof: boolean;
  readonly fanRpmPct: number;
  readonly augPueText: string;
  readonly augDerateText: string;
  readonly slabLoadPsf: number;
  readonly slabTone: 'veridian' | 'amber' | 'crimson';
  readonly showFloodWaterline: boolean;
  readonly floodLabel: string;
  readonly serviceKva: number;
  readonly podKva: number;
  readonly committedKva: number;
  readonly breakerUsedPct: number;
  readonly serviceMarkerPct: number;
  readonly eprMarkerPct: number; // position of 1,000 kVA EPR cliff along breaker bar [0..96]
  readonly eprTriggered: boolean;
  readonly voltageLabel: string;
  readonly upsLabel: string;
  readonly upsStatus: 'PASS' | 'WARN' | 'FAIL';
  readonly boxCount: number;
}

export function computeBoxElevationLayout(
  report: UnderwritingReport,
): BoxElevationLayout {
  const aug = report.thermal.aug96Point;
  const supplyTempC = aug.operatingTcsC - 3.0; // FWS supply across 3 K CDU approach
  const returnTempC = aug.operatingTcsC;

  const pipeTone: 'ice' | 'veridian' | 'amber' | 'crimson' =
    aug.deratePct > 5 ||
    !Number.isFinite(aug.pue) ||
    report.thermal.freezeLoop.status === 'FAIL' ||
    report.thermal.waterLl77.status === 'FAIL'
      ? 'crimson'
      : aug.deratePct >= 0.05 || report.thermal.freezeLoop.status === 'WARN'
        ? 'amber'
        : 'ice';

  const cooling = report.stack.cooling;
  const boxCount = Math.max(1, report.boxCount ?? Math.ceil(report.podItKw / 500));
  const glycolLabel = `PG${report.stack.fwsGlycolPct}`;
  const coolerLabel =
    cooling === 'trim_chiller_600'
      ? `${600 * boxCount} kW TRIM ${report.stack.itClass}`
      : cooling === 'dry_yard_600'
        ? `${600 * boxCount} kW DRY ${glycolLabel}`
        : cooling === 'adiabatic_600'
          ? `${600 * boxCount} kW ADIABATIC`
          : cooling === 'evap_tower'
            ? report.parcel.jur === 'NYC'
              ? 'OPEN EVAP (LL77)'
              : 'OPEN EVAP TOWER'
            : `${1000 * boxCount} kW EC DRY ${glycolLabel}`;

  const coolerMountedOnRoof = cooling === 'dry_roof_1000';
  const fanRpmPct = Math.round(aug.fanSpeedRatio * 100);
  const augPueText = Number.isFinite(aug.pue) ? aug.pue.toFixed(3) : 'TRIP';
  const augDerateText =
    aug.deratePct >= 0.05 ? `-${aug.deratePct.toFixed(1)}% DERATE` : '0.0% DERATE';

  const slabLoadPsf = report.thermal.structural.floorLoadPsf;
  const slabTone: 'veridian' | 'amber' | 'crimson' =
    report.thermal.structural.status === 'FAIL'
      ? 'crimson'
      : report.thermal.structural.status === 'WARN'
        ? 'amber'
        : 'veridian';

  const showFloodWaterline = report.parcel.sfha;
  const floodLabel = report.parcel.sfha
    ? `FEMA ${report.parcel.floodZone} SFHA${report.parcel.bfeFt !== null ? ` · BFE ${report.parcel.bfeFt} FT` : ''}`
    : `FEMA ZONE ${report.parcel.floodZone} (DRY)`;

  const serviceKva = report.electrical.estimatedServiceKva;
  const podKva = report.podWallKw / POD_POWER_FACTOR;
  const committedKva = report.electrical.headroom.necCommittedKva + podKva * 1.25;
  const barScaleMaxKva = Math.max(serviceKva, committedKva, 1250);
  const breakerUsedPct = Math.min(100, (committedKva / barScaleMaxKva) * 100);
  const serviceMarkerPct = Math.min(100, Math.max(0, (serviceKva / barScaleMaxKva) * 100));
  const eprMarkerPct = Math.min(96, Math.max(8, (1000 / barScaleMaxKva) * 100));

  const upsKwh = report.thermal.fireUps.upsKwh;
  const upsUnits = Math.max(1, report.thermal.fireUps.upsUnits);
  const perUnitKwh = upsKwh / upsUnits;
  const autonomyFailOnly =
    report.thermal.fireUps.status === 'FAIL' && report.thermal.fireUps.violatedStatute === null;
  let upsLabel: string;
  if (report.stack.ups === 'liion_bess') {
    if (report.parcel.jur === 'NYC') {
      if (upsKwh > 1.0) {
        const [lStr, rStr] = formatDisplayComparison(upsKwh, '>', 1.0, 1);
        upsLabel = `LI-ION ${lStr} kWh (>${rStr} kWh NYC!)`;
      } else {
        const [lStr] = formatDisplayComparison(upsKwh, '<=', 1.0, 1);
        upsLabel = autonomyFailOnly
          ? `LI-ION ${lStr} kWh (<5m ride-through!)`
          : `LI-ION ${lStr} kWh (<=1 kWh NYC)`;
      }
    } else if (upsKwh > 20.0) {
      const [lStr, rStr] = formatDisplayComparison(upsKwh, '>', 20.0, 1);
      upsLabel = `LI-ION ${lStr} kWh (>${rStr} kWh NJ IFC 1207)`;
    } else {
      const [lStr] = formatDisplayComparison(upsKwh, '<=', 20.0, 1);
      upsLabel = autonomyFailOnly
        ? `LI-ION ${lStr} kWh (<5m ride-through!)`
        : `LI-ION ${lStr} kWh (<=20 kWh NJ IFC)`;
    }
  } else if (report.stack.ups === 'flywheel') {
    upsLabel = 'FLYWHEEL 0 kWh (EXEMPT)';
  } else if (upsUnits > 1) {
    if (perUnitKwh <= 70.0) {
      const [lStr] = formatDisplayComparison(perUnitKwh, '<=', 70.0, 1);
      upsLabel = autonomyFailOnly
        ? `VRLA ${upsUnits}×${lStr} kWh (<5m ride-through!)`
        : `VRLA ${upsUnits}×${lStr} kWh (<=70/box)`;
    } else {
      const [lStr, rStr] = formatDisplayComparison(perUnitKwh, '>', 70.0, 1);
      upsLabel = `VRLA ${upsUnits}×${lStr} kWh (>${rStr}/box)`;
    }
  } else if (upsKwh <= 70.0) {
    const [lStr] = formatDisplayComparison(upsKwh, '<=', 70.0, 1);
    upsLabel = autonomyFailOnly
      ? `VRLA ${lStr} kWh (<5m ride-through!)`
      : `VRLA ${lStr} kWh (<=70 kWh)`;
  } else {
    const [lStr, rStr] = formatDisplayComparison(upsKwh, '>', 70.0, 1);
    upsLabel = `VRLA ${lStr} kWh (>${rStr} kWh)`;
  }

  return {
    supplyTempC,
    returnTempC,
    pipeTone,
    coolerLabel,
    coolerMountedOnRoof,
    fanRpmPct,
    augPueText,
    augDerateText,
    slabLoadPsf,
    slabTone,
    showFloodWaterline,
    floodLabel,
    serviceKva,
    podKva,
    committedKva,
    breakerUsedPct,
    serviceMarkerPct,
    eprMarkerPct,
    eprTriggered: report.permit.triggersDobEpr,
    voltageLabel: `${report.electrical.estimatedServiceAmps}A @ ${report.electrical.nominalVoltageV}V`,
    upsLabel,
    upsStatus: report.thermal.fireUps.status,
    boxCount,
  };
}

export interface AcousticContourRing {
  readonly dba: 55 | 50 | 45 | 42;
  readonly radiusFt: number;
  readonly svgRadiusPx: number;
  readonly isJurisdictionLimit: boolean;
  readonly tone: 'crimson' | 'amber' | 'ice' | 'veridian';
}

export interface AcousticContourLayout {
  readonly rings: readonly AcousticContourRing[];
  readonly receiverDistFt: number;
  readonly receiverX: number;
  readonly receiverY: number;
  readonly cx: number;
  readonly cy: number;
  readonly maxPx: number;
  readonly splDbaAtReceiver: number;
  readonly broadbandLimitDba: number;
  readonly spl125HzDb: number;
  readonly octave125HzLimitDb: number;
  readonly fanRpmPct: number;
  readonly fanDeltaDb: number;
  readonly maekawa125IlDb: number;
  readonly resOverlooks: boolean;
  readonly passes: boolean;
  readonly marginDb: number;
}

/**
 * Computes directional hemispherical Q=2 (-8 dB) iso-dBA contour radii (55/50/45/42 dBA)
 * incorporating the exact broadband barrier attenuation along the receiver ray, and maps
 * all ring radii plus the receiver pin through ONE shared strictly monotonic log10(ft) scale.
 */
export function computeAcousticContourLayout(
  report: UnderwritingReport,
): AcousticContourLayout {
  const ac = report.thermal.acoustic;
  const cx = 114;
  const cy = 104;
  const minPx = 10;
  const maxPx = 88;

  const rawReceiverFt = report.parcel.distToResFt;
  const evalDistM = ac.distMeters > 0 ? ac.distMeters : Math.max(3.0, rawReceiverFt * FT_TO_M);
  const evalReceiverFt = evalDistM / FT_TO_M;
  const broadbandBarrierIl = Math.max(
    0,
    ac.effectiveLwDba - ac.geomAttenDb - 20 * Math.log10(evalDistM) - ac.splDbaAtReceiver,
  );

  const targetLevels: readonly (55 | 50 | 45 | 42)[] = [55, 50, 45, 42];
  const rawRadii = targetLevels.map((dba) => {
    const exp = (ac.effectiveLwDba - ac.geomAttenDb - broadbandBarrierIl - dba) / 20;
    const distM = Math.max(0.05, Math.pow(10, exp));
    return distM / FT_TO_M;
  });

  const smallestRingFt = rawRadii[0] ?? 3;
  const largestRingFt = rawRadii[rawRadii.length - 1] ?? 150;
  const minFt = Math.min(3, Math.max(0.15, smallestRingFt * 0.82));
  const maxScaleFt = Math.max(
    120,
    Math.max(rawReceiverFt, evalReceiverFt, largestRingFt) * 1.28,
  );

  const logMin = Math.log10(minFt);
  const logSpan = Math.max(0.5, Math.log10(maxScaleFt) - logMin);
  const ftToPx = (ft: number): number => {
    const clampedFt = Math.min(maxScaleFt, Math.max(minFt, ft));
    const norm = (Math.log10(clampedFt) - logMin) / logSpan;
    return minPx + norm * (maxPx - minPx);
  };

  const limitDba = ac.broadbandLimitDba;
  const rings: AcousticContourRing[] = targetLevels.map((dba, idx) => {
    const radiusFt = rawRadii[idx] ?? 20;
    const svgRadiusPx = ftToPx(radiusFt);
    const isJurisdictionLimit = Math.abs(dba - limitDba) < 0.5;
    const tone: AcousticContourRing['tone'] =
      dba === 55
        ? 'crimson'
        : dba === 50
          ? 'amber'
          : dba === 45
            ? 'ice'
            : 'veridian';
    return {
      dba,
      radiusFt,
      svgRadiusPx,
      isJurisdictionLimit,
      tone,
    };
  });

  // Preserve raw 0 ft in receiverDistFt while plotting along the exact acoustic evaluation plane when passing
  const receiverPlotFt =
    ac.splDbaAtReceiver <= limitDba
      ? Math.max(evalReceiverFt, rawReceiverFt)
      : Math.max(minFt, rawReceiverFt);
  const receiverPx = ftToPx(receiverPlotFt);

  return {
    rings,
    receiverDistFt: rawReceiverFt,
    receiverX: cx + receiverPx,
    receiverY: cy,
    cx,
    cy,
    maxPx,
    splDbaAtReceiver: ac.splDbaAtReceiver,
    broadbandLimitDba: limitDba,
    spl125HzDb: ac.spl125HzDb,
    octave125HzLimitDb: ac.octave125HzLimitDb,
    fanRpmPct: Math.round(report.thermal.peakEnvelopeFanSpeedRatio * 100),
    fanDeltaDb: ac.fanSpeedDeltaDb,
    maekawa125IlDb: ac.barrierIl125HzDb,
    resOverlooks: report.parcel.resOverlooks,
    passes:
      ac.passesBroadband &&
      ac.passesStatutoryBroadband &&
      ac.blockers.length === 0 &&
      (report.parcel.jur !== 'NYC' || (ac.passes125HzOctave && ac.passesZrLotLine125Hz)),
    marginDb: limitDba - ac.splDbaAtReceiver,
  };
}

export interface MonteCarloBarGeom {
  readonly index: number;
  readonly binStart: number;
  readonly binEnd: number;
  readonly count: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isPastP90: boolean;
}

export interface MonteCarloChartLayout {
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly plotLeft: number;
  readonly plotRight: number;
  readonly plotTop: number;
  readonly plotBottom: number;
  readonly minDay: number;
  readonly maxDay: number;
  readonly bars: readonly MonteCarloBarGeom[];
  readonly p50X: number;
  readonly p90X: number;
  readonly p99X: number;
  readonly components: readonly {
    readonly label: string;
    readonly days: number;
    readonly pct: number;
    readonly tone: 'ice' | 'amber' | 'crimson' | 'veridian';
  }[];
}

export function computeMonteCarloChartLayout(
  mc: MonteCarloSchedule,
  bidDays: number,
): MonteCarloChartLayout {
  const viewWidth = 360;
  const viewHeight = 158;
  const plotLeft = 28;
  const plotRight = 346;
  const plotTop = 32;
  const plotBottom = 122;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const minDay = Math.floor(Math.min(mc.minDays, bidDays - 5));
  const maxDay = Math.ceil(Math.max(mc.maxDays, mc.p99Days + 5, bidDays + 5));
  const span = Math.max(10, maxDay - minDay);

  const dayToX = (day: number) =>
    plotLeft + Math.min(1, Math.max(0, (day - minDay) / span)) * plotW;

  let maxCount = 1;
  for (const bin of mc.histogramBins) {
    if (bin.count > maxCount) maxCount = bin.count;
  }

  const bars: MonteCarloBarGeom[] = mc.histogramBins.map((bin, index) => {
    const x0 = dayToX(bin.binStart);
    const x1 = dayToX(bin.binEnd);
    const width = Math.max(6, x1 - x0 - 2);
    const height = Math.max(2, (bin.count / maxCount) * (plotH - 6));
    const y = plotBottom - height;
    return {
      index,
      binStart: bin.binStart,
      binEnd: bin.binEnd,
      count: bin.count,
      x: x0 + 1,
      y,
      width,
      height,
      isPastP90: bin.binStart >= mc.p90Days,
    };
  });

  const rawComponents = [
    { label: 'NEC 220.87 Study', days: mc.components.necLoadStudyDays, tone: 'amber' as const },
    { label: 'Utility Adequacy', days: mc.components.utilityAdequacyDays, tone: 'ice' as const },
    { label: 'Permit / EPR Review', days: mc.components.permitReviewDays, tone: 'crimson' as const },
    { label: 'Struct / Acoust / Fire', days: mc.components.structuralAcousticDays, tone: 'amber' as const },
    { label: 'Commissioning', days: mc.components.commissioningDays, tone: 'veridian' as const },
  ];
  const compSum = Math.max(1, rawComponents.reduce((acc, c) => acc + c.days, 0));

  return {
    viewWidth,
    viewHeight,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    minDay,
    maxDay,
    bars,
    p50X: dayToX(mc.p50Days),
    p90X: dayToX(mc.p90Days),
    p99X: dayToX(mc.p99Days),
    components: rawComponents.map((c) => ({
      ...c,
      pct: (c.days / compSum) * 100,
    })),
  };
}
