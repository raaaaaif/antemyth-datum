import { memo } from 'react';
import {
  CANONICAL_IXP_COORDS,
  formatCoolingTopology,
  formatCurrency,
  formatDeratePct,
  formatIsoZone,
  formatTapTopology,
  formatUpsArchitecture,
  formatUtilityName,
  type ProvenanceManifest,
  type SimResult,
  type UnderwritingReport,
} from '../engine';
import {
  buildLegalShieldChecklist,
  buildOriginationSchedule,
  buildPhysicalSiteWalkProtocol,
  computeExportScenarioSeedHex,
  PROVENANCE_JSON_SHA256,
  resolveExportReport,
  type LegalShieldStatus,
} from '../atlas/exportPacket';
import { formatParcelId } from '../atlas/atlasModel';
import { BoxElevationSvg } from './svg/BoxElevationSvg';

export interface PrintPacketProps {
  readonly report: UnderwritingReport | null;
  readonly provenance: ProvenanceManifest;
  readonly simResult: SimResult | null;
  readonly previewMode?: boolean;
}

function fmtUsd(val: number): string {
  return formatCurrency(val, 0);
}

function legalStatusColor(status: LegalShieldStatus): string {
  switch (status) {
    case 'ACTION REQUIRED':
      return '#b42c2c';
    case 'ASSUMED IN RUN':
    case 'REQUIRED PRE-CLOSE':
      return '#a5470e';
    case 'STATUTORY EXEMPT':
      return '#1f7a56';
    case 'N/A':
      return '#495764';
  }
}

/**
 * Dedicated 2-Page Architectural Print Packet (2027–2036 Go-Live Horizon).
 */
export const PrintPacket = memo(function PrintPacket({
  report,
  provenance,
  simResult,
  previewMode = false,
}: PrintPacketProps) {
  if (!report) return null;

  const eff = resolveExportReport(report, simResult);
  const p = eff.parcel;
  const mcSeedHex = eff.monteCarlo ? eff.monteCarlo.seedHex : 'N/A';
  const scenarioSeedHex = computeExportScenarioSeedHex(eff, simResult);
  const schedule = buildOriginationSchedule(eff, simResult, 2027);
  const legalItems = buildLegalShieldChecklist(eff, simResult);
  const siteWalk = buildPhysicalSiteWalkProtocol(eff, simResult);
  const isRedactedOwner = p.ownerProv === 'REDACTED' || p.jur === 'NJ' || !p.owner.trim();
  const formattedId = p.jur === 'NYC' ? formatParcelId(p) : p.id.replace(/_/g, '-');
  const activeHubName =
    CANONICAL_IXP_COORDS[eff.fiber.nearestIxpId]?.shortName ??
    eff.fiber.nearestIxpId.replace(/_/g, ' ');
  const artifactDigests: readonly { readonly name: string; readonly sha256: string }[] = [
    ...Object.entries(provenance.artifacts).map(([name, info]) => ({
      name,
      sha256: info.sha256,
    })),
    ...('provenance.json' in provenance.artifacts
      ? []
      : [{ name: 'provenance.json', sha256: PROVENANCE_JSON_SHA256 }]),
  ];
  const paretoBadge =
    simResult && simResult.paretoEfficiencyPct !== null
      ? `${simResult.paretoEfficiencyPct.toFixed(0)}%`
      : 'N/A';

  return (
    <div
      className={previewMode ? 'print-packet-preview' : 'print-only-packet'}
      aria-label={previewMode ? '2-Page Architectural PDF Preview' : undefined}
    >
      {/* ===================================================================
          PAGE 1: MASTHEAD, IDENTITY & PROVENANCE, 6-GATE MATRIX, 10x7 SVG
      =================================================================== */}
      <section className="print-page print-page-break">
        <header
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: '12px',
            borderBottom: '2px solid #0f1820',
            paddingBottom: '6px',
            marginBottom: '8px',
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div
              className="print-kicker"
              style={{
                fontFamily: 'var(--font-display)',
                fontWeight: 700,
                letterSpacing: '0.14em',
                color: '#1d62a6',
              }}
            >
              ANTEMYTH // DATUM — NY–NJ STRANDED-POWER ORIGINATION DESK
            </div>
            <h1
              className="statute-quote print-title"
              style={{
                margin: '2px 0 0 0',
                fontWeight: 600,
                color: '#0f1820',
                lineHeight: 1.1,
              }}
            >
              Site Origination Packet — {p.addr}
            </h1>
            <div className="tabular-mono print-submeta" style={{ color: '#495764', marginTop: '2px' }}>
              {p.jur === 'NYC' ? 'NYC BBL' : 'NJ PAMS PIN'} {formattedId} · {p.muni} ({p.submarket}, {p.jur}) · SCENARIO {scenarioSeedHex} · MC {mcSeedHex} [DET]
            </div>
          </div>

          <div style={{ textAlign: 'right', flexShrink: 0 }}>
            <div
              className="tabular-mono print-badge"
              style={{
                display: 'inline-block',
                padding: '2.5px 8px',
                border: '1.5px solid #0f1820',
                fontWeight: 700,
                color: '#0f1820',
              }}
            >
              {simResult
                ? `${simResult.rfp.id} · RATING ${simResult.grade} (${paretoBadge})`
                : `6-GATE VERDICT: ${eff.overallVerdict}`}
            </div>
            <div className="tabular-mono print-page-stamp" style={{ color: '#495764', marginTop: '2px' }}>
              PAGE 1 OF 2 · SNAPSHOT {provenance.buildTimestamp}
            </div>
          </div>
        </header>

        {/* 1. Parcel Identity & Provenance Table */}
        <div style={{ marginBottom: '8px' }}>
          <div className="print-section-head">1. PARCEL IDENTITY &amp; PUBLIC-RECORD PROVENANCE LEDGER</div>
          <table className="print-table tabular-mono">
            <tbody>
              <tr>
                <th>Address / Submarket</th>
                <td>{p.addr}, {p.muni} ({p.submarket}) [REC]</td>
                <th>Zoning / Building Class</th>
                <td>{p.zoning} · {p.bldgClass} {p.njseaFlag ? '· NJSEA' : ''}{p.njUezFlag ? '· UEZ' : ''} [REC]</td>
              </tr>
              <tr>
                <th>Recorded Owner</th>
                <td>
                  {isRedactedOwner
                    ? "[REDACTED — NJ DANIEL'S LAW P.L. 2020, c. 125]"
                    : `${p.owner} [${p.ownerProv}]`}
                </td>
                <th>Gross Floor / Lot Area</th>
                <td>{p.bldgSf.toLocaleString('en-US')} sf [{p.areaProv}] / {p.lotSf.toLocaleString('en-US')} sf [REC]</td>
              </tr>
              <tr>
                <th>Utility &amp; Grid Network</th>
                <td>
                  {formatUtilityName(p.utility)} ({formatIsoZone(p.isoZone)}){p.conedNet ? ` · ${p.conedNet}${p.conedNws ? ' [NWS]' : ''}` : ''} [{p.gridProv}]
                </td>
                <th>Service / 460V Vault</th>
                <td>
                  {eff.electrical.estimatedServiceAmps}A @ {eff.electrical.nominalVoltageV}V ({Math.round(eff.electrical.estimatedServiceKva)} kVA) [{p.serviceProv}]
                  {p.jur === 'NYC' && p.coned460vDistFt !== null ? ` · 460V ${Math.round(p.coned460vDistFt)}ft` : ''}
                </td>
              </tr>
              <tr>
                <th>Flood Hazard / Setback</th>
                <td>FEMA {p.floodZone}{p.sfha ? ' (SFHA)' : ''} [{p.floodProv}] · Res Setback {Math.round(p.distToResFt)} ft [DER]</td>
                <th>Fiber &amp; Go-Live P90</th>
                <td>
                  {activeHubName} {eff.fiber.nearestFloorRttMs.toFixed(2)}ms FLR / {eff.fiber.nearestRoutedL3RttMs.toFixed(2)}ms L3 · P90 {eff.monteCarlo ? `${Math.round(eff.monteCarlo.p90Days)}d` : '--'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* 2. 6-Gate Underwriting Verdict Matrix */}
        <div style={{ marginBottom: '8px' }}>
          <div className="print-section-head">
            2. 6-GATE UNDERWRITING VERDICT MATRIX (NAIVE{' '}
            <span style={{ textTransform: 'none' }}>{Math.round(eff.naiveSpareKw)} kW</span> → REALITY{' '}
            <span style={{ textTransform: 'none' }}>{Math.round(eff.realitySpareKw)} kW</span>)
          </div>
          <table className="print-table tabular-mono">
            <thead>
              <tr>
                <th style={{ width: '40px' }}>GATE</th>
                <th style={{ width: '130px' }}>DOMAIN</th>
                <th style={{ width: '52px' }}>STATUS</th>
                <th>QUANTITATIVE RESULT</th>
                <th>STATUTORY / TECHNICAL BASIS</th>
              </tr>
            </thead>
            <tbody>
              {eff.gates.map((g) => (
                <tr key={g.id}>
                  <td style={{ fontWeight: 700 }}>{g.id}</td>
                  <td style={{ fontWeight: 600 }}>{g.name}</td>
                  <td
                    style={{
                      fontWeight: 700,
                      color:
                        g.status === 'PASS'
                          ? '#1f7a56'
                          : g.status === 'WARN'
                            ? '#a5470e'
                            : '#b42c2c',
                    }}
                  >
                    {g.status}
                  </td>
                  <td>{g.headline}</td>
                  <td>{g.proofs[0]?.citation ?? g.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 3. Parametric 10x7 ft Enclosure Schematic */}
        <div>
          <div className="print-section-head">
            3. PARAMETRIC 10×7 FT ENCLOSURE ELEVATION, DUAL-LOOP PG{eff.stack.fwsGlycolPct} &amp;{' '}
            <span style={{ textTransform: 'none' }}>
              {p.jur === 'NYC' ? '1,000 kVA EPR BUSBAR' : 'NJ 20d UCC BUSBAR'}
            </span>
          </div>
          <div style={{ maxWidth: '470px', margin: '0 auto' }}>
            <BoxElevationSvg report={eff} />
          </div>
          <div className="tabular-mono print-caption" style={{ color: '#495764', marginTop: '4px', textAlign: 'center' }}>
            Stack: {formatCoolingTopology(eff.stack.cooling)} ({eff.stack.itClass}) · UPS: {formatUpsArchitecture(
              eff.stack.ups,
              eff.stack.ups === 'flywheel'
                ? undefined
                : eff.thermal.fireUps.upsKwh / Math.max(1, eff.thermal.fireUps.upsUnits),
            )} ({eff.thermal.fireUps.upsKwh.toFixed(1)} kWh) · Tap: {formatTapTopology(eff.stack.tapTopology)} · Annual Mean PUE: {eff.thermal.annualMeanPue.toFixed(3)} · Aug 96°F Derate: {formatDeratePct(eff.thermal.aug96Point.deratePct)}
          </div>
        </div>
      </section>

      {/* ===================================================================
          PAGE 2: 2027-2036 CASHFLOW, LEGAL SHIELD, 5-STEP SITE WALK, SHA-256
      =================================================================== */}
      <section className="print-page">
        <header
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '8px',
            borderBottom: '1.5px solid #0f1820',
            paddingBottom: '3px',
            marginBottom: '5px',
          }}
        >
          <span
            className="print-page2-head"
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              letterSpacing: '0.12em',
              color: '#0f1820',
            }}
          >
            ANTEMYTH // DATUM — {p.addr} ({formattedId})
          </span>
          <span className="tabular-mono print-page-stamp" style={{ color: '#495764', flexShrink: 0 }}>
            PAGE 2 OF 2 · SCENARIO {scenarioSeedHex} · MC {mcSeedHex} [DET]
          </span>
        </header>

        {/* 4. 2027–2036 10-Year Tariff, Space Rent, CapEx SUT & LL97 Cashflow Table */}
        <div style={{ marginBottom: '5px' }}>
          <div className="print-section-head">
            4. {schedule.startYear}–{schedule.endYear} GO-LIVE TARIFF, SPACE RENT, CAPEX SALES TAX (
            <span style={{ textTransform: 'none' }}>
              {p.jur === 'NYC' ? 'NY § 1115(a)(37)' : 'NJ 6.625%'}
            </span>
            ) &amp; LL97 CASHFLOW SCHEDULE
          </div>
          <table className="print-table tabular-mono">
            <thead>
              <tr>
                <th>YEAR</th>
                <th>LL97 PERIOD</th>
                <th style={{ textAlign: 'right' }}>WALL MWh</th>
                <th style={{ textAlign: 'right' }}>SPACE RENT</th>
                <th style={{ textAlign: 'right' }}>UTILITY ENERGY</th>
                <th style={{ textAlign: 'right' }}>LL97 COST</th>
                <th style={{ textAlign: 'right' }}>CAPEX SUT</th>
                <th style={{ textAlign: 'right' }}>NYC CRT</th>
                <th style={{ textAlign: 'right' }}>TOTAL OUTFLOW</th>
                <th style={{ textAlign: 'right' }}>EFF $/kWh</th>
              </tr>
            </thead>
            <tbody>
              {schedule.rows.map((r) => (
                <tr key={r.year}>
                  <td style={{ fontWeight: 600 }}>{r.year}</td>
                  <td>{r.period}</td>
                  <td style={{ textAlign: 'right' }}>{Math.round(r.wallMwh).toLocaleString('en-US')}</td>
                  <td style={{ textAlign: 'right' }}>{fmtUsd(r.spaceRentUsd)}</td>
                  <td style={{ textAlign: 'right' }}>{fmtUsd(r.utilityEnergyUsd)}</td>
                  <td style={{ textAlign: 'right' }}>{fmtUsd(r.ll97Usd)}</td>
                  <td style={{ textAlign: 'right' }}>{fmtUsd(r.capexSutUsd)}</td>
                  <td style={{ textAlign: 'right' }}>{fmtUsd(r.crtUsd)}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600 }}>{fmtUsd(r.totalOutflowUsd)}</td>
                  <td style={{ textAlign: 'right' }}>${r.effectiveUsdKwh.toFixed(4)}</td>
                </tr>
              ))}
              <tr style={{ background: '#eceef0', fontWeight: 700 }}>
                <td colSpan={2}>10-YR TOTAL ({schedule.startYear}–{schedule.endYear})</td>
                <td style={{ textAlign: 'right' }}>{Math.round(schedule.totalMwh).toLocaleString('en-US')}</td>
                <td style={{ textAlign: 'right' }}>{fmtUsd(schedule.totalSpaceRentUsd)}</td>
                <td style={{ textAlign: 'right' }}>{fmtUsd(schedule.totalUtilityUsd)}</td>
                <td style={{ textAlign: 'right' }}>{fmtUsd(schedule.totalLl97Usd)}</td>
                <td style={{ textAlign: 'right' }}>{fmtUsd(schedule.totalCapexSutUsd)}</td>
                <td style={{ textAlign: 'right' }}>{fmtUsd(schedule.totalCrtUsd)}</td>
                <td style={{ textAlign: 'right' }}>{fmtUsd(schedule.grandTotalUsd)}</td>
                <td style={{ textAlign: 'right' }}>${schedule.blendedUsdKwh.toFixed(4)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* 5. Legal Shield Checklist */}
        <div style={{ marginBottom: '5px' }}>
          <div className="print-section-head">5. LEGAL SHIELD &amp; COLLATERAL PRE-CLOSE CHECKLIST</div>
          <table className="print-table tabular-mono">
            <thead>
              <tr>
                <th style={{ width: '38px' }}>ID</th>
                <th style={{ width: '162px' }}>CLAUSE / INSTRUMENT</th>
                <th style={{ width: '94px' }}>STATUS</th>
                <th>STATUTORY AUTHORITY &amp; COUNSEL NOTE</th>
              </tr>
            </thead>
            <tbody>
              {legalItems.map((item) => (
                <tr key={item.id}>
                  <td style={{ fontWeight: 700 }}>{item.id}</td>
                  <td style={{ fontWeight: 600 }}>{item.clause}</td>
                  <td
                    style={{
                      fontWeight: 700,
                      color: legalStatusColor(item.status),
                    }}
                  >
                    {item.status}
                  </td>
                  <td>
                    <strong>{item.statute}:</strong> {item.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 6. 5-Step Physical Site-Walk Verification Protocol (Neutral VERIFY ON SITE + Modelled Status) */}
        <div style={{ marginBottom: '5px' }}>
          <div className="print-section-head">6. 5-STEP PHYSICAL SITE-WALK VERIFICATION PROTOCOL</div>
          <ol
            className="tabular-mono print-site-walk-list"
            style={{
              margin: 0,
              paddingLeft: '16px',
              color: '#11161d',
            }}
          >
            {siteWalk.map((s) => {
              const statusCol =
                s.modelledStatus === 'PASS'
                  ? '#1f7a56'
                  : s.modelledStatus === 'WARN'
                    ? '#a5470e'
                    : '#b42c2c';
              return (
                <li key={s.stepNumber} style={{ marginBottom: '1px' }}>
                  <strong>{s.title}:</strong>{' '}
                  <span style={{ color: '#11161d' }}>{s.requirement}</span>{' '}
                  <span style={{ color: statusCol, fontWeight: 600 }}>{s.modelledSummary}</span>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Provenance Footer (All 6 Static Artifacts + Seeds) */}
        <footer
          className="tabular-mono print-footer"
          style={{
            borderTop: '1px solid #9aa8b6',
            paddingTop: '4px',
            color: '#495764',
            display: 'flex',
            flexDirection: 'column',
            gap: '2px',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
            <span>
              DATA PROVENANCE: {provenance.counts.totalParcels.toLocaleString('en-US')} real NY–NJ parcels · {provenance.upstreamSources.length} zero-key endpoints · Built {provenance.buildTimestamp}
            </span>
            <span>SCENARIO {scenarioSeedHex} · MC {mcSeedHex}</span>
          </div>
          <div style={{ fontSize: '6.2px', lineHeight: 1.32, wordBreak: 'break-all' }}>
            {artifactDigests
              .map((a) => `${a.name} sha256:${a.sha256}`)
              .join(' · ')}
          </div>
        </footer>
      </section>
    </div>
  );
});
