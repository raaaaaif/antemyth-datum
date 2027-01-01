import { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { ProofTier, ProvCode, SourceProof } from '../engine';

const BADGE_STYLE: Record<
  ProofTier | ProvCode,
  { readonly label: string; readonly color: string }
> = {
  REC: { label: 'REC', color: 'var(--veridian)' },
  MET: { label: 'MET', color: 'var(--veridian)' },
  TAR: { label: 'TAR', color: 'var(--ice)' },
  STAT: { label: 'STAT', color: 'var(--amber)' },
  PHYS: { label: 'PHYS', color: 'var(--ice)' },
  DER: { label: 'DER', color: 'var(--ice)' },
  MOD: { label: 'MOD', color: 'var(--amber)' },
  REDACTED: { label: 'REDACTED', color: 'var(--amber)' },
  UNAVAIL: { label: 'UNAVAIL', color: 'var(--ink-3)' },
};

export function ProvenanceBadge({ code }: { readonly code: ProofTier | ProvCode }) {
  const cfg = BADGE_STYLE[code];
  return (
    <span
      className="tabular-mono inline-block shrink-0 px-1 py-0 text-[9px] font-semibold leading-[14px]"
      style={{
        border: `1px solid ${cfg.color}`,
        color: cfg.color,
        borderRadius: '2px',
        letterSpacing: '0.04em',
      }}
    >
      [{cfg.label}]
    </span>
  );
}

export interface SourceProofDrawerProps {
  readonly proof: SourceProof;
  readonly triggerLabel?: string;
  readonly defaultOpen?: boolean;
  readonly compact?: boolean;
}

export function SourceProofDrawer({
  proof,
  triggerLabel = 'PROOF',
  defaultOpen = false,
  compact = false,
}: SourceProofDrawerProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className={compact ? 'mt-1 min-w-0' : 'mt-1.5 min-w-0'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={proof.metric}
        className="tabular-mono flex max-w-full items-center gap-1 text-left text-[10px] font-medium transition-colors"
        style={{
          background: 'transparent',
          border: 'none',
          padding: 0,
          color: open ? 'var(--ice)' : 'var(--ink-2)',
          cursor: 'pointer',
        }}
      >
        <span className="shrink-0">
          {open ? (
            <ChevronDown size={11} strokeWidth={1.5} />
          ) : (
            <ChevronRight size={11} strokeWidth={1.5} />
          )}
        </span>
        <span className="source-proof-trigger min-w-0 truncate normal-case">
          [{triggerLabel}]
        </span>
        <ProvenanceBadge code={proof.provenanceTier} />
      </button>

      {open && (
        <div
          className="mt-1.5 px-2.5 py-2 text-[11px]"
          style={{
            background: 'var(--ground)',
            border: '1px solid var(--line-hi)',
            borderLeft: '2px solid var(--ice)',
            borderRadius: '2px',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <span
              className="text-[10.5px] font-semibold leading-snug normal-case"
              style={{ color: 'var(--ice)' }}
            >
              {proof.metric}
            </span>
            <ProvenanceBadge code={proof.provenanceTier} />
          </div>

          <div className="mt-1.5 space-y-1 text-[10px]">
            <div>
              <span className="micro-label mr-1.5">FORMULA:</span>
              <span className="tabular-mono" style={{ color: 'var(--ink-hi)' }}>
                {proof.formula}
              </span>
            </div>
            <div>
              <span className="micro-label mr-1.5">INPUTS:</span>
              <span className="tabular-mono" style={{ color: 'var(--ink)' }}>
                {proof.substitutedInputs}
              </span>
            </div>
            <div>
              <span className="micro-label mr-1.5">OUTPUT:</span>
              <span className="tabular-mono font-semibold" style={{ color: 'var(--veridian)' }}>
                {proof.resultFormatted}
              </span>
            </div>
            <div>
              <span className="micro-label mr-1.5">SOURCE:</span>
              <span className="tabular-mono normal-case" style={{ color: 'var(--amber)' }}>
                {proof.citation}
              </span>
            </div>
          </div>

          {proof.verbatimExcerpt ? (
            <blockquote
              className="statute-quote mt-2 pl-2 text-[12.5px] italic leading-snug"
              style={{
                margin: '8px 0 0 0',
                borderLeft: '1px solid var(--line-hi)',
                color: 'var(--ink)',
              }}
            >
              “{proof.verbatimExcerpt}”
            </blockquote>
          ) : null}

          <div
            className="mt-1.5 pl-2 text-[10.5px] leading-snug normal-case"
            style={{
              borderLeft: '1px solid var(--line-hi)',
              color: 'var(--ink)',
            }}
          >
            <span className="micro-label mr-1.5">BASIS / HOLDING:</span>
            <span>{proof.statutoryBasis}</span>
          </div>
        </div>
      )}
    </div>
  );
}
