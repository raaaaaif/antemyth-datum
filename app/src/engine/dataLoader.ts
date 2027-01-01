/**
 * Columnar JSON unpacker & static data loader for ANTEMYTH // DATUM.
 * Zero Node-only imports so this module bundles cleanly for Cloudflare Pages
 * while remaining directly testable in Vitest with JSON loaded from disk.
 */

import { estimateParcelService } from './electrical';
import type {
  DobSwitchTier,
  FloodZone,
  HubsAndBenchmarks,
  IsoZone,
  IxpId,
  Jurisdiction,
  ParcelRecord,
  ParcelsCalibration,
  ParcelsDataset,
  ProvenanceManifest,
  UtilityCode,
} from './types';

export const EXPECTED_PARCEL_COLUMNS = [
  'id',
  'jur',
  'submarket',
  'muni',
  'addr',
  'lat',
  'lon',
  'owner',
  'ownerProv',
  'mailAddr',
  'zoning',
  'bldgClass',
  'landUse',
  'bldgSf',
  'areaProv',
  'lotSf',
  'floors',
  'yearBuilt',
  'imprvtVal',
  'njseaFlag',
  'njUezFlag',
  'crtZone',
  'll84Year',
  'espmType',
  'annualKwh',
  'kwhProv',
  'peakKw',
  'peakProv',
  'loadFactor',
  'peakMonth',
  'augSeasonality',
  'ghgTons',
  'isCampusAlloc',
  'sameLotGsf',
  'utility',
  'isoZone',
  'conedNet',
  'conedLsrv',
  'conedNws',
  'coned460vDistFt',
  'coned460vCap',
  'coned460vCount250m',
  'gridProv',
  'dobSwitchTier',
  'dobFloorKva',
  'dobUtilNotify',
  'dobJobCount',
  'dobLatestDate',
  'serviceProv',
  'floodZone',
  'sfha',
  'bfeFt',
  'floodProv',
  'distToResFt',
  'nearestResZone',
  'adjResZone',
  'resOverlooks',
  'nearestIxpId',
  'nearestIxpKm',
  'dist60HudKm',
  'dist111EighthKm',
  'distNy4Km',
] as const;

export type RawParcelRow = readonly (string | number | null)[];

export interface RawParcelsJson {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly calibration: ParcelsCalibration;
  readonly columns: readonly string[];
  readonly rows: readonly RawParcelRow[];
}

function asStr(v: string | number | null | undefined, fallback = ''): string {
  return typeof v === 'string' ? v : v === null || v === undefined ? fallback : String(v);
}

function asOptStr(v: string | number | null | undefined): string | null {
  return typeof v === 'string' ? v : null;
}

function asNum(v: string | number | null | undefined, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function asOptNum(v: string | number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asBool(v: string | number | null | undefined): boolean {
  return v === 1 || v === '1';
}

const VALID_JURISDICTIONS = new Set<string>(['NYC', 'NJ']);
const VALID_UTILITIES = new Set<string>(['CONED', 'PSEG', 'RECO', 'JCPL', 'MUNI']);
const VALID_ISO_ZONES = new Set<string>(['NYISO_J', 'PJM_PS', 'PJM_RECO', 'PJM_JCPL']);

const DATASET_WARMUP_HOOKS: Array<(parcels: readonly ParcelRecord[]) => void> = [];

/**
 * Registers an internal deterministic cache/evaluator warm-up callback invoked once when a full corridor dataset is unpacked.
 */
export function registerDatasetWarmupHook(
  hook: (parcels: readonly ParcelRecord[]) => void,
): void {
  DATASET_WARMUP_HOOKS.push(hook);
}

export function unpackParcelsDataset(raw: RawParcelsJson): ParcelsDataset {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.columns) || !Array.isArray(raw.rows)) {
    throw new Error('parcels.json invalid payload: expected columnar { columns, rows } object');
  }
  if (raw.columns.length !== EXPECTED_PARCEL_COLUMNS.length) {
    throw new Error(
      `parcels.json column mismatch: expected ${EXPECTED_PARCEL_COLUMNS.length}, got ${raw.columns.length}`,
    );
  }
  for (let i = 0; i < EXPECTED_PARCEL_COLUMNS.length; i++) {
    if (raw.columns[i] !== EXPECTED_PARCEL_COLUMNS[i]) {
      throw new Error(
        `parcels.json column[${i}] mismatch: expected '${EXPECTED_PARCEL_COLUMNS[i]}', got '${raw.columns[i]}'`,
      );
    }
  }

  const parcels: ParcelRecord[] = [];
  for (let i = 0; i < raw.rows.length; i++) {
    const r = raw.rows[i];
    if (!r || !Array.isArray(r) || r.length < EXPECTED_PARCEL_COLUMNS.length) {
      throw new Error(`parcels.json row[${i}] malformed: expected ${EXPECTED_PARCEL_COLUMNS.length} fields`);
    }
    const id = asStr(r[0]);
    const jurRaw = asStr(r[1]);
    const lat = asNum(r[5], Number.NaN);
    const lon = asNum(r[6], Number.NaN);
    const ownerProv = asStr(r[8]) as 'REC' | 'REDACTED';
    const bldgSf = asNum(r[13], Number.NaN);
    const utilRaw = asStr(r[34]);
    const isoRaw = asStr(r[35]);
    const distToResFt = asNum(r[53], Number.NaN);

    if (!id) {
      throw new Error(`parcels.json row[${i}] missing id`);
    }
    if (!VALID_JURISDICTIONS.has(jurRaw)) {
      throw new Error(`parcels.json row[${i}] (${id}) invalid jurisdiction '${jurRaw}'`);
    }
    if (!VALID_UTILITIES.has(utilRaw)) {
      throw new Error(`parcels.json row[${i}] (${id}) invalid utility '${utilRaw}'`);
    }
    if (!VALID_ISO_ZONES.has(isoRaw)) {
      throw new Error(`parcels.json row[${i}] (${id}) invalid isoZone '${isoRaw}'`);
    }
    if (!Number.isFinite(lat) || lat < 39.0 || lat > 42.5 || !Number.isFinite(lon) || lon < -76.0 || lon > -72.0) {
      throw new Error(`parcels.json row[${i}] (${id}) coordinates out of NY-NJ corridor bounds (${lat}, ${lon})`);
    }
    if (!Number.isFinite(bldgSf) || bldgSf <= 0) {
      throw new Error(`parcels.json row[${i}] (${id}) invalid bldgSf '${String(r[13])}'`);
    }
    if (!Number.isFinite(distToResFt) || distToResFt < 0) {
      throw new Error(`parcels.json row[${i}] (${id}) invalid distToResFt '${String(r[53])}'`);
    }

    const jur = jurRaw as Jurisdiction;
    // NJ Daniel's Law (P.L. 2020, c. 125): strictly suppress mailAddr on all NJ & REDACTED parcels at load time
    const mailAddr = ownerProv === 'REDACTED' || jur === 'NJ' ? null : asOptStr(r[9]);

    const rec: ParcelRecord = {
      id,
      jur,
      submarket: asStr(r[2]),
      muni: asStr(r[3]),
      addr: asStr(r[4]),
      lat,
      lon,
      owner: asStr(r[7]),
      ownerProv,
      mailAddr,
      zoning: asStr(r[10]),
      bldgClass: asStr(r[11]),
      landUse: asStr(r[12]),
      bldgSf,
      areaProv: asStr(r[14]) as 'REC' | 'MOD',
      lotSf: asNum(r[15]),
      floors: asOptNum(r[16]),
      yearBuilt: asOptNum(r[17]),
      imprvtVal: asOptNum(r[18]),
      njseaFlag: asBool(r[19]),
      njUezFlag: asBool(r[20]),
      crtZone: asBool(r[21]),
      ll84Year: asOptNum(r[22]),
      espmType: asOptStr(r[23]),
      annualKwh: asOptNum(r[24]),
      kwhProv: asStr(r[25]) as 'MET' | 'MOD',
      peakKw: asOptNum(r[26]),
      peakProv: asStr(r[27]) as 'MET' | 'DER' | 'MOD',
      loadFactor: asOptNum(r[28]),
      peakMonth: asOptStr(r[29]),
      augSeasonality: asOptNum(r[30]),
      ghgTons: asOptNum(r[31]),
      isCampusAlloc: asBool(r[32]),
      sameLotGsf: asNum(r[33]),
      utility: utilRaw as UtilityCode,
      isoZone: isoRaw as IsoZone,
      conedNet: asOptStr(r[36]),
      conedLsrv: asBool(r[37]),
      conedNws: asBool(r[38]),
      coned460vDistFt: asOptNum(r[39]),
      coned460vCap: asOptStr(r[40]),
      coned460vCount250m: asNum(r[41]),
      gridProv: asStr(r[42]) as 'REC' | 'UNAVAIL',
      dobSwitchTier: asStr(r[43]) as DobSwitchTier,
      dobFloorKva: asNum(r[44]),
      dobUtilNotify: asBool(r[45]),
      dobJobCount: asNum(r[46]),
      dobLatestDate: asOptStr(r[47]),
      serviceProv: asStr(r[48]) as 'REC' | 'MOD',
      floodZone: asStr(r[49]) as FloodZone,
      sfha: asBool(r[50]),
      bfeFt: asOptNum(r[51]),
      floodProv: asStr(r[52]) as 'REC' | 'DER',
      distToResFt,
      nearestResZone: asOptStr(r[54]),
      adjResZone: asBool(r[55]),
      resOverlooks: asBool(r[56]),
      nearestIxpId: asStr(r[57]) as IxpId,
      nearestIxpKm: asNum(r[58]),
      dist60HudKm: asNum(r[59]),
      dist111EighthKm: asNum(r[60]),
      distNy4Km: asNum(r[61]),
    };
    estimateParcelService(rec);
    parcels.push(rec);
  }

  if (parcels.length >= 1000) {
    for (let i = 0; i < DATASET_WARMUP_HOOKS.length; i++) {
      DATASET_WARMUP_HOOKS[i]!(parcels);
    }
  }

  return {
    schemaVersion: raw.schemaVersion,
    generatedAt: raw.generatedAt,
    calibration: raw.calibration,
    parcels,
  };
}

export async function fetchCorridorBundles(basePath = './data'): Promise<{
  dataset: ParcelsDataset;
  hubsAndBenchmarks: HubsAndBenchmarks;
}> {
  const [parcelsResp, hubsResp] = await Promise.all([
    fetch(`${basePath}/parcels.json`),
    fetch(`${basePath}/hubs-and-benchmarks.json`),
  ]);
  if (!parcelsResp.ok) {
    throw new Error(`Failed to fetch parcels.json: HTTP ${parcelsResp.status}`);
  }
  if (!hubsResp.ok) {
    throw new Error(`Failed to fetch hubs-and-benchmarks.json: HTTP ${hubsResp.status}`);
  }
  const [rawParcels, hubsAndBenchmarks] = (await Promise.all([
    parcelsResp.json(),
    hubsResp.json(),
  ])) as [RawParcelsJson, HubsAndBenchmarks];

  return {
    dataset: unpackParcelsDataset(rawParcels),
    hubsAndBenchmarks,
  };
}

export interface GeoJsonFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly {
    readonly type: 'Feature';
    readonly properties: Readonly<Record<string, unknown>>;
    readonly geometry: {
      readonly type: string;
      readonly coordinates: unknown;
    };
  }[];
}

export interface AtlasStaticBundles {
  readonly dataset: ParcelsDataset;
  readonly hubsAndBenchmarks: HubsAndBenchmarks;
  readonly conedNetworks: GeoJsonFeatureCollection;
  readonly njUtilities: GeoJsonFeatureCollection;
  readonly corridorWireframe: GeoJsonFeatureCollection;
  readonly provenance: ProvenanceManifest;
}

export async function fetchAtlasStaticBundles(
  basePath = './data',
): Promise<AtlasStaticBundles> {
  const [
    parcelsResp,
    hubsResp,
    conedResp,
    njUtilResp,
    wireframeResp,
    provResp,
  ] = await Promise.all([
    fetch(`${basePath}/parcels.json`),
    fetch(`${basePath}/hubs-and-benchmarks.json`),
    fetch(`${basePath}/coned-networks.geojson`),
    fetch(`${basePath}/nj-utilities.geojson`),
    fetch(`${basePath}/corridor-wireframe.geojson`),
    fetch(`${basePath}/provenance.json`),
  ]);

  if (!parcelsResp.ok) throw new Error(`Failed to fetch parcels.json: HTTP ${parcelsResp.status}`);
  if (!hubsResp.ok) throw new Error(`Failed to fetch hubs-and-benchmarks.json: HTTP ${hubsResp.status}`);
  if (!conedResp.ok) throw new Error(`Failed to fetch coned-networks.geojson: HTTP ${conedResp.status}`);
  if (!njUtilResp.ok) throw new Error(`Failed to fetch nj-utilities.geojson: HTTP ${njUtilResp.status}`);
  if (!wireframeResp.ok) throw new Error(`Failed to fetch corridor-wireframe.geojson: HTTP ${wireframeResp.status}`);
  if (!provResp.ok) throw new Error(`Failed to fetch provenance.json: HTTP ${provResp.status}`);

  const [
    rawParcels,
    hubsAndBenchmarks,
    conedNetworks,
    njUtilities,
    corridorWireframe,
    provenance,
  ] = (await Promise.all([
    parcelsResp.json(),
    hubsResp.json(),
    conedResp.json(),
    njUtilResp.json(),
    wireframeResp.json(),
    provResp.json(),
  ])) as [
    RawParcelsJson,
    HubsAndBenchmarks,
    GeoJsonFeatureCollection,
    GeoJsonFeatureCollection,
    GeoJsonFeatureCollection,
    ProvenanceManifest,
  ];

  return {
    dataset: unpackParcelsDataset(rawParcels),
    hubsAndBenchmarks,
    conedNetworks,
    njUtilities,
    corridorWireframe,
    provenance,
  };
}
