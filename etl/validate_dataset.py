#!/usr/bin/env python3
"""
ANTEMYTH // DATUM: Strict Dataset, Provenance & Bundle-Budget Validator

Verifies corridor dataset integrity, provenance, and bundle-budget checks:
  - All 6 output artifacts present in app/public/data/
  - Exact SHA-256 digest & byte-size integrity against provenance.json
  - Combined gzipped bundle size strictly < max-gz-mb (default 1.5 MB)
  - Parcel volume, anti-contamination (zero M* religious, zero U* utility),
    and recorded-vs-modelled provenance tags (NJ Daniel's Law REDACTED, MOD sq ft)
  - LL84 LF <= 1.0 physical sanity gate, monthly seasonality, DOB NOW switchgear,
    ConEd 460V/NWS/Networks (never NodalHCV_Prod), NJ 3-utility split (PSEG/RECO/JCPL),
    flood hazard, real GIS distToResFt, and PeeringDB hubs + Ashburn/Milan benchmarks.

Usage:
    python3 etl/validate_dataset.py
    python3 etl/validate_dataset.py --check-size --max-gz-mb 1.5
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import re
import statistics
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "app" / "public" / "data"

DATA_FILES = [
    "parcels.json",
    "coned-networks.geojson",
    "nj-utilities.geojson",
    "hubs-and-benchmarks.json",
    "corridor-wireframe.geojson",
]
ALL_FILES = DATA_FILES + ["provenance.json"]

BBL_RE = re.compile(r"^[1-5]\d{9}$")
VALID_FLOOD = {"X", "X500", "AE", "VE", "A", "AO", "AH"}
VALID_DOB_TIERS = {"NONE", "201-600A", "601-1200A", ">1200A"}
VALID_UTILITIES = {"CONED", "PSEG", "RECO", "JCPL", "MUNI"}
VALID_IXPS = {"60HUD", "111_8TH", "32AOFA", "EQX_NY4", "CS_NY2", "165HALSEY"}
FORBIDDEN_PLACEHOLDERS = ("SYNTHETIC", "PLACEHOLDER", "LOREM IPSUM", "FAKE PARCEL", "DUMMY")


class ValidationRunner:
    def __init__(self) -> None:
        self.failures: list[str] = []
        self.checks = 0

    def check(self, cond: bool, msg: str) -> None:
        self.checks += 1
        if not cond:
            self.failures.append(msg)
            print(f"  [FAIL] {msg}")

    def summary(self) -> int:
        if self.failures:
            print(f"\nVALIDATION FAILED: {len(self.failures)} / {self.checks} checks failed.")
            return 1
        print(f"\nVALIDATION PASSED: all {self.checks} deterministic checks succeeded.")
        return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate ANTEMYTH // DATUM static data artifacts.")
    parser.add_argument("--check-size", action="store_true", help="Enforce strict gzipped bundle budget.")
    parser.add_argument("--max-gz-mb", type=float, default=1.5, help="Maximum total gzipped MB across app/public/data/.")
    args = parser.parse_args()

    v = ValidationRunner()
    print("=== ANTEMYTH // DATUM Dataset & Provenance Validator ===")

    # 1. File presence & JSON parseability
    raw_bytes_map: dict[str, bytes] = {}
    gz_bytes_map: dict[str, int] = {}
    parsed: dict[str, Any] = {}

    for fname in ALL_FILES:
        fpath = DATA_DIR / fname
        v.check(fpath.exists() and fpath.is_file(), f"Missing required artifact: {fpath}")
        if fpath.exists():
            raw = fpath.read_bytes()
            raw_bytes_map[fname] = raw
            gz_bytes_map[fname] = len(gzip.compress(raw, compresslevel=9, mtime=0))
            try:
                parsed[fname] = json.loads(raw.decode("utf-8"))
                v.check(True, f"{fname} valid JSON")
            except Exception as exc:
                v.check(False, f"{fname} invalid JSON: {exc}")

    if v.failures:
        return v.summary()

    # 2. Provenance SHA-256 integrity & upstream honesty
    prov = parsed["provenance.json"]
    v.check(bool(prov.get("buildTimestamp")), "provenance.json missing buildTimestamp")
    v.check(prov.get("schemaVersion") == "1.0.0", f"Unexpected schemaVersion: {prov.get('schemaVersion')}")
    v.check(len(prov.get("upstreamSources", [])) >= 12, "provenance.json missing upstreamSources entries")
    v.check(len(prov.get("dataGapHonestyTable", [])) >= 8, "provenance.json missing dataGapHonestyTable")

    # Ensure NodalHCV_Prod (solar PV export) was NEVER ingested
    src_urls = " ".join(s.get("url", "") + " " + s.get("name", "") for s in prov.get("upstreamSources", []))
    v.check("NodalHCV" not in src_urls, "Forbidden CECONY_NodalHCV_Prod PV export layer found in provenance!")

    artifacts_manifest = prov.get("artifacts", {})
    for fname in DATA_FILES:
        entry = artifacts_manifest.get(fname)
        v.check(entry is not None, f"provenance.json missing artifact digest entry for {fname}")
        if entry:
            actual_sha = hashlib.sha256(raw_bytes_map[fname]).hexdigest()
            v.check(
                entry.get("sha256") == actual_sha,
                f"SHA-256 mismatch for {fname}: manifest={entry.get('sha256')} actual={actual_sha}",
            )
            v.check(
                entry.get("rawBytes") == len(raw_bytes_map[fname]),
                f"rawBytes mismatch for {fname}: manifest={entry.get('rawBytes')} actual={len(raw_bytes_map[fname])}",
            )
            v.check(
                entry.get("gzipBytes") == gz_bytes_map[fname],
                f"gzipBytes mismatch for {fname}: manifest={entry.get('gzipBytes')} actual={gz_bytes_map[fname]}",
            )

    # 3. Bundle Size Budget (always computed; strictly enforced with --check-size or default 1.5 MB)
    total_raw = sum(len(b) for b in raw_bytes_map.values())
    total_gz = sum(gz_bytes_map.values())
    max_gz_bytes = int(args.max_gz_mb * 1024 * 1024)
    print(f"  Bundle size across {len(ALL_FILES)} files: {total_raw / 1024:.1f} KB raw | {total_gz / 1024:.1f} KB gz ({total_gz / (1024*1024):.3f} MB)")
    for fname in ALL_FILES:
        print(f"    - {fname:28s} {len(raw_bytes_map[fname])/1024:7.1f} KB raw | {gz_bytes_map[fname]/1024:6.1f} KB gz")
    v.check(
        total_gz < max_gz_bytes,
        f"Total gzipped size {total_gz / (1024*1024):.3f} MB exceeds hard cap {args.max_gz_mb:.2f} MB",
    )
    v.check(
        len(raw_bytes_map["corridor-wireframe.geojson"]) <= 25 * 1024,
        f"corridor-wireframe.geojson raw size {len(raw_bytes_map['corridor-wireframe.geojson'])} B exceeds 25 KB Tier-3 fallback cap",
    )

    # 4. Empirical Calibration Sanity
    cal = prov.get("empiricalCalibration", {})
    v.check(cal.get("validPeakSampleN", 0) >= 15, f"Empirical validPeakSampleN too small: {cal.get('validPeakSampleN')}")
    v.check(0.4 <= cal.get("peakWattsPerSfMedian", 0) <= 3.5, f"Unexpected empirical W/sf median: {cal.get('peakWattsPerSfMedian')}")
    v.check(0.2 <= cal.get("loadFactorMedian", 0) <= 0.75, f"Unexpected empirical LF median: {cal.get('loadFactorMedian')}")

    # 5. Deep Parcel-Level Audit (parcels.json)
    parcels = parsed["parcels.json"]
    cols: list[str] = parcels.get("columns", [])
    rows: list[list[Any]] = parcels.get("rows", [])
    v.check(len(cols) == 62, f"Expected 62 parcel columns, got {len(cols)}")
    col_idx = {c: i for i, c in enumerate(cols)}

    seen_ids: set[str] = set()
    nyc_rows = 0
    nj_rows = 0
    nyc_boros: dict[str, int] = {}
    nj_counties: dict[str, int] = {}
    nj_utils: dict[str, int] = {}

    bad_nyc_class = 0
    bad_nyc_bbl = 0
    bad_nyc_sf = 0
    bad_nj_firewall = 0
    bad_lf = 0
    bad_coords = 0
    bad_enum = 0
    placeholder_hits = 0

    nyc_ll84 = 0
    nyc_met_peak = 0
    nyc_der_peak = 0
    nyc_monthly = 0
    nyc_dob = 0
    nyc_dob_gt1200 = 0
    nyc_dob_601_1200 = 0
    nyc_dob_fkva = 0
    nyc_coned_net = 0
    nyc_coned_nws = 0
    nyc_460v_250m = 0
    nyc_sfha = 0
    nj_sfha = 0
    nj_sea = 0

    nyc_res_dists: list[int] = []
    nj_res_dists: list[int] = []
    nyc_adj_res = 0
    nj_adj_res = 0

    for row in rows:
        if len(row) != len(cols):
            bad_enum += 1
            continue
        pid = row[col_idx["id"]]
        jur = row[col_idx["jur"]]
        sub = row[col_idx["submarket"]]
        addr = row[col_idx["addr"]]
        lat = row[col_idx["lat"]]
        lon = row[col_idx["lon"]]
        owner = row[col_idx["owner"]]
        owner_prov = row[col_idx["ownerProv"]]
        bldg_class = row[col_idx["bldgClass"]]
        bldg_sf = row[col_idx["bldgSf"]]
        area_prov = row[col_idx["areaProv"]]
        lot_sf = row[col_idx["lotSf"]]
        imprvt_val = row[col_idx["imprvtVal"]]
        njsea_flag = row[col_idx["njseaFlag"]]
        ll84_yr = row[col_idx["ll84Year"]]
        kwh = row[col_idx["annualKwh"]]
        kwh_prov = row[col_idx["kwhProv"]]
        peak_kw = row[col_idx["peakKw"]]
        peak_prov = row[col_idx["peakProv"]]
        lf = row[col_idx["loadFactor"]]
        aug_seas = row[col_idx["augSeasonality"]]
        util = row[col_idx["utility"]]
        coned_net = row[col_idx["conedNet"]]
        coned_nws = row[col_idx["conedNws"]]
        coned_460_ft = row[col_idx["coned460vDistFt"]]
        coned_460_cnt = row[col_idx["coned460vCount250m"]]
        grid_prov = row[col_idx["gridProv"]]
        dob_tier = row[col_idx["dobSwitchTier"]]
        dob_fkva = row[col_idx["dobFloorKva"]]
        dob_cnt = row[col_idx["dobJobCount"]]
        fzone = row[col_idx["floodZone"]]
        sfha = row[col_idx["sfha"]]
        dist_res = row[col_idx["distToResFt"]]
        adj_res = row[col_idx["adjResZone"]]
        ixp_id = row[col_idx["nearestIxpId"]]

        if pid in seen_ids:
            bad_enum += 1
        seen_ids.add(pid)

        text_blob = f"{addr} {owner}".upper()
        if any(tok in text_blob for tok in FORBIDDEN_PLACEHOLDERS):
            placeholder_hits += 1

        if not (isinstance(lat, (int, float)) and isinstance(lon, (int, float)) and 40.4 <= lat <= 41.2 and -74.55 <= lon <= -73.6):
            bad_coords += 1
        if util not in VALID_UTILITIES or dob_tier not in VALID_DOB_TIERS or fzone not in VALID_FLOOD or ixp_id not in VALID_IXPS:
            bad_enum += 1
        if not isinstance(dist_res, int) or dist_res < 0 or dist_res > 200000:
            bad_enum += 1
        if lot_sf is None or lot_sf <= 0 or bldg_sf is None or bldg_sf <= 0:
            bad_enum += 1

        if jur == "NYC":
            nyc_rows += 1
            nyc_boros[sub] = nyc_boros.get(sub, 0) + 1
            if not BBL_RE.match(str(pid)):
                bad_nyc_bbl += 1
            if not bldg_class or str(bldg_class).upper().startswith(("M", "U")):
                bad_nyc_class += 1
            if bldg_sf < 15000:
                bad_nyc_sf += 1
            if owner_prov != "REC" or area_prov != "REC" or grid_prov != "REC" or util != "CONED":
                bad_enum += 1
            if ll84_yr is not None:
                nyc_ll84 += 1
            if peak_prov == "MET":
                nyc_met_peak += 1
                if kwh and peak_kw:
                    calc_lf = kwh / (peak_kw * 8760.0)
                    if calc_lf > 1.005:
                        bad_lf += 1
            elif peak_prov == "DER":
                nyc_der_peak += 1
            if lf is not None and (lf <= 0 or lf > 1.005):
                bad_lf += 1
            if aug_seas is not None:
                nyc_monthly += 1
            if dob_cnt > 0:
                nyc_dob += 1
            if dob_tier == ">1200A":
                nyc_dob_gt1200 += 1
            elif dob_tier == "601-1200A":
                nyc_dob_601_1200 += 1
            if dob_fkva > 0:
                nyc_dob_fkva += 1
            if coned_net:
                nyc_coned_net += 1
            if coned_nws == 1:
                nyc_coned_nws += 1
            if coned_460_ft is None or coned_460_ft < 0:
                bad_enum += 1
            if coned_460_cnt > 0:
                nyc_460v_250m += 1
            if sfha == 1:
                nyc_sfha += 1
            nyc_res_dists.append(dist_res)
            if adj_res == 1:
                nyc_adj_res += 1

        elif jur == "NJ":
            nj_rows += 1
            nj_counties[sub] = nj_counties.get(sub, 0) + 1
            nj_utils[util] = nj_utils.get(util, 0) + 1
            if (
                owner != "[REDACTED — NJ DANIEL'S LAW]"
                or owner_prov != "REDACTED"
                or area_prov != "MOD"
                or kwh_prov != "MOD"
                or peak_prov != "MOD"
                or grid_prov != "UNAVAIL"
                or not imprvt_val
                or imprvt_val < 1000000
            ):
                bad_nj_firewall += 1
            if njsea_flag == 1:
                nj_sea += 1
            if sfha == 1:
                nj_sfha += 1
            nj_res_dists.append(dist_res)
            if adj_res == 1:
                nj_adj_res += 1
        else:
            bad_enum += 1

    # Core Dataset Integrity Assertions
    v.check(nyc_rows >= 2500, f"NYC private industrial parcel count {nyc_rows} < 2,500")
    v.check(nj_rows >= 2000, f"NJ Class 4B parcel count {nj_rows} < 2,000")
    v.check(set(nyc_boros.keys()) == {"MN", "BK", "QN", "BX", "SI"}, f"Missing NYC boroughs: {nyc_boros}")
    v.check(set(nj_counties.keys()) == {"HUDSON", "BERGEN", "ESSEX", "UNION"}, f"Missing NJ counties: {nj_counties}")
    v.check(bad_nyc_bbl == 0, f"Found {bad_nyc_bbl} non-canonical NYC BBLs")
    v.check(bad_nyc_class == 0, f"Found {bad_nyc_class} contaminated M*/U* NYC parcels")
    v.check(bad_nyc_sf == 0, f"Found {bad_nyc_sf} NYC parcels < 15,000 sf")
    v.check(bad_nj_firewall == 0, f"Found {bad_nj_firewall} NJ parcels violating Daniel's Law / MOD firewall")
    v.check(bad_lf == 0, f"Found {bad_lf} parcels violating LF <= 1.0 physical sanity gate")
    v.check(bad_coords == 0, f"Found {bad_coords} out-of-corridor coordinates")
    v.check(bad_enum == 0, f"Found {bad_enum} invalid enum/duplicate/schema rows")
    v.check(placeholder_hits == 0, f"Found {placeholder_hits} synthetic/placeholder text hits")

    # Join richness assertions
    v.check(nyc_ll84 >= 500, f"NYC LL84 matched count too low: {nyc_ll84}")
    v.check(nyc_met_peak >= 10, f"NYC valid metered peak count too low: {nyc_met_peak}")
    v.check(nyc_der_peak >= 400, f"NYC derived peak count too low: {nyc_der_peak}")
    v.check(nyc_monthly >= 200, f"NYC LL84 monthly seasonality count too low: {nyc_monthly}")
    v.check(nyc_dob >= 500, f"NYC DOB NOW matched count too low: {nyc_dob}")
    v.check(nyc_dob_gt1200 > 0 and nyc_dob_601_1200 > 0 and nyc_dob_fkva > 0,
            f"DOB NOW switchgear signals incomplete: >1200A={nyc_dob_gt1200}, 601-1200A={nyc_dob_601_1200}, floorKva={nyc_dob_fkva}")
    v.check(nyc_coned_net >= int(nyc_rows * 0.90), f"ConEd network join coverage too low: {nyc_coned_net}/{nyc_rows}")
    v.check(nyc_coned_nws > 0, f"Expected ConEd NWS constrained parcels > 0, got {nyc_coned_nws}")
    v.check(nyc_460v_250m >= 500, f"Expected >= 500 NYC parcels within 250m of 460V transformer, got {nyc_460v_250m}")

    # NJ 3-utility territory proof & NJSEA Meadowlands
    v.check(nj_utils.get("PSEG", 0) >= 1500, f"Expected PSE&G NJ parcels >= 1500, got {nj_utils}")
    v.check(nj_utils.get("RECO", 0) > 0, f"Missing Rockland Electric (RECO) parcels in NJ utility join: {nj_utils}")
    v.check(nj_utils.get("JCPL", 0) > 0, f"Missing JCP&L parcels in NJ utility join: {nj_utils}")
    v.check(nj_sea > 50, f"Expected NJSEA Meadowlands parcels > 50, got {nj_sea}")

    # Flood hazard
    v.check(nyc_sfha >= 300, f"Expected NYC SFHA flood parcels >= 300, got {nyc_sfha}")
    v.check(nj_sfha >= 100, f"Expected NJ SFHA flood parcels >= 100, got {nj_sfha}")

    # Real GIS Residential Setback Distribution
    nyc_res_med = statistics.median(nyc_res_dists) if nyc_res_dists else -1
    nj_res_med = statistics.median(nj_res_dists) if nj_res_dists else -1
    v.check(20 <= nyc_res_med <= 2500, f"Unexpected NYC distToResFt median: {nyc_res_med}")
    v.check(20 <= nj_res_med <= 2500, f"Unexpected NJ distToResFt median: {nj_res_med}")
    v.check(0 < nyc_adj_res < nyc_rows, f"NYC adjResZone distribution degenerate: {nyc_adj_res}/{nyc_rows}")
    v.check(0 < nj_adj_res < nj_rows, f"NJ adjResZone distribution degenerate: {nj_adj_res}/{nj_rows}")

    # 6. Auxiliary GeoJSON & Hub Artifact Checks
    coned_gj = parsed["coned-networks.geojson"]
    coned_feats = coned_gj.get("features", [])
    nws_gj_cnt = sum(1 for ft in coned_feats if ft.get("properties", {}).get("isNws"))
    v.check(len(coned_feats) >= 85, f"coned-networks.geojson feature count {len(coned_feats)} < 85")
    v.check(nws_gj_cnt >= 10, f"coned-networks.geojson NWS flagged count {nws_gj_cnt} < 10")

    nj_util_gj = parsed["nj-utilities.geojson"]
    nj_util_codes = {ft.get("properties", {}).get("code") for ft in nj_util_gj.get("features", [])}
    v.check({"PSEG", "RECO", "JCPL"}.issubset(nj_util_codes), f"nj-utilities.geojson missing expected utilities: {nj_util_codes}")

    hubs = parsed["hubs-and-benchmarks.json"]
    v.check(len(hubs.get("ixpHubs", [])) == 6, f"Expected 6 NY-NJ IXP hubs, got {len(hubs.get('ixpHubs', []))}")
    v.check(all(h.get("netCount", 0) > 20 for h in hubs.get("ixpHubs", [])), "PeeringDB IXP hub netCount unexpectedly low")
    ash = hubs.get("macroBenchmarks", {}).get("ashburn_nova", {})
    mil = hubs.get("macroBenchmarks", {}).get("milan_eu", {})
    v.check(4.8 <= ash.get("fiberFloorRttMs", 0) <= 5.4, f"Unexpected Ashburn fiber RTT: {ash.get('fiberFloorRttMs')}")
    v.check(ash.get("interconnectionWaitDays", 0) >= 1460, "Ashburn wait days missing >4-yr JLL benchmark")
    v.check(mil.get("netCount", 0) >= 200, f"Milan EU PeeringDB netCount unexpectedly low: {mil.get('netCount')}")
    seam_coords = hubs.get("hudsonIsoSeam", {}).get("geometry", {}).get("coordinates", [])
    v.check(len(seam_coords) >= 10, f"hudsonIsoSeam polyline too coarse: {len(seam_coords)} pts")

    wf = parsed["corridor-wireframe.geojson"]
    v.check(len(wf.get("features", [])) == 9, f"Expected 9 wireframe features (5 NYC + 4 NJ), got {len(wf.get('features', []))}")

    print(
        f"  Summary: NYC={nyc_rows:,} (LL84={nyc_ll84:,}, MET_pk={nyc_met_peak}, DER_pk={nyc_der_peak}, "
        f"Monthly={nyc_monthly:,}, DOB={nyc_dob:,}, NWS={nyc_coned_nws}, 460V<250m={nyc_460v_250m:,}, "
        f"SFHA={nyc_sfha:,}, resMed={nyc_res_med:.0f}ft) | "
        f"NJ={nj_rows:,} (utils={nj_utils}, NJSEA={nj_sea:,}, SFHA={nj_sfha:,}, resMed={nj_res_med:.0f}ft)"
    )
    return v.summary()


if __name__ == "__main__":
    sys.exit(main())
