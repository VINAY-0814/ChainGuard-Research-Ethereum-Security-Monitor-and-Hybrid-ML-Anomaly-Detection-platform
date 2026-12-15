import { useMemo, useRef, useState } from 'react';
import { Upload, RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  Cell,
  ReferenceLine,
} from 'recharts';
import type {
  EngineeredFeatures,
  ExperimentConfig,
  ExperimentResult,
  ModelMetrics,
} from '../types/security';
import { scoreWhatIfVector, type TrainedModelBundle } from '../ml/engine';
import { riskTextClass } from './TransactionInspector';

interface ModelLabViewProps {
  experiment: ExperimentResult;
  bundle: TrainedModelBundle;
  config: ExperimentConfig;
  onChangeConfig: (next: ExperimentConfig) => void;
  onUploadCsv: (csvText: string, fileName: string) => void;
  onResetDataset: () => void;
  isCustomDataset: boolean;
  csvFeedback: { type: 'success' | 'error'; message: string } | null;
}

const MODEL_COLORS: Record<ModelMetrics['modelId'], string> = {
  hybrid_ensemble: '#1d4ed8',
  gbdt_xgboost: '#0f766e',
  temporal_bilstm: '#b45309',
  random_forest: '#64748b',
};

export function ModelLabView({
  experiment,
  bundle,
  config,
  onChangeConfig,
  onUploadCsv,
  onResetDataset,
  isCustomDataset,
  csvFeedback,
}: ModelLabViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedModelId, setSelectedModelId] = useState<ModelMetrics['modelId']>('hybrid_ensemble');

  // What-If Sandbox state
  const [whatIf, setWhatIf] = useState({
    valueEth: 6.5,
    gasPriceRatio: 2.8,
    calldataBytes: 520,
    calldataEntropy: 6.3,
    isApprovalCall: true,
    isContractCreation: false,
    isReverted: false,
    senderTxCount: 1, // Default 1 to showcase Cold-Start Structural Scoring immediately
    interArrivalSec: 45,
    counterpartyFanout: 0.85,
  });

  const selectedModel =
    experiment.models.find((m) => m.modelId === selectedModelId) || experiment.models[3];

  // Unified interpolated ROC curve grid for crisp Recharts multi-series plotting
  const rocSeries = useMemo(() => {
    const grid = Array.from({ length: 21 }, (_, i) => Number((i / 20).toFixed(2)));
    const interp = (pts: ModelMetrics['rocCurve'], xTarget: number) => {
      const sorted = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
      let best = 0;
      for (const p of sorted) {
        if (p.x <= xTarget + 1e-6) best = Math.max(best, p.y);
      }
      return Number(best.toFixed(3));
    };

    return grid.map((fpr) => {
      const row: Record<string, number> = { fpr, baseline: fpr };
      for (const m of experiment.models) {
        row[m.modelId] = interp(m.rocCurve, fpr);
      }
      return row;
    });
  }, [experiment.models]);

  // Unified interpolated PR curve grid
  const prSeries = useMemo(() => {
    const grid = Array.from({ length: 21 }, (_, i) => Number((i / 20).toFixed(2)));
    const interp = (pts: ModelMetrics['prCurve'], recTarget: number) => {
      const sorted = [...pts].sort((a, b) => a.x - b.x);
      let best = sorted[sorted.length - 1]?.y ?? 0;
      for (const p of sorted) {
        if (p.x >= recTarget - 0.03) {
          best = p.y;
          break;
        }
      }
      return Number(best.toFixed(3));
    };

    return grid.map((recall) => {
      const row: Record<string, number> = { recall };
      for (const m of experiment.models) {
        row[m.modelId] = interp(m.prCurve, recall);
      }
      return row;
    });
  }, [experiment.models]);

  const whatIfOutput = useMemo(() => {
    const vec: EngineeredFeatures = {
      valueLog: Math.log1p(Math.max(0, whatIf.valueEth)),
      gasPriceRatio: whatIf.gasPriceRatio,
      gasUtilization: 0.85,
      calldataLog: Math.log1p(Math.max(0, whatIf.calldataBytes)),
      calldataEntropy: whatIf.calldataEntropy,
      isContractCreation: whatIf.isContractCreation ? 1 : 0,
      isApprovalCall: whatIf.isApprovalCall ? 1 : 0,
      isReverted: whatIf.isReverted ? 1 : 0,
      senderTxCount: whatIf.senderTxCount,
      interArrivalLog: Math.log1p(Math.max(1, whatIf.interArrivalSec)),
      rollingValueZScore: whatIf.valueEth > 2 ? 2.1 : 0.2,
      rollingGasSpike: whatIf.gasPriceRatio,
      counterpartyFanout: whatIf.counterpartyFanout,
      burstVelocity: Math.log1p(3600 / Math.max(10, whatIf.interArrivalSec)),
    };
    return scoreWhatIfVector(bundle, vec);
  }, [bundle, whatIf]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUploadCsv(reader.result, file.name);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  const [[tn, fp], [fn, tp]] = selectedModel.confusionMatrix;

  return (
    <div className="space-y-6">
      {/* Experiment Controls & Dataset Loader */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Experimental Protocol & Dataset Configuration
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Active dataset: <span className="font-medium text-slate-800">{experiment.datasetName}</span> ·{' '}
              Train {experiment.trainCount} / Val {experiment.valCount} / Test {experiment.testCount} labelled records
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Labelled CSV
            </button>
            {isCustomDataset && (
              <button
                type="button"
                onClick={onResetDataset}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Corpus
              </button>
            )}
          </div>
        </div>

        {csvFeedback && (
          <div
            className={`text-xs px-3 py-2 rounded-md border ${
              csvFeedback.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-800'
                : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
          >
            {csvFeedback.message}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
          {/* Split Strategy */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">Validation Split Strategy</label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, splitStrategy: 'wallet_grouped_time' })}
                className={`px-2 py-1.5 text-xs font-medium rounded transition-colors ${
                  config.splitStrategy === 'wallet_grouped_time'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Wallet-Grouped
              </button>
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, splitStrategy: 'naive_time' })}
                className={`px-2 py-1.5 text-xs font-medium rounded transition-colors ${
                  config.splitStrategy === 'naive_time'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Naive (Leaked)
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {config.splitStrategy === 'wallet_grouped_time'
                ? '0% wallet overlap between train and test.'
                : `Warning: ${experiment.leakageAudit.overlappingWalletsTrainTest} test wallets leaked into training.`}
            </p>
          </div>

          {/* Cold-Start Policy */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 block">
              Cold-Start Policy (&lt;{config.minHistory} txs)
            </label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, coldStartMode: 'structural_fallback' })}
                className={`px-2 py-1.5 text-xs font-medium rounded transition-colors ${
                  config.coldStartMode === 'structural_fallback'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Structural Fallback
              </button>
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, coldStartMode: 'mark_insufficient' })}
                className={`px-2 py-1.5 text-xs font-medium rounded transition-colors ${
                  config.coldStartMode === 'mark_insufficient'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Mark Insufficient
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              {config.coldStartMode === 'structural_fallback'
                ? 'Scores fresh attacker wallets using structural payload & gas features.'
                : 'Reproduces original MIN_HISTORY blind spot (drops fresh wallets).'}
            </p>
          </div>

          {/* Sequence Window & Ensemble Weight */}
          <div className="space-y-2.5">
            <div>
              <div className="flex justify-between text-xs">
                <span className="font-medium text-slate-700">Temporal Window (W)</span>
                <span className="font-mono tabular-nums text-slate-900">{config.sequenceWindow} txs</span>
              </div>
              <input
                type="range"
                min={2}
                max={8}
                step={1}
                value={config.sequenceWindow}
                onChange={(e) => onChangeConfig({ ...config, sequenceWindow: Number(e.target.value) })}
                className="w-full accent-blue-700 mt-1"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs">
                <span className="font-medium text-slate-700">GBDT / Temporal Weight</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {Math.round(config.gbdtWeight * 100)}% / {Math.round((1 - config.gbdtWeight) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.2}
                max={0.85}
                step={0.05}
                value={config.gbdtWeight}
                onChange={(e) => onChangeConfig({ ...config, gbdtWeight: Number(e.target.value) })}
                className="w-full accent-blue-700 mt-1"
              />
            </div>
          </div>

          {/* Calibration & Thresholds */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">Platt Calibration</label>
              <button
                type="button"
                onClick={() =>
                  onChangeConfig({ ...config, calibrationEnabled: !config.calibrationEnabled })
                }
                className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                  config.calibrationEnabled
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                {config.calibrationEnabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700">PR-Curve Auto Thresholds</label>
              <button
                type="button"
                onClick={() => onChangeConfig({ ...config, autoThresholds: !config.autoThresholds })}
                className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors ${
                  config.autoThresholds
                    ? 'bg-blue-700 text-white border-blue-700'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                {config.autoThresholds ? 'Auto PR' : 'Manual'}
              </button>
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600">
              Active cutoffs: Med ≥ {(experiment.mediumThreshold * 100).toFixed(0)}% · High ≥{' '}
              {(experiment.highThreshold * 100).toFixed(0)}%
            </div>
          </div>
        </div>
      </section>

      {/* 4-Model Comparative Benchmark Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Held-Out Test Set Benchmarks (4 Architectures)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any model row to inspect its Confusion Matrix and Calibration Reliability Diagram below
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            Leakage audit F1 delta (Naive − Grouped):{' '}
            <span className="font-semibold text-slate-900">
              {experiment.leakageAudit.f1InflationGap >= 0 ? '+' : ''}
              {(experiment.leakageAudit.f1InflationGap * 100).toFixed(1)}%
            </span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Model Architecture</th>
                <th className="py-2.5 px-3 text-right">Accuracy</th>
                <th className="py-2.5 px-3 text-right">Precision</th>
                <th className="py-2.5 px-3 text-right">Recall</th>
                <th className="py-2.5 px-3 text-right">F1</th>
                <th className="py-2.5 px-3 text-right">ROC-AUC</th>
                <th className="py-2.5 px-3 text-right">PR-AUC</th>
                <th className="py-2.5 px-3 text-right">Brier</th>
                <th className="py-2.5 px-3 text-right">ECE</th>
                <th className="py-2.5 px-4 text-right">Cold-Start Recall</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {experiment.models.map((m) => {
                const isSelected = m.modelId === selectedModel.modelId;
                return (
                  <tr
                    key={m.modelId}
                    onClick={() => setSelectedModelId(m.modelId)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{m.modelName}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">{m.architectureNote}</div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                      {(m.accuracy * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                      {(m.precision * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                      {(m.recall * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {(m.f1 * 100).toFixed(1)}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-blue-700">
                      {m.rocAuc.toFixed(3)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-blue-700">
                      {m.prAuc.toFixed(3)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {m.brierScore.toFixed(3)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {m.ece.toFixed(3)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span
                        className={
                          m.coldStartRecall >= 0.7
                            ? 'text-emerald-700 font-semibold'
                            : 'text-red-700 font-semibold'
                        }
                      >
                        {(m.coldStartRecall * 100).toFixed(0)}% ({m.coldStartCaught}/{m.coldStartTotal})
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ROC & PR Curves */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">ROC Curve Comparison</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            True Positive Rate vs. False Positive Rate across thresholds
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rocSeries} margin={{ top: 5, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="fpr" type="number" domain={[0, 1]} tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '6px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line
                  type="linear"
                  dataKey="baseline"
                  name="Random (0.50)"
                  stroke="#cbd5e1"
                  strokeDasharray="4 4"
                  dot={false}
                />
                {experiment.models.map((m) => (
                  <Line
                    key={m.modelId}
                    type="monotone"
                    dataKey={m.modelId}
                    name={`${m.modelName.split(' (')[0]} (${m.rocAuc.toFixed(2)})`}
                    stroke={MODEL_COLORS[m.modelId]}
                    strokeWidth={m.modelId === 'hybrid_ensemble' ? 2.6 : 1.7}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">Precision-Recall Curve Comparison</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Preferred metric for class-imbalanced blockchain fraud detection
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={prSeries} margin={{ top: 5, right: 16, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="recall" type="number" domain={[0, 1]} tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '6px' }} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                {experiment.models.map((m) => (
                  <Line
                    key={m.modelId}
                    type="monotone"
                    dataKey={m.modelId}
                    name={`${m.modelName.split(' (')[0]} (AP ${m.prAuc.toFixed(2)})`}
                    stroke={MODEL_COLORS[m.modelId]}
                    strokeWidth={m.modelId === 'hybrid_ensemble' ? 2.6 : 1.7}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Confusion Matrix, Calibration Diagram & Global Feature Importance */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Confusion Matrix — {selectedModel.modelName}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Evaluated at High threshold ≥ {(experiment.highThreshold * 100).toFixed(0)}%
            </p>

            <div className="grid grid-cols-2 gap-3 mt-5">
              <div className="p-4 rounded-md bg-emerald-50/70 border border-emerald-200">
                <div className="text-[11px] font-medium text-emerald-800">True Negative (TN)</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-emerald-900 mt-1">
                  {tn}
                </div>
                <div className="text-[11px] text-emerald-700 mt-0.5">Benign correctly cleared</div>
              </div>
              <div className="p-4 rounded-md bg-amber-50/70 border border-amber-200">
                <div className="text-[11px] font-medium text-amber-800">False Positive (FP)</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-amber-900 mt-1">
                  {fp}
                </div>
                <div className="text-[11px] text-amber-700 mt-0.5">Benign flagged as illicit</div>
              </div>
              <div className="p-4 rounded-md bg-red-50/70 border border-red-200">
                <div className="text-[11px] font-medium text-red-800">False Negative (FN)</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-red-900 mt-1">
                  {fn}
                </div>
                <div className="text-[11px] text-red-700 mt-0.5">Illicit missed by cutoff</div>
              </div>
              <div className="p-4 rounded-md bg-blue-50/70 border border-blue-200">
                <div className="text-[11px] font-medium text-blue-800">True Positive (TP)</div>
                <div className="text-2xl font-mono tabular-nums font-semibold text-blue-900 mt-1">
                  {tp}
                </div>
                <div className="text-[11px] text-blue-700 mt-0.5">Illicit accurately caught</div>
              </div>
            </div>
          </div>

          <div className="pt-4 mt-4 border-t border-slate-200 text-xs text-slate-600 flex justify-between font-mono tabular-nums">
            <span>Specificity: {((tn / Math.max(1, tn + fp)) * 100).toFixed(1)}%</span>
            <span>FPR: {((fp / Math.max(1, tn + fp)) * 100).toFixed(1)}%</span>
          </div>
        </section>

        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Calibration Reliability Diagram
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-4">
            Predicted probability vs. empirical illicit rate (ECE {selectedModel.ece.toFixed(3)})
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={selectedModel.calibrationBins}
                margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="binLabel" tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis domain={[0, 1]} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '6px' }} />
                <ReferenceLine y={0.5} stroke="#e2e8f0" strokeDasharray="3 3" />
                <Line
                  type="monotone"
                  dataKey="meanPredicted"
                  name="Mean Predicted"
                  stroke="#94a3b8"
                  strokeDasharray="4 4"
                  strokeWidth={1.8}
                  dot={{ r: 2.5 }}
                />
                <Line
                  type="monotone"
                  dataKey="fractionPositive"
                  name="Observed Positive Rate"
                  stroke="#1d4ed8"
                  strokeWidth={2.2}
                  dot={{ r: 3.5, fill: '#1d4ed8' }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5">
          <h3 className="text-sm font-semibold text-slate-900">Global Permutation Importance</h3>
          <p className="text-xs text-slate-500 mt-0.5 mb-3">
            Blue = Structural (Cold-Start) · Slate = Temporal Sequence
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={experiment.featureImportances.slice(0, 8)}
                layout="vertical"
                margin={{ top: 4, right: 14, left: 6, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" domain={[0, 1]} tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={136}
                  tick={{ fontSize: 10, fill: '#334155' }}
                />
                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '6px' }} />
                <Bar dataKey="importance" name="Normalized Drop" radius={[0, 3, 3, 0]}>
                  {experiment.featureImportances.slice(0, 8).map((item) => (
                    <Cell
                      key={item.featureKey}
                      fill={item.group === 'Structural (Cold-Start)' ? '#1d4ed8' : '#475569'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Interactive What-If Inference Sandbox */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex items-center gap-2 pb-4 border-b border-slate-200">
          <SlidersHorizontal className="w-4 h-4 text-blue-700" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Interactive Single-Transaction Inference & Cold-Start Sandbox
            </h3>
            <p className="text-xs text-slate-500">
              Adjust on-chain features or set Prior Wallet Txs below {config.minHistory} to test the live cold-start fallback and XAI attribution
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-5">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-700 font-medium">Transfer Value (ETH)</span>
                <span className="font-mono tabular-nums text-slate-900">{whatIf.valueEth.toFixed(2)} ETH</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={0.25}
                value={whatIf.valueEth}
                onChange={(e) => setWhatIf({ ...whatIf, valueEth: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-700 font-medium">Gas Price / Baseline Ratio</span>
                <span className="font-mono tabular-nums text-slate-900">{whatIf.gasPriceRatio.toFixed(1)}×</span>
              </div>
              <input
                type="range"
                min={0.6}
                max={5.0}
                step={0.1}
                value={whatIf.gasPriceRatio}
                onChange={(e) => setWhatIf({ ...whatIf, gasPriceRatio: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-700 font-medium">Calldata Entropy (bits)</span>
                <span className="font-mono tabular-nums text-slate-900">{whatIf.calldataEntropy.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min={0}
                max={8}
                step={0.1}
                value={whatIf.calldataEntropy}
                onChange={(e) => setWhatIf({ ...whatIf, calldataEntropy: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-700 font-medium">Prior Wallet Transactions</span>
                <span className="font-mono tabular-nums text-slate-900">{whatIf.senderTxCount}</span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={1}
                value={whatIf.senderTxCount}
                onChange={(e) => setWhatIf({ ...whatIf, senderTxCount: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-700 font-medium">Inter-Arrival Time (s)</span>
                <span className="font-mono tabular-nums text-slate-900">{whatIf.interArrivalSec}s</span>
              </div>
              <input
                type="range"
                min={10}
                max={3600}
                step={10}
                value={whatIf.interArrivalSec}
                onChange={(e) => setWhatIf({ ...whatIf, interArrivalSec: Number(e.target.value) })}
                className="w-full accent-blue-700"
              />
            </label>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatIf.isApprovalCall}
                  onChange={(e) => setWhatIf({ ...whatIf, isApprovalCall: e.target.checked })}
                  className="accent-blue-700"
                />
                ERC-20 Approval
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatIf.isContractCreation}
                  onChange={(e) => setWhatIf({ ...whatIf, isContractCreation: e.target.checked })}
                  className="accent-blue-700"
                />
                Contract Deploy
              </label>
              <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatIf.isReverted}
                  onChange={(e) => setWhatIf({ ...whatIf, isReverted: e.target.checked })}
                  className="accent-blue-700"
                />
                Reverted
              </label>
            </div>
          </div>

          <div className="lg:col-span-5 bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
            <div className="flex items-baseline justify-between">
              <div>
                <div className="text-xs text-slate-500">Live Ensemble Verdict</div>
                <div className={`text-2xl font-mono tabular-nums mt-0.5 ${riskTextClass(whatIfOutput.riskCategory)}`}>
                  {whatIfOutput.riskScore !== null
                    ? `${(whatIfOutput.riskScore * 100).toFixed(1)}% · ${whatIfOutput.riskCategory}`
                    : 'Insufficient Data'}
                </div>
              </div>
              <div className="text-right text-xs text-slate-600">
                <div>Pathway</div>
                <div className="font-semibold text-slate-900">{whatIfOutput.pathway}</div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 text-xs font-mono tabular-nums">
              <div>
                <span className="text-slate-500 block font-sans">RF</span>
                {(whatIfOutput.rfScore * 100).toFixed(1)}%
              </div>
              <div>
                <span className="text-slate-500 block font-sans">GBDT</span>
                {(whatIfOutput.gbdtScore * 100).toFixed(1)}%
              </div>
              <div>
                <span className="text-slate-500 block font-sans">Temporal</span>
                {(whatIfOutput.temporalScore * 100).toFixed(1)}%
              </div>
            </div>

            {whatIfOutput.attributions.length > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500">Top Local Drivers</div>
                {whatIfOutput.attributions.slice(0, 4).map((a) => (
                  <div key={a.featureKey} className="flex justify-between text-xs">
                    <span className="text-slate-700 truncate pr-2">{a.label}</span>
                    <span
                      className={`font-mono tabular-nums shrink-0 ${
                        a.contribution >= 0 ? 'text-red-700 font-semibold' : 'text-emerald-700 font-semibold'
                      }`}
                    >
                      {a.contribution >= 0 ? '+' : ''}
                      {(a.contribution * 100).toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
