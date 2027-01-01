import { memo, useEffect, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
  type PositionAnchor,
  type StyleSpecification,
} from 'maplibre-gl';
import type {
  GeoJsonFeatureCollection,
  HubRecord,
  HubsAndBenchmarks,
  IxpId,
  ParcelRecord,
} from '../engine';
import {
  computeRoutedL3RttMs,
  computeSmf28FloorRttMs,
  haversineKm,
} from '../engine';
import {
  buildGeodesicArc,
  type AtlasParcelEval,
  type OverlayToggles,
  type RealityViewMode,
} from '../atlas/atlasModel';

export type BasemapTier = 'OFM-PATCHED' | 'CARTO' | 'WIREFRAME';
export type ThemeMode = 'dark' | 'light';

export interface MapCameraPadding {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface OptimalDiffArc {
  readonly from: readonly [number, number];
  readonly to: readonly [number, number];
  readonly label: string;
  readonly deltaSummary?: string;
}

export interface CorridorMapProps {
  readonly parcels: readonly ParcelRecord[];
  readonly evals: readonly AtlasParcelEval[];
  readonly visibleIndices: ReadonlySet<number>;
  readonly selectedParcelId: string | null;
  readonly onSelectParcel: (parcelId: string) => void;
  readonly viewMode: RealityViewMode;
  readonly overlays: OverlayToggles;
  readonly theme: ThemeMode;
  readonly hubsAndBenchmarks: HubsAndBenchmarks;
  readonly conedNetworks: GeoJsonFeatureCollection;
  readonly njUtilities: GeoJsonFeatureCollection;
  readonly corridorWireframe: GeoJsonFeatureCollection;
  readonly flyToTarget: { readonly lon: number; readonly lat: number; readonly zoom?: number; readonly seq: number } | null;
  readonly optimalDiffArc?: OptimalDiffArc | null;
  readonly cameraPadding?: MapCameraPadding;
}

const DEFAULT_CAMERA_PADDING: MapCameraPadding = {
  top: 72,
  bottom: 116,
  left: 56,
  right: 56,
};

const OPTIMAL_DIFF_PADDING: MapCameraPadding = {
  top: 84,
  bottom: 60,
  left: 68,
  right: 68,
};

const IXP_MARKER_LAYOUT: Record<
  IxpId,
  {
    readonly anchor: PositionAnchor;
    readonly offset: [number, number];
    readonly diamondOnRight: boolean;
  }
> = {
  '32AOFA': { anchor: 'bottom-left', offset: [2, -3], diamondOnRight: false },
  '60HUD': { anchor: 'top-left', offset: [2, 4], diamondOnRight: false },
  '111_8TH': { anchor: 'left', offset: [3, -2], diamondOnRight: false },
  EQX_NY4: { anchor: 'top-right', offset: [-2, 3], diamondOnRight: true },
  CS_NY2: { anchor: 'bottom-left', offset: [2, -3], diamondOnRight: false },
  '165HALSEY': { anchor: 'left', offset: [3, 2], diamondOnRight: false },
};

const OFM_DARK_STYLE = 'https://tiles.openfreemap.org/styles/dark';
const OFM_LIGHT_STYLE = 'https://tiles.openfreemap.org/styles/positron';
const CARTO_DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const CARTO_LIGHT_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

type MapGeoJsonData = Parameters<GeoJSONSource['setData']>[0];

interface SimpleGeoFeature {
  readonly type: 'Feature';
  readonly geometry: {
    readonly type: 'Point' | 'LineString';
    readonly coordinates: unknown;
  };
  readonly properties: Record<string, unknown>;
}

interface SimpleGeoFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly SimpleGeoFeature[];
}

function detectInitialDeepLinkParcel(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
    const nav = performance.getEntriesByType('navigation')[0];
    if (nav && typeof nav.name === 'string') {
      const hashIdx = nav.name.indexOf('#');
      if (hashIdx === -1) return false;
      return /(?:^#|[?&])parcel=[^&]+/.test(nav.name.slice(hashIdx));
    }
  }
  return /(?:^#|[?&])parcel=[^&]+/.test(window.location.hash);
}

function buildWireframeStyle(
  corridorWireframe: GeoJsonFeatureCollection,
  theme: ThemeMode,
): StyleSpecification {
  const isDark = theme === 'dark';
  return {
    version: 8,
    name: 'Antemyth Corridor Wireframe',
    sources: {
      'corridor-wireframe': {
        type: 'geojson',
        data: corridorWireframe as unknown as MapGeoJsonData,
      },
    },
    layers: [
      {
        id: 'wireframe-water',
        type: 'background',
        paint: {
          'background-color': isDark ? '#050506' : '#dce2e6',
        },
      },
      {
        id: 'wireframe-land',
        type: 'fill',
        source: 'corridor-wireframe',
        paint: {
          'fill-color': isDark ? '#0e1116' : '#f1f3f5',
          'fill-opacity': 1,
        },
      },
      {
        id: 'wireframe-borders',
        type: 'line',
        source: 'corridor-wireframe',
        paint: {
          'line-color': isDark ? '#252931' : '#b8c2cc',
          'line-width': 1,
        },
      },
    ],
  };
}

/**
 * Deterministic OpenFreeMap style.load patch fixing dark/paper water and land luminance.
 */
export function applyAntemythBasemapPatch(map: MapLibreMap, theme: ThemeMode): void {
  const style = map.getStyle();
  if (!style || !Array.isArray(style.layers)) return;
  const isDark = theme === 'dark';

  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();
    const srcLayer =
      'source-layer' in layer && typeof layer['source-layer'] === 'string'
        ? layer['source-layer'].toLowerCase()
        : '';

    try {
      if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', isDark ? '#0b0c0f' : '#f7f7f5');
      } else if (
        layer.type === 'fill' &&
        (id.includes('water') || id.includes('ocean') || srcLayer === 'water')
      ) {
        map.setPaintProperty(layer.id, 'fill-color', isDark ? '#050506' : '#dce2e6');
      } else if (
        layer.type === 'line' &&
        (id.includes('waterway') || srcLayer === 'waterway')
      ) {
        map.setPaintProperty(layer.id, 'line-color', isDark ? '#050506' : '#cfd7dc');
      } else if (layer.type === 'fill' && id.includes('landuse_residential')) {
        map.setPaintProperty(layer.id, 'fill-color', isDark ? '#0f1116' : '#eff1ef');
      } else if (layer.type === 'fill' && (id.includes('park') || id.includes('wood') || id.includes('grass'))) {
        map.setPaintProperty(layer.id, 'fill-color', isDark ? '#0d1210' : '#e4eae4');
      } else if (layer.type === 'fill' && (id.includes('building') || srcLayer === 'building')) {
        map.setPaintProperty(layer.id, 'fill-color', isDark ? '#13171d' : '#e6eaec');
        map.setPaintProperty(layer.id, 'fill-outline-color', isDark ? '#23272d' : '#cbd2d8');
      } else if (layer.type === 'line' && (id.includes('highway_motorway') || id.includes('motorway'))) {
        map.setPaintProperty(layer.id, 'line-color', isDark ? '#2c333f' : '#b3bec7');
      } else if (layer.type === 'line' && (id.includes('highway_major') || id.includes('trunk') || id.includes('primary'))) {
        map.setPaintProperty(layer.id, 'line-color', isDark ? '#222831' : '#c5cdd4');
      } else if (layer.type === 'line' && (id.includes('highway_minor') || id.includes('road') || id.includes('street'))) {
        map.setPaintProperty(layer.id, 'line-color', isDark ? '#181c23' : '#dadfe3');
      } else if (layer.type === 'line' && id.includes('boundary_state')) {
        map.setPaintProperty(layer.id, 'line-color', isDark ? '#8fb8de' : '#1d62a6');
        map.setPaintProperty(layer.id, 'line-opacity', 0.32);
      } else if (layer.type === 'symbol' && (id.includes('place') || id.includes('label') || id.includes('city'))) {
        map.setPaintProperty(layer.id, 'text-color', isDark ? '#6e7c89' : '#556370');
        map.setPaintProperty(layer.id, 'text-halo-color', isDark ? '#050506' : '#f7f7f5');
      }
    } catch {
      // Ignore layers whose paint schema lacks a specific property
    }
  }
}

function buildParcelsGeoJson(
  parcels: readonly ParcelRecord[],
  evals: readonly AtlasParcelEval[],
  visibleIndices: ReadonlySet<number>,
): SimpleGeoFeatureCollection {
  const features: SimpleGeoFeature[] = new Array<SimpleGeoFeature>(parcels.length);
  for (let i = 0; i < parcels.length; i++) {
    const p = parcels[i];
    const ev = evals[i];
    if (!p || !ev) continue;
    features[i] = {
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [p.lon, p.lat],
      },
      properties: {
        id: p.id,
        jur: p.jur,
        addr: p.addr,
        submarket: p.submarket,
        muni: p.muni,
        bldgSf: p.bldgSf,
        naivePass: ev.naivePass ? 1 : 0,
        verdict: ev.verdict,
        inFilter: visibleIndices.has(i) ? 1 : 0,
        sfha: p.sfha ? 1 : 0,
        floodZone: p.floodZone,
        spareKw: Math.round(ev.realitySpareKw),
        naiveSpareKw: Math.round(ev.naiveSpareKw),
        allIn: ev.allInUsdKwh,
        ll97: ev.ll97Annual2024Usd,
        failReason: ev.primaryFailReason ?? '',
        isPareto: ev.isPareto ? 1 : 0,
      },
    };
  }
  return { type: 'FeatureCollection', features };
}

function getParcelColorExpression(
  viewMode: RealityViewMode,
  theme: ThemeMode,
): ExpressionSpecification {
  const isDark = theme === 'dark';
  const passColor = isDark ? '#5fb894' : '#1f7a56';
  const warnColor = isDark ? '#e9a25c' : '#a5470e';
  const failColor = isDark ? '#d95f5f' : '#b42c2c';
  const dimColor = isDark ? '#383f4a' : '#aeb7c2';
  const iceColor = isDark ? '#8fb8de' : '#1d62a6';

  if (viewMode === 'naive') {
    return [
      'case',
      ['==', ['get', 'inFilter'], 0],
      dimColor,
      ['==', ['get', 'naivePass'], 1],
      iceColor,
      dimColor,
    ];
  }

  return [
    'case',
    ['==', ['get', 'inFilter'], 0],
    dimColor,
    ['==', ['get', 'verdict'], 'PASS'],
    passColor,
    ['==', ['get', 'verdict'], 'WARN'],
    warnColor,
    failColor,
  ];
}

function getParcelOpacityExpression(viewMode: RealityViewMode): ExpressionSpecification {
  if (viewMode === 'naive') {
    return [
      'case',
      ['==', ['get', 'inFilter'], 0],
      0.08,
      ['==', ['get', 'naivePass'], 1],
      0.86,
      0.22,
    ];
  }
  return [
    'case',
    ['==', ['get', 'inFilter'], 0],
    0.07,
    ['==', ['get', 'verdict'], 'PASS'],
    0.94,
    ['==', ['get', 'verdict'], 'WARN'],
    0.78,
    0.34,
  ];
}

function getParcelRadiusExpression(viewMode: RealityViewMode): ExpressionSpecification {
  if (viewMode === 'naive') {
    return [
      'interpolate',
      ['linear'],
      ['zoom'],
      9,
      ['case', ['==', ['get', 'naivePass'], 1], 2.5, 1.8],
      11.5,
      ['case', ['==', ['get', 'naivePass'], 1], 3.7, 2.5],
      14,
      ['case', ['==', ['get', 'naivePass'], 1], 5.6, 3.8],
    ];
  }
  return [
    'interpolate',
    ['linear'],
    ['zoom'],
    9,
    ['case', ['==', ['get', 'verdict'], 'PASS'], 2.9, ['==', ['get', 'verdict'], 'WARN'], 2.3, 1.7],
    11.5,
    ['case', ['==', ['get', 'verdict'], 'PASS'], 4.3, ['==', ['get', 'verdict'], 'WARN'], 3.4, 2.4],
    14,
    ['case', ['==', ['get', 'verdict'], 'PASS'], 6.4, ['==', ['get', 'verdict'], 'WARN'], 5.0, 3.5],
  ];
}

export const CorridorMap = memo(function CorridorMap({
  parcels,
  evals,
  visibleIndices,
  selectedParcelId,
  onSelectParcel,
  viewMode,
  overlays,
  theme,
  hubsAndBenchmarks,
  conedNetworks,
  njUtilities,
  corridorWireframe,
  flyToTarget,
  optimalDiffArc = null,
  cameraPadding,
}: CorridorMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const ixpMarkersRef = useRef<Marker[]>([]);
  const arcLabelMarkersRef = useRef<Marker[]>([]);

  const initialDeepLinkRef = useRef<boolean>(
    Boolean(selectedParcelId && detectInitialDeepLinkParcel()),
  );
  const didFrameInitialDeepLinkRef = useRef<boolean>(false);
  const clickedOnMapParcelIdRef = useRef<string | null>(null);
  const lastHandledFlySeqRef = useRef<number | null>(null);

  const [basemapTier, setBasemapTier] = useState<BasemapTier>('OFM-PATCHED');
  const [focusedIxpId, setFocusedIxpId] = useState<IxpId | null>(null);
  const [hoveredNetwork, setHoveredNetwork] = useState<{
    readonly network: string;
    readonly borough: string;
    readonly lsrvStatus: string;
    readonly isNws: boolean;
    readonly remainingMw: number;
    readonly loadCurveUrl: string | null;
  } | null>(null);

  const tierRef = useRef<BasemapTier>('OFM-PATCHED');
  const styleReadyRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const onSelectRef = useRef(onSelectParcel);
  onSelectRef.current = onSelectParcel;

  const latestRef = useRef({
    parcels,
    evals,
    visibleIndices,
    selectedParcelId,
    viewMode,
    overlays,
    theme,
    hubsAndBenchmarks,
    conedNetworks,
    njUtilities,
    corridorWireframe,
    focusedIxpId,
    optimalDiffArc,
    cameraPadding,
    flyToTarget,
  });
  latestRef.current = {
    parcels,
    evals,
    visibleIndices,
    selectedParcelId,
    viewMode,
    overlays,
    theme,
    hubsAndBenchmarks,
    conedNetworks,
    njUtilities,
    corridorWireframe,
    focusedIxpId,
    optimalDiffArc,
    cameraPadding,
    flyToTarget,
  };

  const resolvePrimaryHub = (parcel: ParcelRecord): HubRecord | null => {
    const cur = latestRef.current;
    const hubs = cur.hubsAndBenchmarks.ixpHubs;
    const primaryId = cur.focusedIxpId ?? parcel.nearestIxpId;
    return hubs.find((h) => h.id === primaryId) ?? hubs[0] ?? null;
  };

  const frameParcelCamera = (
    map: MapLibreMap,
    parcel: ParcelRecord,
    opts: { readonly zoom?: number; readonly duration: number; readonly onlyIfOutsideSafeArea?: boolean },
  ) => {
    const cur = latestRef.current;
    if (cur.optimalDiffArc) return;
    const pad = cur.cameraPadding ?? DEFAULT_CAMERA_PADDING;

    if (cur.overlays.ixpFiber) {
      const primaryHub = resolvePrimaryHub(parcel);
      if (primaryHub) {
        if (opts.onlyIfOutsideSafeArea) {
          const el = map.getContainer();
          const w = el.clientWidth;
          const h = el.clientHeight;
          const insideSafe = (lon: number, lat: number, margin: number): boolean => {
            const pt = map.project([lon, lat]);
            return (
              pt.x >= pad.left + margin &&
              pt.x <= w - pad.right - margin &&
              pt.y >= pad.top + margin &&
              pt.y <= h - pad.bottom - margin
            );
          };
          const arcCoords = buildGeodesicArc([parcel.lon, parcel.lat], [primaryHub.lon, primaryHub.lat], 16);
          const mid = arcCoords[Math.floor(arcCoords.length / 2)] ?? [
            (parcel.lon + primaryHub.lon) * 0.5,
            (parcel.lat + primaryHub.lat) * 0.5,
          ];
          if (
            insideSafe(parcel.lon, parcel.lat, 18) &&
            insideSafe(primaryHub.lon, primaryHub.lat, 18) &&
            insideSafe(mid[0], mid[1], 56)
          ) {
            return;
          }
        }

        const minLon = Math.min(parcel.lon, primaryHub.lon);
        const maxLon = Math.max(parcel.lon, primaryHub.lon);
        const minLat = Math.min(parcel.lat, primaryHub.lat);
        const maxLat = Math.max(parcel.lat, primaryHub.lat);
        if (Math.hypot(maxLon - minLon, maxLat - minLat) >= 0.0018) {
          map.fitBounds(
            [
              [minLon, minLat],
              [maxLon, maxLat],
            ],
            { padding: pad, maxZoom: 13.2, duration: opts.duration, essential: true },
          );
          return;
        }
      }
    }

    if (opts.onlyIfOutsideSafeArea) {
      const el = map.getContainer();
      const pt = map.project([parcel.lon, parcel.lat]);
      if (
        pt.x >= pad.left + 20 &&
        pt.x <= el.clientWidth - pad.right - 20 &&
        pt.y >= pad.top + 20 &&
        pt.y <= el.clientHeight - pad.bottom - 20
      ) {
        return;
      }
    }

    map.flyTo({
      center: [parcel.lon, parcel.lat],
      zoom: Math.max(map.getZoom(), opts.zoom ?? 13.0),
      padding: pad,
      duration: opts.duration,
      essential: true,
    });
  };

  const syncSelectionAndArcsRef = useRef<(map: MapLibreMap) => void>(() => {});
  syncSelectionAndArcsRef.current = (map: MapLibreMap) => {
    const cur = latestRef.current;
    const selected = cur.selectedParcelId
      ? cur.parcels.find((p) => p.id === cur.selectedParcelId) ?? null
      : null;

    const selSrc = map.getSource('selected-parcel-src') as GeoJSONSource | undefined;
    if (selSrc) {
      selSrc.setData({
        type: 'FeatureCollection',
        features: selected
          ? [
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [selected.lon, selected.lat] },
                properties: { id: selected.id },
              },
            ]
          : [],
      } as unknown as MapGeoJsonData);
    }

    for (const m of arcLabelMarkersRef.current) m.remove();
    arcLabelMarkersRef.current = [];

    const arcFeatures: SimpleGeoFeature[] = [];
    if (selected && cur.overlays.ixpFiber) {
      const hubs = cur.hubsAndBenchmarks.ixpHubs;
      const targetHubs: HubRecord[] = [];
      if (cur.focusedIxpId) {
        const focused = hubs.find((h) => h.id === cur.focusedIxpId);
        if (focused) targetHubs.push(focused);
      } else {
        const desiredIds: IxpId[] = [selected.nearestIxpId, '60HUD', 'EQX_NY4'];
        for (const id of desiredIds) {
          const found = hubs.find((h) => h.id === id);
          if (found && !targetHubs.some((t) => t.id === found.id)) {
            targetHubs.push(found);
          }
        }
      }

      targetHubs.forEach((hub, idx) => {
        const distKm = haversineKm(selected.lat, selected.lon, hub.lat, hub.lon);
        const floorMs = computeSmf28FloorRttMs(distKm);
        const l3Ms = computeRoutedL3RttMs(distKm);
        const coords = buildGeodesicArc([selected.lon, selected.lat], [hub.lon, hub.lat], 26);
        const isPrimary = idx === 0;
        arcFeatures.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: coords },
          properties: {
            kind: 'fiber',
            primary: isPrimary ? 1 : 0,
            hubId: hub.id,
          },
        });

        const mid = coords[Math.floor(coords.length / 2)];
        if (mid && isPrimary) {
          const dx = hub.lon - selected.lon;
          const dy = hub.lat - selected.lat;
          const segLen = Math.hypot(dx, dy) || 1;
          let perpX = -dy / segLen;
          let perpY = -dx / segLen;
          let nearHubPin = false;
          for (const h of hubs) {
            const dLon = mid[0] - h.lon;
            const dLat = mid[1] - h.lat;
            if (Math.hypot(dLon, dLat) < 0.024) {
              nearHubPin = true;
              if (dLat >= 0) perpY = -Math.abs(perpY) - 0.55;
              else perpY = Math.abs(perpY) + 0.55;
              if (dLon <= 0.01) perpX = -Math.abs(perpX) - 0.35;
              break;
            }
          }
          const mag = Math.hypot(perpX, perpY) || 1;
          const offsetPx = nearHubPin ? 24 : 15;
          const ox = Math.round((perpX / mag) * offsetPx);
          const oy = Math.round((perpY / mag) * offsetPx);

          const el = document.createElement('div');
          el.className = 'tabular-mono';
          el.style.cssText = [
            'pointer-events:none',
            'z-index:10',
            'background:var(--panel)',
            'border:1px solid var(--ice)',
            'color:var(--ink-hi)',
            'font-size:9px',
            'line-height:1.2',
            'padding:2px 5px',
            'border-radius:2px',
            'white-space:nowrap',
          ].join(';');
          el.textContent = `${hub.shortName} · ${floorMs.toFixed(2)}ms FLR / ${l3Ms.toFixed(2)}ms L3`;
          const marker = new Marker({ element: el, anchor: 'center', offset: [ox, oy] })
            .setLngLat(mid)
            .addTo(map);
          arcLabelMarkersRef.current.push(marker);
        }
      });
    }

    const optimalArcFeatures: SimpleGeoFeature[] = [];
    const optimalEndpointFeatures: SimpleGeoFeature[] = [];

    if (cur.optimalDiffArc) {
      const coords = buildGeodesicArc(cur.optimalDiffArc.from, cur.optimalDiffArc.to, 32);
      optimalArcFeatures.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { kind: 'optimal' },
      });
      optimalEndpointFeatures.push(
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: cur.optimalDiffArc.from },
          properties: { role: 'from' },
        },
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: cur.optimalDiffArc.to },
          properties: { role: 'to' },
        },
      );

      const mid = coords[Math.floor(coords.length / 2)];
      if (mid) {
        const el = document.createElement('div');
        el.className = 'tabular-mono';
        el.style.cssText = [
          'pointer-events:none',
          'z-index:15',
          'background:var(--panel)',
          'border:1px solid var(--veridian)',
          'color:var(--ink-hi)',
          'font-size:9.5px',
          'font-weight:600',
          'padding:3px 7px',
          'border-radius:2px',
          'white-space:nowrap',
        ].join(';');
        const mainLine = document.createElement('div');
        mainLine.style.color = 'var(--veridian)';
        mainLine.textContent = cur.optimalDiffArc.label;
        el.appendChild(mainLine);
        if (cur.optimalDiffArc.deltaSummary) {
          const subLine = document.createElement('div');
          subLine.style.cssText = 'color:var(--ink-2);font-size:8.5px;margin-top:1px;';
          subLine.textContent = cur.optimalDiffArc.deltaSummary;
          el.appendChild(subLine);
        }
        const marker = new Marker({ element: el, anchor: 'center', offset: [0, -22] })
          .setLngLat(mid)
          .addTo(map);
        arcLabelMarkersRef.current.push(marker);
      }
    }

    const arcSrc = map.getSource('fiber-arcs-src') as GeoJSONSource | undefined;
    if (arcSrc) {
      arcSrc.setData({
        type: 'FeatureCollection',
        features: arcFeatures,
      } as unknown as MapGeoJsonData);
    }

    const optArcSrc = map.getSource('optimal-diff-src') as GeoJSONSource | undefined;
    if (optArcSrc) {
      optArcSrc.setData({
        type: 'FeatureCollection',
        features: optimalArcFeatures,
      } as unknown as MapGeoJsonData);
    }

    const optEndSrc = map.getSource('optimal-diff-endpoints-src') as GeoJSONSource | undefined;
    if (optEndSrc) {
      optEndSrc.setData({
        type: 'FeatureCollection',
        features: optimalEndpointFeatures,
      } as unknown as MapGeoJsonData);
    }
  };

  const syncHtmlMarkersRef = useRef<(map: MapLibreMap) => void>(() => {});
  syncHtmlMarkersRef.current = (map: MapLibreMap) => {
    const cur = latestRef.current;

    for (const m of ixpMarkersRef.current) m.remove();
    ixpMarkersRef.current = [];
    if (cur.overlays.ixpFiber) {
      for (const hub of cur.hubsAndBenchmarks.ixpHubs) {
        const isFocused = cur.focusedIxpId === hub.id;
        const layout = IXP_MARKER_LAYOUT[hub.id] ?? {
          anchor: 'left' as PositionAnchor,
          offset: [3, 0] as [number, number],
          diamondOnRight: false,
        };

        const wrap = document.createElement('button');
        wrap.type = 'button';
        wrap.title = `${hub.name} (${hub.netCount} nets, ${hub.ixCount} IXs) — Click to lock geodesic fiber arc`;
        wrap.style.cssText = [
          'display:flex',
          'align-items:center',
          'gap:4px',
          'z-index:5',
          'background:transparent',
          'border:none',
          'padding:0',
          'cursor:pointer',
        ].join(';');

        const diamond = document.createElement('span');
        diamond.style.cssText = [
          'width:8px',
          'height:8px',
          'transform:rotate(45deg)',
          `background:${isFocused ? 'var(--ink-hi)' : 'var(--ice)'}`,
          'border:1px solid var(--ground)',
          'display:inline-block',
          'flex-shrink:0',
        ].join(';');

        const tag = document.createElement('span');
        tag.className = 'tabular-mono';
        tag.style.cssText = [
          'font-size:9px',
          'font-weight:600',
          'padding:1px 4px',
          'border-radius:2px',
          `background:${isFocused ? 'var(--ice)' : 'var(--band)'}`,
          `color:${isFocused ? 'var(--ground)' : 'var(--ink)'}`,
          `border:1px solid ${isFocused ? 'var(--ice)' : 'var(--line-hi)'}`,
          'white-space:nowrap',
        ].join(';');
        tag.textContent = hub.shortName;

        if (layout.diamondOnRight) {
          wrap.appendChild(tag);
          wrap.appendChild(diamond);
        } else {
          wrap.appendChild(diamond);
          wrap.appendChild(tag);
        }

        wrap.addEventListener('click', (ev) => {
          ev.stopPropagation();
          setFocusedIxpId((prev) => (prev === hub.id ? null : hub.id));
        });

        ixpMarkersRef.current.push(
          new Marker({ element: wrap, anchor: layout.anchor, offset: layout.offset })
            .setLngLat([hub.lon, hub.lat])
            .addTo(map),
        );
      }
    }
  };

  const syncDataLayersRef = useRef<(map: MapLibreMap) => void>(() => {});
  syncDataLayersRef.current = (map: MapLibreMap) => {
    const cur = latestRef.current;
    const isDark = cur.theme === 'dark';

    // 1. ConEd 89 Networks & 12 NWS Overlay
    if (!map.getSource('coned-networks-src')) {
      map.addSource('coned-networks-src', {
        type: 'geojson',
        data: cur.conedNetworks as unknown as MapGeoJsonData,
      });
    }
    if (!map.getLayer('coned-networks-fill')) {
      map.addLayer({
        id: 'coned-networks-fill',
        type: 'fill',
        source: 'coned-networks-src',
        layout: {
          visibility: cur.overlays.conedNetworks ? 'visible' : 'none',
        },
        paint: {
          'fill-color': [
            'case',
            ['==', ['get', 'isNws'], true],
            isDark ? '#d95f5f' : '#b42c2c',
            ['==', ['get', 'isLsrv'], true],
            isDark ? '#e9a25c' : '#a5470e',
            isDark ? '#8fb8de' : '#1d62a6',
          ],
          'fill-opacity': [
            'case',
            ['==', ['get', 'isNws'], true],
            0.22,
            ['==', ['get', 'isLsrv'], true],
            0.12,
            0.05,
          ],
        },
      });
      map.addLayer({
        id: 'coned-networks-line',
        type: 'line',
        source: 'coned-networks-src',
        layout: {
          visibility: cur.overlays.conedNetworks ? 'visible' : 'none',
        },
        paint: {
          'line-color': [
            'case',
            ['==', ['get', 'isNws'], true],
            isDark ? '#e9a25c' : '#a5470e',
            isDark ? '#3a4654' : '#8596a6',
          ],
          'line-width': ['case', ['==', ['get', 'isNws'], true], 1.4, 0.75],
          'line-opacity': 0.75,
        },
      });
    }

    // 2. NJ Utility Boundaries Overlay
    if (!map.getSource('nj-utilities-src')) {
      map.addSource('nj-utilities-src', {
        type: 'geojson',
        data: cur.njUtilities as unknown as MapGeoJsonData,
      });
    }
    if (!map.getLayer('nj-utilities-fill')) {
      map.addLayer({
        id: 'nj-utilities-fill',
        type: 'fill',
        source: 'nj-utilities-src',
        layout: {
          visibility: cur.overlays.njUtilities ? 'visible' : 'none',
        },
        paint: {
          'fill-color': [
            'match',
            ['get', 'code'],
            'PSEG',
            isDark ? '#5fb894' : '#1f7a56',
            'RECO',
            isDark ? '#e9a25c' : '#a5470e',
            'JCPL',
            isDark ? '#8fb8de' : '#1d62a6',
            'MUNI',
            isDark ? '#d95f5f' : '#b42c2c',
            isDark ? '#6e7c89' : '#556370',
          ],
          'fill-opacity': 0.11,
        },
      });
      map.addLayer({
        id: 'nj-utilities-line',
        type: 'line',
        source: 'nj-utilities-src',
        layout: {
          visibility: cur.overlays.njUtilities ? 'visible' : 'none',
        },
        paint: {
          'line-color': [
            'match',
            ['get', 'code'],
            'PSEG',
            isDark ? '#5fb894' : '#1f7a56',
            'RECO',
            isDark ? '#e9a25c' : '#a5470e',
            'JCPL',
            isDark ? '#8fb8de' : '#1d62a6',
            isDark ? '#d95f5f' : '#b42c2c',
          ],
          'line-width': 1.2,
          'line-dasharray': [3, 2],
          'line-opacity': 0.78,
        },
      });
    }

    // 3. Hudson River ISO Seam Line
    const seamFc: SimpleGeoFeatureCollection = {
      type: 'FeatureCollection',
      features: cur.hubsAndBenchmarks.hudsonIsoSeam
        ? [cur.hubsAndBenchmarks.hudsonIsoSeam as unknown as SimpleGeoFeature]
        : [],
    };
    if (!map.getSource('hudson-seam-src')) {
      map.addSource('hudson-seam-src', {
        type: 'geojson',
        data: seamFc as unknown as MapGeoJsonData,
      });
    }
    if (!map.getLayer('hudson-seam-line')) {
      map.addLayer({
        id: 'hudson-seam-line',
        type: 'line',
        source: 'hudson-seam-src',
        layout: {
          visibility: cur.overlays.hudsonSeam ? 'visible' : 'none',
        },
        paint: {
          'line-color': isDark ? '#8fb8de' : '#1b5fa3',
          'line-width': 1.8,
          'line-dasharray': [5, 3],
          'line-opacity': 0.88,
        },
      });
    }

    // 4. Real Corridor Parcels (Single GeoJSON Source)
    const parcelsGeo = buildParcelsGeoJson(cur.parcels, cur.evals, cur.visibleIndices);
    const parcelsSrc = map.getSource('parcels-source') as GeoJSONSource | undefined;
    if (parcelsSrc) {
      parcelsSrc.setData(parcelsGeo as unknown as MapGeoJsonData);
    } else {
      map.addSource('parcels-source', {
        type: 'geojson',
        data: parcelsGeo as unknown as MapGeoJsonData,
      });
    }

    if (!map.getLayer('parcels-sfha-ring')) {
      map.addLayer({
        id: 'parcels-sfha-ring',
        type: 'circle',
        source: 'parcels-source',
        filter: ['==', ['get', 'sfha'], 1],
        layout: {
          visibility: cur.overlays.floodSfha ? 'visible' : 'none',
        },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4.6, 12, 6.8, 14, 9.5],
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': isDark ? '#d95f5f' : '#b42c2c',
          'circle-stroke-width': 1.3,
          'circle-stroke-opacity': 0.82,
        },
      });
    }

    if (!map.getLayer('parcels-layer')) {
      map.addLayer({
        id: 'parcels-layer',
        type: 'circle',
        source: 'parcels-source',
        paint: {
          'circle-color': getParcelColorExpression(cur.viewMode, cur.theme),
          'circle-color-transition': { duration: 300, delay: 0 },
          'circle-opacity': getParcelOpacityExpression(cur.viewMode),
          'circle-opacity-transition': { duration: 300, delay: 0 },
          'circle-radius': getParcelRadiusExpression(cur.viewMode),
          'circle-radius-transition': { duration: 300, delay: 0 },
          'circle-stroke-color': isDark ? '#050506' : '#ffffff',
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0.4, 12, 0.9, 14, 1.2],
          'circle-stroke-opacity': 0.85,
        },
      });
    }

    // 5. Geodesic SMF-28 Fiber Arcs
    if (!map.getSource('fiber-arcs-src')) {
      map.addSource('fiber-arcs-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getLayer('fiber-arcs-line')) {
      map.addLayer({
        id: 'fiber-arcs-line',
        type: 'line',
        source: 'fiber-arcs-src',
        layout: {
          visibility: cur.overlays.ixpFiber ? 'visible' : 'none',
        },
        paint: {
          'line-color': [
            'case',
            ['==', ['get', 'primary'], 1],
            isDark ? '#8fb8de' : '#1b5fa3',
            isDark ? '#6e7c89' : '#475563',
          ],
          'line-width': [
            'case',
            ['==', ['get', 'primary'], 1],
            isDark ? 1.8 : 2.1,
            isDark ? 1.1 : 1.35,
          ],
          'line-opacity': [
            'case',
            ['==', ['get', 'primary'], 1],
            isDark ? 0.92 : 0.95,
            isDark ? 0.55 : 0.75,
          ],
        },
      });
    }

    // 5b. Dedicated Mode 2 Cross-Hudson Optimal Diff Arc
    if (!map.getSource('optimal-diff-src')) {
      map.addSource('optimal-diff-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getLayer('optimal-diff-casing')) {
      map.addLayer({
        id: 'optimal-diff-casing',
        type: 'line',
        source: 'optimal-diff-src',
        paint: {
          'line-color': isDark ? '#8fb8de' : '#1b5fa3',
          'line-width': 5.0,
          'line-opacity': 0.28,
        },
      });
      map.addLayer({
        id: 'optimal-diff-line',
        type: 'line',
        source: 'optimal-diff-src',
        paint: {
          'line-color': isDark ? '#5fb894' : '#1f7a56',
          'line-width': 2.3,
          'line-dasharray': [4, 2],
          'line-opacity': 0.96,
        },
      });
    }
    if (!map.getSource('optimal-diff-endpoints-src')) {
      map.addSource('optimal-diff-endpoints-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getLayer('optimal-diff-endpoints-outer')) {
      map.addLayer({
        id: 'optimal-diff-endpoints-outer',
        type: 'circle',
        source: 'optimal-diff-endpoints-src',
        paint: {
          'circle-radius': 11,
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': [
            'case',
            ['==', ['get', 'role'], 'to'],
            isDark ? '#5fb894' : '#1f7a56',
            isDark ? '#8fb8de' : '#1b5fa3',
          ],
          'circle-stroke-width': 1.8,
        },
      });
      map.addLayer({
        id: 'optimal-diff-endpoints-inner',
        type: 'circle',
        source: 'optimal-diff-endpoints-src',
        paint: {
          'circle-radius': 4.8,
          'circle-color': [
            'case',
            ['==', ['get', 'role'], 'to'],
            isDark ? '#5fb894' : '#1f7a56',
            isDark ? '#8fb8de' : '#1b5fa3',
          ],
          'circle-stroke-color': isDark ? '#050506' : '#ffffff',
          'circle-stroke-width': 1.4,
        },
      });
    }

    // 6. Selected Parcel Selection Ring
    if (!map.getSource('selected-parcel-src')) {
      map.addSource('selected-parcel-src', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getLayer('selected-parcel-outer')) {
      map.addLayer({
        id: 'selected-parcel-outer',
        type: 'circle',
        source: 'selected-parcel-src',
        paint: {
          'circle-radius': 10,
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': isDark ? '#dcebf5' : '#11161d',
          'circle-stroke-width': 1.6,
        },
      });
      map.addLayer({
        id: 'selected-parcel-inner',
        type: 'circle',
        source: 'selected-parcel-src',
        paint: {
          'circle-radius': 5.5,
          'circle-color': isDark ? '#8fb8de' : '#1b5fa3',
          'circle-stroke-color': isDark ? '#050506' : '#ffffff',
          'circle-stroke-width': 1.5,
        },
      });
    }

    syncSelectionAndArcsRef.current(map);
    syncHtmlMarkersRef.current(map);

    // Frame initial deep-link parcel (or pending flyToTarget) once style is ready
    if (cur.flyToTarget && lastHandledFlySeqRef.current !== cur.flyToTarget.seq) {
      lastHandledFlySeqRef.current = cur.flyToTarget.seq;
      didFrameInitialDeepLinkRef.current = true;
      const targetParcel =
        (cur.selectedParcelId ? cur.parcels.find((p) => p.id === cur.selectedParcelId) : null) ??
        cur.parcels.find(
          (p) =>
            Math.abs(p.lon - cur.flyToTarget!.lon) < 1e-4 &&
            Math.abs(p.lat - cur.flyToTarget!.lat) < 1e-4,
        ) ??
        null;
      if (targetParcel) {
        frameParcelCamera(map, targetParcel, { zoom: cur.flyToTarget.zoom, duration: 600 });
      } else {
        const pad = cur.cameraPadding ?? DEFAULT_CAMERA_PADDING;
        map.flyTo({
          center: [cur.flyToTarget.lon, cur.flyToTarget.lat],
          zoom: cur.flyToTarget.zoom ?? 13.0,
          padding: pad,
          duration: 600,
          essential: true,
        });
      }
    } else if (
      initialDeepLinkRef.current &&
      !didFrameInitialDeepLinkRef.current &&
      cur.selectedParcelId
    ) {
      const deepParcel = cur.parcels.find((p) => p.id === cur.selectedParcelId) ?? null;
      if (deepParcel) {
        didFrameInitialDeepLinkRef.current = true;
        frameParcelCamera(map, deepParcel, { duration: 600 });
      }
    }
  };

  // Mount MapLibre GL once and handle 3-tier failover + ResizeObserver deterministically
  useEffect(() => {
    mountedRef.current = true;
    const container = containerRef.current;
    if (!container) return;

    const initialStyle = latestRef.current.theme === 'dark' ? OFM_DARK_STYLE : OFM_LIGHT_STYLE;
    tierRef.current = 'OFM-PATCHED';
    setBasemapTier('OFM-PATCHED');
    styleReadyRef.current = false;

    const map = new MapLibreMap({
      container,
      style: initialStyle,
      center: [-74.042, 40.742],
      zoom: 10.32,
      minZoom: 8.5,
      maxZoom: 17.5,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        map.resize();
      });
      resizeObserver.observe(container);
    }

    const popup = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
    });
    popupRef.current = popup;

    let failoverTimer: number | null = null;

    const escalateTier = () => {
      if (!mountedRef.current || !mapRef.current) return;
      const curTheme = latestRef.current.theme;
      if (tierRef.current === 'OFM-PATCHED') {
        tierRef.current = 'CARTO';
        setBasemapTier('CARTO');
        styleReadyRef.current = false;
        map.setStyle(curTheme === 'dark' ? CARTO_DARK_STYLE : CARTO_LIGHT_STYLE);
        failoverTimer = window.setTimeout(() => {
          if (!styleReadyRef.current && tierRef.current === 'CARTO') {
            escalateTier();
          }
        }, 4500);
      } else if (tierRef.current === 'CARTO') {
        tierRef.current = 'WIREFRAME';
        setBasemapTier('WIREFRAME');
        styleReadyRef.current = false;
        map.setStyle(buildWireframeStyle(latestRef.current.corridorWireframe, curTheme));
      }
    };

    failoverTimer = window.setTimeout(() => {
      if (!styleReadyRef.current && tierRef.current === 'OFM-PATCHED') {
        escalateTier();
      }
    }, 4500);

    map.on('style.load', () => {
      styleReadyRef.current = true;
      if (failoverTimer !== null) {
        window.clearTimeout(failoverTimer);
        failoverTimer = null;
      }
      if (tierRef.current === 'OFM-PATCHED') {
        applyAntemythBasemapPatch(map, latestRef.current.theme);
      }
      syncDataLayersRef.current(map);
    });

    map.on('error', (e: { error?: { message?: string } }) => {
      const msg = String(e.error?.message ?? '');
      if (
        !styleReadyRef.current &&
        tierRef.current !== 'WIREFRAME' &&
        (msg.includes('Failed to fetch') ||
          msg.includes('404') ||
          msg.includes('403') ||
          msg.includes('NetworkError') ||
          msg.includes('style') ||
          msg.includes('AJAX'))
      ) {
        escalateTier();
      }
    });

    map.on('click', 'parcels-layer', (e: MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      const pid = feat?.properties?.['id'];
      if (typeof pid === 'string') {
        clickedOnMapParcelIdRef.current = pid;
        onSelectRef.current(pid);
      }
    });

    map.on('mouseenter', 'parcels-layer', () => {
      map.getCanvas().style.cursor = 'pointer';
    });

    map.on('mouseleave', 'parcels-layer', () => {
      map.getCanvas().style.cursor = '';
      popup.remove();
    });

    map.on('mousemove', 'parcels-layer', (e: MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      if (!feat || !feat.properties) return;
      const props = feat.properties;
      const verdict = String(props['verdict'] ?? '');
      const addr = String(props['addr'] ?? '');
      const sub = String(props['submarket'] ?? '');
      const spare = Number(props['spareKw'] ?? 0);
      const naiveSpare = Number(props['naiveSpareKw'] ?? 0);
      const allIn = Number(props['allIn'] ?? 0);
      const failReason = String(props['failReason'] ?? '');
      const color =
        verdict === 'PASS'
          ? 'var(--veridian)'
          : verdict === 'WARN'
            ? 'var(--amber)'
            : 'var(--crimson)';

      const containerEl = document.createElement('div');
      containerEl.style.minWidth = '190px';

      const headRow = document.createElement('div');
      headRow.style.cssText = 'display:flex;justify-content:space-between;gap:8px;align-items:center;';

      const addrEl = document.createElement('span');
      addrEl.style.cssText = 'color:var(--ink-hi);font-weight:600;font-size:11px;';
      addrEl.textContent = addr;

      const verdictEl = document.createElement('span');
      verdictEl.style.cssText = `color:${color};font-weight:700;font-size:10px;`;
      verdictEl.textContent = verdict;

      headRow.appendChild(addrEl);
      headRow.appendChild(verdictEl);
      containerEl.appendChild(headRow);

      const metaEl = document.createElement('div');
      metaEl.style.cssText = 'color:var(--ink-2);font-size:10px;margin-top:2px;';
      metaEl.textContent = `${sub} · Real ${spare} kW (Naive ${naiveSpare} kW) · $${allIn.toFixed(3)}/kWh`;
      containerEl.appendChild(metaEl);

      if (failReason) {
        const failEl = document.createElement('div');
        failEl.style.cssText = 'color:var(--crimson);font-size:9px;margin-top:2px;';
        failEl.textContent = failReason;
        containerEl.appendChild(failEl);
      }

      popup.setLngLat(e.lngLat).setDOMContent(containerEl).addTo(map);
    });

    map.on('mousemove', 'coned-networks-fill', (e: MapLayerMouseEvent) => {
      const feat = e.features?.[0];
      if (!feat || !feat.properties) return;
      const pr = feat.properties;
      const nextNet = String(pr['network'] ?? '');
      setHoveredNetwork((prev) => {
        if (prev && prev.network === nextNet) return prev;
        return {
          network: nextNet,
          borough: String(pr['borough'] ?? ''),
          lsrvStatus: String(pr['lsrvStatus'] ?? ''),
          isNws: pr['isNws'] === true || pr['isNws'] === 'true',
          remainingMw: Number(pr['remainingMw'] ?? 0),
          loadCurveUrl: typeof pr['loadCurveUrl'] === 'string' ? pr['loadCurveUrl'] : null,
        };
      });
    });

    map.on('mouseleave', 'coned-networks-fill', () => {
      setHoveredNetwork((prev) => (prev === null ? prev : null));
    });

    return () => {
      mountedRef.current = false;
      resizeObserver?.disconnect();
      if (failoverTimer !== null) window.clearTimeout(failoverTimer);
      for (const m of ixpMarkersRef.current) m.remove();
      for (const m of arcLabelMarkersRef.current) m.remove();
      popup.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Theme switch reloads matching basemap style (preserving current basemap tier)
  const prevThemeRef = useRef<ThemeMode>(theme);
  useEffect(() => {
    if (prevThemeRef.current === theme) return;
    prevThemeRef.current = theme;
    const map = mapRef.current;
    if (!map) return;

    styleReadyRef.current = false;
    if (tierRef.current === 'OFM-PATCHED') {
      map.setStyle(theme === 'dark' ? OFM_DARK_STYLE : OFM_LIGHT_STYLE);
    } else if (tierRef.current === 'CARTO') {
      map.setStyle(theme === 'dark' ? CARTO_DARK_STYLE : CARTO_LIGHT_STYLE);
    } else {
      map.setStyle(buildWireframeStyle(corridorWireframe, theme));
    }
  }, [theme, corridorWireframe]);

  // Update parcels GeoJSON source whenever evals or visible filters mutate
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const src = map.getSource('parcels-source') as GeoJSONSource | undefined;
    if (src) {
      src.setData(buildParcelsGeoJson(parcels, evals, visibleIndices) as unknown as MapGeoJsonData);
    }
  }, [parcels, evals, visibleIndices]);

  // Capacity Basis view transition (paint expression swap)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || !map.getLayer('parcels-layer')) return;
    map.setPaintProperty('parcels-layer', 'circle-color', getParcelColorExpression(viewMode, theme));
    map.setPaintProperty('parcels-layer', 'circle-opacity', getParcelOpacityExpression(viewMode));
    map.setPaintProperty('parcels-layer', 'circle-radius', getParcelRadiusExpression(viewMode));
  }, [viewMode, theme]);

  // Overlay visibility toggles & HTML markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    const setVis = (layerId: string, on: boolean) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', on ? 'visible' : 'none');
      }
    };
    setVis('coned-networks-fill', overlays.conedNetworks);
    setVis('coned-networks-line', overlays.conedNetworks);
    setVis('nj-utilities-fill', overlays.njUtilities);
    setVis('nj-utilities-line', overlays.njUtilities);
    setVis('parcels-sfha-ring', overlays.floodSfha);
    setVis('fiber-arcs-line', overlays.ixpFiber);
    setVis('hudson-seam-line', overlays.hudsonSeam);
    syncHtmlMarkersRef.current(map);
  }, [overlays, focusedIxpId]);

  // Selection ring + fiber/optimal-diff GeoJSON sync + map-click safe-area framing
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    syncSelectionAndArcsRef.current(map);

    if (
      selectedParcelId &&
      clickedOnMapParcelIdRef.current === selectedParcelId &&
      overlays.ixpFiber
    ) {
      clickedOnMapParcelIdRef.current = null;
      const parcel = parcels.find((p) => p.id === selectedParcelId) ?? null;
      if (parcel) {
        const rafId = window.requestAnimationFrame(() => {
          if (!mountedRef.current || !mapRef.current) return;
          mapRef.current.resize();
          frameParcelCamera(mapRef.current, parcel, {
            duration: 480,
            onlyIfOutsideSafeArea: true,
          });
        });
        return () => window.cancelAnimationFrame(rafId);
      }
    } else if (
      initialDeepLinkRef.current &&
      !didFrameInitialDeepLinkRef.current &&
      selectedParcelId
    ) {
      const parcel = parcels.find((p) => p.id === selectedParcelId) ?? null;
      if (parcel) {
        didFrameInitialDeepLinkRef.current = true;
        frameParcelCamera(map, parcel, { duration: 600 });
      }
    }
    return undefined;
  }, [overlays.ixpFiber, focusedIxpId, selectedParcelId, optimalDiffArc, parcels]);

  // Fit cross-Hudson bounds when Optimal Diff Arc is newly shown or endpoints move
  const prevOptimalArcKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!optimalDiffArc) {
      prevOptimalArcKeyRef.current = null;
      return;
    }
    const arcKey = `${optimalDiffArc.from[0].toFixed(5)},${optimalDiffArc.from[1].toFixed(5)}->${optimalDiffArc.to[0].toFixed(5)},${optimalDiffArc.to[1].toFixed(5)}`;
    if (prevOptimalArcKeyRef.current === arcKey) return;
    prevOptimalArcKeyRef.current = arcKey;
    if (!map) return;

    const minLon = Math.min(optimalDiffArc.from[0], optimalDiffArc.to[0]);
    const maxLon = Math.max(optimalDiffArc.from[0], optimalDiffArc.to[0]);
    const minLat = Math.min(optimalDiffArc.from[1], optimalDiffArc.to[1]);
    const maxLat = Math.max(optimalDiffArc.from[1], optimalDiffArc.to[1]);
    if (Math.hypot(maxLon - minLon, maxLat - minLat) < 0.002) {
      map.flyTo({
        center: [optimalDiffArc.to[0], optimalDiffArc.to[1]],
        zoom: Math.max(map.getZoom(), 12.2),
        padding: OPTIMAL_DIFF_PADDING,
        duration: 450,
        essential: true,
      });
      return;
    }
    map.fitBounds(
      [
        [minLon, minLat],
        [maxLon, maxLat],
      ],
      { padding: OPTIMAL_DIFF_PADDING, maxZoom: 12.8, duration: 480 },
    );
  }, [optimalDiffArc]);

  // Safe-area camera framing for explicit flyToTarget requests (search / shortlist / deep link)
  const frameParcelCameraRef = useRef(frameParcelCamera);
  frameParcelCameraRef.current = frameParcelCamera;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyToTarget || !styleReadyRef.current) return;
    if (lastHandledFlySeqRef.current === flyToTarget.seq) return;
    lastHandledFlySeqRef.current = flyToTarget.seq;
    didFrameInitialDeepLinkRef.current = true;

    const cur = latestRef.current;
    const targetParcel =
      (cur.selectedParcelId ? cur.parcels.find((p) => p.id === cur.selectedParcelId) : null) ??
      cur.parcels.find(
        (p) =>
          Math.abs(p.lon - flyToTarget.lon) < 1e-4 &&
          Math.abs(p.lat - flyToTarget.lat) < 1e-4,
      ) ??
      null;

    if (targetParcel) {
      frameParcelCameraRef.current(map, targetParcel, {
        zoom: flyToTarget.zoom,
        duration: 600,
      });
    } else {
      const pad = cur.cameraPadding ?? DEFAULT_CAMERA_PADDING;
      map.flyTo({
        center: [flyToTarget.lon, flyToTarget.lat],
        zoom: Math.max(map.getZoom(), flyToTarget.zoom ?? 13.0),
        padding: pad,
        duration: 600,
        essential: true,
      });
    }
  }, [flyToTarget]);

  return (
    <div
      className="cad-canvas-grid relative w-full h-full overflow-hidden"
      style={{ backgroundColor: 'var(--ground)' }}
    >
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Left Basemap Tier & Legend Telemetry Corner */}
      <div
        className="pointer-events-none absolute top-2.5 left-2.5 z-20 flex flex-col gap-1"
        style={{ maxWidth: '164px' }}
      >
        <div
          className="tabular-mono inline-flex items-center gap-1.5 px-2 py-1 text-[9.5px]"
          style={{
            background: 'var(--band)',
            border: '1px solid var(--line)',
            borderRadius: '2px',
            color: 'var(--ink-2)',
          }}
        >
          <span
            style={{
              width: '6px',
              height: '6px',
              background:
                basemapTier === 'OFM-PATCHED'
                  ? 'var(--veridian)'
                  : basemapTier === 'CARTO'
                    ? 'var(--amber)'
                    : 'var(--ice)',
              display: 'inline-block',
              flexShrink: 0,
            }}
          />
          <span className="truncate">BASEMAP: {basemapTier}</span>
        </div>

        <div
          className="tabular-mono flex items-center gap-2 px-2 py-1 text-[9px]"
          style={{
            background: 'var(--band)',
            border: '1px solid var(--line)',
            borderRadius: '2px',
            color: 'var(--ink-2)',
          }}
        >
          {viewMode === 'naive' ? (
            <>
              <span className="inline-flex items-center gap-1">
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--ice)', display: 'inline-block' }} />
                NAIVE 4W
              </span>
              <span className="inline-flex items-center gap-1">
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--ink-3)', display: 'inline-block' }} />
                &lt;4W
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1">
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--veridian)', display: 'inline-block' }} />
                PASS
              </span>
              <span className="inline-flex items-center gap-1">
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--amber)', display: 'inline-block' }} />
                WARN
              </span>
              <span className="inline-flex items-center gap-1">
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--crimson)', display: 'inline-block' }} />
                FAIL
              </span>
            </>
          )}
          {overlays.floodSfha && (
            <span className="inline-flex items-center gap-0.5" style={{ color: 'var(--crimson)' }}>
              ◯ SFHA
            </span>
          )}
        </div>

        {focusedIxpId && (
          <div
            className="tabular-mono px-2 py-0.5 text-[9px]"
            style={{
              background: 'var(--band)',
              border: '1px solid var(--ice)',
              borderRadius: '2px',
              color: 'var(--ice)',
            }}
          >
            IXP LOCK: {focusedIxpId}
          </div>
        )}
      </div>

      {/* Inset Hudson ISO Seam HUD Plate (unclipped inside 438px corridor at 1280x800 & 1440x900) */}
      {overlays.hudsonSeam && (
        <div
          className="pointer-events-none absolute top-2.5 left-0 right-0 z-10 flex justify-center"
          style={{ paddingLeft: '180px', paddingRight: '46px' }}
        >
          <div
            className="tabular-mono inline-flex flex-col items-center px-2 py-0.5 font-semibold"
            style={{
              background: 'var(--band)',
              border: '1px solid var(--line-hi)',
              borderRadius: '2px',
            }}
          >
            <div
              className="whitespace-nowrap text-[7.8px] leading-tight tracking-[0.06em]"
              style={{ color: 'var(--ice)' }}
            >
              ↔ HUDSON ISO SEAM · 5-YR ALL-IN ↔
            </div>
            <div className="flex items-center gap-1.5 whitespace-nowrap text-[8.5px] leading-tight tracking-[0.015em]">
              <span className="whitespace-nowrap" style={{ color: 'var(--veridian)' }}>
                PJM (NJ) ~$0.151/kWh · $0 LL97
              </span>
              <span
                aria-hidden="true"
                style={{
                  width: '1px',
                  height: '9px',
                  background: 'var(--line-hi)',
                  display: 'inline-block',
                }}
              />
              <span className="whitespace-nowrap" style={{ color: 'var(--amber)' }}>
                NYISO ZONE J ~$0.195/kWh · LL97
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ConEd Network Hover Inspection Card */}
      {overlays.conedNetworks && hoveredNetwork && (
        <div
          className="absolute top-10 right-11 z-20 px-2.5 py-2 text-[10px]"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--line-hi)',
            borderRadius: '2px',
            maxWidth: '260px',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: 'var(--ink-hi)' }}>
              CONED: {hoveredNetwork.network}
            </span>
            <span
              className="tabular-mono px-1 text-[9px] font-semibold"
              style={{
                border: `1px solid ${hoveredNetwork.isNws ? 'var(--crimson)' : 'var(--line-hi)'}`,
                color: hoveredNetwork.isNws ? 'var(--crimson)' : 'var(--ice)',
              }}
            >
              {hoveredNetwork.isNws ? 'NWS CONSTRAINED' : hoveredNetwork.lsrvStatus.toUpperCase()}
            </span>
          </div>
          <div className="tabular-mono mt-1 text-[9px]" style={{ color: 'var(--ink-2)' }}>
            {hoveredNetwork.borough} · Rem Cap: {hoveredNetwork.remainingMw.toFixed(2)} MW
          </div>
          {hoveredNetwork.loadCurveUrl && (
            <div className="tabular-mono mt-1 truncate text-[9px]" style={{ color: 'var(--ice)' }}>
              LoadCurve: {hoveredNetwork.loadCurveUrl}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export default CorridorMap;
