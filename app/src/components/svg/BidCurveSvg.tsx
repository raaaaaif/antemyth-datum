import type { MonteCarloSchedule } from '../../engine';
import { computeBidCurveLayout } from '../../atlas/simHelpers';

export interface BidCurveSvgProps {
  readonly schedule: MonteCarloSchedule;
  readonly bidDays: number;
  readonly targetLiveDays: number;
  readonly ldPerDayUsd: number;
  readonly actualLiveDays: number;
}

export function BidCurveSvg({
  schedule,
  bidDays,
  targetLiveDays,
  ldPerDayUsd,
  actualLiveDays,
}: BidCurveSvgProps) {
  const lay = computeBidCurveLayout(schedule, bidDays, targetLiveDays);
  const breachPct = Math.round(schedule.breachProbAtBid * 100);
  const contractualDeadlineDays = Math.min(bidDays, targetLiveDays);
  const detSlip = Math.max(0, actualLiveDays - contractualDeadlineDays);
  const detLdUsd = Math.min(detSlip, 30) * ldPerDayUsd;
  const bidExceedsTarget = bidDays > targetLiveDays;
  const bidTone =
    bidExceedsTarget || breachPct >= 50
      ? 'var(--crimson)'
      : breachPct >= 20
        ? 'var(--amber)'
        : 'var(--veridian)';

  const cdfSpanH = lay.plotBottom - lay.plotTop - 4;
  const y90 = lay.plotBottom - cdfSpanH * 0.9;
  const y50 = lay.plotBottom - cdfSpanH * 0.5;
  const tgtLabelX = Math.min(lay.plotRight - 48, Math.max(lay.plotLeft + 48, lay.targetX));

  return (
    <div
      className="p-2"
      style={{
        background: 'var(--ground)',
        border: '1px solid var(--line)',
        borderRadius: '2px',
      }}
    >
      <div className="mb-1 flex items-center justify-between gap-1">
        <span className="micro-label" style={{ color: 'var(--ink-2)' }}>
          MC-500 CDF // BID RISK CURVE
        </span>
        <span className="tabular-mono text-[9.5px] font-bold" style={{ color: bidTone }}>
          BREACH {breachPct}%
        </span>
      </div>

      <svg
        viewBox={`0 0 ${lay.viewWidth} ${lay.viewHeight}`}
        className="w-full h-auto block"
        role="img"
        aria-label="Monte Carlo P50 P90 P99 delivery curve with Guaranteed Date bid cursor"
      >
        {/* Tail SLA Breach Shaded Zone (Days > Contractual Deadline) */}
        {lay.breachRectW > 1 && (
          <rect
            x={lay.breachRectX}
            y={lay.plotTop}
            width={lay.breachRectW}
            height={lay.plotBottom - lay.plotTop}
            fill="var(--crimson)"
            opacity="0.11"
          />
        )}

        {/* Plot Frame Hairlines */}
        <line
          x1={lay.plotLeft}
          y1={lay.plotBottom}
          x2={lay.plotRight}
          y2={lay.plotBottom}
          stroke="var(--line-hi)"
          strokeWidth="1"
        />
        <line
          x1={lay.plotLeft}
          y1={lay.plotTop}
          x2={lay.plotLeft}
          y2={lay.plotBottom}
          stroke="var(--line)"
          strokeWidth="0.8"
        />

        {/* 50% & 90% CDF Horizontal Reference Guides */}
        <line
          x1={lay.plotLeft}
          y1={y90}
          x2={lay.plotRight}
          y2={y90}
          stroke="var(--line)"
          strokeWidth="0.6"
          strokeDasharray="2 2"
        />
        <text
          x={lay.plotLeft - 3}
          y={y90 + 2.5}
          textAnchor="end"
          fill="var(--ink-3)"
          fontSize="6.5"
          fontFamily="var(--font-mono)"
        >
          90%
        </text>
        <line
          x1={lay.plotLeft}
          y1={y50}
          x2={lay.plotRight}
          y2={y50}
          stroke="var(--line)"
          strokeWidth="0.6"
          strokeDasharray="2 2"
        />
        <text
          x={lay.plotLeft - 3}
          y={y50 + 2.5}
          textAnchor="end"
          fill="var(--ink-3)"
          fontSize="6.5"
          fontFamily="var(--font-mono)"
        >
          50%
        </text>
        <text
          x={lay.plotLeft - 3}
          y={lay.plotBottom}
          textAnchor="end"
          fill="var(--ink-3)"
          fontSize="6.5"
          fontFamily="var(--font-mono)"
        >
          0%
        </text>

        {/* Density Histogram Bars */}
        {lay.bars.map((bar) => (
          <rect
            key={bar.index}
            x={bar.x}
            y={bar.y}
            width={bar.width}
            height={bar.height}
            fill={bar.isPastBid ? 'var(--crimson)' : 'var(--ice)'}
            opacity={bar.isPastBid ? 0.55 : 0.42}
          >
            <title>{`${bar.binStart}–${bar.binEnd}d: ${bar.count}/${schedule.draws} draws`}</title>
          </rect>
        ))}

        {/* Cumulative Probability CDF Polyline */}
        {lay.cdfPath && (
          <path
            d={lay.cdfPath}
            fill="none"
            stroke="var(--ice)"
            strokeWidth="1.5"
          />
        )}

        {/* P50 & P90 Reference Markers */}
        <line
          x1={lay.p50X}
          y1={lay.plotTop + 4}
          x2={lay.p50X}
          y2={lay.plotBottom}
          stroke="var(--veridian)"
          strokeWidth="1"
          strokeDasharray="2 2"
        />
        <line
          x1={lay.p90X}
          y1={lay.plotTop + 4}
          x2={lay.p90X}
          y2={lay.plotBottom}
          stroke="var(--amber)"
          strokeWidth="1.1"
          strokeDasharray="3 2"
        />

        {/* Target Live Day Baseline Tick */}
        <line
          x1={lay.targetX}
          y1={lay.plotBottom - 3}
          x2={lay.targetX}
          y2={lay.plotBottom + 3}
          stroke="var(--ink-2)"
          strokeWidth="1.1"
        />

        {/* Exact Vertical Bid Date Cursor */}
        <line
          x1={lay.bidX}
          y1={lay.plotTop - 2}
          x2={lay.bidX}
          y2={lay.plotBottom + 2}
          stroke={bidTone}
          strokeWidth="1.8"
        />
        <polygon
          points={`${lay.bidX - 3.5},${lay.plotTop - 2} ${lay.bidX + 3.5},${lay.plotTop - 2} ${lay.bidX},${lay.plotTop + 3.5}`}
          fill={bidTone}
        />
        <text
          x={Math.min(lay.plotRight - 22, Math.max(lay.plotLeft + 22, lay.bidX))}
          y={lay.plotTop - 5}
          textAnchor="middle"
          fill={bidTone}
          fontSize="7.5"
          fontFamily="var(--font-mono)"
          fontWeight="700"
        >
          BID {bidDays}d
        </text>

        {/* Bottom Axis Row 1: Domain Bounds & Target Deadline */}
        <text
          x={lay.plotLeft}
          y={lay.plotBottom + 11}
          fill="var(--ink-3)"
          fontSize="7"
          fontFamily="var(--font-mono)"
        >
          {lay.minDay}d
        </text>
        <text
          x={tgtLabelX}
          y={lay.plotBottom + 11}
          textAnchor="middle"
          fill="var(--ink-2)"
          fontSize="7"
          fontFamily="var(--font-mono)"
          fontWeight="600"
        >
          TGT {targetLiveDays}d
        </text>
        <text
          x={lay.plotRight}
          y={lay.plotBottom + 11}
          textAnchor="end"
          fill="var(--ink-3)"
          fontSize="7"
          fontFamily="var(--font-mono)"
        >
          {lay.maxDay}d
        </text>

        {/* Bottom Axis Row 2: Separated P50 / P90 / P99 Percentiles */}
        <text
          x={(lay.plotLeft + lay.plotRight) / 2}
          y={lay.plotBottom + 23}
          textAnchor="middle"
          fill="var(--ink-2)"
          fontSize="7"
          fontFamily="var(--font-mono)"
        >
          <tspan fill="var(--veridian)">P50 {Math.round(schedule.p50Days)}d</tspan>
          {' · '}
          <tspan fill="var(--amber)">P90 {Math.round(schedule.p90Days)}d</tspan>
          {' · '}
          <tspan fill="var(--crimson)">P99 {Math.round(schedule.p99Days)}d</tspan>
        </text>
      </svg>

      {/* Deterministic LD Risk Strip */}
      <div
        className="tabular-mono mt-1 flex items-center justify-between pt-1 text-[9.5px]"
        style={{ borderTop: '1px solid var(--line)' }}
      >
        <span style={{ color: 'var(--ink-2)' }}>
          DET LIVE: <strong style={{ color: 'var(--ink-hi)' }}>{actualLiveDays}d</strong> (TGT {targetLiveDays}d)
        </span>
        <span style={{ color: detLdUsd > 0 || bidExceedsTarget ? 'var(--crimson)' : 'var(--veridian)', fontWeight: 700 }}>
          {detLdUsd > 0
            ? `LD -$${Math.round(detLdUsd / 1000).toLocaleString('en-US')}k (+${detSlip}d${detSlip > 30 ? ' CAP' : ''})`
            : bidExceedsTarget
              ? `BID > ${targetLiveDays}d MAX (BREACH)`
              : 'LD $0 (ON TIME)'}
        </span>
      </div>
    </div>
  );
}
