/**
 * Deterministic URL Hash Deep-Linking for ANTEMYTH // DATUM.
 * Encodes and decodes Mode 1 (Atlas) and Mode 2 (Guarantee the Date Simulator)
 * state via pure URLSearchParams — zero external router dependencies,
 * Cloudflare Pages & GitHub Pages subpath compatible.
 */

import type {
  CoolingTopology,
  ElectricalTapTopology,
  ItLiquidClass,
  Ll97Strategy,
  OccupancyContract,
  PowerBillingStructure,
  RfpId,
  UpsArchitecture,
} from '../engine';
import {
  DEFAULT_ATLAS_FILTERS,
  DEFAULT_OVERLAY_TOGGLES,
  type BatterySpecPreset,
  type CoolingSpecPreset,
  type GateId,
  type JurFilter,
  type OverlayToggles,
  type PodCapacityOption,
  type RealityViewMode,
  type UtilityFilter,
  type VerdictFilter,
} from './atlasModel';

export type HashAppMode = 'atlas' | 'simulator';
export type HashThemeMode = 'dark' | 'light';

export interface UrlHashState {
  readonly mode: HashAppMode;
  readonly theme: HashThemeMode;
  readonly parcelId: string | null;
  readonly viewMode: RealityViewMode;
  readonly atlasKw: PodCapacityOption;
  readonly atlasCooling: CoolingSpecPreset;
  readonly atlasBattery: BatterySpecPreset;
  readonly jur?: JurFilter;
  readonly utility?: UtilityFilter;
  readonly verdict?: VerdictFilter;
  readonly search?: string;
  readonly gate?: GateId | null;
  readonly overlays?: string;
  readonly rfpId: RfpId;
  readonly cooling: CoolingTopology;
  readonly itClass: ItLiquidClass;
  readonly battery: UpsArchitecture;
  readonly tapTopology: ElectricalTapTopology;
  readonly contract: OccupancyContract;
  readonly lienWaiverUcc1: boolean;
  readonly snda: boolean;
  readonly ll97Strategy: Ll97Strategy;
  readonly ownerHasDecarbPlan: boolean;
  readonly powerBilling: PowerBillingStructure;
  readonly acousticPkg: boolean;
  readonly bidDays: number;
  readonly showOptimalDiff: boolean;
  readonly isHighTension?: boolean;
  readonly assumesHost12MoIdr?: boolean;
  readonly dualIsoFailover?: boolean;
  readonly seedHex?: string;
}

export interface DecodedUrlHash {
  readonly mode?: HashAppMode;
  readonly theme?: HashThemeMode;
  readonly parcelId?: string;
  readonly viewMode?: RealityViewMode;
  readonly atlasKw?: PodCapacityOption;
  readonly atlasCooling?: CoolingSpecPreset;
  readonly atlasBattery?: BatterySpecPreset;
  readonly jur?: JurFilter;
  readonly utility?: UtilityFilter;
  readonly verdict?: VerdictFilter;
  readonly search?: string;
  readonly gate?: GateId | null;
  readonly overlays?: string;
  readonly rfpId?: RfpId;
  readonly cooling?: CoolingTopology;
  readonly itClass?: ItLiquidClass;
  readonly battery?: UpsArchitecture;
  readonly tapTopology?: ElectricalTapTopology;
  readonly contract?: OccupancyContract;
  readonly lienWaiverUcc1?: boolean;
  readonly snda?: boolean;
  readonly ll97Strategy?: Ll97Strategy;
  readonly ownerHasDecarbPlan?: boolean;
  readonly powerBilling?: PowerBillingStructure;
  readonly acousticPkg?: boolean;
  readonly bidDays?: number;
  readonly showOptimalDiff?: boolean;
  readonly isHighTension?: boolean;
  readonly assumesHost12MoIdr?: boolean;
  readonly dualIsoFailover?: boolean;
  readonly seedHex?: string;
}

const VALID_RFPS: ReadonlySet<string> = new Set<RfpId>(['RFP-01', 'RFP-02', 'RFP-03', 'RFP-04']);
const VALID_COOLING: ReadonlySet<string> = new Set<CoolingTopology>([
  'dry_yard_600',
  'dry_yard_1000',
  'adiabatic_600',
  'dry_roof_1000',
  'trim_chiller_600',
  'evap_tower',
]);
const VALID_IT: ReadonlySet<string> = new Set<ItLiquidClass>(['W45', 'W40', 'W32']);
const VALID_UPS: ReadonlySet<string> = new Set<UpsArchitecture>([
  'vrla_65kwh',
  'flywheel',
  'liion_bess',
]);
const VALID_TAP: ReadonlySet<string> = new Set<ElectricalTapTopology>([
  'downstream_2nd_ocpd',
  'upstream_2nd_ocpd',
]);
const VALID_CONTRACT: ReadonlySet<string> = new Set<OccupancyContract>([
  'non_exclusive_license',
  'sublease',
  'irrevocable_exclusive_license',
]);
const VALID_LL97: ReadonlySet<string> = new Set<Ll97Strategy>([
  'unshielded',
  'antemyth_indemnity',
  'tier4_rec',
]);
const VALID_BILLING: ReadonlySet<string> = new Set<PowerBillingStructure>([
  'cost_reimb',
  'flat_markup',
]);
const VALID_ATLAS_KW: ReadonlySet<number> = new Set<PodCapacityOption>([350, 500, 820, 1000]);
const VALID_ATLAS_COOLING: ReadonlySet<string> = new Set<CoolingSpecPreset>([
  'dry_1000_w45',
  'dry_600_w45',
  'trim_w32',
]);
const VALID_ATLAS_BATTERY: ReadonlySet<string> = new Set<BatterySpecPreset>([
  'vrla_68',
  'liion_gt1',
]);
const VALID_JUR: ReadonlySet<string> = new Set<JurFilter>(['ALL', 'NYC', 'NJ']);
const VALID_UTILITY: ReadonlySet<string> = new Set<UtilityFilter>([
  'ALL',
  'CONED',
  'PSEG',
  'RECO',
  'JCPL',
  'MUNI',
]);
const VALID_VERDICT: ReadonlySet<string> = new Set<VerdictFilter>(['ALL', 'PASS', 'WARN', 'FAIL']);
const VALID_GATE: ReadonlySet<string> = new Set<GateId>(['G1', 'G2', 'G3', 'G4', 'G5', 'G6']);

const OVERLAY_KEYS: readonly { readonly key: keyof OverlayToggles; readonly token: string }[] = [
  { key: 'conedNetworks', token: 'cn' },
  { key: 'njUtilities', token: 'nj' },
  { key: 'floodSfha', token: 'fl' },
  { key: 'ixpFiber', token: 'ix' },
  { key: 'hudsonSeam', token: 'hs' },
];
const VALID_OVERLAY_TOKENS: ReadonlySet<string> = new Set(OVERLAY_KEYS.map((o) => o.token));

export function encodeOverlayToggles(overlays: OverlayToggles): string {
  const active: string[] = [];
  for (const item of OVERLAY_KEYS) {
    if (overlays[item.key]) {
      active.push(item.token);
    }
  }
  return active.length === 0 ? 'none' : active.join(',');
}

export function decodeOverlayToggles(raw: string | undefined): OverlayToggles | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;
  if (trimmed === 'none') {
    return {
      conedNetworks: false,
      njUtilities: false,
      floodSfha: false,
      ixpFiber: false,
      hudsonSeam: false,
    };
  }
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0 || parts.some((p) => !VALID_OVERLAY_TOKENS.has(p))) {
    return undefined;
  }
  const activeSet = new Set(parts);
  return {
    conedNetworks: activeSet.has('cn'),
    njUtilities: activeSet.has('nj'),
    floodSfha: activeSet.has('fl'),
    ixpFiber: activeSet.has('ix'),
    hudsonSeam: activeSet.has('hs'),
  };
}

const DEFAULT_OVERLAYS_STR = encodeOverlayToggles(DEFAULT_OVERLAY_TOGGLES);

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === '1' || raw === 'true') return true;
  if (raw === '0' || raw === 'false') return false;
  return undefined;
}

export function encodeAppStateToHash(state: UrlHashState): string {
  const params = new URLSearchParams();
  params.set('mode', state.mode === 'simulator' ? 'sim' : 'atlas');
  if (state.parcelId) {
    params.set('parcel', state.parcelId);
  }
  if (state.mode === 'simulator') {
    params.set('rfp', state.rfpId);
    if (state.seedHex) {
      params.set('seed', state.seedHex.replace(/^#/, ''));
    }
    params.set('cooling', state.cooling);
    params.set('it', state.itClass);
    params.set('battery', state.battery);
    params.set('tap', state.tapTopology);
    params.set('contract', state.contract);
    params.set('lien', state.lienWaiverUcc1 ? '1' : '0');
    params.set('snda', state.snda ? '1' : '0');
    params.set('ll97', state.ll97Strategy);
    params.set('decarb', state.ownerHasDecarbPlan ? '1' : '0');
    params.set('tariff', state.powerBilling);
    params.set('acoust', state.acousticPkg ? '1' : '0');
    params.set('bid', String(Math.round(Math.min(240, Math.max(30, state.bidDays)))));
    if (state.isHighTension !== undefined) {
      params.set('ht', state.isHighTension ? '1' : '0');
    }
    if (state.assumesHost12MoIdr !== undefined) {
      params.set('idr', state.assumesHost12MoIdr ? '1' : '0');
    }
    if (state.dualIsoFailover !== undefined) {
      params.set('failover', state.dualIsoFailover ? '1' : '0');
    }
    params.set('diff', state.showOptimalDiff ? '1' : '0');
  } else {
    params.set('view', state.viewMode);
    params.set('kw', String(state.atlasKw));
    params.set('acool', state.atlasCooling);
    params.set('abat', state.atlasBattery);
    if (state.jur !== undefined && state.jur !== DEFAULT_ATLAS_FILTERS.jur) {
      params.set('jur', state.jur);
    }
    if (state.utility !== undefined && state.utility !== DEFAULT_ATLAS_FILTERS.utility) {
      params.set('utility', state.utility);
    }
    if (state.verdict !== undefined && state.verdict !== DEFAULT_ATLAS_FILTERS.verdict) {
      params.set('verdict', state.verdict);
    }
    if (state.search !== undefined && state.search.trim().length > 0) {
      params.set('search', state.search.trim().slice(0, 80));
    }
    if (state.gate !== undefined && state.gate !== null) {
      params.set('gate', state.gate);
    }
    if (state.overlays !== undefined && state.overlays !== DEFAULT_OVERLAYS_STR) {
      const parsedOverlays = decodeOverlayToggles(state.overlays);
      if (parsedOverlays) {
        const canonical = encodeOverlayToggles(parsedOverlays);
        if (canonical !== DEFAULT_OVERLAYS_STR) {
          params.set('overlays', canonical);
        }
      }
    }
  }
  params.set('theme', state.theme);
  return `#${params.toString()}`;
}

export function decodeHashToAppState(rawHash: string): DecodedUrlHash {
  const trimmed = rawHash.trim().replace(/^#/, '').replace(/^\?/, '');
  if (!trimmed) return {};

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(trimmed);
  } catch {
    return {};
  }

  let mode: HashAppMode | undefined;
  const rawMode = params.get('mode');
  if (rawMode === 'sim' || rawMode === 'simulator') mode = 'simulator';
  else if (rawMode === 'atlas') mode = 'atlas';

  let theme: HashThemeMode | undefined;
  const rawTheme = params.get('theme');
  if (rawTheme === 'dark' || rawTheme === 'light') theme = rawTheme;

  const rawParcel = params.get('parcel')?.trim();
  const parcelId = rawParcel && rawParcel.length <= 40 ? rawParcel : undefined;

  let viewMode: RealityViewMode | undefined;
  const rawView = params.get('view');
  if (rawView === 'naive' || rawView === 'reality') viewMode = rawView;

  let atlasKw: PodCapacityOption | undefined;
  const rawKw = params.get('kw');
  if (rawKw !== null) {
    const parsedKw = Number(rawKw);
    if (VALID_ATLAS_KW.has(parsedKw)) {
      atlasKw = parsedKw as PodCapacityOption;
    }
  }

  const rawAcool = params.get('acool');
  const atlasCooling =
    rawAcool && VALID_ATLAS_COOLING.has(rawAcool)
      ? (rawAcool as CoolingSpecPreset)
      : undefined;

  const rawAbat = params.get('abat');
  const atlasBattery =
    rawAbat && VALID_ATLAS_BATTERY.has(rawAbat)
      ? (rawAbat as BatterySpecPreset)
      : undefined;

  const rawJur = params.get('jur')?.toUpperCase() ?? null;
  const jur = rawJur && VALID_JUR.has(rawJur) ? (rawJur as JurFilter) : undefined;

  const rawUtil = (params.get('utility') ?? params.get('util'))?.toUpperCase() ?? null;
  const utility =
    rawUtil && VALID_UTILITY.has(rawUtil) ? (rawUtil as UtilityFilter) : undefined;

  const rawVerdict = params.get('verdict')?.toUpperCase() ?? null;
  const verdict =
    rawVerdict && VALID_VERDICT.has(rawVerdict) ? (rawVerdict as VerdictFilter) : undefined;

  const rawSearch = params.get('search') ?? params.get('q');
  const search =
    rawSearch !== null && rawSearch.trim().length <= 80 ? rawSearch.trim() : undefined;

  const rawGate = params.get('gate')?.toUpperCase() ?? null;
  const gate =
    rawGate === 'NONE'
      ? null
      : rawGate && VALID_GATE.has(rawGate)
        ? (rawGate as GateId)
        : undefined;

  const rawOverlays = params.get('overlays') ?? params.get('ov') ?? undefined;
  const decodedOverlayObj = decodeOverlayToggles(rawOverlays);
  const overlays = decodedOverlayObj ? encodeOverlayToggles(decodedOverlayObj) : undefined;

  const rawRfp = params.get('rfp')?.toUpperCase() ?? null;
  const rfpId = rawRfp && VALID_RFPS.has(rawRfp) ? (rawRfp as RfpId) : undefined;

  const rawCooling = params.get('cooling');
  const cooling =
    rawCooling && VALID_COOLING.has(rawCooling)
      ? (rawCooling as CoolingTopology)
      : undefined;

  const rawIt = params.get('it')?.toUpperCase() ?? null;
  const itClass = rawIt && VALID_IT.has(rawIt) ? (rawIt as ItLiquidClass) : undefined;

  const rawBattery = params.get('battery');
  const battery =
    rawBattery && VALID_UPS.has(rawBattery) ? (rawBattery as UpsArchitecture) : undefined;

  const rawTap = params.get('tap');
  const tapTopology =
    rawTap && VALID_TAP.has(rawTap) ? (rawTap as ElectricalTapTopology) : undefined;

  const rawContract = params.get('contract');
  const contract =
    rawContract && VALID_CONTRACT.has(rawContract)
      ? (rawContract as OccupancyContract)
      : undefined;

  const lienWaiverUcc1 = parseBoolParam(params.get('lien'));
  const snda = parseBoolParam(params.get('snda'));
  const ownerHasDecarbPlan = parseBoolParam(params.get('decarb'));
  const acousticPkg = parseBoolParam(params.get('acoust'));
  const showOptimalDiff = parseBoolParam(params.get('diff'));
  const isHighTension = parseBoolParam(params.get('ht'));
  const assumesHost12MoIdr = parseBoolParam(params.get('idr'));
  const dualIsoFailover = parseBoolParam(params.get('failover'));

  const rawLl97 = params.get('ll97');
  const ll97Strategy =
    rawLl97 && VALID_LL97.has(rawLl97) ? (rawLl97 as Ll97Strategy) : undefined;

  const rawTariff = params.get('tariff');
  const powerBilling =
    rawTariff && VALID_BILLING.has(rawTariff)
      ? (rawTariff as PowerBillingStructure)
      : undefined;

  let bidDays: number | undefined;
  const rawBid = params.get('bid');
  if (rawBid !== null) {
    const n = Number(rawBid);
    if (Number.isFinite(n)) {
      bidDays = Math.round(Math.min(240, Math.max(30, n)));
    }
  }

  const rawSeed = params.get('seed')?.trim().replace(/^#/, '');
  const seedHex =
    rawSeed && /^[0-9A-Fa-f]{8}$/.test(rawSeed) ? `#${rawSeed.toUpperCase()}` : undefined;

  return {
    ...(mode !== undefined ? { mode } : {}),
    ...(theme !== undefined ? { theme } : {}),
    ...(parcelId !== undefined ? { parcelId } : {}),
    ...(viewMode !== undefined ? { viewMode } : {}),
    ...(atlasKw !== undefined ? { atlasKw } : {}),
    ...(atlasCooling !== undefined ? { atlasCooling } : {}),
    ...(atlasBattery !== undefined ? { atlasBattery } : {}),
    ...(jur !== undefined ? { jur } : {}),
    ...(utility !== undefined ? { utility } : {}),
    ...(verdict !== undefined ? { verdict } : {}),
    ...(search !== undefined ? { search } : {}),
    ...(gate !== undefined ? { gate } : {}),
    ...(overlays !== undefined ? { overlays } : {}),
    ...(rfpId !== undefined ? { rfpId } : {}),
    ...(cooling !== undefined ? { cooling } : {}),
    ...(itClass !== undefined ? { itClass } : {}),
    ...(battery !== undefined ? { battery } : {}),
    ...(tapTopology !== undefined ? { tapTopology } : {}),
    ...(contract !== undefined ? { contract } : {}),
    ...(lienWaiverUcc1 !== undefined ? { lienWaiverUcc1 } : {}),
    ...(snda !== undefined ? { snda } : {}),
    ...(ll97Strategy !== undefined ? { ll97Strategy } : {}),
    ...(ownerHasDecarbPlan !== undefined ? { ownerHasDecarbPlan } : {}),
    ...(powerBilling !== undefined ? { powerBilling } : {}),
    ...(acousticPkg !== undefined ? { acousticPkg } : {}),
    ...(bidDays !== undefined ? { bidDays } : {}),
    ...(showOptimalDiff !== undefined ? { showOptimalDiff } : {}),
    ...(isHighTension !== undefined ? { isHighTension } : {}),
    ...(assumesHost12MoIdr !== undefined ? { assumesHost12MoIdr } : {}),
    ...(dualIsoFailover !== undefined ? { dualIsoFailover } : {}),
    ...(seedHex !== undefined ? { seedHex } : {}),
  };
}
