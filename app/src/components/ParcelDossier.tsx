import { memo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import {
  formatCurrency,
  formatIsoZone,
  formatLl97Status,
  formatTariffSchedule,
  formatUtilityName,
  getUtilityAntiResaleCitation,
  type GateStatus,
  type SimResult,
  type UnderwritingReport,
} from '../engine';
import { buildParcelHeadlineProofs, formatParcelId } from '../atlas/atlasModel';
import {
  buildLegalShieldChecklist,
  type LegalShieldStatus,
} from '../atlas/exportPacket';
import { ProvenanceBadge, SourceProofDrawer } from './SourceProof';
import { BoxElevationSvg } from './svg/BoxElevationSvg';
import { AcousticContourSvg } from './svg/AcousticContourSvg';
import { MonteCarloHistogramSvg } from './svg/MonteCarloHistogramSvg';

type DossierTab = 'gates' | 'cad' | 'schedule' | 'legal';

const DOSSIER_TABS: readonly { readonly id: DossierTab; readonly label: string }[] = [
  { id: 'gates', label: '6-GATE' },
  { id: 'cad', label: '10×7 CAD' },
  { id: 'schedule', label: 'SCHEDULE' },
  { id: 'legal', label: 'LEGAL' },
];

export interface ParcelDossierProps {
  readonly report: UnderwritingReport | null;
  readonly simResult?: SimResult | null;
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly onClose: () => void;
  readonly onOpenExport?: () => void;
}

function statusToColor(status: GateStatus): string {
  if (status === 'PASS') return 'var(--veridian)';
  if (status === 'WARN') return 'var(--amber)';
  return 'var(--crimson)';
}

function legalStatusTone(status: LegalShieldStatus): string {
  switch (status) {
    case 'ACTION REQUIRED':
      return 'var(--crimson)';
    case 'ASSUMED IN RUN':
      return 'var(--amber)';
    case 'REQUIRED PRE-CLOSE':
      return 'var(--ice)';
    case 'STATUTORY EXEMPT':
      return 'var(--veridian)';
    case 'N/A':
      return 'var(--ink-3)';
  }
}

function p90DaysColor(p90Days: number | null, targetDays: number): string {
  if (p90Days === null) return 'var(--ink-3)';
  if (p90Days <= targetDays) return 'var(--veridian)';
  if (p90Days <= targetDays + 15) return 'var(--amber)';
  return 'var(--crimson)';
}

function verdictToDisplay(verdict: UnderwritingReport['overallVerdict']): {
  readonly label: 'PASS' | 'WARN' | 'FAIL';
  readonly color: string;
} {
  if (verdict === 'CLEARED') return { label: 'PASS', color: 'var(--veridian)' };
  if (verdict === 'MITIGABLE') return { label: 'WARN', color: 'var(--amber)' };
  return { label: 'FAIL', color: 'var(--crimson)' };
}

export const ParcelDossier = memo(function ParcelDossier({
  report,
  simResult = null,
  collapsed,
  onToggleCollapse,
  onClose,
  onOpenExport,
}: ParcelDossierProps) {
  const [tab, setTab] = useState<DossierTab>('gates');
  const tabRefs = useRef<Record<DossierTab, HTMLButtonElement | null>>({
    gates: null,
    cad: null,
    schedule: null,
    legal: null,
  });

  if (!report) {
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
          aria-label="Expand parcel dossier"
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

  const p = report.parcel;
  const verdictDisplay = verdictToDisplay(report.overallVerdict);
  const headlineProofs = buildParcelHeadlineProofs(report);
  const legalItems = buildLegalShieldChecklist(report, simResult);
  const antiResale = getUtilityAntiResaleCitation(p.utility);

  // Compute 5-Yr All-In $/kWh including amortized LL97 + CapEx SUT
  const annualKwh = report.podItKw * report.thermal.annualMeanPue * 8760 * report.loadFactor;
  const avgLl97AnnualUsd =
    (3 * report.ll97.effectiveAnnualCost2024Usd + 2 * report.ll97.effectiveAnnualCost2030Usd) / 5;
  const allIn5YrUsdKwh =
    report.electrical.tariff.allInUsdKwh +
    (annualKwh > 0 ? avgLl97AnnualUsd / annualKwh : 0) +
    (annualKwh > 0 ? report.capexTax.taxUsd / (5 * annualKwh) : 0);

  const p90Days = report.monteCarlo ? Math.round(report.monteCarlo.p90Days) : null;
  const targetBidDays = report.stack.bidDays || 60;
  const p90Tone = p90DaysColor(p90Days, targetBidDays);
  const isRedactedOwner = p.ownerProv === 'REDACTED' || p.jur === 'NJ' || !p.owner.trim();
  const displayParcelId = p.jur === 'NYC' ? formatParcelId(p) : p.id.replace(/_/g, '-');

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') {
      nextIdx = (idx + 1) % DOSSIER_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIdx = (idx - 1 + DOSSIER_TABS.length) % DOSSIER_TABS.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = DOSSIER_TABS.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = DOSSIER_TABS[nextIdx]!.id;
      setTab(nextTab);
      tabRefs.current[nextTab]?.focus();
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
            PARCEL UNDERWRITING DOSSIER
          </span>
          <span
            className="tabular-mono px-1.5 py-0 text-[9.5px] font-bold"
            style={{
              border: `1px solid ${verdictDisplay.color}`,
              color: verdictDisplay.color,
              borderRadius: '2px',
            }}
          >
            {verdictDisplay.label}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {onOpenExport && (
            <button
              type="button"
              onClick={onOpenExport}
              className="tabular-mono inline-flex items-center gap-1 px-1.5 py-0.5 text-[9px] font-semibold"
              style={{
                background: 'var(--elevated)',
                border: '1px solid var(--veridian)',
                color: 'var(--veridian)',
                cursor: 'pointer',
              }}
            >
              <Download size={10} strokeWidth={1.6} />
              <span>PACKET</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Collapse parcel dossier"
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Close parcel dossier"
            className="inline-flex h-5 w-5 items-center justify-center"
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--line)',
              color: 'var(--ink-2)',
              cursor: 'pointer',
            }}
          >
            <X size={12} strokeWidth={1.5} />
          </button>
        </div>
      </div>

      {/* Scrollable Content */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* 1. HEADER & PROVENANCE LEDGER */}
        <div
          className="p-3"
          style={{ borderBottom: '1px solid var(--line)' }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2
                className="m-0 text-[14px] font-bold leading-tight tracking-[-0.01em]"
                style={{ color: 'var(--ink-hi)' }}
              >
                {p.addr}
              </h2>
              <div className="tabular-mono mt-0.5 text-[10px]" style={{ color: 'var(--ink-2)' }}>
                {p.jur === 'NYC' ? 'BBL' : 'PAMS PIN'} {displayParcelId} · {p.muni} ({p.submarket})
              </div>
            </div>
            <span
              className="tabular-mono shrink-0 px-1.5 py-0.5 text-[9.5px] font-semibold"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line-hi)',
                color: p.jur === 'NJ' ? 'var(--veridian)' : 'var(--ice)',
              }}
            >
              {p.jur === 'NYC' ? 'NYISO J' : formatIsoZone(p.isoZone)}
            </span>
          </div>

          {/* Public Record Metadata Grid (NJ Daniel's Law mailAddr strictly suppressed) */}
          <div
            className="mt-2.5 grid grid-cols-2 gap-x-2.5 gap-y-1.5 p-2 text-[10px]"
            style={{
              background: 'var(--ground)',
              border: '1px solid var(--line)',
              borderRadius: '2px',
            }}
          >
            <div>
              <div className="flex items-center gap-1">
                <span className="micro-label">BLDG AREA</span>
                <ProvenanceBadge code={p.areaProv} />
              </div>
              <div className="tabular-mono mt-0.5 font-semibold" style={{ color: 'var(--ink-hi)' }}>
                {p.bldgSf.toLocaleString('en-US')} sq ft
              </div>
            </div>

            <div>
              <div className="flex items-center gap-1">
                <span className="micro-label">ZONING / CLASS</span>
                <ProvenanceBadge code="REC" />
              </div>
              <div className="tabular-mono mt-0.5 font-semibold" style={{ color: 'var(--ink-hi)' }}>
                {p.zoning} · {p.bldgClass}
              </div>
            </div>

            <div className="col-span-2">
              <div className="flex items-center gap-1">
                <span className="micro-label">RECORDED OWNER</span>
                <ProvenanceBadge code={p.ownerProv} />
              </div>
              <div
                className="tabular-mono mt-0.5 truncate font-semibold"
                style={{ color: isRedactedOwner ? 'var(--amber)' : 'var(--ink-hi)' }}
              >
                {isRedactedOwner ? "[REDACTED — NJ DANIEL'S LAW]" : p.owner}
              </div>
            </div>

            <div className="col-span-2">
              <div className="flex items-center gap-1">
                <span className="micro-label">UTILITY & GRID INFRASTRUCTURE</span>
                <ProvenanceBadge code={p.gridProv} />
              </div>
              {p.jur === 'NYC' ? (
                <div className="tabular-mono mt-0.5 text-[10px]" style={{ color: 'var(--ink)' }}>
                  ConEd · {p.conedNet ?? 'Network N/A'}
                  {p.conedNws ? ' [NWS]' : p.conedLsrv ? ' [LSRV]' : ''} · 460V Vault:{' '}
                  {p.coned460vDistFt !== null ? `${Math.round(p.coned460vDistFt)} ft` : 'None <250m'}
                </div>
              ) : (
                <div className="tabular-mono mt-0.5 text-[10px]" style={{ color: 'var(--ink)' }}>
                  {formatUtilityName(p.utility)} ({formatIsoZone(p.isoZone)})
                  {p.njseaFlag ? ' · NJSEA MEADOWLANDS' : ''}
                  {p.njUezFlag ? ' · NJ UEZ' : ''}
                </div>
              )}
            </div>

            <div className="col-span-2">
              <SourceProofDrawer
                proof={headlineProofs.identityArea}
                triggerLabel="IDENTITY & AREA PROOF"
                compact
              />
            </div>
          </div>

          {/* 2. HEADLINE KPI STRIP (5-YR ALL-IN $/kWh, P90 GO-LIVE, SPARE kW) */}
          <div className="mt-2 grid grid-cols-3 gap-1.5">
            <div
              className="p-2"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line)',
                borderRadius: '2px',
              }}
            >
              <div className="micro-label">5-YR ALL-IN</div>
              <div className="tabular-mono mt-0.5 text-[13px] font-bold" style={{ color: 'var(--ink-hi)' }}>
                ${allIn5YrUsdKwh.toFixed(3)}
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                $/kWh incl. LL97/SUT
              </div>
            </div>

            <div
              className="p-2"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line)',
                borderRadius: '2px',
              }}
            >
              <div className="micro-label">P90 GO-LIVE</div>
              <div className="tabular-mono mt-0.5 text-[13px] font-bold" style={{ color: p90Tone }}>
                {p90Days !== null ? `${p90Days} DAYS` : 'N/A'}
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                P50 {report.monteCarlo ? Math.round(report.monteCarlo.p50Days) : '--'}d [MC500]
              </div>
            </div>

            <div
              className="p-2"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line)',
                borderRadius: '2px',
              }}
            >
              <div className="micro-label">REAL SPARE</div>
              <div
                className="tabular-mono mt-0.5 text-[13px] font-bold"
                style={{
                  color:
                    report.realitySpareKw >= report.podWallKw
                      ? 'var(--veridian)'
                      : 'var(--crimson)',
                }}
              >
                {Math.round(report.realitySpareKw)} kW
              </div>
              <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                vs Naive {Math.round(report.naiveSpareKw)} kW
              </div>
            </div>
          </div>

          <div className="mt-1.5 flex flex-wrap gap-x-3">
            <SourceProofDrawer proof={headlineProofs.allIn5Yr} triggerLabel="5-YR ALL-IN PROOF" compact />
            <SourceProofDrawer proof={headlineProofs.p90GoLive} triggerLabel="P90 SCHEDULE PROOF" compact />
          </div>
        </div>

        {/* 3. DOSSIER 4-SECTION TABS */}
        <div
          role="tablist"
          aria-label="Parcel underwriting dossier sections"
          className="grid grid-cols-4"
          style={{
            background: 'var(--band)',
            borderBottom: '1px solid var(--line)',
          }}
        >
          {DOSSIER_TABS.map((t, idx) => {
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[t.id] = el;
                }}
                id={`dossier-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`dossier-panel-${t.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className="tabular-mono px-1 py-2 text-[9.5px] font-semibold tracking-[0.04em] whitespace-nowrap"
                style={{
                  background: active ? 'var(--panel)' : 'transparent',
                  color: active ? 'var(--ink-hi)' : 'var(--ink-3)',
                  border: 'none',
                  borderBottom: active ? '2px solid var(--ice)' : '2px solid transparent',
                  cursor: 'pointer',
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* 4. TAB PANELS */}
        <div
          id={`dossier-panel-${tab}`}
          role="tabpanel"
          aria-labelledby={`dossier-tab-${tab}`}
          className="space-y-2.5 p-3"
        >
          {tab === 'gates' && (
            <>
              {/* Naive vs Reality Electrical Delta Callout */}
              <div
                className="flex items-center justify-between px-2.5 py-1.5 text-[10px]"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line)',
                  borderRadius: '2px',
                }}
              >
                <span className="micro-label">NAIVE → REALITY SPARE DELTA</span>
                <span className="tabular-mono font-semibold" style={{ color: 'var(--ice)' }}>
                  {Math.round(report.naiveSpareKw)} kW → {Math.round(report.realitySpareKw)} kW (
                  {report.realitySpareKw - report.naiveSpareKw >= 0 ? '+' : ''}
                  {Math.round(report.realitySpareKw - report.naiveSpareKw)} kW)
                </span>
              </div>

              {report.gates.map((gate) => {
                const color = statusToColor(gate.status);
                const extraProofs =
                  gate.id === 'G3'
                    ? [...gate.proofs, headlineProofs.capexTaxCrt]
                    : gate.id === 'G4'
                      ? [...gate.proofs, headlineProofs.floodHazard]
                      : gate.proofs;

                return (
                  <div
                    key={gate.id}
                    className="p-2.5"
                    style={{
                      background: 'var(--ground)',
                      border: '1px solid var(--line)',
                      borderLeft: `2px solid ${color}`,
                      borderRadius: '2px',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold" style={{ color: 'var(--ink-hi)' }}>
                        {gate.id} // {gate.name}
                      </span>
                      <span
                        className="tabular-mono px-1.5 py-0 text-[9px] font-bold"
                        style={{
                          border: `1px solid ${color}`,
                          color,
                          borderRadius: '2px',
                        }}
                      >
                        {gate.status}
                      </span>
                    </div>

                    <div className="tabular-mono mt-1 text-[10.5px] font-semibold" style={{ color: 'var(--ink)' }}>
                      {gate.headline}
                    </div>
                    <div className="tabular-mono mt-0.5 text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
                      {gate.detail}
                    </div>

                    {gate.blockers.length > 0 && (
                      <ul className="mt-1.5 list-none space-y-0.5 p-0 text-[9.5px]" style={{ color: 'var(--crimson)' }}>
                        {gate.blockers.map((b, idx) => (
                          <li key={idx} className="tabular-mono">
                            ▪ {b}
                          </li>
                        ))}
                      </ul>
                    )}

                    {gate.warnings.length > 0 && (
                      <ul className="mt-1 list-none space-y-0.5 p-0 text-[9.5px]" style={{ color: 'var(--amber)' }}>
                        {gate.warnings.map((w, idx) => (
                          <li key={idx} className="tabular-mono">
                            ▸ {w}
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* Inline citation proofs for every calculation in this gate (full metric, zero slice truncation) */}
                    <div className="mt-1.5 space-y-1">
                      {extraProofs.map((pr) => (
                        <SourceProofDrawer
                          key={pr.id}
                          proof={pr}
                          triggerLabel={`PROOF: ${pr.metric}`}
                          compact
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {tab === 'cad' && (
            <>
              <BoxElevationSvg report={report} />
              <div className="px-1">
                <SourceProofDrawer
                  proof={report.thermal.aug96Point.proof}
                  triggerLabel="ε-NTU THERMAL PROOF"
                  compact
                />
                <SourceProofDrawer
                  proof={report.thermal.fireUps.proof}
                  triggerLabel={
                    p.jur === 'NYC'
                      ? 'UPS / 1 RCNY § 3616-07 PROOF'
                      : 'UPS / NJ IFC § 1207 PROOF'
                  }
                  compact
                />
                <SourceProofDrawer
                  proof={report.thermal.structural.proof}
                  triggerLabel={
                    p.jur === 'NYC'
                      ? '70 SF SLAB & NYCBC 1607.1 PROOF'
                      : '70 SF SLAB & NJ IBC 1607.1 PROOF'
                  }
                  compact
                />
                <SourceProofDrawer
                  proof={headlineProofs.floodHazard}
                  triggerLabel="FEMA FLOOD WATERLINE PROOF"
                  compact
                />
              </div>

              <AcousticContourSvg report={report} />
              <div className="px-1">
                <SourceProofDrawer
                  proof={report.thermal.acoustic.proof}
                  triggerLabel="HEMISPHERICAL & MAEKAWA 125 Hz PROOF"
                  compact
                />
              </div>
            </>
          )}

          {tab === 'schedule' && report.monteCarlo && (
            <>
              <MonteCarloHistogramSvg
                schedule={report.monteCarlo}
                bidDays={report.stack.bidDays}
              />

              <div
                className="grid grid-cols-3 gap-1.5 p-2 text-center"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line)',
                  borderRadius: '2px',
                }}
              >
                <div>
                  <div className="micro-label">P50 MEDIAN</div>
                  <div className="tabular-mono mt-0.5 text-[13px] font-bold" style={{ color: 'var(--veridian)' }}>
                    {Math.round(report.monteCarlo.p50Days)}d
                  </div>
                </div>
                <div>
                  <div className="micro-label">P90 TARGET</div>
                  <div className="tabular-mono mt-0.5 text-[13px] font-bold" style={{ color: p90Tone }}>
                    {Math.round(report.monteCarlo.p90Days)}d
                  </div>
                </div>
                <div>
                  <div className="micro-label">P99 TAIL</div>
                  <div className="tabular-mono mt-0.5 text-[13px] font-bold" style={{ color: 'var(--crimson)' }}>
                    {Math.round(report.monteCarlo.p99Days)}d
                  </div>
                </div>
              </div>

              <div className="space-y-1 px-1">
                <SourceProofDrawer
                  proof={headlineProofs.p90GoLive}
                  triggerLabel="MONTE CARLO MODEL & SEED PROOF"
                  defaultOpen
                  compact
                />
                <SourceProofDrawer
                  proof={report.permit.proof}
                  triggerLabel={
                    p.jur === 'NYC'
                      ? 'PERMITTING / NYC DOB EPR PROOF'
                      : 'PERMITTING / NJ 20D UCC PROOF'
                  }
                  compact
                />
                <SourceProofDrawer
                  proof={report.electrical.headroom.proof}
                  triggerLabel="NEC 220.87 LOAD STUDY PROOF"
                  compact
                />
              </div>
            </>
          )}

          {tab === 'legal' && (
            <>
              {/* Institutional Project-Finance & Regulatory Counsel Matrix Header Strip */}
              <div
                className="grid grid-cols-2 gap-1.5 p-2 text-[9.5px]"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line-hi)',
                  borderRadius: '2px',
                }}
              >
                <div>
                  <div className="micro-label text-[8.5px]" style={{ color: 'var(--ice)' }}>
                    JURISDICTION &amp; TARIFF
                  </div>
                  <div className="tabular-mono mt-0.5 font-semibold" style={{ color: 'var(--ink-hi)' }}>
                    {p.jur === 'NYC' ? 'NYC / NYISO Zone J' : `NJ / ${formatIsoZone(p.isoZone)}`}
                  </div>
                  <div className="tabular-mono text-[8.5px] normal-case" style={{ color: 'var(--ink-2)' }}>
                    {formatTariffSchedule(report.electrical.tariff.scheduleCode, p.utility)} ·{' '}
                    {antiResale.citation}
                  </div>
                </div>

                <div>
                  <div className="micro-label text-[8.5px]" style={{ color: 'var(--ice)' }}>
                    PERMITTING &amp; ZONING
                  </div>
                  <div
                    className="tabular-mono mt-0.5 font-semibold"
                    style={{
                      color: report.permit.triggersDobEpr ? 'var(--amber)' : 'var(--veridian)',
                    }}
                  >
                    {p.jur === 'NYC'
                      ? report.permit.triggersDobEpr
                        ? 'DOB EPR (+55d)'
                        : 'DOB NOW LME'
                      : 'NJ 20d UCC'}
                  </div>
                  <div className="tabular-mono text-[8.5px] normal-case" style={{ color: 'var(--ink-2)' }}>
                    {p.jur === 'NYC'
                      ? `1 RCNY § 4000-01 · ${p.zoning} (ZR §§ 42-191/12-10) [FIELD CONFIRM]`
                      : `N.J.A.C. 5:23-2.16(a) · ${p.njseaFlag ? 'NJSEA N.J.A.C. 19:4' : `${p.zoning} Municipal`} [FIELD CONFIRM]`}
                  </div>
                </div>

                <div className="col-span-2 pt-1" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="micro-label text-[8.5px]" style={{ color: 'var(--amber)' }}>
                    CAPEX SALES TAX &amp; LARGE-LOAD STATUTORY POSTURE
                  </div>
                  <div className="tabular-mono mt-0.5 text-[9px] leading-snug normal-case" style={{ color: 'var(--ink)' }}>
                    {p.jur === 'NYC'
                      ? `${formatCurrency(report.capexTax.taxUsd, 0)} SUT — N.Y. Tax Law § 1115(a)(37) (<20 MW preserved under S.10642, Dec 23, 2026; TSB-M-00(7)S Internet-DC qualification [ASSUMED IN RUN])`
                      : `${formatCurrency(report.capexTax.taxUsd, 0)} SUT — NJ 6.625% (N.J.S.A. 54:32B-3${p.njUezFlag ? '; $6,625/yr UEZ cap [ASSUMED IN RUN]' : ''}); NJ P.L. 2026, c. 32 / BPU EO26080463 (<100 MW pod exempt; monitor fleet aggregation)`}
                  </div>
                </div>

                <div className="col-span-2 pt-1" style={{ borderTop: '1px solid var(--line)' }}>
                  <div className="micro-label text-[8.5px]" style={{ color: 'var(--ice)' }}>
                    LL97 CARBON POSTURE (1 RCNY § 103-14)
                  </div>
                  <div className="tabular-mono mt-0.5 text-[9px] leading-snug normal-case" style={{ color: 'var(--ink)' }}>
                    {p.jur === 'NJ'
                      ? '$0/yr [STATUTORY EXEMPT — PJM NJ outside NYC Admin. Code § 28-320]'
                      : `${formatLl97Status(report.ll97.statusCode)} · 2024–29 ${formatCurrency(report.ll97.effectiveAnnualCost2024Usd, 0)}/yr · 2030–34 ${formatCurrency(report.ll97.effectiveAnnualCost2030Usd, 0)}/yr · PLUTO DOF GSF proxy for ESPM GFA [MOD] · $35.52/MWh Tier 4 REC · May 1, 2025 Decarb Plan lockout [HOST WARRANTY REQ]`}
                  </div>
                </div>
              </div>

              {/* 8-Clause Project-Finance & Collateral Shield Matrix (LS-01 .. LS-08) */}
              <div className="space-y-2">
                {legalItems.map((item) => {
                  const tone = legalStatusTone(item.status);
                  return (
                    <div
                      key={item.id}
                      className="p-2"
                      style={{
                        background: 'var(--ground)',
                        border: '1px solid var(--line)',
                        borderLeft: `2px solid ${tone}`,
                        borderRadius: '2px',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className="text-[10.5px] font-bold leading-snug"
                          style={{ color: 'var(--ink-hi)' }}
                        >
                          {item.id} // {item.clause}
                        </span>
                        <span
                          className="tabular-mono shrink-0 px-1 py-0 text-[8px] font-bold whitespace-nowrap"
                          style={{
                            border: `1px solid ${tone}`,
                            color: tone,
                            borderRadius: '2px',
                          }}
                        >
                          [{item.status}]
                        </span>
                      </div>

                      <div
                        className="tabular-mono mt-1 text-[9px] font-semibold leading-snug normal-case"
                        style={{ color: 'var(--amber)' }}
                      >
                        {item.statute}
                      </div>

                      <div
                        className="mt-0.5 text-[9.5px] leading-snug normal-case"
                        style={{ color: 'var(--ink)' }}
                      >
                        {item.detail}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Sectoral & Data Sovereignty Reference Matrix (always visible for counsel review) */}
              <div
                className="p-2 text-[9px]"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line)',
                  borderRadius: '2px',
                }}
              >
                <div className="micro-label text-[8.5px]" style={{ color: 'var(--ice)' }}>
                  DATA SOVEREIGNTY &amp; SECTORAL ADDENDA COVERAGE
                </div>
                <div className="mt-1 space-y-0.5 leading-snug normal-case" style={{ color: 'var(--ink-2)' }}>
                  <div>
                    <strong style={{ color: 'var(--ink)' }}>US Regulated:</strong> HIPAA 45 CFR § 164.502(e) BAA · FINRA 4511 / SEC Rule 17a-4 WORM · NYDFS 23 NYCRR Part 500 MFA &amp; 72-hr notice.
                  </div>
                  <div>
                    <strong style={{ color: 'var(--ink)' }}>Cross-Border &amp; EU AI:</strong> US CLOUD Act 18 U.S.C. § 2713 + GDPR Art. 48 (EU subsidiary + customer-exclusive root + HSM CMEK risk-reduction posture) · DORA Reg. (EU) 2022/2554 Art. 30 · EU AI Act Reg. (EU) 2024/1689 &amp; 2026/1744 Art. 25 compute-provider allocation.
                  </div>
                </div>
              </div>

              {/* Expandable primary legal and statutory proofs */}
              <div className="space-y-1 px-1">
                <SourceProofDrawer
                  proof={report.permit.proof}
                  triggerLabel={`PROOF: ${report.permit.proof.metric}`}
                  compact
                />
                <SourceProofDrawer
                  proof={headlineProofs.capexTaxCrt}
                  triggerLabel={`PROOF: ${headlineProofs.capexTaxCrt.metric}`}
                  compact
                />
                <SourceProofDrawer
                  proof={report.ll97.proof}
                  triggerLabel={`PROOF: ${report.ll97.proof.metric}`}
                  compact
                />
                {report.legalShield.proofs.map((pr) => (
                  <SourceProofDrawer
                    key={pr.id}
                    proof={pr}
                    triggerLabel={`PROOF: ${pr.metric}`}
                    compact
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </aside>
  );
});
