import { memo, useMemo, useState, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, Search, X } from 'lucide-react';
import {
  computeThermalEnvelope,
  CUSTOMER_RFPS,
  evaluateStructuralSlab,
  formatDeratePct,
  RFP_LIST,
  type CoolingTopology,
  type ElectricalTapTopology,
  type Ll97Strategy,
  type OccupancyContract,
  type ParcelRecord,
  type PodStackConfig,
  type PowerBillingStructure,
  type RfpId,
  type SimResult,
  type UpsArchitecture,
} from '../engine';
import { formatParcelId, matchesParcelSearch } from '../atlas/atlasModel';
import { BidCurveSvg } from './svg/BidCurveSvg';

export interface SimulatorLeftRailProps {
  readonly collapsed: boolean;
  readonly onToggleCollapse: () => void;
  readonly rfpId: RfpId;
  readonly onSelectRfp: (rfpId: RfpId) => void;
  readonly stack: PodStackConfig;
  readonly onPatchStack: (patch: Partial<PodStackConfig>) => void;
  readonly selectedParcel: ParcelRecord | null;
  readonly parcels: readonly ParcelRecord[];
  readonly simResult: SimResult | null;
  readonly onSelectParcel: (parcel: ParcelRecord) => void;
  readonly onJumpScenario: (scenario: 'trap' | 'nyc_exempt' | 'nj4b' | 'optimal') => void;
  readonly searchInputRef?: RefObject<HTMLInputElement | null>;
}

const UPS_OPTIONS: readonly {
  readonly id: UpsArchitecture;
  readonly kwh: number;
  readonly label: string;
  readonly trap?: boolean;
}[] = [
  { id: 'vrla_65kwh', kwh: 66.8, label: 'VRLA <=68kWh' },
  { id: 'liion_bess', kwh: 51.1, label: 'LI-ION >1kWh', trap: true },
  { id: 'flywheel', kwh: 0, label: 'FLYWHEEL 0kWh' },
];

export const SimulatorLeftRail = memo(function SimulatorLeftRail({
  collapsed,
  onToggleCollapse,
  rfpId,
  onSelectRfp,
  stack,
  onPatchStack,
  selectedParcel,
  parcels,
  simResult,
  onSelectParcel,
  onJumpScenario,
  searchInputRef,
}: SimulatorLeftRailProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);

  const rfp = CUSTOMER_RFPS[rfpId];
  const activeJur = selectedParcel?.jur ?? 'NYC';
  const boxCount = rfp.boxCount ?? Math.max(1, Math.ceil(rfp.podItKw / 500));

  const coolingOptions = useMemo(() => {
    const env1000 = computeThermalEnvelope({
      podItKw: rfp.podItKw,
      boxCount,
      cooling: 'dry_yard_1000',
      itClass: 'W45',
      fwsGlycolPct: stack.fwsGlycolPct,
      jur: activeJur,
    });
    const env600 = computeThermalEnvelope({
      podItKw: rfp.podItKw,
      boxCount,
      cooling: 'dry_yard_600',
      itClass: 'W45',
      fwsGlycolPct: stack.fwsGlycolPct,
      jur: activeJur,
    });
    const envAdia = computeThermalEnvelope({
      podItKw: rfp.podItKw,
      boxCount,
      cooling: 'adiabatic_600',
      itClass: 'W45',
      fwsGlycolPct: stack.fwsGlycolPct,
      jur: activeJur,
    });
    const roofSlab = evaluateStructuralSlab({
      podItKw: rfp.podItKw / boxCount,
      boxCount,
      jur: activeJur,
      floorLevel: 0,
      roofMountedCooler: true,
    });

    return [
      {
        id: 'dry_yard_1000' as CoolingTopology,
        label: `DRY ${1000 * boxCount}kW W45`,
        sub: `${Math.round(env1000.aug96Point.fanSpeedRatio * 100)}% RPM · ${formatDeratePct(env1000.aug96Point.deratePct)} Aug`,
        trap: false,
      },
      {
        id: 'dry_yard_600' as CoolingTopology,
        label: `DRY ${600 * boxCount}kW W45`,
        sub: `${Math.round(env600.aug96Point.fanSpeedRatio * 100)}% RPM · ${formatDeratePct(env600.aug96Point.deratePct)} Aug`,
        trap: false,
      },
      {
        id: 'adiabatic_600' as CoolingTopology,
        label: `ADIABATIC ${600 * boxCount}kW`,
        sub: `+8d · ${formatDeratePct(envAdia.aug96Point.deratePct)} Aug`,
        trap: false,
      },
      {
        id: 'dry_roof_1000' as CoolingTopology,
        label: 'ROOF DUNNAGE',
        sub: `+${roofSlab.scheduleDaysAdded}d PE · Parapet`,
        trap: false,
      },
      {
        id: 'evap_tower' as CoolingTopology,
        label: 'EVAP TOWER (LL77)',
        sub: activeJur === 'NJ' ? '+12d · $14k/yr Water' : 'NYC LL159 Trap',
        trap: true,
      },
    ] as const;
  }, [rfp.podItKw, boxCount, stack.fwsGlycolPct, activeJur]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: ParcelRecord[] = [];
    for (let i = 0; i < parcels.length && out.length < 14; i++) {
      const p = parcels[i];
      if (p && matchesParcelSearch(p, q)) {
        out.push(p);
      }
    }
    return out;
  }, [parcels, searchQuery]);

  if (collapsed) {
    return (
      <aside
        className="flex h-full w-[40px] shrink-0 flex-col items-center gap-2 py-2.5"
        style={{
          background: 'var(--panel)',
          borderRight: '1px solid var(--line)',
        }}
      >
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand simulator configurator rail"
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
      </aside>
    );
  }

  return (
    <aside
      className="sim-left-rail flex h-full shrink-0 flex-col overflow-hidden"
      style={{
        background: 'var(--panel)',
        borderRight: '1px solid var(--line)',
      }}
    >
      {/* Header */}
      <div
        className="flex h-[34px] shrink-0 items-center justify-between px-2.5"
        style={{
          background: 'var(--band)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <span className="micro-label" style={{ color: 'var(--ice)' }}>
          02 // DEPLOYMENT STACK CONFIG
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse simulator configurator rail"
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

      {/* Scrollable Controls Body */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden">
        {/* 1. CUSTOMER RFP SELECTOR */}
        <section className="p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="micro-label mb-1.5">1. CUSTOMER RFP MANDATE</div>
          <div className="grid grid-cols-2 gap-1">
            {RFP_LIST.map((item) => {
              const active = item.id === rfpId;
              const shortTag =
                item.id === 'RFP-01'
                  ? 'QUANT 350kW'
                  : item.id === 'RFP-02'
                    ? 'MED HIPAA 400kW'
                    : item.id === 'RFP-03'
                      ? 'VIDEO 820kW'
                      : 'FINTECH EU 450kW';
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectRfp(item.id)}
                  className="tabular-mono px-1.5 py-1 text-left text-[9.5px] transition-colors"
                  style={{
                    background: active ? 'var(--elevated)' : 'var(--ground)',
                    border: active ? '1px solid var(--ice)' : '1px solid var(--line)',
                    color: active ? 'var(--ink-hi)' : 'var(--ink-2)',
                    cursor: 'pointer',
                  }}
                >
                  <div className="font-bold">{item.id}</div>
                  <div className="truncate text-[8.5px]" style={{ color: active ? 'var(--ice)' : 'var(--ink-3)' }}>
                    {shortTag}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active RFP Spec Card */}
          <div
            className="mt-2 p-2 text-[9.5px]"
            style={{
              background: 'var(--ground)',
              border: '1px solid var(--line)',
              borderRadius: '2px',
            }}
          >
            <div className="font-semibold leading-snug" style={{ color: 'var(--ink-hi)' }}>
              {rfp.name}
            </div>
            <div className="tabular-mono mt-1.5 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[9px]">
              <span style={{ color: 'var(--ink-2)' }}>
                LOAD: <strong style={{ color: 'var(--ink-hi)' }}>{rfp.podItKw} kW</strong> ({rfp.boxCount}×)
              </span>
              <span style={{ color: 'var(--ink-2)' }}>
                RTT CAP: <strong style={{ color: 'var(--ice)' }}>&le;{rfp.maxLatencyMs.toFixed(1)} ms</strong>
              </span>
              <span style={{ color: 'var(--ink-2)' }}>
                PWR CAP: <strong style={{ color: 'var(--ink-hi)' }}>&le;${rfp.maxAllInPowerUsdKwh.toFixed(3)}</strong>
              </span>
              <span style={{ color: 'var(--ink-2)' }}>
                TARGET: <strong style={{ color: 'var(--amber)' }}>{rfp.targetLiveDays}d</strong> (-${rfp.ldPerDayUsd / 1000}k/d)
              </span>
              <span style={{ color: 'var(--ink-2)' }}>
                REV: <strong style={{ color: 'var(--veridian)' }}>${rfp.revenuePerKwMoUsd}/kW-m</strong>
              </span>
              <span style={{ color: 'var(--ink-2)' }}>
                CAPEX: <strong style={{ color: 'var(--ink-hi)' }}>${(rfp.gpuCapexUsd / 1e6).toFixed(1)}M</strong>
              </span>
            </div>
            {rfp.complianceRegimes.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {rfp.complianceRegimes.map((reg) => {
                  const shortRegLabel =
                    reg === 'FINRA_SEC'
                      ? 'FINRA / SEC'
                      : reg === 'NYDFS_500'
                        ? 'NYDFS PART 500'
                        : reg === 'GDPR_CLOUD_ACT'
                          ? 'GDPR / CLOUD ACT'
                          : reg === 'EU_AI_ACT'
                            ? 'EU AI ACT'
                            : reg;
                  return (
                    <span
                      key={reg}
                      className="tabular-mono px-1 py-0 text-[8px] font-semibold"
                      style={{
                        border: '1px solid var(--amber)',
                        color: 'var(--amber)',
                        borderRadius: '2px',
                      }}
                    >
                      {shortRegLabel}
                    </span>
                  );
                })}
                {rfp.requiresZoneX && (
                  <span
                    className="tabular-mono px-1 py-0 text-[8px] font-semibold"
                    style={{
                      border: '1px solid var(--crimson)',
                      color: 'var(--crimson)',
                      borderRadius: '2px',
                    }}
                  >
                    ZONE X REQ
                  </span>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 2. TARGET PARCEL SELECTOR + SCENARIO JUMPERS */}
        <section className="p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div className="mb-1 flex items-center justify-between">
            <span className="micro-label">2. TARGET PARCEL (OR CLICK MAP)</span>
            {selectedParcel && (
              <span
                className="tabular-mono text-[8.5px] font-semibold"
                style={{ color: selectedParcel.jur === 'NJ' ? 'var(--veridian)' : 'var(--ice)' }}
              >
                {selectedParcel.jur} · {selectedParcel.utility}
              </span>
            )}
          </div>

          {selectedParcel && (
            <div
              className="mb-1.5 px-2 py-1.5 text-[9.5px]"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line-hi)',
                borderRadius: '2px',
              }}
            >
              <div className="truncate font-semibold" style={{ color: 'var(--ink-hi)' }}>
                {selectedParcel.addr}
              </div>
              <div className="tabular-mono mt-0.5 truncate text-[8.5px]" style={{ color: 'var(--ink-2)' }}>
                {selectedParcel.jur === 'NYC' ? 'BBL' : 'PIN'}{' '}
                {selectedParcel.jur === 'NYC'
                  ? formatParcelId(selectedParcel)
                  : selectedParcel.id.replace(/_/g, '-')}{' '}
                · {selectedParcel.submarket} · {selectedParcel.bldgSf.toLocaleString('en-US')} sf
                {selectedParcel.sfha ? ` · FEMA ${selectedParcel.floodZone}` : ''}
              </div>
            </div>
          )}

          {/* Quick-Jump Scenario Buttons */}
          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => onJumpScenario('trap')}
              className="tabular-mono px-1.5 py-1 text-[8.5px] font-semibold"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--crimson)',
                color: 'var(--crimson)',
                cursor: 'pointer',
              }}
            >
              TRAP SITE
            </button>
            <button
              type="button"
              onClick={() => onJumpScenario('nyc_exempt')}
              className="tabular-mono px-1 py-1 text-[8px] font-semibold whitespace-nowrap"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--ice)',
                color: 'var(--ice)',
                cursor: 'pointer',
              }}
            >
              NYC &lt;25K SF (LL97 EXEMPT)
            </button>
            <button
              type="button"
              onClick={() => onJumpScenario('nj4b')}
              className="tabular-mono px-1.5 py-1 text-[8.5px] font-semibold"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line-hi)',
                color: 'var(--ink)',
                cursor: 'pointer',
              }}
            >
              NJ CLASS 4B
            </button>
            <button
              type="button"
              onClick={() => onJumpScenario('optimal')}
              className="tabular-mono px-1.5 py-1 text-[8.5px] font-semibold"
              style={{
                background: 'var(--elevated)',
                border: '1px solid var(--veridian)',
                color: 'var(--veridian)',
                cursor: 'pointer',
              }}
            >
              LOAD OPTIMAL WINNER
            </button>
          </div>

          {/* Instant Parcel Search */}
          <div className="relative mt-1.5">
            <Search
              size={11}
              strokeWidth={1.5}
              style={{
                position: 'absolute',
                left: '7px',
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--ink-3)',
                pointerEvents: 'none',
              }}
            />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 160)}
              onChange={(e) => {
                if (searchQuery === '' && e.target.value === '/') return;
                setSearchQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setSearchFocused(false);
                  e.currentTarget.blur();
                }
              }}
              placeholder="Search BBL, address, muni... [/]"
              aria-label="Search simulator target parcel"
              className="tabular-mono w-full py-1 pr-6 pl-6 text-[10px]"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line-hi)',
                color: 'var(--ink-hi)',
              }}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear simulator parcel search"
                style={{
                  position: 'absolute',
                  right: '5px',
                  top: '50%',
                  transform: 'translateY(-50%)',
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

            {searchFocused && searchMatches.length > 0 && (
              <div
                className="absolute right-0 left-0 z-30 mt-1 max-h-[180px] overflow-y-auto"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--ice)',
                  borderRadius: '2px',
                }}
              >
                {searchMatches.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectParcel(p);
                      setSearchQuery('');
                      setSearchFocused(false);
                    }}
                    className="block w-full px-2 py-1 text-left text-[9.5px]"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      borderBottom: '1px solid var(--line)',
                      color: 'var(--ink)',
                      cursor: 'pointer',
                    }}
                  >
                    <div className="truncate font-semibold" style={{ color: 'var(--ink-hi)' }}>
                      {p.addr}
                    </div>
                    <div className="tabular-mono text-[8.5px]" style={{ color: 'var(--ink-2)' }}>
                      {p.jur} · {p.submarket} · {p.utility} · {p.bldgSf.toLocaleString('en-US')} sf
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* 3. PHYSICAL STACK: COOLING & UPS / FIRE CHEMISTRY */}
        <section className="space-y-2 p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div>
            <div className="micro-label mb-1">3. COOLING ARCHITECTURE</div>
            <div className="grid grid-cols-1 gap-1">
              {coolingOptions.map((opt) => {
                const active = stack.cooling === opt.id;
                const borderCol = active
                  ? opt.trap
                    ? 'var(--crimson)'
                    : 'var(--ice)'
                  : 'var(--line)';
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPatchStack({ cooling: opt.id, itClass: 'W45' })}
                    className="tabular-mono flex items-center justify-between px-2 py-1 text-[9.5px]"
                    style={{
                      background: active ? 'var(--elevated)' : 'var(--ground)',
                      border: `1px solid ${borderCol}`,
                      color: active
                        ? opt.trap
                          ? 'var(--crimson)'
                          : 'var(--ink-hi)'
                        : 'var(--ink-2)',
                      cursor: 'pointer',
                    }}
                  >
                    <span className="font-semibold">{opt.label}</span>
                    <span className="text-[8.5px]" style={{ color: opt.trap ? 'var(--amber)' : 'var(--ink-3)' }}>
                      {opt.sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="micro-label mb-1">
              UPS / FIRE CHEMISTRY ({activeJur === 'NYC' ? '1 RCNY § 3616-07' : 'NJ IFC § 1207'})
            </div>
            <div className="grid grid-cols-3 gap-1">
              {UPS_OPTIONS.map((opt) => {
                const active = stack.ups === opt.id;
                const borderCol = active
                  ? opt.trap
                    ? 'var(--crimson)'
                    : 'var(--ice)'
                  : 'var(--line)';
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPatchStack({ ups: opt.id, upsKwh: opt.kwh })}
                    className="tabular-mono px-1 py-1 text-[8.5px] font-semibold"
                    style={{
                      background: active ? 'var(--elevated)' : 'var(--ground)',
                      border: `1px solid ${borderCol}`,
                      color: active
                        ? opt.trap
                          ? 'var(--crimson)'
                          : 'var(--ink-hi)'
                        : 'var(--ink-2)',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 4. ELECTRICAL TAP, LEGAL SHIELD, LL97 & POWER BILLING */}
        <section className="space-y-2 p-2.5" style={{ borderBottom: '1px solid var(--line)' }}>
          <div>
            <div className="micro-label mb-1">
              4. ELECTRICAL TAP (
              <span className="normal-case">
                {selectedParcel?.jur === 'NJ' ? 'N.J.A.C. 5:23-2.16(a)' : '1 RCNY § 4000-01'}
              </span>
              )
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { id: 'downstream_2nd_ocpd', label: 'DOWNSTREAM (3RD-TIER)', trap: false },
                  { id: 'upstream_2nd_ocpd', label: '2ND-LEVEL OCPD (EPR)', trap: true },
                ] as readonly { id: ElectricalTapTopology; label: string; trap: boolean }[]
              ).map((opt) => {
                const active = stack.tapTopology === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPatchStack({ tapTopology: opt.id })}
                    className="tabular-mono px-1.5 py-1 text-[8.5px] font-semibold"
                    style={{
                      background: active ? 'var(--elevated)' : 'var(--ground)',
                      border: `1px solid ${active ? (opt.trap ? 'var(--amber)' : 'var(--ice)') : 'var(--line)'}`,
                      color: active ? (opt.trap ? 'var(--amber)' : 'var(--ink-hi)') : 'var(--ink-2)',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="micro-label mb-1">CONTRACT INSTRUMENT</div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'non_exclusive_license', label: 'NON-EXCL LIC', trap: false },
                  { id: 'sublease', label: 'SUBLEASE +14d', trap: false },
                  { id: 'irrevocable_exclusive_license', label: 'IRREVOC TRAP', trap: true },
                ] as readonly { id: OccupancyContract; label: string; trap: boolean }[]
              ).map((opt) => {
                const active = stack.occupancy === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPatchStack({ occupancy: opt.id })}
                    className="tabular-mono px-1 py-1 text-[8.5px] font-semibold"
                    style={{
                      background: active ? 'var(--elevated)' : 'var(--ground)',
                      border: `1px solid ${active ? (opt.trap ? 'var(--amber)' : 'var(--ice)') : 'var(--line)'}`,
                      color: active ? (opt.trap ? 'var(--amber)' : 'var(--ink-hi)') : 'var(--ink-2)',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="micro-label mb-1">SECURITY & ACOUSTIC SHIELD</div>
            <div className="space-y-1">
              {(
                [
                  {
                    key: 'lienWaiverUcc1' as const,
                    label: 'Lien & Distraint Waiver + UCC-1',
                    sub:
                      selectedParcel?.jur === 'NYC'
                        ? 'N.Y. U.C.C. §§ 9-505 & 9-334'
                        : 'N.J.S.A. §§ 2A:44-166 & 2A:33-1',
                    checked: stack.lienWaiverUcc1,
                    tag: '+3d',
                  },
                  {
                    key: 'snda' as const,
                    label: 'Tri-Party Lender SNDA',
                    sub:
                      selectedParcel?.jur === 'NJ'
                        ? 'N.J.S.A. 2A:50-1 et seq.'
                        : 'NY RPAPL § 1311',
                    checked: stack.snda,
                    tag: '+9d',
                  },
                  {
                    key: 'acousticPkg' as const,
                    label: 'Discharge Silencer Pkg (-7 dB)',
                    sub: undefined,
                    checked: stack.acousticPkg,
                    tag: `+$${28 * (rfp.boxCount ?? Math.max(1, Math.ceil(rfp.podItKw / 500)))}k`,
                  },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="tabular-mono flex cursor-pointer items-center justify-between gap-2 px-2 py-1 text-[9px]"
                  style={{
                    background: 'var(--ground)',
                    border: `1px solid ${item.checked ? 'var(--veridian)' : 'var(--line)'}`,
                    color: item.checked ? 'var(--ink-hi)' : 'var(--ink-2)',
                    borderRadius: '2px',
                  }}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={item.checked}
                      onChange={(e) => onPatchStack({ [item.key]: e.target.checked })}
                      className="arch-checkbox arch-checkbox-veridian"
                    />
                    <span className="min-w-0">
                      <span className="block leading-tight">{item.label}</span>
                      {item.sub && (
                        <span
                          className="block text-[8px] leading-tight normal-case"
                          style={{ color: 'var(--ink-3)' }}
                        >
                          {item.sub}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="shrink-0 text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
                    {item.tag}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-1">
              {selectedParcel?.jur === 'NJ'
                ? 'CARBON STRATEGY (NJ EXEMPT · $0 LL97)'
                : 'LL97 COMPLIANCE STRATEGY (1 RCNY § 103-14)'}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  {
                    key: 'tier4',
                    label: 'TIER 4 RECs ($35.52)',
                    active: stack.ll97Strategy === 'tier4_rec' && !stack.ownerHasDecarbPlan,
                    patch: { ll97Strategy: 'tier4_rec' as Ll97Strategy, ownerHasDecarbPlan: false },
                    trap: false,
                  },
                  {
                    key: 'indemnity',
                    label: 'BASELINE PENALTY',
                    active: stack.ll97Strategy === 'antemyth_indemnity' && !stack.ownerHasDecarbPlan,
                    patch: { ll97Strategy: 'antemyth_indemnity' as Ll97Strategy, ownerHasDecarbPlan: false },
                    trap: false,
                  },
                  {
                    key: 'unshielded',
                    label: 'UNSHIELDED (HOST)',
                    active: stack.ll97Strategy === 'unshielded' && !stack.ownerHasDecarbPlan,
                    patch: { ll97Strategy: 'unshielded' as Ll97Strategy, ownerHasDecarbPlan: false },
                    trap: true,
                  },
                  {
                    key: 'decarb',
                    label: 'MAY 1 DECARB LOCKOUT',
                    active: Boolean(stack.ownerHasDecarbPlan),
                    patch: { ll97Strategy: 'tier4_rec' as Ll97Strategy, ownerHasDecarbPlan: true },
                    trap: true,
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={opt.active}
                  onClick={() => onPatchStack(opt.patch)}
                  className="tabular-mono px-1.5 py-1 text-[8.5px] font-semibold"
                  style={{
                    background: opt.active ? 'var(--elevated)' : 'var(--ground)',
                    border: `1px solid ${opt.active ? (opt.trap ? 'var(--crimson)' : 'var(--ice)') : 'var(--line)'}`,
                    color: opt.active ? (opt.trap ? 'var(--crimson)' : 'var(--ink-hi)') : 'var(--ink-2)',
                    cursor: 'pointer',
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="micro-label mb-1">
              {selectedParcel?.jur === 'NJ'
                ? 'POWER BILLING MODEL (NJBPU ANTI-RESALE)'
                : 'POWER BILLING MODEL (19 RCNY § 7-01)'}
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { id: 'cost_reimb', label: 'METERED PASS-THRU', trap: false },
                  { id: 'flat_markup', label: 'FLAT MARKUP (TRAP)', trap: true },
                ] as readonly { id: PowerBillingStructure; label: string; trap: boolean }[]
              ).map((opt) => {
                const active = stack.powerBilling === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onPatchStack({ powerBilling: opt.id })}
                    className="tabular-mono px-1.5 py-1 text-[8.5px] font-semibold"
                    style={{
                      background: active ? 'var(--elevated)' : 'var(--ground)',
                      border: `1px solid ${active ? (opt.trap ? 'var(--crimson)' : 'var(--veridian)') : 'var(--line)'}`,
                      color: active ? (opt.trap ? 'var(--crimson)' : 'var(--ink-hi)') : 'var(--ink-2)',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 5. GUARANTEED DATE BID SLIDER + LIVE MONTE CARLO BID CURVE */}
        <section className="space-y-2 p-2.5">
          <div className="flex items-center justify-between">
            <span className="micro-label">5. GUARANTEED DATE BID</span>
            <span className="tabular-mono text-[11px] font-bold" style={{ color: 'var(--ice)' }}>
              {stack.bidDays} DAYS
            </span>
          </div>

          <input
            type="range"
            min={30}
            max={240}
            step={1}
            value={stack.bidDays}
            aria-label="Guaranteed online date bid in calendar days"
            onChange={(e) => onPatchStack({ bidDays: Number(e.target.value) })}
            className="arch-range w-full"
          />
          <div className="tabular-mono flex justify-between text-[8.5px]" style={{ color: 'var(--ink-3)' }}>
            <span>30d</span>
            <span>RFP TARGET: {rfp.targetLiveDays}d</span>
            <span>240d</span>
          </div>

          {simResult && (
            <BidCurveSvg
              schedule={simResult.monteCarlo}
              bidDays={stack.bidDays}
              targetLiveDays={rfp.targetLiveDays}
              ldPerDayUsd={rfp.ldPerDayUsd}
              actualLiveDays={simResult.actualLiveDays}
            />
          )}
        </section>
      </div>
    </aside>
  );
});
