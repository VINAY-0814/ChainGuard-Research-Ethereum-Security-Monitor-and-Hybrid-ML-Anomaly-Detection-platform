export type TxStatus = 'confirmed' | 'pending' | 'reverted' | 'dropped';

export type RiskCategory = 'Low' | 'Medium' | 'High' | 'Insufficient Data';

export type ScoringPathway = 'Full Temporal Ensemble' | 'Cold-Start Structural' | 'Insufficient Data';

export type WalletArchetype =
  | 'normal_user'
  | 'defi_trader'
  | 'phishing_drainer'
  | 'flashloan_exploiter'
  | 'mixer_launderer'
  | 'cold_start_attacker'
  | 'live_mainnet'
  | 'uploaded_csv';

export interface RawTransaction {
  hash: string;
  blockNumber: number;
  timestamp: number; // Unix seconds
  sender: string;
  receiver: string | null; // null for contract creation
  valueEth: number;
  gasLimit: number;
  gasPriceGwei: number;
  gasUsed: number;
  status: TxStatus;
  calldataBytes: number;
  calldataEntropy: number;
  isContractCreation: boolean;
  isApprovalCall: boolean;
  nonce: number;
  label: 0 | 1 | null; // 0 = verified benign, 1 = verified illicit, null = unlabelled
  labelSource: string;
  archetype: WalletArchetype;
}

export interface EngineeredFeatures {
  // Structural / cold-start available features (available even at tx #1)
  valueLog: number;
  gasPriceRatio: number;
  gasUtilization: number;
  calldataLog: number;
  calldataEntropy: number;
  isContractCreation: number;
  isApprovalCall: number;
  isReverted: number;
  // Temporal / multi-step sequence features (computed over wallet window W)
  senderTxCount: number;
  interArrivalLog: number;
  rollingValueZScore: number;
  rollingGasSpike: number;
  counterpartyFanout: number;
  burstVelocity: number;
}

export interface FeatureContribution {
  featureKey: keyof EngineeredFeatures;
  label: string;
  rawValue: number;
  contribution: number; // Signed log-odds / probability delta
}

export interface ScoredTransaction extends RawTransaction {
  features: EngineeredFeatures;
  riskScore: number | null; // Calibrated probability [0, 1], or null if Insufficient Data
  riskCategory: RiskCategory;
  scoringPathway: ScoringPathway;
  rfScore: number | null;
  gbdtScore: number | null;
  temporalScore: number | null;
  attributions: FeatureContribution[];
}

export type SplitStrategy = 'wallet_grouped_time' | 'naive_time';

export type ColdStartMode = 'structural_fallback' | 'mark_insufficient';

export interface ExperimentConfig {
  splitStrategy: SplitStrategy;
  coldStartMode: ColdStartMode;
  minHistory: number;
  sequenceWindow: number;
  gbdtWeight: number; // Ensemble weight for GBDT vs Temporal (0..1)
  autoThresholds: boolean;
  manualMediumThreshold: number;
  manualHighThreshold: number;
  calibrationEnabled: boolean;
}

export interface CurvePoint {
  x: number; // FPR for ROC, Recall for PR
  y: number; // TPR for ROC, Precision for PR
  threshold: number;
}

export interface CalibrationBin {
  binLabel: string;
  meanPredicted: number;
  fractionPositive: number;
  count: number;
}

export interface ModelMetrics {
  modelId: 'random_forest' | 'gbdt_xgboost' | 'temporal_bilstm' | 'hybrid_ensemble';
  modelName: string;
  architectureNote: string;
  accuracy: number;
  precision: number;
  recall: number;
  f1: number;
  rocAuc: number;
  prAuc: number;
  brierScore: number;
  ece: number; // Expected Calibration Error
  confusionMatrix: [[number, number], [number, number]]; // [[TN, FP], [FN, TP]]
  rocCurve: CurvePoint[];
  prCurve: CurvePoint[];
  calibrationBins: CalibrationBin[];
  coldStartRecall: number;
  coldStartCaught: number;
  coldStartTotal: number;
  trainTimeMs: number;
}

export interface GlobalFeatureImportance {
  featureKey: keyof EngineeredFeatures;
  label: string;
  importance: number; // Normalized 0..1
  group: 'Structural (Cold-Start)' | 'Temporal Sequence';
}

export interface LeakageAuditSummary {
  overlappingWalletsTrainTest: number;
  totalTestWallets: number;
  overlapRatio: number;
  naiveSplitF1: number;
  groupedSplitF1: number;
  f1InflationGap: number;
  naiveSplitRocAuc: number;
  groupedSplitRocAuc: number;
}

export interface ExperimentResult {
  config: ExperimentConfig;
  datasetName: string;
  totalRecords: number;
  labelledRecords: number;
  trainCount: number;
  valCount: number;
  testCount: number;
  mediumThreshold: number;
  highThreshold: number;
  models: ModelMetrics[];
  featureImportances: GlobalFeatureImportance[];
  leakageAudit: LeakageAuditSummary;
  scoredTransactions: ScoredTransaction[];
  trainedAtIso: string;
}

export type AlertStatus = 'Unreviewed' | 'Confirmed Illicit' | 'False Positive' | 'Escalated';

export interface AlertTriageRecord {
  hash: string;
  status: AlertStatus;
  note: string;
  updatedAt: string;
}

export interface LegacyTrafficRow {
  packet_size: number;
  transaction_rate: number;
  latency_ms: number;
  failed_logins: number;
  gas_used: number;
  connection_count: number;
  label: 0 | 1 | 2;
}
