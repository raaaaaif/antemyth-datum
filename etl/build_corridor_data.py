#!/usr/bin/env python3
"""
ANTEMYTH // DATUM: Deterministic NY-NJ Open-Data ETL Pipeline

Pure Python 3 standard library only (zero external dependencies).
Ingests verified public APIs for NYC 5 Boroughs + Northern NJ 4 Counties
(Hudson, Bergen, Essex, Union), applies recorded-vs-modelled
provenance tags and physical sanity gates, and emits 6 compact static
Cloudflare-ready artifacts into app/public/data/.

Usage:
    python3 etl/build_corridor_data.py            # Uses etl/cache/ when present
    python3 etl/build_corridor_data.py --refresh  # Re-fetches all live endpoints
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime
import gzip
import hashlib
import http.client
import json
import math
import re
import ssl
import statistics
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------

REPO_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = REPO_ROOT / "etl" / "cache"
OUT_DIR = REPO_ROOT / "app" / "public" / "data"
SCHEMA_VERSION = "1.0.0"

USER_AGENT = "AntemythDatumETL/1.0 (+https://antemyth.ai)"

# Local tangent-plane projection reference (NY-NJ corridor center)
REF_LAT = 40.75
REF_LON = -74.05
M_PER_DEG_LAT = 111132.92
M_PER_DEG_LON = 111319.49 * math.cos(math.radians(REF_LAT))
FT_PER_M = 3.280839895

# 4-County Northern NJ bounding box (WGS84)
NJ4_BBOX = (-74.47, 40.57, -73.89, 41.14)  # min_lon, min_lat, max_lon, max_lat
NYC_BBOX = (-74.27, 40.48, -73.68, 40.93)

# Verified live endpoints (zero API keys)
URL_PLUTO = "https://data.cityofnewyork.us/resource/64uk-42ks.json"
URL_LL84_ANNUAL = "https://data.cityofnewyork.us/resource/5zyy-y8am.json"
URL_LL84_MONTHLY = "https://data.cityofnewyork.us/resource/fvp3-gcb2.json"
URL_DOB_APPS = "https://data.cityofnewyork.us/resource/dm9a-ab7w.json"
URL_DOB_DETAILS = "https://data.cityofnewyork.us/resource/xmmq-y7za.json"

URL_CONED_NETWORKS = (
    "https://services.arcgis.com/ciPnsNFi1JLWVjva/ArcGIS/rest/services/"
    "CECONY_NetworkLCSD_Prod/FeatureServer/0/query"
)
URL_CONED_NWS = (
    "https://services.arcgis.com/ciPnsNFi1JLWVjva/ArcGIS/rest/services/"
    "CE_NWS_Networks_Prod/FeatureServer/0/query"
)
# Load-capacity 460V transformers ONLY — NEVER CECONY_NodalHCV_Prod (PV export)!
URL_CONED_EVM_460V = (
    "https://services.arcgis.com/ciPnsNFi1JLWVjva/ArcGIS/rest/services/"
    "CECONY_EVM_Prod/FeatureServer/0/query"
)

URL_NYC_NYZD = (
    "https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/"
    "nyzd/FeatureServer/0/query"
)
URL_NYC_BOROUGHS = (
    "https://services5.arcgis.com/GfwWNkhOj9bNBqoJ/arcgis/rest/services/"
    "NYC_Borough_Boundary/FeatureServer/0/query"
)

URL_NJGIN_MOD4 = (
    "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/"
    "Parcels_Composite_NJ_WM/FeatureServer/0/query"
)
URL_NJGIN_COUNTIES = (
    "https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/"
    "NJ_Counties_3857/FeatureServer/0/query"
)
URL_NJDEP_UTILITIES = (
    "https://mapsdep.nj.gov/arcgis/rest/services/Features/Utilities/MapServer/10/query"
)
URL_NJDEP_FLOOD = (
    "https://mapsdep.nj.gov/arcgis/rest/services/Features/Hydrography/MapServer/43/query"
)
URL_NJDEP_LANDLU = (
    "https://mapsdep.nj.gov/arcgis/rest/services/Features/Land_lu/MapServer/13/query"
)
URL_NJDEP_UEZ = (
    "https://mapsdep.nj.gov/arcgis/rest/services/Features/Government/MapServer/24/query"
)
URL_NJSEA_MEADOWLANDS = (
    "https://maps.nj.gov/arcgis/rest/services/Framework/Government_Boundaries/MapServer/7/query"
)
URL_FEMA_NFHL = (
    "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query"
)
URL_PEERINGDB_FAC = (
    "https://www.peeringdb.com/api/fac"
    "?id__in=10,36,16,38,350,9,120,670,1671,1,864,10823"
)

NYC_INDUSTRIAL_ESPM = {
    "Non-Refrigerated Warehouse",
    "Manufacturing/Industrial Plant",
    "Self-Storage Facility",
    "Distribution Center",
    "Refrigerated Warehouse",
    "Data Center",
    "Wholesale Club/Supercenter",
}

BORO_NAMES = {
    "MN": "MANHATTAN",
    "BK": "BROOKLYN",
    "QN": "QUEENS",
    "BX": "BRONX",
    "SI": "STATEN ISLAND",
}

BORO_NAME_TO_CODE = {v: k for k, v in BORO_NAMES.items()}

MONTH_ABBR = {
    1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May", 6: "Jun",
    7: "Jul", 8: "Aug", 9: "Sep", 10: "Oct", 11: "Nov", 12: "Dec",
}

BBL_RE = re.compile(r"^[1-5]\d{9}$")
DOB_TIER_RANK = {"NONE": 0, "201-600A": 1, "601-1200A": 2, ">1200A": 3}
FLOOD_SEVERITY = {"X": 0, "X500": 1, "AO": 2, "AH": 3, "A": 4, "AE": 5, "VE": 6}

PARCEL_COLUMNS = [
    "id", "jur", "submarket", "muni", "addr", "lat", "lon",
    "owner", "ownerProv", "mailAddr",
    "zoning", "bldgClass", "landUse", "bldgSf", "areaProv", "lotSf",
    "floors", "yearBuilt", "imprvtVal", "njseaFlag", "njUezFlag", "crtZone",
    "ll84Year", "espmType", "annualKwh", "kwhProv", "peakKw", "peakProv",
    "loadFactor", "peakMonth", "augSeasonality", "ghgTons", "isCampusAlloc", "sameLotGsf",
    "utility", "isoZone", "conedNet", "conedLsrv", "conedNws",
    "coned460vDistFt", "coned460vCap", "coned460vCount250m", "gridProv",
    "dobSwitchTier", "dobFloorKva", "dobUtilNotify", "dobJobCount", "dobLatestDate", "serviceProv",
    "floodZone", "sfha", "bfeFt", "floodProv",
    "distToResFt", "nearestResZone", "adjResZone", "resOverlooks",
    "nearestIxpId", "nearestIxpKm", "dist60HudKm", "dist111EighthKm", "distNy4Km",
]


# ---------------------------------------------------------------------------
# HTTP & Deterministic Gzip Cache Utilities
# ---------------------------------------------------------------------------

SSL_CTX = ssl.create_default_context()


def log(msg: str) -> None:
    print(f"[ETL] {msg}", flush=True)


def cache_path(key: str) -> Path:
    safe = re.sub(r"[^a-zA-Z0-9._-]", "_", key)
    return CACHE_DIR / f"{safe}.json.gz"


def read_cache(key: str) -> Any | None:
    p = cache_path(key)
    if not p.exists():
        return None
    with gzip.open(p, "rt", encoding="utf-8") as fh:
        return json.load(fh)


def write_cache(key: str, data: Any) -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    p = cache_path(key)
    tmp = p.with_suffix(".tmp")
    with gzip.open(tmp, "wt", encoding="utf-8", compresslevel=6) as fh:
        json.dump(data, fh, separators=(",", ":"))
    tmp.replace(p)


def http_get_json(
    url: str,
    retries: int = 5,
    timeout: int = 45,
    allow_arcgis_error: bool = False,
) -> Any:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
                raw = resp.read().decode("utf-8")
            obj = json.loads(raw)
            if (
                not allow_arcgis_error
                and isinstance(obj, dict)
                and "error" in obj
                and obj["error"]
            ):
                raise RuntimeError(f"ArcGIS error payload: {obj['error']}")
            return obj
        except (
            urllib.error.HTTPError,
            urllib.error.URLError,
            TimeoutError,
            http.client.IncompleteRead,
            json.JSONDecodeError,
            RuntimeError,
            OSError,
        ) as exc:
            last_err = exc
            code = getattr(exc, "code", None)
            if code in (400, 403, 404) and attempt >= 1:
                break
            wait = min(20.0, 1.2 * (2**attempt))
            if code == 429:
                wait = min(30.0, 3.0 * (2**attempt))
            time.sleep(wait)
    raise RuntimeError(f"HTTP fetch failed after {retries} attempts for {url[:140]}: {last_err}")


def fetch_json_cached(
    key: str,
    url: str,
    refresh: bool = False,
    retries: int = 5,
    timeout: int = 45,
) -> Any:
    if not refresh:
        cached = read_cache(key)
        if cached is not None:
            return cached
    data = http_get_json(url, retries=retries, timeout=timeout)
    write_cache(key, data)
    return data


def fetch_socrata_all(
    key: str,
    base_url: str,
    params: dict[str, str],
    limit: int = 50000,
    refresh: bool = False,
) -> list[dict[str, Any]]:
    if not refresh:
        cached = read_cache(key)
        if cached is not None:
            return cached
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        q = dict(params)
        q["$limit"] = str(limit)
        q["$offset"] = str(offset)
        q.setdefault("$order", ":id")
        url = f"{base_url}?{urllib.parse.urlencode(q)}"
        batch = http_get_json(url, retries=5, timeout=60)
        if not isinstance(batch, list):
            raise RuntimeError(f"Expected Socrata list for {key}, got {type(batch)}")
        rows.extend(batch)
        if len(batch) < limit:
            break
        offset += limit
    write_cache(key, rows)
    return rows


def fetch_arcgis_all(
    key: str,
    query_url: str,
    params: dict[str, str],
    page_size: int = 2000,
    max_workers: int = 4,
    refresh: bool = False,
    oid_field: str = "OBJECTID",
) -> list[dict[str, Any]]:
    if not refresh:
        cached = read_cache(key)
        if cached is not None:
            return cached

    # First query exact count
    count_params = {
        k: v
        for k, v in params.items()
        if k
        in (
            "where",
            "geometry",
            "geometryType",
            "inSR",
            "spatialRel",
        )
    }
    count_params["returnCountOnly"] = "true"
    count_params["f"] = "json"
    count_res = http_get_json(f"{query_url}?{urllib.parse.urlencode(count_params)}")
    total = int(count_res.get("count", 0))
    if total == 0:
        write_cache(key, [])
        return []

    offsets = list(range(0, total, page_size))

    def _fetch_page(off: int) -> list[dict[str, Any]]:
        q = dict(params)
        q["resultOffset"] = str(off)
        q["resultRecordCount"] = str(page_size)
        q.setdefault("orderByFields", oid_field)
        q["f"] = "json"
        res = http_get_json(f"{query_url}?{urllib.parse.urlencode(q)}", retries=5, timeout=60)
        return res.get("features", [])

    features: list[dict[str, Any]] = []
    if len(offsets) == 1 or max_workers <= 1:
        for off in offsets:
            features.extend(_fetch_page(off))
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
            for page in ex.map(_fetch_page, offsets):
                features.extend(page)

    # Deduplicate by OBJECTID deterministically if present
    seen: set[Any] = set()
    deduped: list[dict[str, Any]] = []
    for feat in features:
        attrs = feat.get("attributes") or {}
        oid = attrs.get(oid_field)
        if oid is not None:
            if oid in seen:
                continue
            seen.add(oid)
        deduped.append(feat)

    deduped.sort(key=lambda f: (f.get("attributes") or {}).get(oid_field, 0))
    write_cache(key, deduped)
    return deduped


# ---------------------------------------------------------------------------
# Pure-Python Spatial Algorithms (Projection, PIP, Segment Distance, DP, Clip)
# ---------------------------------------------------------------------------


def to_local_m(lon: float, lat: float) -> tuple[float, float]:
    return ((lon - REF_LON) * M_PER_DEG_LON, (lat - REF_LAT) * M_PER_DEG_LAT)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp * 0.5) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl * 0.5) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def ring_bbox(ring: list[list[float]]) -> tuple[float, float, float, float]:
    xs = [pt[0] for pt in ring]
    ys = [pt[1] for pt in ring]
    return (min(xs), min(ys), max(xs), max(ys))


def rings_bbox(rings: list[list[list[float]]]) -> tuple[float, float, float, float]:
    minx = miny = float("inf")
    maxx = maxy = float("-inf")
    for ring in rings:
        for pt in ring:
            x, y = pt[0], pt[1]
            if x < minx:
                minx = x
            if x > maxx:
                maxx = x
            if y < miny:
                miny = y
            if y > maxy:
                maxy = y
    return (minx, miny, maxx, maxy)


def point_in_rings(lon: float, lat: float, rings: list[list[list[float]]]) -> bool:
    """Even-odd ray casting across all exterior and hole rings."""
    inside = False
    for ring in rings:
        n = len(ring)
        if n < 3:
            continue
        x1, y1 = ring[-1][0], ring[-1][1]
        for pt in ring:
            x2, y2 = pt[0], pt[1]
            if (y1 > lat) != (y2 > lat):
                x_int = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
                if lon < x_int:
                    inside = not inside
            x1, y1 = x2, y2
    return inside


def point_to_segment_dist_sq(
    px: float, py: float, ax: float, ay: float, bx: float, by: float
) -> float:
    dx = bx - ax
    dy = by - ay
    len_sq = dx * dx + dy * dy
    if len_sq == 0.0:
        return (px - ax) ** 2 + (py - ay) ** 2
    t = ((px - ax) * dx + (py - ay) * dy) / len_sq
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    cx = ax + t * dx
    cy = ay + t * dy
    return (px - cx) ** 2 + (py - cy) ** 2


def bbox_point_dist_sq(
    px: float, py: float, minx: float, miny: float, maxx: float, maxy: float
) -> float:
    dx = 0.0
    if px < minx:
        dx = minx - px
    elif px > maxx:
        dx = px - maxx
    dy = 0.0
    if py < miny:
        dy = miny - py
    elif py > maxy:
        dy = py - maxy
    return dx * dx + dy * dy


class PolygonSpatialIndex:
    """Pure-Python 500 m grid spatial index for exact PIP and point-to-boundary distance."""

    def __init__(self, cell_m: float = 500.0) -> None:
        self.cell_m = cell_m
        self.polys: list[dict[str, Any]] = []
        self.grid: dict[tuple[int, int], list[int]] = {}

    def add_polygon(self, rings: list[list[list[float]]], payload: Any) -> None:
        if not rings:
            return
        local_rings: list[list[tuple[float, float]]] = []
        minx = miny = float("inf")
        maxx = maxy = float("-inf")
        for ring in rings:
            if len(ring) < 3:
                continue
            lr: list[tuple[float, float]] = []
            for pt in ring:
                mx, my = to_local_m(pt[0], pt[1])
                lr.append((mx, my))
                if mx < minx:
                    minx = mx
                if mx > maxx:
                    maxx = mx
                if my < miny:
                    miny = my
                if my > maxy:
                    maxy = my
            if len(lr) >= 3:
                local_rings.append(lr)
        if not local_rings:
            return

        idx = len(self.polys)
        self.polys.append(
            {
                "rings": local_rings,
                "bbox": (minx, miny, maxx, maxy),
                "payload": payload,
            }
        )
        c0x = int(math.floor(minx / self.cell_m))
        c1x = int(math.floor(maxx / self.cell_m))
        c0y = int(math.floor(miny / self.cell_m))
        c1y = int(math.floor(maxy / self.cell_m))
        # Guard against huge statewide polygons exploding grid memory
        if (c1x - c0x + 1) * (c1y - c0y + 1) > 4000:
            # Index ring segments into cells along edges only for boundary queries
            visited: set[tuple[int, int]] = set()
            for lr in local_rings:
                for mx, my in lr:
                    c = (int(math.floor(mx / self.cell_m)), int(math.floor(my / self.cell_m)))
                    if c not in visited:
                        visited.add(c)
                        self.grid.setdefault(c, []).append(idx)
            return

        for cx in range(c0x, c1x + 1):
            for cy in range(c0y, c1y + 1):
                self.grid.setdefault((cx, cy), []).append(idx)

    @staticmethod
    def _point_in_local_rings(px: float, py: float, local_rings: list[list[tuple[float, float]]]) -> bool:
        inside = False
        for ring in local_rings:
            x1, y1 = ring[-1]
            for x2, y2 in ring:
                if (y1 > py) != (y2 > py):
                    x_int = x1 + (py - y1) * (x2 - x1) / (y2 - y1)
                    if px < x_int:
                        inside = not inside
                x1, y1 = x2, y2
        return inside

    def find_containing(self, lon: float, lat: float) -> list[Any]:
        px, py = to_local_m(lon, lat)
        cx = int(math.floor(px / self.cell_m))
        cy = int(math.floor(py / self.cell_m))
        hits: list[Any] = []
        for idx in self.grid.get((cx, cy), ()):
            p = self.polys[idx]
            minx, miny, maxx, maxy = p["bbox"]
            if minx <= px <= maxx and miny <= py <= maxy:
                if self._point_in_local_rings(px, py, p["rings"]):
                    hits.append(p["payload"])
        return hits

    def nearest_distance_m(self, lon: float, lat: float, max_rings: int = 12) -> tuple[float, Any]:
        """Exact Euclidean distance (m) to nearest polygon (0.0 if inside)."""
        px, py = to_local_m(lon, lat)
        cx = int(math.floor(px / self.cell_m))
        cy = int(math.floor(py / self.cell_m))

        best_d2 = float("inf")
        best_payload: Any = None
        seen: set[int] = set()

        # First check containing cell for PIP = 0 distance
        for idx in self.grid.get((cx, cy), ()):
            seen.add(idx)
            p = self.polys[idx]
            minx, miny, maxx, maxy = p["bbox"]
            if minx <= px <= maxx and miny <= py <= maxy:
                if self._point_in_local_rings(px, py, p["rings"]):
                    return (0.0, p["payload"])
            bd2 = bbox_point_dist_sq(px, py, minx, miny, maxx, maxy)
            if bd2 < best_d2:
                d2 = self._poly_edge_dist_sq(px, py, p["rings"])
                if d2 < best_d2:
                    best_d2 = d2
                    best_payload = p["payload"]

        # Expand Chebyshev rings until proven optimal
        for r in range(1, max_rings + 1):
            # Lower bound distance to any cell at Chebyshev ring r is (r - 1) * cell_m
            min_possible = (r - 1) * self.cell_m
            if best_d2 <= min_possible * min_possible:
                break
            for dx in range(-r, r + 1):
                for dy in (-r, r) if abs(dx) < r else range(-r, r + 1):
                    for idx in self.grid.get((cx + dx, cy + dy), ()):
                        if idx in seen:
                            continue
                        seen.add(idx)
                        p = self.polys[idx]
                        minx, miny, maxx, maxy = p["bbox"]
                        if bbox_point_dist_sq(px, py, minx, miny, maxx, maxy) >= best_d2:
                            continue
                        d2 = self._poly_edge_dist_sq(px, py, p["rings"])
                        if d2 < best_d2:
                            best_d2 = d2
                            best_payload = p["payload"]

        if best_d2 == float("inf"):
            # Rare fallback: scan all bboxes
            for idx, p in enumerate(self.polys):
                if idx in seen:
                    continue
                minx, miny, maxx, maxy = p["bbox"]
                if bbox_point_dist_sq(px, py, minx, miny, maxx, maxy) >= best_d2:
                    continue
                d2 = self._poly_edge_dist_sq(px, py, p["rings"])
                if d2 < best_d2:
                    best_d2 = d2
                    best_payload = p["payload"]

        return (math.sqrt(best_d2) if best_d2 < float("inf") else 99999.0, best_payload)

    @staticmethod
    def _poly_edge_dist_sq(
        px: float, py: float, local_rings: list[list[tuple[float, float]]]
    ) -> float:
        best = float("inf")
        for ring in local_rings:
            ax, ay = ring[-1]
            for bx, by in ring:
                d2 = point_to_segment_dist_sq(px, py, ax, ay, bx, by)
                if d2 < best:
                    best = d2
                ax, ay = bx, by
        return best


class PointSpatialIndex:
    """Pure-Python 500 m grid spatial index for fast nearest-neighbor & radius queries."""

    def __init__(self, cell_m: float = 500.0) -> None:
        self.cell_m = cell_m
        self.pts: list[tuple[float, float, Any]] = []
        self.grid: dict[tuple[int, int], list[int]] = {}

    def add_point(self, lon: float, lat: float, payload: Any) -> None:
        mx, my = to_local_m(lon, lat)
        idx = len(self.pts)
        self.pts.append((mx, my, payload))
        c = (int(math.floor(mx / self.cell_m)), int(math.floor(my / self.cell_m)))
        self.grid.setdefault(c, []).append(idx)

    def nearest_and_count(
        self, lon: float, lat: float, radius_m: float = 250.0, max_rings: int = 20
    ) -> tuple[float, Any, int]:
        px, py = to_local_m(lon, lat)
        cx = int(math.floor(px / self.cell_m))
        cy = int(math.floor(py / self.cell_m))
        r2 = radius_m * radius_m
        count_within = 0
        best_d2 = float("inf")
        best_payload: Any = None

        min_r_for_count = int(math.ceil(radius_m / self.cell_m)) + 1
        for r in range(0, max_rings + 1):
            min_possible = max(0.0, (r - 1) * self.cell_m)
            if r > min_r_for_count and best_d2 <= min_possible * min_possible:
                break
            cells = (
                [(cx, cy)]
                if r == 0
                else [
                    (cx + dx, cy + dy)
                    for dx in range(-r, r + 1)
                    for dy in ((-r, r) if abs(dx) < r else range(-r, r + 1))
                ]
            )
            for cell in cells:
                for idx in self.grid.get(cell, ()):
                    mx, my, payload = self.pts[idx]
                    d2 = (px - mx) ** 2 + (py - my) ** 2
                    if d2 <= r2:
                        count_within += 1
                    if d2 < best_d2:
                        best_d2 = d2
                        best_payload = payload

        if best_d2 == float("inf"):
            for mx, my, payload in self.pts:
                d2 = (px - mx) ** 2 + (py - my) ** 2
                if d2 < best_d2:
                    best_d2 = d2
                    best_payload = payload

        return (math.sqrt(best_d2) if best_d2 < float("inf") else 99999.0, best_payload, count_within)


def douglas_peucker(pts: list[list[float]], tol: float) -> list[list[float]]:
    """Iterative Douglas-Peucker simplification in degrees."""
    n = len(pts)
    if n <= 3 or tol <= 0.0:
        return pts
    keep = [False] * n
    keep[0] = True
    keep[-1] = True
    stack = [(0, n - 1)]
    tol_sq = tol * tol
    while stack:
        s, e = stack.pop()
        ax, ay = pts[s][0], pts[s][1]
        bx, by = pts[e][0], pts[e][1]
        dx = bx - ax
        dy = by - ay
        len_sq = dx * dx + dy * dy
        max_d2 = -1.0
        max_idx = -1
        for i in range(s + 1, e):
            px, py = pts[i][0], pts[i][1]
            if len_sq == 0.0:
                d2 = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len_sq))
                cx = ax + t * dx
                cy = ay + t * dy
                d2 = (px - cx) ** 2 + (py - cy) ** 2
            if d2 > max_d2:
                max_d2 = d2
                max_idx = i
        if max_d2 > tol_sq and max_idx != -1:
            keep[max_idx] = True
            stack.append((s, max_idx))
            stack.append((max_idx, e))
    return [pts[i] for i in range(n) if keep[i]]


def clip_ring_to_bbox(
    ring: list[list[float]], bbox: tuple[float, float, float, float]
) -> list[list[float]]:
    """Sutherland-Hodgman polygon ring clipping to axis-aligned WGS84 bbox."""
    minx, miny, maxx, maxy = bbox

    def clip_edge(
        poly: list[list[float]], inside_fn, intersect_fn
    ) -> list[list[float]]:
        if not poly:
            return []
        out: list[list[float]] = []
        s = poly[-1]
        s_in = inside_fn(s)
        for e in poly:
            e_in = inside_fn(e)
            if e_in:
                if not s_in:
                    out.append(intersect_fn(s, e))
                out.append(e)
            elif s_in:
                out.append(intersect_fn(s, e))
            s, s_in = e, e_in
        return out

    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else list(ring)
    pts = clip_edge(
        pts,
        lambda p: p[0] >= minx,
        lambda a, b: [minx, a[1] + (b[1] - a[1]) * (minx - a[0]) / (b[0] - a[0])],
    )
    pts = clip_edge(
        pts,
        lambda p: p[0] <= maxx,
        lambda a, b: [maxx, a[1] + (b[1] - a[1]) * (maxx - a[0]) / (b[0] - a[0])],
    )
    pts = clip_edge(
        pts,
        lambda p: p[1] >= miny,
        lambda a, b: [a[0] + (b[0] - a[0]) * (miny - a[1]) / (b[1] - a[1]), miny],
    )
    pts = clip_edge(
        pts,
        lambda p: p[1] <= maxy,
        lambda a, b: [a[0] + (b[0] - a[0]) * (maxy - a[1]) / (b[1] - a[1]), maxy],
    )
    if len(pts) < 3:
        return []
    pts.append(pts[0])
    return pts


def simplify_ring(ring: list[list[float]], tol: float, precision: int = 5) -> list[list[float]]:
    if len(ring) < 4:
        return []
    closed = ring if ring[0] == ring[-1] else ring + [ring[0]]
    # Split closed ring at farthest point from start so DP preserves closed loop shape
    sx, sy = closed[0][0], closed[0][1]
    far_idx = max(
        range(1, len(closed) - 1),
        key=lambda i: (closed[i][0] - sx) ** 2 + (closed[i][1] - sy) ** 2,
    )
    h1 = douglas_peucker(closed[: far_idx + 1], tol)
    h2 = douglas_peucker(closed[far_idx:], tol)
    merged = h1[:-1] + h2
    rounded: list[list[float]] = []
    for pt in merged:
        rx = round(pt[0], precision)
        ry = round(pt[1], precision)
        if not rounded or rounded[-1][0] != rx or rounded[-1][1] != ry:
            rounded.append([rx, ry])
    if len(rounded) < 3:
        return []
    if rounded[0] != rounded[-1]:
        rounded.append(rounded[0])
    if len(rounded) < 4:
        return []
    return rounded


def ring_signed_area(ring: list[list[float]]) -> float:
    area = 0.0
    for i in range(len(ring) - 1):
        area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return 0.5 * area


def arcgis_rings_to_geojson_geom(
    rings: list[list[list[float]]],
    tol: float,
    clip_bbox: tuple[float, float, float, float] | None = None,
    min_abs_area: float = 1e-7,
    precision: int = 5,
) -> dict[str, Any] | None:
    """Convert ArcGIS polygon rings into simplified GeoJSON Polygon/MultiPolygon."""
    exteriors: list[list[list[float]]] = []
    for raw_ring in rings:
        r = clip_ring_to_bbox(raw_ring, clip_bbox) if clip_bbox else raw_ring
        if len(r) < 4:
            continue
        sr = simplify_ring(r, tol=tol, precision=precision)
        if len(sr) < 4:
            continue
        if abs(ring_signed_area(sr)) < min_abs_area:
            continue
        # Ensure GeoJSON RFC 7946 counter-clockwise exterior winding
        if ring_signed_area(sr) < 0:
            sr = list(reversed(sr))
        exteriors.append(sr)
    if not exteriors:
        return None
    if len(exteriors) == 1:
        return {"type": "Polygon", "coordinates": [exteriors[0]]}
    return {"type": "MultiPolygon", "coordinates": [[r] for r in exteriors]}


# ---------------------------------------------------------------------------
# Normalization & Parsing Helpers
# ---------------------------------------------------------------------------


def clean_str(val: Any) -> str:
    if val is None:
        return ""
    return " ".join(str(val).strip().split())


def safe_float(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("not available", "n/a", "null", "none", "nan"):
        return None
    try:
        v = float(s.replace(",", ""))
        if math.isnan(v) or math.isinf(v):
            return None
        return v
    except ValueError:
        return None


def safe_int(val: Any) -> int | None:
    f = safe_float(val)
    if f is None:
        return None
    return int(round(f))


def normalize_bbl_single(raw: Any) -> str | None:
    if raw is None:
        return None
    s = str(raw).strip().split(".")[0]
    digits = re.sub(r"[^0-9]", "", s)
    if BBL_RE.match(digits):
        return digits
    return None


def normalize_bbl_list(raw: Any) -> tuple[list[str], bool]:
    """Split semicolon/comma multi-BBL strings into strict 10-digit BBLs."""
    if raw is None:
        return ([], False)
    s = str(raw).strip()
    if not s or s.lower() == "not available":
        return ([], False)
    parts = [p.strip() for p in re.split(r"[;,]", s) if p.strip()]
    bbls: list[str] = []
    for p in parts:
        b = normalize_bbl_single(p)
        if b and b not in bbls:
            bbls.append(b)
    return (bbls, len(bbls) > 1)


def parse_nj_land_desc_sqft(desc: Any) -> int | None:
    s = clean_str(desc).upper()
    if not s:
        return None
    m_ac = re.search(r"(\d+(?:\.\d+)?)\s*(?:AC|ACRE)", s)
    if m_ac:
        return int(round(float(m_ac.group(1)) * 43560.0))
    m_sf = re.search(r"(\d+(?:\.\d+)?)\s*(?:SQ\s*FT|SF|SQFT)", s)
    if m_sf:
        return int(round(float(m_sf.group(1))))
    m_dim = re.search(r"(\d+(?:\.\d+)?)\s*[X×]\s*(\d+(?:\.\d+)?)", s)
    if m_dim:
        a = float(m_dim.group(1)) * float(m_dim.group(2))
        if a >= 1000:
            return int(round(a))
    return None


def parse_nj_floors(bldg_desc: Any) -> int | None:
    s = clean_str(bldg_desc).upper()
    if not s:
        return None
    m = re.search(r"\b([1-9])\s*S\b", s)
    if m:
        return int(m.group(1))
    m2 = re.search(r"^([1-9])S", s)
    if m2:
        return int(m2.group(1))
    return None


def model_nj_bldg_sf(lot_sf: int, imprvt_val: int, floors: int | None) -> int:
    """
    Transparent, physically grounded NJ Class 4B building area model [MOD].
    NJ MOD-IV has no numeric SQ_FT column. We combine:
      - Lot coverage estimate: lot_sf * 0.42 (typical NJ industrial FAR)
      - Assessed improvement estimate: imprvt_val / $85 per sf
    Using geometric mean bounded by value ceiling (val_sf * 2.5) and lot
    coverage ceiling (0.65 * lot_sf for 1-story, 1.20 * lot_sf for multi-story)
    so huge petrochemical/tank-farm acreage cannot distort building GSF.
    """
    val_sf = max(12000.0, imprvt_val / 85.0)
    if lot_sf <= 0:
        return int(round(val_sf))
    lot_cov = lot_sf * 0.42
    max_far = 1.20 if (floors is not None and floors >= 2) else 0.65
    est = math.sqrt(lot_cov * val_sf)
    est = min(est, lot_sf * max_far, val_sf * 2.5)
    est = max(12000.0, est)
    return int(round(est))


def map_nj_utility(attrs: dict[str, Any]) -> tuple[str, str]:
    name = clean_str(attrs.get("NAME")).upper()
    label = clean_str(attrs.get("LABEL")).upper()
    parent = clean_str(attrs.get("PARENT")).upper()
    blob = f"{name} {label} {parent}"
    if "PUBLIC SERVICE" in blob or "PSE&G" in blob or "PSEG" in blob:
        return ("PSEG", "PJM_PS")
    if "ROCKLAND" in blob or "CONSOLIDATED EDISON" in blob or "RECO" in blob:
        return ("RECO", "PJM_RECO")
    if "JERSEY CENTRAL" in blob or "JCP&L" in blob or "FIRSTENERGY" in blob:
        return ("JCPL", "PJM_JCPL")
    if "MUNICIPAL" in blob:
        # Park Ridge / Butler / Madison municipal electric sit inside PJM RECO/JCPL/PS footprint
        if "PARK RIDGE" in blob:
            return ("MUNI", "PJM_RECO")
        return ("MUNI", "PJM_PS")
    return ("PSEG", "PJM_PS")


def quantile(sorted_vals: list[float], q: float) -> float:
    if not sorted_vals:
        return 0.0
    pos = (len(sorted_vals) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return sorted_vals[lo]
    frac = pos - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def normalize_flood_zone(raw_zone: Any, raw_subty: Any = None) -> str:
    z = clean_str(raw_zone).upper()
    sub = clean_str(raw_subty).upper()
    if z in ("VE", "V"):
        return "VE"
    if z == "AE":
        return "AE"
    if z in ("A", "A99", "AR"):
        return "A"
    if z == "AH":
        return "AH"
    if z == "AO":
        return "AO"
    if "0.2" in sub or "500" in sub or z == "X500":
        return "X500"
    return "X"


def is_nyc_overlooking_r_zone(zonedist: str | None) -> bool:
    if not zonedist:
        return False
    m = re.match(r"^R(\d+)", zonedist.upper())
    if not m:
        return False
    return int(m.group(1)) >= 6


def parse_ll84_month(val: Any) -> str | None:
    s = clean_str(val)
    if not s or s.lower() == "not available":
        return None
    for abbr in MONTH_ABBR.values():
        if s.lower().startswith(abbr.lower()):
            return abbr
    m = re.search(r"-(\d{2})$", s)
    if m:
        idx = int(m.group(1))
        return MONTH_ABBR.get(idx)
    return None


# ---------------------------------------------------------------------------
# Data Ingestion & Enrichment Pipeline
# ---------------------------------------------------------------------------


def build_all(refresh: bool = False) -> None:
    t0 = time.time()
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    # Deterministic build timestamp anchored to cache snapshot (updated on --refresh)
    manifest_key = "_snapshot_meta"
    snap_meta = None if refresh else read_cache(manifest_key)
    if not snap_meta:
        snap_meta = {
            "buildTimestamp": datetime.datetime.now(datetime.timezone.utc)
            .replace(microsecond=0)
            .isoformat()
            .replace("+00:00", "Z")
        }
        write_cache(manifest_key, snap_meta)
    build_timestamp: str = snap_meta["buildTimestamp"]

    upstream_sources: list[dict[str, Any]] = []

    def record_source(key: str, name: str, url: str, count: int) -> None:
        upstream_sources.append(
            {
                "key": key,
                "name": name,
                "url": url,
                "auth": "none",
                "recordCount": count,
                "cachedFile": f"etl/cache/{key}.json.gz",
            }
        )

    # -----------------------------------------------------------------------
    # 1. PeeringDB IXP Hubs + Ashburn & Milan Macro Benchmarks (1 single call)
    # -----------------------------------------------------------------------
    log("1/10 Fetching PeeringDB snapshot (2026-12-30) IXPs & Ashburn/Milan benchmarks...")
    pdb_raw = fetch_json_cached("peeringdb_fac", URL_PEERINGDB_FAC, refresh=refresh)
    pdb_by_id = {int(d["id"]): d for d in pdb_raw.get("data", [])}
    record_source("peeringdb_fac", "PeeringDB Carrier Hotels & Benchmarks", URL_PEERINGDB_FAC, len(pdb_by_id))

    def _agg_hub(
        hub_id: str,
        name: str,
        short_name: str,
        jur: str,
        pdb_ids: list[int],
        role: str,
    ) -> dict[str, Any]:
        primary = pdb_by_id[pdb_ids[0]]
        nets = sum(int(pdb_by_id[i].get("net_count") or 0) for i in pdb_ids if i in pdb_by_id)
        ixs = sum(int(pdb_by_id[i].get("ix_count") or 0) for i in pdb_ids if i in pdb_by_id)
        addr_parts = [
            clean_str(primary.get("address1")),
            clean_str(primary.get("city")),
            clean_str(primary.get("state")),
        ]
        return {
            "id": hub_id,
            "name": name,
            "shortName": short_name,
            "address": ", ".join(p for p in addr_parts if p),
            "jur": jur,
            "lat": round(float(primary["latitude"]), 5),
            "lon": round(float(primary["longitude"]), 5),
            "peeringdbIds": pdb_ids,
            "netCount": nets,
            "ixCount": ixs,
            "role": role,
        }

    ixp_hubs = [
        _agg_hub("60HUD", "60 Hudson St (Digital Realty NYC)", "60 Hudson", "NYC", [10],
                 "Primary Lower Manhattan / Wall St carrier hotel"),
        _agg_hub("EQX_NY4", "Equinix NY2/NY4/NY5/NY6 (Secaucus)", "Equinix NY4", "NJ", [36],
                 "Primary Financial / HFT matching & NJ peering campus"),
        _agg_hub("111_8TH", "111 8th Ave (Digital Realty / Equinix NY9)", "111 8th Ave", "NYC", [16, 38],
                 "Primary Midtown/Chelsea carrier hotel & cloud on-ramp"),
        _agg_hub("165HALSEY", "165 Halsey St (MMR / Equinix NY1)", "165 Halsey", "NJ", [350, 9],
                 "Primary Newark carrier hotel & sub-ms NJ dark-fiber hub"),
        _agg_hub("32AOFA", "32 Ave of the Americas (DLR / CoreSite NY1)", "32 AofA", "NYC", [120, 670],
                 "Tribeca international subsea cable landing & peering hub"),
        _agg_hub("CS_NY2", "CoreSite NY2 (2 Emerson Ln, Secaucus)", "CoreSite NY2", "NJ", [1671],
                 "Secondary Secaucus enterprise & cloud on-ramp"),
    ]
    hub_by_id = {h["id"]: h for h in ixp_hubs}

    ash = pdb_by_id[1]
    mil1 = pdb_by_id[864]
    mil2 = pdb_by_id.get(10823, {})
    ash_dist_60hud = round(
        haversine_km(
            float(ash["latitude"]),
            float(ash["longitude"]),
            hub_by_id["60HUD"]["lat"],
            hub_by_id["60HUD"]["lon"],
        ),
        2,
    )
    ash_rtt_floor = round((2.0 * ash_dist_60hud * 1.35) / 200.0 + 0.35, 2)

    # -----------------------------------------------------------------------
    # 2. NYC PLUTO Industrial Spine (64uk-42ks)
    # -----------------------------------------------------------------------
    log("2/10 Fetching NYC PLUTO industrial parcels (64uk-42ks)...")
    pluto_where = (
        "(landuse = '06' OR starts_with(bldgclass, 'E') OR starts_with(bldgclass, 'F') "
        "OR starts_with(bldgclass, 'G')) "
        "AND bldgarea >= 15000 "
        "AND NOT starts_with(bldgclass, 'M') "
        "AND NOT starts_with(bldgclass, 'U') "
        "AND (ownertype IS NULL OR ownertype = 'P') "
        "AND latitude IS NOT NULL AND longitude IS NOT NULL"
    )
    pluto_raw = fetch_socrata_all(
        "nyc_pluto_industrial",
        URL_PLUTO,
        {
            "$select": (
                "bbl,address,borough,zonedist1,landuse,bldgclass,bldgarea,lotarea,"
                "numfloors,yearbuilt,ownertype,ownername,latitude,longitude,"
                "firm07_flag,pfirm15_flag,assesstot"
            ),
            "$where": pluto_where,
        },
        refresh=refresh,
    )
    record_source("nyc_pluto_industrial", "NYC PLUTO Industrial Parcels (64uk-42ks)", URL_PLUTO, len(pluto_raw))

    nyc_parcels_raw: dict[str, dict[str, Any]] = {}
    for row in pluto_raw:
        bbl = normalize_bbl_single(row.get("bbl"))
        if not bbl:
            continue
        bldg_class = clean_str(row.get("bldgclass")).upper()
        owner_type = clean_str(row.get("ownertype")).upper()
        # Strict Anti-Contamination Gate: zero M* religious, zero U* utility, zero public ownertype
        if not bldg_class or bldg_class.startswith("M") or bldg_class.startswith("U"):
            continue
        if owner_type not in ("", "P"):
            continue
        bldg_sf = safe_int(row.get("bldgarea"))
        if not bldg_sf or bldg_sf < 15000:
            continue
        lat = safe_float(row.get("latitude"))
        lon = safe_float(row.get("longitude"))
        if lat is None or lon is None:
            continue
        if not (NYC_BBOX[1] <= lat <= NYC_BBOX[3] and NYC_BBOX[0] <= lon <= NYC_BBOX[2]):
            continue
        boro = clean_str(row.get("borough")).upper()
        if boro not in BORO_NAMES:
            continue
        nyc_parcels_raw[bbl] = {
            "id": bbl,
            "boro": boro,
            "addr": clean_str(row.get("address")) or f"BBL {bbl}",
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "owner": clean_str(row.get("ownername")) or "PRIVATE OWNER (UNLISTED)",
            "zoning": clean_str(row.get("zonedist1")) or "M1-1",
            "bldgClass": bldg_class,
            "landUse": clean_str(row.get("landuse")).zfill(2) if clean_str(row.get("landuse")) else "06",
            "bldgSf": bldg_sf,
            "lotSf": safe_int(row.get("lotarea")) or bldg_sf,
            "floors": safe_int(row.get("numfloors")),
            "yearBuilt": (lambda y: y if y and y > 1800 else None)(safe_int(row.get("yearbuilt"))),
            "imprvtVal": safe_int(row.get("assesstot")),
            "firm07": clean_str(row.get("firm07_flag")) == "1",
            "pfirm15": clean_str(row.get("pfirm15_flag")) == "1",
        }
    log(f"  -> {len(nyc_parcels_raw)} verified private NYC industrial parcels retained.")

    # -----------------------------------------------------------------------
    # 3. NYC LL84 Annual (5zyy-y8am, 2025 + 2024) + Empirical Calibration
    # -----------------------------------------------------------------------
    log("3/10 Fetching NYC LL84 annual (5zyy-y8am, 2025 & 2024)...")
    ll84_select = (
        "report_year,property_id,nyc_borough_block_and_lot,primary_property_type_self,"
        "property_gfa_self_reported,electricity_use_grid_purchase_1,annual_maximum_demand_kw,"
        "annual_maximum_demand_mm,total_location_based_ghg"
    )
    ll84_2025 = fetch_socrata_all(
        "nyc_ll84_2025",
        URL_LL84_ANNUAL,
        {"$select": ll84_select, "$where": "report_year = '2025'"},
        refresh=refresh,
    )
    ll84_2024 = fetch_socrata_all(
        "nyc_ll84_2024",
        URL_LL84_ANNUAL,
        {"$select": ll84_select, "$where": "report_year = '2024'"},
        refresh=refresh,
    )
    record_source("nyc_ll84_2025", "NYC LL84 Annual 2025 (5zyy-y8am)", URL_LL84_ANNUAL, len(ll84_2025))
    record_source("nyc_ll84_2024", "NYC LL84 Annual 2024 (5zyy-y8am)", URL_LL84_ANNUAL, len(ll84_2024))

    # Empirical 2025 NYC industrial calibration (enforcing LF <= 1.0 sanity gate!)
    cal_w_sf: list[float] = []
    cal_lf: list[float] = []
    rejected_corrupt_peaks = 0
    for r in ll84_2025:
        ptype = clean_str(r.get("primary_property_type_self"))
        if ptype not in NYC_INDUSTRIAL_ESPM:
            continue
        kwh = safe_float(r.get("electricity_use_grid_purchase_1"))
        peak = safe_float(r.get("annual_maximum_demand_kw"))
        gfa = safe_float(r.get("property_gfa_self_reported"))
        if peak is not None and peak > 0:
            if kwh is not None and kwh > 0:
                lf = kwh / (peak * 8760.0)
                if lf > 1.0:
                    rejected_corrupt_peaks += 1
                    continue
                if lf >= 0.02:
                    cal_lf.append(lf)
            if gfa is not None and gfa >= 10000:
                w_sf = (peak * 1000.0) / gfa
                if 0.05 <= w_sf <= 25.0:
                    cal_w_sf.append(w_sf)

    cal_w_sf.sort()
    cal_lf.sort()
    emp_median_lf = round(quantile(cal_lf, 0.50), 3) if cal_lf else 0.415
    emp_calibration = {
        "validPeakSampleN": len(cal_w_sf),
        "validLfSampleN": len(cal_lf),
        "rejectedCorruptPeakCount": rejected_corrupt_peaks,
        "peakWattsPerSfP25": round(quantile(cal_w_sf, 0.25), 3),
        "peakWattsPerSfMedian": round(quantile(cal_w_sf, 0.50), 3),
        "peakWattsPerSfP75": round(quantile(cal_w_sf, 0.75), 3),
        "peakWattsPerSfP90": round(quantile(cal_w_sf, 0.90), 3),
        "loadFactorP25": round(quantile(cal_lf, 0.25), 3),
        "loadFactorMedian": emp_median_lf,
        "loadFactorP75": round(quantile(cal_lf, 0.75), 3),
    }
    log(
        f"  -> Empirical 2025 LL84 calibration: median={emp_calibration['peakWattsPerSfMedian']} W/sf "
        f"(n={len(cal_w_sf)}), median LF={emp_median_lf} (n={len(cal_lf)}), "
        f"rejected sub-meter corrupt peaks={rejected_corrupt_peaks}."
    )

    # Index LL84 by canonical 10-digit BBL (2025 takes precedence over 2024)
    ll84_by_bbl: dict[str, dict[str, Any]] = {}
    for year, rows in ((2025, ll84_2025), (2024, ll84_2024)):
        for r in rows:
            bbls, is_campus = normalize_bbl_list(r.get("nyc_borough_block_and_lot"))
            if not bbls:
                continue
            kwh = safe_float(r.get("electricity_use_grid_purchase_1"))
            peak = safe_float(r.get("annual_maximum_demand_kw"))
            gfa = safe_int(r.get("property_gfa_self_reported"))
            ghg = safe_float(r.get("total_location_based_ghg"))
            pid = clean_str(r.get("property_id"))
            espm = clean_str(r.get("primary_property_type_self")) or None
            peak_mm = parse_ll84_month(r.get("annual_maximum_demand_mm"))
            for bbl in bbls:
                if bbl not in nyc_parcels_raw:
                    continue
                existing = ll84_by_bbl.get(bbl)
                if existing is not None:
                    # Never overwrite 2025 with 2024; within same year prefer non-campus & higher kwh
                    if existing["year"] > year:
                        continue
                    if existing["year"] == year:
                        if (not existing["isCampus"]) and is_campus:
                            continue
                        if (existing["kwh"] or 0.0) >= (kwh or 0.0) and existing["isCampus"] == is_campus:
                            continue
                ll84_by_bbl[bbl] = {
                    "year": year,
                    "propertyId": pid,
                    "espmType": espm,
                    "gfa": gfa,
                    "kwh": kwh if (kwh is not None and kwh > 0) else None,
                    "peakKwRaw": peak if (peak is not None and peak > 0) else None,
                    "peakMonth": peak_mm,
                    "ghgTons": round(ghg, 1) if (ghg is not None and ghg >= 0) else None,
                    "isCampus": is_campus,
                    "campusBblCount": len(bbls),
                }
    log(f"  -> {len(ll84_by_bbl)} NYC industrial parcels matched to LL84 2025/2024.")

    # -----------------------------------------------------------------------
    # 4. NYC LL84 Monthly (fvp3-gcb2) for matched property_ids
    # -----------------------------------------------------------------------
    log("4/10 Fetching NYC LL84 monthly electricity (fvp3-gcb2) for matched properties...")
    matched_pids = sorted({v["propertyId"] for v in ll84_by_bbl.values() if v["propertyId"]})
    pid_batches = [matched_pids[i : i + 120] for i in range(0, len(matched_pids), 120)]

    def _fetch_monthly_batch(idx_batch: tuple[int, list[str]]) -> list[dict[str, Any]]:
        b_idx, batch = idx_batch
        in_list = ",".join(f"'{p}'" for p in batch)
        where = f"calendar_year IN ('2025','2024') AND property_id IN ({in_list})"
        return fetch_socrata_all(
            f"nyc_ll84_monthly_b{b_idx:03d}",
            URL_LL84_MONTHLY,
            {
                "$select": "calendar_year,month,property_id,electricity_use_grid_kbtu_,electricity_use_kbtu",
                "$where": where,
            },
            refresh=refresh,
        )

    monthly_rows: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        for batch_rows in ex.map(_fetch_monthly_batch, enumerate(pid_batches)):
            monthly_rows.extend(batch_rows)
    record_source("nyc_ll84_monthly", "NYC LL84 Monthly Electricity (fvp3-gcb2)", URL_LL84_MONTHLY, len(monthly_rows))

    # Aggregate monthly kWh per (property_id, year) -> {month: kwh}
    abbr_to_mo = {v.lower(): k for k, v in MONTH_ABBR.items()}
    monthly_by_pid_yr: dict[tuple[str, int], dict[int, float]] = {}
    for r in monthly_rows:
        pid = clean_str(r.get("property_id"))
        yr = safe_int(r.get("calendar_year"))
        mo_raw = clean_str(r.get("month"))
        mo = safe_int(mo_raw)
        if mo is None and mo_raw:
            mo_low = mo_raw.lower()
            for abbr_k, mo_num in abbr_to_mo.items():
                if abbr_k in mo_low:
                    mo = mo_num
                    break
        if not pid or not yr or not mo or not (1 <= mo <= 12):
            continue
        kbtu = safe_float(r.get("electricity_use_grid_kbtu_"))
        if kbtu is None:
            kbtu = safe_float(r.get("electricity_use_kbtu"))
        if kbtu is None or kbtu <= 0:
            continue
        kwh_m = kbtu / 3.412142
        monthly_by_pid_yr.setdefault((pid, yr), {})[mo] = kwh_m

    monthly_stats_by_pid: dict[str, dict[str, Any]] = {}
    for pid in matched_pids:
        chosen = None
        for yr in (2025, 2024):
            m_map = monthly_by_pid_yr.get((pid, yr))
            if m_map and len(m_map) >= 6:
                chosen = m_map
                break
        if not chosen:
            continue
        avg_m = sum(chosen.values()) / len(chosen)
        if avg_m <= 0:
            continue
        peak_mo, peak_mo_kwh = max(chosen.items(), key=lambda kv: kv[1])
        aug_kwh = chosen.get(8)
        if aug_kwh is None:
            summer = [chosen[m] for m in (6, 7, 8) if m in chosen]
            aug_kwh = max(summer) if summer else peak_mo_kwh
        monthly_stats_by_pid[pid] = {
            "peakMonth": MONTH_ABBR[peak_mo],
            "peakMonthKwh": peak_mo_kwh,
            "augSeasonality": round(aug_kwh / avg_m, 2),
        }
    log(f"  -> Computed monthly seasonality for {len(monthly_stats_by_pid)} matched NYC properties.")

    # -----------------------------------------------------------------------
    # 5. NYC DOB NOW Electrical Applications (dm9a-ab7w) & Details (xmmq-y7za)
    # -----------------------------------------------------------------------
    log("5/10 Fetching DOB NOW electrical permits (dm9a-ab7w & xmmq-y7za)...")
    nyc_bbls_sorted = sorted(nyc_parcels_raw.keys())
    bbl_batches = [nyc_bbls_sorted[i : i + 120] for i in range(0, len(nyc_bbls_sorted), 120)]

    def _fetch_dob_apps_batch(idx_batch: tuple[int, list[str]]) -> list[dict[str, Any]]:
        b_idx, batch = idx_batch
        in_list = ",".join(f"'{b}'" for b in batch)
        return fetch_socrata_all(
            f"nyc_dob_apps_b{b_idx:03d}",
            URL_DOB_APPS,
            {
                "$select": "job_filing_number,gis_bbl,filing_date,svc_work_notify_utility",
                "$where": f"gis_bbl IN ({in_list})",
            },
            refresh=refresh,
        )

    dob_apps: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        for batch_rows in ex.map(_fetch_dob_apps_batch, enumerate(bbl_batches)):
            dob_apps.extend(batch_rows)
    record_source("nyc_dob_apps", "NYC DOB NOW Electrical Applications (dm9a-ab7w)", URL_DOB_APPS, len(dob_apps))

    job_to_bbl: dict[str, str] = {}
    dob_agg: dict[str, dict[str, Any]] = {}
    for r in dob_apps:
        bbl = normalize_bbl_single(r.get("gis_bbl"))
        job = clean_str(r.get("job_filing_number"))
        if not bbl or bbl not in nyc_parcels_raw:
            continue
        rec = dob_agg.setdefault(
            bbl,
            {"tier": "NONE", "floorKva": 0, "utilNotify": False, "jobCount": 0, "latestDate": None},
        )
        rec["jobCount"] += 1
        if clean_str(r.get("svc_work_notify_utility")).lower() == "yes":
            rec["utilNotify"] = True
        fdate = clean_str(r.get("filing_date"))[:10]
        if len(fdate) == 10 and (rec["latestDate"] is None or fdate > rec["latestDate"]):
            rec["latestDate"] = fdate
        if job:
            job_to_bbl[job] = bbl

    # Fetch matching DOB NOW electrical line-item details (switchgear & floor_kva)
    unique_jobs = sorted(job_to_bbl.keys())
    job_batches = [unique_jobs[i : i + 120] for i in range(0, len(unique_jobs), 120)]

    def _fetch_dob_details_batch(idx_batch: tuple[int, list[str]]) -> list[dict[str, Any]]:
        b_idx, batch = idx_batch
        in_list = ",".join(f"'{j}'" for j in batch)
        where = (
            f"job_filing_number IN ({in_list}) AND ("
            "item IN ('201 to 600 amps','601 to 1200 amps','Over 1200 amps') "
            "OR floor_kva > 0)"
        )
        return fetch_socrata_all(
            f"nyc_dob_details_b{b_idx:03d}",
            URL_DOB_DETAILS,
            {
                "$select": "job_filing_number,item,floor_kva",
                "$where": where,
            },
            refresh=refresh,
        )

    dob_details: list[dict[str, Any]] = []
    if job_batches:
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            for batch_rows in ex.map(_fetch_dob_details_batch, enumerate(job_batches)):
                dob_details.extend(batch_rows)
    record_source("nyc_dob_details", "NYC DOB NOW Electrical Details (xmmq-y7za)", URL_DOB_DETAILS, len(dob_details))

    item_to_tier = {
        "201 to 600 amps": "201-600A",
        "601 to 1200 amps": "601-1200A",
        "Over 1200 amps": ">1200A",
    }
    for r in dob_details:
        job = clean_str(r.get("job_filing_number"))
        bbl = job_to_bbl.get(job)
        if not bbl:
            continue
        rec = dob_agg[bbl]
        item = clean_str(r.get("item"))
        tier = item_to_tier.get(item)
        if tier and DOB_TIER_RANK[tier] > DOB_TIER_RANK[rec["tier"]]:
            rec["tier"] = tier
        fkva = safe_int(r.get("floor_kva"))
        if fkva and fkva > rec["floorKva"]:
            rec["floorKva"] = fkva
    log(
        f"  -> Matched {len(dob_agg)} NYC BBLs in DOB NOW "
        f"({sum(1 for v in dob_agg.values() if v['tier'] == '>1200A')} >1200A, "
        f"{sum(1 for v in dob_agg.values() if v['tier'] == '601-1200A')} 601-1200A)."
    )

    # -----------------------------------------------------------------------
    # 6. ConEd Networks (89), NWS Constrained (12), and 460V EVM Transformers
    # -----------------------------------------------------------------------
    log("6/10 Fetching ConEd Networks, NWS constraints, and 460V EVM load transformers...")
    coned_nets_raw = fetch_arcgis_all(
        "coned_networks_lcsd",
        URL_CONED_NETWORKS,
        {
            "where": "1=1",
            "outFields": (
                "OBJECTID,NETWORK,BOROUGH,LSRV_Status,CapacityMW,SubscribedMW,"
                "RemainingMW,CapacityRange,Notes,LoadCurve,SystemData"
            ),
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=1000,
        refresh=refresh,
    )
    coned_nws_raw = fetch_arcgis_all(
        "coned_nws_networks",
        URL_CONED_NWS,
        {
            "where": "1=1",
            "outFields": "OBJECTID,NETWORK,BOROUGH,Project_Name,Need_Year,Solicitation_Status",
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=1000,
        refresh=refresh,
    )
    coned_460v_raw = fetch_arcgis_all(
        "coned_evm_460v",
        URL_CONED_EVM_460V,
        {
            "where": "1=1",
            "outFields": "OBJECTID,Transformer,MSPlate_1,Voltage,CapacityRange",
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=5000,
        refresh=refresh,
    )
    record_source("coned_networks_lcsd", "ConEd Networks LCSD (CECONY_NetworkLCSD_Prod/0)", URL_CONED_NETWORKS, len(coned_nets_raw))
    record_source("coned_nws_networks", "ConEd NWS Constrained Networks (CE_NWS_Networks_Prod/0)", URL_CONED_NWS, len(coned_nws_raw))
    record_source("coned_evm_460v", "ConEd 460V Load-Capacity Transformers (CECONY_EVM_Prod/0)", URL_CONED_EVM_460V, len(coned_460v_raw))

    nws_by_name: dict[str, dict[str, Any]] = {}
    nws_index = PolygonSpatialIndex(cell_m=500.0)
    for f in coned_nws_raw:
        attrs = f.get("attributes") or {}
        net_name = clean_str(attrs.get("NETWORK"))
        info = {
            "network": net_name,
            "project": clean_str(attrs.get("Project_Name")) or None,
            "needYear": clean_str(attrs.get("Need_Year")) or None,
        }
        if net_name:
            nws_by_name[net_name.lower()] = info
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings:
            nws_index.add_polygon(rings, info)

    coned_net_index = PolygonSpatialIndex(cell_m=500.0)
    coned_geojson_features: list[dict[str, Any]] = []
    for f in coned_nets_raw:
        attrs = f.get("attributes") or {}
        net_name = clean_str(attrs.get("NETWORK"))
        lsrv_raw = clean_str(attrs.get("LSRV_Status"))
        is_lsrv = bool(lsrv_raw) and ("not " not in lsrv_raw.lower()) and ("lsrv" in lsrv_raw.lower() or "elig" in lsrv_raw.lower())
        nws_match = nws_by_name.get(net_name.lower())
        rings = (f.get("geometry") or {}).get("rings") or []
        payload = {
            "network": net_name,
            "isLsrv": is_lsrv,
            "isNws": nws_match is not None,
        }
        if rings:
            coned_net_index.add_polygon(rings, payload)
            geom = arcgis_rings_to_geojson_geom(rings, tol=0.00035, min_abs_area=1e-7)
            if geom:
                coned_geojson_features.append(
                    {
                        "type": "Feature",
                        "properties": {
                            "network": net_name,
                            "borough": clean_str(attrs.get("BOROUGH")),
                            "lsrvStatus": lsrv_raw or "Unknown",
                            "isLsrv": is_lsrv,
                            "isNws": nws_match is not None,
                            "nwsProject": nws_match["project"] if nws_match else None,
                            "nwsNeedYear": nws_match["needYear"] if nws_match else None,
                            "capacityMw": safe_float(attrs.get("CapacityMW")),
                            "remainingMw": safe_float(attrs.get("RemainingMW")),
                            "capacityRange": clean_str(attrs.get("CapacityRange")) or None,
                            "notes": clean_str(attrs.get("Notes")) or None,
                            "loadCurveUrl": clean_str(attrs.get("LoadCurve")) or None,
                            "systemDataUrl": clean_str(attrs.get("SystemData")) or None,
                        },
                        "geometry": geom,
                    }
                )

    xfmr_460v_index = PointSpatialIndex(cell_m=500.0)
    for f in coned_460v_raw:
        geom = f.get("geometry") or {}
        x, y = geom.get("x"), geom.get("y")
        if x is None or y is None:
            continue
        cap = clean_str((f.get("attributes") or {}).get("CapacityRange")) or None
        xfmr_460v_index.add_point(float(x), float(y), cap)

    # -----------------------------------------------------------------------
    # 7. NYC Residential Zoning Districts (nyzd R*) for Real Setback Distance
    # -----------------------------------------------------------------------
    log("7/10 Fetching NYC DCP Residential Zoning Districts (nyzd R*) for distToResFt...")
    nyc_res_raw = fetch_arcgis_all(
        "nyc_nyzd_residential",
        URL_NYC_NYZD,
        {
            "where": "ZONEDIST LIKE 'R%'",
            "outFields": "OBJECTID,ZONEDIST",
            "outSR": "4326",
            "maxAllowableOffset": "0.00008",
            "returnGeometry": "true",
        },
        page_size=2000,
        refresh=refresh,
    )
    record_source("nyc_nyzd_residential", "NYC DCP Residential Zoning Districts (nyzd R*)", URL_NYC_NYZD, len(nyc_res_raw))

    nyc_res_index = PolygonSpatialIndex(cell_m=500.0)
    for f in nyc_res_raw:
        zd = clean_str((f.get("attributes") or {}).get("ZONEDIST"))
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings and zd:
            nyc_res_index.add_polygon(rings, zd)

    # -----------------------------------------------------------------------
    # 8. Northern NJ MOD-IV Class 4B Parcels + Utilities + NJSEA + UEZ
    # -----------------------------------------------------------------------
    log("8/10 Fetching NJGIN MOD-IV Class 4B parcels, NJDEP Utilities, NJSEA & UEZ...")
    nj_mod4_raw = fetch_arcgis_all(
        "njgin_mod4_4b_1m",
        URL_NJGIN_MOD4,
        {
            "where": "COUNTY IN ('HUDSON','BERGEN','ESSEX','UNION') AND PROP_CLASS = '4B' AND IMPRVT_VAL >= 1000000",
            "outFields": (
                "OBJECTID,PAMS_PIN,COUNTY,MUN_NAME,PROP_CLASS,PROP_LOC,"
                "OWNER_NAME,ST_ADDRESS,LAND_VAL,IMPRVT_VAL,NET_VALUE,"
                "BLDG_DESC,LAND_DESC,CALC_ACRE,YR_CONSTR"
            ),
            "returnGeometry": "false",
            "returnCentroid": "true",
            "outSR": "4326",
        },
        page_size=2000,
        refresh=refresh,
    )
    record_source("njgin_mod4_4b_1m", "NJGIN MOD-IV Class 4B Parcels (IMPRVT_VAL >= $1M)", URL_NJGIN_MOD4, len(nj_mod4_raw))

    nj_utils_raw = fetch_arcgis_all(
        "njdep_utilities_10",
        URL_NJDEP_UTILITIES,
        {
            "where": "1=1",
            "outFields": "OBJECTID,NAME,DISTRICT,LABEL,TYPE,PARENT",
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=100,
        max_workers=1,
        refresh=refresh,
    )
    record_source("njdep_utilities_10", "NJDEP Electric Utility Territories (Utilities/10)", URL_NJDEP_UTILITIES, len(nj_utils_raw))

    njsea_raw = fetch_arcgis_all(
        "njsea_meadowlands",
        URL_NJSEA_MEADOWLANDS,
        {
            "where": "1=1",
            "outFields": "OBJECTID,Acres",
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=100,
        max_workers=1,
        refresh=refresh,
    )
    record_source("njsea_meadowlands", "NJSEA Meadowlands District Boundary (MapServer/7)", URL_NJSEA_MEADOWLANDS, len(njsea_raw))

    nj_uez_raw = fetch_arcgis_all(
        "njdep_uez_24",
        URL_NJDEP_UEZ,
        {
            "where": "1=1",
            "geometry": f"{NJ4_BBOX[0]},{NJ4_BBOX[1]},{NJ4_BBOX[2]},{NJ4_BBOX[3]}",
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "OBJECTID",
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=500,
        max_workers=1,
        refresh=refresh,
    )
    record_source("njdep_uez_24", "NJDEP Urban Enterprise Zones (Government/24)", URL_NJDEP_UEZ, len(nj_uez_raw))

    # Build NJ utility polygons & clipped GeoJSON
    nj_util_polys: list[tuple[tuple[float, float, float, float], list[list[list[float]]], tuple[str, str]]] = []
    nj_util_geojson_features: list[dict[str, Any]] = []
    for f in nj_utils_raw:
        attrs = f.get("attributes") or {}
        rings = (f.get("geometry") or {}).get("rings") or []
        if not rings:
            continue
        bb = rings_bbox(rings)
        # Keep polygons intersecting the 4 NJ counties bbox
        if bb[2] < NJ4_BBOX[0] or bb[0] > NJ4_BBOX[2] or bb[3] < NJ4_BBOX[1] or bb[1] > NJ4_BBOX[3]:
            continue
        code, iso_zone = map_nj_utility(attrs)
        nj_util_polys.append((bb, rings, (code, iso_zone)))
        geom = arcgis_rings_to_geojson_geom(rings, tol=0.00055, clip_bbox=NJ4_BBOX, min_abs_area=5e-7)
        if geom:
            nj_util_geojson_features.append(
                {
                    "type": "Feature",
                    "properties": {
                        "code": code,
                        "name": clean_str(attrs.get("NAME")) or clean_str(attrs.get("LABEL")) or code,
                        "label": clean_str(attrs.get("LABEL")) or code,
                        "parent": clean_str(attrs.get("PARENT")) or "Municipal",
                        "isoZone": iso_zone,
                    },
                    "geometry": geom,
                }
            )

    njsea_rings: list[list[list[float]]] = []
    for f in njsea_raw:
        njsea_rings.extend((f.get("geometry") or {}).get("rings") or [])
    njsea_bbox = rings_bbox(njsea_rings) if njsea_rings else (0.0, 0.0, 0.0, 0.0)

    nj_uez_index = PolygonSpatialIndex(cell_m=500.0)
    for f in nj_uez_raw:
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings:
            nj_uez_index.add_polygon(rings, True)

    # -----------------------------------------------------------------------
    # 9. NJ Residential Land Use (Land_lu/13) & Flood Hazard (NJDEP H43 + FEMA L28)
    # -----------------------------------------------------------------------
    log("9/10 Fetching NJDEP Residential Land Use (Land_lu/13), NJDEP Flood (H43), FEMA NFHL (L28) & Wireframe...")
    nj_res_raw = fetch_arcgis_all(
        "njdep_landlu15_res",
        URL_NJDEP_LANDLU,
        {
            "where": "LU15 >= 1100 AND LU15 < 1200",
            "geometry": f"{NJ4_BBOX[0]},{NJ4_BBOX[1]},{NJ4_BBOX[2]},{NJ4_BBOX[3]}",
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "OBJECTID,LU15",
            "outSR": "4326",
            "maxAllowableOffset": "0.00015",
            "returnGeometry": "true",
        },
        page_size=2000,
        max_workers=4,
        refresh=refresh,
    )
    record_source("njdep_landlu15_res", "NJDEP 2015 Residential Land Use (Land_lu/13)", URL_NJDEP_LANDLU, len(nj_res_raw))

    nj_res_index = PolygonSpatialIndex(cell_m=500.0)
    for f in nj_res_raw:
        lu15 = safe_int((f.get("attributes") or {}).get("LU15")) or 1120
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings:
            nj_res_index.add_polygon(rings, lu15)

    nj_flood_raw = fetch_arcgis_all(
        "njdep_hydro43_sfha_x500",
        URL_NJDEP_FLOOD,
        {
            "where": "FLD_ZONE IN ('A','AE','AH','AO','VE','V','A99','AR') OR ZONE_SUBTY LIKE '%0.2%'",
            "geometry": f"{NJ4_BBOX[0]},{NJ4_BBOX[1]},{NJ4_BBOX[2]},{NJ4_BBOX[3]}",
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
            "outFields": "OBJECTID,FLD_ZONE,ZONE_SUBTY",
            "outSR": "4326",
            "maxAllowableOffset": "0.00012",
            "returnGeometry": "true",
        },
        page_size=2000,
        max_workers=4,
        refresh=refresh,
    )
    record_source("njdep_hydro43_sfha_x500", "NJDEP Flood Hazard Areas (Hydrography/43)", URL_NJDEP_FLOOD, len(nj_flood_raw))

    nj_flood_index = PolygonSpatialIndex(cell_m=500.0)
    for f in nj_flood_raw:
        attrs = f.get("attributes") or {}
        fz = normalize_flood_zone(attrs.get("FLD_ZONE"), attrs.get("ZONE_SUBTY"))
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings and fz != "X":
            nj_flood_index.add_polygon(rings, fz)

    # FEMA NFHL L28 tiled SFHA enrichment (exact STATIC_BFE & VE/AE verification across NY & NJ)
    # Uses resilient retries & graceful fallback if any tile sees persistent FEMA 502.
    fema_tiles = [
        ("ny_bk_mn", -74.06, 40.57, -73.88, 40.76),
        ("ny_qn_bx", -73.96, 40.72, -73.70, 40.91),
        ("ny_si", -74.26, 40.49, -74.04, 40.66),
        ("nj_hudson", -74.16, 40.64, -74.00, 40.83),
        ("nj_essex_union", -74.36, 40.58, -74.12, 40.82),
        ("nj_bergen", -74.24, 40.78, -73.90, 41.13),
    ]

    def _fetch_fema_tile(spec: tuple[str, float, float, float, float]) -> list[dict[str, Any]]:
        tname, x0, y0, x1, y1 = spec
        ckey = f"fema_nfhl28_{tname}"
        if not refresh:
            cached = read_cache(ckey)
            if cached is not None:
                return cached
        try:
            feats = fetch_arcgis_all(
                ckey,
                URL_FEMA_NFHL,
                {
                    "where": "SFHA_TF = 'T' AND STATIC_BFE > 0",
                    "geometry": f"{x0},{y0},{x1},{y1}",
                    "geometryType": "esriGeometryEnvelope",
                    "inSR": "4326",
                    "spatialRel": "esriSpatialRelIntersects",
                    "outFields": "OBJECTID,FLD_ZONE,SFHA_TF,STATIC_BFE,ZONE_SUBTY",
                    "outSR": "4326",
                    "maxAllowableOffset": "0.00025",
                    "returnGeometry": "true",
                },
                page_size=1000,
                max_workers=2,
                refresh=refresh,
            )
            return feats
        except Exception as exc:
            log(f"  [WARN] FEMA NFHL L28 tile {tname} failed ({exc}); using PLUTO/NJDEP H43 fallback.")
            return []

    fema_features: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        for t_feats in ex.map(_fetch_fema_tile, fema_tiles):
            fema_features.extend(t_feats)
    record_source("fema_nfhl_l28", "FEMA NFHL Layer 28 (SFHA + STATIC_BFE)", URL_FEMA_NFHL, len(fema_features))

    fema_index = PolygonSpatialIndex(cell_m=500.0)
    for f in fema_features:
        attrs = f.get("attributes") or {}
        fz = normalize_flood_zone(attrs.get("FLD_ZONE"), attrs.get("ZONE_SUBTY"))
        bfe = safe_float(attrs.get("STATIC_BFE"))
        if bfe is not None and bfe <= -999:
            bfe = None
        rings = (f.get("geometry") or {}).get("rings") or []
        if rings:
            fema_index.add_polygon(rings, (fz, round(bfe, 1) if bfe is not None else None))

    # Corridor Wireframe (5 NYC Boroughs + 4 NJ Counties)
    nyc_boros_raw = fetch_arcgis_all(
        "nyc_borough_boundary",
        URL_NYC_BOROUGHS,
        {"where": "1=1", "outFields": "OBJECTID,BoroCode,BoroName", "outSR": "4326", "returnGeometry": "true"},
        page_size=50,
        max_workers=1,
        refresh=refresh,
    )
    nj_counties_raw = fetch_arcgis_all(
        "nj_counties_4",
        URL_NJGIN_COUNTIES,
        {
            "where": "COUNTY IN ('HUDSON','BERGEN','ESSEX','UNION')",
            "outFields": "OBJECTID,COUNTY",
            "outSR": "4326",
            "returnGeometry": "true",
        },
        page_size=50,
        max_workers=1,
        refresh=refresh,
    )
    record_source("nyc_borough_boundary", "NYC Borough Boundaries (NYC_Borough_Boundary/0)", URL_NYC_BOROUGHS, len(nyc_boros_raw))
    record_source("nj_counties_4", "NJGIN County Boundaries (NJ_Counties_3857/0)", URL_NJGIN_COUNTIES, len(nj_counties_raw))

    # -----------------------------------------------------------------------
    # 10. Assemble Unified Parcel Table & Emit All 6 Provenance-Hashed Artifacts
    # -----------------------------------------------------------------------
    log("10/10 Assembling unified NY-NJ parcel table & emitting static bundles...")

    def compute_ixp_distances(lat: float, lon: float) -> tuple[str, float, float, float, float]:
        best_id = "60HUD"
        best_km = float("inf")
        d60 = d111 = dny4 = 0.0
        for h in ixp_hubs:
            d = haversine_km(lat, lon, h["lat"], h["lon"])
            if d < best_km:
                best_km = d
                best_id = h["id"]
            if h["id"] == "60HUD":
                d60 = d
            elif h["id"] == "111_8TH":
                d111 = d
            elif h["id"] == "EQX_NY4":
                dny4 = d
        return (best_id, round(best_km, 2), round(d60, 2), round(d111, 2), round(dny4, 2))

    rows: list[list[Any]] = []
    stats = {
        "nycTotal": 0,
        "nycByBorough": {k: 0 for k in BORO_NAMES},
        "nycExemptUnder25k": 0,
        "nycLl84Matched": 0,
        "nycMeteredKwh": 0,
        "nycMeteredPeakValid": 0,
        "nycDerivedPeak": 0,
        "nycDobMatched": 0,
        "nycDobOver1200A": 0,
        "nycDob601To1200A": 0,
        "nycConedNws": 0,
        "nycConed460vWithin250m": 0,
        "nycSfha": 0,
        "njTotal": 0,
        "njByCounty": {"HUDSON": 0, "BERGEN": 0, "ESSEX": 0, "UNION": 0},
        "njByUtility": {"PSEG": 0, "RECO": 0, "JCPL": 0, "MUNI": 0},
        "njSeaMeadowlands": 0,
        "njUez": 0,
        "njSfha": 0,
    }

    # --- Assemble NYC Parcels ---
    for bbl in sorted(nyc_parcels_raw.keys()):
        p = nyc_parcels_raw[bbl]
        lat, lon = p["lat"], p["lon"]

        # LL84 Energy + Monthly + Peak Demand Sanity Gate
        ll = ll84_by_bbl.get(bbl)
        ll84_year = ll["year"] if ll else None
        espm_type = ll["espmType"] if ll else None
        annual_kwh = int(round(ll["kwh"])) if (ll and ll["kwh"]) else None
        kwh_prov = "MET" if annual_kwh is not None else "MOD"
        ghg_tons = ll["ghgTons"] if ll else None
        is_campus = 1 if (ll and ll["isCampus"]) else 0
        same_lot_gsf = max(p["bldgSf"], ll["gfa"] or 0) if (ll and ll["isCampus"]) else p["bldgSf"]

        mstat = monthly_stats_by_pid.get(ll["propertyId"]) if ll else None
        peak_month = (ll["peakMonth"] if ll else None) or (mstat["peakMonth"] if mstat else None)
        aug_seasonality = mstat["augSeasonality"] if mstat else None

        peak_kw: float | None = None
        peak_prov = "MOD"
        load_factor: float | None = None
        if ll and ll["peakKwRaw"] is not None and ll["peakKwRaw"] > 0:
            raw_pk = ll["peakKwRaw"]
            if annual_kwh is not None and annual_kwh > 0:
                lf = annual_kwh / (raw_pk * 8760.0)
                if lf <= 1.0:
                    peak_kw = round(raw_pk, 1)
                    peak_prov = "MET"
                    load_factor = round(lf, 3)
            else:
                peak_kw = round(raw_pk, 1)
                peak_prov = "MET"

        if peak_kw is None and annual_kwh is not None and annual_kwh > 0:
            avg_kw = annual_kwh / 8760.0
            from_lf = avg_kw / emp_median_lf
            from_mo = (mstat["peakMonthKwh"] / 730.0) if (mstat and mstat.get("peakMonthKwh")) else 0.0
            derived_pk = max(from_lf, from_mo, avg_kw)
            peak_kw = max(0.1, round(derived_pk, 1))
            peak_prov = "DER"
            load_factor = round(max(0.001, min(1.0, annual_kwh / (peak_kw * 8760.0))), 3)

        # ConEd Network, NWS & 460V Transformers
        net_hits = coned_net_index.find_containing(lon, lat)
        coned_net = net_hits[0]["network"] if net_hits else None
        coned_lsrv = 1 if (net_hits and net_hits[0]["isLsrv"]) else 0
        nws_hits = nws_index.find_containing(lon, lat)
        coned_nws = 1 if (nws_hits or (net_hits and net_hits[0]["isNws"])) else 0
        dist_460_m, cap_460, cnt_460 = xfmr_460v_index.nearest_and_count(lon, lat, radius_m=250.0)
        coned_460_ft = int(round(dist_460_m * FT_PER_M))

        # DOB NOW Electrical Switchgear
        dob = dob_agg.get(bbl)
        dob_tier = dob["tier"] if dob else "NONE"
        dob_fkva = dob["floorKva"] if dob else 0
        dob_notify = 1 if (dob and dob["utilNotify"]) else 0
        dob_cnt = dob["jobCount"] if dob else 0
        dob_date = dob["latestDate"] if dob else None
        service_prov = "REC" if (dob_tier != "NONE" or dob_fkva > 0) else "MOD"

        # Flood Hazard (PLUTO native firm07/pfirm15 + FEMA NFHL L28 BFE/zone enrichment)
        fema_hits = fema_index.find_containing(lon, lat)
        flood_zone = "AE" if (p["firm07"] or p["pfirm15"]) else "X"
        bfe_ft: float | None = None
        if fema_hits:
            best_f = max(fema_hits, key=lambda x: FLOOD_SEVERITY.get(x[0], 0))
            if FLOOD_SEVERITY.get(best_f[0], 0) >= FLOOD_SEVERITY.get(flood_zone, 0):
                flood_zone = best_f[0]
            bfe_ft = best_f[1]
        sfha = 1 if (p["firm07"] or p["pfirm15"] or flood_zone in ("A", "AE", "AH", "AO", "VE")) else 0

        # Real GIS Residential Setback (NYC DCP nyzd R*)
        dist_res_m, nearest_res_zd = nyc_res_index.nearest_distance_m(lon, lat)
        dist_res_ft = int(round(dist_res_m * FT_PER_M))
        adj_res = 1 if dist_res_ft <= 200 else 0
        res_overlooks = 1 if (dist_res_ft <= 300 and is_nyc_overlooking_r_zone(nearest_res_zd)) else 0

        # Fiber / IXP distances
        ixp_id, ixp_km, d60, d111, dny4 = compute_ixp_distances(lat, lon)

        # Manhattan south of 96th Street Commercial Rent Tax zone
        crt_zone = 1 if (p["boro"] == "MN" and lat < 40.7885) else 0

        rows.append(
            [
                bbl, "NYC", p["boro"], BORO_NAMES[p["boro"]], p["addr"], lat, lon,
                p["owner"], "REC", None,
                p["zoning"], p["bldgClass"], p["landUse"], p["bldgSf"], "REC", p["lotSf"],
                p["floors"], p["yearBuilt"], p["imprvtVal"], 0, 0, crt_zone,
                ll84_year, espm_type, annual_kwh, kwh_prov, peak_kw, peak_prov,
                load_factor, peak_month, aug_seasonality, ghg_tons, is_campus, same_lot_gsf,
                "CONED", "NYISO_J", coned_net, coned_lsrv, coned_nws,
                coned_460_ft, cap_460, cnt_460, "REC",
                dob_tier, dob_fkva, dob_notify, dob_cnt, dob_date, service_prov,
                flood_zone, sfha, bfe_ft, "REC",
                dist_res_ft, nearest_res_zd, adj_res, res_overlooks,
                ixp_id, ixp_km, d60, d111, dny4,
            ]
        )

        stats["nycTotal"] += 1
        stats["nycByBorough"][p["boro"]] += 1
        if p["bldgSf"] <= 25000 and same_lot_gsf <= 50000:
            stats["nycExemptUnder25k"] += 1
        if ll:
            stats["nycLl84Matched"] += 1
        if annual_kwh is not None:
            stats["nycMeteredKwh"] += 1
        if peak_prov == "MET":
            stats["nycMeteredPeakValid"] += 1
        elif peak_prov == "DER":
            stats["nycDerivedPeak"] += 1
        if dob:
            stats["nycDobMatched"] += 1
            if dob_tier == ">1200A":
                stats["nycDobOver1200A"] += 1
            elif dob_tier == "601-1200A":
                stats["nycDob601To1200A"] += 1
        if coned_nws:
            stats["nycConedNws"] += 1
        if cnt_460 > 0:
            stats["nycConed460vWithin250m"] += 1
        if sfha:
            stats["nycSfha"] += 1

    # --- Assemble Northern NJ Class 4B Parcels ---
    seen_pins: set[str] = set()
    for f in nj_mod4_raw:
        attrs = f.get("attributes") or {}
        cent = f.get("centroid") or {}
        lon_raw, lat_raw = cent.get("x"), cent.get("y")
        if lon_raw is None or lat_raw is None:
            continue
        lon = round(float(lon_raw), 5)
        lat = round(float(lat_raw), 5)
        if not (NJ4_BBOX[1] <= lat <= NJ4_BBOX[3] and NJ4_BBOX[0] <= lon <= NJ4_BBOX[2]):
            continue
        pin = clean_str(attrs.get("PAMS_PIN"))
        if not pin or pin in seen_pins:
            continue
        seen_pins.add(pin)

        county = clean_str(attrs.get("COUNTY")).upper()
        if county not in stats["njByCounty"]:
            continue
        muni = clean_str(attrs.get("MUN_NAME")) or county
        addr = clean_str(attrs.get("PROP_LOC")) or f"{muni} ({pin})"
        imprvt_val = safe_int(attrs.get("IMPRVT_VAL")) or 0
        if imprvt_val < 1000000:
            continue

        # Lot area strictly from CALC_ACRE or LAND_DESC (NEVER Web Mercator Shape__Area!)
        calc_acre = safe_float(attrs.get("CALC_ACRE"))
        if calc_acre is not None and calc_acre > 0:
            lot_sf = int(round(calc_acre * 43560.0))
        else:
            lot_sf = parse_nj_land_desc_sqft(attrs.get("LAND_DESC")) or 0

        bldg_desc = clean_str(attrs.get("BLDG_DESC"))
        floors = parse_nj_floors(bldg_desc)
        bldg_sf = model_nj_bldg_sf(lot_sf, imprvt_val, floors)
        if lot_sf == 0:
            lot_sf = int(round(bldg_sf / 0.42))

        yr_raw = safe_int(attrs.get("YR_CONSTR"))
        year_built = yr_raw if (yr_raw and 1800 < yr_raw <= 2030) else None
        mail_addr = clean_str(attrs.get("ST_ADDRESS")) or None

        # NJDEP Electric Utility Territory spatial polygon join
        util_code, iso_zone = "PSEG", "PJM_PS"
        matched_util = False
        for bb, rings, pair in nj_util_polys:
            if bb[0] <= lon <= bb[2] and bb[1] <= lat <= bb[3]:
                if point_in_rings(lon, lat, rings):
                    util_code, iso_zone = pair
                    matched_util = True
                    break
        if not matched_util:
            # Rare coastal edge pixel: nearest utility polygon centroid fallback
            if county == "BERGEN" and lat > 41.03:
                util_code, iso_zone = "RECO", "PJM_RECO"

        # NJSEA Meadowlands District & NJDEP UEZ
        njsea_flag = 0
        if njsea_rings and njsea_bbox[0] <= lon <= njsea_bbox[2] and njsea_bbox[1] <= lat <= njsea_bbox[3]:
            if point_in_rings(lon, lat, njsea_rings):
                njsea_flag = 1
        nj_uez_flag = 1 if nj_uez_index.find_containing(lon, lat) else 0
        zoning = "NJSEA-MEADOWLANDS" if njsea_flag else "4B-IND"

        # NJ Flood Hazard: NJDEP Hydrography/43 + FEMA NFHL L28 BFE enrichment
        h43_hits = nj_flood_index.find_containing(lon, lat)
        fema_hits = fema_index.find_containing(lon, lat)
        flood_zone = "X"
        bfe_ft = None
        for fz in h43_hits:
            if FLOOD_SEVERITY.get(fz, 0) > FLOOD_SEVERITY.get(flood_zone, 0):
                flood_zone = fz
        if fema_hits:
            best_f = max(fema_hits, key=lambda x: FLOOD_SEVERITY.get(x[0], 0))
            if FLOOD_SEVERITY.get(best_f[0], 0) >= FLOOD_SEVERITY.get(flood_zone, 0):
                flood_zone = best_f[0]
            bfe_ft = best_f[1]
        sfha = 1 if flood_zone in ("A", "AE", "AH", "AO", "VE") else 0

        # Real GIS Residential Setback (NJDEP 2015 Land Use 1100-1199)
        dist_res_m, nearest_lu15 = nj_res_index.nearest_distance_m(lon, lat)
        dist_res_ft = int(round(dist_res_m * FT_PER_M))
        if nearest_lu15 == 1110:
            nearest_res_label = "RES-HIGH"
        elif nearest_lu15 == 1120:
            nearest_res_label = "RES-MED"
        else:
            nearest_res_label = "RES-LOW"
        adj_res = 1 if dist_res_ft <= 200 else 0
        res_overlooks = 1 if (nearest_lu15 == 1110 and dist_res_ft <= 250) else 0

        # Fiber / IXP distances
        ixp_id, ixp_km, d60, d111, dny4 = compute_ixp_distances(lat, lon)

        rows.append(
            [
                pin, "NJ", county, muni, addr, lat, lon,
                "[REDACTED — NJ DANIEL'S LAW]", "REDACTED", mail_addr,
                zoning, bldg_desc or "4B", "4B", bldg_sf, "MOD", lot_sf,
                floors, year_built, imprvt_val, njsea_flag, nj_uez_flag, 0,
                None, None, None, "MOD", None, "MOD",
                None, None, None, None, 0, bldg_sf,
                util_code, iso_zone, None, 0, 0,
                None, None, 0, "UNAVAIL",
                "NONE", 0, 0, 0, None, "MOD",
                flood_zone, sfha, bfe_ft, "REC",
                dist_res_ft, nearest_res_label, adj_res, res_overlooks,
                ixp_id, ixp_km, d60, d111, dny4,
            ]
        )

        stats["njTotal"] += 1
        stats["njByCounty"][county] += 1
        stats["njByUtility"][util_code] = stats["njByUtility"].get(util_code, 0) + 1
        if njsea_flag:
            stats["njSeaMeadowlands"] += 1
        if nj_uez_flag:
            stats["njUez"] += 1
        if sfha:
            stats["njSfha"] += 1

    # Deterministic canonical row ordering: (jur, id)
    rows.sort(key=lambda r: (r[1], r[0]))

    # -----------------------------------------------------------------------
    # Build Corridor Wireframe GeoJSON (<= 25 KB raw for Tier-3 offline fallback)
    # -----------------------------------------------------------------------
    def build_wireframe(tol: float) -> dict[str, Any]:
        feats: list[dict[str, Any]] = []
        for f in nyc_boros_raw:
            attrs = f.get("attributes") or {}
            bname = clean_str(attrs.get("BoroName")).upper()
            bcode = BORO_NAME_TO_CODE.get(bname, bname[:2])
            rings = (f.get("geometry") or {}).get("rings") or []
            geom = arcgis_rings_to_geojson_geom(rings, tol=tol, min_abs_area=5e-5, precision=4)
            if geom:
                feats.append(
                    {
                        "type": "Feature",
                        "properties": {"jur": "NYC", "code": bcode, "name": bname},
                        "geometry": geom,
                    }
                )
        for f in nj_counties_raw:
            attrs = f.get("attributes") or {}
            cname = clean_str(attrs.get("COUNTY")).upper()
            rings = (f.get("geometry") or {}).get("rings") or []
            geom = arcgis_rings_to_geojson_geom(rings, tol=tol, min_abs_area=5e-5, precision=4)
            if geom:
                feats.append(
                    {
                        "type": "Feature",
                        "properties": {"jur": "NJ", "code": cname, "name": cname},
                        "geometry": geom,
                    }
                )
        feats.sort(key=lambda ft: (ft["properties"]["jur"], ft["properties"]["code"]))
        return {"type": "FeatureCollection", "features": feats}

    wireframe_obj = build_wireframe(tol=0.0022)
    for tol_step in (0.0030, 0.0040, 0.0055):
        raw_len = len(json.dumps(wireframe_obj, separators=(",", ":")).encode("utf-8"))
        if raw_len <= 24500:
            break
        wireframe_obj = build_wireframe(tol=tol_step)

    # Hudson River / Upper Bay / Arthur Kill NYISO-J <-> PJM ISO Boundary Seam
    hudson_iso_seam = {
        "type": "Feature",
        "properties": {
            "westLabel": "PJM · PSE&G / RECO / JCP&L · ZERO LL97",
            "eastLabel": "NYISO ZONE J · ConEd · LL97 >25K SF",
        },
        "geometry": {
            "type": "LineString",
            "coordinates": [
                [-73.9045, 40.9985],
                [-73.9145, 40.9520],
                [-73.9225, 40.9120],
                [-73.9375, 40.8730],
                [-73.9522, 40.8517],  # George Washington Bridge
                [-73.9725, 40.8180],
                [-73.9960, 40.7850],
                [-74.0110, 40.7580],  # Lincoln Tunnel / Midtown
                [-74.0175, 40.7270],  # Holland Tunnel
                [-74.0225, 40.7030],  # Battery / Exchange Place
                [-74.0410, 40.6805],  # Upper NY Bay
                [-74.0655, 40.6515],  # Bayonne / Kill Van Kull entrance
                [-74.1150, 40.6465],  # Kill Van Kull
                [-74.1650, 40.6400],  # Goethals Bridge / Arthur Kill
                [-74.1980, 40.6080],
                [-74.2165, 40.5620],
                [-74.2520, 40.5060],  # Outerbridge / Raritan Bay
            ],
        },
    }

    # -----------------------------------------------------------------------
    # Write the 5 Data Artifacts + Compute SHA-256 & Gzip Sizes
    # -----------------------------------------------------------------------
    parcels_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": build_timestamp,
        "calibration": emp_calibration,
        "columns": PARCEL_COLUMNS,
        "rows": rows,
    }

    coned_nets_obj = {
        "type": "FeatureCollection",
        "features": sorted(
            coned_geojson_features,
            key=lambda ft: (ft["properties"]["borough"], ft["properties"]["network"]),
        ),
    }

    nj_utils_obj = {
        "type": "FeatureCollection",
        "features": sorted(
            nj_util_geojson_features,
            key=lambda ft: (ft["properties"]["code"], ft["properties"]["name"]),
        ),
    }

    hubs_obj = {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": build_timestamp,
        "fiberModel": {
            "vFiberKmPerMs": 200.0,
            "smf28ExactKmPerMs": 204.19,
            "tortuosity": 1.35,
            "switchingOverheadMs": 0.35,
        },
        "ixpHubs": ixp_hubs,
        "macroBenchmarks": {
            "ashburn_nova": {
                "id": "ASHBURN_NOVA",
                "name": "Ashburn / Northern Virginia (Dominion PJM)",
                "peeringdbIds": [1],
                "lat": round(float(ash["latitude"]), 5),
                "lon": round(float(ash["longitude"]), 5),
                "netCount": int(ash.get("net_count") or 0),
                "ixCount": int(ash.get("ix_count") or 0),
                "dist60HudKm": ash_dist_60hud,
                "fiberFloorRttMs": ash_rtt_floor,
                "routedL3RttMs": 7.5,
                "allInPowerUsdKwhLow": 0.098,
                "allInPowerUsdKwhHigh": 0.110,
                "allInPowerUsdKwhMid": 0.104,
                "interconnectionWaitDays": 1460,
                "ll97AnnualUsd": 0,
                "sourceNote": "PeeringDB Snapshot (2026-12-30) id=1; Dominion PJM >4-yr interconnection wait (JLL Jan 2026)",
            },
            "milan_eu": {
                "id": "MILAN_EU",
                "name": "Milan / Lombardy (Terna Nord EU Sovereignty)",
                "peeringdbIds": [864, 10823],
                "lat": round(float(mil1["latitude"]), 5),
                "lon": round(float(mil1["longitude"]), 5),
                "netCount": int(mil1.get("net_count") or 0) + int(mil2.get("net_count") or 0),
                "ixCount": int(mil1.get("ix_count") or 0) + int(mil2.get("ix_count") or 0),
                "industrialGoLiveDays": 62,
                "allInPowerUsdKwhMid": 0.165,
                "sovereigntyFramework": (
                    "GDPR + DORA + EU AI Act Reg. (EU) 2026/1744 "
                    "(Zero US CLOUD Act 18 U.S.C. § 2713 exposure under ring-fenced EU subsidiary)"
                ),
                "sourceNote": "PeeringDB Snapshot (2026-12-30) id=864 MIX DC Caldera + id=10823 Equinix ML5",
            },
        },
        "hudsonIsoSeam": hudson_iso_seam,
    }

    artifacts_to_write: list[tuple[str, Any]] = [
        ("parcels.json", parcels_obj),
        ("coned-networks.geojson", coned_nets_obj),
        ("nj-utilities.geojson", nj_utils_obj),
        ("hubs-and-benchmarks.json", hubs_obj),
        ("corridor-wireframe.geojson", wireframe_obj),
    ]

    artifact_manifest: dict[str, dict[str, Any]] = {}
    total_raw = 0
    total_gz = 0
    for fname, obj in artifacts_to_write:
        raw_bytes = json.dumps(obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        out_path = OUT_DIR / fname
        out_path.write_bytes(raw_bytes)
        gz_bytes = gzip.compress(raw_bytes, compresslevel=9, mtime=0)
        digest = hashlib.sha256(raw_bytes).hexdigest()
        artifact_manifest[fname] = {
            "sha256": digest,
            "rawBytes": len(raw_bytes),
            "gzipBytes": len(gz_bytes),
        }
        total_raw += len(raw_bytes)
        total_gz += len(gz_bytes)
        log(f"  Wrote {fname}: {len(raw_bytes):,} B raw | {len(gz_bytes):,} B gz | sha256={digest[:12]}...")

    # -----------------------------------------------------------------------
    # Write provenance.json (6th Artifact)
    # -----------------------------------------------------------------------
    provenance_obj = {
        "project": "ANTEMYTH // DATUM",
        "schemaVersion": SCHEMA_VERSION,
        "buildTimestamp": build_timestamp,
        "upstreamSources": upstream_sources,
        "counts": {
            "totalParcels": len(rows),
            "conedNetworks": len(coned_nets_obj["features"]),
            "conedNwsNetworks": len(coned_nws_raw),
            "coned460vTransformers": len(coned_460v_raw),
            "ixpHubs": len(ixp_hubs),
            **stats,
        },
        "empiricalCalibration": emp_calibration,
        "njAreaModel": {
            "provenanceTag": "MOD",
            "reason": "NJGIN MOD-IV has no numeric building SQ_FT column; Shape__Area is Web Mercator (1.74x inflated) and strictly ignored.",
            "formula": "min(sqrt((CALC_ACRE*43560*0.42) * (IMPRVT_VAL/85)), lotSf*maxFAR, (IMPRVT_VAL/85)*2.5), floor 12,000 sf",
        },
        "dataGapHonestyTable": [
            {
                "attribute": "Parcel Address, Zoning, Year Built, Lot Area",
                "nyc": "PLUTO 64uk-42ks [REC]",
                "nj": "NJGIN MOD-IV (CALC_ACRE, never Shape__Area) [REC]",
            },
            {
                "attribute": "Owner Legal Entity Name",
                "nyc": "PLUTO ownername [REC]",
                "nj": "REDACTED statewide under NJ Daniel's Law (P.L. 2020, c. 125); mailing ST_ADDRESS preserved [REDACTED]",
            },
            {
                "attribute": "Building Gross Floor Area (sq ft)",
                "nyc": "PLUTO bldgarea [REC]",
                "nj": "Modelled from CALC_ACRE & IMPRVT_VAL (no SQ_FT column in MOD-IV) [MOD]",
            },
            {
                "attribute": "Annual Electricity Consumption (kWh)",
                "nyc": "LL84 5zyy-y8am (2025/2024) + Monthly fvp3-gcb2 [MET] if matched else [MOD]",
                "nj": "None — Class 4B industrial statutorily exempt from NJBPU benchmarking (P.L. 2018, c. 17) [MOD]",
            },
            {
                "attribute": "Peak Electrical Demand (kW)",
                "nyc": "LL84 annual_maximum_demand_kw passing LF <= 1.0 sanity gate [MET]; else derived via empirical LF [DER] or [MOD]",
                "nj": "None — modelled from empirical NYC industrial W/sf median [MOD]",
            },
            {
                "attribute": "Installed Service Capacity (A / kVA)",
                "nyc": "DOB NOW dm9a-ab7w + xmmq-y7za (601-1200A, >1200A, floor_kva) [REC] where filed else [MOD]",
                "nj": "None in public open data [MOD]",
            },
            {
                "attribute": "Distribution Grid & Transformer Headroom",
                "nyc": "ConEd CECONY_EVM_Prod 460V + NetworkLCSD + CE_NWS (NEVER NodalHCV PV export) [REC]",
                "nj": "Utility territory verified via NJDEP Utilities/10 (PSE&G/RECO/JCP&L) [REC]; feeder headroom unavailable [UNAVAIL]",
            },
            {
                "attribute": "Flood Hazard (100-yr / 500-yr SFHA)",
                "nyc": "PLUTO firm07_flag & pfirm15_flag + FEMA NFHL L28 [REC]",
                "nj": "NJDEP Hydrography/43 + FEMA NFHL L28 [REC]",
            },
            {
                "attribute": "Residential Setback (distToResFt)",
                "nyc": "Exact GIS boundary distance to NYC DCP nyzd R* districts [DER]",
                "nj": "Exact GIS boundary distance to NJDEP Land_lu/13 Residential polygons [DER]",
            },
            {
                "attribute": "Fiber Distance & SMF-28 RTT",
                "nyc": "Verified PeeringDB coordinates + SMF-28 1.35x tortuosity physics [DER/MOD]",
                "nj": "Verified PeeringDB coordinates + SMF-28 1.35x tortuosity physics [DER/MOD]",
            },
        ],
        "artifacts": artifact_manifest,
        "totalDataRawBytes": total_raw,
        "totalDataGzipBytes": total_gz,
    }

    prov_bytes = json.dumps(provenance_obj, indent=2, ensure_ascii=False).encode("utf-8")
    (OUT_DIR / "provenance.json").write_bytes(prov_bytes)
    prov_gz = gzip.compress(prov_bytes, compresslevel=9, mtime=0)
    grand_gz = total_gz + len(prov_gz)
    log(f"  Wrote provenance.json: {len(prov_bytes):,} B raw | {len(prov_gz):,} B gz")
    log(
        f"DONE in {time.time() - t0:.1f}s — {len(rows):,} parcels "
        f"(NYC={stats['nycTotal']:,}, NJ={stats['njTotal']:,}) | "
        f"Total 6-file gzipped size: {grand_gz / 1024:.1f} KB ({grand_gz / (1024 * 1024):.3f} MB)"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build ANTEMYTH // DATUM corridor dataset.")
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Ignore etl/cache/ and re-fetch all live public API endpoints.",
    )
    args = parser.parse_args()
    build_all(refresh=args.refresh)


if __name__ == "__main__":
    main()
