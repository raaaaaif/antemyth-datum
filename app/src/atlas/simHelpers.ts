/**
 * Deterministic Mode 2 ("02 GUARANTEE THE DATE") Scenario Pickers,
 * Pareto Diff Arc builder, and Bid-Curve CDF/Histogram SVG layout solver.
 * Pure TypeScript, zero DOM dependencies, deterministic seeded arithmetic.
 */

import {
  buildOptimalStackForParcel,
  cleanNegZero,
  CUSTOMER_RFPS,
  evaluateTargetIxpRtt,
  formatSignedCurrency,
  type MonteCarloSchedule,
  type ParcelRecord,
  type PodStackConfig,
  type RfpId,
  type SimResult,
} from '../engine';
import type { OptimalDiffArc } from '../components/CorridorMap';

/**
 * Selects a real, high-signal TRAP parcel tailored to each RFP's built-in failure mode.
 */
export function pickTrapParcelForRfp(
  rfpId: RfpId,
  parcels: readonly ParcelRecord[],
): ParcelRecord | null {
  const rfp = CUSTOMER_RFPS[rfpId];
  let best: ParcelRecord | null = null;
  let bestScore = -1e9;

  for (let i = 0; i < parcels.length; i++) {
    const p = parcels[i];
    if (!p) continue;
    const rtt = evaluateTargetIxpRtt(p, rfp.targetIxpIds);
    let score = -1000;

    if (rfpId === 'RFP-01') {
      // Close-in NYC >60k sf warehouse (LL97 + ConEd + Acoustic trap)
      if (p.jur === 'NYC' && p.bldgSf > 60000 && p.zoning.startsWith('M') && rtt.routedL3RttMs <= 2.2) {
        score =
          100 -
          rtt.routedL3RttMs * 25 +
          (p.submarket === 'QN' || p.submarket === 'BK' ? 25 : 0) +
          (p.kwhProv === 'MET' ? 20 : 0) +
          (p.dobSwitchTier === '>1200A' ? 20 : 0) +
          (p.distToResFt < 150 ? 15 : 0);
      }
    } else if (rfpId === 'RFP-02') {
      // FEMA AE SFHA flood parcel near 111 8th Ave (Red Hook / LIC / Meadowlands)
      if (p.sfha && rtt.routedL3RttMs <= 3.5 && p.bldgSf >= 20000) {
        score =
          100 -
          rtt.routedL3RttMs * 18 +
          (p.floodZone === 'AE' ? 20 : 0) +
          (p.jur === 'NYC' && p.submarket === 'BK' ? 25 : 0) +
          (p.dobSwitchTier === '>1200A' ? 15 : 0);
      }
    } else if (rfpId === 'RFP-03') {
      // NYC M1/M2 large parcel hitting >=1,000 kVA DOB EPR cliff & ConEd >$0.175/kWh
      if (p.jur === 'NYC' && p.zoning.startsWith('M') && p.bldgSf > 45000 && !p.sfha) {
        score =
          100 -
          rtt.routedL3RttMs * 8 +
          (p.dobSwitchTier === '>1200A' ? 35 : 0) +
          (p.kwhProv === 'MET' ? 20 : 0) +
          (p.submarket === 'BK' ? 15 : 0);
      }
    } else {
      // RFP-04: Tight 55d NYC ConEd parcel near 60 Hudson / NY4
      if (p.jur === 'NYC' && p.bldgSf > 40000 && p.zoning.startsWith('M') && rtt.routedL3RttMs <= 2.5) {
        score =
          100 -
          rtt.routedL3RttMs * 20 +
          (p.conedNws ? 12 : 0) +
          (p.kwhProv === 'MET' ? 20 : 0) +
          (p.dobSwitchTier === '>1200A' ? 15 : 0);
      }
    }

    if (score > bestScore || (score === bestScore && best !== null && p.id < best.id)) {
      bestScore = score;
      best = p;
    }
  }

  return best ?? parcels[0] ?? null;
}

/**
 * Selects the best real NYC <=25,000 gsf LL97-exempt industrial parcel for the active RFP.
 */
export function pickNycExemptForRfp(
  rfpId: RfpId,
  parcels: readonly ParcelRecord[],
): ParcelRecord | null {
  const rfp = CUSTOMER_RFPS[rfpId];
  let best: ParcelRecord | null = null;
  let bestScore = -1e9;

  for (let i = 0; i < parcels.length; i++) {
    const p = parcels[i];
    if (!p) continue;
    if (p.jur !== 'NYC' || p.bldgSf > 25000 || p.sameLotGsf > 50000) continue;
    if (!p.zoning.startsWith('M') || p.sfha) continue;

    const rtt = evaluateTargetIxpRtt(p, rfp.targetIxpIds);
    const isUgNetwork = p.conedNet !== null && p.submarket !== 'SI';
    const score =
      100 -
      rtt.routedL3RttMs * 22 +
      (isUgNetwork ? 55 : -120) +
      (p.dobSwitchTier === '>1200A' ? 40 : p.dobSwitchTier === '601-1200A' ? 18 : 0) +
      (p.conedNws ? -35 : 20) +
      (p.coned460vDistFt !== null && p.coned460vDistFt < 400 ? 18 : 0) +
      (p.distToResFt >= 140 ? 16 : 0);

    if (score > bestScore || (score === bestScore && best !== null && p.id < best.id)) {
      bestScore = score;
      best = p;
    }
  }

  return best;
}

/**
 * Selects the best real Northern NJ PSE&G Class 4B industrial parcel for the active RFP.
 */
export function pickNj4bParcelForRfp(
  rfpId: RfpId,
  parcels: readonly ParcelRecord[],
): ParcelRecord | null {
  const rfp = CUSTOMER_RFPS[rfpId];
  let best: ParcelRecord | null = null;
  let bestScore = -1e9;

  for (let i = 0; i < parcels.length; i++) {
    const p = parcels[i];
    if (!p) continue;
    if (p.jur !== 'NJ' || p.sfha) continue;

    const rtt = evaluateTargetIxpRtt(p, rfp.targetIxpIds);
    const score =
      100 -
      rtt.routedL3RttMs * 22 +
      (p.utility === 'PSEG' ? 28 : 0) +
      (p.njseaFlag ? 14 : 0) +
      (p.njUezFlag ? 10 : 0) +
      (p.bldgSf >= 50000 ? 22 : 0) +
      (p.distToResFt >= 180 ? 14 : 0);

    if (score > bestScore || (score === bestScore && best !== null && p.id < best.id)) {
      bestScore = score;
      best = p;
    }
  }

  return best;
}

/**
 * Builds an RFP-calibrated starting stack for a parcel.
 */
export function buildStarterSimStack(
  rfpId: RfpId,
  parcel: ParcelRecord,
  mode: 'compliant' | 'trap' = 'compliant',
): PodStackConfig {
  const rfp = CUSTOMER_RFPS[rfpId];
  const base = buildOptimalStackForParcel(rfp, parcel, rfp.targetLiveDays);
  if (mode === 'compliant') {
    return base;
  }
  if (rfpId === 'RFP-01') {
    return {
      ...base,
      cooling: 'dry_yard_600',
      ll97Strategy: 'unshielded',
      acousticPkg: false,
      bidDays: 60,
    };
  }
  if (rfpId === 'RFP-02') {
    return {
      ...base,
      snda: false,
      lienWaiverUcc1: false,
      bidDays: 75,
    };
  }
  if (rfpId === 'RFP-03') {
    return {
      ...base,
      cooling: 'dry_yard_600',
      tapTopology: 'upstream_2nd_ocpd',
      bidDays: 65,
    };
  }
  // RFP-04 trap: aggressive 55d bid with flat kWh markup
  return {
    ...base,
    powerBilling: 'flat_markup',
    bidDays: 55,
  };
}

/**
 * Formats the cross-Hudson geodesic Optimal Diff Arc for CorridorMap.
 */
export function buildOptimalDiffArc(sim: SimResult): OptimalDiffArc | null {
  const opt = sim.optimalCandidate;
  if (!opt || !sim.optimalDiff) return null;

  const marginText = formatSignedCurrency(sim.optimalDiff.marginGainKwMo, 0);
  const dayRounded = cleanNegZero(Math.round(sim.optimalDiff.daySavings));
  const dayText =
    dayRounded > 0
      ? `-${dayRounded}d`
      : dayRounded < 0
        ? `+${Math.abs(dayRounded)}d`
        : '0d';
  const ll97Save = sim.optimalDiff.ll97SavingsYr;
  const ll97Text =
    ll97Save > 1000
      ? `-$${Math.round(ll97Save / 1000)}k/yr LL97`
      : `$${Math.round(opt.ll97AnnualUsd / 1000)}k LL97`;

  return {
    from: [sim.parcel.lon, sim.parcel.lat],
    to: [opt.lon, opt.lat],
    label: `OPTIMAL DIFF → ${opt.submarket} (${opt.jur}) · ${opt.addr}`,
    deltaSummary: `${marginText}/kW-mo · ${dayText} · ${ll97Text} · ${opt.fiberRttMs.toFixed(2)}ms L3`,
  };
}

export interface BidCurveBar {
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly isPastBid: boolean;
  readonly binStart: number;
  readonly binEnd: number;
  readonly count: number;
}

export interface BidCurveLayout {
  readonly viewWidth: number;
  readonly viewHeight: number;
  readonly plotLeft: number;
  readonly plotRight: number;
  readonly plotTop: number;
  readonly plotBottom: number;
  readonly minDay: number;
  readonly maxDay: number;
  readonly bars: readonly BidCurveBar[];
  readonly cdfPath: string;
  readonly p50X: number;
  readonly p90X: number;
  readonly p99X: number;
  readonly bidX: number;
  readonly targetX: number;
  readonly breachRectX: number;
  readonly breachRectW: number;
}

/**
 * Pure SVG geometry calculator for Mode 2's BidCurveSvg (Monte Carlo histogram + CDF curve
 * overlaid with Bid Days vertical cursor & SLA tail breach shading).
 */
export function computeBidCurveLayout(
  mc: MonteCarloSchedule,
  bidDays: number,
  targetLiveDays: number,
): BidCurveLayout {
  const viewWidth = 264;
  const viewHeight = 126;
  const plotLeft = 22;
  const plotRight = 252;
  const plotTop = 18;
  const plotBottom = 90;
  const plotW = plotRight - plotLeft;
  const plotH = plotBottom - plotTop;

  const minDay = Math.max(
    25,
    Math.floor(Math.min(mc.minDays, bidDays - 10, targetLiveDays - 10)),
  );
  const maxDay = Math.ceil(
    Math.max(mc.maxDays, mc.p99Days + 8, bidDays + 10, targetLiveDays + 10),
  );
  const span = Math.max(20, maxDay - minDay);

  const dayToX = (day: number) =>
    plotLeft + Math.min(1, Math.max(0, (day - minDay) / span)) * plotW;

  let maxCount = 1;
  for (const b of mc.histogramBins) {
    if (b.count > maxCount) maxCount = b.count;
  }

  let running = 0;
  const totalDraws = Math.max(1, mc.draws);
  const cdfPts: string[] = [];
  const contractualDeadlineDays = Math.min(bidDays, targetLiveDays);

  const bars: BidCurveBar[] = mc.histogramBins.map((bin, index) => {
    const x0 = dayToX(bin.binStart);
    const x1 = dayToX(bin.binEnd);
    const width = Math.max(4, x1 - x0 - 1.5);
    const height = Math.max(1.5, (bin.count / maxCount) * (plotH - 8));
    const y = plotBottom - height;
    const midDay = (bin.binStart + bin.binEnd) * 0.5;
    if (index === 0) {
      cdfPts.push(`M ${x0.toFixed(1)} ${plotBottom.toFixed(1)}`);
    }
    running += bin.count;
    const cdfFrac = running / totalDraws;
    const cdfY = plotBottom - cdfFrac * (plotH - 4);
    cdfPts.push(`L ${x1.toFixed(1)} ${cdfY.toFixed(1)}`);

    return {
      index,
      x: x0 + 0.75,
      y,
      width,
      height,
      isPastBid: midDay > contractualDeadlineDays,
      binStart: bin.binStart,
      binEnd: bin.binEnd,
      count: bin.count,
    };
  });

  const bidX = dayToX(bidDays);
  const deadlineX = dayToX(contractualDeadlineDays);
  const breachRectX = deadlineX;
  const breachRectW = Math.max(0, plotRight - deadlineX);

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
    cdfPath: cdfPts.join(' '),
    p50X: dayToX(mc.p50Days),
    p90X: dayToX(mc.p90Days),
    p99X: dayToX(mc.p99Days),
    bidX,
    targetX: dayToX(targetLiveDays),
    breachRectX,
    breachRectW,
  };
}
