import { cleanNegZero, formatDisplayComparison, type UnderwritingReport } from '../../engine';
import { computeAcousticContourLayout, type AcousticContourRing } from '../../atlas/svgGeometry';

const RING_STROKE = {
  crimson: 'var(--crimson)',
  amber: 'var(--amber)',
  ice: 'var(--ice)',
  veridian: 'var(--veridian)',
} as const;

const RING_LABEL_ANGLES: Record<
  AcousticContourRing['dba'],
  { readonly deg: number; readonly radialPad: number; readonly yBias: number; readonly anchor: 'start' | 'end' }
> = {
  55: { deg: -145, radialPad: 4, yBias: 0, anchor: 'end' },
  50: { deg: -115, radialPad: 4, yBias: 0, anchor: 'end' },
  45: { deg: -75, radialPad: 6, yBias: 0, anchor: 'start' },
  42: { deg: -42, radialPad: 4, yBias: 3, anchor: 'start' },
};

export function AcousticContourSvg({ report }: { readonly report: UnderwritingReport }) {
  const lay = computeAcousticContourLayout(report);
  const statusColor = lay.passes ? 'var(--veridian)' : 'var(--crimson)';
  const cleanMarginDb = cleanNegZero(lay.marginDb, 0.05);
  const cleanFanDeltaDb = cleanNegZero(lay.fanDeltaDb, 0.05);
  const isBelowAmbient = lay.splDbaAtReceiver < 20.0;
  const [splDispStr, limDispStr] = isBelowAmbient
    ? ['< 20.0 dBA (below ambient)', lay.broadbandLimitDba.toFixed(0)]
    : lay.splDbaAtReceiver <= lay.broadbandLimitDba
      ? [
          formatDisplayComparison(lay.splDbaAtReceiver, '<=', lay.broadbandLimitDba, 1)[0],
          lay.broadbandLimitDba.toFixed(0),
        ]
      : formatDisplayComparison(lay.splDbaAtReceiver, '>', lay.broadbandLimitDba, 1);

  const receiverFarRight = lay.receiverX > 176;
  const receiverLabelX = receiverFarRight
    ? Math.min(218, lay.receiverX)
    : Math.max(46, lay.receiverX);
  const receiverLabelAnchor = receiverFarRight ? 'end' : 'middle';

  return (
    <div
      className="p-2"
      style={{
        background: 'var(--ground)',
        border: '1px solid var(--line)',
        borderRadius: '2px',
      }}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="micro-label" style={{ color: 'var(--ink-2)' }}>
          CAD-02 // HEMISPHERICAL Q=2 (-8 dB) ACOUSTIC CONTOUR
        </span>
        <span className="tabular-mono text-[10px] font-semibold" style={{ color: statusColor }}>
          {isBelowAmbient
            ? `${splDispStr} / ${limDispStr} dBA`
            : `${splDispStr} / ${limDispStr} dBA (${
                cleanMarginDb > 0
                  ? `+${cleanMarginDb.toFixed(1)}`
                  : cleanMarginDb < 0
                    ? cleanMarginDb.toFixed(1)
                    : lay.marginDb >= 0
                      ? '+0.0'
                      : '0.0'
              } dB)`}
        </span>
      </div>

      <svg
        viewBox="0 0 380 198"
        className="w-full h-auto block"
        role="img"
        aria-label="Log-scaled hemispherical acoustic sound pressure contour versus GIS residential setback"
      >
        <rect x="0" y="0" width="380" height="198" fill="var(--ground)" />

        {/* Crosshair Axes */}
        <line
          x1={lay.cx - lay.maxPx - 8}
          y1={lay.cy}
          x2={lay.cx + lay.maxPx + 14}
          y2={lay.cy}
          stroke="var(--line)"
          strokeWidth="0.7"
          strokeDasharray="3 3"
        />
        <line
          x1={lay.cx}
          y1={lay.cy - lay.maxPx - 6}
          x2={lay.cx}
          y2={lay.cy + lay.maxPx + 6}
          stroke="var(--line)"
          strokeWidth="0.7"
          strokeDasharray="3 3"
        />

        {/* Iso-dBA Rings (outermost first: 42 -> 45 -> 50 -> 55 dBA) */}
        {[...lay.rings].reverse().map((ring) => (
          <circle
            key={`circle-${ring.dba}`}
            cx={lay.cx}
            cy={lay.cy}
            r={ring.svgRadiusPx}
            fill="none"
            stroke={RING_STROKE[ring.tone]}
            strokeWidth={ring.isJurisdictionLimit ? 1.7 : 1.05}
            strokeDasharray={ring.isJurisdictionLimit ? undefined : '3 2'}
            opacity={ring.isJurisdictionLimit ? 0.98 : 0.78}
          />
        ))}

        {/* Staggered Haloed Ring Labels (-145°, -115°, -75°, -42°) */}
        {[...lay.rings].reverse().map((ring) => {
          const spec = RING_LABEL_ANGLES[ring.dba];
          const rad = (spec.deg * Math.PI) / 180;
          const rLbl = ring.svgRadiusPx + spec.radialPad;
          const rawX = lay.cx + rLbl * Math.cos(rad);
          const rawY = lay.cy + rLbl * Math.sin(rad) + spec.yBias;
          const labelX =
            spec.anchor === 'end'
              ? Math.max(66, Math.min(112, rawX))
              : Math.max(116, Math.min(156, rawX));
          const labelY = Math.max(11, Math.min(lay.cy - 8, rawY));

          return (
            <text
              key={`lbl-${ring.dba}`}
              x={labelX}
              y={labelY}
              textAnchor={spec.anchor}
              fill={RING_STROKE[ring.tone]}
              fontSize="6.9"
              fontFamily="var(--font-mono)"
              fontWeight={ring.isJurisdictionLimit ? '700' : '600'}
              paintOrder="stroke"
              stroke="var(--ground)"
              strokeWidth="2.8"
              strokeLinejoin="round"
            >
              {ring.dba} dBA ({Math.round(ring.radiusFt)} ft)
            </text>
          );
        })}

        {/* Dry Cooler Source Reticle at Origin */}
        <rect
          x={lay.cx - 4}
          y={lay.cy - 4}
          width="8"
          height="8"
          fill="var(--ice)"
          stroke="var(--ground)"
          strokeWidth="1"
        />

        {/* Real GIS distToResFt Receiver Setback Line & Marker */}
        <line
          x1={lay.cx + 4}
          y1={lay.cy}
          x2={lay.receiverX}
          y2={lay.receiverY}
          stroke={statusColor}
          strokeWidth="1.4"
        />
        <line
          x1={lay.receiverX}
          y1={lay.cy - 16}
          x2={lay.receiverX}
          y2={lay.cy + 16}
          stroke={statusColor}
          strokeWidth="1.8"
        />
        <circle cx={lay.receiverX} cy={lay.receiverY} r="3.5" fill={statusColor} />
        <text
          x={receiverLabelX}
          y={lay.cy + 29}
          textAnchor={receiverLabelAnchor}
          fill={statusColor}
          fontSize="7.4"
          fontFamily="var(--font-mono)"
          fontWeight="700"
          paintOrder="stroke"
          stroke="var(--ground)"
          strokeWidth="2.8"
          strokeLinejoin="round"
        >
          RES {Math.round(lay.receiverDistFt)} FT [DER]
        </text>

        {/* Right-Hand Engineering Telemetry Box */}
        <g transform="translate(226, 16)">
          <rect
            x="0"
            y="0"
            width="144"
            height="164"
            fill="var(--panel)"
            stroke="var(--line-hi)"
            strokeWidth="0.9"
          />
          <text x="8" y="16" fill="var(--ice)" fontSize="8" fontFamily="var(--font-mono)" fontWeight="700">
            ACOUSTIC TELEMETRY
          </text>
          <line x1="8" y1="22" x2="136" y2="22" stroke="var(--line)" strokeWidth="0.8" />

          <text x="8" y="36" fill="var(--ink-3)" fontSize="7" fontFamily="var(--font-mono)">
            STATUTORY LIMIT
          </text>
          <text x="8" y="47" fill="var(--ink-hi)" fontSize="8.3" fontFamily="var(--font-mono)" fontWeight="600">
            {report.parcel.jur === 'NYC' ? 'NYC § 24-227: 42 dBA' : 'N.J.A.C. 7:29: 50 dBA'}
          </text>

          <text x="8" y="64" fill="var(--ink-3)" fontSize="7" fontFamily="var(--font-mono)">
            {report.parcel.jur === 'NYC' ? '125 HZ OCTAVE (§ 24-232)' : '125 HZ OCTAVE (N.J.A.C. 7:29)'}
          </text>
          <text
            x="8"
            y="75"
            fill={lay.spl125HzDb <= lay.octave125HzLimitDb ? 'var(--veridian)' : 'var(--crimson)'}
            fontSize="8.3"
            fontFamily="var(--font-mono)"
            fontWeight="600"
          >
            {lay.spl125HzDb < 20.0 ? '< 20.0 dB (below ambient)' : `${lay.spl125HzDb.toFixed(1)} / ${lay.octave125HzLimitDb.toFixed(0)} dB`}
          </text>

          <text x="8" y="92" fill="var(--ink-3)" fontSize="7" fontFamily="var(--font-mono)">
            EC FAN LAW (50·log10 r)
          </text>
          <text x="8" y="103" fill="var(--ice)" fontSize="8.3" fontFamily="var(--font-mono)" fontWeight="600">
            {lay.fanRpmPct}% RPM ({cleanFanDeltaDb.toFixed(1)} dB)
          </text>

          <text x="8" y="120" fill="var(--ink-3)" fontSize="7" fontFamily="var(--font-mono)">
            MAEKAWA 125 HZ BARRIER
          </text>
          <text
            x="8"
            y="131"
            fill={lay.resOverlooks ? 'var(--amber)' : 'var(--ink)'}
            fontSize="8"
            fontFamily="var(--font-mono)"
            fontWeight="600"
          >
            {lay.resOverlooks
              ? 'OVERLOOKED -> IL 0.0 dB'
              : `IL ${lay.maekawa125IlDb.toFixed(1)} dB`}
          </text>

          <text x="8" y="148" fill="var(--ink-3)" fontSize="7" fontFamily="var(--font-mono)">
            NEAREST RES ZONE
          </text>
          <text x="8" y="158" fill="var(--ink-2)" fontSize="8" fontFamily="var(--font-mono)">
            {report.parcel.nearestResZone ?? 'RES'} · {Math.round(lay.receiverDistFt)} FT
          </text>
        </g>
      </svg>
    </div>
  );
}
