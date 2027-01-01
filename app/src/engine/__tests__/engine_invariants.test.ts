import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildParcelHeadlineProofs,
  computeWaterfallSummary,
  evaluateAtlasBatch,
  presetsToPodStack,
  type BatterySpecPreset,
  type CoolingSpecPreset,
  type PodCapacityOption,
} from '../../atlas/atlasModel';
import {
  buildLegalShieldChecklist,
  buildOriginationMarkdown,
  buildOriginationSchedule,
  buildPhysicalSiteWalkProtocol,
  computeExportScenarioSeedHex,
  PROVENANCE_JSON_RAW_BYTES,
  PROVENANCE_JSON_SHA256,
  resolveExportReport,
} from '../../atlas/exportPacket';
import {
  buildOptimalDiffArc,
  computeBidCurveLayout,
} from '../../atlas/simHelpers';
import {
  computeAcousticContourLayout,
  computeBoxElevationLayout,
} from '../../atlas/svgGeometry';
import { decodeHashToAppState, encodeAppStateToHash } from '../../atlas/urlHash';
import {
  assessFeederReliability,
  auditTariffCliffs,
  buildOptimalStackForParcel,
  CANONICAL_IXP_COORDS,
  cleanNegZero,
  computeCapexSalesTax,
  computeConEdSc9Tariff,
  computeCrtLiability,
  computeFastLl97Scalar,
  computeFastLl97Summary,
  computeLl97Exposure,
  computeMaekawaInsertionLoss,
  computeOtherNjUtilityTariff,
  computePodInstallationKva,
  computeThermalEnvelope,
  coolingTopologyToParams,
  createSeededRng,
  CUSTOMER_RFPS,
  DEFAULT_POD_STACK,
  estimateParcelService,
  evaluateAcousticCompliance,
  evaluateCanonicalGateBatch,
  evaluateFireUpsGate,
  evaluateLdEnforceability,
  evaluateLegalShield,
  evaluateLl77WaterGate,
  evaluateParcelElectrical,
  evaluateParcelThermalPhysical,
  evaluatePeakAcousticMitigation,
  evaluatePermittingClock,
  evaluateRealityFlipBatch,
  evaluateStructuralSlab,
  evaluateTargetIxpRtt,
  formatCurrency,
  formatDeratePct,
  formatDisplayComparison,
  formatSignedCurrency,
  formatSignedDeficitKw,
  formatUpsArchitecture,
  haversineKm,
  isManhattanCrtZone,
  NAIVE_BENCHMARK_WATTS_PER_SF,
  PARETO_MAX_P90_DAYS,
  POD_POWER_FACTOR,
  resolveAnnualSpaceRentUsd,
  runSimulation,
  solveParetoOptimal,
  SQRT_3,
  underwriteParcel,
  unpackParcelsDataset,
  type CoolingTopology,
  type Ll97Strategy,
  type ParcelRecord,
  type PodStackConfig,
  type ProvenanceManifest,
  type RawParcelsJson,
  type RfpSpec,
  type UpsArchitecture,
} from '../index';

const parcelsPath = resolve(import.meta.dirname, '../../../public/data/parcels.json');
const provPath = resolve(import.meta.dirname, '../../../public/data/provenance.json');
const rawJson = JSON.parse(readFileSync(parcelsPath, 'utf8')) as RawParcelsJson;
const provenance = JSON.parse(readFileSync(provPath, 'utf8')) as ProvenanceManifest;
const dataset = unpackParcelsDataset(rawJson);
const allParcels = dataset.parcels;
const parcelById = new Map(allParcels.map((p) => [p.id, p]));

describe('Cross-Mode Engine, Statutory & Property-Based Invariant Suite', () => {
  it('1. Hard-Event -> Grade F Invariant: any event hardFailure or hardBreach strictly forces Grade F across all 4 RFPs', () => {
    // Reproduce 0714_2487_1.01 + snda: false on RFP-02 (requiresSnda: true)
    const p0714 = parcelById.get('0714_2487_1.01');
    expect(p0714).toBeDefined();
    if (!p0714) return;

    const rfp2 = CUSTOMER_RFPS['RFP-02'];
    const stackNoSnda: PodStackConfig = {
      ...buildOptimalStackForParcel(rfp2, p0714, rfp2.targetLiveDays),
      snda: false,
      dualIsoFailover: true, // isolate legal SNDA breach from radial SLA gate
    };
    const simNoSnda = runSimulation(rfp2, p0714, stackNoSnda, allParcels);
    expect(simNoSnda.events[4]?.hardFailure).toBe(true);
    expect(simNoSnda.events[4]?.capexDeltaUsd).toBe(0); // zero $180k double-charge on hard failure
    expect(simNoSnda.hardBreaches.length).toBeGreaterThan(0);
    expect(simNoSnda.violatedStatutes.some((s) => s.includes('2A:50-1'))).toBe(true);
    expect(simNoSnda.grade).toBe('F');
    expect(simNoSnda.gradeLabel).toBe('CONTRACT / STATUTORY BREACH');

    // Fault-injection matrix across all 4 RFPs
    for (const rfp of Object.values(CUSTOMER_RFPS)) {
      const opt = solveParetoOptimal(rfp, allParcels);
      expect(opt).not.toBeNull();
      if (!opt) continue;
      const winnerParcel = parcelById.get(opt.parcelId)!;
      const baseStack = buildOptimalStackForParcel(rfp, winnerParcel, rfp.targetLiveDays);

      const faultStacks: readonly PodStackConfig[] = [
        { ...baseStack, lienWaiverUcc1: false },
        { ...baseStack, powerBilling: 'flat_markup' },
        { ...baseStack, fwsGlycolPct: 25 },
        ...(rfp.requiresSnda ? [{ ...baseStack, snda: false }] : []),
        ...(winnerParcel.jur === 'NYC'
          ? [
              { ...baseStack, ups: 'liion_bess' as const, upsKwh: 51.1 },
              { ...baseStack, cooling: 'evap_tower' as const },
            ]
          : []),
      ];

      for (const bad of faultStacks) {
        const res = runSimulation(rfp, winnerParcel, bad, allParcels, opt);
        const anyHardEvent = res.events.some((e) => e.hardFailure);
        expect(anyHardEvent || res.hardBreaches.length > 0).toBe(true);
        expect(res.grade).toBe('F');
        expect(res.gradeLabel).toBe('CONTRACT / STATUTORY BREACH');
      }

      // Low economic yield with ZERO contract/statutory breaches -> Grade C ('MARGIN ERODED / LOW YIELD'), NEVER Grade F or A+!
      // Explicitly test BOTH near-zero negative net margins (-$0.25/kW-mo and -$12.50/kW-mo) AND deep negative margins
      const winSimBase = runSimulation(rfp, winnerParcel, opt.stack, allParcels, opt);
      expect(winSimBase.netMargin5YrKwMo).toBeGreaterThan(0);
      const baseRent = resolveAnnualSpaceRentUsd(winnerParcel, rfp.podItKw, opt.stack);
      for (const targetNegativeMargin of [-0.25, -12.5, -60.0]) {
        const deltaMargin = winSimBase.netMargin5YrKwMo - targetNegativeMargin;
        const neededRent = Math.round(baseRent + deltaMargin * 12 * rfp.podItKw);
        const erodedSim = runSimulation(
          rfp,
          winnerParcel,
          { ...opt.stack, baseRentUsdYr: neededRent },
          allParcels,
          opt,
        );
        expect(erodedSim.hardBreaches).toHaveLength(0);
        expect(erodedSim.events.some((e) => e.hardFailure)).toBe(false);
        expect(erodedSim.netMargin5YrKwMo).toBeLessThan(0);
        expect(erodedSim.grade).toBe('C');
        expect(erodedSim.gradeLabel).toBe('MARGIN ERODED / LOW YIELD');
      }
    }
  });

  it('2. Customer SLA Gate: single-site radial 99.9% fails 99.95% RFPs (RFP-01/02/04) unless dualIsoFailover=true; ConEd UG wins 01/02/04 & NJ wins 03', () => {
    const njClean = allParcels.find(
      (p) => p.jur === 'NJ' && p.utility === 'PSEG' && !p.sfha && p.dist60HudKm < 12 && p.bldgSf >= 60000,
    );
    expect(njClean).toBeDefined();
    if (!njClean) return;

    for (const rfpId of ['RFP-01', 'RFP-02', 'RFP-04'] as const) {
      const rfp = CUSTOMER_RFPS[rfpId];
      expect(rfp.requiredSlaPct).toBe(99.95);

      // Single-site NJ radial (99.90%) fails 99.95% SLA with Grade F
      const singleSiteStack = buildOptimalStackForParcel(rfp, njClean, rfp.targetLiveDays);
      const simFail = runSimulation(rfp, njClean, singleSiteStack, allParcels);
      expect(simFail.grade).toBe('F');
      expect(simFail.hardBreaches.some((b) => b.includes('radial feeder ceiling'))).toBe(true);

      // Enabling dualIsoFailover clears the SLA breach
      const dualIsoSim = runSimulation(
        rfp,
        njClean,
        { ...singleSiteStack, dualIsoFailover: true },
        allParcels,
      );
      expect(dualIsoSim.hardBreaches.some((b) => b.includes('radial feeder ceiling'))).toBe(false);

      // Single-site Pareto winner for RFP-01, RFP-02, RFP-04 is a ConEd Underground Network NYC parcel at A+/A
      const winner = solveParetoOptimal(rfp, allParcels);
      expect(winner).not.toBeNull();
      if (winner) {
        const winParcel = parcelById.get(winner.parcelId)!;
        expect(winParcel.jur).toBe('NYC');
        expect(winParcel.conedNet).not.toBeNull();
        expect(winParcel.submarket).not.toBe('SI');
        const winSim = runSimulation(rfp, winParcel, winner.stack, allParcels, winner);
        expect(['A+', 'A']).toContain(winSim.grade);
      }
    }

    // RFP-03 (99.9% SLA, $0.175/kWh cap, 820 kW 2-box) is won by Northern NJ PJM at A+/A
    const rfp3 = CUSTOMER_RFPS['RFP-03'];
    const win3 = solveParetoOptimal(rfp3, allParcels);
    expect(win3).not.toBeNull();
    expect(win3?.jur).toBe('NJ');
  });

  it('3. Late-Bid Anti-Gaming Gate & Truck Rent-A-Center 30-Day LD Cap', () => {
    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const opt1 = solveParetoOptimal(rfp1, allParcels)!;
    const winParcel = parcelById.get(opt1.parcelId)!;

    // Bidding 240 days on a 60-day RFP returns Grade F (cannot game slippage to 0!)
    const gamedSim = runSimulation(
      rfp1,
      winParcel,
      { ...opt1.stack, bidDays: 240 },
      allParcels,
      opt1,
    );
    expect(gamedSim.grade).toBe('F');
    expect(
      gamedSim.hardBreaches.some((b) => b.includes('exceeds RFP-01 maximum guaranteed delivery window (60d)')),
    ).toBe(true);

    // Severe delay (>30d slip via Li-ion +180d in NYC) caps totalLdUsd at 30 * ldPerDayUsd via evaluateLdEnforceability
    const severeSlipSim = runSimulation(
      rfp1,
      winParcel,
      { ...opt1.stack, ups: 'liion_bess', upsKwh: 51.1 },
      allParcels,
      opt1,
    );
    const ldAudit = evaluateLdEnforceability({
      ldPerDayUsd: rfp1.ldPerDayUsd,
      monthlyRecurringChargeUsd: rfp1.podItKw * rfp1.revenuePerKwMoUsd,
      capDays: 30,
    });
    expect(severeSlipSim.slippageDays).toBeGreaterThan(30);
    expect(severeSlipSim.totalLdUsd).toBe(ldAudit.maxLdCapUsd);
    expect(ldAudit.citation).toContain('41 N.Y.2d 420');
  });

  it('4. Exhaustive Optimizer Global Optimality, Permutation Invariance & Honest noFeasibleOptimum', () => {
    const reversedParcels = [...allParcels].reverse();
    const shuffledParcels = [...allParcels];
    const rng = createSeededRng('PERM-SHUFFLE-CORRIDOR');
    for (let i = shuffledParcels.length - 1; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const tmp = shuffledParcels[i]!;
      shuffledParcels[i] = shuffledParcels[j]!;
      shuffledParcels[j] = tmp;
    }

    for (const rfp of Object.values(CUSTOMER_RFPS)) {
      const t0 = performance.now();
      const winFwd = solveParetoOptimal(rfp, allParcels);
      const elapsedFwd = performance.now() - t0;
      const winRev = solveParetoOptimal(rfp, reversedParcels);
      const winShuf = solveParetoOptimal(rfp, shuffledParcels);

      expect(elapsedFwd).toBeLessThan(50);
      expect(winFwd).not.toBeNull();
      expect(winRev?.parcelId).toBe(winFwd?.parcelId);
      expect(winShuf?.parcelId).toBe(winFwd?.parcelId);
      expect(winRev?.utilityScore).toBeCloseTo(winFwd!.utilityScore, 12);
      expect(winShuf?.utilityScore).toBeCloseTo(winFwd!.utilityScore, 12);

      // True Independent Discrete-Stack Brute-Force Oracle across ALL 5,482 parcels,
      // discrete equipment/strategy configurations (cooling x LL97 strategy x acousticPkg x UPS),
      // AND ALL compliant integer bidDays — completely independent of buildOptimalStackForParcel!
      const oracleCoolings: readonly CoolingTopology[] = [
        'dry_yard_600',
        'dry_yard_1000',
        'adiabatic_600',
        'dry_roof_1000',
        'trim_chiller_600',
        'evap_tower',
      ];
      const oracleUpsList: readonly UpsArchitecture[] = ['vrla_65kwh', 'flywheel'];
      const boxCount = rfp.boxCount ?? Math.max(1, Math.ceil(rfp.podItKw / 500));
      const envByCoolingNyc = new Map(
        oracleCoolings.map((c) => [
          c,
          computeThermalEnvelope({
            podItKw: rfp.podItKw,
            boxCount,
            cooling: c,
            itClass: 'W45',
            fwsGlycolPct: 40,
            jur: 'NYC',
          }),
        ]),
      );
      const envByCoolingNj = new Map(
        oracleCoolings.map((c) => [
          c,
          computeThermalEnvelope({
            podItKw: rfp.podItKw,
            boxCount,
            cooling: c,
            itClass: 'W45',
            fwsGlycolPct: 40,
            jur: 'NJ',
          }),
        ]),
      );

      let maxBruteUtility = Number.NEGATIVE_INFINITY;
      let sampleInfeasibleChecked = 0;
      let fullBidSweepsChecked = 0;

      for (let i = 0; i < allParcels.length; i++) {
        const p = allParcels[i]!;
        const obvInfeasible =
          !assessFeederReliability(p, rfp.requiredSlaPct).meetsRequestedSlaSingleSite ||
          (p.sfha &&
            (rfp.requiresZoneX || p.floodZone === 'VE' || (p.bfeFt ?? 9) + 2 > 14)) ||
          evaluateTargetIxpRtt(p, rfp.targetIxpIds).routedL3RttMs > rfp.maxLatencyMs;
        if (obvInfeasible) {
          if (sampleInfeasibleChecked < 12) {
            sampleInfeasibleChecked++;
            const infSim = runSimulation(
              rfp,
              p,
              buildOptimalStackForParcel(rfp, p, rfp.targetLiveDays),
              [],
              null,
            );
            expect(infSim.hardBreaches.length).toBeGreaterThan(0);
            expect(infSim.grade).toBe('F');
          }
          continue;
        }

        const estLt = estimateParcelService(p);
        const necCommLt = 1.25 * (estLt.hostPeakKw / 0.9);
        const maxSpareLt = Math.max(
          0,
          ((estLt.serviceKva - necCommLt) / 1.25) * POD_POWER_FACTOR,
        );
        const maxContLt = (estLt.serviceKva / 1.25) * POD_POWER_FACTOR;

        const estHt = estimateParcelService(p, { isHighTension: true });
        const necCommHt = 1.25 * (estHt.hostPeakKw / 0.9);
        const maxSpareHt = Math.max(
          0,
          ((estHt.serviceKva - necCommHt) / 1.25) * POD_POWER_FACTOR,
        );
        const maxContHt = (estHt.serviceKva / 1.25) * POD_POWER_FACTOR;

        const isCoveredNyc = p.jur === 'NYC' && (p.bldgSf > 25000 || p.sameLotGsf > 50000);
        const ll97Opts: readonly Ll97Strategy[] =
          isCoveredNyc || i % 29 === 0
            ? ['tier4_rec', 'antemyth_indemnity', 'unshielded']
            : ['tier4_rec'];

        for (const isHighTension of [false, true] as const) {
          const est = isHighTension ? estHt : estLt;
          const maxSpareKw = isHighTension ? maxSpareHt : maxSpareLt;
          const maxContKw = isHighTension ? maxContHt : maxContLt;

          for (const cooling of oracleCoolings) {
            if (p.jur === 'NYC' && cooling === 'evap_tower') continue;
            const env =
              p.jur === 'NYC' ? envByCoolingNyc.get(cooling)! : envByCoolingNj.get(cooling)!;
            if (env.aug96Point.deratePct > 25) continue;
            const peakWallKw = env.envelopePeakFacilityKw;
            if (
              (est.nominalVoltageV === 208 && peakWallKw > 300) ||
              peakWallKw > maxSpareKw ||
              peakWallKw > maxContKw
            ) {
              continue;
            }

            for (const ll97Strategy of ll97Opts) {
              for (const acousticPkg of [false, true] as const) {
                for (const ups of oracleUpsList) {
                  const candidateStack: PodStackConfig = {
                    cooling,
                    itClass: 'W45',
                    fwsGlycolPct: 40,
                    ups,
                    occupancy: 'non_exclusive_license',
                    tapTopology: 'downstream_2nd_ocpd',
                    lienWaiverUcc1: true,
                    snda: true,
                    ll97Strategy,
                    powerBilling: 'cost_reimb',
                    bidDays: rfp.targetLiveDays,
                    acousticPkg,
                    ownerHasDecarbPlan: false,
                    hostHasRiderJBIR: false,
                    isHighTension,
                    floorLevel: 0,
                    assumesHost12MoIdr: true,
                    dualIsoFailover: false,
                  };
                  const simAtTarget = runSimulation(rfp, p, candidateStack, [], null);
                  if (
                    simAtTarget.hardBreaches.length > 0 ||
                    simAtTarget.events.some((e) => e.hardFailure)
                  ) {
                    continue;
                  }

                  const minCompliantBid = Math.max(
                    30,
                    Math.ceil(simAtTarget.actualLiveDays) - 30,
                  );
                  if (fullBidSweepsChecked < 8 && minCompliantBid > 30) {
                    const tooAggressive = runSimulation(
                      rfp,
                      p,
                      { ...candidateStack, bidDays: minCompliantBid - 1 },
                      [],
                      null,
                    );
                    expect(tooAggressive.grade).toBe('F');
                  }

                  // Exact zero-breach upper bound across all integer bids b in [minCompliantBid, targetLiveDays]:
                  // at targetLiveDays, earlyBonus === 0 if slip > 0, or 0 if b === targetLiveDays.
                  const targetSlip = Math.max(0, simAtTarget.actualLiveDays - rfp.targetLiveDays);
                  const targetLdKwMo =
                    (Math.min(targetSlip, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
                  const baseMarginBeforeBid = simAtTarget.netMargin5YrKwMo + targetLdKwMo;
                  const headroomRatio = maxSpareKw / Math.max(1, peakWallKw);
                  const normHead = Math.min(1, Math.max(0, headroomRatio - 1.0));
                  let upperBoundU = -1;
                  for (let b = minCompliantBid; b <= rfp.targetLiveDays; b++) {
                    const slipB = Math.max(0, simAtTarget.actualLiveDays - b);
                    const bonusB =
                      slipB === 0 ? Math.min(15, Math.max(0, rfp.targetLiveDays - b)) * 0.6 : 0;
                    const ldB = (Math.min(slipB, 30) * rfp.ldPerDayUsd) / (60 * rfp.podItKw);
                    const marginB = baseMarginBeforeBid + bonusB - ldB;
                    const uZeroBreach =
                      0.55 * Math.min(1, Math.max(0, (marginB + 60) / 140)) +
                      0.3 * Math.min(1, Math.max(0, 1 - slipB / 35)) +
                      0.15 * normHead;
                    if (uZeroBreach > upperBoundU) upperBoundU = uZeroBreach;
                  }

                  if (simAtTarget.utilityScore > maxBruteUtility) {
                    maxBruteUtility = simAtTarget.utilityScore;
                  }
                  if (
                    fullBidSweepsChecked < 16 ||
                    upperBoundU >= maxBruteUtility - 1e-6 ||
                    p.id === '2009_516_1.02' ||
                    p.id === '2004_837_48' ||
                    p.id === '0707_1402_2'
                  ) {
                    fullBidSweepsChecked++;
                    for (let b = minCompliantBid; b <= rfp.targetLiveDays; b++) {
                      const simAtBid =
                        b === rfp.targetLiveDays
                          ? simAtTarget
                          : runSimulation(rfp, p, { ...candidateStack, bidDays: b }, [], null);
                      if (
                        simAtBid.hardBreaches.length === 0 &&
                        !simAtBid.events.some((e) => e.hardFailure)
                      ) {
                        if (simAtBid.netMargin5YrKwMo < 0) {
                          expect(simAtBid.grade).toBe('C');
                        }
                        if (simAtBid.utilityScore > maxBruteUtility) {
                          maxBruteUtility = simAtBid.utilityScore;
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      expect(winFwd!.utilityScore).toBeGreaterThanOrEqual(maxBruteUtility - 1e-9);

      if (rfp.id === 'RFP-03') {
        const p2009 = parcelById.get('2009_516_1.02')!;
        const p2004 = parcelById.get('2004_837_48')!;
        const sim2004Legacy = runSimulation(
          rfp,
          p2004,
          buildOptimalStackForParcel(rfp, p2004, 52),
          [],
          null,
        );
        const sim2009Custom = runSimulation(
          rfp,
          p2009,
          {
            ...buildOptimalStackForParcel(rfp, p2009, 52),
            cooling: 'dry_yard_600',
            acousticPkg: false,
            bidDays: 52,
          },
          [],
          winFwd,
        );
        expect(sim2009Custom.grade).toBe('A+');
        expect(sim2009Custom.hardBreaches).toHaveLength(0);
        expect(sim2009Custom.utilityScore).toBeGreaterThan(sim2004Legacy.utilityScore);
        expect(winFwd!.utilityScore).toBeGreaterThanOrEqual(sim2009Custom.utilityScore - 1e-9);
      }
    }

    // Impossible RFP (maxLatencyMs: 0.01) -> winner === null, noFeasibleOptimum === true, paretoEfficiencyPct === null
    const impossibleRfp: RfpSpec = {
      ...CUSTOMER_RFPS['RFP-01'],
      maxLatencyMs: 0.01,
    };
    const impWin = solveParetoOptimal(impossibleRfp, allParcels);
    expect(impWin).toBeNull();
    const sampleParcel = allParcels[0]!;
    const impSim = runSimulation(
      impossibleRfp,
      sampleParcel,
      buildOptimalStackForParcel(impossibleRfp, sampleParcel, 60),
      allParcels,
    );
    expect(impSim.optimalCandidate).toBeNull();
    expect(impSim.noFeasibleOptimum).toBe(true);
    expect(impSim.paretoEfficiencyPct).toBeNull();
    expect(impSim.grade).toBe('F');
  }, 45_000);

  it('5. Cross-Mode Schedule Identity, Space-Rent Partial Derivative & Penny-Exact Tariff Reconciliation', () => {
    const rfp3 = CUSTOMER_RFPS['RFP-03'];
    const njParcel = parcelById.get('0714_2487_1.01')!;
    const nycParcel = allParcels.find((p) => p.jur === 'NYC' && p.kwhProv !== 'MET')!;

    // Cross-mode MC bit-identity for both assumesHost12MoIdr=false (+35d) and assumesHost12MoIdr=true (0d)
    for (const p of [njParcel, nycParcel]) {
      for (const assumesIdr of [false, true]) {
        const stack: PodStackConfig = {
          ...DEFAULT_POD_STACK,
          bidDays: rfp3.targetLiveDays,
          assumesHost12MoIdr: assumesIdr,
        };
        const uw = underwriteParcel(p, {
          podItKw: rfp3.podItKw,
          loadFactor: rfp3.loadFactor,
          stack,
          includeMonteCarlo: true,
        });
        const sim = runSimulation(rfp3, p, stack, [], null);

        expect(uw.monteCarlo).not.toBeNull();
        expect(uw.monteCarlo!.components.necLoadStudyDays).toBe(assumesIdr ? 0 : 35);
        expect(sim.monteCarlo.components.necLoadStudyDays).toBe(assumesIdr ? 0 : 35);
        expect(sim.monteCarlo.p50Days).toBe(uw.monteCarlo!.p50Days);
        expect(sim.monteCarlo.p90Days).toBe(uw.monteCarlo!.p90Days);
        expect(sim.monteCarlo.p99Days).toBe(uw.monteCarlo!.p99Days);
        expect(sim.monteCarlo.breachProbAtBid).toBe(uw.monteCarlo!.breachProbAtBid);
      }
    }

    // Exact partial derivative d(M5)/d(R_annual) = -1 / (12 * P_IT) across $255,840 -> $1,000,000
    const sLow = { ...buildOptimalStackForParcel(rfp3, njParcel, 65), baseRentUsdYr: 255_840 };
    const sHigh = { ...buildOptimalStackForParcel(rfp3, njParcel, 65), baseRentUsdYr: 1_000_000 };
    const simLow = runSimulation(rfp3, njParcel, sLow, [], null);
    const simHigh = runSimulation(rfp3, njParcel, sHigh, [], null);
    const slope = (simHigh.netMargin5YrKwMo - simLow.netMargin5YrKwMo) / (1_000_000 - 255_840);
    const expectedSlope = -1 / (12 * rfp3.podItKw);
    expect(Math.abs(slope - expectedSlope)).toBeLessThan(1e-9);

    // Penny-exact annual electricity reconciliation across all 5 utility codes and W32 trim chiller
    const utilities = ['CONED', 'PSEG', 'RECO', 'JCPL', 'MUNI'] as const;
    for (const util of utilities) {
      const p = allParcels.find((x) => x.utility === util)!;
      for (const cooling of ['dry_yard_1000', 'trim_chiller_600'] as const) {
        const itClass = cooling === 'trim_chiller_600' ? 'W32' : 'W45';
        const stack: PodStackConfig = { ...DEFAULT_POD_STACK, cooling, itClass };
        const rep = underwriteParcel(p, { podItKw: 450, loadFactor: 0.9, stack });
        const sched = buildOriginationSchedule(rep, null, 2027);
        expect(Math.abs(rep.electrical.tariff.annualCostUsd - sched.rows[0]!.utilityEnergyUsd)).toBeLessThan(0.01);

        const rfp4 = CUSTOMER_RFPS['RFP-04'];
        const sim = runSimulation(rfp4, p, { ...stack, bidDays: 55 }, [], null);
        const schedSim = buildOriginationSchedule(rep, sim, 2027);
        const annualKwh = rfp4.podItKw * rep.thermal.annualMeanPue * 8760 * rfp4.loadFactor;
        expect(Math.abs(sim.allInPowerUsdKwh * annualKwh - schedSim.rows[0]!.utilityEnergyUsd)).toBeLessThan(0.01);
      }
    }
  });

  it('6. 2-Box Replication & GPU Capital Recovery', () => {
    const rfp3 = CUSTOMER_RFPS['RFP-03'];
    expect(rfp3.podItKw).toBe(820);
    expect(rfp3.boxCount).toBe(2);

    // 140 sq ft warehouse LL97 cap delta = +2.737 tCO2e (2x single-box 1.3685 tCO2e)
    const ll97TwoBox = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 100_000,
      sameLotTotalGsf: 100_000,
      espmCategory: 'NonRefrigeratedWarehouse',
      boxWallKw: 875,
      loadFactor: 0.9,
      boxFootprintSf: 140,
    });
    expect(ll97TwoBox.netCapAdded2024).toBeCloseTo(2.737, 3);

    // Mode 1 & Mode 2 820 kW 2-box check on NJ UEZ parcel
    const njUezParcel = allParcels.find((p) => p.jur === 'NJ' && p.njUezFlag && !p.sfha)!;
    const repNj = underwriteParcel(njUezParcel, { podItKw: 820, loadFactor: 0.9 });
    expect(repNj.boxCount).toBe(2);
    expect(repNj.capexTax.gpuCapexUsd).toBe(6_000_000);
    expect(repNj.capexTax.uezReliefUsd).toBe(6625); // capped at $6,625 per entity, never doubled!
    expect(repNj.thermal.aug96Point.auxKw).toBeCloseTo(3.0, 6);
    expect(repNj.thermal.structural.podEnclosurePsf).toBeCloseTo(257.5, 1);
    expect(repNj.thermal.structural.integratedSkidPsf).toBeCloseTo(457.5, 1);

    const sim3 = runSimulation(
      rfp3,
      njUezParcel,
      buildOptimalStackForParcel(rfp3, njUezParcel, 65),
      [],
      null,
    );
    expect(sim3.gpuAmortizationKwMo).toBeCloseTo(6_000_000 / (60 * 820), 4);
    expect(sim3.netMargin5YrKwMo).toBeCloseTo(
      sim3.infraContributionMarginKwMo - sim3.gpuAmortizationKwMo,
      9,
    );

    // 2-box NYC VRLA via BOTH presetsToPodStack('dry_1000_w45', 'vrla_68') AND explicit per-pod upsKwh=66.8 -> 133.6 kWh > 70 kWh WARN (+14d)
    const pNyc2Box = parcelById.get('2049530056')!;
    const presetStack = presetsToPodStack('dry_1000_w45', 'vrla_68');
    expect(presetStack.upsKwh).toBeUndefined();
    const repPreset2Box = underwriteParcel(pNyc2Box, { podItKw: 820, stack: presetStack });
    expect(repPreset2Box.thermal.fireUps.upsUnits).toBe(2);
    expect(repPreset2Box.thermal.fireUps.upsKwh).toBeCloseTo(133.6, 1);
    expect(repPreset2Box.thermal.fireUps.status).toBe('WARN');
    expect(repPreset2Box.thermal.fireUps.scheduleDaysAdded).toBe(14);
    expect(repPreset2Box.gates[1].status).toBe('WARN');

    const repExplicit668 = underwriteParcel(pNyc2Box, {
      podItKw: 820,
      stack: { ...DEFAULT_POD_STACK, ups: 'vrla_65kwh', upsKwh: 66.8 },
    });
    expect(repExplicit668.thermal.fireUps.upsKwh).toBeCloseTo(133.6, 1);
    expect(repExplicit668.thermal.fireUps.status).toBe('WARN');

    // Single-box upsKwh=80 (>70 kWh threshold) emits direction-correct "80.0 kWh > 70.0 kWh", never "<= 70.0 kWh"
    const nyc80Fire = evaluateFireUpsGate({ jur: 'NYC', ups: 'vrla_65kwh', upsKwh: 80, boxCount: 1 });
    expect(nyc80Fire.status).toBe('WARN');
    expect(nyc80Fire.proof.substitutedInputs).toContain('80.0 kWh > 70.0 kWh');
    expect(nyc80Fire.proof.substitutedInputs).not.toContain('<= 70.0 kWh');

    // RFP-03 trapSummary dynamically computes exact operating & 125% feeder kVA (923.0 / 1,153.8 NYC; 944.6 / 1,180.7 NJ)
    expect(rfp3.trapSummary).toContain('923.0 / 1,153.8 kVA');
    expect(rfp3.trapSummary).toContain('944.6 / 1,180.7 kVA');
    expect(rfp3.trapSummary).not.toContain('922 / 1,152');
  });

  it('7. Coupled Peak Breaker Envelope, DOB Switch Cap & Signed NEC Deficit', () => {
    // 600 kW W45 dry cooler @ 500 kW IT captures ~94.7°F pre-throttle pinch onset (>= 552.5 kW vs ~493 kW @ 96°F)
    const env600 = computeThermalEnvelope({
      podItKw: 500,
      cooling: 'dry_yard_600',
      itClass: 'W45',
      fwsGlycolPct: 40,
      jur: 'NYC',
    });
    expect(env600.aug96Point.totalFacilityKw).toBeLessThan(500);
    expect(env600.pinchOnsetPoint.totalFacilityKw).toBeGreaterThanOrEqual(552.5);
    expect(env600.envelopePeakFacilityKw).toBeGreaterThanOrEqual(552.5);

    // 1,000 kW W45 dry cooler @ 500 kW IT captures pinch/102.4°F-103.8°F peak (~562.7 kW > 541 kW @ 96°F)
    const env1000Nj = computeThermalEnvelope({
      podItKw: 500,
      cooling: 'dry_yard_1000',
      itClass: 'W45',
      fwsGlycolPct: 40,
      jur: 'NJ',
    });
    expect(env1000Nj.envelopePeakFacilityKw).toBeGreaterThan(env1000Nj.aug96Point.totalFacilityKw + 15);
    expect(env1000Nj.envelopePeakFacilityKw).toBeGreaterThanOrEqual(562.0);

    // Parcel 2052930001 (dobFloorKva = 18,680) obeys UL 891 <=4,000A secondary 460V switchboard cap in BOTH LT and HT modes!
    const p2052 = parcelById.get('2052930001')!;
    for (const isHt of [false, true]) {
      const est2052 = estimateParcelService(p2052, { isHighTension: isHt });
      expect(est2052.mainAmps).toBeLessThanOrEqual(4000);
      expect(est2052.serviceKva).toBeCloseTo(
        (SQRT_3 * est2052.nominalVoltageV * est2052.mainAmps) / 1000,
        6,
      );
      expect(est2052.serviceKva).toBeLessThan(3200);
      expect(est2052.dobFilingKvaDiscrepancyNote).toContain('18680 kVA');
    }
    const rep2052 = underwriteParcel(p2052, { podItKw: 500 });
    expect(rep2052.realitySpareKw).toBeLessThan(2000); // never bogus 13,449 kW!

    // "Non-Refrigerated Warehouse" (e.g. 1017390033) must NEVER match refrigerated 4.8 W/sf intensity!
    const p1017 = parcelById.get('1017390033')!;
    expect(p1017.espmType).toBe('Non-Refrigerated Warehouse');
    const elec1017 = evaluateParcelElectrical(p1017, { podWallKw: 400, loadFactor: 0.9 });
    expect(elec1017.hostPeakKw).toBeCloseTo((p1017.bldgSf * 1.208) / 1000, 4);
    expect(elec1017.hostPeakKw).toBeLessThan(70); // ~58.11 kW, NEVER 230.91 kW!

    // Algebraic consistency sqrt(3)*V*I/1000 === serviceKva across ALL 5,482 parcels + signed NEC deficit on overloaded sites
    let overloadedCount = 0;
    for (const p of allParcels) {
      const est = estimateParcelService(p);
      expect(est.serviceKva).toBeCloseTo((SQRT_3 * est.nominalVoltageV * est.mainAmps) / 1000, 6);
      const elec = evaluateParcelElectrical(p, { podWallKw: 500, loadFactor: 0.9 });
      if (elec.headroom.necCommittedKva > est.serviceKva + 0.1) {
        overloadedCount++;
        expect(elec.headroom.signedRemainingBusKva).toBeLessThan(0);
        expect(elec.headroom.signedLegalSpareKw).toBeLessThan(0);
        expect(elec.headroom.remainingBusKva).toBe(0);
        expect(elec.headroom.maxLegalPodKw).toBe(0);
      }
    }
    expect(overloadedCount).toBeGreaterThanOrEqual(35);
    expect(POD_POWER_FACTOR).toBe(0.98);
  });

  it('8. Statutory, Acoustic, Maekawa Sightline, Target-IXP Haversine & Tariff Routing Accuracy', () => {
    // (a) 1 RCNY § 103-14 mixed-period zero-overage guard (inc2024 === 0 && inc2030 > 0) + antemyth_indemnity (0 RECs -> never FAIL!)
    const mixedPeriodDecarb = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 200_000,
      sameLotTotalGsf: 200_000,
      espmCategory: 'Manufacturing',
      baselineTco2e: 50,
      ownerHasDecarbPlan: true,
      boxWallKw: 440,
      loadFactor: 0.9,
      strategy: 'tier4_rec',
    });
    expect(mixedPeriodDecarb.incrementalOverage2024Tco2e).toBe(0);
    expect(mixedPeriodDecarb.incrementalOverage2030Tco2e).toBeGreaterThan(0);
    expect(mixedPeriodDecarb.recBlockedByDecarbPlan).toBe(false);
    expect(mixedPeriodDecarb.gateStatus).toBe('WARN');
    expect(mixedPeriodDecarb.effectiveAnnualCost2024Usd).toBe(0);
    expect(mixedPeriodDecarb.effectiveAnnualCost2030Usd).toBeGreaterThan(0);

    const zeroBothPeriodsDecarb = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 400_000,
      sameLotTotalGsf: 400_000,
      espmCategory: 'Manufacturing',
      baselineTco2e: 20,
      ownerHasDecarbPlan: true,
      boxWallKw: 350,
      loadFactor: 0.9,
      strategy: 'tier4_rec',
    });
    expect(zeroBothPeriodsDecarb.incrementalOverage2024Tco2e).toBe(0);
    expect(zeroBothPeriodsDecarb.incrementalOverage2030Tco2e).toBe(0);
    expect(zeroBothPeriodsDecarb.recBlockedByDecarbPlan).toBe(false);
    expect(zeroBothPeriodsDecarb.gateStatus).toBe('PASS');
    expect(zeroBothPeriodsDecarb.effectiveAnnualCost2024Usd).toBe(0);
    expect(zeroBothPeriodsDecarb.effectiveAnnualCost2030Usd).toBe(0);

    const indemnityDecarb = computeLl97Exposure({
      jur: 'NYC',
      buildingGsf: 60_000,
      sameLotTotalGsf: 60_000,
      espmCategory: 'NonRefrigeratedWarehouse',
      ownerHasDecarbPlan: true,
      boxWallKw: 500,
      loadFactor: 0.9,
      strategy: 'antemyth_indemnity',
    });
    expect(indemnityDecarb.incrementalOverage2024Tco2e).toBeGreaterThan(0);
    expect(indemnityDecarb.recBlockedByDecarbPlan).toBe(false);
    expect(indemnityDecarb.gateStatus).toBe('WARN');
    expect(indemnityDecarb.effectiveAnnualCost2024Usd).toBeCloseTo(
      indemnityDecarb.incrementalOverage2024Tco2e * 268,
      2,
    );

    // (b) 1 RCNY § 4000-01 Trigger 2 cumulative crossing on <1,000 kVA service + RFP-03 1,152 kVA feeder rating
    const cumCross = evaluatePermittingClock({
      jur: 'NYC',
      podKva: 480,
      hostServiceKva: 956,
      existingLoadKva: 560,
      tapTopology: 'downstream_2nd_ocpd',
    });
    expect(cumCross.triggersDobEpr).toBe(true);

    const env820 = computeThermalEnvelope({
      podItKw: 820,
      cooling: 'dry_yard_1000',
      itClass: 'W45',
      fwsGlycolPct: 40,
      jur: 'NYC',
    });
    const feederKva820 = computePodInstallationKva(env820.envelopePeakFacilityKw);
    expect(feederKva820).toBeGreaterThanOrEqual(1100); // ~1,152 kVA >= 1,000 kVA

    // (c) NYC § 24-232 (53 dB) vs ZR §§ 42-413/42-414 (68 dB M1 / 69 dB M2-M3 adjoining R) & <20 dBA floor
    const acM1Adj = evaluateAcousticCompliance({
      jur: 'NYC',
      zoning: 'M1-2',
      distToResFt: 1200,
      baseLwDba: 85,
      fanSpeedRatio: 0.25,
      adjResZone: true,
      hasAcousticBarrier: true,
      hasDischargeSilencer: true,
    });
    expect(acM1Adj.octave125HzLimitDb).toBe(53);
    expect(acM1Adj.zrLotLine125HzLimitDb).toBe(68);
    expect(acM1Adj.splDbaAtReceiver).toBeLessThan(20);
    expect(acM1Adj.splDisplayFormatted).toBe('< 20.0 dBA (below ambient)');

    const acM3Adj = evaluateAcousticCompliance({
      jur: 'NYC',
      zoning: 'M3-1',
      distToResFt: 200,
      baseLwDba: 85,
      fanSpeedRatio: 0.55,
      adjResZone: true,
    });
    expect(acM3Adj.zrLotLine125HzLimitDb).toBe(69);

    // (d) Maekawa sightline geometry: source=2.5m, barrier=4.0m @ 3m, receiver=20m @ 30m -> losHeight=4.25m > 4.0m -> IL = 0!
    const maekawaOverSightline = computeMaekawaInsertionLoss({
      frequencyHz: 125,
      distTotalM: 30,
      barrierHeightM: 4.0,
      sourceHeightM: 2.5,
      receiverHeightM: 20.0,
      sourceToBarrierM: 3.0,
      resOverlooks: false,
    });
    expect(maekawaOverSightline.pathDiffM).toBe(0);
    expect(maekawaOverSightline.insertionLossDb).toBe(0);

    // (e) Target-IXP Haversine routing on 0245_420_15 (nearestIxpId=CS_NY2 @ 9.65 km, NOT in RFP-03 targetIxpIds!)
    const p0245 = parcelById.get('0245_420_15')!;
    const rttRfp3 = evaluateTargetIxpRtt(p0245, CUSTOMER_RFPS['RFP-03'].targetIxpIds);
    expect(rttRfp3.distanceKm).toBeCloseTo(10.55, 2); // EQX_NY4 10.55 km, never CS_NY2 9.65 km!
    const rttHalseyOnly = evaluateTargetIxpRtt(p0245, ['165HALSEY']);
    const exactHalseyKm = haversineKm(
      p0245.lat,
      p0245.lon,
      CANONICAL_IXP_COORDS['165HALSEY'].lat,
      CANONICAL_IXP_COORDS['165HALSEY'].lon,
    );
    expect(rttHalseyOnly.distanceKm).toBeCloseTo(exactHalseyKm, 6);
    expect(rttHalseyOnly.distanceKm).toBeGreaterThan(19.5);

    // (f) Manhattan sloped 96th St CRT zone on 1012200010 (137 W 89th St) & <=1 kWh NYC Li-ion citation
    const pW89 = parcelById.get('1012200010')!;
    expect(isManhattanCrtZone(pW89)).toBe(true);
    const sub1KwhNyc = evaluateFireUpsGate({ jur: 'NYC', ups: 'liion_bess', upsKwh: 0.8 });
    expect(sub1KwhNyc.status).toBe('PASS');
    expect(sub1KwhNyc.proof.citation).toContain('3616-07');
    expect(sub1KwhNyc.proof.citation).not.toContain('N.J.A.C.');

    // (g) Parcel-level evaluateParcelElectrical routing (Rider J 900 kW TOD, PSE&G <500 kW RSCP vs >=500 kW CIEP, billingDemandKw, Rider M > 500, zero snake_case proof.metric)
    const pConed = allParcels.find((p) => p.jur === 'NYC' && p.utility === 'CONED' && (p.peakKw ?? 999) < 100)!;
    const conedRiderJLt = evaluateParcelElectrical(pConed, {
      podWallKw: 950,
      annualWallKw: 900,
      billingDemandKw: 960,
      loadFactor: 0.9,
      hostHasRiderJBIR: true,
      isHighTension: false,
    });
    expect(conedRiderJLt.tariff.scheduleCode).toBe('SC9_R2_LT_2027');
    expect(conedRiderJLt.tariff.allInUsdKwh).toBeGreaterThan(0.16);
    expect(conedRiderJLt.tariff.proof.metric).not.toMatch(/_/);

    const conedRiderJHt = evaluateParcelElectrical(pConed, {
      podWallKw: 950,
      annualWallKw: 900,
      loadFactor: 0.9,
      hostHasRiderJBIR: true,
      isHighTension: true,
    });
    expect(conedRiderJHt.tariff.scheduleCode).toBe('SC9_R2_HT_2027');
    expect(conedRiderJHt.warnings.some((w) => w.includes('$35.23/kW HT'))).toBe(true);

    const cliffExact500 = auditTariffCliffs({
      utility: 'CONED',
      hostPeakKw: 100,
      podWallKw: 400,
    });
    expect(cliffExact500.triggers500KwHourlyCliff).toBe(false);
    expect(cliffExact500.triggersReactivePowerRule).toBe(true);
    const cliffOver500 = auditTariffCliffs({
      utility: 'CONED',
      hostPeakKw: 100.1,
      podWallKw: 400,
    });
    expect(cliffOver500.triggers500KwHourlyCliff).toBe(true);

    const pPsegSmall = allParcels.find(
      (p) => p.jur === 'NJ' && p.utility === 'PSEG' && p.bldgSf < 25000,
    )!;
    const psegSub500 = evaluateParcelElectrical(pPsegSmall, {
      podWallKw: 350,
      loadFactor: 0.9,
    });
    expect(psegSub500.hostPeakKw + 350).toBeLessThan(500);
    expect(psegSub500.tariff.scheduleCode).toBe('LPL_S_RSCP');
    expect(psegSub500.tariff.proof.metric).not.toMatch(/_/);
    const psegOver500 = evaluateParcelElectrical(pPsegSmall, {
      podWallKw: 550,
      loadFactor: 0.9,
    });
    expect(psegOver500.tariff.scheduleCode).toBe('LPL_S_CIEP');

    const westchester = computeConEdSc9Tariff({
      schedule: 'SC9_R1_WESTCHESTER_2027',
      wallKw: 500,
      loadFactor: 0.9,
    });
    expect(westchester.proof.statutoryBasis).toContain('8.375% Westchester SUT');
    expect(westchester.proof.statutoryBasis).not.toContain('8.875% NYC SUT');
    const ry1_2026 = computeConEdSc9Tariff({
      schedule: 'SC9_R1_LT_2026',
      wallKw: 500,
      loadFactor: 0.9,
    });
    expect(ry1_2026.proof.statutoryBasis).toContain('RY1 (eff. 02/01/2026)');
    expect(ry1_2026.proof.statutoryBasis).not.toContain('2027 Stmt 180');
    const otherNj = computeOtherNjUtilityTariff({ utility: 'RECO', wallKw: 500, loadFactor: 0.9 });
    expect(otherNj.proof.metric).not.toMatch(/_/);
    expect(NAIVE_BENCHMARK_WATTS_PER_SF).toBe(4.0);
  });

  it("9. Export Packet Honesty, Daniel's Law mailAddr Suppression & Output Formatting Integrity", () => {
    // Verify NJ Daniel's Law mailAddr suppression across ALL 2,526 NJ parcels in dataLoader
    for (const p of allParcels) {
      if (p.jur === 'NJ' || p.ownerProv === 'REDACTED') {
        expect(p.mailAddr).toBeNull();
      }
    }
    expect(formatDeratePct(0)).toBe('0.0%');
    expect(formatDeratePct(-0)).toBe('0.0%');
    expect(formatDeratePct(0.02)).toBe('0.0%');

    const pAcFail = parcelById.get('2038280077')!; // Bronx parcel with distToResFt = 0 -> acoustic FAIL on dry_yard_600
    const pW89 = parcelById.get('1012200010')!;
    const pPseg = allParcels.find((p) => p.jur === 'NJ' && p.utility === 'PSEG')!;
    const pReco = allParcels.find((p) => p.jur === 'NJ' && p.utility === 'RECO')!;
    const pJcpl = allParcels.find((p) => p.jur === 'NJ' && p.utility === 'JCPL')!;
    const pMuni = allParcels.find((p) => p.jur === 'NJ' && p.utility === 'MUNI')!;

    // Failing acoustic check on 2038280077 (with dry_yard_600, acousticPkg: false -> >42 dBA FAIL!)
    const failAcRep = underwriteParcel(pAcFail, {
      podItKw: 500,
      stack: { ...DEFAULT_POD_STACK, cooling: 'dry_yard_600', acousticPkg: false },
    });
    expect(failAcRep.thermal.acoustic.passesBroadband).toBe(false);
    const failWalk = buildPhysicalSiteWalkProtocol(failAcRep);
    expect(failWalk[3]?.modelledStatus).toBe('FAIL');
    expect(failWalk[3]?.modelledSummary).toContain('> 42.0 dBA');
    expect(failWalk[3]?.passCriterion).not.toContain('<= 42.0 dBA');

    // Manhattan CRT check on 1012200010
    const w89Rep = underwriteParcel(pW89, { podItKw: 500 });
    expect(w89Rep.crt.annualCrtUsd).toBeGreaterThan(10_000);
    const w89Legal = buildLegalShieldChecklist(w89Rep);
    expect(w89Legal.find((i) => i.id === 'LS-05')?.status).toBe('REQUIRED PRE-CLOSE');

    const forbiddenSubstrings = [
      '| 2024 |',
      '[PASS: Confirmed',
      'Confirmed NEC 220.87',
      'Verified 460V/480V',
      'Executed Landlord Lien Waiver',
      'Tri-party SNDA executed',
      'vrla_65kwh',
      'dry_yard_',
      'adiabatic_600',
      'trim_chiller_600',
      'evap_tower',
      'tier4_rec',
      'antemyth_indemnity',
      'FINRA_SEC',
      'NYDFS_500',
      'GDPR_CLOUD_ACT',
      'EU_AI_ACT',
      'upstream_2nd_ocpd',
      'downstream_2nd_ocpd',
      'cost_reimb',
      'flat_markup',
      'non_exclusive_license',
      'COVERED_ARTICLE_320',
      'EXEMPT_NJ',
      'EXEMPT_NYC_SMALL',
      'NYISO_J',
      'PJM_PS',
      'PAMS_PIN',
      '-0.0%',
    ];

    const testCases: readonly { readonly parcel: ParcelRecord; readonly sim: ReturnType<typeof runSimulation> | null }[] = [
      {
        parcel: pAcFail,
        sim: runSimulation(
          CUSTOMER_RFPS['RFP-01'],
          pAcFail,
          { ...DEFAULT_POD_STACK, cooling: 'dry_yard_600', acousticPkg: false, bidDays: 60 },
          [],
          null,
        ),
      },
      {
        parcel: pW89,
        sim: runSimulation(
          CUSTOMER_RFPS['RFP-04'],
          pW89,
          buildOptimalStackForParcel(CUSTOMER_RFPS['RFP-04'], pW89, 55),
          [],
          null,
        ),
      },
      { parcel: pPseg, sim: null },
      { parcel: pReco, sim: null },
      { parcel: pJcpl, sim: null },
      { parcel: pMuni, sim: null },
    ];

    for (const tc of testCases) {
      const rep = tc.parcel.id === pAcFail.id ? failAcRep : underwriteParcel(tc.parcel, { podItKw: 500 });
      const md = buildOriginationMarkdown(rep, provenance, tc.sim);

      expect(md).toContain('| 2027 | 2024–2029 |');
      expect(md).toContain('| 2036 | 2035–2039 [MOD Floor] |');
      // All 6 static artifact SHA-256 hashes stamped in Section 7
      expect(md).toContain('parcels.json');
      expect(md).toContain('coned-networks.geojson');
      expect(md).toContain('nj-utilities.geojson');
      expect(md).toContain('hubs-and-benchmarks.json');
      expect(md).toContain('corridor-wireframe.geojson');
      expect(md).toContain('provenance.json');

      for (const bad of forbiddenSubstrings) {
        expect(md).not.toContain(bad);
      }

      // No HIPAA mention when active RFP does not include HIPAA (RFP-01 FINRA_SEC, RFP-04, or Mode 1)
      expect(md).not.toContain('HIPAA');

      // Zero PSE&G citations on RECO, JCPL, or MUNI parcels!
      if (tc.parcel.utility === 'RECO' || tc.parcel.utility === 'JCPL' || tc.parcel.utility === 'MUNI') {
        expect(md).not.toContain('PSE&G');
        expect(md).not.toContain('Sheet 147');
        expect(md).not.toContain('Sheet 145');
        expect(md).toContain('[MODELLED PROXY]');
      }
    }
  });

  it('10. Exhaustive 131,568-Pair Full 6-Gate Parity (evaluateAtlasBatch & evaluateRealityFlipBatch <-> underwriteParcel)', () => {
    const capacities: readonly PodCapacityOption[] = [350, 500, 820, 1000];
    const coolings: readonly CoolingSpecPreset[] = ['dry_1000_w45', 'dry_600_w45', 'trim_w32'];
    const batteries: readonly BatterySpecPreset[] = ['vrla_68', 'liion_gt1'];

    let pairsChecked = 0;
    let mismatches = 0;

    for (const kw of capacities) {
      for (const cooling of coolings) {
        for (const battery of batteries) {
          const batch = evaluateAtlasBatch(allParcels, kw, cooling, battery);
          const stack = presetsToPodStack(cooling, battery);

          for (let i = 0; i < allParcels.length; i++) {
            const p = allParcels[i]!;
            const ev = batch[i]!;
            const rep = underwriteParcel(p, {
              podItKw: kw,
              loadFactor: 0.9,
              stack,
              includeMonteCarlo: false,
            });
            const expectedVerdict =
              rep.overallVerdict === 'CLEARED'
                ? 'PASS'
                : rep.overallVerdict === 'MITIGABLE'
                  ? 'WARN'
                  : 'FAIL';

            pairsChecked++;
            if (
              ev.verdict !== expectedVerdict ||
              ev.g1 !== rep.gates[0].status ||
              ev.g2 !== rep.gates[1].status ||
              ev.g3 !== rep.gates[2].status ||
              ev.g4 !== rep.gates[3].status ||
              ev.g5 !== rep.gates[4].status ||
              ev.g6 !== rep.gates[5].status ||
              ev.naivePass !== rep.naivePass4W
            ) {
              mismatches++;
            }
          }
        }
      }
    }

    expect(pairsChecked).toBe(131_568);
    expect(mismatches).toBe(0);

    // Verify 10-stage waterfall arithmetic & evaluateRealityFlipBatch 100% verdict parity across all 5,482 parcels
    const eval500 = evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'vrla_68');
    const wf500 = computeWaterfallSummary(
      eval500,
      allParcels.map((_, idx) => idx),
      500,
    );
    expect(wf500.stages).toHaveLength(10);
    expect(wf500.naivePassCount).toBeGreaterThan(1000);
    expect(wf500.stages[8]?.id).toBe('WARN');
    expect(wf500.stages[8]?.eliminatedHere).toBe(
      (wf500.stages[7]?.remainingCount ?? 0) - (wf500.stages[8]?.remainingCount ?? 0),
    );
    expect(wf500.stages[9]?.id).toBe('CLEARED');
    expect(wf500.stages[9]?.remainingCount).toBe(wf500.passCount);

    const flip400 = evaluateRealityFlipBatch(allParcels, 400);
    // Exact deterministic naive 4.0 W/sf pass counts (5,227 @ 400 kW; 1,188 @ 500 kW after Non-Refrigerated 1.208 W/sf & UL 891 switchboard reconciliation)
    expect(flip400.naivePassCount).toBe(5227);
    expect(wf500.naivePassCount).toBe(1188);
    expect(flip400.paretoCount).toBeGreaterThan(10);
    // Every unverified-IDR cleared parcel carries +35d NEC 220.87 study in true MC P90 (~86d in NJ, ~94d in NYC)
    const njFlipSample = flip400.verdicts.find((v) => v.jur === 'NJ' && v.realityVerdict === 'CLEARED')!;
    const njFlipSampleMc = underwriteParcel(parcelById.get(njFlipSample.id)!, {
      podItKw: 400,
      includeMonteCarlo: true,
    }).monteCarlo!;
    expect(njFlipSample.p90ApproxDays).toBe(Math.round(njFlipSampleMc.p90Days));
    expect(njFlipSample.p90ApproxDays).toBeGreaterThanOrEqual(85);
    const flip400VerifiedIdr = evaluateRealityFlipBatch(allParcels, 400, {
      ...DEFAULT_POD_STACK,
      assumesHost12MoIdr: true,
    });
    const njFlipVerifiedSample = flip400VerifiedIdr.verdicts.find(
      (v) => v.id === njFlipSample.id,
    )!;
    const njFlipVerifiedMc = underwriteParcel(parcelById.get(njFlipSample.id)!, {
      podItKw: 400,
      stack: { ...DEFAULT_POD_STACK, assumesHost12MoIdr: true },
      includeMonteCarlo: true,
    }).monteCarlo!;
    expect(njFlipVerifiedSample.p90ApproxDays).toBe(Math.round(njFlipVerifiedMc.p90Days));
    expect(njFlipVerifiedSample.p90ApproxDays).toBeLessThanOrEqual(52);
    // Every Pareto candidate genuinely satisfies true MC p90Days <= PARETO_MAX_P90_DAYS (90d) without subtracting studyDays
    for (const v of flip400.verdicts) {
      if (v.isParetoCandidate) {
        expect(v.p90ApproxDays).toBeLessThanOrEqual(PARETO_MAX_P90_DAYS);
        const repMc = underwriteParcel(parcelById.get(v.id)!, {
          podItKw: 400,
          includeMonteCarlo: true,
        }).monteCarlo!;
        expect(repMc.p90Days).toBeLessThanOrEqual(PARETO_MAX_P90_DAYS);
        expect(v.p90ApproxDays).toBe(Math.round(repMc.p90Days));
      }
    }
    for (const v of flip400VerifiedIdr.verdicts) {
      if (v.isParetoCandidate) {
        expect(v.p90ApproxDays).toBeLessThanOrEqual(PARETO_MAX_P90_DAYS);
      }
    }
    let flipMismatches = 0;
    for (let i = 0; i < allParcels.length; i++) {
      const rep = underwriteParcel(allParcels[i]!, { podItKw: 400, includeMonteCarlo: false });
      if (flip400.verdicts[i]!.realityVerdict !== rep.overallVerdict) {
        flipMismatches++;
      }
    }
    expect(flipMismatches).toBe(0);
  }, 25_000);

  it('11. Post-Mitigation Flood/Acoustic Matrix, 5-Yr Margin Bridge (+$650 EPR), Rounded Inequality Guard, Target-IXP Export & Exact 6-Artifact SHA-256 Disk Match', () => {
    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const rfp2 = CUSTOMER_RFPS['RFP-02'];
    const rfp3 = CUSTOMER_RFPS['RFP-03'];

    // (a) Post-mitigation flood matrix on RFP-03 (requiresZoneX: false)
    const pSfhaAe = parcelById.get('0211_902_2')!;
    expect(pSfhaAe.sfha).toBe(true);
    const stackSfha = buildOptimalStackForParcel(rfp3, pSfhaAe, rfp3.targetLiveDays);
    const simAeMitigated = runSimulation(rfp3, pSfhaAe, stackSfha, allParcels);
    expect(simAeMitigated.events[1]?.hardFailure).toBe(false);
    expect(simAeMitigated.events[1]?.status).toBe('WARN');
    expect(simAeMitigated.events[1]?.capexDeltaUsd).toBe(110_000); // $55k * 2 boxes
    expect(simAeMitigated.events[1]?.delayDaysAdded).toBe(15);
    expect(simAeMitigated.violatedStatutes.some((s) => s.includes('FEMA'))).toBe(false);
    const baseRepSfha = underwriteParcel(pSfhaAe, { podItKw: 500 });
    const walkAeMitigated = buildPhysicalSiteWalkProtocol(baseRepSfha, simAeMitigated);
    expect(walkAeMitigated[2]?.modelledStatus).toBe('WARN'); // matches Mode 2 elevated platform, never FAIL alongside Grade A!

    // DFE > 14 ft (bfeFt = 14 -> DFE 16 ft > 14 ft) -> unmitigable FAIL
    const pDeepBfe: ParcelRecord = { ...pSfhaAe, bfeFt: 14 };
    const simDeepBfe = runSimulation(rfp3, pDeepBfe, stackSfha, []);
    expect(simDeepBfe.events[1]?.hardFailure).toBe(true);
    expect(simDeepBfe.grade).toBe('F');

    // Coastal velocity wave Zone VE -> unmitigable FAIL even at low BFE
    const pZoneVe: ParcelRecord = { ...pSfhaAe, floodZone: 'VE', bfeFt: 9 };
    const simZoneVe = runSimulation(rfp3, pZoneVe, stackSfha, []);
    expect(simZoneVe.events[1]?.hardFailure).toBe(true);
    expect(simZoneVe.grade).toBe('F');

    // (b) Peak-envelope & post-retrofit acoustic matrix
    // 4012500006 (~35 ft overlooked residential window) reaches ~47.6 dBA > 42 dBA at 100% peak fan speed -> hardFailure + Grade F!
    const p4012 = parcelById.get('4012500006')!;
    const sim4012 = runSimulation(
      rfp1,
      p4012,
      buildOptimalStackForParcel(rfp1, p4012, rfp1.targetLiveDays),
      [],
    );
    expect(sim4012.events[2]?.hardFailure).toBe(true);
    expect(sim4012.grade).toBe('F');

    // Successful Mode 2 acoustic retrofit (unmitigated >42 dBA cleared to <=42 dBA after barrier + silencer) -> WARN (+$55k, +21d across all 3 surfaces), 0 noise statutes violated
    const pRetroCandidate = allParcels.find(
      (p) =>
        p.jur === 'NYC' &&
        !p.resOverlooks &&
        p.distToResFt >= 95 &&
        p.distToResFt <= 135 &&
        p.conedNet !== null &&
        p.submarket !== 'SI' &&
        !p.sfha,
    )!;
    const stackUnmitAc: PodStackConfig = {
      ...buildOptimalStackForParcel(rfp1, pRetroCandidate, rfp1.targetLiveDays),
      cooling: 'dry_yard_600',
      acousticPkg: false,
    };
    const simRetro = runSimulation(rfp1, pRetroCandidate, stackUnmitAc, []);
    expect(simRetro.events[2]?.hardFailure).toBe(false);
    expect(simRetro.events[2]?.status).toBe('WARN');
    expect(simRetro.events[2]?.capexDeltaUsd).toBe(55_000);
    expect(simRetro.events[2]?.delayDaysAdded).toBe(21);
    expect(simRetro.monteCarlo.components.structuralAcousticDays).toBe(21);
    expect(simRetro.violatedStatutes.some((s) => s.includes('24-227'))).toBe(false);
    const walkRetro = buildPhysicalSiteWalkProtocol(
      underwriteParcel(pRetroCandidate, { podItKw: 400 }),
      simRetro,
    );
    expect(walkRetro[3]?.modelledStatus).toBe('WARN');
    expect(walkRetro[3]?.modelledSummary).toContain('[after barrier + silencer retrofit, +21d]');

    // (c) Exact 5-year margin bridge including +$650 NYC DOB EPR fee
    const opt1 = solveParetoOptimal(rfp1, allParcels)!;
    const pWin1 = parcelById.get(opt1.parcelId)!;
    const eprStack1: PodStackConfig = {
      ...opt1.stack,
      tapTopology: 'upstream_2nd_ocpd',
      bidDays: 60,
    };
    const simEpr = runSimulation(rfp1, pWin1, eprStack1, [], opt1);
    const repEpr = underwriteParcel(pWin1, {
      podItKw: rfp1.podItKw,
      loadFactor: rfp1.loadFactor,
      stack: { ...eprStack1, gpuCapexUsd: rfp1.gpuCapexUsd },
      includeMonteCarlo: false,
    });
    expect(repEpr.permit.triggersDobEpr).toBe(true);
    expect(repEpr.permit.eprFeeUsd).toBe(650);
    const annualRev5Yr = rfp1.podItKw * rfp1.revenuePerKwMoUsd * 12 * 5;
    const annualPwr5Yr = repEpr.electrical.tariff.annualCostUsd * 5;
    const annualRent = resolveAnnualSpaceRentUsd(pWin1, rfp1.podItKw, eprStack1);
    const crt5Yr =
      computeCrtLiability({
        jur: pWin1.jur,
        crtZone: isManhattanCrtZone(pWin1),
        occupancy: eprStack1.occupancy,
        baseSpaceRentUsdYr: annualRent,
        annualPowerReimbUsdYr: repEpr.electrical.tariff.annualCostUsd,
        powerBilling: eprStack1.powerBilling,
      }).annualCrtUsd * 5;
    const ll975Yr = simEpr.ll97Annual2024Usd * 3 + simEpr.ll97Annual2030Usd * 2;
    const extraCapex =
      coolingTopologyToParams(eprStack1.cooling).capexDeltaUsd +
      repEpr.legalShield.legalCapexUsd +
      (eprStack1.acousticPkg ? 28_000 : 0) +
      repEpr.permit.eprFeeUsd + // $650 NYC DOB EPR statutory filing fee included in 5-yr bridge!
      computeCapexSalesTax({
        jur: pWin1.jur,
        gpuCapexUsd: rfp1.gpuCapexUsd,
        njUezFlag: pWin1.njUezFlag,
        podMw: repEpr.podWallKw / 1000,
      }).taxUsd +
      simEpr.events.reduce(
        (acc, ev) => acc + (ev.stepIndex >= 1 ? ev.capexDeltaUsd : 0),
        0,
      );
    const earlyBonusKwMo =
      simEpr.slippageDays === 0
        ? Math.min(15, Math.max(0, rfp1.targetLiveDays - eprStack1.bidDays)) * 0.6
        : 0;
    const expectedNet5Yr =
      (annualRev5Yr -
        annualPwr5Yr -
        annualRent * 5 -
        crt5Yr -
        ll975Yr -
        simEpr.totalLdUsd -
        extraCapex -
        rfp1.gpuCapexUsd) /
        (60 * rfp1.podItKw) +
      earlyBonusKwMo;
    expect(simEpr.netMargin5YrKwMo).toBeCloseTo(expectedNet5Yr, 8);

    // (d) Zero false rounded inequalities on 0714_5000_50 @ 350 kW dry_yard_600 (392.023 < 392.156)
    const p0714_5000 = parcelById.get('0714_5000_50')!;
    const repTightKw = underwriteParcel(p0714_5000, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, cooling: 'dry_yard_600' },
    });
    const walkTightKw = buildPhysicalSiteWalkProtocol(repTightKw);
    expect(walkTightKw[0]?.modelledSummary).not.toContain('392 kW legal spare < 392 kW');
    const kwCmpMatch = walkTightKw[0]?.modelledSummary.match(
      /([\d.]+) kW legal spare (>=|<) ([\d.]+) kW envelope peak/,
    );
    expect(kwCmpMatch).not.toBeNull();
    if (kwCmpMatch) {
      const lhs = Number(kwCmpMatch[1]);
      const op = kwCmpMatch[2];
      const rhs = Number(kwCmpMatch[3]);
      expect(op === '<' ? lhs < rhs : lhs >= rhs).toBe(true);
    }

    // (e) RFP-03 Site-Walk Step 5 target-IXP routing on 0245_420_15 (Equinix NY4 <= 8.00 ms, NEVER CoreSite NY2!)
    const p0245 = parcelById.get('0245_420_15')!;
    const sim0245 = runSimulation(
      rfp3,
      p0245,
      buildOptimalStackForParcel(rfp3, p0245, rfp3.targetLiveDays),
      [],
    );
    const walk0245 = buildPhysicalSiteWalkProtocol(underwriteParcel(p0245), sim0245);
    expect(walk0245[4]?.modelledSummary).toContain('Equinix NY4');
    expect(walk0245[4]?.modelledSummary).toContain('8.00 ms RFP-03 ceiling');
    expect(walk0245[4]?.modelledSummary).not.toContain('CoreSite NY2');

    // (f) Mode 2 RFP-02 without SNDA aligns Overall Verdict: FAIL + G6: FAIL with Simulator Rating: F
    const p0714 = parcelById.get('0714_2487_1.01')!;
    const simNoSnda = runSimulation(
      rfp2,
      p0714,
      { ...buildOptimalStackForParcel(rfp2, p0714, 75), snda: false, dualIsoFailover: true },
      [],
    );
    const resolvedNoSnda = resolveExportReport(underwriteParcel(p0714), simNoSnda);
    expect(simNoSnda.grade).toBe('F');
    expect(resolvedNoSnda.overallVerdict).toBe('FAIL');
    expect(resolvedNoSnda.gates[5].status).toBe('FAIL');

    // (g) Dynamic PG25 freeze-point export, negative-zero currency/diff guards, atlasModel proof cleanliness & SIM seed sensitivity
    const repPg25 = underwriteParcel(pWin1, {
      podItKw: 400,
      stack: { ...DEFAULT_POD_STACK, fwsGlycolPct: 25 },
      includeMonteCarlo: false,
    });
    const mdPg25 = buildOriginationMarkdown(repPg25, provenance, null);
    expect(mdPg25).toContain('Outdoor PG25 -10.0°C [FAIL]');
    expect(mdPg25).not.toContain('Outdoor PG40 -21.1°C');
    expect(mdPg25).not.toContain('#00000000');

    expect(formatCurrency(-0.2, 0)).toBe('$0');
    expect(formatSignedCurrency(-0.2, 0)).toBe('+$0');
    expect(formatSignedCurrency(-1.2, 0)).toBe('-$1');
    const arcNegZero = buildOptimalDiffArc({
      ...simEpr,
      optimalCandidate: opt1,
      optimalDiff: {
        marginGainKwMo: -0.2,
        daySavings: -0.2,
        ll97SavingsYr: 0,
        powerDeltaUsdKwh: 0,
      },
    });
    expect(arcNegZero?.deltaSummary).toContain('+$0/kW-mo · 0d');
    expect(arcNegZero?.deltaSummary).not.toContain('$-0');
    expect(arcNegZero?.deltaSummary).not.toContain('-$0');

    const headlineProofsNj = buildParcelHeadlineProofs(
      underwriteParcel(p0714, { podItKw: 500 }),
    );
    const proofsBlob = JSON.stringify(headlineProofsNj);
    expect(proofsBlob).not.toContain('PAMS_PIN=');
    expect(proofsBlob).not.toContain('CALC_ACRE=');

    const seedBase = runSimulation(rfp1, pWin1, opt1.stack, [], null).seedHex;
    expect(
      runSimulation(rfp1, pWin1, { ...opt1.stack, gpuCapexUsd: 4_500_000 }, [], null).seedHex,
    ).not.toBe(seedBase);
    expect(
      runSimulation(rfp1, pWin1, { ...opt1.stack, floorLevel: 2 }, [], null).seedHex,
    ).not.toBe(seedBase);
    expect(
      runSimulation(rfp1, pWin1, { ...opt1.stack, isHighTension: true }, [], null).seedHex,
    ).not.toBe(seedBase);
    expect(
      runSimulation(rfp1, pWin1, { ...opt1.stack, upsKwh: 80 }, [], null).seedHex,
    ).not.toBe(seedBase);

    // (h) Exact disk SHA-256 & byte-size verification across all 6 static artifacts in app/public/data/
    const dataDir = resolve(import.meta.dirname, '../../../public/data');
    expect(Object.keys(provenance.artifacts)).toHaveLength(5);
    for (const [name, info] of Object.entries(provenance.artifacts)) {
      const buf = readFileSync(resolve(dataDir, name));
      const actualSha = createHash('sha256').update(buf).digest('hex');
      expect(actualSha).toBe(info.sha256);
    }
    const provBuf = readFileSync(provPath);
    const actualProvSha = createHash('sha256').update(provBuf).digest('hex');
    expect(actualProvSha).toBe(PROVENANCE_JSON_SHA256);
    expect(statSync(provPath).size).toBe(PROVENANCE_JSON_RAW_BYTES);
    expect(PROVENANCE_JSON_RAW_BYTES).toBe(11229);
  });

  it('12. Boundary Edge Cases: Mixed-Jur Optimizer, SNDA Dominance, 3-Way Acoustic Schedule, Midpoint-Beyond Maekawa, Immutable FastLL97, UPS Autonomy & Proof Parity', () => {
    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const rfp3 = CUSTOMER_RFPS['RFP-03'];

    // (a) Mixed-jurisdiction optimizer boundary check: { ...RFP-01, requiredSlaPct: 99.9 } over [0201_601_1, 2023880005]
    const pNj0201 = parcelById.get('0201_601_1')!;
    const pNyc2023 = parcelById.get('2023880005')!;
    const rfp1RelaxedSla: RfpSpec = { ...rfp1, requiredSlaPct: 99.9 };
    const winPairFwd = solveParetoOptimal(rfp1RelaxedSla, [pNj0201, pNyc2023]);
    const winPairRev = solveParetoOptimal(rfp1RelaxedSla, [pNyc2023, pNj0201]);
    expect(winPairFwd?.parcelId).toBe(winPairRev?.parcelId);
    // Verify winner achieves >= brute-force maximum across both parcels, discrete equipment options, and all compliant integer bids [30..60]
    let pairBruteBestId = '';
    let pairBruteBestU = -1;
    for (const candP of [pNj0201, pNyc2023]) {
      for (const isHighTension of [false, true] as const) {
        for (const cooling of ['dry_yard_600', 'dry_yard_1000', 'adiabatic_600'] as const) {
          for (const ll97Strategy of [
            'tier4_rec',
            'antemyth_indemnity',
            'unshielded',
          ] as const) {
            for (const acousticPkg of [false, true] as const) {
              for (const ups of ['vrla_65kwh', 'flywheel'] as const) {
                for (let b = 30; b <= rfp1RelaxedSla.targetLiveDays; b++) {
                  const s: PodStackConfig = {
                    ...buildOptimalStackForParcel(rfp1RelaxedSla, candP, b),
                    isHighTension,
                    cooling,
                    ll97Strategy,
                    acousticPkg,
                    ups,
                  };
                  const sim = runSimulation(rfp1RelaxedSla, candP, s, [], null);
                  if (
                    sim.hardBreaches.length === 0 &&
                    !sim.events.some((e) => e.hardFailure) &&
                    sim.utilityScore > pairBruteBestU
                  ) {
                    pairBruteBestU = sim.utilityScore;
                    pairBruteBestId = candP.id;
                  }
                }
              }
            }
          }
        }
      }
    }
    expect(winPairFwd?.parcelId).toBe(pairBruteBestId);
    expect(winPairFwd!.utilityScore).toBeCloseTo(pairBruteBestU, 12);

    // (b) RFP-01 winner 2049530056 includes snda: true (+$17.21/kW-mo, ~0.7341 utility) & leaves baseRentUsdYr / gpuCapexUsd undefined
    const optRfp1 = solveParetoOptimal(rfp1, allParcels)!;
    expect(optRfp1.parcelId).toBe('2049530056');
    expect(optRfp1.stack.snda).toBe(true);
    expect(optRfp1.stack.baseRentUsdYr).toBeUndefined();
    expect(optRfp1.stack.gpuCapexUsd).toBeUndefined();
    expect(optRfp1.netMargin5YrKwMo).toBeGreaterThan(17.0);
    expect(optRfp1.utilityScore).toBeGreaterThan(0.73);
    // Applying optimal stack and switching to 820 kW Bronx parcel resolves dynamic 820 kW rent ($334,560/yr), never stale $142,800/yr!
    const pWinRfp1 = parcelById.get('2049530056')!;
    expect(resolveAnnualSpaceRentUsd(pWinRfp1, 350, optRfp1.stack)).toBe(142_800);
    expect(resolveAnnualSpaceRentUsd(pWinRfp1, 820, optRfp1.stack)).toBe(334_560);

    // (c) 3-Way Acoustic Retrofit Schedule & Gate G2 Headline Parity on 2032350030 (+21d) and 1005800022 (+14d)
    for (const [pid, expectedDays] of [
      ['2032350030', 21],
      ['1005800022', 14],
    ] as const) {
      const p = parcelById.get(pid)!;
      const stackAcOff: PodStackConfig = {
        ...buildOptimalStackForParcel(rfp1, p, 60),
        cooling: 'dry_yard_600',
        acousticPkg: false,
      };
      const sim = runSimulation(rfp1, p, stackAcOff, [], null);
      const baseRep = underwriteParcel(p, { podItKw: rfp1.podItKw, stack: stackAcOff });
      const resolvedRep = resolveExportReport(baseRep, sim);
      const walk = buildPhysicalSiteWalkProtocol(baseRep, sim);
      expect(sim.events[2]?.delayDaysAdded).toBe(expectedDays);
      expect(sim.monteCarlo.components.structuralAcousticDays).toBe(expectedDays);
      expect(walk[3]?.modelledSummary).toContain(
        `[after barrier + silencer retrofit, +${expectedDays}d]`,
      );
      expect(walk[3]?.modelledSummary).not.toContain('+12d');
      // Gate G2 headline reflects post-retrofit SPL matching Site-Walk Step 4
      expect(resolvedRep.gates[1].status).toBe('WARN');
      expect(resolvedRep.gates[1].headline).not.toBe(baseRep.gates[1].headline);
    }

    // (d) Maekawa geometry beyond midpoint: distTotalM=30, sourceToBarrierM=24, source=2.5m, receiver=4.5m, barrier=4.0m -> los=4.1m > 4.0m -> IL=0
    const maekawaBeyondMid = computeMaekawaInsertionLoss({
      frequencyHz: 125,
      distTotalM: 30,
      sourceToBarrierM: 24,
      sourceHeightM: 2.5,
      receiverHeightM: 4.5,
      barrierHeightM: 4.0,
      resOverlooks: false,
    });
    expect(maekawaBeyondMid.pathDiffM).toBe(0);
    expect(maekawaBeyondMid.insertionLossDb).toBe(0);

    // (e) Non-aliasing immutable computeFastLl97Summary & computeFastLl97Scalar
    const pCovA = allParcels.find((p) => p.jur === 'NYC' && p.bldgSf > 40_000 && p.bldgSf < 70_000)!;
    const pCovB = allParcels.find((p) => p.jur === 'NYC' && p.bldgSf > 150_000)!;
    const rA = computeFastLl97Summary({
      jur: 'NYC',
      buildingGsf: pCovA.bldgSf,
      sameLotGsf: pCovA.sameLotGsf,
      espmType: pCovA.espmType,
      baselineTco2e: pCovA.ghgTons,
      ownerHasDecarbPlan: false,
      boxWallKw: 530,
      loadFactor: 0.9,
      boxFootprintSf: 70,
      strategy: 'tier4_rec',
    });
    const savedCostA = rA.cost2024Usd;
    const rB = computeFastLl97Summary({
      jur: 'NYC',
      buildingGsf: pCovB.bldgSf,
      sameLotGsf: pCovB.sameLotGsf,
      espmType: pCovB.espmType,
      baselineTco2e: pCovB.ghgTons,
      ownerHasDecarbPlan: false,
      boxWallKw: 920,
      loadFactor: 0.9,
      boxFootprintSf: 140,
      strategy: 'tier4_rec',
    });
    expect(rA).not.toBe(rB);
    expect(rA.cost2024Usd).toBe(savedCostA);
    const sA = computeFastLl97Scalar('NYC', 60_000, 60_000, 'Warehouse', null, false, 500, 0.9, 70, 'tier4_rec');
    const savedSa = sA.cost2024Usd;
    const sB = computeFastLl97Scalar('NYC', 180_000, 180_000, 'Office', null, false, 900, 0.9, 140, 'tier4_rec');
    expect(sA).not.toBe(sB);
    expect(sA.cost2024Usd).toBe(savedSa);

    // (f) Mode 2 target-IXP G5 proof parity on 2049530056 (60 Hudson in BOTH headline/detail and G5 proof, never 111 8th Ave result)
    const simWin1 = runSimulation(rfp1, pWinRfp1, optRfp1.stack, [], optRfp1);
    const expWin1 = resolveExportReport(underwriteParcel(pWinRfp1), simWin1);
    expect(expWin1.gates[4].detail).toContain('60 Hudson');
    expect(expWin1.gates[4].proofs[0]?.resultFormatted).toContain('to 60 Hudson');
    expect(expWin1.gates[4].proofs[0]?.substitutedInputs).toContain('d_target=24.31 km (60 Hudson');

    // (g) Zero false rounded inequality on 0714_5000_50 in electrical.blockers & simulator.hardBreaches + NEC 240.87 warning on RFP-03
    const p0714_5000 = parcelById.get('0714_5000_50')!;
    const simTight = runSimulation(
      rfp1RelaxedSla,
      p0714_5000,
      { ...DEFAULT_POD_STACK, cooling: 'dry_yard_600', bidDays: 60 },
      [],
      null,
    );
    expect(simTight.hardBreaches.join(' | ')).not.toContain('392.0 kW legal spare < 392 kW');
    const repTight = underwriteParcel(p0714_5000, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, cooling: 'dry_yard_600' },
    });
    expect(repTight.electrical.blockers.join(' | ')).not.toContain('392.0 kW legal spare < 392 kW');

    const optRfp3 = solveParetoOptimal(rfp3, allParcels)!;
    const pWinRfp3 = parcelById.get(optRfp3.parcelId)!;
    const repWinRfp3 = underwriteParcel(pWinRfp3, { podItKw: rfp3.podItKw, stack: optRfp3.stack });
    expect(repWinRfp3.electrical.voltageCheck.triggersNec24087ArcEnergy).toBe(true);
    expect(repWinRfp3.electrical.warnings.some((w) => w.includes('NEC 240.87'))).toBe(true);

    // (h) 100%-derated W32 dry cooler prints 'PUE TRIP' (never 'PUE Infinity')
    const simW32Collapse = runSimulation(
      rfp1,
      pWinRfp1,
      { ...optRfp1.stack, cooling: 'dry_yard_600', itClass: 'W32' },
      [],
      optRfp1,
    );
    expect(simW32Collapse.events[3]?.summary).toContain('PUE TRIP');
    expect(simW32Collapse.events[3]?.summary).not.toContain('Infinity');

    // (i) UPS minimum 5-minute ride-through autonomy (upsKwh: 1 on 820 kW and upsKwh: 0 on 500 kW -> FAIL / Grade F) & truthful VRLA label
    const simTinyUps = runSimulation(
      rfp3,
      pWinRfp3,
      { ...optRfp3.stack, ups: 'vrla_65kwh', upsKwh: 1 },
      [],
      optRfp3,
    );
    expect(simTinyUps.grade).toBe('F');
    expect(simTinyUps.events[0]?.hardFailure).toBe(true);
    expect(simTinyUps.hardBreaches.some((b) => b.includes('Insufficient UPS ride-through autonomy'))).toBe(true);

    const zeroUpsFire = evaluateFireUpsGate({ jur: 'NYC', ups: 'vrla_65kwh', upsKwh: 0 });
    expect(zeroUpsFire.status).toBe('FAIL');
    expect(formatUpsArchitecture('vrla_65kwh')).toBe('VRLA Lead-Acid UPS');
    expect(formatUpsArchitecture('vrla_65kwh', 80)).not.toContain('<=70');
    expect(formatUpsArchitecture('vrla_65kwh', 66.8)).toContain('<=70 kWh/unit');

    // (j) Non-M NYC parcels have null ZR lot-line limit; 2-device 40.3 / 43.3 dBA cluster emits margin warning without false statutory VIOLATION
    const acNonMfg = evaluateAcousticCompliance({
      jur: 'NYC',
      zoning: 'C8-2',
      distToResFt: 250,
      baseLwDba: 85,
      fanSpeedRatio: 0.55,
      adjResZone: true,
    });
    expect(acNonMfg.zrLotLine125HzLimitDb).toBeNull();
    expect(acNonMfg.passesZrLotLine125Hz).toBe(true);

    const acTwoBox43 = evaluateAcousticCompliance({
      jur: 'NYC',
      zoning: 'M1-2',
      distToResFt: 215,
      deviceCount: 2,
      baseLwDba: 85 + 10 * Math.log10(2),
      fanSpeedRatio: 1.0,
    });
    expect(acTwoBox43.singleDeviceSplDba).toBeLessThanOrEqual(42.0);
    expect(acTwoBox43.splDbaAtReceiver).toBeGreaterThan(42.0);
    expect(acTwoBox43.splDbaAtReceiver).toBeLessThanOrEqual(45.0);
    expect(acTwoBox43.passesStatutoryBroadband).toBe(true);
    expect(acTwoBox43.status).toBe('WARN');
    expect(acTwoBox43.warnings.join(' | ')).not.toContain('VIOLATION');

    // (k) Unrecorded-BFE SFHA parcel discloses unrecorded proxy (never 'BFE 9 ft') & Mode 1 scenario seed changes with rent
    const pBfeNullSfha = allParcels.find((p) => p.sfha && p.bfeFt === null)!;
    const walkBfeNull = buildPhysicalSiteWalkProtocol(underwriteParcel(pBfeNullSfha));
    expect(walkBfeNull[2]?.modelledSummary).toContain('BFE unrecorded');
    expect(walkBfeNull[2]?.modelledSummary).not.toContain('(BFE 9 ft');

    const repRentA = underwriteParcel(pWinRfp1, {
      podItKw: 400,
      stack: { ...DEFAULT_POD_STACK, baseRentUsdYr: 120_000 },
    });
    const repRentB = underwriteParcel(pWinRfp1, {
      podItKw: 400,
      stack: { ...DEFAULT_POD_STACK, baseRentUsdYr: 290_000 },
    });
    expect(computeExportScenarioSeedHex(repRentA)).not.toBe(
      computeExportScenarioSeedHex(repRentB),
    );
  });

  it('13. Acoustic Inequalities & Step-4 Parity, In-Place .reverse() Cache Safety, Custom upsKwh Batch Parity, Formatting & Jurisdiction/SLA Disclosures', () => {
    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const rfp3 = CUSTOMER_RFPS['RFP-03'];
    const rfp4 = CUSTOMER_RFPS['RFP-04'];

    // 1. Zero false `<= 42 dBA` acoustic inequalities & zero WARN/FAIL split across all NYC parcels under RFP-03 (`acousticPkg: false`, e.g. `1004430005`)
    const p1004 = parcelById.get('1004430005')!;
    expect(p1004).toBeDefined();
    const stack1004AcOff: PodStackConfig = {
      ...buildOptimalStackForParcel(rfp3, p1004, rfp3.targetLiveDays),
      acousticPkg: false,
    };
    const sim1004 = runSimulation(rfp3, p1004, stack1004AcOff, [], null);
    expect(sim1004.events[2]?.summary).not.toContain('44.1 dBA <= 42');
    expect(sim1004.events[2]?.summary).toContain('44.1 dBA > 42.0 dBA');
    for (const m of sim1004.events[2]!.summary.matchAll(/([\d.]+) dBA <= ([\d.]+) dBA/g)) {
      expect(Number(m[1])).toBeLessThanOrEqual(Number(m[2]));
    }
    expect(sim1004.events[2]?.hardFailure).toBe(true);
    expect(sim1004.events[2]?.status).toBe('FAIL');
    const rep1004Base = underwriteParcel(p1004, { podItKw: rfp3.podItKw, stack: stack1004AcOff, includeMonteCarlo: false });
    const resolved1004 = resolveExportReport(rep1004Base, sim1004);
    const walk1004 = buildPhysicalSiteWalkProtocol(rep1004Base, sim1004);
    expect(resolved1004.gates[1].status).toBe('FAIL');
    expect(walk1004[3]?.modelledStatus).toBe('FAIL');

    // Sweep all NYC parcels on RFP-03 with `acousticPkg: false` to guarantee zero false `<= 42` claims and 100% Event 3 <-> Step 4 status alignment
    let nycTwoBoxClusterMarginFails = 0;
    for (const p of allParcels) {
      if (p.jur !== 'NYC') continue;
      const sOff: PodStackConfig = {
        ...buildOptimalStackForParcel(rfp3, p, rfp3.targetLiveDays),
        acousticPkg: false,
      };
      const sim = runSimulation(rfp3, p, sOff, [], null);
      const ev3 = sim.events[2]!;
      const mitMatch = ev3.summary.match(/mitigated to ([\d.]+) dBA <= ([\d.]+) dBA/);
      if (mitMatch) {
        expect(Number(mitMatch[1])).toBeLessThanOrEqual(Number(mitMatch[2]));
      }
      if (ev3.hardFailure) {
        if (ev3.summary.includes('combined-cluster target')) {
          nycTwoBoxClusterMarginFails++;
        }
        const baseR = underwriteParcel(p, { podItKw: rfp3.podItKw, stack: sOff, includeMonteCarlo: false });
        const walk = buildPhysicalSiteWalkProtocol(baseR, sim);
        expect(walk[3]?.modelledStatus).toBe('FAIL');
      }
    }
    expect(nycTwoBoxClusterMarginFails).toBeGreaterThanOrEqual(150); // covers the 178 NYC 42..45 dBA parcels

    // 2. Hard Mode 2 acoustic failure (`2038280077` + all 107 NYC parcels on RFP-04) NEVER downgraded to `-> WARN` in Site-Walk Step 4
    const p2038 = parcelById.get('2038280077')!;
    const stack2038Rfp4 = buildOptimalStackForParcel(rfp4, p2038, rfp4.targetLiveDays);
    const sim2038 = runSimulation(rfp4, p2038, stack2038Rfp4, [], null);
    expect(sim2038.events[2]?.hardFailure).toBe(true);
    expect(sim2038.events[2]?.status).toBe('FAIL');
    expect(sim2038.grade).toBe('F');
    const base2038 = underwriteParcel(p2038, { podItKw: rfp4.podItKw, stack: stack2038Rfp4, includeMonteCarlo: false });
    const res2038 = resolveExportReport(base2038, sim2038);
    const walk2038 = buildPhysicalSiteWalkProtocol(base2038, sim2038);
    expect(res2038.gates[1].status).toBe('FAIL');
    expect(walk2038[3]?.modelledStatus).toBe('FAIL');
    expect(walk2038[3]?.modelledSummary).toContain('-> FAIL]');

    let rfp4AcHardCount = 0;
    for (const p of allParcels) {
      if (p.jur !== 'NYC') continue;
      const st = buildOptimalStackForParcel(rfp4, p, rfp4.targetLiveDays);
      const env = computeThermalEnvelope({
        podItKw: rfp4.podItKw,
        cooling: st.cooling,
        itClass: st.itClass,
        fwsGlycolPct: st.fwsGlycolPct,
        jur: 'NYC',
      });
      const peakAc = evaluateAcousticCompliance({
        jur: 'NYC',
        zoning: p.zoning,
        distToResFt: p.distToResFt,
        lotSf: p.lotSf,
        deviceCount: 1,
        baseLwDba: 85,
        fanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
        directivityQ: 2,
        resOverlooks: p.resOverlooks,
        adjResZone: p.adjResZone,
        hasAcousticBarrier: st.acousticPkg,
        hasDischargeSilencer: st.acousticPkg,
      });
      const mit = evaluatePeakAcousticMitigation({
        parcel: p,
        cooling: st.cooling,
        hasAcousticPkg: st.acousticPkg,
        boxCount: 1,
        peakEnvelopeFanSpeedRatio: env.peakEnvelopeFanSpeedRatio,
        envelopePeakAcoustic: peakAc,
      });
      if (mit.hardFailure) {
        rfp4AcHardCount++;
        const simP = runSimulation(rfp4, p, st, [], null);
        const baseP = underwriteParcel(p, { podItKw: rfp4.podItKw, stack: st, includeMonteCarlo: false });
        const walkP = buildPhysicalSiteWalkProtocol(baseP, simP);
        expect(simP.events[2]?.hardFailure).toBe(true);
        expect(walkP[3]?.modelledStatus).toBe('FAIL');
      }
    }
    expect(rfp4AcHardCount).toBeGreaterThanOrEqual(100);

    // 3. In-place array mutation (`arr.reverse()` & in-place swap on SAME reference) preserves exact optimizer winners & batch verdicts
    const inPlaceArr = [...allParcels];
    const baselineWinners = Object.values(CUSTOMER_RFPS).map((r) => ({
      rfp: r,
      win: solveParetoOptimal(r, inPlaceArr),
    }));
    expect(baselineWinners[0]?.win?.parcelId).toBe('2049530056');
    expect(baselineWinners[2]?.win?.jur).toBe('NJ');
    expect(baselineWinners[2]?.win?.utilityScore).toBeGreaterThan(0.715);
    expect(baselineWinners[2]?.win?.netMargin5YrKwMo).toBeGreaterThan(8.2);
    const flipBeforeReverse = evaluateRealityFlipBatch(inPlaceArr, 400);
    const spareByIdBefore = new Map(
      flipBeforeReverse.verdicts.map((v) => [v.id, { spare: v.realitySpareKw, verdict: v.realityVerdict }]),
    );

    // Mutate inPlaceArr IN PLACE via .reverse() (identical array reference and length!)
    const sameRef = inPlaceArr.reverse();
    expect(sameRef).toBe(inPlaceArr);
    for (const { rfp, win } of baselineWinners) {
      const afterReverse = solveParetoOptimal(rfp, inPlaceArr);
      expect(afterReverse).not.toBeNull();
      expect(afterReverse?.parcelId).toBe(win?.parcelId);
      expect(afterReverse?.utilityScore).toBeCloseTo(win!.utilityScore, 12);
    }
    const flipAfterReverse = evaluateRealityFlipBatch(inPlaceArr, 400);
    for (const v of flipAfterReverse.verdicts) {
      const prev = spareByIdBefore.get(v.id)!;
      expect(v.realitySpareKw).toBeCloseTo(prev.spare, 9);
      expect(v.realityVerdict).toBe(prev.verdict);
    }

    // 4. Custom `stack.upsKwh: 1` at `820 kW` maintains 100% gate parity across `evaluateRealityFlipBatch`, `evaluateCanonicalGateBatch`, and `underwriteParcel`
    for (const ups of ['vrla_65kwh', 'liion_bess'] as const) {
      const customUpsStack: PodStackConfig = { ...DEFAULT_POD_STACK, ups, upsKwh: 1 };
      const flipCustom = evaluateRealityFlipBatch(allParcels, 820, customUpsStack);
      const batchCustom = evaluateCanonicalGateBatch(allParcels, 820, customUpsStack);
      for (let i = 0; i < allParcels.length; i++) {
        const p = allParcels[i]!;
        const uw = underwriteParcel(p, {
          podItKw: 820,
          stack: customUpsStack,
          includeMonteCarlo: false,
        });
        expect(uw.gates[1].status).toBe('FAIL');
        expect(uw.overallVerdict).toBe('FAIL');
        expect(batchCustom[i]!.g2).toBe('FAIL');
        expect(batchCustom[i]!.verdict).toBe('FAIL');
        expect(flipCustom.verdicts[i]!.realityVerdict).toBe('FAIL');
        if (p.jur === 'NJ' && batchCustom[i]!.primaryFailGate === 'G2') {
          expect(batchCustom[i]!.primaryFailReason).not.toContain('1 RCNY');
        }
      }
    }

    // 5. Strict inequalities, non-heavy upper-floor slab messaging, negative-zero signed currency, and export `-$X.X` / single-period formatting
    // (5a) 0714_5000_50 @ 350 kW dry_yard_600 never emits "392 < 392 kW" in evaluateCanonicalGateBatch
    const p0714_5000 = parcelById.get('0714_5000_50')!;
    const batch0714 = evaluateCanonicalGateBatch([p0714_5000], 350, {
      ...DEFAULT_POD_STACK,
      cooling: 'dry_yard_600',
    });
    expect(batch0714[0]?.primaryFailReason).not.toContain('392 < 392');
    const batchKwMatch = batch0714[0]?.primaryFailReason?.match(/spare ([\d.]+) < ([\d.]+) kW/);
    expect(batchKwMatch).not.toBeNull();
    if (batchKwMatch) {
      expect(Number(batchKwMatch[1])).toBeLessThan(Number(batchKwMatch[2]));
    }

    // (5b) Non-heavy upper-floor 350 kW pod (233.9 psf <= 250 psf) never claims to exceed Heavy Mfg (250 psf)
    const nonHeavyUpper = evaluateStructuralSlab({
      podItKw: 350,
      boxCount: 1,
      jur: 'NYC',
      floorLevel: 1,
      bldgClass: 'G9',
    });
    expect(nonHeavyUpper.floorLoadPsf).toBeLessThan(250);
    expect(nonHeavyUpper.status).toBe('FAIL');
    expect(nonHeavyUpper.reasons.join(' | ')).toContain('125.0 psf');
    expect(nonHeavyUpper.reasons.join(' | ')).not.toContain('exceeds Light Mfg/Whse (125 psf) & Heavy Mfg (250 psf)');
    expect(nonHeavyUpper.reasons.join(' | ')).not.toContain('exceeds both Light Mfg/Whse (125 psf) & Heavy Mfg');

    // (5c) 2023190055 under RFP-01 (`netMargin5YrKwMo ≈ -0.01574` without optional acousticPkg) formats as `+$0.0`, never `$-0.0` or `-$0.0`
    const p202319 = parcelById.get('2023190055')!;
    const simNegZeroMargin = runSimulation(
      rfp1,
      p202319,
      { ...buildOptimalStackForParcel(rfp1, p202319, rfp1.targetLiveDays), acousticPkg: false },
      [],
      null,
    );
    expect(Math.abs(simNegZeroMargin.netMargin5YrKwMo)).toBeLessThan(0.05);
    expect(formatSignedCurrency(simNegZeroMargin.netMargin5YrKwMo, 1)).toBe('+$0.0');
    expect(formatCurrency(simNegZeroMargin.netMargin5YrKwMo, 1)).toBe('$0.0');

    // (5d) Negative net margin in exportPacket Markdown formats as `-$X.X/kW-mo` (never `$-X.X`) and hardBreaches never produce `..`
    const simNegMarginAndBreach = runSimulation(
      rfp1,
      p202319,
      {
        ...buildOptimalStackForParcel(rfp1, p202319, rfp1.targetLiveDays),
        baseRentUsdYr: 650_000,
        bidDays: 90, // triggers hard breach ending with '.'
      },
      [],
      null,
    );
    expect(simNegMarginAndBreach.netMargin5YrKwMo).toBeLessThan(-1.0);
    expect(simNegMarginAndBreach.hardBreaches.length).toBeGreaterThan(0);
    const mdNeg = buildOriginationMarkdown(
      underwriteParcel(p202319, { podItKw: rfp1.podItKw }),
      provenance,
      simNegMarginAndBreach,
    );
    expect(mdNeg).not.toContain('$-');
    expect(mdNeg).not.toContain('..');
    expect(mdNeg).toMatch(/5-Yr Net Margin `-\$[\d.,]+\/kW-mo`/);

    // 6. Jurisdiction, schedule & SLA precondition disclosures
    // (6a) NJ `adiabatic_600` & closed-loop proofs contain zero NYC `24 RCNY Ch. 8` or `NYC PC 428.1.1` citations
    const njAdiabatic = evaluateLl77WaterGate('NJ', 'adiabatic_600');
    expect(njAdiabatic.proof.statutoryBasis).toContain('N.J.A.C. 5:23-3.15');
    expect(njAdiabatic.proof.statutoryBasis).not.toContain('24 RCNY');
    expect(njAdiabatic.proof.statutoryBasis).not.toContain('PC 428.1.1');
    const njClosedLoop = evaluateLl77WaterGate('NJ', 'dry_yard_1000');
    expect(njClosedLoop.reason).not.toContain('24 RCNY');

    // (6b) NJ anti-resale `statutoryBasis` contains zero `ConEd SC-9 / Rider G` leak
    const pNjPseg = parcelById.get('2004_837_48')!;
    const njAntiResale = evaluateLegalShield({
      parcel: pNjPseg,
      occupancy: 'non_exclusive_license',
      lienWaiverUcc1: true,
      snda: true,
      powerBilling: 'flat_markup',
    });
    const antiResaleProof = njAntiResale.proofs.find((pr) => pr.id === 'legal-anti-resale')!;
    expect(antiResaleProof.statutoryBasis).not.toContain('ConEd');
    expect(antiResaleProof.statutoryBasis).not.toContain('Rider G');

    // (6c) NJ & NYC-small LL97-exempt packets omit `NYSERDA Tier 4 REC Offset`, and PSE&G `<500 kW` `0201_2001_2` (`LPL_S_RSCP`) cites `10.938¢/kWh BGS-RSCP` instead of `$52/MWh PJM LMP`
    const p0201Rscp = parcelById.get('0201_2001_2')!;
    const rep0201Rscp = underwriteParcel(p0201Rscp, { podItKw: 350 });
    expect(rep0201Rscp.electrical.tariff.scheduleCode).toBe('LPL_S_RSCP');
    const md0201Rscp = buildOriginationMarkdown(rep0201Rscp, provenance, null);
    expect(md0201Rscp).not.toContain('NYSERDA Tier 4 REC Offset');
    expect(md0201Rscp).not.toContain('Tier 4 REC pricing');
    expect(md0201Rscp).not.toContain('$52/MWh PJM LMP');
    expect(md0201Rscp).toContain('10.938¢/kWh BGS-RSCP');

    const pNycSmallExempt = parcelById.get('2049530056')!;
    const repNycSmall = underwriteParcel(pNycSmallExempt, { podItKw: 350 });
    expect(repNycSmall.ll97.statusCode).toBe('EXEMPT_NYC_SMALL');
    const mdNycSmall = buildOriginationMarkdown(repNycSmall, provenance, null);
    expect(mdNycSmall).not.toContain('NYSERDA Tier 4 REC Offset');
    expect(mdNycSmall).not.toContain('Tier 4 REC pricing');

    // (6d) Unmitigable `VE` / `DFE > 14 ft` SFHA parcels add `0d` MC flood platform delay (matching deterministic `0d`), vs `+15d` on mitigable `AE`
    const pAeBase = parcelById.get('0211_902_2')!;
    const pAeMitigable: ParcelRecord = { ...pAeBase, floodZone: 'AE', bfeFt: 9 };
    const pVeUnmitigable: ParcelRecord = { ...pAeBase, floodZone: 'VE', bfeFt: 9 };
    const pDeepUnmitigable: ParcelRecord = { ...pAeBase, floodZone: 'AE', bfeFt: 14 };
    const stFlood = buildOptimalStackForParcel(rfp3, pAeMitigable, rfp3.targetLiveDays);
    const simAe = runSimulation(rfp3, pAeMitigable, stFlood, [], null);
    const simVe = runSimulation(rfp3, pVeUnmitigable, stFlood, [], null);
    const simDeep = runSimulation(rfp3, pDeepUnmitigable, stFlood, [], null);
    expect(simAe.monteCarlo.components.structuralAcousticDays - simVe.monteCarlo.components.structuralAcousticDays).toBe(15);
    expect(simVe.monteCarlo.components.structuralAcousticDays).toBe(simDeep.monteCarlo.components.structuralAcousticDays);
    expect(simVe.monteCarlo.p90Days).toBeLessThan(simAe.monteCarlo.p90Days);

    // (6e) +35d NEC 220.87 logger penalty genuinely disqualifies `isPareto` when `p90ApproxDays` crosses 85d (`54 + 35 = 89 > 85` vs `54 <= 85` with IDR)
    const pNjClearedSample = parcelById.get('2004_837_48')!;
    const p54BaseTest: ParcelRecord = {
      ...pNjClearedSample,
      jur: 'NYC',
      zoning: 'M1-2',
      bldgClass: 'E1',
      bldgSf: 22_000,
      sameLotGsf: 22_000,
      dobSwitchTier: '>1200A',
      dobFloorKva: 2000,
      coned460vCount250m: 2,
      coned460vDistFt: 120,
      conedNws: false,
      nearestIxpKm: 8.0,
      distToResFt: 400,
      resOverlooks: false,
      adjResZone: false,
      sfha: false,
      floodZone: 'X',
      kwhProv: 'MOD',
      peakProv: 'MOD',
    };
    const evalWithoutIdr = evaluateCanonicalGateBatch([p54BaseTest], 350, {
      ...DEFAULT_POD_STACK,
      assumesHost12MoIdr: false,
    });
    const evalWithIdr = evaluateCanonicalGateBatch([p54BaseTest], 350, {
      ...DEFAULT_POD_STACK,
      assumesHost12MoIdr: true,
    });
    const mcWithoutIdr = underwriteParcel(p54BaseTest, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, assumesHost12MoIdr: false },
      includeMonteCarlo: true,
    }).monteCarlo!;
    const mcWithIdr = underwriteParcel(p54BaseTest, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, assumesHost12MoIdr: true },
      includeMonteCarlo: true,
    }).monteCarlo!;
    expect(evalWithoutIdr[0]?.p90ApproxDays).toBe(Math.round(mcWithoutIdr.p90Days));
    expect(evalWithoutIdr[0]?.p90ApproxDays).toBeGreaterThan(PARETO_MAX_P90_DAYS);
    expect(evalWithoutIdr[0]?.isPareto).toBe(false);
    expect(evalWithIdr[0]?.p90ApproxDays).toBe(Math.round(mcWithIdr.p90Days));
    expect(evalWithIdr[0]?.p90ApproxDays).toBeLessThanOrEqual(PARETO_MAX_P90_DAYS);
    expect(evalWithIdr[0]?.isPareto).toBe(true);

    // (6f) `dualIsoFailover: true` overriding a single-site radial SLA failure discloses `[ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA]`
    const stDualIso: PodStackConfig = {
      ...buildOptimalStackForParcel(rfp1, pNjPseg, rfp1.targetLiveDays),
      dualIsoFailover: true,
    };
    const simDualIso = runSimulation(rfp1, pNjPseg, stDualIso, [], null);
    expect(simDualIso.grade).not.toBe('F');
    const repDualIsoBase = underwriteParcel(pNjPseg, { podItKw: rfp1.podItKw, stack: stDualIso });
    const mdDualIso = buildOriginationMarkdown(repDualIsoBase, provenance, simDualIso);
    const legalDualIso = buildLegalShieldChecklist(repDualIsoBase, simDualIso);
    const walkDualIso = buildPhysicalSiteWalkProtocol(repDualIsoBase, simDualIso);
    const expectedDualIsoTag =
      '[ASSUMED IN RUN — DUAL-ISO ACTIVE-ACTIVE FAILOVER REQUIRED FOR >=99.95% SLA]';
    expect(mdDualIso).toContain(expectedDualIsoTag);
    expect(legalDualIso.find((x) => x.id === 'LS-06')?.status).toBe('ASSUMED IN RUN');
    expect(legalDualIso.find((x) => x.id === 'LS-06')?.detail).toContain(expectedDualIsoTag);
    expect(walkDualIso[1]?.requirement).toContain(expectedDualIsoTag);
  });

  it('14. 21,928-Run 3-Way Acoustic Parity, Failed-Retrofit 0d/SPL Parity, Inequality & Symmetric Rounding, boxCount Propagation, CRT Slope, SVG PF & URL Hash Replay', () => {
    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const rfp3 = CUSTOMER_RFPS['RFP-03'];
    const rfp4 = CUSTOMER_RFPS['RFP-04'];

    // (1) Full 21,928-run (5,482 parcels x 4 RFPs) Event 3 vs Step 4 acoustic status parity + spot-check resolveExportReport G2 parity
    let ev3VsStep4Mismatches = 0;
    for (const rfp of Object.values(CUSTOMER_RFPS)) {
      for (let i = 0; i < allParcels.length; i++) {
        const p = allParcels[i]!;
        const st = buildOptimalStackForParcel(rfp, p, rfp.targetLiveDays);
        const sim = runSimulation(rfp, p, st, [], null);
        const ev3Status = sim.events[2]!.status;
        const baseRep = underwriteParcel(p, {
          podItKw: rfp.podItKw,
          boxCount: rfp.boxCount,
          stack: st,
          includeMonteCarlo: false,
        });
        const resolved = resolveExportReport(baseRep, sim);
        const walk = buildPhysicalSiteWalkProtocol(baseRep, sim);
        if (ev3Status !== walk[3]!.modelledStatus) {
          ev3VsStep4Mismatches++;
        }
        // When non-acoustic G2 sub-gates (derate, freeze, water, fire, slab) are PASS, G2 status equals Event 3 status
        const nonAcousticPass =
          resolved.thermal.aug96Point.deratePct <= 0.5 &&
          resolved.thermal.freezeLoop.status === 'PASS' &&
          resolved.thermal.waterLl77.status === 'PASS' &&
          resolved.thermal.fireUps.status === 'PASS' &&
          resolved.thermal.structural.status === 'PASS';
        if (nonAcousticPass) {
          expect(resolved.gates[1].status).toBe(ev3Status);
        }
      }
    }
    expect(ev3VsStep4Mismatches).toBe(0);

    // Specifically verify 1007540063 under RFP-01 reports consistent status across Event 3, G2, and Site-Walk Step 4
    const p100754 = parcelById.get('1007540063')!;
    const st100754 = buildOptimalStackForParcel(rfp1, p100754, rfp1.targetLiveDays);
    const sim100754 = runSimulation(rfp1, p100754, st100754, [], null);
    const base100754 = underwriteParcel(p100754, { podItKw: rfp1.podItKw, stack: st100754 });
    const res100754 = resolveExportReport(base100754, sim100754);
    const walk100754 = buildPhysicalSiteWalkProtocol(base100754, sim100754);
    expect(walk100754[3]?.modelledStatus).toBe(sim100754.events[2]?.status);
    expect(res100754.gates[1].status).toBe(sim100754.events[2]?.status);

    // (2) Failed acoustic retrofit on 2038280077 (RFP-04, acousticPkg: false) and 1004430005 (RFP-03, acousticPkg: false):
    //     retrofitApplied === false -> retrofitDays === 0, retrofitCapexUsd === 0, and identical configured SPL across G2 headline, G2 blocker, Event 3, and Step 4!
    for (const [pid, rfp] of [
      ['2038280077', rfp4],
      ['1004430005', rfp3],
    ] as const) {
      const p = parcelById.get(pid)!;
      const stNoPkg: PodStackConfig = {
        ...buildOptimalStackForParcel(rfp, p, rfp.targetLiveDays),
        acousticPkg: false,
      };
      const simNoPkg = runSimulation(rfp, p, stNoPkg, [], null);
      const baseNoPkg = underwriteParcel(p, {
        podItKw: rfp.podItKw,
        boxCount: rfp.boxCount,
        stack: stNoPkg,
      });
      const resNoPkg = resolveExportReport(baseNoPkg, simNoPkg);
      const walkNoPkg = buildPhysicalSiteWalkProtocol(baseNoPkg, simNoPkg);
      expect(simNoPkg.events[2]?.hardFailure).toBe(true);
      expect(simNoPkg.events[2]?.delayDaysAdded).toBe(0);
      expect(simNoPkg.events[2]?.capexDeltaUsd).toBe(0);

      const configuredPeakSpl = resNoPkg.thermal.envelopePeakAcoustic.splDbaAtReceiver.toFixed(1);
      expect(resNoPkg.gates[1].headline).toContain(`${configuredPeakSpl} dBA`);
      expect(simNoPkg.events[2]?.summary).toContain(`${configuredPeakSpl} dBA`);
      expect(walkNoPkg[3]?.modelledSummary).toContain(`${configuredPeakSpl} dBA`);
    }

    // (3) 1004430005 under RFP-03 with acousticPkg: true (single <= 42.0 § 24-227(a), cluster 44.1 <= 45.0 § 24-227(b), 125Hz 50.5 <= 53.0 § 24-232):
    //     rejects on conservative 42.0 dBA host-HVAC cluster target [MOD] WITHOUT accusing § 24-227 in violatedStatutes!
    const p100443 = parcelById.get('1004430005')!;
    const st100443Pkg = buildOptimalStackForParcel(rfp3, p100443, rfp3.targetLiveDays);
    const sim100443Pkg = runSimulation(rfp3, p100443, st100443Pkg, [], null);
    const walk100443Pkg = buildPhysicalSiteWalkProtocol(
      underwriteParcel(p100443, { podItKw: rfp3.podItKw, boxCount: rfp3.boxCount, stack: st100443Pkg }),
      sim100443Pkg,
    );
    expect(sim100443Pkg.events[2]?.hardFailure).toBe(true);
    expect(sim100443Pkg.events[2]?.violatedStatute).toBeNull();
    expect(sim100443Pkg.violatedStatutes.some((s) => s.includes('24-227'))).toBe(false);
    expect(walk100443Pkg[3]?.modelledSummary).toContain('§ 24-227(b)');
    expect(walk100443Pkg[3]?.modelledSummary).toContain('conservative host-HVAC cluster target [MOD]');

    // (4) formatDisplayComparison precision expansion + directional fallback, real-parcel acoustic inequalities, tariff cliffs & symmetric half-way currency rounding
    const [cmpLhs, cmpRhs] = formatDisplayComparison(42.000001, '>', 42, 1, 4);
    expect(Number(cmpLhs)).toBeGreaterThan(Number(cmpRhs));
    const [tinyLhs, tinyRhs] = formatDisplayComparison(42 + 1e-13, '>', 42, 1, 4);
    expect(Number(tinyLhs)).toBeGreaterThan(Number(tinyRhs));

    for (const [pid, kw, cooling, acousticPkg] of [
      ['3038820006', 1000, 'dry_yard_600', true],
      ['1010950029', 500, 'dry_yard_600', true],
      ['2023930016', 1000, 'dry_yard_600', false],
    ] as const) {
      const repAc = underwriteParcel(parcelById.get(pid)!, {
        podItKw: kw,
        stack: { ...DEFAULT_POD_STACK, cooling, acousticPkg },
        includeMonteCarlo: false,
      });
      const acBlob = [...repAc.thermal.blockers, ...repAc.thermal.warnings].join(' | ');
      expect(acBlob).not.toContain('(+0.0 dB)');
      expect(acBlob).not.toMatch(/\b(\d+(?:\.\d+)?)\s*dBA?\s*>\s*\1\s*dBA?\b/);
    }

    const cliffAudit = auditTariffCliffs({
      utility: 'CONED',
      hostPeakKw: 100.1,
      podWallKw: 400,
      podLoadFactor: 0.85,
    });
    const cliffBlob = cliffAudit.warnings.join(' | ');
    expect(cliffBlob).not.toContain('500 kW > 500 kW');
    expect(cliffBlob).not.toContain('+300–500 kW');
    expect(cliffBlob).toContain('+400 kW');
    expect(cliffBlob).toContain('85% LF');

    expect(formatSignedCurrency(-1.25, 1)).toBe('-$1.3');
    expect(formatSignedCurrency(1.25, 1)).toBe('+$1.3');
    expect(formatSignedCurrency(-0.05, 1)).toBe('-$0.1');
    expect(formatSignedCurrency(0.05, 1)).toBe('+$0.1');
    expect(formatCurrency(-1.25, 1)).toBe('-$1.3');
    expect(formatSignedDeficitKw(-0.2)).toBe('-0.2');

    // (5) Explicit boxCount propagation (podItKw: 350, boxCount: 2), dynamic UPS/PSF text, Manhattan CRT 96th St slope, LL97/tax/header honesty, SVG 0.98 PF & URL hash replay
    const custom2BoxRfp: RfpSpec = { ...rfp1, podItKw: 350, boxCount: 2 };
    const pWin1 = parcelById.get('2049530056')!;
    const st2Box = buildOptimalStackForParcel(custom2BoxRfp, pWin1, custom2BoxRfp.targetLiveDays);
    const sim2Box = runSimulation(custom2BoxRfp, pWin1, st2Box, [], null);
    const base1Box = underwriteParcel(pWin1, { podItKw: 350, stack: st2Box });
    const res2Box = resolveExportReport(base1Box, sim2Box);
    expect(res2Box.boxCount).toBe(2);
    expect(res2Box.thermal.fireUps.upsKwh).toBeCloseTo(133.6, 6);
    expect(res2Box.thermal.aug96Point.auxKw).toBeCloseTo(3.0, 6);
    expect(res2Box.monteCarlo?.p90Days).toBeCloseTo(sim2Box.monteCarlo.p90Days, 9);

    const customUps50 = evaluateFireUpsGate({
      jur: 'NYC',
      ups: 'vrla_65kwh',
      upsKwh: 50,
      boxCount: 2,
      podItKw: 500,
    });
    expect(customUps50.proof.statutoryBasis).toContain('50.0 kWh');
    expect(customUps50.proof.statutoryBasis).toContain('2 × 50.0 kWh (100.0 kWh)');
    expect(customUps50.proof.statutoryBasis).not.toContain('66.8');
    expect(customUps50.proof.statutoryBasis).not.toContain('133.6');

    // Implicit undefined vs explicit upsKwh: 66.8 hash to the identical canonical MC & SIM seeds
    const stImplicitUps: PodStackConfig = { ...st2Box, upsKwh: undefined };
    const stExplicitUps: PodStackConfig = { ...st2Box, upsKwh: 66.8 };
    const simImp = runSimulation(rfp1, pWin1, stImplicitUps, [], null);
    const simExp = runSimulation(rfp1, pWin1, stExplicitUps, [], null);
    expect(simImp.seedHex).toBe(simExp.seedHex);
    expect(simImp.monteCarlo.seedHex).toBe(simExp.monteCarlo.seedHex);

    // Non-heavy G1 upper-floor 350 kW Site-Walk Step 3 cites 125 psf (never "250 psf Cap")
    const pNonHeavyG1: ParcelRecord = { ...pWin1, bldgClass: 'G1' };
    const repG1Upper = underwriteParcel(pNonHeavyG1, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, floorLevel: 1 },
    });
    const walkG1Upper = buildPhysicalSiteWalkProtocol(repG1Upper);
    expect(walkG1Upper[2]?.modelledStatus).toBe('FAIL');
    expect(walkG1Upper[2]?.requirement).toContain('125 psf');
    expect(walkG1Upper[2]?.requirement).not.toContain('250 psf Cap');
    expect(walkG1Upper[2]?.modelledSummary).not.toContain('250 psf elevated-loft');

    // Manhattan CRT 96th St Hudson-to-East-River slope: 137 W 89th St (1012200010) === true, 345 E 104th St (1016760020) === false
    expect(isManhattanCrtZone(parcelById.get('1012200010')!)).toBe(true);
    expect(isManhattanCrtZone(parcelById.get('1016760020')!)).toBe(false);

    // LL97 antemyth_indemnity never labeled "Tier 4 REC drag"; NYC tax exemption proof tagged [ASSUMED IN RUN]; export headers avoid overclaim
    const p100029 = parcelById.get('1000290086')!;
    const repIndemnity = underwriteParcel(p100029, {
      podItKw: 400,
      stack: { ...DEFAULT_POD_STACK, ll97Strategy: 'antemyth_indemnity' },
    });
    expect(repIndemnity.gates[2].warnings.join(' | ')).not.toContain('Tier 4 REC drag');
    const nycProofsBlob = JSON.stringify(buildParcelHeadlineProofs(repIndemnity));
    expect(nycProofsBlob).toContain('ASSUMED IN RUN');
    const mdCleanHeaders = buildOriginationMarkdown(repIndemnity, provenance, null);
    expect(mdCleanHeaders).not.toContain('| Verified Value |');
    expect(mdCleanHeaders).not.toContain('Utility Territory Verified [REC]');

    // computeBoxElevationLayout uses 0.98 POD_POWER_FACTOR (no false overload on 1007840071 @ 500 kW) and dynamic per-box UPS label on RFP-03
    const p100784 = parcelById.get('1007840071')!;
    const rep100784 = underwriteParcel(p100784, { podItKw: 500 });
    expect(rep100784.gates[0].status).not.toBe('FAIL');
    const layout100784 = computeBoxElevationLayout(rep100784);
    expect(layout100784.committedKva).toBeLessThanOrEqual(layout100784.serviceKva + 1e-6);
    expect(layout100784.breakerUsedPct).toBeLessThanOrEqual(100);

    const opt3 = solveParetoOptimal(rfp3, allParcels)!;
    const pOpt3 = parcelById.get(opt3.parcelId)!;
    const simOpt3 = runSimulation(rfp3, pOpt3, opt3.stack, [], opt3);
    const layoutOpt3 = computeBoxElevationLayout(
      resolveExportReport(underwriteParcel(pOpt3, { podItKw: rfp3.podItKw }), simOpt3),
    );
    expect(layoutOpt3.upsLabel).not.toContain('133.6 kWh (<=70 kWh)');

    // URL hash round-trip across all 4 RFP optimal winners preserves assumesHost12MoIdr, dualIsoFailover & isHighTension
    for (const rfp of Object.values(CUSTOMER_RFPS)) {
      const opt = solveParetoOptimal(rfp, allParcels)!;
      const pOpt = parcelById.get(opt.parcelId)!;
      const simBefore = runSimulation(rfp, pOpt, opt.stack, [], opt);
      const hash = encodeAppStateToHash({
        mode: 'simulator',
        theme: 'dark',
        parcelId: opt.parcelId,
        viewMode: 'reality',
        atlasKw: 500,
        atlasCooling: 'dry_1000_w45',
        atlasBattery: 'vrla_68',
        rfpId: rfp.id,
        cooling: opt.stack.cooling,
        itClass: opt.stack.itClass,
        battery: opt.stack.ups,
        tapTopology: opt.stack.tapTopology,
        contract: opt.stack.occupancy,
        lienWaiverUcc1: opt.stack.lienWaiverUcc1,
        snda: opt.stack.snda,
        ll97Strategy: opt.stack.ll97Strategy,
        ownerHasDecarbPlan: opt.stack.ownerHasDecarbPlan ?? false,
        powerBilling: opt.stack.powerBilling,
        acousticPkg: opt.stack.acousticPkg,
        bidDays: opt.stack.bidDays,
        showOptimalDiff: false,
        assumesHost12MoIdr: opt.stack.assumesHost12MoIdr,
        dualIsoFailover: opt.stack.dualIsoFailover,
        isHighTension: opt.stack.isHighTension,
        seedHex: simBefore.seedHex,
      });
      const dec = decodeHashToAppState(hash);
      expect(dec.assumesHost12MoIdr).toBe(true);
      expect(dec.dualIsoFailover).toBe(false);
      expect(dec.isHighTension).toBe(opt.stack.isHighTension);
      const replayedStack: PodStackConfig = {
        ...DEFAULT_POD_STACK,
        cooling: dec.cooling!,
        itClass: dec.itClass!,
        ups: dec.battery!,
        tapTopology: dec.tapTopology!,
        occupancy: dec.contract!,
        lienWaiverUcc1: dec.lienWaiverUcc1!,
        snda: dec.snda!,
        ll97Strategy: dec.ll97Strategy!,
        ownerHasDecarbPlan: dec.ownerHasDecarbPlan!,
        powerBilling: dec.powerBilling!,
        acousticPkg: dec.acousticPkg!,
        bidDays: dec.bidDays!,
        assumesHost12MoIdr: dec.assumesHost12MoIdr!,
        dualIsoFailover: dec.dualIsoFailover!,
        isHighTension: dec.isHighTension!,
      };
      const simAfter = runSimulation(rfp, pOpt, replayedStack, [], opt);
      expect(simAfter.grade).toBe(simBefore.grade);
      expect(simAfter.actualLiveDays).toBe(simBefore.actualLiveDays);
      expect(simAfter.seedHex).toBe(simBefore.seedHex);
    }
  }, 30_000);

  it('15. High-Tension Pareto, Lossless Cache/Seeds, 21,928-Combo Mode 1/2 Acoustic Parity, Formatting & Legal Scoping', () => {
    const rfp1 = CUSTOMER_RFPS['RFP-01'];
    const rfp2 = CUSTOMER_RFPS['RFP-02'];
    const rfp3 = CUSTOMER_RFPS['RFP-03'];
    const rfp4 = CUSTOMER_RFPS['RFP-04'];

    // (F01) RFP-03 High-Tension Pareto optimality on PSE&G primary tariff beats LT 2009_516_1.02 and >= 0707_1402_2 HT
    const optRfp3 = solveParetoOptimal(rfp3, allParcels)!;
    const p0707 = parcelById.get('0707_1402_2')!;
    const opt0707 = solveParetoOptimal(rfp3, [p0707])!;
    expect(optRfp3.jur).toBe('NJ');
    expect(optRfp3.stack.isHighTension).toBe(true);
    expect(opt0707.stack.isHighTension).toBe(true);
    expect(opt0707.utilityScore).toBeGreaterThan(0.73);
    expect(optRfp3.utilityScore).toBeGreaterThanOrEqual(opt0707.utilityScore - 1e-9);

    // (F02) LL97 strategy invariance of canonical MC PRNG & utility score on uncovered NYC parcel 2049530056
    const p2049 = parcelById.get('2049530056')!;
    for (const rfp of [rfp1, rfp2, rfp4]) {
      const baseOpt = buildOptimalStackForParcel(rfp, p2049, rfp.targetLiveDays);
      const simTier4 = runSimulation(rfp, p2049, { ...baseOpt, ll97Strategy: 'tier4_rec' }, [], null);
      const simIndem = runSimulation(rfp, p2049, { ...baseOpt, ll97Strategy: 'antemyth_indemnity' }, [], null);
      const simUnsh = runSimulation(rfp, p2049, { ...baseOpt, ll97Strategy: 'unshielded' }, [], null);
      expect(simIndem.monteCarlo.seedHex).toBe(simTier4.monteCarlo.seedHex);
      expect(simUnsh.monteCarlo.seedHex).toBe(simTier4.monteCarlo.seedHex);
      expect(simIndem.actualLiveDays).toBe(simTier4.actualLiveDays);
      expect(simUnsh.actualLiveDays).toBe(simTier4.actualLiveDays);
      expect(simIndem.utilityScore).toBe(simTier4.utilityScore);
      expect(simUnsh.utilityScore).toBe(simTier4.utilityScore);
    }

    // (F03) Lossless String(loadFactor) cache keys in getPrecomputedCoolingOptionsForRfp
    solveParetoOptimal(rfp1, [p2049]); // warm loadFactor 0.9
    const rfpTightLoadFactor: RfpSpec = {
      ...rfp1,
      loadFactor: 0.90004,
      maxAllInPowerUsdKwh: 0.198937,
    };
    const optTightLf = solveParetoOptimal(rfpTightLoadFactor, [p2049])!;
    expect(optTightLf.stack.cooling).toBe('dry_yard_600');
    expect(optTightLf.utilityScore).toBeGreaterThan(0.73);

    // (F04) dualIsoFailover & singleton feasible runs never set noFeasibleOptimum: true
    for (const rfp of [rfp1, rfp2, rfp4]) {
      const dualSim = runSimulation(
        rfp,
        p0707,
        {
          ...buildOptimalStackForParcel(rfp, p0707, rfp.targetLiveDays),
          isHighTension: true,
          dualIsoFailover: true,
        },
        [p0707],
      );
      expect(dualSim.grade).not.toBe('F');
      expect(dualSim.noFeasibleOptimum).toBe(false);
      expect(dualSim.optimalCandidate).not.toBeNull();
      expect(dualSim.paretoEfficiencyPct).not.toBeNull();
    }

    // (F05 & F31) 2028900024 on RFP-04 fails Mode 1 Gate G2, and 0 Mode 1 PASS/MITIGABLE vs Mode 2 acoustic Grade F splits across all 21,928 standard combinations
    const p2028 = parcelById.get('2028900024')!;
    const stackRfp4P2028 = buildOptimalStackForParcel(rfp4, p2028, rfp4.targetLiveDays);
    const uw2028 = underwriteParcel(p2028, {
      podItKw: rfp4.podItKw,
      boxCount: rfp4.boxCount,
      loadFactor: rfp4.loadFactor,
      stack: stackRfp4P2028,
    });
    const sim2028 = runSimulation(rfp4, p2028, stackRfp4P2028, [], null);
    expect(sim2028.events[2]?.hardFailure).toBe(true);
    expect(uw2028.gates[1].status).toBe('FAIL');
    expect(uw2028.overallVerdict).toBe('FAIL');

    let falseMode1AcousticPasses = 0;
    for (const rfp of Object.values(CUSTOMER_RFPS)) {
      const boxCount = rfp.boxCount ?? Math.max(1, Math.ceil(rfp.podItKw / 500));
      // Batch Mode 1 canonical gate check across all 5,482 parcels on standard starter/default equipment
      const starterStack = {
        ...DEFAULT_POD_STACK,
        cooling: (boxCount > 1 ? 'dry_yard_1000' : 'dry_yard_600') as CoolingTopology,
        bidDays: rfp.targetLiveDays,
      };
      const batch = evaluateCanonicalGateBatch(
        allParcels,
        rfp.podItKw,
        starterStack,
        rfp.loadFactor,
        boxCount,
      );
      for (let i = 0; i < allParcels.length; i++) {
        const p = allParcels[i]!;
        const ev = batch[i]!;
        if (ev.g2 !== 'FAIL') {
          const therm = evaluateParcelThermalPhysical(p, {
            podItKw: rfp.podItKw,
            boxCount,
            cooling: starterStack.cooling,
            itClass: starterStack.itClass,
            fwsGlycolPct: starterStack.fwsGlycolPct,
            ups: starterStack.ups,
            upsKwh: starterStack.upsKwh,
            acousticPkg: starterStack.acousticPkg,
            floorLevel: starterStack.floorLevel,
            skipProof: true,
          });
          const mit = evaluatePeakAcousticMitigation({
            parcel: p,
            cooling: starterStack.cooling,
            hasAcousticPkg: starterStack.acousticPkg,
            boxCount,
            peakEnvelopeFanSpeedRatio: therm.peakEnvelopeFanSpeedRatio,
            envelopePeakAcoustic: therm.envelopePeakAcoustic,
            skipProof: true,
          });
          if (mit.hardFailure) {
            falseMode1AcousticPasses++;
          }
        }
      }
    }
    expect(falseMode1AcousticPasses).toBe(0);

    // computeAcousticContourLayout checks passesZrLotLine125Hz & peakEnvelopeFanSpeedRatio
    const syntheticZrFailParcel: ParcelRecord = {
      ...p2049,
      zoning: 'M1-1',
      adjResZone: true,
      distToResFt: 260,
      lotSf: 1_225, // 0.5 * sqrt(1225) -> min 35 ft lot line while residential window is 260 ft away
      resOverlooks: false,
    };
    const zrFailReport = underwriteParcel(syntheticZrFailParcel, {
      podItKw: 1000,
      boxCount: 2,
      stack: { ...DEFAULT_POD_STACK, cooling: 'dry_yard_1000', acousticPkg: false },
    });
    if (
      zrFailReport.thermal.acoustic.passesBroadband &&
      !zrFailReport.thermal.acoustic.passesZrLotLine125Hz
    ) {
      const contourLay = computeAcousticContourLayout(zrFailReport);
      expect(contourLay.passes).toBe(false);
    }

    // (F06, F24, F25, F26, F27, F28) Formatting, maxDecimals, cleanNegZero, UPS labels & lossless seed hashing
    const [d3Lhs, d3Rhs] = formatDisplayComparison(1.0004, '>', 1.0, 1, 3);
    expect(d3Lhs.split('.')[1]?.length ?? 0).toBeLessThanOrEqual(3);
    expect(d3Rhs.split('.')[1]?.length ?? 0).toBeLessThanOrEqual(3);
    expect(formatDisplayComparison(42.04, '>', 42.0, 1)).toEqual(['42.04', '42.00']);

    // Zero contradictory or equal-looking strict inequalities on 0212_71_6, 2030440073, 1010940023
    for (const [pid, rfp, cooling, acousticPkg] of [
      ['0212_71_6', rfp3, 'adiabatic_600', false],
      ['2030440073', rfp1, 'dry_yard_1000', true],
      ['1010940023', rfp3, 'dry_yard_1000', false],
    ] as const) {
      const p = parcelById.get(pid)!;
      const st: PodStackConfig = {
        ...DEFAULT_POD_STACK,
        cooling,
        acousticPkg,
        bidDays: rfp.targetLiveDays,
      };
      const rep = underwriteParcel(p, {
        podItKw: rfp.podItKw,
        boxCount: rfp.boxCount,
        loadFactor: rfp.loadFactor,
        stack: st,
      });
      const sim = runSimulation(rfp, p, st, [], null);
      const walk = buildPhysicalSiteWalkProtocol(rep, sim);
      const texts = [
        rep.gates[1].headline,
        rep.gates[1].detail,
        ...rep.gates[1].blockers,
        ...rep.gates[1].warnings,
        sim.events[2]?.summary ?? '',
        walk[3]?.modelledSummary ?? '',
      ].join('\n');
      expect(texts).not.toMatch(/(\d+\.\d+)\s*(?:dBA|dB)\s*>\s*\1\b/);
      expect(texts).not.toContain('<= 45.0 dBA (§ 24-227(b)), exceeding 42.0 dBA conservative cluster design target (45.01');
    }

    // AcousticContourSvg cleanNegZero eliminates -0.0 dB on 3053930027 (350 kW, trim_chiller_600, W32)
    const p3053 = parcelById.get('3053930027')!;
    const rep3053 = underwriteParcel(p3053, {
      podItKw: 350,
      boxCount: 1,
      stack: { ...DEFAULT_POD_STACK, cooling: 'trim_chiller_600', itClass: 'W32', acousticPkg: false },
    });
    const contour3053 = computeAcousticContourLayout(rep3053);
    const marginStr3053 = cleanNegZero(contour3053.marginDb, 0.05).toFixed(1);
    const fanDeltaStr3053 = cleanNegZero(contour3053.fanDeltaDb, 0.05).toFixed(1);
    expect(marginStr3053).not.toBe('-0.0');
    expect(fanDeltaStr3053).not.toBe('-0.0');

    // buildOptimalDiffArc uses canonical formatSignedCurrency
    const baseSim2049 = runSimulation(rfp1, p2049, optRfp3.stack, [], optRfp3);
    for (const [gain, expectedStr] of [
      [-1.5, '-$2/kW-mo'],
      [-0.5, '-$1/kW-mo'],
    ] as const) {
      const arc = buildOptimalDiffArc({
        ...baseSim2049,
        optimalCandidate: optRfp3,
        optimalDiff: {
          marginGainKwMo: gain,
          daySavings: 0,
          ll97SavingsYr: 0,
          powerDeltaUsdKwh: 0,
        },
      });
      expect(arc?.deltaSummary).toContain(expectedStr);
    }

    // formatUpsArchitecture & computeBoxElevationLayout boundary precision
    expect(formatUpsArchitecture('vrla_65kwh', 70.01)).toContain('70.01 kWh/unit > 70.00 kWh cap');
    const liionExact1 = underwriteParcel(p2049, {
      podItKw: 350,
      boxCount: 1,
      stack: { ...DEFAULT_POD_STACK, ups: 'liion_bess', upsKwh: 1.0 },
    });
    expect(liionExact1.thermal.fireUps.violatedStatute).toBeNull();
    expect(computeBoxElevationLayout(liionExact1).upsLabel).not.toContain('>1 kWh NYC!');
    expect(computeBoxElevationLayout(liionExact1).upsLabel).toContain('<5m ride-through');
    const liion101 = underwriteParcel(p2049, {
      podItKw: 350,
      boxCount: 1,
      stack: { ...DEFAULT_POD_STACK, ups: 'liion_bess', upsKwh: 1.01 },
    });
    expect(computeBoxElevationLayout(liion101).upsLabel).toContain(
      'LI-ION 1.01 kWh (>1.00 kWh NYC!)',
    );
    const vrla7001 = underwriteParcel(p2049, {
      podItKw: 350,
      boxCount: 1,
      stack: { ...DEFAULT_POD_STACK, ups: 'vrla_65kwh', upsKwh: 70.01 },
    });
    expect(computeBoxElevationLayout(vrla7001).upsLabel).toContain('VRLA 70.01 kWh (>70.00 kWh)');

    // Lossless numeric seed hashing & explicit boxCount in computeExportScenarioSeedHex
    const simVrla7000 = runSimulation(
      rfp1,
      p2049,
      { ...DEFAULT_POD_STACK, ups: 'vrla_65kwh', upsKwh: 70.0 },
      [],
      null,
    );
    const simVrla7001 = runSimulation(
      rfp1,
      p2049,
      { ...DEFAULT_POD_STACK, ups: 'vrla_65kwh', upsKwh: 70.01 },
      [],
      null,
    );
    expect(simVrla7000.seedHex).not.toBe(simVrla7001.seedHex);
    expect(simVrla7000.monteCarlo.seedHex).not.toBe(simVrla7001.monteCarlo.seedHex);
    const repBox1 = underwriteParcel(p2049, { podItKw: 500, boxCount: 1 });
    const repBox2 = underwriteParcel(p2049, { podItKw: 500, boxCount: 2 });
    expect(computeExportScenarioSeedHex(repBox1, null)).not.toBe(
      computeExportScenarioSeedHex(repBox2, null),
    );

    // (F07) Lawful downstream_2nd_ocpd DOB EPR queue duration (>30d slip) never accuses user of 1 RCNY § 4000-01 violation
    const p10025 = parcelById.get('1002500001')!;
    const simLawfulEpr = runSimulation(
      rfp3,
      p10025,
      { ...buildOptimalStackForParcel(rfp3, p10025, rfp3.targetLiveDays), tapTopology: 'downstream_2nd_ocpd' },
      [],
      null,
    );
    expect(simLawfulEpr.slippageDays).toBeGreaterThan(30);
    expect(simLawfulEpr.grade).toBe('F');
    expect(simLawfulEpr.violatedStatutes.some((s) => s.includes('4000-01'))).toBe(false);

    // (F08) RFP-02 requiresZoneX adds +0d flood platform delay on SFHA parcel 0203_228_5
    const p0203Sfha = parcelById.get('0203_228_5')!;
    const simSfhaRfp2 = runSimulation(
      rfp2,
      p0203Sfha,
      buildOptimalStackForParcel(rfp2, p0203Sfha, rfp2.targetLiveDays),
      [],
      null,
    );
    const simSfhaRfp3 = runSimulation(
      rfp3,
      p0203Sfha,
      buildOptimalStackForParcel(rfp3, p0203Sfha, rfp3.targetLiveDays),
      [],
      null,
    );
    expect(simSfhaRfp2.monteCarlo.components.structuralAcousticDays).toBe(0);
    expect(simSfhaRfp3.monteCarlo.components.structuralAcousticDays).toBeGreaterThanOrEqual(15);

    // (F09) Contractual deadline Math.min(bidDays, targetLiveDays) governs breachProbAtBid & BidCurveSvg shading
    const stackBid60 = buildOptimalStackForParcel(rfp1, p2049, 60);
    const simBid60 = runSimulation(rfp1, p2049, stackBid60, [], null);
    const simBid240 = runSimulation(rfp1, p2049, { ...stackBid60, bidDays: 240 }, [], null);
    expect(simBid240.monteCarlo.breachProbAtBid).toBe(simBid60.monteCarlo.breachProbAtBid);
    expect(simBid240.monteCarlo.breachProbAtBid).toBeGreaterThan(0.1);
    const bidLay60 = computeBidCurveLayout(simBid60.monteCarlo, 60, rfp1.targetLiveDays);
    const bidLay240 = computeBidCurveLayout(simBid240.monteCarlo, 240, rfp1.targetLiveDays);
    expect(bidLay240.bars.filter((b) => b.isPastBid).length).toBe(
      bidLay60.bars.filter((b) => b.isPastBid).length,
    );

    // (F10) Year-2 Event 5 uses dedicated 'legal-collateral-shield' proof, never permitting proof fallback
    const simOpt3 = runSimulation(rfp3, p0707, optRfp3.stack, [], optRfp3);
    expect(simOpt3.events[4]?.proof.id).toBe('legal-collateral-shield');
    expect(simOpt3.events[0]?.proof.id).toBe('legal-permit-nj-ucc');

    // (F11/F12 & F22) 1007870084 preserves 2030 LL97 WARN when ownerHasDecarbPlan is true; computeWaterfallSummary failG3 counts only FAIL
    const p100787 = parcelById.get('1007870084')!;
    const uw100787NoDecarb = underwriteParcel(p100787, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, ll97Strategy: 'tier4_rec', ownerHasDecarbPlan: false },
    });
    const uw100787Decarb = underwriteParcel(p100787, {
      podItKw: 350,
      stack: { ...DEFAULT_POD_STACK, ll97Strategy: 'tier4_rec', ownerHasDecarbPlan: true },
    });
    expect(uw100787NoDecarb.gates[2].status).toBe('WARN');
    expect(uw100787Decarb.gates[2].status).toBe('WARN');
    const allScopeIndices = allParcels.map((_, idx) => idx);
    const wfNoDecarb = computeWaterfallSummary(
      evaluateAtlasBatch(allParcels, 500, 'dry_1000_w45', 'vrla_68'),
      allScopeIndices,
      500,
    );
    expect(wfNoDecarb.stages.find((s) => s.id === 'G3')?.failedGateCount).toBe(0); // tier4_rec without ownerHasDecarbPlan has 0 G3 FAILs (only WARNs)

    // (F14..F17 & F21) $250k exact CRT note, Class 4B Loft Lien caveat, <96th St CRT scoping, active compliance regime proofs & NAIVE_BENCHMARK_WATTS_PER_SF
    expect(NAIVE_BENCHMARK_WATTS_PER_SF).toBe(4.0);
    const crtExact250 = computeCrtLiability({
      jur: 'NYC',
      crtZone: true,
      occupancy: 'non_exclusive_license',
      baseSpaceRentUsdYr: 250_000,
      annualPowerReimbUsdYr: 0,
      powerBilling: 'cost_reimb',
    });
    expect(crtExact250.annualCrtUsd).toBe(0);
    expect(crtExact250.note).toContain('At/below $250k statutory credit threshold');

    const repNjNoWaiver = underwriteParcel(p0707, {
      podItKw: 820,
      boxCount: 2,
      stack: { ...DEFAULT_POD_STACK, lienWaiverUcc1: false },
    });
    const checklistNjNoWaiver = buildLegalShieldChecklist(repNjNoWaiver, null);
    expect(checklistNjNoWaiver[0]?.detail).toContain(
      'where Class 4B premises qualify as manufacturing',
    );

    const nonManhattanNyc = allParcels.find((p) => p.jur === 'NYC' && !isManhattanCrtZone(p))!;
    const shieldNonManh = evaluateLegalShield({
      parcel: nonManhattanNyc,
      occupancy: 'irrevocable_exclusive_license',
      lienWaiverUcc1: true,
      snda: true,
      powerBilling: 'cost_reimb',
    });
    const shieldManh = evaluateLegalShield({
      parcel: p100787,
      occupancy: 'irrevocable_exclusive_license',
      lienWaiverUcc1: true,
      snda: true,
      powerBilling: 'cost_reimb',
    });
    expect(shieldNonManh.warnings.some((w) => w.includes('CRT'))).toBe(false);
    expect(shieldManh.warnings.some((w) => w.includes('CRT'))).toBe(true);

    const doraOnlyShield = evaluateLegalShield({
      parcel: p2049,
      occupancy: 'non_exclusive_license',
      lienWaiverUcc1: true,
      snda: true,
      powerBilling: 'cost_reimb',
      complianceRegimes: ['DORA'],
    });
    expect(doraOnlyShield.proofs.some((pr) => pr.id === 'legal-eu-dora')).toBe(true);
    expect(doraOnlyShield.proofs.some((pr) => pr.id === 'legal-gdpr-cloud-act')).toBe(false);
    expect(doraOnlyShield.proofs.some((pr) => pr.id === 'legal-eu-ai-act')).toBe(false);
  });
});
