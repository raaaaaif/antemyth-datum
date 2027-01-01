import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { ProvenanceManifest } from '../engine';
import {
  PROVENANCE_JSON_RAW_BYTES,
  PROVENANCE_JSON_SHA256,
} from '../atlas/exportPacket';

export interface ProvenanceModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly provenance: ProvenanceManifest;
}

export function ProvenanceModal({
  open,
  onClose,
  provenance,
}: ProvenanceModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  const artifactRows: readonly {
    readonly name: string;
    readonly sha256: string;
    readonly sizeLabel: string;
  }[] = [
    ...Object.entries(provenance.artifacts).map(([name, info]) => ({
      name,
      sha256: info.sha256,
      sizeLabel: `${(info.gzipBytes / 1024).toFixed(1)} KB gz`,
    })),
    ...('provenance.json' in provenance.artifacts
      ? []
      : [
          {
            name: 'provenance.json',
            sha256: PROVENANCE_JSON_SHA256,
            sizeLabel: `${(PROVENANCE_JSON_RAW_BYTES / 1024).toFixed(1)} KB raw`,
          },
        ]),
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-label="Corridor Data Provenance and Build Verification Manifest"
      className="arch-dialog no-print w-[calc(100vw-2rem)] max-w-[840px]"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
    >
      {open ? (
        <div className="flex max-h-[84vh] w-full flex-col overflow-hidden">
          {/* Modal Header */}
          <div
            className="flex items-center justify-between px-4 py-2.5"
            style={{
              background: 'var(--band)',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div>
              <div className="micro-label" style={{ color: 'var(--ice)' }}>
                DATA PROVENANCE LEDGER // BUILD MANIFEST
              </div>
              <div className="tabular-mono mt-0.5 text-[11px]" style={{ color: 'var(--ink-hi)' }}>
                {provenance.project} · Schema v{provenance.schemaVersion} · Compiled {provenance.buildTimestamp}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close provenance modal"
              className="inline-flex h-7 w-7 items-center justify-center"
              style={{
                background: 'var(--elevated)',
                border: '1px solid var(--line-hi)',
                color: 'var(--ink)',
                cursor: 'pointer',
              }}
            >
              <X size={14} strokeWidth={1.5} />
            </button>
          </div>

          {/* Modal Body */}
          <div className="flex-1 space-y-4 overflow-y-auto p-4 text-[11px]">
            {/* Summary Strip */}
            <div className="grid grid-cols-4 gap-2">
              {[
                {
                  k: 'CORRIDOR PARCELS',
                  v: provenance.counts.totalParcels.toLocaleString('en-US'),
                  sub: `${provenance.counts.nycTotal.toLocaleString('en-US')} NYC · ${provenance.counts.njTotal.toLocaleString('en-US')} NJ`,
                },
                {
                  k: 'EMPIRICAL MEDIAN',
                  v: `${provenance.empiricalCalibration.peakWattsPerSfMedian.toFixed(3)} W/sf`,
                  sub: `LF ${provenance.empiricalCalibration.loadFactorMedian.toFixed(3)} (n=${provenance.empiricalCalibration.validPeakSampleN}, ${provenance.empiricalCalibration.rejectedCorruptPeakCount} corrupt rejected)`,
                },
                {
                  k: 'GRID INFRASTRUCTURE',
                  v: `${provenance.counts.conedNetworks} ConEd Nets`,
                  sub: `${provenance.counts.conedNwsNetworks} NWS · ${provenance.counts.coned460vTransformers.toLocaleString('en-US')} 460V`,
                },
                {
                  k: 'STATIC PAYLOAD',
                  v: `${(provenance.totalDataGzipBytes / 1024).toFixed(1)} KB gz`,
                  sub: `${(provenance.totalDataRawBytes / 1024 / 1024).toFixed(2)} MB raw · 0 API keys`,
                },
              ].map((card) => (
                <div
                  key={card.k}
                  className="p-2"
                  style={{
                    background: 'var(--ground)',
                    border: '1px solid var(--line)',
                    borderRadius: '2px',
                  }}
                >
                  <div className="micro-label">{card.k}</div>
                  <div className="tabular-mono mt-1 text-[13px] font-bold" style={{ color: 'var(--ink-hi)' }}>
                    {card.v}
                  </div>
                  <div className="tabular-mono mt-0.5 text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
                    {card.sub}
                  </div>
                </div>
              ))}
            </div>

            {/* Corridor Breakdown & NJ Area Model Transparency */}
            <div
              className="grid grid-cols-2 gap-2 p-2.5 text-[10px]"
              style={{
                background: 'var(--ground)',
                border: '1px solid var(--line)',
                borderRadius: '2px',
              }}
            >
              <div>
                <div className="micro-label" style={{ color: 'var(--ice)' }}>
                  JURISDICTION &amp; UTILITY COUNTS
                </div>
                <div className="tabular-mono mt-1 space-y-0.5 text-[9.5px]" style={{ color: 'var(--ink)' }}>
                  <div>
                    NYC Exempt &le;25k GSF: <strong>{provenance.counts.nycExemptUnder25k.toLocaleString('en-US')}</strong> · LL84 Matched: <strong>{provenance.counts.nycLl84Matched.toLocaleString('en-US')}</strong> · SFHA: <strong>{provenance.counts.nycSfha}</strong>
                  </div>
                  <div>
                    NJ Utilities:{' '}
                    {Object.entries(provenance.counts.njByUtility)
                      .map(([k, v]) => `${k} ${v.toLocaleString('en-US')}`)
                      .join(' · ')}
                  </div>
                  <div>
                    NJSEA Meadowlands: <strong>{provenance.counts.njSeaMeadowlands}</strong> · NJ UEZ: <strong>{provenance.counts.njUez}</strong> · NJ SFHA: <strong>{provenance.counts.njSfha}</strong>
                  </div>
                </div>
              </div>
              <div>
                <div className="micro-label" style={{ color: 'var(--amber)' }}>
                  NJ FLOOR-AREA MODEL [{provenance.njAreaModel.provenanceTag}]
                </div>
                <div className="tabular-mono mt-1 text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
                  {provenance.njAreaModel.reason}
                </div>
                <div className="tabular-mono mt-0.5 text-[9px]" style={{ color: 'var(--ink-hi)' }}>
                  {provenance.njAreaModel.formula}
                </div>
              </div>
            </div>

            {/* Data Gap Honesty Table */}
            <div>
              <div className="micro-label mb-1.5" style={{ color: 'var(--amber)' }}>
                DATA GAP HONESTY LEDGER (PUBLIC RECORD VS MODELLED VS REDACTED)
              </div>
              <div style={{ border: '1px solid var(--line)' }}>
                <table className="w-full border-collapse text-left text-[10px]">
                  <thead>
                    <tr style={{ background: 'var(--band)', borderBottom: '1px solid var(--line)' }}>
                      <th className="px-2 py-1.5 font-semibold" style={{ color: 'var(--ink-2)' }}>ATTRIBUTE</th>
                      <th className="px-2 py-1.5 font-semibold" style={{ color: 'var(--ink-2)' }}>NYC (5 BOROUGHS)</th>
                      <th className="px-2 py-1.5 font-semibold" style={{ color: 'var(--ink-2)' }}>NORTHERN NJ (4 COUNTIES)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {provenance.dataGapHonestyTable.map((row) => (
                      <tr
                        key={row.attribute}
                        style={{ borderBottom: '1px solid var(--line)' }}
                      >
                        <td className="px-2 py-1.5 font-semibold" style={{ color: 'var(--ink-hi)' }}>
                          {row.attribute}
                        </td>
                        <td className="tabular-mono px-2 py-1.5" style={{ color: 'var(--ink)' }}>
                          {row.nyc}
                        </td>
                        <td className="tabular-mono px-2 py-1.5" style={{ color: 'var(--ink)' }}>
                          {row.nj}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Static Artifact SHA-256 Digests (All 6 Artifacts) */}
            <div>
              <div className="micro-label mb-1.5" style={{ color: 'var(--ice)' }}>
                PRE-COMPILED ARTIFACT SHA-256 DIGESTS (./data/* — ALL 6 ARTIFACTS)
              </div>
              <div className="space-y-1">
                {artifactRows.map((row) => (
                  <div
                    key={row.name}
                    className="tabular-mono flex flex-wrap items-center justify-between gap-2 px-2 py-1 text-[10px]"
                    style={{
                      background: 'var(--ground)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <span className="font-semibold" style={{ color: 'var(--ink-hi)' }}>
                      {row.name}
                    </span>
                    <span className="break-all text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
                      sha256:{row.sha256}
                    </span>
                    <span className="shrink-0 font-semibold" style={{ color: 'var(--veridian)' }}>
                      {row.sizeLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Upstream Open-Data Sources */}
            <div>
              <div className="micro-label mb-1.5">
                UPSTREAM PUBLIC ENDPOINTS ({provenance.upstreamSources.length} ZERO-KEY SOURCES)
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {provenance.upstreamSources.map((src) => (
                  <div
                    key={src.key}
                    className="px-2 py-1.5 text-[10px]"
                    style={{
                      background: 'var(--ground)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold" style={{ color: 'var(--ink)' }}>
                        {src.name}
                      </span>
                      <span className="tabular-mono shrink-0" style={{ color: 'var(--ice)' }}>
                        {src.recordCount.toLocaleString('en-US')}
                      </span>
                    </div>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="tabular-mono mt-0.5 block break-all text-[9px] underline"
                      style={{ color: 'var(--ink-2)' }}
                    >
                      {src.url}
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
