import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildOptimalStackForParcel,
  CUSTOMER_RFPS,
  DEFAULT_POD_STACK,
  fetchAtlasStaticBundles,
  fnv1a32,
  formatSeedHex,
  runSimulation,
  solveParetoOptimal,
  underwriteParcel,
  type AtlasStaticBundles,
  type ParcelRecord,
  type PodStackConfig,
  type RfpId,
} from './engine';
import {
  buildHighSignalShortlist,
  computeWaterfallSummary,
  DEFAULT_ATLAS_FILTERS,
  DEFAULT_OVERLAY_TOGGLES,
  evaluateAtlasBatch,
  matchesParcelSearch,
  parcelFailsGate,
  pickDefaultParcel,
  presetsToPodStack,
  type AtlasFilters,
  type GateId,
  type OverlayToggles,
  type RealityViewMode,
} from './atlas/atlasModel';
import {
  buildOptimalDiffArc,
  buildStarterSimStack,
  pickNj4bParcelForRfp,
  pickNycExemptForRfp,
  pickTrapParcelForRfp,
} from './atlas/simHelpers';
import {
  decodeHashToAppState,
  decodeOverlayToggles,
  encodeAppStateToHash,
  encodeOverlayToggles,
  type DecodedUrlHash,
} from './atlas/urlHash';
import type { ThemeMode } from './components/CorridorMap';
import { ExportModal } from './components/ExportModal';
import { LeftRail } from './components/LeftRail';
import { ParcelDossier } from './components/ParcelDossier';
import { PrintPacket } from './components/PrintPacket';
import { ProvenanceModal } from './components/ProvenanceModal';
import { SimulatorConsole } from './components/SimulatorConsole';
import { SimulatorLeftRail } from './components/SimulatorLeftRail';
import { TopRail, type AppMode } from './components/TopRail';
import { WaterfallBar } from './components/WaterfallBar';

const CorridorMap = lazy(() => import('./components/CorridorMap'));

function readInitialHash(): DecodedUrlHash {
  if (typeof window === 'undefined') return {};
  return decodeHashToAppState(window.location.hash);
}

function isTextEntryTarget(target: EventTarget | null): target is HTMLElement {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = ((target as HTMLInputElement).type || 'text').toLowerCase();
    return !['checkbox', 'range', 'radio', 'button', 'submit', 'reset'].includes(type);
  }
  return false;
}

function buildInitialSimStackFromHash(h: DecodedUrlHash): PodStackConfig {
  const rfpId: RfpId = h.rfpId ?? 'RFP-01';
  const rfp = CUSTOMER_RFPS[rfpId];
  return {
    ...DEFAULT_POD_STACK,
    cooling: h.cooling ?? 'dry_yard_1000',
    itClass: h.itClass ?? 'W45',
    ups: h.battery ?? 'vrla_65kwh',
    upsKwh: h.battery === 'liion_bess' ? 51.1 : h.battery === 'flywheel' ? 0 : 66.8,
    tapTopology: h.tapTopology ?? 'downstream_2nd_ocpd',
    occupancy: h.contract ?? 'non_exclusive_license',
    lienWaiverUcc1: h.lienWaiverUcc1 ?? true,
    snda: h.snda ?? (rfp.requiresSnda || false),
    ll97Strategy: h.ll97Strategy ?? 'tier4_rec',
    ownerHasDecarbPlan: h.ownerHasDecarbPlan ?? false,
    powerBilling: h.powerBilling ?? 'cost_reimb',
    acousticPkg: h.acousticPkg ?? true,
    bidDays: h.bidDays ?? rfp.targetLiveDays,
    isHighTension: h.isHighTension ?? DEFAULT_POD_STACK.isHighTension,
    assumesHost12MoIdr: h.assumesHost12MoIdr ?? DEFAULT_POD_STACK.assumesHost12MoIdr,
    dualIsoFailover: h.dualIsoFailover ?? DEFAULT_POD_STACK.dualIsoFailover,
    gpuCapexUsd: rfp.gpuCapexUsd,
  };
}

export function App() {
  const initialHashRef = useRef<DecodedUrlHash | null>(null);
  if (initialHashRef.current === null) {
    initialHashRef.current = readInitialHash();
  }
  const initHash = initialHashRef.current;

  const [bundles, setBundles] = useState<AtlasStaticBundles | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Global App State (Hydrated cleanly from URL hash if present)
  const [mode, setMode] = useState<AppMode>(initHash.mode ?? 'atlas');
  const [theme, setTheme] = useState<ThemeMode>(initHash.theme ?? 'dark');
  const [viewMode, setViewMode] = useState<RealityViewMode>(initHash.viewMode ?? 'reality');
  const [filters, setFilters] = useState<AtlasFilters>(() => ({
    ...DEFAULT_ATLAS_FILTERS,
    podItKw: initHash.atlasKw ?? DEFAULT_ATLAS_FILTERS.podItKw,
    coolingPreset: initHash.atlasCooling ?? DEFAULT_ATLAS_FILTERS.coolingPreset,
    batteryPreset: initHash.atlasBattery ?? DEFAULT_ATLAS_FILTERS.batteryPreset,
    jur: initHash.jur ?? DEFAULT_ATLAS_FILTERS.jur,
    utility: initHash.utility ?? DEFAULT_ATLAS_FILTERS.utility,
    verdict: initHash.verdict ?? DEFAULT_ATLAS_FILTERS.verdict,
    searchQuery: initHash.search ?? DEFAULT_ATLAS_FILTERS.searchQuery,
    waterfallGateFilter: initHash.gate ?? DEFAULT_ATLAS_FILTERS.waterfallGateFilter,
  }));
  const [overlays, setOverlays] = useState<OverlayToggles>(
    () => decodeOverlayToggles(initHash.overlays) ?? DEFAULT_OVERLAY_TOGGLES,
  );

  // Mode 2 Tactical Simulator State
  const [rfpId, setRfpId] = useState<RfpId>(initHash.rfpId ?? 'RFP-01');
  const [simStack, setSimStack] = useState<PodStackConfig>(() =>
    buildInitialSimStackFromHash(initHash),
  );
  const [showOptimalDiff, setShowOptimalDiff] = useState<boolean>(
    initHash.showOptimalDiff ?? false,
  );
  const [simStepZeroSeq, setSimStepZeroSeq] = useState<number>(
    initHash.mode === 'simulator' ? 1 : 0,
  );

  // Shared Parcel Selection & Chrome State
  const [selectedParcelId, setSelectedParcelId] = useState<string | null>(
    initHash.parcelId ?? null,
  );
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(false);
  const [dossierCollapsed, setDossierCollapsed] = useState<boolean>(false);
  const [simLeftCollapsed, setSimLeftCollapsed] = useState<boolean>(false);
  const [simRightCollapsed, setSimRightCollapsed] = useState<boolean>(false);
  const [provenanceOpen, setProvenanceOpen] = useState<boolean>(false);
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [flyToTarget, setFlyToTarget] = useState<{
    readonly lon: number;
    readonly lat: number;
    readonly zoom?: number;
    readonly seq: number;
  } | null>(null);

  const didAutoSelectRef = useRef<boolean>(false);
  const didEnterSimRef = useRef<boolean>(initHash.mode === 'simulator');
  const pendingDeepLinkParcelIdRef = useRef<string | null>(initHash.parcelId ?? null);
  const hashSyncTimerRef = useRef<number | null>(null);
  const lastWrittenHashRef = useRef<string>('');
  const atlasSearchRef = useRef<HTMLInputElement | null>(null);
  const simSearchRef = useRef<HTMLInputElement | null>(null);
  const suppressSlashUntilRef = useRef<number>(0);

  const deferredSearchQuery = useDeferredValue(filters.searchQuery);

  // Sync HTML data-theme attribute cleanly for CSS token swap
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Load pre-compiled static JSON/GeoJSON bundles once via relative ./data paths
  useEffect(() => {
    let active = true;
    fetchAtlasStaticBundles('./data')
      .then((loaded) => {
        if (!active) return;
        setBundles(loaded);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to load static corridor datasets.');
      });
    return () => {
      active = false;
    };
  }, []);

  const parcels = bundles?.dataset.parcels ?? [];
  const parcelsRef = useRef<readonly ParcelRecord[]>(parcels);
  parcelsRef.current = parcels;

  // Fast batch 6-gate evaluation across all corridor parcels (< 12 ms)
  const evals = useMemo(() => {
    if (parcels.length === 0) return [];
    return evaluateAtlasBatch(
      parcels,
      filters.podItKw,
      filters.coolingPreset,
      filters.batteryPreset,
    );
  }, [parcels, filters.podItKw, filters.coolingPreset, filters.batteryPreset]);

  // Initial default parcel hydration & deep-link camera fly-to (respects Dossier × / Escape close!)
  useEffect(() => {
    if (parcels.length === 0 || evals.length === 0) return;
    if (selectedParcelId === null && didAutoSelectRef.current && mode === 'atlas') {
      return;
    }
    if (selectedParcelId !== null) {
      const existing = parcels.find((p) => p.id === selectedParcelId);
      if (existing) {
        didAutoSelectRef.current = true;
        if (pendingDeepLinkParcelIdRef.current === existing.id) {
          pendingDeepLinkParcelIdRef.current = null;
          setFlyToTarget((prev) => ({
            lon: existing.lon,
            lat: existing.lat,
            zoom: 13.0,
            seq: (prev?.seq ?? 0) + 1,
          }));
        }
        return;
      }
    }
    const def =
      mode === 'simulator'
        ? pickTrapParcelForRfp(rfpId, parcels) ?? pickDefaultParcel(parcels, evals)
        : pickDefaultParcel(parcels, evals);
    didAutoSelectRef.current = true;
    pendingDeepLinkParcelIdRef.current = null;
    if (def) {
      setSelectedParcelId(def.id);
    }
  }, [parcels, evals, selectedParcelId, mode, rfpId]);

  // Live hashchange listener so pasting a deep link updates app state & flies camera cleanly
  useEffect(() => {
    const onHashChange = () => {
      const cur = window.location.hash;
      if (cur === lastWrittenHashRef.current) return;
      const decoded = decodeHashToAppState(cur);
      if (decoded.mode) {
        if (decoded.mode === 'simulator') {
          didEnterSimRef.current = true;
        }
        setMode(decoded.mode);
      }
      if (decoded.theme) setTheme(decoded.theme);
      if (decoded.viewMode) setViewMode(decoded.viewMode);
      if (decoded.parcelId) {
        setSelectedParcelId(decoded.parcelId);
        setDossierCollapsed(false);
        setSimRightCollapsed(false);
        const match = parcelsRef.current.find((p) => p.id === decoded.parcelId);
        if (match) {
          pendingDeepLinkParcelIdRef.current = null;
          setFlyToTarget((prev) => ({
            lon: match.lon,
            lat: match.lat,
            zoom: 13.0,
            seq: (prev?.seq ?? 0) + 1,
          }));
        } else {
          pendingDeepLinkParcelIdRef.current = decoded.parcelId;
        }
      }
      if (decoded.rfpId) setRfpId(decoded.rfpId);
      if (decoded.showOptimalDiff !== undefined) {
        setShowOptimalDiff(decoded.showOptimalDiff);
      } else if (decoded.mode === 'simulator') {
        setShowOptimalDiff(false);
      }
      if (decoded.overlays !== undefined) {
        const nextOv = decodeOverlayToggles(decoded.overlays);
        if (nextOv) setOverlays(nextOv);
      }
      if (
        decoded.atlasKw ||
        decoded.atlasCooling ||
        decoded.atlasBattery ||
        decoded.jur ||
        decoded.utility ||
        decoded.verdict ||
        decoded.search !== undefined ||
        decoded.gate !== undefined
      ) {
        setFilters((prev) => ({
          ...prev,
          ...(decoded.atlasKw ? { podItKw: decoded.atlasKw } : {}),
          ...(decoded.atlasCooling ? { coolingPreset: decoded.atlasCooling } : {}),
          ...(decoded.atlasBattery ? { batteryPreset: decoded.atlasBattery } : {}),
          ...(decoded.jur ? { jur: decoded.jur } : {}),
          ...(decoded.utility ? { utility: decoded.utility } : {}),
          ...(decoded.verdict ? { verdict: decoded.verdict } : {}),
          ...(decoded.search !== undefined ? { searchQuery: decoded.search } : {}),
          ...(decoded.gate !== undefined ? { waterfallGateFilter: decoded.gate } : {}),
        }));
      }
      if (
        decoded.cooling ||
        decoded.itClass ||
        decoded.battery ||
        decoded.tapTopology ||
        decoded.contract ||
        decoded.lienWaiverUcc1 !== undefined ||
        decoded.snda !== undefined ||
        decoded.ll97Strategy ||
        decoded.ownerHasDecarbPlan !== undefined ||
        decoded.powerBilling ||
        decoded.acousticPkg !== undefined ||
        decoded.bidDays !== undefined ||
        decoded.isHighTension !== undefined ||
        decoded.assumesHost12MoIdr !== undefined ||
        decoded.dualIsoFailover !== undefined
      ) {
        setSimStack((prev) => ({
          ...prev,
          ...(decoded.cooling ? { cooling: decoded.cooling } : {}),
          ...(decoded.itClass ? { itClass: decoded.itClass } : {}),
          ...(decoded.battery
            ? {
                ups: decoded.battery,
                upsKwh: decoded.battery === 'liion_bess' ? 51.1 : decoded.battery === 'flywheel' ? 0 : 66.8,
              }
            : {}),
          ...(decoded.tapTopology ? { tapTopology: decoded.tapTopology } : {}),
          ...(decoded.contract ? { occupancy: decoded.contract } : {}),
          ...(decoded.lienWaiverUcc1 !== undefined ? { lienWaiverUcc1: decoded.lienWaiverUcc1 } : {}),
          ...(decoded.snda !== undefined ? { snda: decoded.snda } : {}),
          ...(decoded.ll97Strategy ? { ll97Strategy: decoded.ll97Strategy } : {}),
          ...(decoded.ownerHasDecarbPlan !== undefined
            ? { ownerHasDecarbPlan: decoded.ownerHasDecarbPlan }
            : {}),
          ...(decoded.powerBilling ? { powerBilling: decoded.powerBilling } : {}),
          ...(decoded.acousticPkg !== undefined ? { acousticPkg: decoded.acousticPkg } : {}),
          ...(decoded.bidDays !== undefined ? { bidDays: decoded.bidDays } : {}),
          ...(decoded.isHighTension !== undefined
            ? { isHighTension: decoded.isHighTension }
            : {}),
          ...(decoded.assumesHost12MoIdr !== undefined
            ? { assumesHost12MoIdr: decoded.assumesHost12MoIdr }
            : {}),
          ...(decoded.dualIsoFailover !== undefined
            ? { dualIsoFailover: decoded.dualIsoFailover }
            : {}),
        }));
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Active corridor scope indices (Jurisdiction + Utility + Deferred Search) for Waterfall Attrition
  const scopeIndices = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    const indices: number[] = [];
    for (let i = 0; i < parcels.length; i++) {
      const p = parcels[i];
      if (!p) continue;
      if (filters.jur !== 'ALL' && p.jur !== filters.jur) continue;
      if (filters.utility !== 'ALL' && p.utility !== filters.utility) continue;
      if (q && !matchesParcelSearch(p, q)) continue;
      indices.push(i);
    }
    return indices;
  }, [parcels, filters.jur, filters.utility, deferredSearchQuery]);

  // Live Waterfall Attrition across active corridor scope
  const waterfall = useMemo(
    () => computeWaterfallSummary(evals, scopeIndices, filters.podItKw),
    [evals, scopeIndices, filters.podItKw],
  );

  // Visible indices on map (in Mode 2, keep all parcels clickable on the map!)
  const visibleIndices = useMemo(() => {
    const set = new Set<number>();
    if (mode === 'simulator') {
      for (let i = 0; i < parcels.length; i++) set.add(i);
      return set;
    }
    for (let k = 0; k < scopeIndices.length; k++) {
      const i = scopeIndices[k];
      if (i === undefined) continue;
      const ev = evals[i];
      if (!ev) continue;
      if (filters.verdict !== 'ALL' && ev.verdict !== filters.verdict) continue;
      if (filters.waterfallGateFilter && !parcelFailsGate(ev, filters.waterfallGateFilter)) {
        continue;
      }
      set.add(i);
    }
    return set;
  }, [mode, parcels.length, scopeIndices, evals, filters.verdict, filters.waterfallGateFilter]);

  const visibleList = useMemo(() => Array.from(visibleIndices), [visibleIndices]);

  // Instant Search dropdown matches (Mode 1, deferred to keep keystrokes <16ms)
  const searchMatches = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const out: { readonly parcel: ParcelRecord; readonly evalData: (typeof evals)[number] }[] = [];
    for (let i = 0; i < parcels.length && out.length < 20; i++) {
      const p = parcels[i];
      const ev = evals[i];
      if (!p || !ev) continue;
      if (matchesParcelSearch(p, q)) {
        out.push({ parcel: p, evalData: ev });
      }
    }
    return out;
  }, [parcels, evals, deferredSearchQuery]);

  // Curated high-signal shortlist (NYC <25k LL97-exempt sites + NJ Class 4B sites)
  const shortlist = useMemo(
    () => buildHighSignalShortlist(parcels, evals, visibleList, 16),
    [parcels, evals, visibleList],
  );

  // Selected real parcel shared across Mode 1 & Mode 2
  const selectedParcel = useMemo(
    () => (selectedParcelId ? parcels.find((p) => p.id === selectedParcelId) ?? null : null),
    [parcels, selectedParcelId],
  );

  const activeAtlasStack = useMemo(
    () => presetsToPodStack(filters.coolingPreset, filters.batteryPreset),
    [filters.coolingPreset, filters.batteryPreset],
  );

  // Mode 1 Full 6-Gate + 500-draw Monte Carlo underwriting dossier
  const underwritingReport = useMemo(() => {
    if (!selectedParcel) return null;
    if (mode === 'simulator') {
      const rfp = CUSTOMER_RFPS[rfpId];
      return underwriteParcel(selectedParcel, {
        podItKw: rfp.podItKw,
        loadFactor: rfp.loadFactor,
        stack: { ...simStack, gpuCapexUsd: rfp.gpuCapexUsd },
        includeMonteCarlo: true,
      });
    }
    return underwriteParcel(selectedParcel, {
      podItKw: filters.podItKw,
      loadFactor: 0.9,
      stack: activeAtlasStack,
      includeMonteCarlo: true,
    });
  }, [selectedParcel, mode, rfpId, simStack, filters.podItKw, activeAtlasStack]);

  // Mode 2 Precomputed Exhaustive Pareto Optimum per RFP (~10 ms once per RFP change)
  const paretoWinnerForRfp = useMemo(() => {
    if (parcels.length === 0) return null;
    return solveParetoOptimal(CUSTOMER_RFPS[rfpId], parcels);
  }, [parcels, rfpId]);

  // Mode 2 Live Pure Synchronous Simulation (< 3 ms on every slider/toggle interaction)
  const simResult = useMemo(() => {
    if (!selectedParcel || parcels.length === 0) return null;
    const rfp = CUSTOMER_RFPS[rfpId];
    return runSimulation(
      rfp,
      selectedParcel,
      { ...simStack, gpuCapexUsd: rfp.gpuCapexUsd },
      parcels,
      paretoWinnerForRfp,
    );
  }, [selectedParcel, parcels, rfpId, simStack, paretoWinnerForRfp]);

  const optimalDiffArc = useMemo(() => {
    if (mode !== 'simulator' || !showOptimalDiff || !simResult) return null;
    return buildOptimalDiffArc(simResult);
  }, [mode, showOptimalDiff, simResult]);

  const topRailSeedHex = useMemo(() => {
    if (mode === 'simulator' && simResult) {
      return simResult.seedHex;
    }
    if (underwritingReport?.monteCarlo?.seedHex) {
      return underwritingReport.monteCarlo.seedHex;
    }
    const key = `ATLAS|${selectedParcelId ?? 'CORRIDOR'}|${filters.podItKw}|${filters.coolingPreset}|${filters.batteryPreset}`;
    return formatSeedHex(fnv1a32(key));
  }, [
    mode,
    simResult,
    underwritingReport,
    selectedParcelId,
    filters.podItKw,
    filters.coolingPreset,
    filters.batteryPreset,
  ]);

  const encodedOverlays = useMemo(() => encodeOverlayToggles(overlays), [overlays]);

  // Compute canonical URL hash for current state & debounce replaceState (no history pollution)
  const canonicalHash = useMemo(
    () =>
      encodeAppStateToHash({
        mode,
        theme,
        parcelId: selectedParcelId,
        viewMode,
        atlasKw: filters.podItKw,
        atlasCooling: filters.coolingPreset,
        atlasBattery: filters.batteryPreset,
        jur: filters.jur,
        utility: filters.utility,
        verdict: filters.verdict,
        search: filters.searchQuery,
        gate: filters.waterfallGateFilter,
        overlays: encodedOverlays,
        rfpId,
        cooling: simStack.cooling,
        itClass: simStack.itClass,
        battery: simStack.ups,
        tapTopology: simStack.tapTopology,
        contract: simStack.occupancy,
        lienWaiverUcc1: simStack.lienWaiverUcc1,
        snda: simStack.snda,
        ll97Strategy: simStack.ll97Strategy,
        ownerHasDecarbPlan: Boolean(simStack.ownerHasDecarbPlan),
        powerBilling: simStack.powerBilling,
        acousticPkg: simStack.acousticPkg,
        bidDays: simStack.bidDays,
        isHighTension: Boolean(simStack.isHighTension),
        assumesHost12MoIdr: Boolean(simStack.assumesHost12MoIdr),
        dualIsoFailover: Boolean(simStack.dualIsoFailover),
        showOptimalDiff,
        seedHex: topRailSeedHex,
      }),
    [
      mode,
      theme,
      selectedParcelId,
      viewMode,
      filters.podItKw,
      filters.coolingPreset,
      filters.batteryPreset,
      filters.jur,
      filters.utility,
      filters.verdict,
      filters.searchQuery,
      filters.waterfallGateFilter,
      encodedOverlays,
      rfpId,
      simStack,
      showOptimalDiff,
      topRailSeedHex,
    ],
  );

  // Sync URL hash even when selectedParcelId is cleared (null) so parcel= is removed cleanly!
  useEffect(() => {
    if (!bundles || !didAutoSelectRef.current) return;
    if (hashSyncTimerRef.current !== null) {
      window.clearTimeout(hashSyncTimerRef.current);
    }
    hashSyncTimerRef.current = window.setTimeout(() => {
      if (window.location.hash !== canonicalHash) {
        lastWrittenHashRef.current = canonicalHash;
        window.history.replaceState(null, '', canonicalHash);
      }
    }, 120);
    return () => {
      if (hashSyncTimerRef.current !== null) {
        window.clearTimeout(hashSyncTimerRef.current);
      }
    };
  }, [bundles, selectedParcelId, canonicalHash]);

  const handleSelectAndFlyTo = useCallback((parcel: ParcelRecord) => {
    setSelectedParcelId(parcel.id);
    setDossierCollapsed(false);
    setSimRightCollapsed(false);
    setFlyToTarget((prev) => ({
      lon: parcel.lon,
      lat: parcel.lat,
      zoom: 13.0,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  // Mode switch with First-Entry Mode 2 Trap Staging (DAY 14 failure autopsy reveal)
  const handleModeChange = useCallback(
    (nextMode: AppMode) => {
      setMode(nextMode);
      if (nextMode === 'simulator' && !didEnterSimRef.current) {
        didEnterSimRef.current = true;
        setSimStepZeroSeq((s) => s + 1);
        if (parcels.length > 0) {
          const trap = pickTrapParcelForRfp(rfpId, parcels);
          if (trap) {
            setSimStack(buildStarterSimStack(rfpId, trap, 'trap'));
            handleSelectAndFlyTo(trap);
          }
        }
      }
    },
    [parcels, rfpId, handleSelectAndFlyTo],
  );

  // Full Operational Keyboard Desk (/, ?, E, F, 1, 2, ArrowUp, ArrowDown, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      const activeEl =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const textTarget = isTextEntryTarget(e.target)
        ? e.target
        : isTextEntryTarget(activeEl)
          ? activeEl
          : null;

      if (e.key === 'Escape' || e.code === 'Escape' || e.keyCode === 27) {
        if (textTarget !== null) {
          e.preventDefault();
          e.stopPropagation();
          const release = () => {
            textTarget.blur();
            const navBtn = document.querySelector<HTMLButtonElement>('header nav button[aria-pressed="true"]');
            if (navBtn) {
              navBtn.focus({ preventScroll: true });
            } else {
              document.getElementById('datum-main-canvas')?.focus({ preventScroll: true });
            }
          };
          release();
          window.setTimeout(release, 0);
          return;
        }
        if (exportOpen) {
          e.preventDefault();
          setExportOpen(false);
          return;
        }
        if (provenanceOpen) {
          e.preventDefault();
          setProvenanceOpen(false);
          return;
        }
        if (mode === 'atlas' && filters.waterfallGateFilter !== null) {
          e.preventDefault();
          setFilters((prev) => ({ ...prev, waterfallGateFilter: null }));
          return;
        }
        if (selectedParcelId !== null && mode === 'atlas') {
          e.preventDefault();
          setSelectedParcelId(null);
        }
        return;
      }

      if (textTarget !== null) return;

      if (e.key === '/') {
        if (exportOpen || provenanceOpen) return;
        e.preventDefault();
        e.stopPropagation();
        suppressSlashUntilRef.current = performance.now() + 140;
        if (mode === 'atlas') {
          if (leftCollapsed) {
            setLeftCollapsed(false);
            window.requestAnimationFrame(() => atlasSearchRef.current?.focus());
          } else {
            atlasSearchRef.current?.focus();
          }
        } else if (simLeftCollapsed) {
          setSimLeftCollapsed(false);
          window.requestAnimationFrame(() => simSearchRef.current?.focus());
        } else {
          simSearchRef.current?.focus();
        }
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setExportOpen(false);
        setProvenanceOpen((v) => !v);
        return;
      }

      if (e.key === 'e' || e.key === 'E') {
        if (selectedParcelId) {
          e.preventDefault();
          setProvenanceOpen(false);
          setExportOpen((v) => !v);
        }
        return;
      }

      if (exportOpen || provenanceOpen) return;

      if (e.key === 'f' || e.key === 'F') {
        if (mode === 'atlas') {
          e.preventDefault();
          setViewMode((v) => (v === 'naive' ? 'reality' : 'naive'));
        }
        return;
      }

      if (e.key === '1') {
        e.preventDefault();
        handleModeChange('atlas');
        return;
      }

      if (e.key === '2') {
        e.preventDefault();
        handleModeChange('simulator');
        return;
      }

      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (e.target instanceof HTMLInputElement && e.target.type === 'range') {
          return;
        }
        if (shortlist.length === 0) return;
        e.preventDefault();
        const curIdx = shortlist.findIndex((s) => s.parcel.id === selectedParcelId);
        const nextIdx =
          e.key === 'ArrowDown'
            ? curIdx < 0
              ? 0
              : (curIdx + 1) % shortlist.length
            : curIdx <= 0
              ? shortlist.length - 1
              : curIdx - 1;
        const nextEntry = shortlist[nextIdx];
        if (nextEntry) {
          handleSelectAndFlyTo(nextEntry.parcel);
        }
      }
    };

    const onBeforeInput = (ev: InputEvent) => {
      if (ev.data === '/' && performance.now() < suppressSlashUntilRef.current) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.code === 'Escape' || e.keyCode === 27) {
        const activeEl =
          typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const textTarget = isTextEntryTarget(e.target)
          ? e.target
          : isTextEntryTarget(activeEl)
            ? activeEl
            : null;
        if (textTarget !== null) {
          e.preventDefault();
          e.stopPropagation();
          textTarget.blur();
          const navBtn = document.querySelector<HTMLButtonElement>('header nav button[aria-pressed="true"]');
          if (navBtn) {
            navBtn.focus({ preventScroll: true });
          } else {
            document.getElementById('datum-main-canvas')?.focus({ preventScroll: true });
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('beforeinput', onBeforeInput, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('beforeinput', onBeforeInput, true);
    };
  }, [
    exportOpen,
    provenanceOpen,
    mode,
    filters.waterfallGateFilter,
    selectedParcelId,
    leftCollapsed,
    simLeftCollapsed,
    shortlist,
    handleModeChange,
    handleSelectAndFlyTo,
  ]);

  const handleCopyDeepLink = useCallback(async (): Promise<boolean> => {
    const fullUrl = `${window.location.origin}${window.location.pathname}${canonicalHash}`;
    if (window.location.hash !== canonicalHash) {
      lastWrittenHashRef.current = canonicalHash;
      window.history.replaceState(null, '', canonicalHash);
    }
    try {
      await navigator.clipboard.writeText(fullUrl);
      return true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = fullUrl;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  }, [canonicalHash]);

  const handlePatchFilters = useCallback((patch: Partial<AtlasFilters>) => {
    if (
      typeof patch.searchQuery === 'string' &&
      patch.searchQuery.endsWith('/') &&
      performance.now() < suppressSlashUntilRef.current
    ) {
      return;
    }
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleToggleOverlay = useCallback((key: keyof OverlayToggles) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleSelectParcel = useCallback((parcelId: string) => {
    setSelectedParcelId(parcelId);
    setDossierCollapsed(false);
    setSimRightCollapsed(false);
  }, []);

  const handleToggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const handleOpenProvenance = useCallback(() => {
    setExportOpen(false);
    setProvenanceOpen(true);
  }, []);

  const handleCloseProvenance = useCallback(() => {
    setProvenanceOpen(false);
  }, []);

  const handleOpenExport = useCallback(() => {
    setProvenanceOpen(false);
    setExportOpen(true);
  }, []);

  const handleCloseExport = useCallback(() => {
    setExportOpen(false);
  }, []);

  const handleToggleOptimalDiff = useCallback(() => {
    setShowOptimalDiff((v) => !v);
  }, []);

  const handleSelectWaterfallGate = useCallback((gate: GateId | null) => {
    setFilters((prev) => ({ ...prev, waterfallGateFilter: gate }));
    if (gate !== null) {
      setViewMode('reality');
    }
  }, []);

  const handlePatchSimStack = useCallback((patch: Partial<PodStackConfig>) => {
    setSimStack((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleSelectRfp = useCallback((nextRfpId: RfpId) => {
    const nextRfp = CUSTOMER_RFPS[nextRfpId];
    setRfpId(nextRfpId);
    setSimStack((prev) => ({
      ...prev,
      bidDays: nextRfp.targetLiveDays,
      gpuCapexUsd: nextRfp.gpuCapexUsd,
    }));
  }, []);

  const handleApplyParetoWinner = useCallback(() => {
    const opt = simResult?.optimalCandidate;
    if (!opt) return;
    const winnerParcel = parcels.find((p) => p.id === opt.parcelId);
    if (!winnerParcel) return;
    setSimStack(opt.stack);
    handleSelectAndFlyTo(winnerParcel);
  }, [simResult, parcels, handleSelectAndFlyTo]);

  const handleJumpScenario = useCallback(
    (scenario: 'trap' | 'nyc_exempt' | 'nj4b' | 'optimal') => {
      if (scenario === 'optimal') {
        handleApplyParetoWinner();
        return;
      }
      const rfp = CUSTOMER_RFPS[rfpId];
      if (scenario === 'trap') {
        const trap = pickTrapParcelForRfp(rfpId, parcels);
        if (trap) {
          setSimStepZeroSeq((s) => s + 1);
          setSimStack(buildStarterSimStack(rfpId, trap, 'trap'));
          handleSelectAndFlyTo(trap);
        }
        return;
      }
      if (scenario === 'nyc_exempt') {
        const nycExempt = pickNycExemptForRfp(rfpId, parcels);
        if (nycExempt) {
          setSimStack(buildOptimalStackForParcel(rfp, nycExempt, rfp.targetLiveDays));
          handleSelectAndFlyTo(nycExempt);
        }
        return;
      }
      const nj = pickNj4bParcelForRfp(rfpId, parcels);
      if (nj) {
        setSimStack(buildOptimalStackForParcel(rfp, nj, rfp.targetLiveDays));
        handleSelectAndFlyTo(nj);
      }
    },
    [rfpId, parcels, handleApplyParetoWinner, handleSelectAndFlyTo],
  );

  const handleToggleLeftCollapse = useCallback(() => {
    setLeftCollapsed((c) => !c);
  }, []);

  const handleToggleSimLeftCollapse = useCallback(() => {
    setSimLeftCollapsed((c) => !c);
  }, []);

  const handleToggleDossierCollapse = useCallback(() => {
    setDossierCollapsed((c) => !c);
  }, []);

  const handleCloseDossier = useCallback(() => {
    setSelectedParcelId(null);
  }, []);

  const handleToggleSimRightCollapse = useCallback(() => {
    setSimRightCollapsed((c) => !c);
  }, []);

  const cameraPadding = useMemo(
    () => ({
      top: 72,
      bottom: mode === 'atlas' ? 116 : 40,
      left: 56,
      right: 56,
    }),
    [mode],
  );

  if (loadError) {
    return (
      <main className="grid h-screen w-screen place-items-center p-6" style={{ background: 'var(--ground)' }}>
        <div
          className="max-w-md p-5"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--crimson)',
            borderRadius: '2px',
          }}
        >
          <div className="micro-label" style={{ color: 'var(--crimson)' }}>
            STATIC CORRIDOR PAYLOAD ERROR
          </div>
          <div className="tabular-mono mt-2 text-[12px]" style={{ color: 'var(--ink-hi)' }}>
            {loadError}
          </div>
        </div>
      </main>
    );
  }

  if (!bundles) {
    return (
      <main className="cad-canvas-grid grid h-screen w-screen place-items-center" style={{ background: 'var(--ground)' }}>
        <div
          className="px-6 py-4"
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--line-hi)',
            borderRadius: '2px',
          }}
        >
          <div className="micro-label" style={{ color: 'var(--ice)' }}>
            ANTEMYTH // DATUM
          </div>
          <div className="tabular-mono mt-1.5 text-[11px]" style={{ color: 'var(--ink-2)' }}>
            UNPACKING {parcels.length > 0 ? parcels.length.toLocaleString('en-US') : 'CORRIDOR'} VERIFIED NY–NJ PARCELS...
          </div>
        </div>
      </main>
    );
  }

  return (
    <>
      <div
        className="screen-app-shell flex h-screen w-screen flex-col overflow-hidden"
        style={{ background: 'var(--ground)', color: 'var(--ink)' }}
      >
        <TopRail
          mode={mode}
          onModeChange={handleModeChange}
          totalParcels={parcels.length}
          seedHex={topRailSeedHex}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenProvenance={handleOpenProvenance}
          onOpenExport={handleOpenExport}
          canExport={underwritingReport !== null}
          onCopyDeepLink={handleCopyDeepLink}
        />

        <div className="relative flex min-h-0 flex-1 w-full overflow-hidden">
          {/* Left Operational Rail (Mode 1 Atlas OR Mode 2 Simulator Stack Config) */}
          {mode === 'atlas' ? (
            <LeftRail
              collapsed={leftCollapsed}
              onToggleCollapse={handleToggleLeftCollapse}
              viewMode={viewMode}
              onViewModeChange={setViewMode}
              filters={filters}
              onFiltersChange={handlePatchFilters}
              overlays={overlays}
              onToggleOverlay={handleToggleOverlay}
              waterfall={waterfall}
              searchMatches={searchMatches}
              shortlist={shortlist}
              selectedParcelId={selectedParcelId}
              onSelectAndFlyTo={handleSelectAndFlyTo}
              searchInputRef={atlasSearchRef}
            />
          ) : (
            <SimulatorLeftRail
              collapsed={simLeftCollapsed}
              onToggleCollapse={handleToggleSimLeftCollapse}
              rfpId={rfpId}
              onSelectRfp={handleSelectRfp}
              stack={simStack}
              onPatchStack={handlePatchSimStack}
              selectedParcel={selectedParcel}
              parcels={parcels}
              simResult={simResult}
              onSelectParcel={handleSelectAndFlyTo}
              onJumpScenario={handleJumpScenario}
              searchInputRef={simSearchRef}
            />
          )}

          {/* Center Shared Full-Bleed WebGL MapLibre Spatial Canvas */}
          <main
            id="datum-main-canvas"
            tabIndex={-1}
            className="cad-canvas-grid relative min-w-0 flex-1 h-full overflow-hidden outline-none"
          >
            <Suspense fallback={<div className="cad-canvas-grid h-full w-full" />}>
              <CorridorMap
                parcels={parcels}
                evals={evals}
                visibleIndices={visibleIndices}
                selectedParcelId={selectedParcelId}
                onSelectParcel={handleSelectParcel}
                viewMode={mode === 'simulator' ? 'reality' : viewMode}
                overlays={overlays}
                theme={theme}
                hubsAndBenchmarks={bundles.hubsAndBenchmarks}
                conedNetworks={bundles.conedNetworks}
                njUtilities={bundles.njUtilities}
                corridorWireframe={bundles.corridorWireframe}
                flyToTarget={flyToTarget}
                optimalDiffArc={optimalDiffArc}
                cameraPadding={cameraPadding}
              />
            </Suspense>

            {mode === 'atlas' && (
              <WaterfallBar
                waterfall={waterfall}
                activeGateFilter={filters.waterfallGateFilter}
                onSelectGateFilter={handleSelectWaterfallGate}
                viewMode={viewMode}
              />
            )}
          </main>

          {/* Right Pane: Mode 1 Parcel Underwriting Dossier OR Mode 2 Risk Desk Console */}
          {mode === 'atlas' ? (
            <ParcelDossier
              report={underwritingReport}
              simResult={null}
              collapsed={dossierCollapsed}
              onToggleCollapse={handleToggleDossierCollapse}
              onClose={handleCloseDossier}
              onOpenExport={handleOpenExport}
            />
          ) : (
            <SimulatorConsole
              simResult={simResult}
              hubsAndBenchmarks={bundles.hubsAndBenchmarks}
              collapsed={simRightCollapsed}
              onToggleCollapse={handleToggleSimRightCollapse}
              showOptimalDiff={showOptimalDiff}
              onToggleOptimalDiff={handleToggleOptimalDiff}
              onApplyParetoWinner={handleApplyParetoWinner}
              onOpenExport={handleOpenExport}
              initialStepZeroSeq={simStepZeroSeq}
            />
          )}
        </div>

        <ProvenanceModal
          open={provenanceOpen}
          onClose={handleCloseProvenance}
          provenance={bundles.provenance}
        />

        <ExportModal
          open={exportOpen}
          onClose={handleCloseExport}
          report={underwritingReport}
          provenance={bundles.provenance}
          simResult={mode === 'simulator' ? simResult : null}
        />
      </div>

      {/* Dedicated 2-Page Architectural Print Packet (@media print only) */}
      <PrintPacket
        report={underwritingReport}
        provenance={bundles.provenance}
        simResult={mode === 'simulator' ? simResult : null}
      />
    </>
  );
}
