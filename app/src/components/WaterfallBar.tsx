import { X } from 'lucide-react';
import type { GateId, RealityViewMode, WaterfallSummary } from '../atlas/atlasModel';

export interface WaterfallBarProps {
  readonly waterfall: WaterfallSummary;
  readonly activeGateFilter: GateId | null;
  readonly onSelectGateFilter: (gate: GateId | null) => void;
  readonly viewMode?: RealityViewMode;
}

export function WaterfallBar({
  waterfall,
  activeGateFilter,
  onSelectGateFilter,
  viewMode = 'reality',
}: WaterfallBarProps) {
  const isNaiveLens = viewMode === 'naive';

  return (
    <div
      className="pointer-events-auto absolute bottom-6 left-2 right-10 z-20 flex flex-col gap-1 px-2 py-1.5"
      style={{
        background: 'var(--band)',
        border: '1px solid var(--line-hi)',
        borderRadius: '2px',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="micro-label shrink-0" style={{ color: 'var(--ice)' }}>
            WATERFALL ATTRITION
          </span>
          <span
            className="tabular-mono shrink-0 px-1.5 py-0.5 text-[9px] font-semibold"
            style={{
              background: 'var(--elevated)',
              border: `1px solid ${isNaiveLens ? 'var(--ice)' : 'var(--veridian)'}`,
              color: isNaiveLens ? 'var(--ice)' : 'var(--veridian)',
              borderRadius: '2px',
            }}
          >
            {isNaiveLens ? '[LENS: NAIVE 4 W/SF]' : '[LENS: 6-GATE REALITY]'}
          </span>
          <span className="tabular-mono truncate text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
            NAIVE {waterfall.naivePaperMw.toFixed(0)} MW → CLEARED {waterfall.realityClearedMw.toFixed(0)} MW (
            <strong style={{ color: 'var(--crimson)' }}>
              -{waterfall.paperMwEliminatedPct.toFixed(1)}% ELIMINATED
            </strong>
            )
          </span>
        </div>

        {activeGateFilter && (
          <button
            type="button"
            onClick={() => onSelectGateFilter(null)}
            className="tabular-mono inline-flex shrink-0 items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold"
            style={{
              background: 'var(--elevated)',
              border: '1px solid var(--crimson)',
              color: 'var(--crimson)',
              cursor: 'pointer',
            }}
          >
            <span>FILTER: {activeGateFilter} FAILS</span>
            <X size={10} strokeWidth={1.5} />
          </button>
        )}
      </div>

      {/* 10-Stage Horizontal Step-Down Strip (CORRIDOR -> NAIVE 4W -> G1..G6 -> MITIGABLE -> CLEARED) */}
      <div className="w-full overflow-x-auto">
        <div className="grid min-w-[600px] grid-cols-10 gap-[3px]">
          {waterfall.stages.map((st) => {
            const isClickable = st.filterableGate !== null;
            const isActive = st.filterableGate !== null && activeGateFilter === st.filterableGate;
            const isCleared = st.id === 'CLEARED';
            const isWarnStage = st.id === 'WARN';
            const isNaiveStage = st.id === 'CORRIDOR' || st.id === 'NAIVE';
            const isDimmedByLens = isNaiveLens && !isNaiveStage && !isActive;

            const barColor = isCleared
              ? 'var(--veridian)'
              : st.id === 'NAIVE'
                ? 'var(--ice)'
                : st.id === 'CORRIDOR'
                  ? 'var(--ink-2)'
                  : isActive
                    ? 'var(--crimson)'
                    : 'var(--amber)';

            const borderStyle = isActive
              ? '1px solid var(--crimson)'
              : isNaiveLens && isNaiveStage
                ? '1px solid var(--ice)'
                : !isNaiveLens && isCleared
                  ? '1px solid var(--veridian)'
                  : !isNaiveLens && isWarnStage
                    ? '1px solid var(--amber)'
                    : '1px solid var(--line)';

            const eliminated = Math.max(0, Math.round(st.eliminatedHere));
            let deltaText: string;
            let deltaColor = 'var(--ink-3)';
            if (st.id === 'CORRIDOR' || st.id === 'NAIVE' || st.id === 'CLEARED') {
              deltaText = `${st.pctOfCorridor.toFixed(0)}%`;
              deltaColor = isCleared ? 'var(--veridian)' : 'var(--ink-3)';
            } else if (eliminated > 0) {
              deltaText = `-${eliminated.toLocaleString('en-US')}`;
              deltaColor = isWarnStage ? 'var(--amber)' : 'var(--crimson)';
            } else if (st.id === 'G3' && st.failedGateCount > 0) {
              deltaText = `${st.failedGateCount.toLocaleString('en-US')} DRAG`;
              deltaColor = 'var(--amber)';
            } else {
              deltaText = '0';
              deltaColor = 'var(--ink-3)';
            }

            return (
              <button
                key={st.id}
                type="button"
                disabled={!isClickable}
                onClick={() => {
                  if (!st.filterableGate) return;
                  onSelectGateFilter(isActive ? null : st.filterableGate);
                }}
                aria-pressed={isClickable ? isActive : undefined}
                title={
                  st.filterableGate
                    ? `${st.label}: ${st.remainingCount.toLocaleString('en-US')} surviving · ${st.failedGateCount.toLocaleString('en-US')} parcels fail/trigger ${st.filterableGate} (click to highlight)`
                    : isWarnStage
                      ? `${st.label}: -${eliminated.toLocaleString('en-US')} mitigable (WARN) parcels separated between G6 survival and unmitigated CLEARED`
                      : `${st.label}: ${st.remainingCount.toLocaleString('en-US')} parcels`
                }
                className="flex min-w-0 flex-col px-1 py-1 text-left transition-opacity"
                style={{
                  background: isActive ? 'var(--elevated)' : 'var(--ground)',
                  border: borderStyle,
                  borderRadius: '2px',
                  cursor: isClickable ? 'pointer' : 'default',
                  opacity: isDimmedByLens ? 0.42 : 1,
                }}
              >
                <span
                  className="whitespace-nowrap truncate text-[9px] font-semibold leading-tight tracking-[0.02em]"
                  style={{ color: 'var(--ink-3)' }}
                >
                  {st.shortLabel}
                </span>
                <span
                  className="tabular-mono mt-0.5 whitespace-nowrap text-[10px] font-bold leading-none"
                  style={{
                    color: isCleared
                      ? 'var(--veridian)'
                      : isWarnStage
                        ? 'var(--amber)'
                        : isActive
                          ? 'var(--crimson)'
                          : isNaiveLens && st.id === 'NAIVE'
                            ? 'var(--ice)'
                            : 'var(--ink-hi)',
                  }}
                >
                  {st.remainingCount.toLocaleString('en-US')}
                </span>
                <div className="mt-1 h-[3px] w-full" style={{ background: 'var(--elevated)' }}>
                  <div
                    style={{
                      width: `${Math.max(st.remainingCount > 0 ? 4 : 0, Math.min(100, st.pctOfCorridor))}%`,
                      height: '100%',
                      background: barColor,
                    }}
                  />
                </div>
                <span
                  className="tabular-mono mt-0.5 whitespace-nowrap truncate text-[9px] leading-tight"
                  style={{ color: deltaColor }}
                >
                  {deltaText}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
