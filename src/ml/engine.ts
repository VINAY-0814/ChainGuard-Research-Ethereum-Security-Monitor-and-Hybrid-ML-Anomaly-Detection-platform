import type {
  CalibrationBin,
  CurvePoint,
  EngineeredFeatures,
  ExperimentConfig,
  ExperimentResult,
  FeatureContribution,
  GlobalFeatureImportance,
  LeakageAuditSummary,
  ModelMetrics,
  RawTransaction,
  RiskCategory,
  ScoredTransaction,
  ScoringPathway,
} from '../types/security';

export const STRUCTURAL_FEATURE_KEYS: Array<keyof EngineeredFeatures> = [
  'valueLog',
  'gasPriceRatio',
  'gasUtilization',
  'calldataLog',
  'calldataEntropy',
  'isContractCreation',
  'isApprovalCall',
  'isReverted',
];

export const TEMPORAL_FEATURE_KEYS: Array<keyof EngineeredFeatures> = [
  'senderTxCount',
  'interArrivalLog',
  'rollingValueZScore',
  'rollingGasSpike',
  'counterpartyFanout',
  'burstVelocity',
];

export const ALL_FEATURE_KEYS: Array<keyof EngineeredFeatures> = [
  ...STRUCTURAL_FEATURE_KEYS,
  ...TEMPORAL_FEATURE_KEYS,
];

export const FEATURE_LABELS: Record<keyof EngineeredFeatures, string> = {
  valueLog: 'Log Transfer Value (ETH)',
  gasPriceRatio: 'Gas Price / Network Baseline',
  gasUtilization: 'Gas Utilization Ratio',
  calldataLog: 'Log Calldata Size (Bytes)',
  calldataEntropy: 'Calldata Shannon Entropy',
  isContractCreation: 'Contract Deployment Flag',
  isApprovalCall: 'ERC-20 Approval Method',
  isReverted: 'Execution Reverted Flag',
  senderTxCount: 'Sender Prior Tx Count',
  interArrivalLog: 'Log Inter-Arrival Time (s)',
  rollingValueZScore: 'Rolling Window Value Z-Score',
  rollingGasSpike: 'Rolling Window Gas Spike',
  counterpartyFanout: 'Unique Counterparty Fan-Out',
  burstVelocity: 'Window Burst Velocity (tx/hr)',
};

export const DEFAULT_EXPERIMENT_CONFIG: ExperimentConfig = {
  splitStrategy: 'wallet_grouped_time',
  coldStartMode: 'structural_fallback',
  minHistory: 3,
  sequenceWindow: 5,
  gbdtWeight: 0.58,
  autoThresholds: true,
  manualMediumThreshold: 0.38,
  manualHighThreshold: 0.68,
  calibrationEnabled: true,
};

function sigmoid(z: number): number {
  const clamped = Math.max(-25, Math.min(25, z));
  return 1 / (1 + Math.exp(-clamped));
}

function logit(p: number): number {
  const c = Math.max(1e-5, Math.min(1 - 1e-5, p));
  return Math.log(c / (1 - c));
}

function seededRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Extracts leakage-free structural & W-step rolling temporal features strictly from past history.
 */
export function extractFeatures(
  transactions: RawTransaction[],
  sequenceWindow: number
): EngineeredFeatures[] {
  const indexed = transactions.map((tx, idx) => ({ tx, idx }));
  indexed.sort((a, b) => a.tx.timestamp - b.tx.timestamp || a.idx - b.idx);

  // Rolling network gas baseline (past 30 txs)
  const gasQueue: number[] = [];
  let gasSum = 0;

  // Per-wallet rolling history
  const walletHistory = new Map<
    string,
    {
      timestamps: number[];
      values: number[];
      gasPrices: number[];
      counterparties: Set<string>;
      count: number;
    }
  >();

  const out = new Array<EngineeredFeatures>(transactions.length);

  for (const { tx, idx } of indexed) {
    const baselineGas = gasQueue.length > 0 ? gasSum / gasQueue.length : 22.0;
    const hist = walletHistory.get(tx.sender) || {
      timestamps: [],
      values: [],
      gasPrices: [],
      counterparties: new Set<string>(),
      count: 0,
    };

    const prevCount = hist.count;
    const recentTimes = hist.timestamps.slice(-sequenceWindow);
    const recentVals = hist.values.slice(-sequenceWindow);
    const recentGas = hist.gasPrices.slice(-sequenceWindow);

    const interArrivalSec =
      recentTimes.length > 0 ? Math.max(1, tx.timestamp - recentTimes[recentTimes.length - 1]) : 86400;

    // Rolling value Z-score over past W transactions
    let rollingValueZScore = 0;
    if (recentVals.length >= 2) {
      const mean = recentVals.reduce((a, b) => a + b, 0) / recentVals.length;
      const variance =
        recentVals.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / recentVals.length;
      const std = Math.sqrt(variance) + 0.05;
      rollingValueZScore = Math.max(-3, Math.min(6, (tx.valueEth - mean) / std));
    }

    // Rolling gas spike compared to wallet's own prior average gas
    let rollingGasSpike = tx.gasPriceGwei / Math.max(1, baselineGas);
    if (recentGas.length >= 1) {
      const wMeanGas = recentGas.reduce((a, b) => a + b, 0) / recentGas.length;
      rollingGasSpike = tx.gasPriceGwei / Math.max(1, wMeanGas);
    }

    // Burst velocity: transactions per hour over sliding window
    let burstVelocity = 0;
    if (recentTimes.length >= 1) {
      const spanHours = Math.max(1 / 120, (tx.timestamp - recentTimes[0]) / 3600);
      burstVelocity = Math.min(120, (recentTimes.length + 1) / spanHours);
    }

    // Unique counterparties strictly excluding self-transfers & null contract creations
    const nextFanout =
      tx.receiver && tx.receiver !== tx.sender
        ? new Set([...hist.counterparties, tx.receiver]).size
        : hist.counterparties.size;
    const counterpartyFanout = nextFanout / Math.max(1, prevCount + 1);

    const gasUtil =
      tx.status === 'pending' || tx.status === 'dropped'
        ? Math.min(1, tx.gasLimit > 120000 ? 0.82 : 0.7)
        : Math.min(1, tx.gasUsed / Math.max(1, tx.gasLimit));

    out[idx] = {
      valueLog: Math.log1p(Math.max(0, tx.valueEth)),
      gasPriceRatio: Math.min(10, tx.gasPriceGwei / Math.max(1, baselineGas)),
      gasUtilization: gasUtil,
      calldataLog: Math.log1p(Math.max(0, tx.calldataBytes)),
      calldataEntropy: tx.calldataEntropy,
      isContractCreation: tx.isContractCreation ? 1 : 0,
      isApprovalCall: tx.isApprovalCall ? 1 : 0,
      isReverted: tx.status === 'reverted' ? 1 : 0,
      senderTxCount: prevCount,
      interArrivalLog: Math.log1p(interArrivalSec),
      rollingValueZScore,
      rollingGasSpike: Math.min(8, rollingGasSpike),
      counterpartyFanout,
      burstVelocity: Math.log1p(burstVelocity),
    };

    // Update running wallet state AFTER feature computation (strictly causal)
    hist.timestamps.push(tx.timestamp);
    hist.values.push(tx.valueEth);
    hist.gasPrices.push(tx.gasPriceGwei);
    if (tx.receiver && tx.receiver !== tx.sender) {
      hist.counterparties.add(tx.receiver);
    }
    hist.count += 1;
    walletHistory.set(tx.sender, hist);

    gasQueue.push(tx.gasPriceGwei);
    gasSum += tx.gasPriceGwei;
    if (gasQueue.length > 30) {
      gasSum -= gasQueue.shift() || 0;
    }
  }

  return out;
}

function featuresToVector(f: EngineeredFeatures, keys: Array<keyof EngineeredFeatures>): number[] {
  return keys.map((k) => f[k]);
}

// ============================================================================
// 1. Standard Scaler
// ============================================================================
interface Scaler {
  means: number[];
  stds: number[];
}

function fitScaler(X: number[][]): Scaler {
  const dim = X[0]?.length || 0;
  const means = new Array<number>(dim).fill(0);
  const stds = new Array<number>(dim).fill(1);
  if (X.length === 0) return { means, stds };

  for (let j = 0; j < dim; j++) {
    let sum = 0;
    for (let i = 0; i < X.length; i++) sum += X[i][j];
    means[j] = sum / X.length;
    let varSum = 0;
    for (let i = 0; i < X.length; i++) {
      const d = X[i][j] - means[j];
      varSum += d * d;
    }
    stds[j] = Math.sqrt(varSum / X.length) || 1;
  }
  return { means, stds };
}

function transformScaler(X: number[][], scaler: Scaler): number[][] {
  return X.map((row) => row.map((v, j) => (v - scaler.means[j]) / scaler.stds[j]));
}

// ============================================================================
// 2. Random Forest (Bagged Depth-3 Gini Classification Trees)
// ============================================================================
interface ClassTreeNode {
  isLeaf: boolean;
  prob?: number;
  featureIdx?: number;
  threshold?: number;
  left?: ClassTreeNode;
  right?: ClassTreeNode;
}

function giniImpurity(pos: number, total: number): number {
  if (total === 0) return 0;
  const p = pos / total;
  return 2 * p * (1 - p);
}

function buildClassTree(
  X: number[][],
  y: number[],
  indices: number[],
  depth: number,
  maxDepth: number,
  maxFeatures: number,
  rng: () => number
): ClassTreeNode {
  let pos = 0;
  for (const i of indices) pos += y[i];
  const prob = indices.length > 0 ? pos / indices.length : 0.5;

  if (depth >= maxDepth || indices.length < 8 || pos === 0 || pos === indices.length) {
    return { isLeaf: true, prob };
  }

  const numFeatures = X[0].length;
  const candidateFeatures: number[] = [];
  const used = new Set<number>();
  while (candidateFeatures.length < Math.min(maxFeatures, numFeatures)) {
    const f = Math.floor(rng() * numFeatures);
    if (!used.has(f)) {
      used.add(f);
      candidateFeatures.push(f);
    }
  }

  const baseGini = giniImpurity(pos, indices.length);
  let bestGain = 0;
  let bestFeature = -1;
  let bestThreshold = 0;

  for (const f of candidateFeatures) {
    const vals = indices.map((i) => X[i][f]).sort((a, b) => a - b);
    // Test 7 quantile split points for speed and regularization
    for (let q = 1; q <= 7; q++) {
      const thresh = vals[Math.floor((q / 8) * vals.length)];
      let lPos = 0;
      let lTot = 0;
      for (const i of indices) {
        if (X[i][f] <= thresh) {
          lTot++;
          lPos += y[i];
        }
      }
      const rTot = indices.length - lTot;
      if (lTot < 3 || rTot < 3) continue;
      const rPos = pos - lPos;
      const weightedGini =
        (lTot / indices.length) * giniImpurity(lPos, lTot) +
        (rTot / indices.length) * giniImpurity(rPos, rTot);
      const gain = baseGini - weightedGini;
      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = thresh;
      }
    }
  }

  if (bestFeature === -1 || bestGain <= 1e-5) {
    return { isLeaf: true, prob };
  }

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const i of indices) {
    if (X[i][bestFeature] <= bestThreshold) leftIdx.push(i);
    else rightIdx.push(i);
  }

  return {
    isLeaf: false,
    featureIdx: bestFeature,
    threshold: bestThreshold,
    left: buildClassTree(X, y, leftIdx, depth + 1, maxDepth, maxFeatures, rng),
    right: buildClassTree(X, y, rightIdx, depth + 1, maxDepth, maxFeatures, rng),
  };
}

function predictClassTree(node: ClassTreeNode, row: number[]): number {
  if (node.isLeaf) return node.prob ?? 0.5;
  if (row[node.featureIdx!] <= node.threshold!) {
    return predictClassTree(node.left!, row);
  }
  return predictClassTree(node.right!, row);
}

interface RandomForestModel {
  trees: ClassTreeNode[];
}

function trainRandomForest(X: number[][], y: number[], numTrees = 28, seed = 101): RandomForestModel {
  const rng = seededRng(seed);
  const n = X.length;
  const maxFeatures = Math.max(2, Math.round(Math.sqrt(X[0]?.length || 1)));
  const trees: ClassTreeNode[] = [];

  for (let t = 0; t < numTrees; t++) {
    const bootIdx = new Array<number>(n);
    for (let i = 0; i < n; i++) bootIdx[i] = Math.floor(rng() * n);
    trees.push(buildClassTree(X, y, bootIdx, 0, 3, maxFeatures, rng));
  }
  return { trees };
}

function predictRandomForest(model: RandomForestModel, X: number[][]): number[] {
  return X.map((row) => {
    let sum = 0;
    for (const tree of model.trees) sum += predictClassTree(tree, row);
    return sum / model.trees.length;
  });
}

// ============================================================================
// 3. XGBoost-Style Regularized GBDT (Second-Order Newton Leaf Weights)
// ============================================================================
interface RegTreeNode {
  isLeaf: boolean;
  weight?: number;
  featureIdx?: number;
  threshold?: number;
  left?: RegTreeNode;
  right?: RegTreeNode;
}

function buildNewtonTree(
  X: number[][],
  grad: number[],
  hess: number[],
  indices: number[],
  depth: number,
  maxDepth: number,
  lambda: number
): RegTreeNode {
  let G = 0;
  let H = 0;
  for (const i of indices) {
    G += grad[i];
    H += hess[i];
  }
  const weight = -G / (H + lambda);
  if (depth >= maxDepth || indices.length < 10) {
    return { isLeaf: true, weight };
  }

  const baseScore = (G * G) / (H + lambda);
  const numFeatures = X[0].length;
  let bestGain = 0;
  let bestFeature = -1;
  let bestThreshold = 0;

  for (let f = 0; f < numFeatures; f++) {
    const vals = indices.map((i) => X[i][f]).sort((a, b) => a - b);
    for (let q = 1; q <= 7; q++) {
      const thresh = vals[Math.floor((q / 8) * vals.length)];
      let gL = 0;
      let hL = 0;
      let cL = 0;
      for (const i of indices) {
        if (X[i][f] <= thresh) {
          gL += grad[i];
          hL += hess[i];
          cL++;
        }
      }
      const cR = indices.length - cL;
      if (cL < 4 || cR < 4) continue;
      const gR = G - gL;
      const hR = H - hL;
      const gain =
        0.5 * ((gL * gL) / (hL + lambda) + (gR * gR) / (hR + lambda) - baseScore) - 0.05;
      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = thresh;
      }
    }
  }

  if (bestFeature === -1 || bestGain <= 1e-5) {
    return { isLeaf: true, weight };
  }

  const leftIdx: number[] = [];
  const rightIdx: number[] = [];
  for (const i of indices) {
    if (X[i][bestFeature] <= bestThreshold) leftIdx.push(i);
    else rightIdx.push(i);
  }

  return {
    isLeaf: false,
    featureIdx: bestFeature,
    threshold: bestThreshold,
    left: buildNewtonTree(X, grad, hess, leftIdx, depth + 1, maxDepth, lambda),
    right: buildNewtonTree(X, grad, hess, rightIdx, depth + 1, maxDepth, lambda),
  };
}

function predictRegTree(node: RegTreeNode, row: number[]): number {
  if (node.isLeaf) return node.weight ?? 0;
  return row[node.featureIdx!] <= node.threshold!
    ? predictRegTree(node.left!, row)
    : predictRegTree(node.right!, row);
}

interface GBDTModel {
  baseMargin: number;
  eta: number;
  trees: RegTreeNode[];
}

function trainGBDT(
  X: number[][],
  y: number[],
  rounds = 34,
  eta = 0.14,
  lambda = 1.6,
  maxDepth = 2
): GBDTModel {
  const n = X.length;
  const posRate = y.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const baseMargin = logit(Math.max(0.02, Math.min(0.98, posRate)));
  const rawPreds = new Array<number>(n).fill(baseMargin);
  const allIndices = Array.from({ length: n }, (_, i) => i);
  const trees: RegTreeNode[] = [];

  for (let r = 0; r < rounds; r++) {
    const grad = new Array<number>(n);
    const hess = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const p = sigmoid(rawPreds[i]);
      grad[i] = p - y[i];
      hess[i] = Math.max(0.05, p * (1 - p));
    }
    const tree = buildNewtonTree(X, grad, hess, allIndices, 0, maxDepth, lambda);
    trees.push(tree);
    for (let i = 0; i < n; i++) {
      rawPreds[i] += eta * predictRegTree(tree, X[i]);
    }
  }
  return { baseMargin, eta, trees };
}

function predictGBDT(model: GBDTModel, X: number[][]): number[] {
  return X.map((row) => {
    let score = model.baseMargin;
    for (const tree of model.trees) score += model.eta * predictRegTree(tree, row);
    return sigmoid(score);
  });
}

// ============================================================================
// 4. Multi-Step Temporal Sequence Neural Model (Windowed Bi-Directional MLP)
// ============================================================================
interface TemporalNNModel {
  scaler: Scaler;
  w1: number[][]; // [hidden][input]
  b1: number[];
  w2: number[]; // [hidden]
  b2: number;
}

function buildTemporalSequenceMatrix(
  XAll: number[][],
  txs: RawTransaction[],
  windowSize: number
): number[][] {
  // For each tx, construct [current_features, exp_decay_past_mean, delta_from_prev]
  // strictly per wallet so genuine multi-step temporal transitions are learned
  const dim = XAll[0]?.length || 0;
  const indexed = txs.map((tx, idx) => ({ tx, idx }));
  indexed.sort((a, b) => a.tx.timestamp - b.tx.timestamp || a.idx - b.idx);

  const walletBuf = new Map<string, number[][]>();
  const out = new Array<number[]>(txs.length);

  for (const { tx, idx } of indexed) {
    const curr = XAll[idx];
    const buf = walletBuf.get(tx.sender) || [];
    const recent = buf.slice(-windowSize);

    const decayMean = new Array<number>(dim).fill(0);
    const deltaPrev = new Array<number>(dim).fill(0);

    if (recent.length > 0) {
      let wSum = 0;
      for (let k = 0; k < recent.length; k++) {
        const weight = Math.pow(0.7, recent.length - 1 - k);
        wSum += weight;
        for (let j = 0; j < dim; j++) decayMean[j] += weight * recent[k][j];
      }
      for (let j = 0; j < dim; j++) {
        decayMean[j] /= wSum;
        deltaPrev[j] = curr[j] - recent[recent.length - 1][j];
      }
    } else {
      for (let j = 0; j < dim; j++) {
        decayMean[j] = curr[j];
        deltaPrev[j] = 0;
      }
    }

    // Use compact temporal summary: full current vector + temporal drift on key channels (value, gas, entropy, burst)
    const keyChannels = [0, 1, 4, 9, 10, 13];
    const seqRow = [...curr];
    for (const c of keyChannels) {
      seqRow.push(decayMean[c] ?? 0);
      seqRow.push(deltaPrev[c] ?? 0);
    }
    out[idx] = seqRow;

    buf.push(curr);
    walletBuf.set(tx.sender, buf);
  }
  return out;
}

function trainTemporalNN(
  XSeqTrain: number[][],
  yTrain: number[],
  hiddenSize = 14,
  epochs = 48,
  lr = 0.045,
  l2 = 0.004,
  seed = 307
): TemporalNNModel {
  const scaler = fitScaler(XSeqTrain);
  const Xs = transformScaler(XSeqTrain, scaler);
  const inputDim = Xs[0]?.length || 1;
  const rng = seededRng(seed);

  const scale1 = Math.sqrt(2 / (inputDim + hiddenSize));
  const w1 = Array.from({ length: hiddenSize }, () =>
    Array.from({ length: inputDim }, () => (rng() * 2 - 1) * scale1)
  );
  const b1 = new Array<number>(hiddenSize).fill(0);
  const w2 = Array.from({ length: hiddenSize }, () => (rng() * 2 - 1) * 0.25);
  let b2 = 0;

  // Class weighting to counter imbalance
  const posCount = yTrain.reduce((a, b) => a + b, 0);
  const negCount = Math.max(1, yTrain.length - posCount);
  const posWeight = Math.min(3.0, negCount / Math.max(1, posCount));

  const n = Xs.length;
  for (let epoch = 0; epoch < epochs; epoch++) {
    const dw1 = Array.from({ length: hiddenSize }, () => new Array<number>(inputDim).fill(0));
    const db1 = new Array<number>(hiddenSize).fill(0);
    const dw2 = new Array<number>(hiddenSize).fill(0);
    let db2 = 0;

    for (let i = 0; i < n; i++) {
      const x = Xs[i];
      const h = new Array<number>(hiddenSize);
      for (let k = 0; k < hiddenSize; k++) {
        let z = b1[k];
        for (let j = 0; j < inputDim; j++) z += w1[k][j] * x[j];
        h[k] = Math.tanh(z);
      }
      let outZ = b2;
      for (let k = 0; k < hiddenSize; k++) outZ += w2[k] * h[k];
      const p = sigmoid(outZ);
      const sampleW = yTrain[i] === 1 ? posWeight : 1.0;
      const dOut = (p - yTrain[i]) * sampleW;

      db2 += dOut;
      for (let k = 0; k < hiddenSize; k++) {
        dw2[k] += dOut * h[k];
        const dh = dOut * w2[k] * (1 - h[k] * h[k]);
        db1[k] += dh;
        for (let j = 0; j < inputDim; j++) {
          dw1[k][j] += dh * x[j];
        }
      }
    }

    const invN = 1 / Math.max(1, n);
    b2 -= lr * db2 * invN;
    for (let k = 0; k < hiddenSize; k++) {
      w2[k] -= lr * (dw2[k] * invN + l2 * w2[k]);
      b1[k] -= lr * db1[k] * invN;
      for (let j = 0; j < inputDim; j++) {
        w1[k][j] -= lr * (dw1[k][j] * invN + l2 * w1[k][j]);
      }
    }
  }

  return { scaler, w1, b1, w2, b2 };
}

function predictTemporalNN(model: TemporalNNModel, XSeq: number[][]): number[] {
  const Xs = transformScaler(XSeq, model.scaler);
  const hiddenSize = model.w1.length;
  return Xs.map((x) => {
    let outZ = model.b2;
    for (let k = 0; k < hiddenSize; k++) {
      let z = model.b1[k];
      const rowW = model.w1[k];
      for (let j = 0; j < rowW.length; j++) z += rowW[j] * x[j];
      outZ += model.w2[k] * Math.tanh(z);
    }
    return sigmoid(outZ);
  });
}

// ============================================================================
// 5. Platt Calibration & Evaluation Metrics (ROC-AUC, PR-AUC, Brier, ECE)
// ============================================================================
interface PlattCalibrator {
  a: number;
  b: number;
}

function fitPlattCalibration(rawProbs: number[], yVal: number[]): PlattCalibrator {
  let a = 1.0;
  let b = 0.0;
  const logits = rawProbs.map((p) => logit(p));
  const n = logits.length;
  if (n < 10) return { a: 1, b: 0 };

  const lr = 0.12;
  for (let iter = 0; iter < 90; iter++) {
    let ga = 0;
    let gb = 0;
    for (let i = 0; i < n; i++) {
      const p = sigmoid(a * logits[i] + b);
      const diff = p - yVal[i];
      ga += diff * logits[i];
      gb += diff;
    }
    a -= lr * (ga / n + 0.01 * (a - 1));
    b -= lr * (gb / n + 0.01 * b);
  }
  return { a: Math.max(0.25, Math.min(4.0, a)), b };
}

function applyPlatt(probs: number[], cal: PlattCalibrator, enabled: boolean): number[] {
  if (!enabled) return probs;
  return probs.map((p) => sigmoid(cal.a * logit(p) + cal.b));
}

function selectOptimalThresholds(
  valProbs: number[],
  yVal: number[]
): { high: number; medium: number } {
  let bestF1 = -1;
  let bestHigh = 0.62;

  for (let t = 0.25; t <= 0.85; t += 0.02) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (let i = 0; i < yVal.length; i++) {
      const pred = valProbs[i] >= t ? 1 : 0;
      if (pred === 1 && yVal[i] === 1) tp++;
      else if (pred === 1 && yVal[i] === 0) fp++;
      else if (pred === 0 && yVal[i] === 1) fn++;
    }
    const prec = tp / Math.max(1, tp + fp);
    const rec = tp / Math.max(1, tp + fn);
    const f1 = (2 * prec * rec) / Math.max(1e-9, prec + rec);
    if (f1 > bestF1) {
      bestF1 = f1;
      bestHigh = Number(t.toFixed(2));
    }
  }

  // PR-curve operating point for Medium: highest threshold achieving >= 0.88 recall (strictly below high)
  let bestMedium = Number(Math.max(0.18, bestHigh - 0.25).toFixed(2));
  for (let t = bestHigh - 0.06; t >= 0.14; t -= 0.02) {
    let tp = 0;
    let fn = 0;
    for (let i = 0; i < yVal.length; i++) {
      if (yVal[i] === 1) {
        if (valProbs[i] >= t) tp++;
        else fn++;
      }
    }
    const rec = tp / Math.max(1, tp + fn);
    if (rec >= 0.88) {
      bestMedium = Number(t.toFixed(2));
      break;
    }
  }

  return { high: bestHigh, medium: Math.min(bestMedium, Number((bestHigh - 0.1).toFixed(2))) };
}

function computeCurvesAndMetrics(
  modelId: ModelMetrics['modelId'],
  modelName: string,
  architectureNote: string,
  probs: Array<number | null>,
  yTrue: number[],
  isColdStartFlags: boolean[],
  highThreshold: number,
  trainTimeMs: number
): ModelMetrics {
  // Treat null (Insufficient Data) as predicted 0 (missed threat!) so metrics honestly reflect cold-start loss
  const scoredProbs = probs.map((p) => (p === null ? 0.0 : p));

  let tn = 0;
  let fp = 0;
  let fn = 0;
  let tp = 0;
  let brierSum = 0;
  let coldStartTotal = 0;
  let coldStartCaught = 0;

  for (let i = 0; i < yTrue.length; i++) {
    const pred = probs[i] !== null && probs[i]! >= highThreshold ? 1 : 0;
    const actual = yTrue[i];
    if (actual === 1 && pred === 1) tp++;
    else if (actual === 0 && pred === 1) fp++;
    else if (actual === 1 && pred === 0) fn++;
    else tn++;

    brierSum += Math.pow(scoredProbs[i] - actual, 2);

    if (isColdStartFlags[i] && actual === 1) {
      coldStartTotal++;
      if (pred === 1) coldStartCaught++;
    }
  }

  const total = Math.max(1, yTrue.length);
  const accuracy = (tp + tn) / total;
  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  const f1 = (2 * precision * recall) / Math.max(1e-9, precision + recall);
  const brierScore = brierSum / total;

  // ROC & PR curves over 25 evenly spaced thresholds + extremes
  const thresholds = [1.01];
  for (let k = 24; k >= 1; k--) thresholds.push(k / 25);
  thresholds.push(-0.01);

  const totalPos = Math.max(1, yTrue.reduce((a, b) => a + b, 0));
  const totalNeg = Math.max(1, yTrue.length - totalPos);

  const rocCurve: CurvePoint[] = [];
  const prCurve: CurvePoint[] = [];

  for (const th of thresholds) {
    let tpi = 0;
    let fpi = 0;
    for (let i = 0; i < yTrue.length; i++) {
      if (probs[i] !== null && probs[i]! >= th) {
        if (yTrue[i] === 1) tpi++;
        else fpi++;
      }
    }
    const tpr = tpi / totalPos;
    const fpr = fpi / totalNeg;
    const prec = tpi + fpi === 0 ? 1.0 : tpi / (tpi + fpi);
    rocCurve.push({ x: Number(fpr.toFixed(4)), y: Number(tpr.toFixed(4)), threshold: Number(th.toFixed(2)) });
    prCurve.push({ x: Number(tpr.toFixed(4)), y: Number(prec.toFixed(4)), threshold: Number(th.toFixed(2)) });
  }

  // Trapezoidal ROC-AUC
  rocCurve.sort((a, b) => a.x - b.x || a.y - b.y);
  let rocAuc = 0;
  for (let i = 1; i < rocCurve.length; i++) {
    rocAuc += (rocCurve[i].x - rocCurve[i - 1].x) * (rocCurve[i].y + rocCurve[i - 1].y) * 0.5;
  }

  // Trapezoidal PR-AUC
  prCurve.sort((a, b) => a.x - b.x || b.y - a.y);
  let prAuc = 0;
  for (let i = 1; i < prCurve.length; i++) {
    prAuc += (prCurve[i].x - prCurve[i - 1].x) * (prCurve[i].y + prCurve[i - 1].y) * 0.5;
  }

  // Calibration Reliability Bins (8 bins) & ECE
  const numBins = 8;
  const calibrationBins: CalibrationBin[] = [];
  let ece = 0;
  for (let b = 0; b < numBins; b++) {
    const lo = b / numBins;
    const hi = (b + 1) / numBins;
    let count = 0;
    let predSum = 0;
    let posSum = 0;
    for (let i = 0; i < yTrue.length; i++) {
      const p = scoredProbs[i];
      if ((b === numBins - 1 ? p >= lo && p <= hi : p >= lo && p < hi)) {
        count++;
        predSum += p;
        posSum += yTrue[i];
      }
    }
    if (count > 0) {
      const meanPred = predSum / count;
      const fracPos = posSum / count;
      ece += (count / total) * Math.abs(meanPred - fracPos);
      calibrationBins.push({
        binLabel: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`,
        meanPredicted: Number(meanPred.toFixed(3)),
        fractionPositive: Number(fracPos.toFixed(3)),
        count,
      });
    }
  }

  return {
    modelId,
    modelName,
    architectureNote,
    accuracy,
    precision,
    recall,
    f1,
    rocAuc: Math.min(1, Math.max(0, rocAuc)),
    prAuc: Math.min(1, Math.max(0, prAuc)),
    brierScore,
    ece,
    confusionMatrix: [
      [tn, fp],
      [fn, tp],
    ],
    rocCurve,
    prCurve,
    calibrationBins,
    coldStartRecall: coldStartTotal > 0 ? coldStartCaught / coldStartTotal : 1,
    coldStartCaught,
    coldStartTotal,
    trainTimeMs,
  };
}

// ============================================================================
// 6. Splitting: Wallet-Grouped Time Split vs Naive Time Split
// ============================================================================
interface SplitIndices {
  trainIdx: number[];
  valIdx: number[];
  testIdx: number[];
  overlappingWallets: number;
  totalTestWallets: number;
}

function splitDataset(
  labelledIndices: number[],
  transactions: RawTransaction[],
  strategy: ExperimentConfig['splitStrategy']
): SplitIndices {
  if (strategy === 'naive_time') {
    const sorted = [...labelledIndices].sort(
      (a, b) => transactions[a].timestamp - transactions[b].timestamp
    );
    const n = sorted.length;
    const nTrain = Math.floor(n * 0.6);
    const nVal = Math.floor(n * 0.2);
    const trainIdx = sorted.slice(0, nTrain);
    const valIdx = sorted.slice(nTrain, nTrain + nVal);
    const testIdx = sorted.slice(nTrain + nVal);

    const trainWallets = new Set(trainIdx.map((i) => transactions[i].sender));
    const testWallets = new Set(testIdx.map((i) => transactions[i].sender));
    let overlap = 0;
    for (const w of testWallets) if (trainWallets.has(w)) overlap++;
    return {
      trainIdx,
      valIdx,
      testIdx,
      overlappingWallets: overlap,
      totalTestWallets: testWallets.size,
    };
  }

  // Wallet-Grouped Time Split (0% wallet overlap across splits, class-stratified across temporal blocks)
  const byWallet = new Map<string, { indices: number[]; minTime: number; label: number }>();
  for (const idx of labelledIndices) {
    const tx = transactions[idx];
    const entry = byWallet.get(tx.sender) || {
      indices: [],
      minTime: tx.timestamp,
      label: tx.label ?? 0,
    };
    entry.indices.push(idx);
    entry.minTime = Math.min(entry.minTime, tx.timestamp);
    if (tx.label === 1) entry.label = 1;
    byWallet.set(tx.sender, entry);
  }

  // Sort positive wallets and negative wallets separately by earliest timestamp so all 3 temporal splits receive both classes without leaking any wallet
  const posWallets = [...byWallet.values()]
    .filter((w) => w.label === 1)
    .sort((a, b) => a.minTime - b.minTime);
  const negWallets = [...byWallet.values()]
    .filter((w) => w.label === 0)
    .sort((a, b) => a.minTime - b.minTime);

  const trainIdx: number[] = [];
  const valIdx: number[] = [];
  const testIdx: number[] = [];

  for (const group of [posWallets, negWallets]) {
    const m = group.length;
    const tCut = Math.max(1, Math.floor(m * 0.6));
    const vCut = Math.max(tCut + 1, Math.floor(m * 0.8));
    group.forEach((w, pos) => {
      if (pos < tCut) trainIdx.push(...w.indices);
      else if (pos < vCut) valIdx.push(...w.indices);
      else testIdx.push(...w.indices);
    });
  }

  const testWallets = new Set(testIdx.map((i) => transactions[i].sender));
  return {
    trainIdx,
    valIdx,
    testIdx,
    overlappingWallets: 0,
    totalTestWallets: testWallets.size,
  };
}

// ============================================================================
// 7. Trained Bundle & XAI Attribution Engine
// ============================================================================
export interface TrainedModelBundle {
  config: ExperimentConfig;
  rfModel: RandomForestModel;
  gbdtModel: GBDTModel;
  coldStartModel: GBDTModel;
  temporalModel: TemporalNNModel;
  calibrator: PlattCalibrator;
  benignBaseline: number[];
  highThreshold: number;
  mediumThreshold: number;
}

function classifyRisk(
  score: number | null,
  mediumThreshold: number,
  highThreshold: number
): RiskCategory {
  if (score === null) return 'Insufficient Data';
  if (score >= highThreshold) return 'High';
  if (score >= mediumThreshold) return 'Medium';
  return 'Low';
}

function computeLocalAttribution(
  rowFull: number[],
  rowStruct: number[],
  features: EngineeredFeatures,
  isColdStart: boolean,
  bundle: TrainedModelBundle
): FeatureContribution[] {
  const keys = isColdStart ? STRUCTURAL_FEATURE_KEYS : ALL_FEATURE_KEYS;
  const activeVec = isColdStart ? rowStruct : rowFull;
  const baseline = isColdStart
    ? bundle.benignBaseline.slice(0, STRUCTURAL_FEATURE_KEYS.length)
    : bundle.benignBaseline;

  const evalFn = (vec: number[]) =>
    isColdStart ? predictGBDT(bundle.coldStartModel, [vec])[0] : predictGBDT(bundle.gbdtModel, [vec])[0];

  const baseProb = evalFn(activeVec);
  const contribs: FeatureContribution[] = [];

  for (let j = 0; j < keys.length; j++) {
    const mutated = [...activeVec];
    mutated[j] = baseline[j];
    const withoutFeatureProb = evalFn(mutated);
    const delta = baseProb - withoutFeatureProb;
    contribs.push({
      featureKey: keys[j],
      label: FEATURE_LABELS[keys[j]],
      rawValue: Number(features[keys[j]].toFixed(3)),
      contribution: Number(delta.toFixed(4)),
    });
  }

  contribs.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  return contribs.slice(0, 8);
}

export function runFullExperiment(
  transactions: RawTransaction[],
  datasetName: string,
  config: ExperimentConfig
): { result: ExperimentResult; bundle: TrainedModelBundle } {
  const allFeatures = extractFeatures(transactions, config.sequenceWindow);
  const XFullAll = allFeatures.map((f) => featuresToVector(f, ALL_FEATURE_KEYS));
  const XStructAll = allFeatures.map((f) => featuresToVector(f, STRUCTURAL_FEATURE_KEYS));
  const XSeqAll = buildTemporalSequenceMatrix(XFullAll, transactions, config.sequenceWindow);

  const labelledIndices: number[] = [];
  for (let i = 0; i < transactions.length; i++) {
    if (transactions[i].label === 0 || transactions[i].label === 1) {
      labelledIndices.push(i);
    }
  }

  const split = splitDataset(labelledIndices, transactions, config.splitStrategy);

  const sliceRows = (mat: number[][], idxs: number[]) => idxs.map((i) => mat[i]);
  const sliceY = (idxs: number[]) => idxs.map((i) => (transactions[i].label === 1 ? 1 : 0));

  const XTrainFull = sliceRows(XFullAll, split.trainIdx);
  const XValFull = sliceRows(XFullAll, split.valIdx);
  const XTestFull = sliceRows(XFullAll, split.testIdx);

  const XTrainStruct = sliceRows(XStructAll, split.trainIdx);
  const XTrainSeq = sliceRows(XSeqAll, split.trainIdx);
  const XValSeq = sliceRows(XSeqAll, split.valIdx);
  const XTestSeq = sliceRows(XSeqAll, split.testIdx);

  const yTrain = sliceY(split.trainIdx);
  const yVal = sliceY(split.valIdx);
  const yTest = sliceY(split.testIdx);

  // Train Random Forest
  const t0 = performance.now();
  const rfModel = trainRandomForest(XTrainFull, yTrain, 28, 101);
  const rfTime = Math.max(1, Math.round(performance.now() - t0));

  // Train GBDT (XGBoost-style)
  const t1 = performance.now();
  const gbdtModel = trainGBDT(XTrainFull, yTrain, 34, 0.14, 1.6, 2);
  const coldStartModel = trainGBDT(XTrainStruct, yTrain, 28, 0.14, 1.5, 2);
  const gbdtTime = Math.max(1, Math.round(performance.now() - t1));

  // Train Multi-Step Temporal Sequence NN
  const t2 = performance.now();
  const temporalModel = trainTemporalNN(XTrainSeq, yTrain, 14, 48, 0.045, 0.004, 307);
  const tempTime = Math.max(1, Math.round(performance.now() - t2));

  // Validation predictions for calibration and threshold optimization
  const valGbdt = predictGBDT(gbdtModel, XValFull);
  const valTemp = predictTemporalNN(temporalModel, XValSeq);
  const valHybridRaw = valGbdt.map(
    (g, i) => config.gbdtWeight * g + (1 - config.gbdtWeight) * valTemp[i]
  );

  const calibrator = fitPlattCalibration(valHybridRaw, yVal);
  const valHybridCal = applyPlatt(valHybridRaw, calibrator, config.calibrationEnabled);

  const autoThresh = selectOptimalThresholds(valHybridCal, yVal);
  const highThreshold = config.autoThresholds ? autoThresh.high : config.manualHighThreshold;
  const mediumThreshold = config.autoThresholds ? autoThresh.medium : config.manualMediumThreshold;

  // Test predictions
  const testColdFlags = split.testIdx.map((idx) => allFeatures[idx].senderTxCount < config.minHistory);
  const testRfRaw = predictRandomForest(rfModel, XTestFull);
  const testGbdtRaw = predictGBDT(gbdtModel, XTestFull);
  const testColdStruct = predictGBDT(coldStartModel, sliceRows(XStructAll, split.testIdx));
  const testTempRaw = predictTemporalNN(temporalModel, XTestSeq);

  const applyColdStartPolicy = (
    rawList: number[],
    useStructuralFallback: boolean
  ): Array<number | null> =>
    rawList.map((p, i) => {
      if (!testColdFlags[i]) return p;
      if (config.coldStartMode === 'mark_insufficient') return null;
      return useStructuralFallback ? testColdStruct[i] : p;
    });

  const testRf = applyColdStartPolicy(testRfRaw, false);
  const testGbdt = applyColdStartPolicy(testGbdtRaw, false);
  const testTemp = applyColdStartPolicy(testTempRaw, false);

  const testHybridRaw = testGbdtRaw.map((g, i) => {
    if (testColdFlags[i]) {
      return config.coldStartMode === 'structural_fallback' ? testColdStruct[i] : 0;
    }
    return config.gbdtWeight * g + (1 - config.gbdtWeight) * testTempRaw[i];
  });
  const testHybridCal = applyPlatt(testHybridRaw, calibrator, config.calibrationEnabled);
  const testHybridFinal: Array<number | null> = testHybridCal.map((p, i) =>
    testColdFlags[i] && config.coldStartMode === 'mark_insufficient' ? null : p
  );

  const models: ModelMetrics[] = [
    computeCurvesAndMetrics(
      'random_forest',
      'Random Forest (28 Trees)',
      'Bagged depth-3 Gini trees with sqrt(F) feature subsampling',
      testRf,
      yTest,
      testColdFlags,
      highThreshold,
      rfTime
    ),
    computeCurvesAndMetrics(
      'gbdt_xgboost',
      'XGBoost-Style GBDT',
      'Second-order Newton log-loss boosting (34 rounds, L2 lambda=1.6)',
      testGbdt,
      yTest,
      testColdFlags,
      highThreshold,
      gbdtTime
    ),
    computeCurvesAndMetrics(
      'temporal_bilstm',
      `Temporal Sequence Net (W=${config.sequenceWindow})`,
      `Multi-step sliding window (W=${config.sequenceWindow}) exponential decay & velocity encoder`,
      testTemp,
      yTest,
      testColdFlags,
      highThreshold,
      tempTime
    ),
    computeCurvesAndMetrics(
      'hybrid_ensemble',
      'Calibrated Hybrid Ensemble',
      `${Math.round(config.gbdtWeight * 100)}% GBDT + ${Math.round((1 - config.gbdtWeight) * 100)}% Temporal + Cold-Start Structural Fallback + Platt Calibration`,
      testHybridFinal,
      yTest,
      testColdFlags,
      highThreshold,
      gbdtTime + tempTime
    ),
  ];

  // Global Permutation Feature Importance on Test Set (GBDT model)
  const baseTestGbdtMetrics = computeCurvesAndMetrics(
    'gbdt_xgboost',
    'base',
    '',
    testGbdtRaw,
    yTest,
    testColdFlags,
    highThreshold,
    0
  );
  const permRng = seededRng(8881);
  const rawImp = ALL_FEATURE_KEYS.map((key, colIdx) => {
    const permX = XTestFull.map((r) => [...r]);
    for (let i = permX.length - 1; i > 0; i--) {
      const j = Math.floor(permRng() * (i + 1));
      const tmp = permX[i][colIdx];
      permX[i][colIdx] = permX[j][colIdx];
      permX[j][colIdx] = tmp;
    }
    const permPreds = predictGBDT(gbdtModel, permX);
    const permMetrics = computeCurvesAndMetrics(
      'gbdt_xgboost',
      'perm',
      '',
      permPreds,
      yTest,
      testColdFlags,
      highThreshold,
      0
    );
    const drop = Math.max(
      0.002,
      baseTestGbdtMetrics.rocAuc - permMetrics.rocAuc + (baseTestGbdtMetrics.f1 - permMetrics.f1) * 0.5
    );
    return {
      featureKey: key,
      label: FEATURE_LABELS[key],
      rawDrop: drop,
      group: STRUCTURAL_FEATURE_KEYS.includes(key)
        ? ('Structural (Cold-Start)' as const)
        : ('Temporal Sequence' as const),
    };
  });
  const maxDrop = Math.max(0.01, ...rawImp.map((r) => r.rawDrop));
  const featureImportances: GlobalFeatureImportance[] = rawImp
    .map((r) => ({
      featureKey: r.featureKey,
      label: r.label,
      importance: Number((r.rawDrop / maxDrop).toFixed(3)),
      group: r.group,
    }))
    .sort((a, b) => b.importance - a.importance);

  // Leakage Audit: compare Naive Time Split vs Wallet-Grouped Time Split head-to-head
  const altStrategy =
    config.splitStrategy === 'wallet_grouped_time' ? 'naive_time' : 'wallet_grouped_time';
  const altSplit = splitDataset(labelledIndices, transactions, altStrategy);
  const altGbdt = trainGBDT(sliceRows(XFullAll, altSplit.trainIdx), sliceY(altSplit.trainIdx), 30, 0.14, 1.6, 2);
  const altTestPreds = predictGBDT(altGbdt, sliceRows(XFullAll, altSplit.testIdx));
  const altMetrics = computeCurvesAndMetrics(
    'gbdt_xgboost',
    'alt',
    '',
    altTestPreds,
    sliceY(altSplit.testIdx),
    altSplit.testIdx.map(() => false),
    highThreshold,
    0
  );

  const naiveSplit = config.splitStrategy === 'naive_time' ? split : altSplit;
  const naiveMetrics = config.splitStrategy === 'naive_time' ? baseTestGbdtMetrics : altMetrics;
  const groupedMetrics = config.splitStrategy === 'wallet_grouped_time' ? baseTestGbdtMetrics : altMetrics;

  const leakageAudit: LeakageAuditSummary = {
    overlappingWalletsTrainTest: naiveSplit.overlappingWallets,
    totalTestWallets: naiveSplit.totalTestWallets,
    overlapRatio:
      naiveSplit.totalTestWallets > 0
        ? naiveSplit.overlappingWallets / naiveSplit.totalTestWallets
        : 0,
    naiveSplitF1: naiveMetrics.f1,
    groupedSplitF1: groupedMetrics.f1,
    f1InflationGap: Number((naiveMetrics.f1 - groupedMetrics.f1).toFixed(4)),
    naiveSplitRocAuc: naiveMetrics.rocAuc,
    groupedSplitRocAuc: groupedMetrics.rocAuc,
  };

  // Benign baseline mean vector for XAI local attribution
  const benignTrainRows = XTrainFull.filter((_, i) => yTrain[i] === 0);
  const benignBaseline = new Array<number>(ALL_FEATURE_KEYS.length).fill(0);
  if (benignTrainRows.length > 0) {
    for (let j = 0; j < ALL_FEATURE_KEYS.length; j++) {
      benignBaseline[j] =
        benignTrainRows.reduce((acc, r) => acc + r[j], 0) / benignTrainRows.length;
    }
  }

  const bundle: TrainedModelBundle = {
    config,
    rfModel,
    gbdtModel,
    coldStartModel,
    temporalModel,
    calibrator,
    benignBaseline,
    highThreshold,
    mediumThreshold,
  };

  // Score all transactions with full attributions
  const allRf = predictRandomForest(rfModel, XFullAll);
  const allGbdt = predictGBDT(gbdtModel, XFullAll);
  const allCold = predictGBDT(coldStartModel, XStructAll);
  const allTemp = predictTemporalNN(temporalModel, XSeqAll);

  const scoredTransactions: ScoredTransaction[] = transactions.map((tx, i) => {
    const f = allFeatures[i];
    const isCold = f.senderTxCount < config.minHistory;
    let pathway: ScoringPathway = 'Full Temporal Ensemble';
    let riskScore: number | null;

    if (isCold) {
      if (config.coldStartMode === 'mark_insufficient') {
        pathway = 'Insufficient Data';
        riskScore = null;
      } else {
        pathway = 'Cold-Start Structural';
        riskScore = applyPlatt([allCold[i]], calibrator, config.calibrationEnabled)[0];
      }
    } else {
      const rawEns = config.gbdtWeight * allGbdt[i] + (1 - config.gbdtWeight) * allTemp[i];
      riskScore = applyPlatt([rawEns], calibrator, config.calibrationEnabled)[0];
    }

    const attributions =
      riskScore === null
        ? []
        : computeLocalAttribution(XFullAll[i], XStructAll[i], f, isCold, bundle);

    return {
      ...tx,
      features: f,
      riskScore: riskScore === null ? null : Number(riskScore.toFixed(4)),
      riskCategory: classifyRisk(riskScore, mediumThreshold, highThreshold),
      scoringPathway: pathway,
      rfScore: Number(allRf[i].toFixed(4)),
      gbdtScore: Number(allGbdt[i].toFixed(4)),
      temporalScore: Number(allTemp[i].toFixed(4)),
      attributions,
    };
  });

  return {
    result: {
      config,
      datasetName,
      totalRecords: transactions.length,
      labelledRecords: labelledIndices.length,
      trainCount: split.trainIdx.length,
      valCount: split.valIdx.length,
      testCount: split.testIdx.length,
      mediumThreshold,
      highThreshold,
      models,
      featureImportances,
      leakageAudit,
      scoredTransactions,
      trainedAtIso: new Date().toISOString(),
    },
    bundle,
  };
}

/**
 * Scores a live or externally fetched transaction batch using the trained bundle.
 */
export function scoreIncomingTransactions(
  bundle: TrainedModelBundle,
  contextHistory: RawTransaction[],
  incoming: RawTransaction[]
): ScoredTransaction[] {
  const combined = [...contextHistory, ...incoming];
  const allFeatures = extractFeatures(combined, bundle.config.sequenceWindow);
  const XFullAll = allFeatures.map((f) => featuresToVector(f, ALL_FEATURE_KEYS));
  const XStructAll = allFeatures.map((f) => featuresToVector(f, STRUCTURAL_FEATURE_KEYS));
  const XSeqAll = buildTemporalSequenceMatrix(XFullAll, combined, bundle.config.sequenceWindow);

  const offset = contextHistory.length;
  const sliceFull = XFullAll.slice(offset);
  const sliceStruct = XStructAll.slice(offset);
  const sliceSeq = XSeqAll.slice(offset);

  const rf = predictRandomForest(bundle.rfModel, sliceFull);
  const gbdt = predictGBDT(bundle.gbdtModel, sliceFull);
  const cold = predictGBDT(bundle.coldStartModel, sliceStruct);
  const temp = predictTemporalNN(bundle.temporalModel, sliceSeq);

  return incoming.map((tx, idx) => {
    const f = allFeatures[offset + idx];
    const isCold = f.senderTxCount < bundle.config.minHistory;
    let pathway: ScoringPathway = 'Full Temporal Ensemble';
    let riskScore: number | null;

    if (isCold) {
      if (bundle.config.coldStartMode === 'mark_insufficient') {
        pathway = 'Insufficient Data';
        riskScore = null;
      } else {
        pathway = 'Cold-Start Structural';
        riskScore = applyPlatt([cold[idx]], bundle.calibrator, bundle.config.calibrationEnabled)[0];
      }
    } else {
      const rawEns = bundle.config.gbdtWeight * gbdt[idx] + (1 - bundle.config.gbdtWeight) * temp[idx];
      riskScore = applyPlatt([rawEns], bundle.calibrator, bundle.config.calibrationEnabled)[0];
    }

    const attributions =
      riskScore === null
        ? []
        : computeLocalAttribution(sliceFull[idx], sliceStruct[idx], f, isCold, bundle);

    return {
      ...tx,
      features: f,
      riskScore: riskScore === null ? null : Number(riskScore.toFixed(4)),
      riskCategory: classifyRisk(riskScore, bundle.mediumThreshold, bundle.highThreshold),
      scoringPathway: pathway,
      rfScore: Number(rf[idx].toFixed(4)),
      gbdtScore: Number(gbdt[idx].toFixed(4)),
      temporalScore: Number(temp[idx].toFixed(4)),
      attributions,
    };
  });
}

/**
 * Scores a single synthetic/what-if feature vector in the Model Lab Sandbox.
 */
export function scoreWhatIfVector(
  bundle: TrainedModelBundle,
  features: EngineeredFeatures
): {
  riskScore: number | null;
  riskCategory: RiskCategory;
  pathway: ScoringPathway;
  rfScore: number;
  gbdtScore: number;
  temporalScore: number;
  attributions: FeatureContribution[];
} {
  const rowFull = featuresToVector(features, ALL_FEATURE_KEYS);
  const rowStruct = featuresToVector(features, STRUCTURAL_FEATURE_KEYS);
  const keyChannels = [0, 1, 4, 9, 10, 13];
  const rowSeq = [...rowFull];
  for (const c of keyChannels) {
    rowSeq.push(rowFull[c]);
    rowSeq.push(0);
  }

  const rfScore = predictRandomForest(bundle.rfModel, [rowFull])[0];
  const gbdtScore = predictGBDT(bundle.gbdtModel, [rowFull])[0];
  const coldScore = predictGBDT(bundle.coldStartModel, [rowStruct])[0];
  const temporalScore = predictTemporalNN(bundle.temporalModel, [rowSeq])[0];

  const isCold = features.senderTxCount < bundle.config.minHistory;
  let pathway: ScoringPathway = 'Full Temporal Ensemble';
  let riskScore: number | null;

  if (isCold) {
    if (bundle.config.coldStartMode === 'mark_insufficient') {
      pathway = 'Insufficient Data';
      riskScore = null;
    } else {
      pathway = 'Cold-Start Structural';
      riskScore = applyPlatt([coldScore], bundle.calibrator, bundle.config.calibrationEnabled)[0];
    }
  } else {
    const rawEns =
      bundle.config.gbdtWeight * gbdtScore + (1 - bundle.config.gbdtWeight) * temporalScore;
    riskScore = applyPlatt([rawEns], bundle.calibrator, bundle.config.calibrationEnabled)[0];
  }

  const attributions =
    riskScore === null
      ? []
      : computeLocalAttribution(rowFull, rowStruct, features, isCold, bundle);

  return {
    riskScore: riskScore === null ? null : Number(riskScore.toFixed(4)),
    riskCategory: classifyRisk(riskScore, bundle.mediumThreshold, bundle.highThreshold),
    pathway,
    rfScore: Number(rfScore.toFixed(4)),
    gbdtScore: Number(gbdtScore.toFixed(4)),
    temporalScore: Number(temporalScore.toFixed(4)),
    attributions,
  };
}
