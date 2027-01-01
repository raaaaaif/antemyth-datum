# ANTEMYTH // DATUM

Deterministic cross-Hudson (NYISO Zone J ↔ PJM Northern NJ) stranded-power parcel underwriting and guaranteed-delivery simulation desk for 350–1,000 kW modular liquid-cooled GPU deployments.

**Live Desk:** https://antemyth-datum.pages.dev · **1080p In-Browser Walkthrough (02:16):** https://antemyth-datum.pages.dev/demo/ · **Release Master MP4:** [v1.0.0](https://github.com/raaaaaif/antemyth-datum/releases/tag/v1.0.0)

[![Watch the 1080p ANTEMYTH // DATUM Walkthrough (02:16)](./assets/demo-poster.png)](https://antemyth-datum.pages.dev/demo/)

*Click above to stream the full 1080p walkthrough directly in the browser (no download required), or download the archival 1080p master from [Release v1.0.0](https://github.com/raaaaaif/antemyth-datum/releases/tag/v1.0.0).*

---

## Core Empirical Finding

Across **5,482** industrial parcels (`>= 15,000 sq ft` in NYC `E/F/G` manufacturing and warehouse classes across all five boroughs, `n = 2,956`, and Northern NJ Class `4B` industrial properties with `IMPRVT_VAL >= $1,000,000` across Hudson, Essex, Bergen, and Union counties, `n = 2,526`):

- A naive **`4.0 W/sq ft`** gross floor-area screen passes **`1,188`** sites at a **`500 kW`** IT target.
- Full **6-gate physical, electrical, thermal, acoustic, flood, and statutory underwriting** leaves **`519`** sites surviving hard exclusions, of which **`396`** carry field-mitigable structural, acoustic, or electrical `WARN` conditions and **`123`** clear unencumbered, representing an **`-89.6%`** paper-MW attrition rate from naive floor-area screening.

---

## System Architecture

`ANTEMYTH // DATUM` operates as a three-stage, zero-backend static analytical instrument:

### 1. Offline Pure-Stdlib Python ETL (`etl/build_corridor_data.py`, `etl/validate_dataset.py`)
Compiles **12 zero-key public dataset families** (20 Socrata, ArcGIS REST, and PeeringDB endpoints) using only the Python 3.12 standard library into **6 SHA-256-verified static JSON/GeoJSON artifacts** under `app/public/data/` (`421.8 KB` total gzipped against a `< 1.5 MB` static data ceiling):
- Enforces physical load-factor sanity checks (`LF <= 1.0`) on NYC Local Law 84 peak demand filings, rejecting corrupt meter submissions before calibrating empirical `W/sq ft` and load-factor distributions.
- Computes Northern NJ lot geometry strictly from deeded `CALC_ACRE` rather than Web Mercator `Shape__Area` (`1.74x` mid-latitude area inflation), and enforces statewide owner-entity redaction under NJ Daniel's Law (`P.L. 2020, c. 125`).
- Validates 84 deterministic schema, digest, range, anti-contamination, and bundle-size assertions on every CI run.

### 2. Pure Deterministic TypeScript Engine (`app/src/engine/*`)
Executes 100% client-side with seeded `fnv1a32` hashing and `mulberry32` PRNG (`0` `Math.random()` calls), modeling all six underwriting gates and project-finance delivery risk:
- **G1 Electrical & Tariff (`electrical.ts`, `underwrite.ts`):** `NEC 220.87` continuous feeder headroom (`1.25x` continuous IT + heat-rejection load over `1.25x` existing maximum 15-minute demand), ConEd `265/460V` SC-9 Rate I/II & Rider G submetering (`CECONY_NetworkLCSD_Prod`, `CE_NWS_Networks_Prod`, `CECONY_EVM_Prod` `460V` transformer proximity), PSE&G `480Y/277V` LPL-S/P (`Sheet 147`), and `[MODELLED PROXY]` schedules for Rockland Electric (`RECO`), `JCP&L`, and Park Ridge Municipal (`MUNI`).
- **G2 Thermal, Acoustic & Fire (`thermal.ts`, `underwrite.ts`):** Counterflow effectiveness-NTU ($\varepsilon$-NTU) `PG40` inhibited propylene-glycol / ASHRAE W32–W45 dual-loop heat rejection across monthly ambient dry-bulb profiles (`96°F` August design envelope and pre-throttle pinch peak), hemispherical free-field (`Q = 2`) propagation and Maekawa `125 Hz` barrier diffraction against `NYC Admin. Code §§ 24-227 / 24-232` (`NYC ZR § 42-414`) and `N.J.A.C. 7:29`, `1 RCNY § 3616-07` (`1 kWh` indoor Li-ion aggregate BESS threshold before FDNY TM-2 / FC 608 room separation vs. NJ `IFC § 1207`), and `NYC LL77 / LL159` closed-loop cooling compliance.
- **G3 LL97 Carbon & Tax (`legal.ts`, `underwrite.ts`):** `1 RCNY § 103-14` area-weighted Local Law 97 carbon penalty exposure (`2024–2029` and `2030–2034` compliance windows, `$268/tCO2e`, `$35.52/MWh` Tier 4 REC offset ceiling, May 1, 2025 Decarbonization Plan `2024–2029` REC lockout, and `<= 25,000 sq ft` statutory exemption), `N.Y. Tax Law § 1115(a)(37)` (`< 20 MW` exemption preserved under `S.10642`, Dec 23, 2026) vs. NJ `6.625%` CapEx sales tax (`$6,625/yr` certified UEZ cap), and `NYC Admin. Code § 11-701(6)` & `19 RCNY § 7-01` Manhattan `< 96th St` Commercial Rent Tax (`CRT`) equipment-hosting license and ANSI C12.20 submeter structuring.
- **G4 Structural & Flood (`thermal.ts`, `underwrite.ts`):** `NYCBC Table 1607.1` / `NJ IBC 1607.1` slab live-load screening (`10 ft × 7 ft = 70 sq ft` per `500 kW` enclosure, scaling to `2 × 70 sq ft` above `500 kW`) paired with FEMA NFHL Layer 28 (`AE`, `VE`, `AO`, `AH` Special Flood Hazard Areas and `STATIC_BFE`), NYC `firm07_flag` / `pfirm15_flag`, and NJDEP `Hydrography/43` tidal/fluvial hazard polygons.
- **G5 Optical Fiber RTT (`fiber.ts`, `underwrite.ts`):** `SMF-28` (`n_eff = 1.4682`, `1.35x` urban conduit tortuosity) optical round-trip latency to 6 carrier hotels (`60 Hudson`, `32 Ave of the Americas`, `111 8th Ave`, `Equinix NY4`, `CoreSite NY2`, `165 Halsey`) plus Ashburn and Milan sovereignty benchmarks.
- **G6 Legal, Zoning & Permitting (`legal.ts`, `simulator.ts`, `underwrite.ts`):** `1 RCNY § 4000-01` & `LL 128/2024` NYC DOB Electrical Plan Review (`>= 1,000 kVA` feeder or 2nd-level OCPD tap vs. 3rd-tier LME fast-track) vs. `N.J.A.C. 5:23-2.16(a)` 20-business-day UCC review clock, `NYC ZR §§ 42-191 / 12-10` & `NJSEA N.J.A.C. 19:4` industrial zoning, 4-layer project-finance collateral shield (`Non-Exclusive Equipment Hosting License`, `N.J.S.A. §§ 2A:44-166 & 2A:33-1` loft/distraint waiver, precautionary `UCC-1`, mortgagee `SNDA`), utility anti-resale tariffs, NJ `P.L. 2026, c. 32` (`BPU EO26080463`) large-load tracking, sectoral compliance controls (`HIPAA`, `FINRA 4511 / SEC 17a-4`, `NYDFS Part 500`, `US CLOUD Act / GDPR Art. 48`, `DORA`, `EU AI Act Reg. 2024/1689 & 2026/1744`), 500-draw seeded Monte Carlo delivery solver (`P50 / P90 / P99` days-to-live and SLA liquidated-damages exposure), and sub-millisecond exhaustive 5,482-parcel Pareto frontier solver.

### 3. Zero-Backend Static WebGL Desk (`app/src/components/*`, `app/src/atlas/*`)
Built on React 19, TypeScript 7 (`strict` + `noUncheckedIndexedAccess`), Tailwind CSS 4, and lazy-loaded MapLibre GL `5.24.2` (`< 500 KB` total gzipped production JS):
- **Mode 01 (`ATLAS`):** Interactive cross-Hudson parcel map, 10-stage attrition waterfall bar (`CORRIDOR` → `NAIVE 4W` → `G1..G6` → `MITIGABLE (WARN)` → `CLEARED`), 4-tab parcel dossier (`6-GATE`, `10×7 CAD`, `SCHEDULE`, `LEGAL`), and parametric engineering SVGs (structural/flood elevation, log-radial iso-dBA acoustic contour, and Monte Carlo histogram).
- **Mode 02 (`GUARANTEE THE DATE`):** RFP schedule-risk and statutory-trap simulator with critical-path shock autopsy, SLA bid curve, and one-click cross-Hudson Pareto optimal diff vector.
- **Site Origination Packet (`PrintPacket.tsx`, `exportPacket.ts`):** Zero-dependency `@media print` 2-page US Letter PDF packet and SHA-256-stamped Markdown deal memo (`.md`).

---

## Repository Structure

```text
.
├── .github/workflows/ci.yml      # Dataset integrity, TypeScript 7, Vitest & <500 KB JS budget gate
├── app/
│   ├── public/data/              # 6 SHA-256-verified static JSON/GeoJSON corridor bundles (421.8 KB gz)
│   ├── scripts/                  # Production gzipped JS & static data budget verifier
│   ├── src/
│   │   ├── atlas/                # Pure-TS parametric SVG geometry, URL-hash state & packet formatters
│   │   ├── components/           # WebGL corridor map, 4-tab dossier, simulator console & 2-page print packet
│   │   └── engine/               # Deterministic electrical, thermal, acoustic, fiber, legal & MC engine
│   ├── package.json
│   └── vite.config.ts
├── etl/
│   ├── build_corridor_data.py    # Offline pure-stdlib Python 3.12 ETL compiler
│   └── validate_dataset.py       # 84-check SHA-256 provenance, schema & bundle-budget validator
├── LICENSE                       # MIT License
└── README.md
```

---

## Quickstart & Verification

Prerequisites: **Python 3.12+** (standard library only) and **Node.js 22+**.

```bash
# 1. Verify static dataset integrity, SHA-256 provenance digests & < 1.5 MB gzip budget
python3 etl/validate_dataset.py --check-size --max-gz-mb 1.5

# 2. Install application dependencies
cd app
npm ci

# 3. Launch local interactive development server (http://localhost:5173)
npm run dev

# 4. Run strict TypeScript 7 typecheck and deterministic unit/property tests
npm run typecheck
npm run test

# 5. Build static production assets and enforce < 500 KB gzipped JS ceiling
npm run build
npm run check:budget

# 6. Serve production static preview locally (http://127.0.0.1:4173)
npm run preview
```

---

## Upstream Public Data Sources

All static artifacts in `app/public/data/` are compiled from zero-key public government, utility, and interconnection registries recorded in `app/public/data/provenance.json`:

| Agency / Registry | Dataset / Layer | Public Endpoint | Records Compiled |
| :--- | :--- | :--- | ---: |
| **NYC Open Data (DCP)** | MapPLUTO Industrial Parcels (`E/F/G`, `>= 15k sf`) | `data.cityofnewyork.us/resource/64uk-42ks.json` | `2,956` |
| **NYC Open Data (Mayor's Office)** | Local Law 84 Energy Benchmarking (`2025` & `2024`) | `data.cityofnewyork.us/resource/5zyy-y8am.json` | `82,106` |
| **NYC Open Data (Mayor's Office)** | Local Law 84 Monthly Electricity Consumption | `data.cityofnewyork.us/resource/fvp3-gcb2.json` | `32,196` |
| **NYC Open Data (DOB)** | DOB NOW Electrical Permit Applications & Details | `data.cityofnewyork.us/resource/dm9a-ab7w.json`, `xmmq-y7za.json` | `8,771` |
| **NYC DCP ArcGIS** | Residential Zoning Districts (`nyzd` `R*`) & Boroughs | `services5.arcgis.com/GfwWNkhOj9bNBqoJ/.../nyzd/FeatureServer/0` | `2,757` |
| **Con Edison ArcGIS** | Network LCSD, NWS Constrained Grids & `460V` EVM Vaults | `services.arcgis.com/ciPnsNFi1JLWVjva/.../CECONY_NetworkLCSD_Prod`, `CE_NWS_Networks_Prod`, `CECONY_EVM_Prod` | `3,033` |
| **NJGIN Open Data** | MOD-IV Composite Class `4B` Parcels (`IMPRVT_VAL >= $1M`) & Counties | `services2.arcgis.com/XVOqAjTOJ5P6ngMu/.../Parcels_Composite_NJ_WM/FeatureServer/0` | `2,531` |
| **NJDEP / NJOIT ArcGIS** | Electric Utility Territories, NJSEA Meadowlands & UEZ Zones | `mapsdep.nj.gov/.../Utilities/MapServer/10`, `Government/MapServer/24`, `maps.nj.gov/.../MapServer/7` | `70` |
| **NJDEP ArcGIS** | Residential Land Use (`Land_lu/13`) & Flood Hazard (`Hydrography/43`) | `mapsdep.nj.gov/arcgis/rest/services/Features/Land_lu/MapServer/13`, `Hydrography/MapServer/43` | `29,229` |
| **FEMA NFHL** | National Flood Hazard Layer (`Layer 28` SFHA + `STATIC_BFE`) | `hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28` | `804` |
| **PeeringDB** | Carrier Hotels & Sovereignty Benchmarks (`2026-12-30` snapshot) | `www.peeringdb.com/api/fac` (`id__in=10,36,16,38,350,9,120,670,1671,1,864,10823`) | `12` |

---

## Recorded vs. Modelled / Assumed Firewall

Every figure surfaced in the UI, Markdown deal memo (`.md`), and 2-page Site Origination Packet carries an explicit provenance tag separating public-record measurements from empirical proxies and pre-close legal/field deliverables:

| Provenance Tier | Badge(s) | Scope & Engineering Boundary |
| :--- | :--- | :--- |
| **Public Record / Metered / Statutory** | `[REC]` `[MET]` `[TAR]` `[STAT]` | NYC PLUTO parcel BBL, address, zoning, year built, lot/building GSF, and owner entity; NJ MOD-IV PAMS PIN, municipality, `CALC_ACRE`, and `IMPRVT_VAL`; LL84 annual/monthly metered kWh and peak kW passing `LF <= 1.0`; DOB NOW filed amperage/kVA tiers; ConEd LCSD/NWS/460V vault GIS layers; NJDEP utility territory, Meadowlands, UEZ, and FEMA/NJDEP flood polygons; published ConEd SC-9 / Rider G and PSE&G LPL-S/P tariff rates; enacted NY/NJ statutes and administrative rules. |
| **Deterministic Derived / Empirical Proxy** | `[DER]` `[MOD]` `[REDACTED]` | Northern NJ building floor-area proxy modeled from `CALC_ACRE` and `IMPRVT_VAL` (MOD-IV lacks a statewide building `SQ_FT` column); peak kW derived via empirical NYC industrial load factor (`LF = 0.415` / median `0.426`, `1.208 W/sq ft` median) where LL84 peak kW is unfiled or corrupt, and for NJ Class `4B` buildings exempt from NJBPU benchmarking (`P.L. 2018, c. 17`); `RECO`, `JCP&L`, and `Park Ridge MUNI` commercial tariff proxies; PLUTO DOF gross floor area used as proxy for ESPM gross floor area under `1 RCNY § 103-14`; GIS boundary distance to nearest residential district/polygon (`distToResFt`); `SMF-28` `1.35x` urban conduit route tortuosity; statewide NJ owner-name redaction under NJ Daniel's Law (`P.L. 2020, c. 125`). |
| **Pre-Close Legal & Field Preconditions** | `[ASSUMED IN RUN]` `[REQUIRED PRE-CLOSE]` `[FIELD CONFIRM]` | 12-month utility interval data recorder (`IDR`) billing history or 30-day `NEC 220.87(2)` continuous load study; PE-stamped single-line diagram confirming 3rd-tier LME fast-track vs. `>= 1,000 kVA` / 2nd-level OCPD NYC DOB Electrical Plan Review (`1 RCNY § 4000-01`) and local zoning use group sign-off; Non-Exclusive Equipment Hosting License with ANSI C12.20 revenue-grade submeter (`NYC Admin. Code § 11-701(6)`); NJ landlord manufacturing loft lien and commercial distraint waiver (`N.J.S.A. §§ 2A:44-166 & 2A:33-1`); precautionary trade-fixture `UCC-1` (`N.Y. U.C.C. § 9-505` / `N.J.S.A. 12A:9-505`); tri-party mortgagee `SNDA` (`NY RPAPL § 1311` / `N.J.S.A. 2A:50-1 et seq.`); NY Form `ST-121` / `TSB-M-00(7)S` exempt-use certificate; host landlord warranty confirming no May 1, 2025 `LL97` Decarbonization Plan `2024–2029` REC lockout; PE slab core/shoring verification and boundary octave-band acoustic walk. |

---

## Static Edge Deployment (Cloudflare Pages)

The application compiles into a standalone static directory (`app/dist`) with relative asset paths (`base: './'`), requiring zero server runtime, zero database, and zero client-side API keys:

- **Framework preset:** None / Vite Static
- **Build command:** `cd app && npm ci && npm run build && npm run check:budget`
- **Build output directory:** `app/dist`
- **Node.js version:** `22`

---

## License

Released under the [MIT License](./LICENSE).
