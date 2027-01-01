import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  computeWaterfallSummary,
  evaluateAtlasBatch,
  presetsToPodStack,
} from '../../atlas/atlasModel';
import { buildOriginationMarkdown } from '../../atlas/exportPacket';
import { computeBidCurveLayout } from '../../atlas/simHelpers';
import {
  computeAcousticContourLayout,
  computeBoxElevationLayout,
} from '../../atlas/svgGeometry';
import {
  decodeHashToAppState,
  decodeOverlayToggles,
  encodeAppStateToHash,
  encodeOverlayToggles,
  type UrlHashState,
} from '../../atlas/urlHash';
import {
  DEFAULT_POD_STACK,
  underwriteParcel,
  unpackParcelsDataset,
  type ProvenanceManifest,
  type RawParcelsJson,
} from '../index';

const parcelsPath = resolve(import.meta.dirname, '../../../public/data/parcels.json');
const provPath = resolve(import.meta.dirname, '../../../public/data/provenance.json');
const rawJson = JSON.parse(readFileSync(parcelsPath, 'utf8')) as RawParcelsJson;
const provenance = JSON.parse(readFileSync(provPath, 'utf8')) as ProvenanceManifest;
const allParcels = unpackParcelsDataset(rawJson).parcels;

describe('URL Hash Filter Persistence, Parametric SVG Geometry, CSS Layering & Corridor Attrition', () => {
  it('round-trips Atlas filter & overlay parameters in urlHash while keeping default hashes clean', () => {
    const customOverlays = {
      conedNetworks: true,
      njUtilities: true,
      floodSfha: true,
      ixpFiber: false,
      hudsonSeam: true,
    };
    const encodedOv = encodeOverlayToggles(customOverlays);
    expect(encodedOv).toBe('cn,nj,fl,hs');
    expect(decodeOverlayToggles(encodedOv)).toEqual(customOverlays);

    const noneOv = encodeOverlayToggles({
      conedNetworks: false,
      njUtilities: false,
      floodSfha: false,
      ixpFiber: false,
      hudsonSeam: false,
    });
    expect(noneOv).toBe('none');
    expect(decodeOverlayToggles('none')).toEqual({
      conedNetworks: false,
      njUtilities: false,
      floodSfha: false,
      ixpFiber: false,
      hudsonSeam: false,
    });

    const atlasState: UrlHashState = {
      mode: 'atlas',
      theme: 'light',
      parcelId: '3007350018',
      viewMode: 'reality',
      atlasKw: 820,
      atlasCooling: 'dry_600_w45',
      atlasBattery: 'vrla_68',
      jur: 'NJ',
      utility: 'PSEG',
      verdict: 'PASS',
      search: 'Kearny',
      gate: 'G4',
      overlays: encodedOv,
      rfpId: 'RFP-01',
      cooling: 'dry_yard_1000',
      itClass: 'W45',
      battery: 'vrla_65kwh',
      tapTopology: 'downstream_2nd_ocpd',
      contract: 'non_exclusive_license',
      lienWaiverUcc1: true,
      snda: false,
      ll97Strategy: 'tier4_rec',
      ownerHasDecarbPlan: false,
      powerBilling: 'cost_reimb',
      acousticPkg: true,
      bidDays: 60,
      showOptimalDiff: false,
    };

    const hash = encodeAppStateToHash(atlasState);
    expect(hash).toContain('jur=NJ');
    expect(hash).toContain('utility=PSEG');
    expect(hash).toContain('verdict=PASS');
    expect(hash).toContain('search=Kearny');
    expect(hash).toContain('gate=G4');
    expect(hash).toContain('overlays=cn%2Cnj%2Cfl%2Chs');

    const decoded = decodeHashToAppState(hash);
    expect(decoded.jur).toBe('NJ');
    expect(decoded.utility).toBe('PSEG');
    expect(decoded.verdict).toBe('PASS');
    expect(decoded.search).toBe('Kearny');
    expect(decoded.gate).toBe('G4');
    expect(decoded.overlays).toBe('cn,nj,fl,hs');
    expect(decodeOverlayToggles(decoded.overlays)).toEqual(customOverlays);

    // Default values omit optional filter params cleanly (and clearing parcelId omits parcel=)
    const defaultHash = encodeAppStateToHash({
      ...atlasState,
      parcelId: null,
      jur: 'ALL',
      utility: 'ALL',
      verdict: 'ALL',
      search: '',
      gate: null,
      overlays: 'ix,hs',
    });
    expect(defaultHash).not.toContain('parcel=');
    expect(defaultHash).not.toContain('jur=');
    expect(defaultHash).not.toContain('utility=');
    expect(defaultHash).not.toContain('verdict=');
    expect(defaultHash).not.toContain('search=');
    expect(defaultHash).not.toContain('gate=');
    expect(defaultHash).not.toContain('overlays=');
  });

  it('never places a passing acoustic receiver inside the jurisdiction limit ring across all 5,482 parcels and preserves 0 ft setback', () => {
    expect(allParcels).toHaveLength(5482);
    let zeroFtCount = 0;

    for (let i = 0; i < allParcels.length; i++) {
      const p = allParcels[i]!;
      const rep = underwriteParcel(p, {
        podItKw: 500,
        stack: presetsToPodStack('dry_1000_w45', 'vrla_68'),
        includeMonteCarlo: false,
      });
      const lay = computeAcousticContourLayout(rep);
      const limitRing = lay.rings.find((r) => r.isJurisdictionLimit);
      expect(limitRing).toBeDefined();

      if (p.distToResFt === 0) {
        zeroFtCount++;
        expect(lay.receiverDistFt).toBe(0);
      }

      if (lay.passes || lay.splDbaAtReceiver <= lay.broadbandLimitDba) {
        expect(lay.receiverX - lay.cx).toBeGreaterThanOrEqual(
          (limitRing?.svgRadiusPx ?? 0) - 1e-6,
        );
      }
    }

    expect(zeroFtCount).toBeGreaterThan(0);
  });

  it('keeps BidCurveLayout uncapped above 260 days when Monte Carlo tail exceeds 260d', () => {
    const nycNws = allParcels.find(
      (p) => p.jur === 'NYC' && p.conedNws && p.zoning.startsWith('M'),
    );
    expect(nycNws).toBeDefined();
    if (!nycNws) return;

    const rep = underwriteParcel(nycNws, {
      podItKw: 820,
      stack: {
        ...DEFAULT_POD_STACK,
        ups: 'liion_bess',
        upsKwh: 51.1,
        tapTopology: 'upstream_2nd_ocpd',
        assumesHost12MoIdr: false,
      },
      includeMonteCarlo: true,
    });
    expect(rep.monteCarlo).not.toBeNull();
    if (!rep.monteCarlo) return;

    expect(rep.monteCarlo.maxDays).toBeGreaterThan(260);
    const bidLay = computeBidCurveLayout(rep.monteCarlo, 75, 75);
    expect(bidLay.maxDay).toBeGreaterThan(260);
    expect(bidLay.maxDay).toBeGreaterThanOrEqual(Math.ceil(rep.monteCarlo.maxDays));
  });

  it('enforces BoxElevationLayout W45 non-crimson pipeTone at 0% derate, boxCount === 2 at 820 kW, and exact serviceKva without 250 kVA floor', () => {
    const nycParcel = allParcels.find(
      (p) => p.jur === 'NYC' && !p.sfha && p.zoning.startsWith('M'),
    );
    expect(nycParcel).toBeDefined();
    if (!nycParcel) return;

    const rep500 = underwriteParcel(nycParcel, {
      podItKw: 500,
      stack: presetsToPodStack('dry_1000_w45', 'vrla_68'),
      includeMonteCarlo: false,
    });
    expect(rep500.thermal.aug96Point.deratePct).toBeLessThan(0.05);
    const lay500 = computeBoxElevationLayout(rep500);
    expect(lay500.pipeTone).not.toBe('crimson');
    expect(lay500.boxCount).toBe(1);

    const rep820 = underwriteParcel(nycParcel, {
      podItKw: 820,
      stack: presetsToPodStack('dry_1000_w45', 'vrla_68'),
      includeMonteCarlo: false,
    });
    const lay820 = computeBoxElevationLayout(rep820);
    expect(lay820.boxCount).toBe(2);
    expect(lay820.serviceKva).toBeCloseTo(rep820.electrical.estimatedServiceKva, 4);

    // Verify zero artificial 250 kVA floor on sub-250 kVA services
    const lowServiceReport = {
      ...rep500,
      electrical: {
        ...rep500.electrical,
        estimatedServiceKva: 180,
      },
    };
    const layLow = computeBoxElevationLayout(lowServiceReport);
    expect(layLow.serviceKva).toBeCloseTo(180, 4);
  });

  it('verifies origination packet header, default 500 kW corridor attrition waterfall, CSS print layering & Hudson ISO Seam HUD', () => {
    const srcRoot = resolve(import.meta.dirname, '../../');

    // Verify generated origination packet title uses SITE ORIGINATION PACKET
    const sampleParcel = allParcels[0]!;
    const sampleReport = underwriteParcel(sampleParcel, { includeMonteCarlo: true });
    const md = buildOriginationMarkdown(sampleReport, provenance, null);
    expect(md.startsWith('# ANTEMYTH // DATUM — SITE ORIGINATION PACKET')).toBe(true);

    // Verify default 500 kW corridor attrition metrics match documented funnel figures
    const defaultEvals = evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'vrla_68');
    const wf = computeWaterfallSummary(
      defaultEvals,
      allParcels.map((_, idx) => idx),
      500,
    );
    expect(wf.naivePassCount).toBe(1188);
    expect(wf.stages.find((s) => s.id === 'G6')?.remainingCount).toBe(519);
    expect(wf.stages.find((s) => s.id === 'WARN')?.eliminatedHere).toBe(396);
    expect(wf.passCount).toBe(123);
    expect(Number(wf.paperMwEliminatedPct.toFixed(1))).toBe(89.6);

    // Verify dialog.arch-dialog lives inside @layer components and @media print forces light color-scheme
    const cssText = readFileSync(resolve(srcRoot, 'index.css'), 'utf8');
    const layerIdx = cssText.indexOf('@layer components');
    const dialogIdx = cssText.indexOf('dialog.arch-dialog');
    const printIdx = cssText.indexOf('@media print');
    expect(layerIdx).toBeGreaterThan(-1);
    expect(dialogIdx).toBeGreaterThan(layerIdx);
    expect(dialogIdx).toBeLessThan(printIdx);
    expect(cssText.slice(printIdx)).toContain('color-scheme: light !important;');

    // Verify Hudson ISO Seam HUD plate in CorridorMap.tsx keeps both NJ '$0 LL97' and NYC 'LL97' unclipped (zero truncate)
    const corridorMapSrc = readFileSync(
      resolve(srcRoot, 'components/CorridorMap.tsx'),
      'utf8',
    );
    const seamStart = corridorMapSrc.indexOf('overlays.hudsonSeam && (');
    expect(seamStart).toBeGreaterThan(-1);
    const seamEnd = corridorMapSrc.indexOf('ConEd Network Hover', seamStart);
    const seamBlock = corridorMapSrc.slice(
      seamStart,
      seamEnd > seamStart ? seamEnd : seamStart + 2400,
    );
    expect(seamBlock).toContain('HUDSON ISO SEAM');
    expect(seamBlock).toContain('PJM (NJ) ~$0.151/kWh · $0 LL97');
    expect(seamBlock).toContain('NYISO ZONE J ~$0.195/kWh · LL97');
    expect(seamBlock).not.toContain('truncate');
  });
});
