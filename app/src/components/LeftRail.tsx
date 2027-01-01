import { memo, type RefObject } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ParcelRecord } from '../engine';
import type {
  AtlasFilters,
  AtlasParcelEval,
  BatterySpecPreset,
  CoolingSpecPreset,
  JurFilter,
  OverlayToggles,
  PodCapacityOption,
  RealityViewMode,
  ShortlistEntry,
  UtilityFilter,
  VerdictFilter,
  WaterfallSummary,
} from '../atlas/atlasModel';
import { formatParcelId } from '../atlas/atlasModel';

export interface LeftRailProps {
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly viewMode: RealityViewMode;
  readonly onViewModeChange: (mode: RealityViewMode) => void;
  readonly filters: AtlasFilters;
  readonly onFiltersChange: (patch: Partial<AtlasFilters>) => void;
  readonly overlays: OverlayToggles;
  readonly onToggleOverlay: (key: keyof OverlayToggles) => void;
  readonly waterfall: WaterfallSummary;
  readonly searchMatches: readonly { readonly parcel: ParcelRecord; readonly evalData: AtlasParcelEval }[];
  readonly shortlist: readonly ShortlistEntry[];
  readonly selectedParcelId: string | null;
  readonly onSelectAndFlyTo: (parcel: ParcelRecord) => void;
  readonly searchInputRef?: RefObject<HTMLInputElement | null>;
}

const POD_CAPS: readonly PodCapacityOption[] = [350, 500, 820, 1000];
const JURS: readonly JurFilter[] = ['ALL', 'NYC', 'NJ'];
const UTILITIES: readonly UtilityFilter[] = ['ALL', 'CONED', 'PSEG', 'RECO', 'JCPL', 'MUNI'];
const VERDICTS: readonly VerdictFilter[] = ['ALL', 'PASS', 'WARN', 'FAIL'];

const COOLING_OPTS: readonly { readonly id: CoolingSpecPreset; readonly label: string }[] = [
  { id: 'dry_1000_w45', label: '1000kW W45' },
  { id: 'dry_600_w45', label: '600kW W45' },
  { id: 'trim_w32', label: 'TRIM W32' },
];

const BATTERY_OPTS: readonly { readonly id: BatterySpecPreset; readonly label: string }[] = [
  { id: 'vrla_68', label: 'VRLA <=68kWh' },
  { id: 'liion_gt1', label: 'LI-ION >1kWh' },
];

const OVERLAY_ITEMS: readonly {
  readonly key: keyof OverlayToggles;
  readonly label: string;
  readonly sub: string;
}[] = [
  { key: 'conedNetworks', label: 'ConEd 89 Nets & 12 NWS', sub: 'LSRV/NWS' },
  { key: 'njUtilities', label: 'NJ Utility Territories', sub: 'PSE&G/RECO' },
  { key: 'floodSfha', label: 'FEMA / NJDEP Flood SFHA', sub: 'AE/VE' },
  { key: 'ixpFiber', label: 'IXP Hubs & Fiber Arcs', sub: '6 SMF-28' },
  { key: 'hudsonSeam', label: 'Hudson ISO Seam', sub: 'PJM↔NYISO' },
];

function SegButton({
  active,
  label,
  onClick,
  tone,
}: {
  readonly active: boolean;
  readonly label: string;
  readonly onClick: () => void;
  readonly tone?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="tabular-mono flex-1 px-1 py-1 text-[9px] font-semibold whitespace-nowrap transition-colors"
      style={{
        background: active ? 'var(--elevated)' : 'var(--ground)',
        color: active ? (tone ?? 'var(--ink-hi)') : 'var(--ink-2)',
        border: active ? `1px solid ${tone ?? 'var(--ice)'}` : '1px solid var(--line)',
        cursor: 'pointer',
      }}
    >
      {label}
    </button>
  );
}

export const LeftRail = memo(function LeftRail({
  collapsed,
  onToggleCollapse,
  viewMode,
  onViewModeChange,
  filters,
  onFiltersChange,
  overlays,
  onToggleOverlay,
  waterfall,
  searchMatches,
  shortlist,
  selectedParcelId,
  onSelectAndFlyTo,
  searchInputRef,
}: LeftRailProps) {
  if (collapsed) {
    return (
      <aside
        className="flex h-full w-[40px] shrink-0 flex-col items-center py-2.5 gap-3"
        style={{
          background: 'var(--panel)',
          borderRight: '1px solid var(--line)',
        }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand operational filter rail"
          title="Expand Filters"
          className="flex h-7 w-7 items-center justify-center"
          style={{
            background: 'var(--elevated)',
            border: '1px solid var(--line-hi)',
            color: 'var(--ink)',
            cursor: 'pointer',
          }}
        >
          <ChevronRight size={14} strokeWidth={1.5} />
        </button>
        <SlidersHorizontal size={14} strokeWidth={1.5} style={{ color: 'var(--ink-3)' }} />
        <Layers size={14} strokeWidth={1.5} style={{ color: 'var(--ink-3)' }} />
      </aside>
    );
  }

  return (
    <aside
      className="atlas-left-rail flex h-full shrink-0 flex-col overflow-hidden"
      style={{
        background: 'var(--panel)',
        borderRight: '1px solid var(--line)',
      }}
    >
      {/* Rail Header */}
      <div
        className="flex h-[34px] shrink-0 items-center justify-between px-2.5"
        style={{
          background: 'var(--band)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <span className="micro-label" style={{ color: 'var(--ink-2)' }}>
          CORRIDOR CONTROLS
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse operational filter rail"
          className="inline-flex h-5 w-5 items-center justify-center"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--line)',
            color: 'var(--ink-2)',
            cursor: 'pointer',
          }}
        >
          <ChevronLeft size={12} strokeWidth={1.5} />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 space-y-2 overflow-y-auto overflow-x-hidden p-2">
        {/* 1. CAPACITY BASIS BINARY TOGGLE */}
        <section
          className="p-1.5"
          style={{
            background: 'var(--ground)',
            border: '1px solid var(--line-hi)',
            borderRadius: '2px',
          }}
        >
          <div className="mb-1 flex items-center justify-between">
            <span className="micro-label text-[9.5px]" style={{ color: 'var(--ice)' }}>
              CAPACITY BASIS
            </span>
            <span className="tabular-mono text-[9px] font-semibold" style={{ color: 'var(--crimson)' }}>
              -{waterfall.paperMwEliminatedPct.toFixed(0)}% PAPER MW
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              aria-pressed={viewMode === 'naive'}
              onClick={() => onViewModeChange('naive')}
              className="tabular-mono py-1 text-[9.5px] font-bold tracking-[0.04em] transition-colors"
              style={{
                background: viewMode === 'naive' ? 'var(--elevated)' : 'var(--band)',
                color: viewMode === 'naive' ? 'var(--ice)' : 'var(--ink-3)',
                border: viewMode === 'naive' ? '1px solid var(--ice)' : '1px solid var(--line)',
                cursor: 'pointer',
              }}
            >
              NAIVE 4 W/SF
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'reality'}
              onClick={() => onViewModeChange('reality')}
              className="tabular-mono py-1 text-[9.5px] font-bold tracking-[0.04em] transition-colors"
              style={{
                background: viewMode === 'reality' ? 'var(--elevated)' : 'var(--band)',
                color: viewMode === 'reality' ? 'var(--veridian)' : 'var(--ink-3)',
                border: viewMode === 'reality' ? '1px solid var(--veridian)' : '1px solid var(--line)',
                cursor: 'pointer',
              }}
            >
              6-GATE REALITY
            </button>
          </div>

          <div className="tabular-mono mt-1 flex items-center justify-between text-[9px]">
            <span style={{ color: 'var(--ink-2)' }}>
              NAIVE: <strong style={{ color: 'var(--ice)' }}>{waterfall.naivePassCount.toLocaleString('en-US')}</strong>
            </span>
            <span style={{ color: 'var(--ink-3)' }}>→</span>
            <span style={{ color: 'var(--ink-2)' }}>
              CLEARED: <strong style={{ color: 'var(--veridian)' }}>{waterfall.passCount.toLocaleString('en-US')}</strong>
            </span>
          </div>
        </section>

        {/* 2. INSTANT PARCEL SEARCH */}
        <section>
          <div className="micro-label mb-0.5 text-[9.5px]">SEARCH ADDRESS / BBL / PAMS / NET</div>
          <div
            className="flex items-center gap-1.5 px-2 py-1"
            style={{
              background: 'var(--ground)',
              border: '1px solid var(--line-hi)',
              borderRadius: '2px',
            }}
          >
            <Search size={11} strokeWidth={1.5} style={{ color: 'var(--ink-3)', flexShrink: 0 }} />
            <input
              ref={searchInputRef}
              type="text"
              value={filters.searchQuery}
              onChange={(e) => onFiltersChange({ searchQuery: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.blur();
                }
              }}
              placeholder="Address, BBL, PIN, net... [/]"
              aria-label="Search corridor parcels by address, BBL, PAMS PIN, or network"
              className="tabular-mono w-full bg-transparent text-[10px] outline-none"
              style={{ color: 'var(--ink-hi)', border: 'none' }}
            />
            {filters.searchQuery && (
              <button
                type="button"
                onClick={() => onFiltersChange({ searchQuery: '' })}
                aria-label="Clear search"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--ink-3)',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                <X size={11} strokeWidth={1.5} />
              </button>
            )}
          </div>

          {filters.searchQuery.trim().length > 0 && (
            <div
              className="mt-1 max-h-[150px] overflow-y-auto"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line-hi)',
              }}
            >
              {searchMatches.length === 0 ? (
                <div className="tabular-mono px-2 py-2 text-[10px]" style={{ color: 'var(--ink-3)' }}>
                  0 corridor parcels match query.
                </div>
              ) : (
                searchMatches.slice(0, 12).map(({ parcel, evalData }) => {
                  const color =
                    evalData.verdict === 'PASS'
                      ? 'var(--veridian)'
                      : evalData.verdict === 'WARN'
                        ? 'var(--amber)'
                        : 'var(--crimson)';
                  return (
                    <button
                      key={parcel.id}
                      type="button"
                      onClick={() => onSelectAndFlyTo(parcel)}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left transition-colors"
                      style={{
                        background:
                          selectedParcelId === parcel.id ? 'var(--elevated)' : 'transparent',
                        border: 'none',
                        borderBottom: '1px solid var(--line)',
                        cursor: 'pointer',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[10px] font-semibold" style={{ color: 'var(--ink-hi)' }}>
                          {parcel.addr}
                        </div>
                        <div className="tabular-mono truncate text-[9px]" style={{ color: 'var(--ink-3)' }}>
                          {formatParcelId(parcel)} · {parcel.submarket} · {parcel.conedNet ?? parcel.utility}
                        </div>
                      </div>
                      <span className="tabular-mono shrink-0 text-[9px] font-bold" style={{ color }}>
                        {evalData.verdict}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </section>

        {/* 3. ENGINEERING & CORRIDOR FILTERS */}
        <section className="space-y-1.5">
          <div>
            <div className="micro-label mb-0.5 text-[9.5px]">POD IT CAPACITY (kW)</div>
            <div className="flex gap-1">
              {POD_CAPS.map((kw) => (
                <SegButton
                  key={kw}
                  active={filters.podItKw === kw}
                  label={kw === 1000 ? '1MW' : `${kw}`}
                  onClick={() => onFiltersChange({ podItKw: kw })}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-0.5 text-[9.5px]">JURISDICTION</div>
            <div className="flex gap-1">
              {JURS.map((j) => (
                <SegButton
                  key={j}
                  active={filters.jur === j}
                  label={j === 'ALL' ? 'ALL' : j === 'NYC' ? 'NYC (NYISO)' : 'NJ (PJM)'}
                  onClick={() => onFiltersChange({ jur: j })}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-0.5 text-[9.5px]">UTILITY TERRITORY</div>
            <div className="grid grid-cols-3 gap-1">
              {UTILITIES.map((u) => (
                <SegButton
                  key={u}
                  active={filters.utility === u}
                  label={u}
                  onClick={() => onFiltersChange({ utility: u })}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-0.5 text-[9.5px]">6-GATE VERDICT</div>
            <div className="flex gap-1">
              {VERDICTS.map((v) => (
                <SegButton
                  key={v}
                  active={filters.verdict === v}
                  label={v}
                  tone={
                    v === 'PASS'
                      ? 'var(--veridian)'
                      : v === 'WARN'
                        ? 'var(--amber)'
                        : v === 'FAIL'
                          ? 'var(--crimson)'
                          : undefined
                  }
                  onClick={() => onFiltersChange({ verdict: v })}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-0.5 text-[9.5px]">COOLING ARCHITECTURE</div>
            <div className="grid grid-cols-3 gap-1">
              {COOLING_OPTS.map((opt) => (
                <SegButton
                  key={opt.id}
                  active={filters.coolingPreset === opt.id}
                  label={opt.label}
                  onClick={() => onFiltersChange({ coolingPreset: opt.id })}
                />
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-0.5 text-[9.5px]">UPS / BATTERY CHEMISTRY</div>
            <div className="flex gap-1">
              {BATTERY_OPTS.map((opt) => (
                <SegButton
                  key={opt.id}
                  active={filters.batteryPreset === opt.id}
                  label={opt.label}
                  tone={opt.id === 'liion_gt1' ? 'var(--crimson)' : 'var(--veridian)'}
                  onClick={() => onFiltersChange({ batteryPreset: opt.id })}
                />
              ))}
            </div>
          </div>
        </section>

        {/* 4. SPATIAL OVERLAY TOGGLES */}
        <section className="pt-1.5" style={{ borderTop: '1px solid var(--line)' }}>
          <div className="micro-label mb-1 text-[9.5px]">SPATIAL OVERLAYS</div>
          <div className="space-y-0.5">
            {OVERLAY_ITEMS.map((item) => {
              const checked = overlays[item.key];
              return (
                <label
                  key={item.key}
                  title={`${item.label} (${item.sub})`}
                  className="flex cursor-pointer items-center justify-between gap-1.5 px-1.5 py-0.5 transition-colors"
                  style={{
                    background: checked ? 'var(--elevated)' : 'var(--ground)',
                    border: checked ? '1px solid var(--line-hi)' : '1px solid var(--line)',
                    borderRadius: '2px',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[9.5px] font-semibold" style={{ color: 'var(--ink)' }}>
                      {item.label}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="tabular-mono hidden text-[8px] xl:inline" style={{ color: 'var(--ink-3)' }}>
                      {item.sub}
                    </span>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleOverlay(item.key)}
                      className="arch-checkbox"
                    />
                  </div>
                </label>
              );
            })}
          </div>
        </section>

        {/* 5. HIGH-SIGNAL SHORTLIST (NYC <25K LL97-EXEMPT & NJ CLASS 4B) */}
        <section className="pt-1.5" style={{ borderTop: '1px solid var(--line)' }}>
          <div className="mb-1 flex items-center justify-between">
            <span className="micro-label text-[9.5px]" style={{ color: 'var(--veridian)' }}>
              HIGH-SIGNAL SHORTLIST
            </span>
            <span className="tabular-mono text-[9px]" style={{ color: 'var(--ink-3)' }}>
              {shortlist.length} SITES
            </span>
          </div>

          <div className="space-y-1">
            {shortlist.map(({ parcel, evalData, tag }) => {
              const isSelected = parcel.id === selectedParcelId;
              const verdictColor =
                evalData.verdict === 'PASS'
                  ? 'var(--veridian)'
                  : evalData.verdict === 'WARN'
                    ? 'var(--amber)'
                    : 'var(--crimson)';
              return (
                <button
                  key={parcel.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectAndFlyTo(parcel)}
                  className="w-full px-2 py-1 text-left transition-colors"
                  style={{
                    background: isSelected ? 'var(--elevated)' : 'var(--ground)',
                    border: isSelected ? '1px solid var(--ice)' : '1px solid var(--line)',
                    borderRadius: '2px',
                    cursor: 'pointer',
                  }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[10px] font-semibold" style={{ color: 'var(--ink-hi)' }}>
                      {parcel.addr}
                    </span>
                    <span
                      className="tabular-mono shrink-0 px-1 text-[8.5px] font-bold"
                      style={{
                        border: `1px solid ${tag === 'NYC <25K' ? 'var(--ice)' : 'var(--veridian)'}`,
                        color: tag === 'NYC <25K' ? 'var(--ice)' : 'var(--veridian)',
                      }}
                    >
                      {tag}
                    </span>
                  </div>
                  <div className="tabular-mono mt-0.5 flex items-center justify-between text-[9px]" style={{ color: 'var(--ink-2)' }}>
                    <span>
                      {parcel.submarket} · {Math.round(evalData.realitySpareKw)} kW
                    </span>
                    <span>
                      ${evalData.allInUsdKwh.toFixed(3)} ·{' '}
                      <strong style={{ color: verdictColor }}>{evalData.verdict}</strong>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
});
