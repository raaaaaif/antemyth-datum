import { useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
} from 'lucide-react';
import {
  formatCurrency,
  formatDeratePct,
  formatSignedCurrency,
  pluralize,
  resolvePerUnitUpsKwh,
  type GateStatus,
  type HubsAndBenchmarks,
  type SimGrade,
  type SimResult,
} from '../engine';
import { SourceProofDrawer } from './SourceProof';

export interface SimulatorConsoleProps {
  readonly simResult: SimResult | null;
  readonly hubsAndBenchmarks: HubsAndBenchmarks;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly showOptimalDiff: boolean;
  readonly onToggleOptimalDiff: () => void;
  readonly onApplyParetoWinner: () => void;
  readonly onOpenExport: () => void;
  readonly initialStepZeroSeq?: number;
}

function gradeColor(grade: SimGrade): string {
  if (grade === 'A+' || grade === 'A') return 'var(--veridian)';
  if (grade === 'B') return 'var(--ice)';
  if (grade === 'C') return 'var(--amber)';
  return 'var(--crimson)';
}

function statusColor(status: GateStatus): string {
  if (status === 'PASS') return 'var(--veridian)';
  if (status === 'WARN') return 'var(--amber)';
  return 'var(--crimson)';
}

const STEP_SHORT_LABELS = ['D14', 'D38', 'D52', 'AUG 96°F', 'YR 2', 'YR 4'] as const;

export function SimulatorConsole({
  simResult,
  hubsAndBenchmarks,
  collapsed,
  onToggleCollapse,
  showOptimalDiff,
  onToggleOptimalDiff,
  onApplyParetoWinner,
  onOpenExport,
  initialStepZeroSeq = 0,
}: SimulatorConsoleProps) {
  const seedHex = simResult?.seedHex ?? '';
  const [activeStep, setActiveStep] = useState<number>(() => (initialStepZeroSeq > 0 ? 0 : 5));
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const lastStepZeroSeqRef = useRef<number>(0);
  const lastSeedHexRef = useRef<string>(seedHex);

  // Stop auto-playback whenever the deterministic seed changes; stage Step 0 (DAY 14) on first-entry trap reveal
  useEffect(() => {
    setIsPlaying(false);
    if (initialStepZeroSeq > 0 && initialStepZeroSeq !== lastStepZeroSeqRef.current) {
      lastStepZeroSeqRef.current = initialStepZeroSeq;
      lastSeedHexRef.current = seedHex;
      setActiveStep(0);
      return;
    }
    if (seedHex !== lastSeedHexRef.current) {
      lastSeedHexRef.current = seedHex;
      setActiveStep(5);
    }
  }, [seedHex, initialStepZeroSeq]);

  // Deterministic 550ms UI playback timer over precomputed 6-event array
  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setActiveStep((prev) => {
        if (prev >= 5) {
          setIsPlaying(false);
          return 5;
        }
        return prev + 1;
      });
    }, 550);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  if (!simResult) {
    return null;
  }

  if (collapsed) {
    return (
      <aside
        className="flex h-full w-[40px] shrink-0 flex-col items-center gap-2 py-2.5"
        style={{
          background: 'var(--panel)',
          borderLeft: '1px solid var(--line)',
        }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand simulator scorecard console"
          className="flex h-7 w-7 items-center justify-center"
          style={{
            background: 'var(--elevated)',
            border: '1px solid var(--line-hi)',
            color: 'var(--ink)',
            cursor: 'pointer',
          }}
        >
          <ChevronLeft size={14} strokeWidth={1.5} />
        </button>
      </aside>
    );
  }

  const gCol = gradeColor(simResult.grade);
  const clampedStep = Math.min(simResult.events.length - 1, Math.max(0, activeStep));
  const currentEvent = simResult.events[clampedStep];
  const opt = simResult.optimalCandidate;
  const diff = simResult.optimalDiff;
  const isAtWinner =
    opt !== null &&
    opt.parcelId === simResult.parcel.id &&
    simResult.grade === 'A+' &&
    Math.abs(simResult.utilityScore - opt.utilityScore) <= 1e-9 &&
    simResult.stack.cooling === opt.stack.cooling &&
    simResult.stack.itClass === opt.stack.itClass &&
    simResult.stack.fwsGlycolPct === opt.stack.fwsGlycolPct &&
    simResult.stack.ups === opt.stack.ups &&
    resolvePerUnitUpsKwh(simResult.stack.ups, simResult.stack.upsKwh) ===
      resolvePerUnitUpsKwh(opt.stack.ups, opt.stack.upsKwh) &&
    simResult.stack.occupancy === opt.stack.occupancy &&
    simResult.stack.tapTopology === opt.stack.tapTopology &&
    simResult.stack.lienWaiverUcc1 === opt.stack.lienWaiverUcc1 &&
    simResult.stack.snda === opt.stack.snda &&
    simResult.stack.ll97Strategy === opt.stack.ll97Strategy &&
    Boolean(simResult.stack.ownerHasDecarbPlan) === Boolean(opt.stack.ownerHasDecarbPlan) &&
    simResult.stack.powerBilling === opt.stack.powerBilling &&
    simResult.stack.bidDays === opt.stack.bidDays &&
    simResult.stack.acousticPkg === opt.stack.acousticPkg &&
    Boolean(simResult.stack.isHighTension) === Boolean(opt.stack.isHighTension) &&
    Boolean(simResult.stack.assumesHost12MoIdr) === Boolean(opt.stack.assumesHost12MoIdr) &&
    Boolean(simResult.stack.dualIsoFailover) === Boolean(opt.stack.dualIsoFailover);

  // 5-Yr LL97 drag (3 yrs @ 2024–29 + 2 yrs @ 2030–34)
  const ll97FiveYrUsd = 3 * simResult.ll97Annual2024Usd + 2 * simResult.ll97Annual2030Usd;
  const p90Days = Math.round(simResult.monteCarlo.p90Days);

  const ashburn = hubsAndBenchmarks.macroBenchmarks.ashburn_nova;
  const milan = hubsAndBenchmarks.macroBenchmarks.milan_eu;
  const ashburnSlipDays = Math.max(0, ashburn.interconnectionWaitDays - simResult.rfp.targetLiveDays);
  const ashburnCappedLdUsd = Math.min(30, ashburnSlipDays) * simResult.rfp.ldPerDayUsd;
  const isRfp04 = simResult.rfp.id === 'RFP-04';

  const handlePlayPause = () => {
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      if (activeStep >= 5) {
        setActiveStep(0);
      }
      setIsPlaying(true);
    }
  };

  return (
    <aside
      className="atlas-right-dossier flex h-full shrink-0 flex-col overflow-hidden"
      style={{
        background: 'var(--panel)',
        borderLeft: '1px solid var(--line)',
      }}
    >
      {/* Top Bar */}
      <div
        className="flex h-[34px] shrink-0 items-center justify-between px-2.5"
        style={{
          background: 'var(--band)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="micro-label" style={{ color: 'var(--ice)' }}>
            RISK DESK SCORECARD & SHOCK CONSOLE
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenExport}
            className="tabular-mono inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold"
            style={{
              background: 'var(--elevated)',
              border: '1px solid var(--line-hi)',
              color: 'var(--ink-hi)',
              cursor: 'pointer',
            }}
          >
            <Download size={10} strokeWidth={1.5} />
            <span>PACKET</span>
          </button>
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse simulator scorecard console"
            className="inline-flex h-5 w-5 items-center justify-center"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--line)',
              color: 'var(--ink-2)',
              cursor: 'pointer',
            }}
          >
            <ChevronRight size={12} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* 1. INSTITUTIONAL CREDIT-RATING SCORECARD */}
        <section className="p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="flex items-stretch gap-2">
            {/* Sharp Credit-Rating Grade Plate */}
            <div
              className="flex w-[64px] shrink-0 flex-col items-center justify-center px-1 py-1.5"
              style={{
                background: 'var(--ground)',
                border: `1.5px solid ${gCol}`,
                borderRadius: '2px',
              }}
            >
              <span className="micro-label text-[8px]" style={{ color: 'var(--ink-3)' }}>
                RATING
              </span>
              <span
                className="tabular-mono mt-0.5 text-[24px] font-bold leading-none"
                style={{ color: gCol }}
              >
                {simResult.grade}
              </span>
            </div>

            <div className="flex min-w-0 flex-1 flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <span className="tabular-mono truncate text-[10.5px] font-bold" style={{ color: gCol }}>
                  {simResult.gradeLabel}
                </span>
                <span className="tabular-mono shrink-0 text-[9px]" style={{ color: 'var(--ink-3)' }}>
                  SOLVE {simResult.solveTimeMs.toFixed(1)}ms
                </span>
              </div>

              <div className="tabular-mono truncate text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
                {simResult.rfp.id} · {simResult.parcel.addr} ({simResult.parcel.submarket})
              </div>

              {/* Pareto Efficiency Meter */}
              <div className="mt-1">
                <div className="tabular-mono flex items-center justify-between text-[8.5px]">
                  <span style={{ color: 'var(--ink-3)' }}>PARETO EFFICIENCY</span>
                  <span style={{ color: 'var(--ink-hi)', fontWeight: 600 }}>
                    {simResult.paretoEfficiencyPct !== null
                      ? `${simResult.paretoEfficiencyPct.toFixed(1)}%`
                      : 'N/A'}
                  </span>
                </div>
                <div className="mt-0.5 h-[5px] w-full" style={{ background: 'var(--ground)', border: '1px solid var(--line)' }}>
                  <div
                    style={{
                      width: `${
                        simResult.paretoEfficiencyPct !== null
                          ? Math.max(2, Math.min(100, simResult.paretoEfficiencyPct))
                          : 0
                      }%`,
                      height: '100%',
                      background: gCol,
                    }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* 4-Metric Headline Strip */}
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <div
              className="p-1.5"
              style={{ background: 'var(--ground)', border: '1px solid var(--line)', borderRadius: '2px' }}
            >
              <div className="micro-label text-[8.5px]">5-YR NET MARGIN</div>
              <div
                className="tabular-mono mt-0.5 text-[13px] font-bold"
                style={{ color: simResult.netMargin5YrKwMo > 0 ? 'var(--veridian)' : 'var(--crimson)' }}
              >
                {formatSignedCurrency(simResult.netMargin5YrKwMo, 1)}/kW-m
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                Rev ${simResult.rfp.revenuePerKwMoUsd} · Derate {formatDeratePct(simResult.peakDeratePct)}
              </div>
            </div>

            <div
              className="p-1.5"
              style={{ background: 'var(--ground)', border: '1px solid var(--line)', borderRadius: '2px' }}
            >
              <div className="micro-label text-[8.5px] normal-case">ALL-IN $/kWh</div>
              <div
                className="tabular-mono mt-0.5 text-[13px] font-bold"
                style={{
                  color:
                    simResult.allInPowerUsdKwh <= simResult.rfp.maxAllInPowerUsdKwh
                      ? 'var(--ink-hi)'
                      : 'var(--crimson)',
                }}
              >
                ${simResult.allInPowerUsdKwh.toFixed(4)}
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                Cap &le;${simResult.rfp.maxAllInPowerUsdKwh.toFixed(3)} · RTT {simResult.routedL3RttMs.toFixed(2)}ms
              </div>
            </div>

            <div
              className="p-1.5"
              style={{ background: 'var(--ground)', border: '1px solid var(--line)', borderRadius: '2px' }}
            >
              <div className="micro-label text-[8.5px]">P90 vs BID DAYS</div>
              <div
                className="tabular-mono mt-0.5 text-[13px] font-bold"
                style={{ color: simResult.slippageDays > 0 ? 'var(--crimson)' : 'var(--veridian)' }}
              >
                {p90Days}d / {simResult.stack.bidDays}d
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                Det {simResult.actualLiveDays}d ({simResult.slippageDays > 0 ? `+${simResult.slippageDays}d SLIP` : '0d SLIP'})
              </div>
            </div>

            <div
              className="p-1.5"
              style={{ background: 'var(--ground)', border: '1px solid var(--line)', borderRadius: '2px' }}
            >
              <div className="micro-label text-[8.5px]">TOTAL PENALTY / LD</div>
              <div
                className="tabular-mono mt-0.5 text-[13px] font-bold"
                style={{ color: simResult.totalLdUsd > 0 ? 'var(--crimson)' : 'var(--veridian)' }}
              >
                {simResult.totalLdUsd > 0
                  ? `-$${Math.round(simResult.totalLdUsd).toLocaleString('en-US')}`
                  : '$0'}
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                ${(simResult.rfp.ldPerDayUsd / 1000).toFixed(0)}k/d LD · {pluralize(simResult.hardBreaches.length, 'hard fail', 'hard fails')}
              </div>
            </div>
          </div>

          {/* CapEx Sales Tax & LL97 5-Yr Drag Strip */}
          <div
            className="tabular-mono mt-1.5 flex items-center justify-between px-2 py-1 text-[9px]"
            style={{ background: 'var(--ground)', border: '1px solid var(--line)', borderRadius: '2px' }}
          >
            <span style={{ color: 'var(--ink-2)' }}>
              CAPEX SUT:{' '}
              <strong style={{ color: simResult.capexSalesTaxUsd > 0 ? 'var(--amber)' : 'var(--veridian)' }}>
                ${Math.round(simResult.capexSalesTaxUsd).toLocaleString('en-US')}
              </strong>{' '}
              ({simResult.parcel.jur === 'NJ' ? 'NJ 6.625%' : 'NY § 1115(a)(37)'})
            </span>
            <span style={{ color: 'var(--ink-2)' }}>
              5-YR LL97:{' '}
              <strong style={{ color: ll97FiveYrUsd > 0 ? 'var(--amber)' : 'var(--veridian)' }}>
                ${Math.round(ll97FiveYrUsd / 1000).toLocaleString('en-US')}k
              </strong>
            </span>
          </div>
        </section>

        {/* 2. 6-EVENT DAY-0 -> YEAR-5 PLAYBACK CONSOLE */}
        <section className="p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="micro-label" style={{ color: 'var(--ice)' }}>
              DAY 0 → YEAR 5 SHOCK CONSOLE ({clampedStep + 1}/6)
            </span>
            {/* Playback Transport Buttons */}
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setActiveStep(0);
                }}
                aria-label="Reset playback to Day 14"
                title="Reset (Day 14)"
                className="inline-flex h-5 w-5 items-center justify-center"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line-hi)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                }}
              >
                <SkipBack size={10} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setActiveStep((s) => Math.max(0, s - 1));
                }}
                aria-label="Step back one event"
                title="Step Back"
                className="inline-flex h-5 w-5 items-center justify-center"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line-hi)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                }}
              >
                <StepBack size={10} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                aria-pressed={isPlaying}
                onClick={handlePlayPause}
                aria-label={isPlaying ? 'Pause shock playback' : 'Play 6-event shock timeline'}
                title={isPlaying ? 'Pause' : 'Play 6-Event Sequence'}
                className="tabular-mono inline-flex h-5 items-center gap-1 px-1.5 text-[8.5px] font-semibold"
                style={{
                  background: isPlaying ? 'var(--ice)' : 'var(--elevated)',
                  border: '1px solid var(--ice)',
                  color: isPlaying ? 'var(--ground)' : 'var(--ink-hi)',
                  cursor: 'pointer',
                }}
              >
                {isPlaying ? <Pause size={9} strokeWidth={1.8} /> : <Play size={9} strokeWidth={1.8} />}
                <span>{isPlaying ? 'PAUSE' : 'PLAY'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setActiveStep((s) => Math.min(5, s + 1));
                }}
                aria-label="Step forward one event"
                title="Step Forward"
                className="inline-flex h-5 w-5 items-center justify-center"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line-hi)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                }}
              >
                <StepForward size={10} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsPlaying(false);
                  setActiveStep(5);
                }}
                aria-label="Skip playback to Year 4 final state"
                title="Skip to Year 4"
                className="inline-flex h-5 w-5 items-center justify-center"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line-hi)',
                  color: 'var(--ink)',
                  cursor: 'pointer',
                }}
              >
                <SkipForward size={10} strokeWidth={1.5} />
              </button>
            </div>
          </div>

          {/* 6-Event Clickable Timeline Strip */}
          <div className="grid grid-cols-6 gap-1">
            {simResult.events.map((ev, idx) => {
              const col = statusColor(ev.status);
              const isCurrent = idx === clampedStep;
              const isPast = idx <= clampedStep;
              return (
                <button
                  key={ev.stepIndex}
                  type="button"
                  aria-pressed={isCurrent}
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveStep(idx);
                  }}
                  className="tabular-mono px-0.5 py-1 text-center text-[8px] font-semibold whitespace-nowrap transition-colors"
                  style={{
                    background: isCurrent ? 'var(--elevated)' : 'var(--ground)',
                    border: `1px solid ${isCurrent ? 'var(--ice)' : isPast ? col : 'var(--line)'}`,
                    borderTop: `2px solid ${isPast ? col : 'var(--line)'}`,
                    color: isCurrent ? 'var(--ink-hi)' : isPast ? col : 'var(--ink-3)',
                    cursor: 'pointer',
                    opacity: isPast ? 1 : 0.55,
                  }}
                >
                  <div>{STEP_SHORT_LABELS[idx] ?? ev.timeLabel}</div>
                  <div className="text-[7.5px]">{ev.status}</div>
                </button>
              );
            })}
          </div>

          {/* Expanded Active Shock Event Card */}
          {currentEvent && (
            <div
              className="mt-2 p-2"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line-hi)',
                borderLeft: `2px solid ${statusColor(currentEvent.status)}`,
                borderRadius: '2px',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="tabular-mono text-[9.5px] font-bold" style={{ color: 'var(--ink-hi)' }}>
                  {currentEvent.timeLabel} // {currentEvent.title}
                </span>
                <span
                  className="tabular-mono shrink-0 px-1 py-0 text-[8.5px] font-bold"
                  style={{
                    border: `1px solid ${statusColor(currentEvent.status)}`,
                    color: statusColor(currentEvent.status),
                    borderRadius: '2px',
                  }}
                >
                  {currentEvent.status}
                </span>
              </div>

              {/* Event Impact Counters */}
              <div className="tabular-mono mt-1 flex flex-wrap gap-1.5 text-[8.5px]">
                {currentEvent.delayDaysAdded > 0 && (
                  <span style={{ color: 'var(--crimson)', fontWeight: 700 }}>
                    +{currentEvent.delayDaysAdded}d DELAY
                  </span>
                )}
                {currentEvent.capexDeltaUsd > 0 && (
                  <span style={{ color: 'var(--amber)', fontWeight: 600 }}>
                    +${Math.round(currentEvent.capexDeltaUsd).toLocaleString('en-US')} CAPEX
                  </span>
                )}
                {currentEvent.annualOpexDeltaUsd > 0 && (
                  <span style={{ color: 'var(--amber)', fontWeight: 600 }}>
                    +${Math.round(currentEvent.annualOpexDeltaUsd).toLocaleString('en-US')}/YR OPEX
                  </span>
                )}
                {currentEvent.throughputDeratePct > 0.1 && (
                  <span style={{ color: 'var(--crimson)', fontWeight: 700 }}>
                    -{currentEvent.throughputDeratePct.toFixed(1)}% DERATE
                  </span>
                )}
                {currentEvent.delayDaysAdded === 0 &&
                  currentEvent.capexDeltaUsd === 0 &&
                  currentEvent.annualOpexDeltaUsd === 0 &&
                  currentEvent.throughputDeratePct <= 0.1 && (
                    <span style={{ color: 'var(--veridian)' }}>ZERO SCHEDULE / COST SHOCK</span>
                  )}
              </div>

              <p className="tabular-mono mt-1.5 mb-0 text-[9.5px] leading-snug" style={{ color: 'var(--ink)' }}>
                {currentEvent.summary}
              </p>

              {currentEvent.violatedStatute && (
                <div
                  className="mt-1.5 px-2 py-1"
                  style={{
                    background: 'var(--panel)',
                    borderLeft: '2px solid var(--crimson)',
                  }}
                >
                  <div className="micro-label text-[8px]" style={{ color: 'var(--crimson)' }}>
                    VIOLATED STATUTE / AUTHORITY AUTOPSY
                  </div>
                  <div
                    className="tabular-mono mt-0.5 text-[10px] font-semibold leading-snug normal-case"
                    style={{ color: 'var(--ink-hi)' }}
                  >
                    {currentEvent.violatedStatute}
                  </div>
                </div>
              )}

              <SourceProofDrawer
                proof={currentEvent.proof}
                triggerLabel={`EVENT ${clampedStep + 1} PROOF`}
                compact
              />
            </div>
          )}

          {/* Complete Violated Statute & Hard Breach Autopsy Rollup */}
          {(simResult.violatedStatutes.length > 0 || simResult.hardBreaches.length > 0) && (
            <div
              className="mt-2 p-2"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--crimson)',
                borderRadius: '2px',
              }}
            >
              <div className="micro-label text-[8.5px]" style={{ color: 'var(--crimson)' }}>
                VIOLATED STATUTES & HARD BREACHES ({pluralize(simResult.violatedStatutes.length, 'STATUTE', 'STATUTES')} · {pluralize(simResult.hardBreaches.length, 'BREACH', 'BREACHES')})
              </div>
              {simResult.violatedStatutes.length > 0 && (
                <ul className="mt-1 mb-0 list-none space-y-0.5 p-0">
                  {simResult.violatedStatutes.map((stat, i) => (
                    <li
                      key={i}
                      className="tabular-mono text-[9.5px] font-semibold leading-snug normal-case"
                      style={{ color: 'var(--ink-hi)' }}
                    >
                      ▸ {stat}
                    </li>
                  ))}
                </ul>
              )}
              {simResult.hardBreaches.length > 0 && (
                <ul className="tabular-mono mt-1.5 mb-0 list-none space-y-0.5 p-0 text-[9px] normal-case" style={{ color: 'var(--crimson)' }}>
                  {simResult.hardBreaches.map((b, i) => (
                    <li key={i}>▪ {b}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </section>

        {/* 3. CROSS-HUDSON PARETO OPTIMAL DIFF */}
        <section className="p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="micro-label" style={{ color: 'var(--veridian)' }}>
              CROSS-HUDSON PARETO FRONTIER
            </span>
            <button
              type="button"
              aria-pressed={showOptimalDiff}
              onClick={onToggleOptimalDiff}
              className="tabular-mono inline-flex items-center gap-1 px-2 py-1 text-[9px] font-bold"
              style={{
                background: showOptimalDiff ? 'var(--veridian)' : 'var(--elevated)',
                border: '1px solid var(--veridian)',
                color: showOptimalDiff ? 'var(--ground)' : 'var(--veridian)',
                cursor: 'pointer',
              }}
            >
              <ArrowRightLeft size={10} strokeWidth={1.6} />
              <span>{showOptimalDiff ? 'HIDE OPTIMAL DIFF' : 'SHOW OPTIMAL DIFF'}</span>
            </button>
          </div>

          {opt && diff ? (
            <div
              className="mt-2"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line)',
                borderRadius: '2px',
              }}
            >
              <table className="tabular-mono w-full border-collapse text-[9px]">
                <thead>
                  <tr style={{ background: 'var(--band)', borderBottom: '1px solid var(--line)' }}>
                    <th className="px-1.5 py-1 text-left" style={{ color: 'var(--ink-3)' }}>METRIC</th>
                    <th className="px-1.5 py-1 text-right" style={{ color: 'var(--ink-2)' }}>YOUR BID</th>
                    <th className="px-1.5 py-1 text-right" style={{ color: 'var(--veridian)' }}>PARETO OPT</th>
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td className="px-1.5 py-1" style={{ color: 'var(--ink-3)' }}>SITE / JUR</td>
                    <td className="px-1.5 py-1 text-right" style={{ color: 'var(--ink)' }}>
                      {simResult.parcel.submarket} ({simResult.parcel.jur})
                    </td>
                    <td className="px-1.5 py-1 text-right font-semibold" style={{ color: 'var(--veridian)' }}>
                      {opt.submarket} ({opt.jur})
                    </td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td className="px-1.5 py-1" style={{ color: 'var(--ink-3)' }}>5-YR MARGIN</td>
                    <td className="px-1.5 py-1 text-right" style={{ color: 'var(--ink)' }}>
                      {formatCurrency(simResult.netMargin5YrKwMo, 1)}/kW-m
                    </td>
                    <td className="px-1.5 py-1 text-right font-semibold" style={{ color: 'var(--veridian)' }}>
                      {formatCurrency(opt.netMargin5YrKwMo, 1)} ({formatSignedCurrency(diff.marginGainKwMo, 1)})
                    </td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td className="px-1.5 py-1" style={{ color: 'var(--ink-3)' }}>LIVE / P90</td>
                    <td className="px-1.5 py-1 text-right" style={{ color: 'var(--ink)' }}>
                      {simResult.actualLiveDays}d / {p90Days}d
                    </td>
                    <td className="px-1.5 py-1 text-right font-semibold" style={{ color: 'var(--veridian)' }}>
                      {opt.actualLiveDays}d / {Math.round(opt.p90Days)}d
                    </td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td className="px-1.5 py-1" style={{ color: 'var(--ink-3)' }}>ALL-IN $/kWh</td>
                    <td className="px-1.5 py-1 text-right" style={{ color: 'var(--ink)' }}>
                      ${simResult.allInPowerUsdKwh.toFixed(4)}
                    </td>
                    <td className="px-1.5 py-1 text-right font-semibold" style={{ color: 'var(--veridian)' }}>
                      ${opt.allInPowerUsdKwh.toFixed(4)}
                    </td>
                  </tr>
                  <tr style={{ borderBottom: '1px solid var(--line)' }}>
                    <td className="px-1.5 py-1" style={{ color: 'var(--ink-3)' }}>LL97 / SUT</td>
                    <td className="px-1.5 py-1 text-right" style={{ color: 'var(--ink)' }}>
                      ${Math.round(simResult.ll97Annual2024Usd / 1000)}k/y · ${Math.round(simResult.capexSalesTaxUsd / 1000)}k
                    </td>
                    <td className="px-1.5 py-1 text-right font-semibold" style={{ color: 'var(--veridian)' }}>
                      ${Math.round(opt.ll97AnnualUsd / 1000)}k/y · ${Math.round(opt.capexSalesTaxUsd / 1000)}k
                    </td>
                  </tr>
                  <tr>
                    <td className="px-1.5 py-1" style={{ color: 'var(--ink-3)' }}>FIBER L3 RTT</td>
                    <td className="px-1.5 py-1 text-right" style={{ color: 'var(--ink)' }}>
                      {simResult.routedL3RttMs.toFixed(2)} ms
                    </td>
                    <td className="px-1.5 py-1 text-right font-semibold" style={{ color: 'var(--ice)' }}>
                      {opt.fiberRttMs.toFixed(2)} ms
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex items-center justify-between gap-2 px-2 py-1.5" style={{ borderTop: '1px solid var(--line)' }}>
                <span className="tabular-mono truncate text-[8.5px]" style={{ color: 'var(--ink-2)' }}>
                  WINNER: {opt.addr}
                </span>
                <button
                  type="button"
                  disabled={isAtWinner}
                  onClick={onApplyParetoWinner}
                  className="tabular-mono shrink-0 px-2 py-0.5 text-[8.5px] font-bold"
                  style={{
                    background: isAtWinner ? 'var(--band)' : 'var(--elevated)',
                    border: `1px solid ${isAtWinner ? 'var(--line)' : 'var(--veridian)'}`,
                    color: isAtWinner ? 'var(--ink-3)' : 'var(--veridian)',
                    cursor: isAtWinner ? 'default' : 'pointer',
                  }}
                >
                  {isAtWinner ? 'AT PARETO A+' : 'APPLY PARETO WINNER'}
                </button>
              </div>
            </div>
          ) : (
            <div className="tabular-mono mt-1.5 text-[9.5px]" style={{ color: 'var(--ink-3)' }}>
              No feasible Pareto optimum found for active RFP constraints.
            </div>
          )}
        </section>

        {/* 4. MACRO REFERENCE BENCHMARK CARDS (ASHBURN NoVA & MILAN EU) */}
        <section className="space-y-2 p-2.5">
          <div className="micro-label">MACRO REFERENCE BENCHMARKS (PEERINGDB SNAPSHOT (2026-12-30))</div>

          {/* Ashburn / NoVA Benchmark */}
          <div
            className="p-2"
            style={{
              background: 'var(--ground)',
              border: '1px solid var(--line)',
              borderLeft: '2px solid var(--crimson)',
              borderRadius: '2px',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold" style={{ color: 'var(--ink-hi)' }}>
                {ashburn.name}
              </span>
              <span
                className="tabular-mono px-1 text-[8px] font-bold"
                style={{ border: '1px solid var(--crimson)', color: 'var(--crimson)', borderRadius: '2px' }}
              >
                DISQUALIFIED
              </span>
            </div>
            <div className="tabular-mono mt-1 grid grid-cols-3 gap-1 text-[9px]">
              <div>
                <div style={{ color: 'var(--ink-3)', fontSize: '8px' }}>JLL GRID WAIT</div>
                <div style={{ color: 'var(--crimson)', fontWeight: 700 }}>
                  {ashburn.interconnectionWaitDays.toLocaleString('en-US')}d (&gt;4 YR)
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--ink-3)', fontSize: '8px' }}>DOMINION PWR</div>
                <div style={{ color: 'var(--ink-hi)', fontWeight: 600 }}>
                  ${ashburn.allInPowerUsdKwhLow.toFixed(3)}–{ashburn.allInPowerUsdKwhHigh.toFixed(3)}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--ink-3)', fontSize: '8px' }}>SMF-28 TO NYC</div>
                <div style={{ color: 'var(--amber)', fontWeight: 600 }}>
                  {ashburn.fiberFloorRttMs.toFixed(2)}ms FLR
                </div>
              </div>
            </div>
            <div className="tabular-mono mt-1 text-[8.5px]" style={{ color: 'var(--ink-2)' }}>
              PeeringDB Snapshot (2026-12-30) id={ashburn.peeringdbIds.join(',')} ({ashburn.netCount} nets, {ashburn.ixCount} IXs) ·{' '}
              {simResult.rfp.id} LD cap (30d termination): <strong style={{ color: 'var(--crimson)' }}>-{formatCurrency(ashburnCappedLdUsd, 0)}</strong> (+{ashburnSlipDays.toLocaleString('en-US')}d slip) vs NY–NJ ({simResult.fiberFloorRttMs.toFixed(2)}ms FLR).
            </div>
          </div>

          {/* Milan / Lombardy EU Sovereignty Benchmark */}
          <div
            className="p-2"
            style={{
              background: 'var(--ground)',
              border: isRfp04 ? '1px solid var(--ice)' : '1px solid var(--line)',
              borderLeft: '2px solid var(--ice)',
              borderRadius: '2px',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold" style={{ color: 'var(--ink-hi)' }}>
                {milan.name}
              </span>
              <span
                className="tabular-mono px-1 text-[8px] font-bold"
                style={{
                  border: `1px solid ${isRfp04 ? 'var(--veridian)' : 'var(--ice)'}`,
                  color: isRfp04 ? 'var(--veridian)' : 'var(--ice)',
                  borderRadius: '2px',
                }}
              >
                {isRfp04 ? 'RFP-04 EU ANCHOR' : 'EU SOVEREIGN'}
              </span>
            </div>
            <div className="tabular-mono mt-1 grid grid-cols-3 gap-1 text-[9px]">
              <div>
                <div style={{ color: 'var(--ink-3)', fontSize: '8px' }}>BOX GO-LIVE</div>
                <div style={{ color: 'var(--veridian)', fontWeight: 700 }}>
                  ~{milan.industrialGoLiveDays} DAYS
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--ink-3)', fontSize: '8px' }}>TERNA NORD</div>
                <div style={{ color: 'var(--ink-hi)', fontWeight: 600 }}>
                  ~${milan.allInPowerUsdKwhMid.toFixed(3)}/kWh
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--ink-3)', fontSize: '8px' }}>PEERINGDB</div>
                <div style={{ color: 'var(--ice)', fontWeight: 600 }}>
                  {milan.netCount} NETS · {milan.ixCount} IX
                </div>
              </div>
            </div>
            <div className="mt-1 text-[9.5px] leading-snug normal-case" style={{ color: 'var(--ink)' }}>
              GDPR Art. 48 + DORA Reg. (EU) 2022/2554; EU subsidiary + customer-exclusive root + CMEK materially reduces 18 U.S.C. § 2713 risk; EU AI Act Reg. (EU) 2024/1689 &amp; 2026/1744 Art. 25 role allocation.
            </div>
            <div className="tabular-mono mt-0.5 text-[8px]" style={{ color: 'var(--ink-3)' }}>
              {milan.sourceNote.replace(/^Live PeeringDB/i, 'PeeringDB Snapshot (2026-12-30)')}
            </div>
          </div>
        </section>
      </div>
    </aside>
  );
}
