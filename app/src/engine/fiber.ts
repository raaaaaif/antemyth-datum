/**
 * Deterministic Optical Fiber Propagation (SMF-28) & NY–NJ Carrier Hotel RTT Engine.
 * Zero non-deterministic RNG; calibrated to PeeringDB snapshot (2026-12-30) coordinates in hubs-and-benchmarks.json.
 */

import type { IxpId, ParcelRecord, SourceProof } from './types';

export const FIBER_VELOCITY_KM_PER_MS = 200.0; // Conservative SMF-28 (~204.19 km/ms exact)
export const FIBER_TORTUOSITY = 1.35; // Urban duct + Hudson River crossing routing multiplier
export const FIBER_SWITCHING_OVERHEAD_MS = 0.35; // Optical mux + transceivers + L1/L2 hop

/**
 * Verified PeeringDB coordinates for all 6 NY–NJ corridor carrier hotels / IXPs
 * (exact match to app/public/data/hubs-and-benchmarks.json).
 */
export const CANONICAL_IXP_COORDS: Record<
  IxpId,
  { readonly lat: number; readonly lon: number; readonly shortName: string }
> = {
  '60HUD': { lat: 40.71772, lon: -74.0083, shortName: '60 Hudson' },
  EQX_NY4: { lat: 40.77853, lon: -74.07224, shortName: 'Equinix NY4' },
  '111_8TH': { lat: 40.74147, lon: -74.00339, shortName: '111 8th Ave' },
  '165HALSEY': { lat: 40.73684, lon: -74.1734, shortName: '165 Halsey' },
  '32AOFA': { lat: 40.72, lon: -74.00456, shortName: '32 AofA' },
  CS_NY2: { lat: 40.7845, lon: -74.06512, shortName: 'CoreSite NY2' },
};

const ALL_CANONICAL_IXP_IDS: readonly IxpId[] = [
  '60HUD',
  'EQX_NY4',
  '111_8TH',
  '165HALSEY',
  '32AOFA',
  'CS_NY2',
];

export interface FiberLinkMetric {
  readonly hubId: IxpId;
  readonly hubShortName: string;
  readonly distanceKm: number;
  readonly physicalFloorRttMs: number;
  readonly routedL3RttMs: number;
}

export interface FiberEvaluation {
  readonly nearestIxpId: IxpId;
  readonly nearestDistanceKm: number;
  readonly nearestFloorRttMs: number;
  readonly nearestRoutedL3RttMs: number;
  readonly rtt60HudFloorMs: number;
  readonly rtt60HudL3Ms: number;
  readonly rtt111EighthFloorMs: number;
  readonly rtt111EighthL3Ms: number;
  readonly rttNy4FloorMs: number;
  readonly rttNy4L3Ms: number;
  readonly ashburnNoVaFloorMs: number;
  readonly ashburnNoVaL3Ms: number;
  readonly proof: SourceProof;
}

/**
 * Haversine great-circle distance in kilometers.
 */
export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * SMF-28 physical optical RTT floor: 2 * d_km * 1.35 / 200 + 0.35 ms.
 * Matches Ashburn NoVA benchmark: 349.99 km -> 5.075 ms (~5.08 ms floor).
 */
export function computeSmf28FloorRttMs(distanceKm: number): number {
  return (
    (2 * Math.max(0, distanceKm) * FIBER_TORTUOSITY) / FIBER_VELOCITY_KM_PER_MS +
    FIBER_SWITCHING_OVERHEAD_MS
  );
}

/**
 * Estimated routed L3 enterprise RTT (physical floor + BGP/metro router queueing & serialization).
 * Produces ~1.0–2.2 ms across core NY–NJ corridor and ~7.5 ms to Ashburn NoVA.
 */
export function computeRoutedL3RttMs(distanceKm: number): number {
  const floorMs = computeSmf28FloorRttMs(distanceKm);
  return floorMs * 1.42 + 0.25;
}

export const ASHBURN_NOVA_DIST_60HUD_KM = 349.99;

export function evaluateParcelFiber(
  parcel: Pick<
    ParcelRecord,
    'nearestIxpId' | 'nearestIxpKm' | 'dist60HudKm' | 'dist111EighthKm' | 'distNy4Km'
  >,
): FiberEvaluation {
  const nearestFloorRttMs = computeSmf28FloorRttMs(parcel.nearestIxpKm);
  const nearestRoutedL3RttMs = computeRoutedL3RttMs(parcel.nearestIxpKm);

  const rtt60HudFloorMs = computeSmf28FloorRttMs(parcel.dist60HudKm);
  const rtt60HudL3Ms = computeRoutedL3RttMs(parcel.dist60HudKm);

  const rtt111EighthFloorMs = computeSmf28FloorRttMs(parcel.dist111EighthKm);
  const rtt111EighthL3Ms = computeRoutedL3RttMs(parcel.dist111EighthKm);

  const rttNy4FloorMs = computeSmf28FloorRttMs(parcel.distNy4Km);
  const rttNy4L3Ms = computeRoutedL3RttMs(parcel.distNy4Km);

  const ashburnNoVaFloorMs = computeSmf28FloorRttMs(ASHBURN_NOVA_DIST_60HUD_KM);
  const ashburnNoVaL3Ms = computeRoutedL3RttMs(ASHBURN_NOVA_DIST_60HUD_KM);

  const nearestLabel = CANONICAL_IXP_COORDS[parcel.nearestIxpId]?.shortName ?? parcel.nearestIxpId;

  const proof: SourceProof = {
    id: 'fiber-smf28-rtt',
    metric: 'SMF-28 Optical RTT Floor & Routed L3 Estimate',
    formula: 'RTT_floor = (2 * d_km * 1.35) / 200 km/ms + 0.35 ms; RTT_L3 = 1.42 * RTT_floor + 0.25 ms',
    substitutedInputs: `d_nearest=${parcel.nearestIxpKm.toFixed(2)} km (${nearestLabel}), d_60Hud=${parcel.dist60HudKm.toFixed(2)} km, d_111_8th=${parcel.dist111EighthKm.toFixed(2)} km, d_NY4=${parcel.distNy4Km.toFixed(2)} km`,
    resultFormatted: `${nearestFloorRttMs.toFixed(2)} ms floor / ${nearestRoutedL3RttMs.toFixed(2)} ms L3 (vs Ashburn ${ashburnNoVaFloorMs.toFixed(2)} ms floor)`,
    provenanceTier: 'PHYS',
    citation: 'ITU-T G.652 SMF-28 (n=1.4682 -> 204.19 km/ms) + Verified PeeringDB Hub Coordinates',
    statutoryBasis:
      'Optical propagation floor derived from ITU-T G.652 single-mode fiber refractive index (200 km/ms conservative velocity with 1.35x metro duct/river-crossing tortuosity and 0.35 ms DWDM/L2 transceiver hop) vs Ashburn NoVA 349.99 km (5.08 ms floor / 7.5 ms routed L3).',
  };

  return {
    nearestIxpId: parcel.nearestIxpId,
    nearestDistanceKm: parcel.nearestIxpKm,
    nearestFloorRttMs,
    nearestRoutedL3RttMs,
    rtt60HudFloorMs,
    rtt60HudL3Ms,
    rtt111EighthFloorMs,
    rtt111EighthL3Ms,
    rttNy4FloorMs,
    rttNy4L3Ms,
    ashburnNoVaFloorMs,
    ashburnNoVaL3Ms,
    proof,
  };
}

/**
 * Returns best (minimum) routed L3 and physical floor RTT strictly across the RFP's target IXPs,
 * computing exact Haversine great-circle distance to each target hub in CANONICAL_IXP_COORDS
 * (never falling back to an out-of-set parcel.nearestIxpKm hub).
 */
export function evaluateTargetIxpRtt(
  parcel: Pick<ParcelRecord, 'lat' | 'lon'>,
  targetIxpIds: readonly IxpId[],
): {
  readonly targetHubId: IxpId;
  readonly distanceKm: number;
  readonly floorRttMs: number;
  readonly routedL3RttMs: number;
} {
  const candidates = targetIxpIds.length > 0 ? targetIxpIds : ALL_CANONICAL_IXP_IDS;
  let minKm = Number.POSITIVE_INFINITY;
  let bestHubId: IxpId = candidates[0] ?? '60HUD';

  for (const id of candidates) {
    const hub = CANONICAL_IXP_COORDS[id];
    const dKm = haversineKm(parcel.lat, parcel.lon, hub.lat, hub.lon);
    if (dKm < minKm) {
      minKm = dKm;
      bestHubId = id;
    }
  }

  return {
    targetHubId: bestHubId,
    distanceKm: minKm,
    floorRttMs: computeSmf28FloorRttMs(minKm),
    routedL3RttMs: computeRoutedL3RttMs(minKm),
  };
}

/**
 * Builds a complete Mode 2 target-IXP-constrained FiberEvaluation whose attached SourceProof
 * matches the constrained RFP target hub (eliminating headline vs proof hub contradictions).
 */
export function buildTargetIxpFiberEvaluation(
  parcel: Pick<
    ParcelRecord,
    'lat' | 'lon' | 'dist60HudKm' | 'dist111EighthKm' | 'distNy4Km'
  >,
  baseFiber: FiberEvaluation,
  targetIxpIds: readonly IxpId[],
  rfpId?: string,
): FiberEvaluation {
  const targetRtt = evaluateTargetIxpRtt(parcel, targetIxpIds);
  const targetLabel =
    CANONICAL_IXP_COORDS[targetRtt.targetHubId]?.shortName ?? targetRtt.targetHubId;
  const scopeLabels = (targetIxpIds.length > 0 ? targetIxpIds : ALL_CANONICAL_IXP_IDS)
    .map((id) => CANONICAL_IXP_COORDS[id]?.shortName ?? id)
    .join(', ');

  const proof: SourceProof = {
    id: 'fiber-smf28-rtt',
    metric: rfpId
      ? `SMF-28 Target-IXP Optical RTT (${rfpId} -> ${targetLabel})`
      : 'SMF-28 Optical RTT Floor & Routed L3 Estimate',
    formula:
      'RTT_floor = (2 * d_km * 1.35) / 200 km/ms + 0.35 ms; RTT_L3 = 1.42 * RTT_floor + 0.25 ms',
    substitutedInputs: `d_target=${targetRtt.distanceKm.toFixed(2)} km (${targetLabel}; eligible IXPs: [${scopeLabels}]), d_60Hud=${parcel.dist60HudKm.toFixed(2)} km, d_111_8th=${parcel.dist111EighthKm.toFixed(2)} km, d_NY4=${parcel.distNy4Km.toFixed(2)} km`,
    resultFormatted: `${targetRtt.floorRttMs.toFixed(2)} ms floor / ${targetRtt.routedL3RttMs.toFixed(2)} ms L3 to ${targetLabel} (vs Ashburn ${baseFiber.ashburnNoVaFloorMs.toFixed(2)} ms floor)`,
    provenanceTier: 'PHYS',
    citation: 'ITU-T G.652 SMF-28 (n=1.4682 -> 204.19 km/ms) + Verified PeeringDB Hub Coordinates',
    statutoryBasis:
      'Optical propagation floor derived from ITU-T G.652 single-mode fiber refractive index (200 km/ms conservative velocity with 1.35x metro duct/river-crossing tortuosity and 0.35 ms DWDM/L2 transceiver hop) constrained strictly to eligible RFP target carrier hotels.',
  };

  return {
    ...baseFiber,
    nearestIxpId: targetRtt.targetHubId,
    nearestDistanceKm: targetRtt.distanceKm,
    nearestFloorRttMs: targetRtt.floorRttMs,
    nearestRoutedL3RttMs: targetRtt.routedL3RttMs,
    proof,
  };
}

const TO_RAD = Math.PI / 180;
const IXP_RAD_TABLE: Record<
  IxpId,
  { readonly lat: number; readonly lon: number; readonly cosLat: number }
> = {
  '60HUD': {
    lat: CANONICAL_IXP_COORDS['60HUD'].lat,
    lon: CANONICAL_IXP_COORDS['60HUD'].lon,
    cosLat: Math.cos(CANONICAL_IXP_COORDS['60HUD'].lat * TO_RAD),
  },
  EQX_NY4: {
    lat: CANONICAL_IXP_COORDS.EQX_NY4.lat,
    lon: CANONICAL_IXP_COORDS.EQX_NY4.lon,
    cosLat: Math.cos(CANONICAL_IXP_COORDS.EQX_NY4.lat * TO_RAD),
  },
  '111_8TH': {
    lat: CANONICAL_IXP_COORDS['111_8TH'].lat,
    lon: CANONICAL_IXP_COORDS['111_8TH'].lon,
    cosLat: Math.cos(CANONICAL_IXP_COORDS['111_8TH'].lat * TO_RAD),
  },
  '165HALSEY': {
    lat: CANONICAL_IXP_COORDS['165HALSEY'].lat,
    lon: CANONICAL_IXP_COORDS['165HALSEY'].lon,
    cosLat: Math.cos(CANONICAL_IXP_COORDS['165HALSEY'].lat * TO_RAD),
  },
  '32AOFA': {
    lat: CANONICAL_IXP_COORDS['32AOFA'].lat,
    lon: CANONICAL_IXP_COORDS['32AOFA'].lon,
    cosLat: Math.cos(CANONICAL_IXP_COORDS['32AOFA'].lat * TO_RAD),
  },
  CS_NY2: {
    lat: CANONICAL_IXP_COORDS.CS_NY2.lat,
    lon: CANONICAL_IXP_COORDS.CS_NY2.lon,
    cosLat: Math.cos(CANONICAL_IXP_COORDS.CS_NY2.lat * TO_RAD),
  },
};

/**
 * Zero-allocation scalar equivalent of `evaluateTargetIxpRtt(...).routedL3RttMs` for <50 ms batch/solver loops.
 */
export function evaluateTargetIxpRoutedL3MsFast(
  lat: number,
  lon: number,
  targetIxpIds: readonly IxpId[],
): number {
  const candidates = targetIxpIds.length > 0 ? targetIxpIds : ALL_CANONICAL_IXP_IDS;
  const cosLat1 = Math.cos(lat * TO_RAD);
  let minKm = Number.POSITIVE_INFINITY;
  for (let i = 0; i < candidates.length; i++) {
    const hub = IXP_RAD_TABLE[candidates[i]!];
    const sLat = Math.sin(((hub.lat - lat) * TO_RAD) * 0.5);
    const sLon = Math.sin(((hub.lon - lon) * TO_RAD) * 0.5);
    const a = sLat * sLat + cosLat1 * hub.cosLat * sLon * sLon;
    const dKm = 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
    if (dKm < minKm) minKm = dKm;
  }
  return computeRoutedL3RttMs(minKm);
}
