import { useId } from 'react';
import type { UnderwritingReport } from '../../engine';
import { computeBoxElevationLayout } from '../../atlas/svgGeometry';

const TONE_COLOR = {
  ice: 'var(--ice)',
  veridian: 'var(--veridian)',
  amber: 'var(--amber)',
  crimson: 'var(--crimson)',
} as const;

export function BoxElevationSvg({ report }: { readonly report: UnderwritingReport }) {
  const uid = useId().replace(/:/g, '');
  const gridPatternId = `cad-grid-${uid}`;
  const lay = computeBoxElevationLayout(report);
  const pipeColor = TONE_COLOR[lay.pipeTone];
  const headerColor =
    lay.pipeTone === 'crimson'
      ? 'var(--crimson)'
      : lay.pipeTone === 'amber'
        ? 'var(--amber)'
        : 'var(--veridian)';
  const slabColor = TONE_COLOR[lay.slabTone];
  const upsColor =
    lay.upsStatus === 'FAIL'
      ? 'var(--crimson)'
      : lay.upsStatus === 'WARN'
        ? 'var(--amber)'
        : 'var(--veridian)';

  const isNj = report.parcel.jur === 'NJ';
  const barX = 16;
  const barY = 196;
  const barW = 348;
  const barH = 10;
  const svcX = barX + (lay.serviceMarkerPct / 100) * barW;
  const eprX = barX + (lay.eprMarkerPct / 100) * barW;
  const usedW = (lay.breakerUsedPct / 100) * barW;

  const floodBannerText =
    report.parcel.bfeFt !== null
      ? `▲ FEMA ${report.parcel.floodZone} SFHA · BFE ${report.parcel.bfeFt} FT (SCHEMATIC)`
      : `▲ FEMA ${report.parcel.floodZone} SFHA WATERLINE (SCHEMATIC)`;
  const floodPillW = Math.min(336, Math.max(176, Math.ceil(floodBannerText.length * 4.55 + 12)));

  const svcLabelAbove = !isNj && svcX >= 238;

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
          CAD-01 // 10×7 FT ENCLOSURE ELEVATION & DUAL-LOOP PG{report.stack.fwsGlycolPct}
        </span>
        <span className="tabular-mono text-[10px] font-semibold" style={{ color: headerColor }}>
          AUG 96°F PUE {lay.augPueText} · {lay.augDerateText}
        </span>
      </div>

      <svg
        viewBox="0 0 380 226"
        className="w-full h-auto block"
        role="img"
        aria-label="Parametric 10 by 7 foot enclosure elevation and dual-loop cooling cutaway"
      >
        <defs>
          <pattern id={gridPatternId} width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M 20 0 L 0 0 0 20" fill="none" stroke="var(--line)" strokeWidth="0.4" opacity="0.55" />
          </pattern>
        </defs>
        <rect x="0" y="0" width="380" height="226" fill={`url(#${gridPatternId})`} />

        {/* Ground Slab Hatch Line */}
        <line x1="12" y1="158" x2="368" y2="158" stroke="var(--line-hi)" strokeWidth="1.5" />
        <rect x="12" y="158" width="356" height="12" fill="var(--band)" stroke="var(--line)" strokeWidth="0.6" />
        <text
          x="18"
          y="167"
          fill={slabColor}
          fontSize="7.6"
          fontFamily="var(--font-mono)"
          fontWeight="600"
        >
          SLAB ({isNj ? 'NJ IBC 1607.1' : 'NYCBC 1607.1'}): {lay.slabLoadPsf.toFixed(0)} PSF ({lay.boxCount}× 70 SF) ·{' '}
          <tspan fill={report.parcel.sfha ? 'var(--crimson)' : slabColor}>{lay.floodLabel}</tspan>
        </text>

        {/* Dimension Callout 10'-0" x 7'-0" (or Tandem Dual-Enclosure) */}
        <line x1="22" y1="51" x2={lay.boxCount >= 2 ? 163 : 158} y2="51" stroke="var(--ink-3)" strokeWidth="0.7" />
        <line x1="22" y1="47" x2="22" y2="55" stroke="var(--ink-3)" strokeWidth="0.7" />
        <line
          x1={lay.boxCount >= 2 ? 163 : 158}
          y1="47"
          x2={lay.boxCount >= 2 ? 163 : 158}
          y2="55"
          stroke="var(--ink-3)"
          strokeWidth="0.7"
        />
        <text x="92" y="45" textAnchor="middle" fill="var(--ink-2)" fontSize="7.1" fontFamily="var(--font-mono)">
          {lay.boxCount >= 2
            ? `${lay.boxCount} × 70 SQ FT (${70 * lay.boxCount} SF · 10'-0" × 7'-0" EA)`
            : '10\'-0" × 7\'-0" (70 SQ FT)'}
        </text>

        {/* Tandem Second Enclosure Outline when boxCount >= 2 (>500 kW) */}
        {lay.boxCount >= 2 && (
          <rect
            x="27"
            y="59"
            width="136"
            height="94"
            fill="var(--band)"
            stroke="var(--ice)"
            strokeWidth="1"
            strokeDasharray="3 2"
          />
        )}

        {/* Primary 10x7 ft Locked GPU Enclosure (Left-Center) */}
        <rect
          x="22"
          y="64"
          width="136"
          height="94"
          fill="var(--panel)"
          stroke="var(--ice)"
          strokeWidth="1.3"
        />
        <text
          x="28"
          y="75"
          fill="var(--ink-hi)"
          fontSize="7.8"
          fontFamily="var(--font-mono)"
          fontWeight="700"
        >
          {lay.boxCount > 1 ? `${lay.boxCount}× ` : ''}10×7 POD ({report.podItKw} kW)
        </text>
        <text x="28" y="85" fill="var(--ink-2)" fontSize="7.3" fontFamily="var(--font-mono)">
          INDOOR LOOP: PG25 DLC ({report.stack.itClass})
        </text>

        {/* Internal GPU Racks */}
        <rect x="28" y="91" width="36" height="43" fill="var(--elevated)" stroke="var(--line-hi)" strokeWidth="0.9" />
        <text x="46" y="108" textAnchor="middle" fill="var(--ink)" fontSize="7.2" fontFamily="var(--font-mono)">
          GPU
        </text>
        <text x="46" y="118" textAnchor="middle" fill="var(--ink-2)" fontSize="6.8" fontFamily="var(--font-mono)">
          RACKS
        </text>

        {/* CDU HX (Cross lines strictly confined to x=76..98, y=106..122 so labels are never struck) */}
        <rect x="70" y="91" width="34" height="43" fill="var(--elevated)" stroke={pipeColor} strokeWidth="1" />
        <text x="87" y="101" textAnchor="middle" fill="var(--ink-hi)" fontSize="6.8" fontFamily="var(--font-mono)">
          CDU HX
        </text>
        <line x1="76" y1="106" x2="98" y2="122" stroke={pipeColor} strokeWidth="0.8" />
        <line x1="98" y1="106" x2="76" y2="122" stroke={pipeColor} strokeWidth="0.8" />
        <text x="87" y="130" textAnchor="middle" fill="var(--ink-2)" fontSize="6.5" fontFamily="var(--font-mono)">
          3.0 K
        </text>

        {/* UPS Fire Boundary Box */}
        <rect x="110" y="91" width="42" height="43" fill="var(--elevated)" stroke={upsColor} strokeWidth="1.1" />
        <text x="131" y="101" textAnchor="middle" fill={upsColor} fontSize="7" fontFamily="var(--font-mono)" fontWeight="700">
          UPS
        </text>
        <text x="131" y="113" textAnchor="middle" fill="var(--ink)" fontSize="6.5" fontFamily="var(--font-mono)">
          {report.stack.ups === 'liion_bess' ? 'LI-ION' : report.stack.ups === 'flywheel' ? 'FLYWHL' : 'VRLA'}
        </text>
        <text x="131" y="130" textAnchor="middle" fill={upsColor} fontSize="6.5" fontFamily="var(--font-mono)" fontWeight="600">
          {lay.upsStatus}
        </text>

        {/* Outdoor Dual-Loop Piping (Return y=99, Supply y=114) */}
        <path
          d={lay.coolerMountedOnRoof ? 'M 158 99 L 194 99 L 194 42 L 222 42' : 'M 158 99 L 222 99'}
          fill="none"
          stroke={pipeColor}
          strokeWidth="2"
        />
        <path
          d={lay.coolerMountedOnRoof ? 'M 222 54 L 204 54 L 204 114 L 158 114' : 'M 222 114 L 158 114'}
          fill="none"
          stroke="var(--ice)"
          strokeWidth="1.6"
          strokeDasharray="4 2"
        />
        <text
          x="190"
          y="94"
          textAnchor="middle"
          fill={pipeColor}
          fontSize="6.9"
          fontFamily="var(--font-mono)"
          paintOrder="stroke"
          stroke="var(--ground)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        >
          {lay.returnTempC.toFixed(1)}°C
        </text>
        <text
          x="190"
          y="110"
          textAnchor="middle"
          fill="var(--ice)"
          fontSize="6.6"
          fontFamily="var(--font-mono)"
          paintOrder="stroke"
          stroke="var(--ground)"
          strokeWidth="2.5"
          strokeLinejoin="round"
        >
          {lay.supplyTempC.toFixed(1)}°C PG{report.stack.fwsGlycolPct}
        </text>

        {/* Outdoor Dry Cooler Unit (Yard Pad OR Rooftop Steel Dunnage) */}
        {lay.coolerMountedOnRoof ? (
          <g>
            <rect x="222" y="24" width="138" height="44" fill="var(--panel)" stroke={pipeColor} strokeWidth="1.2" />
            <line x1="230" y1="68" x2="230" y2="158" stroke="var(--amber)" strokeWidth="1.2" strokeDasharray="3 2" />
            <line x1="352" y1="68" x2="352" y2="158" stroke="var(--amber)" strokeWidth="1.2" strokeDasharray="3 2" />
            <text x="291" y="38" textAnchor="middle" fill="var(--ink-hi)" fontSize="8" fontFamily="var(--font-mono)" fontWeight="700">
              {lay.coolerLabel}
            </text>
            <text x="291" y="50" textAnchor="middle" fill="var(--amber)" fontSize="7.2" fontFamily="var(--font-mono)">
              ROOF STEEL DUNNAGE (PE)
            </text>
            <text x="291" y="61" textAnchor="middle" fill="var(--ink-2)" fontSize="7" fontFamily="var(--font-mono)">
              EC FAN: {lay.fanRpmPct}% RPM · PG{report.stack.fwsGlycolPct} ({report.thermal.freezeLoop.freezePointC.toFixed(1)}°C)
            </text>
          </g>
        ) : (
          <g>
            <rect x="222" y="82" width="138" height="76" fill="var(--panel)" stroke={pipeColor} strokeWidth="1.2" />
            <circle cx="250" cy="105" r="8" fill="var(--elevated)" stroke="var(--line-hi)" strokeWidth="1" />
            <circle cx="290" cy="105" r="8" fill="var(--elevated)" stroke="var(--line-hi)" strokeWidth="1" />
            <circle cx="330" cy="105" r="8" fill="var(--elevated)" stroke="var(--line-hi)" strokeWidth="1" />
            <text x="291" y="93" textAnchor="middle" fill="var(--ink-hi)" fontSize="7.8" fontFamily="var(--font-mono)" fontWeight="700">
              {lay.coolerLabel}
            </text>
            <text x="291" y="123" textAnchor="middle" fill="var(--ink-2)" fontSize="6.9" fontFamily="var(--font-mono)">
              EC FAN: {lay.fanRpmPct}% RPM · OUTDOOR PG{report.stack.fwsGlycolPct}
            </text>
            <text x="291" y="132" textAnchor="middle" fill={upsColor} fontSize="6.6" fontFamily="var(--font-mono)">
              {lay.upsLabel}
            </text>
          </g>
        )}

        {/* Electrical Breaker Utilization Bar + Host Service Tick + Jurisdiction Permit Rule */}
        <text x={barX} y={barY - 5} fill="var(--ink-2)" fontSize="7.4" fontFamily="var(--font-mono)">
          MAIN BUS: {lay.voltageLabel} · COMMITTED {Math.round(lay.committedKva)} kVA
        </text>
        <rect
          x={barX}
          y={barY}
          width={barW}
          height={barH}
          fill="var(--elevated)"
          stroke="var(--line-hi)"
          strokeWidth="0.8"
        />
        <rect
          x={barX}
          y={barY}
          width={usedW}
          height={barH}
          fill={lay.committedKva > lay.serviceKva ? 'var(--crimson)' : 'var(--ice)'}
          opacity="0.85"
        />

        {/* Host Service Capacity Tick Marker */}
        <line
          x1={svcX}
          y1={barY - 3.5}
          x2={svcX}
          y2={barY + barH + 3.5}
          stroke="var(--ink-hi)"
          strokeWidth="1.6"
        />
        {svcLabelAbove ? (
          <text
            x={Math.min(barX + barW, Math.max(256, svcX))}
            y={barY - 5}
            textAnchor={svcX > barX + barW - 36 ? 'end' : 'middle'}
            fill="var(--ink-hi)"
            fontSize="7.2"
            fontFamily="var(--font-mono)"
            fontWeight="700"
          >
            SVC {Math.round(lay.serviceKva)} kVA
          </text>
        ) : (
          <text
            x={
              isNj
                ? Math.min(barX + barW, Math.max(barX + 210, svcX))
                : Math.max(barX + 30, Math.min(148, svcX))
            }
            y={barY + barH + 13}
            textAnchor={svcX > barX + barW - 36 ? 'end' : 'middle'}
            fill="var(--ink-hi)"
            fontSize="7.2"
            fontFamily="var(--font-mono)"
            fontWeight="700"
          >
            SVC {Math.round(lay.serviceKva)} kVA
          </text>
        )}

        {/* NYC 1,000 kVA DOB EPR Cliff vs NJ N.J.A.C. 5:23 UCC 20d Rule */}
        {isNj ? (
          <text
            x={barX}
            y={barY + barH + 13}
            fill="var(--veridian)"
            fontSize="7.3"
            fontFamily="var(--font-mono)"
            fontWeight="600"
          >
            NJ N.J.A.C. 5:23 UCC (20d — NO NYC EPR)
          </text>
        ) : (
          <g>
            <line
              x1={eprX}
              y1={barY - 4}
              x2={eprX}
              y2={barY + barH + 4}
              stroke="var(--crimson)"
              strokeWidth="1.5"
              strokeDasharray="2 2"
            />
            <text
              x={Math.min(barX + barW - 4, Math.max(barX + 185, eprX))}
              y={barY + barH + 13}
              textAnchor={eprX > barX + barW - 68 ? 'end' : 'middle'}
              fill={lay.eprTriggered ? 'var(--crimson)' : 'var(--amber)'}
              fontSize="7.3"
              fontFamily="var(--font-mono)"
              fontWeight="600"
            >
              1,000 kVA DOB EPR ({lay.eprTriggered ? 'TRIGGERED +55d' : 'BYPASSED'})
            </text>
          </g>
        )}

        {/* FEMA SFHA Flood Waterline Overlay — Rendered LAST so equipment never occludes it */}
        {lay.showFloodWaterline && (
          <g>
            <rect x="12" y="146.5" width="356" height="11.5" fill="var(--crimson)" opacity="0.18" />
            <line
              x1="12"
              y1="146.5"
              x2="368"
              y2="146.5"
              stroke="var(--crimson)"
              strokeWidth="1.2"
              strokeDasharray="5 3"
            />
            <rect
              x="18"
              y="135.5"
              width={floodPillW}
              height="10.5"
              rx="1.5"
              fill="var(--ground)"
              stroke="var(--crimson)"
              strokeWidth="0.9"
            />
            <text
              x="23"
              y="143.1"
              fill="var(--crimson)"
              fontSize="7.2"
              fontFamily="var(--font-mono)"
              fontWeight="700"
            >
              {floodBannerText}
            </text>
          </g>
        )}
      </svg>
    </div>
  );
}
