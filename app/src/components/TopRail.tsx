import { useState } from 'react';
import { Check, Copy, Download, FileQuestion, Moon, Sun } from 'lucide-react';
import type { ThemeMode } from './CorridorMap';

export type AppMode = 'atlas' | 'simulator';

export interface TopRailProps {
  readonly mode: AppMode;
  readonly onModeChange: (mode: AppMode) => void;
  readonly totalParcels: number;
  readonly seedHex: string;
  readonly theme: ThemeMode;
  readonly onToggleTheme: () => void;
  readonly onOpenProvenance: () => void;
  readonly onOpenExport: () => void;
  readonly canExport: boolean;
  readonly onCopyDeepLink: () => Promise<boolean>;
}

export function TopRail({
  mode,
  onModeChange,
  totalParcels,
  seedHex,
  theme,
  onToggleTheme,
  onOpenProvenance,
  onOpenExport,
  canExport,
  onCopyDeepLink,
}: TopRailProps) {
  const [linkCopied, setLinkCopied] = useState(false);

  const handleCopyClick = async () => {
    const ok = await onCopyDeepLink();
    if (ok) {
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 1800);
    }
  };

  return (
    <header
      className="flex h-[48px] w-full shrink-0 items-center justify-between gap-1.5 px-2.5 xl:gap-2 xl:px-3"
      style={{
        background: 'var(--band)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      {/* Left: Brand Lockup & Corridor Status */}
      <div className="flex min-w-0 shrink items-center gap-2">
        <div className="flex shrink-0 items-center gap-1.5 xl:gap-2">
          <span
            aria-hidden="true"
            style={{
              width: '8px',
              height: '8px',
              background: 'var(--ice)',
              display: 'inline-block',
              flexShrink: 0,
            }}
          />
          <span
            className="text-[12px] font-bold tracking-[0.08em] whitespace-nowrap xl:text-[13px] xl:tracking-[0.1em]"
            style={{ color: 'var(--ink-hi)' }}
          >
            ANTEMYTH // DATUM
          </span>
        </div>

        <div
          className="hidden h-4 w-[1px] xl:block"
          style={{ background: 'var(--line-hi)' }}
        />

        <span
          className="tabular-mono hidden truncate text-[10px] tracking-[0.04em] xl:inline"
          style={{ color: 'var(--ink-2)' }}
        >
          {totalParcels.toLocaleString('en-US')} PARCELS · NYISO J ↔ PJM
        </span>
      </div>

      {/* Center: Mode Switcher Tabs */}
      <nav
        aria-label="Primary operational modes"
        className="flex min-w-0 shrink-0 items-center gap-1"
      >
        <button
          type="button"
          aria-pressed={mode === 'atlas'}
          onClick={() => onModeChange('atlas')}
          className="tabular-mono px-2 py-1 text-[9.5px] font-semibold tracking-[0.05em] whitespace-nowrap transition-colors xl:px-2.5 xl:py-1.5 xl:text-[10px] xl:tracking-[0.06em]"
          style={{
            background: mode === 'atlas' ? 'var(--elevated)' : 'transparent',
            color: mode === 'atlas' ? 'var(--ink-hi)' : 'var(--ink-2)',
            border:
              mode === 'atlas'
                ? '1px solid var(--ice)'
                : '1px solid var(--line)',
            cursor: 'pointer',
          }}
        >
          01 ATLAS / UNDERWRITER
        </button>

        <button
          type="button"
          aria-pressed={mode === 'simulator'}
          onClick={() => onModeChange('simulator')}
          className="tabular-mono px-2 py-1 text-[9.5px] font-semibold tracking-[0.05em] whitespace-nowrap transition-colors xl:px-2.5 xl:py-1.5 xl:text-[10px] xl:tracking-[0.06em]"
          style={{
            background: mode === 'simulator' ? 'var(--elevated)' : 'transparent',
            color: mode === 'simulator' ? 'var(--ink-hi)' : 'var(--ink-2)',
            border:
              mode === 'simulator'
                ? '1px solid var(--ice)'
                : '1px solid var(--line)',
            cursor: 'pointer',
          }}
        >
          02 GUARANTEE THE DATE
        </button>
      </nav>

      {/* Right: Reproducible Seed & Deep Link, Theme Toggle, Provenance, Export */}
      <div className="flex shrink-0 items-center gap-1 xl:gap-1.5">
        <button
          type="button"
          onClick={() => void handleCopyClick()}
          title="Deterministic fnv1a32 + mulberry32 seed — Click to copy shareable URL deep-link"
          aria-label="Copy deterministic deep-link URL"
          className="tabular-mono inline-flex items-center gap-1 px-1.5 py-1 text-[9.5px] whitespace-nowrap xl:gap-1.5 xl:px-2 xl:text-[10px]"
          style={{
            background: 'var(--ground)',
            border: `1px solid ${linkCopied ? 'var(--veridian)' : 'var(--line-hi)'}`,
            color: linkCopied ? 'var(--veridian)' : 'var(--ice)',
            borderRadius: '2px',
            cursor: 'pointer',
          }}
        >
          {linkCopied ? (
            <>
              <Check size={10} strokeWidth={1.8} />
              <span>LINK COPIED</span>
            </>
          ) : (
            <>
              <span>SEED: {seedHex} [DET]</span>
              <Copy size={10} strokeWidth={1.5} style={{ color: 'var(--ink-3)' }} />
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-pressed={theme === 'light'}
          aria-label="Toggle night or paper theme"
          className="tabular-mono inline-flex items-center gap-1 px-1.5 py-1 text-[9.5px] font-semibold whitespace-nowrap xl:px-2 xl:text-[10px]"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--line-hi)',
            color: 'var(--ink)',
            cursor: 'pointer',
          }}
        >
          {theme === 'dark' ? (
            <>
              <Moon size={11} strokeWidth={1.5} />
              <span>NIGHT</span>
            </>
          ) : (
            <>
              <Sun size={11} strokeWidth={1.5} />
              <span>PAPER</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenProvenance}
          className="tabular-mono inline-flex items-center gap-1 px-1.5 py-1 text-[9.5px] font-semibold whitespace-nowrap xl:px-2 xl:text-[10px]"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--line-hi)',
            color: 'var(--ink-hi)',
            cursor: 'pointer',
          }}
        >
          <FileQuestion size={11} strokeWidth={1.5} />
          <span>[?] PROVENANCE</span>
        </button>

        <button
          type="button"
          disabled={!canExport}
          onClick={onOpenExport}
          title="Export Site Origination Packet (.md memo + 2-page PDF)"
          className="tabular-mono inline-flex items-center gap-1 px-1.5 py-1 text-[9.5px] font-semibold whitespace-nowrap xl:px-2 xl:text-[10px]"
          style={{
            background: canExport ? 'var(--elevated)' : 'var(--ground)',
            border: `1px solid ${canExport ? 'var(--veridian)' : 'var(--line)'}`,
            color: canExport ? 'var(--veridian)' : 'var(--ink-3)',
            cursor: canExport ? 'pointer' : 'not-allowed',
          }}
        >
          <Download size={11} strokeWidth={1.6} />
          <span>[E] EXPORT</span>
        </button>
      </div>
    </header>
  );
}
