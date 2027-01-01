import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Check, Copy, Download, FileText, Layers, Printer, X } from 'lucide-react';
import type { ProvenanceManifest, SimResult, UnderwritingReport } from '../engine';
import {
  buildOriginationFilename,
  buildOriginationMarkdown,
} from '../atlas/exportPacket';
import { formatParcelId } from '../atlas/atlasModel';
import { PrintPacket } from './PrintPacket';

export interface ExportModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly report: UnderwritingReport | null;
  readonly provenance: ProvenanceManifest;
  readonly simResult: SimResult | null;
}

type ExportTab = 'markdown' | 'pdf';

export function ExportModal({
  open,
  onClose,
  report,
  provenance,
  simResult,
}: ExportModalProps) {
  const [activeTab, setActiveTab] = useState<ExportTab>('markdown');
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const mdTabRef = useRef<HTMLButtonElement | null>(null);
  const pdfTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && report) {
      setActiveTab('markdown');
      setCopied(false);
      setDownloaded(false);
      if (!dlg.open) {
        dlg.showModal();
      }
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, report]);

  const markdown = useMemo(() => {
    if (!open || !report) return '';
    return buildOriginationMarkdown(report, provenance, simResult);
  }, [open, report, provenance, simResult]);

  const lineCount = useMemo(
    () => (markdown ? markdown.split('\n').length : 0),
    [markdown],
  );

  const seedHex = simResult?.seedHex ?? report?.monteCarlo?.seedHex ?? '#00000000';
  const filename = report ? buildOriginationFilename(report.parcel, seedHex) : '';

  const handleDownloadMd = () => {
    if (!report) return;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setDownloaded(true);
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
      setDownloaded(false);
    }, 1500);
  };

  const handleCopyMd = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = markdown;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handlePrintPdf = () => {
    window.print();
  };

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, current: ExportTab) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const next: ExportTab = current === 'markdown' ? 'pdf' : 'markdown';
      setActiveTab(next);
      if (next === 'markdown') {
        mdTabRef.current?.focus();
      } else {
        pdfTabRef.current?.focus();
      }
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-label="Export Site Origination Packet"
      className="arch-dialog no-print w-[calc(100vw-2rem)] max-w-[920px]"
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
      {open && report ? (
        <div className="flex max-h-[88vh] w-full flex-col overflow-hidden">
          {/* Header */}
          <div
            className="flex items-center justify-between px-4 py-2.5"
            style={{
              background: 'var(--band)',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div className="min-w-0">
              <div className="micro-label" style={{ color: 'var(--ice)' }}>
                SITE ORIGINATION PACKET // .MD + 2-PAGE PDF
              </div>
              <div className="tabular-mono mt-0.5 truncate text-[11px]" style={{ color: 'var(--ink-hi)' }}>
                {report.parcel.addr} · {report.parcel.jur === 'NYC' ? 'BBL' : 'PIN'}{' '}
                {report.parcel.jur === 'NYC'
                  ? formatParcelId(report.parcel)
                  : report.parcel.id.replace(/_/g, '-')}{' '}
                · {filename}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close export modal"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center"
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

          {/* Tab Switcher + Action Toolbar */}
          <div
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2"
            style={{
              background: 'var(--ground)',
              borderBottom: '1px solid var(--line)',
            }}
          >
            <div role="tablist" aria-label="Origination packet format preview" className="flex items-center gap-1">
              <button
                ref={mdTabRef}
                id="export-tab-markdown"
                type="button"
                role="tab"
                aria-selected={activeTab === 'markdown'}
                aria-controls="export-panel-markdown"
                tabIndex={activeTab === 'markdown' ? 0 : -1}
                onClick={() => setActiveTab('markdown')}
                onKeyDown={(e) => handleTabKeyDown(e, 'markdown')}
                className="tabular-mono inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.04em] whitespace-nowrap"
                style={{
                  background: activeTab === 'markdown' ? 'var(--elevated)' : 'var(--panel)',
                  border: activeTab === 'markdown' ? '1px solid var(--ice)' : '1px solid var(--line)',
                  color: activeTab === 'markdown' ? 'var(--ink-hi)' : 'var(--ink-2)',
                  cursor: 'pointer',
                }}
              >
                <FileText size={11} strokeWidth={1.5} />
                <span>MARKDOWN DEAL MEMO (.MD)</span>
              </button>

              <button
                ref={pdfTabRef}
                id="export-tab-pdf"
                type="button"
                role="tab"
                aria-selected={activeTab === 'pdf'}
                aria-controls="export-panel-pdf"
                tabIndex={activeTab === 'pdf' ? 0 : -1}
                onClick={() => setActiveTab('pdf')}
                onKeyDown={(e) => handleTabKeyDown(e, 'pdf')}
                className="tabular-mono inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.04em] whitespace-nowrap"
                style={{
                  background: activeTab === 'pdf' ? 'var(--elevated)' : 'var(--panel)',
                  border: activeTab === 'pdf' ? '1px solid var(--ice)' : '1px solid var(--line)',
                  color: activeTab === 'pdf' ? 'var(--ink-hi)' : 'var(--ink-2)',
                  cursor: 'pointer',
                }}
              >
                <Layers size={11} strokeWidth={1.5} />
                <span>2-PAGE PDF PREVIEW</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleDownloadMd}
                className="tabular-mono inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-bold whitespace-nowrap"
                style={{
                  background: 'var(--elevated)',
                  border: '1px solid var(--veridian)',
                  color: 'var(--veridian)',
                  cursor: 'pointer',
                }}
              >
                {downloaded ? <Check size={12} strokeWidth={1.8} /> : <Download size={12} strokeWidth={1.6} />}
                <span>{downloaded ? 'DOWNLOADED .MD' : 'DOWNLOAD .MD MEMO'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyMd()}
                className="tabular-mono inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-semibold whitespace-nowrap"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--line-hi)',
                  color: copied ? 'var(--veridian)' : 'var(--ink-hi)',
                  cursor: 'pointer',
                }}
              >
                {copied ? <Check size={12} strokeWidth={1.6} /> : <Copy size={12} strokeWidth={1.5} />}
                <span>{copied ? 'COPIED' : 'COPY MARKDOWN'}</span>
              </button>

              <button
                type="button"
                onClick={handlePrintPdf}
                className="tabular-mono inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[10px] font-bold whitespace-nowrap"
                style={{
                  background: 'var(--ice)',
                  border: '1px solid var(--ice)',
                  color: 'var(--ground)',
                  cursor: 'pointer',
                }}
              >
                <Printer size={12} strokeWidth={1.6} />
                <span>PRINT / SAVE 2-PAGE PDF</span>
              </button>
            </div>
          </div>

          {/* Live Preview Surface (Markdown Deal Memo Sheet OR 2-Page PDF Sheet Cards) */}
          {activeTab === 'markdown' ? (
            <div
              id="export-panel-markdown"
              role="tabpanel"
              aria-labelledby="export-tab-markdown"
              className="flex-1 overflow-y-auto p-4"
              style={{ background: 'var(--band)' }}
            >
              <div
                className="mx-auto max-w-[860px]"
                style={{
                  background: 'var(--ground)',
                  border: '1px solid var(--line-hi)',
                  borderRadius: '2px',
                }}
              >
                <div
                  className="sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-1.5"
                  style={{
                    background: 'var(--panel)',
                    borderBottom: '1px solid var(--line)',
                  }}
                >
                  <span className="tabular-mono truncate text-[9.5px]" style={{ color: 'var(--ink-2)' }}>
                    {filename} · {lineCount.toLocaleString('en-US')} LINES · {markdown.length.toLocaleString('en-US')} CHARS
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyMd()}
                    className="tabular-mono inline-flex shrink-0 items-center gap-1 px-2 py-0.5 text-[9.5px] font-semibold"
                    style={{
                      background: 'var(--elevated)',
                      border: `1px solid ${copied ? 'var(--veridian)' : 'var(--line-hi)'}`,
                      color: copied ? 'var(--veridian)' : 'var(--ink-hi)',
                      cursor: 'pointer',
                    }}
                  >
                    {copied ? <Check size={11} strokeWidth={1.6} /> : <Copy size={11} strokeWidth={1.5} />}
                    <span>{copied ? 'COPIED TO CLIPBOARD' : 'COPY MARKDOWN'}</span>
                  </button>
                </div>
                <pre
                  className="tabular-mono m-0 whitespace-pre-wrap p-4 text-[10px] leading-relaxed"
                  style={{ color: 'var(--ink)' }}
                >
                  {markdown}
                </pre>
              </div>
            </div>
          ) : (
            <div
              id="export-panel-pdf"
              role="tabpanel"
              aria-labelledby="export-tab-pdf"
              className="flex-1 overflow-y-auto p-5"
              style={{ background: 'var(--band)' }}
            >
              <PrintPacket
                report={report}
                provenance={provenance}
                simResult={simResult}
                previewMode
              />
            </div>
          )}
        </div>
      ) : null}
    </dialog>
  );
}
