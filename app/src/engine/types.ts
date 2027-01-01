/**
 * Canonical TypeScript domain types for ANTEMYTH // DATUM.
 * Defines strict parcel schema, provenance badges, underwriting gate structures, and simulation contracts.
 */

export type ProvCode = 'REC' | 'MET' | 'DER' | 'MOD' | 'REDACTED' | 'UNAVAIL';

export type ProofTier = 'REC' | 'MET' | 'TAR' | 'STAT' | 'PHYS' | 'MOD';

export type Jurisdiction = 'NYC' | 'NJ';

export type UtilityCode = 'CONED' | 'PSEG' | 'RECO' | 'JCPL' | 'MUNI';

export type IsoZone = 'NYISO_J' | 'PJM_PS' | 'PJM_RECO' | 'PJM_JCPL';

export type DobSwitchTier = 'NONE' | '201-600A' | '601-1200A' | '>1200A';

export type FloodZone = 'X' | 'X500' | 'AE' | 'VE' | 'A' | 'AO' | 'AH';

export type IxpId =
  | '60HUD'
  | '111_8TH'
  | '32AOFA'
  | 'EQX_NY4'
  | 'CS_NY2'
  | '165HALSEY';

export type GateStatus = 'PASS' | 'WARN' | 'FAIL';

export interface ParcelRecord {
  readonly id: string;
  readonly jur: Jurisdiction;
  readonly submarket: string;
  readonly muni: string;
  readonly addr: string;
  readonly lat: number;
  readonly lon: number;
  readonly owner: string;
  readonly ownerProv: 'REC' | 'REDACTED';
  readonly mailAddr: string | null;
  readonly zoning: string;
  readonly bldgClass: string;
  readonly landUse: string;
  readonly bldgSf: number;
  readonly areaProv: 'REC' | 'MOD';
  readonly lotSf: number;
  readonly floors: number | null;
  readonly yearBuilt: number | null;
  readonly imprvtVal: number | null;
  readonly njseaFlag: boolean;
  readonly njUezFlag: boolean;
  readonly crtZone: boolean;
  readonly ll84Year: number | null;
  readonly espmType: string | null;
  readonly annualKwh: number | null;
  readonly kwhProv: 'MET' | 'MOD';
  readonly peakKw: number | null;
  readonly peakProv: 'MET' | 'DER' | 'MOD';
  readonly loadFactor: number | null;
  readonly peakMonth: string | null;
  readonly augSeasonality: number | null;
  readonly ghgTons: number | null;
  readonly isCampusAlloc: boolean;
  readonly sameLotGsf: number;
  readonly utility: UtilityCode;
  readonly isoZone: IsoZone;
  readonly conedNet: string | null;
  readonly conedLsrv: boolean;
  readonly conedNws: boolean;
  readonly coned460vDistFt: number | null;
  readonly coned460vCap: string | null;
  readonly coned460vCount250m: number;
  readonly gridProv: 'REC' | 'UNAVAIL';
  readonly dobSwitchTier: DobSwitchTier;
  readonly dobFloorKva: number;
  readonly dobUtilNotify: boolean;
  readonly dobJobCount: number;
  readonly dobLatestDate: string | null;
  readonly serviceProv: 'REC' | 'MOD';
  readonly floodZone: FloodZone;
  readonly sfha: boolean;
  readonly bfeFt: number | null;
  readonly floodProv: 'REC' | 'DER';
  readonly distToResFt: number;
  readonly nearestResZone: string | null;
  readonly adjResZone: boolean;
  readonly resOverlooks: boolean;
  readonly nearestIxpId: IxpId;
  readonly nearestIxpKm: number;
  readonly dist60HudKm: number;
  readonly dist111EighthKm: number;
  readonly distNy4Km: number;
}

export interface ParcelsCalibration {
  readonly validPeakSampleN: number;
  readonly validLfSampleN: number;
  readonly peakWattsPerSfP25: number;
  readonly peakWattsPerSfMedian: number;
  readonly peakWattsPerSfP75: number;
  readonly peakWattsPerSfP90: number;
  readonly loadFactorP25: number;
  readonly loadFactorMedian: number;
  readonly loadFactorP75: number;
}

export interface ParcelsDataset {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly calibration: ParcelsCalibration;
  readonly parcels: readonly ParcelRecord[];
}

export interface HubRecord {
  readonly id: IxpId;
  readonly name: string;
  readonly shortName: string;
  readonly address: string;
  readonly jur: Jurisdiction;
  readonly lat: number;
  readonly lon: number;
  readonly peeringdbIds: readonly number[];
  readonly netCount: number;
  readonly ixCount: number;
  readonly role: string;
}

export interface MacroBenchmarkAshburn {
  readonly id: 'ASHBURN_NOVA';
  readonly name: string;
  readonly peeringdbIds: readonly number[];
  readonly lat: number;
  readonly lon: number;
  readonly netCount: number;
  readonly ixCount: number;
  readonly dist60HudKm: number;
  readonly fiberFloorRttMs: number;
  readonly routedL3RttMs: number;
  readonly allInPowerUsdKwhLow: number;
  readonly allInPowerUsdKwhHigh: number;
  readonly allInPowerUsdKwhMid: number;
  readonly interconnectionWaitDays: number;
  readonly ll97AnnualUsd: number;
  readonly sourceNote: string;
}

export interface MacroBenchmarkMilan {
  readonly id: 'MILAN_EU';
  readonly name: string;
  readonly peeringdbIds: readonly number[];
  readonly lat: number;
  readonly lon: number;
  readonly netCount: number;
  readonly ixCount: number;
  readonly industrialGoLiveDays: number;
  readonly allInPowerUsdKwhMid: number;
  readonly sovereigntyFramework: string;
  readonly sourceNote: string;
}

export interface HudsonIsoSeamFeature {
  readonly type: 'Feature';
  readonly properties: {
    readonly westLabel: string;
    readonly eastLabel: string;
  };
  readonly geometry: {
    readonly type: 'LineString';
    readonly coordinates: readonly (readonly [number, number])[];
  };
}

export interface HubsAndBenchmarks {
  readonly schemaVersion: string;
  readonly generatedAt: string;
  readonly fiberModel: {
    readonly vFiberKmPerMs: number;
    readonly smf28ExactKmPerMs: number;
    readonly tortuosity: number;
    readonly switchingOverheadMs: number;
  };
  readonly ixpHubs: readonly HubRecord[];
  readonly macroBenchmarks: {
    readonly ashburn_nova: MacroBenchmarkAshburn;
    readonly milan_eu: MacroBenchmarkMilan;
  };
  readonly hudsonIsoSeam?: HudsonIsoSeamFeature;
}

export interface ProvenanceSourceItem {
  readonly key: string;
  readonly name: string;
  readonly url: string;
  readonly auth: string;
  readonly recordCount: number;
  readonly cachedFile: string;
}

export interface ProvenanceArtifactDigest {
  readonly sha256: string;
  readonly rawBytes: number;
  readonly gzipBytes: number;
}

export interface ProvenanceGapRow {
  readonly attribute: string;
  readonly nyc: string;
  readonly nj: string;
}

export interface ProvenanceManifest {
  readonly project: string;
  readonly schemaVersion: string;
  readonly buildTimestamp: string;
  readonly upstreamSources: readonly ProvenanceSourceItem[];
  readonly counts: {
    readonly totalParcels: number;
    readonly conedNetworks: number;
    readonly conedNwsNetworks: number;
    readonly coned460vTransformers: number;
    readonly ixpHubs: number;
    readonly nycTotal: number;
    readonly nycExemptUnder25k: number;
    readonly nycLl84Matched: number;
    readonly nycMeteredKwh: number;
    readonly nycMeteredPeakValid: number;
    readonly nycDerivedPeak: number;
    readonly nycDobMatched: number;
    readonly nycConedNws: number;
    readonly nycSfha: number;
    readonly njTotal: number;
    readonly njByUtility: Readonly<Record<string, number>>;
    readonly njSeaMeadowlands: number;
    readonly njUez: number;
    readonly njSfha: number;
  };
  readonly empiricalCalibration: {
    readonly validPeakSampleN: number;
    readonly validLfSampleN: number;
    readonly rejectedCorruptPeakCount: number;
    readonly peakWattsPerSfMedian: number;
    readonly loadFactorMedian: number;
  };
  readonly njAreaModel: {
    readonly provenanceTag: string;
    readonly reason: string;
    readonly formula: string;
  };
  readonly dataGapHonestyTable: readonly ProvenanceGapRow[];
  readonly artifacts: Readonly<Record<string, ProvenanceArtifactDigest>>;
  readonly totalDataRawBytes: number;
  readonly totalDataGzipBytes: number;
}

export interface SourceProof {
  readonly id: string;
  readonly metric: string;
  readonly formula: string;
  readonly substitutedInputs: string;
  readonly resultFormatted: string;
  readonly provenanceTier: ProofTier;
  readonly citation: string;
  readonly statutoryBasis: string;
  readonly verbatimExcerpt?: string;
}

export type CoolingTopology =
  | 'dry_yard_600'
  | 'dry_yard_1000'
  | 'adiabatic_600'
  | 'dry_roof_1000'
  | 'trim_chiller_600'
  | 'evap_tower';

export type ItLiquidClass = 'W45' | 'W40' | 'W32';

export type UpsArchitecture = 'vrla_65kwh' | 'flywheel' | 'liion_bess';

export type OccupancyContract =
  | 'non_exclusive_license'
  | 'sublease'
  | 'irrevocable_exclusive_license';

export type ElectricalTapTopology =
  | 'downstream_2nd_ocpd'
  | 'upstream_2nd_ocpd';

export type Ll97Strategy =
  | 'unshielded'
  | 'antemyth_indemnity'
  | 'tier4_rec';

export type PowerBillingStructure = 'cost_reimb' | 'flat_markup';

export interface PodStackConfig {
  readonly cooling: CoolingTopology;
  readonly itClass: ItLiquidClass;
  readonly fwsGlycolPct: number;
  readonly ups: UpsArchitecture;
  readonly upsKwh?: number;
  readonly occupancy: OccupancyContract;
  readonly tapTopology: ElectricalTapTopology;
  readonly lienWaiverUcc1: boolean;
  readonly snda: boolean;
  readonly ll97Strategy: Ll97Strategy;
  readonly powerBilling: PowerBillingStructure;
  readonly bidDays: number;
  readonly acousticPkg: boolean;
  readonly ownerHasDecarbPlan?: boolean;
  readonly hostHasRiderJBIR?: boolean;
  readonly isHighTension?: boolean;
  readonly floorLevel?: number;
  readonly baseRentUsdYr?: number;
  readonly gpuCapexUsd?: number;
  readonly assumesHost12MoIdr?: boolean;
  readonly dualIsoFailover?: boolean;
}

export interface GateResult {
  readonly id: 'G1' | 'G2' | 'G3' | 'G4' | 'G5' | 'G6';
  readonly name: string;
  readonly status: GateStatus;
  readonly headline: string;
  readonly detail: string;
  readonly blockers: readonly string[];
  readonly warnings: readonly string[];
  readonly proofs: readonly SourceProof[];
}

export interface MonteCarloSchedule {
  readonly seed: number;
  readonly seedHex: string;
  readonly draws: number;
  readonly p10Days: number;
  readonly p50Days: number;
  readonly p90Days: number;
  readonly p99Days: number;
  readonly minDays: number;
  readonly maxDays: number;
  readonly breachProbAtBid: number;
  readonly histogramBins: readonly {
    readonly binStart: number;
    readonly binEnd: number;
    readonly count: number;
  }[];
  readonly components: {
    readonly necLoadStudyDays: number;
    readonly utilityAdequacyDays: number;
    readonly permitReviewDays: number;
    readonly structuralAcousticDays: number;
    readonly commissioningDays: number;
  };
}

export type ComplianceRegime =
  | 'HIPAA'
  | 'FINRA_SEC'
  | 'NYDFS_500'
  | 'GDPR_CLOUD_ACT'
  | 'DORA'
  | 'EU_AI_ACT';

export type RfpId = 'RFP-01' | 'RFP-02' | 'RFP-03' | 'RFP-04';

export interface RfpSpec {
  readonly id: RfpId;
  readonly name: string;
  readonly customerArchetype: string;
  readonly podItKw: number;
  readonly boxCount: number;
  readonly loadFactor: number;
  readonly targetIxpIds: readonly IxpId[];
  readonly maxLatencyMs: number;
  readonly maxAllInPowerUsdKwh: number;
  readonly targetLiveDays: number;
  readonly ldPerDayUsd: number;
  readonly revenuePerKwMoUsd: number;
  readonly gpuCapexUsd: number;
  readonly requiredSlaPct: number;
  readonly requiresZoneX: boolean;
  readonly requiresSnda: boolean;
  readonly requiresLienWaiver: boolean;
  readonly complianceRegimes: readonly ComplianceRegime[];
  readonly defaultStagedHint: string;
  readonly trapSummary: string;
}

export interface ShockEvent {
  readonly stepIndex: number;
  readonly timeLabel: string;
  readonly dayOffset: number;
  readonly title: string;
  readonly status: GateStatus;
  readonly delayDaysAdded: number;
  readonly capexDeltaUsd: number;
  readonly annualOpexDeltaUsd: number;
  readonly throughputDeratePct: number;
  readonly hardFailure: boolean;
  readonly violatedStatute: string | null;
  readonly summary: string;
  readonly proof: SourceProof;
}

export type SimGrade = 'A+' | 'A' | 'B' | 'C' | 'F';

export interface ParetoCandidate {
  readonly parcelId: string;
  readonly jur: Jurisdiction;
  readonly submarket: string;
  readonly addr: string;
  readonly lat: number;
  readonly lon: number;
  readonly stack: PodStackConfig;
  readonly utilityScore: number;
  readonly netMargin5YrKwMo: number;
  readonly allInPowerUsdKwh: number;
  readonly actualLiveDays: number;
  readonly p90Days: number;
  readonly fiberRttMs: number;
  readonly ll97AnnualUsd: number;
  readonly capexSalesTaxUsd: number;
}

export interface SimResult {
  readonly seed: number;
  readonly seedHex: string;
  readonly rfp: RfpSpec;
  readonly parcel: ParcelRecord;
  readonly stack: PodStackConfig;
  readonly events: readonly ShockEvent[];
  readonly hardBreaches: readonly string[];
  readonly violatedStatutes: readonly string[];
  readonly actualLiveDays: number;
  readonly slippageDays: number;
  readonly totalLdUsd: number;
  readonly allInPowerUsdKwh: number;
  readonly ll97Annual2024Usd: number;
  readonly ll97Annual2030Usd: number;
  readonly capexSalesTaxUsd: number;
  readonly crtAnnualUsd: number;
  readonly fiberFloorRttMs: number;
  readonly routedL3RttMs: number;
  readonly peakDeratePct: number;
  readonly infraContributionMarginKwMo: number;
  readonly gpuAmortizationKwMo: number;
  readonly netMargin5YrKwMo: number;
  readonly utilityScore: number;
  readonly paretoEfficiencyPct: number | null;
  readonly noFeasibleOptimum: boolean;
  readonly grade: SimGrade;
  readonly gradeLabel: string;
  readonly monteCarlo: MonteCarloSchedule;
  readonly optimalCandidate: ParetoCandidate | null;
  readonly optimalDiff: {
    readonly marginGainKwMo: number;
    readonly daySavings: number;
    readonly ll97SavingsYr: number;
    readonly powerDeltaUsdKwh: number;
  } | null;
  readonly solveTimeMs: number;
}
