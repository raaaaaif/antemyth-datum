import type { MonteCarloSchedule } from '../../engine';
import { computeMonteCarloChartLayout } from '../../atlas/svgGeometry';

const COMP_COLORS = {
  ice: 'var(--ice)',
  amber: 'var(--amber)',
  crimson: 'var(--crimson)',
  veridian: 'var(--veridian)',
} as const;

export function MonteCarloHistogramSvg({
  schedule,
  bidDays,
}: {
  readonly schedule: MonteCarloSchedule;
  readonly bidDays: number;
}) {
  const lay = computeMonteCarloChartLayout(schedule, bidDays);
  const clampLabelX = (x: number) =>
    Math.min(lay.plotRight - 22, Math.max(lay.plotLeft + 22, x));

  return (
    <div
      className="p-2"
      style={{
        background: 'var(--ground)',
        border: '1px solid var(--line)',
        borderRadius: '2px',
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="micro-label" style={{ color: 'var(--ink-2)' }}>
          MC-500 // SEEDED GO-LIVE DISTRIBUTION
        </span>
        <span className="tabular-mono text-[9.5px]" style={{ color: 'var(--ice)' }}>
          SEED: {schedule.seedHex} [DET]
        </span>
      </div>

      <svg
        viewBox={`0 0 ${lay.viewWidth} ${lay.viewHeight}`}
        className="w-full h-auto block"
        role="img"
        aria-label="500-draw seeded Monte Carlo Go-Live schedule histogram"
      >
        {/* Horizontal axis & reference baseline */}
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

        {/* Histogram Bars */}
        {lay.bars.map((bar) => (
          <rect
            key={bar.index}
            x={bar.x}
            y={bar.y}
            width={bar.width}
            height={bar.height}
            fill={bar.isPastP90 ? 'var(--crimson)' : 'var(--ice)'}
            opacity={bar.isPastP90 ? 0.72 : 0.65}
          >
            <title>{`${bar.binStart}–${bar.binEnd}d: ${bar.count} / ${schedule.draws} draws`}</title>
          </rect>
        ))}

        {/* 3-Tier Top Datum Leader Lines (P50 y=12..plotBottom, P90 y=21..plotBottom, P99 y=30..plotBottom) */}
        <line
          x1={lay.p50X}
          y1={12}
          x2={lay.p50X}
          y2={lay.plotBottom}
          stroke="var(--veridian)"
          strokeWidth="1.4"
        />
        <line
          x1={lay.p90X}
          y1={21}
          x2={lay.p90X}
          y2={lay.plotBottom}
          stroke="var(--amber)"
          strokeWidth="1.5"
          strokeDasharray="3 2"
        />
        <line
          x1={lay.p99X}
          y1={30}
          x2={lay.p99X}
          y2={lay.plotBottom}
          stroke="var(--crimson)"
          strokeWidth="1.2"
          strokeDasharray="2 2"
        />

        {/* 3-Tier Top Datum Labels (P50 y=10, P90 y=19, P99 y=28) */}
        <text
          x={clampLabelX(lay.p50X)}
          y={10}
          textAnchor="middle"
          fill="var(--veridian)"
          fontSize="7.6"
          fontFamily="var(--font-mono)"
          fontWeight="700"
          paintOrder="stroke"
          stroke="var(--ground)"
          strokeWidth="2.6"
          strokeLinejoin="round"
        >
          P50 {Math.round(schedule.p50Days)}d
        </text>
        <text
          x={clampLabelX(lay.p90X)}
          y={19}
          textAnchor="middle"
          fill="var(--amber)"
          fontSize="7.6"
          fontFamily="var(--font-mono)"
          fontWeight="700"
          paintOrder="stroke"
          stroke="var(--ground)"
          strokeWidth="2.6"
          strokeLinejoin="round"
        >
          P90 {Math.round(schedule.p90Days)}d
        </text>
        <text
          x={clampLabelX(lay.p99X)}
          y={28}
          textAnchor="middle"
          fill="var(--crimson)"
          fontSize="7.6"
          fontFamily="var(--font-mono)"
          fontWeight="700"
          paintOrder="stroke"
          stroke="var(--ground)"
          strokeWidth="2.6"
          strokeLinejoin="round"
        >
          P99 {Math.round(schedule.p99Days)}d
        </text>

        {/* X Axis Range Ticks & Title */}
        <text
          x={lay.plotLeft}
          y={lay.plotBottom + 12}
          fill="var(--ink-3)"
          fontSize="7.5"
          fontFamily="var(--font-mono)"
        >
          {lay.minDay}d
        </text>
        <text
          x={lay.plotRight}
          y={lay.plotBottom + 12}
          textAnchor="end"
          fill="var(--ink-3)"
          fontSize="7.5"
          fontFamily="var(--font-mono)"
        >
          {lay.maxDay}d
        </text>
        <text
          x={(lay.plotLeft + lay.plotRight) / 2}
          y={lay.plotBottom + 24}
          textAnchor="middle"
          fill="var(--ink-3)"
          fontSize="7.5"
          fontFamily="var(--font-mono)"
        >
          CALENDAR DAYS TO ENERGIZED GPU POD (N={schedule.draws})
        </text>
      </svg>

      {/* Critical Path Bottleneck Breakdown */}
      <div className="mt-2 pt-2 space-y-1" style={{ borderTop: '1px solid var(--line)' }}>
        <div className="micro-label">CRITICAL PATH BOTTLENECK MODAL BREAKDOWN</div>
        {lay.components.map((comp) => (
          <div key={comp.label} className="flex items-center gap-2 text-[10px]">
            <span className="w-[126px] shrink-0 truncate" style={{ color: 'var(--ink-2)' }}>
              {comp.label}
            </span>
            <div className="h-[6px] flex-1" style={{ background: 'var(--elevated)' }}>
              <div
                style={{
                  width: `${Math.max(comp.days > 0 ? 4 : 0, comp.pct)}%`,
                  height: '100%',
                  background: COMP_COLORS[comp.tone],
                }}
              />
            </div>
            <span className="tabular-mono w-[34px] text-right" style={{ color: 'var(--ink-hi)' }}>
              {Math.round(comp.days)}d
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
