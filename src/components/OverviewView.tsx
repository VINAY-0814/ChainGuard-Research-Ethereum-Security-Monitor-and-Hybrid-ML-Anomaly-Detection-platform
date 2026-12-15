import { useMemo } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Cell,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import type { ExperimentResult, ScoredTransaction } from '../types/security';

interface OverviewViewProps {
  experiment: ExperimentResult;
  allTransactions: ScoredTransaction[];
  onNavigate: (tab: 'live' | 'lab' | 'wallet' | 'alerts') => void;
  onSelectTransaction: (tx: ScoredTransaction) => void;
}

export function OverviewView({
  experiment,
  allTransactions,
  onNavigate,
  onSelectTransaction,
}: OverviewViewProps) {
  const stats = useMemo(() => {
    let confirmed = 0;
    let pending = 0;
    let reverted = 0;
    let dropped = 0;
    let high = 0;
    let medium = 0;
    let low = 0;
    let insufficient = 0;
    let coldStartScored = 0;
    let coldStartHigh = 0;

    for (const tx of allTransactions) {
      if (tx.status === 'confirmed') confirmed++;
      else if (tx.status === 'pending') pending++;
      else if (tx.status === 'reverted') reverted++;
      else dropped++;

      if (tx.riskCategory === 'High') high++;
      else if (tx.riskCategory === 'Medium') medium++;
      else if (tx.riskCategory === 'Low') low++;
      else insufficient++;

      if (tx.scoringPathway === 'Cold-Start Structural') {
        coldStartScored++;
        if (tx.riskCategory === 'High' || tx.riskCategory === 'Medium') coldStartHigh++;
      }
    }

    return {
      total: allTransactions.length,
      confirmed,
      pending,
      reverted,
      dropped,
      high,
      medium,
      low,
      insufficient,
      coldStartScored,
      coldStartHigh,
    };
  }, [allTransactions]);

  const dailySeries = useMemo(() => {
    const byDay = new Map<string, { day: string; total: number; highRisk: number; reverted: number }>();
    for (const tx of allTransactions) {
      const day = new Date(tx.timestamp * 1000).toISOString().slice(5, 10);
      const entry = byDay.get(day) || { day, total: 0, highRisk: 0, reverted: 0 };
      entry.total += 1;
      if (tx.riskCategory === 'High') entry.highRisk += 1;
      if (tx.status === 'reverted') entry.reverted += 1;
      byDay.set(day, entry);
    }
    return [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  }, [allTransactions]);

  const riskDistData = useMemo(
    () => [
      { category: 'Low Risk', count: stats.low, color: '#15803d' },
      { category: 'Medium Risk', count: stats.medium, color: '#d97706' },
      { category: 'High Risk', count: stats.high, color: '#dc2626' },
      { category: 'Insufficient', count: stats.insufficient, color: '#64748b' },
    ],
    [stats]
  );

  const hybridModel = experiment.models.find((m) => m.modelId === 'hybrid_ensemble') || experiment.models[0];
  const recentHighRisk = useMemo(
    () =>
      allTransactions
        .filter((t) => t.riskCategory === 'High')
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 6),
    [allTransactions]
  );

  return (
    <div className="space-y-6">
      {/* Executive KPI Strip */}
      <section className="bg-white border border-slate-200 rounded-lg">
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 divide-y md:divide-y-0 md:divide-x divide-slate-200">
          {[
            { label: 'Total Indexed', value: stats.total.toLocaleString(), tone: 'text-slate-900' },
            { label: 'Confirmed', value: stats.confirmed.toLocaleString(), tone: 'text-emerald-700' },
            { label: 'Pending', value: stats.pending.toLocaleString(), tone: 'text-blue-700' },
            { label: 'Reverted / Drop', value: (stats.reverted + stats.dropped).toLocaleString(), tone: 'text-slate-700' },
            { label: 'High Risk', value: stats.high.toLocaleString(), tone: 'text-red-700' },
            { label: 'Medium Risk', value: stats.medium.toLocaleString(), tone: 'text-amber-700' },
            { label: 'Low Risk', value: stats.low.toLocaleString(), tone: 'text-emerald-700' },
            { label: 'Cold-Start Flagged', value: stats.coldStartHigh.toLocaleString(), tone: 'text-blue-700' },
          ].map((kpi) => (
            <div key={kpi.label} className="px-4 py-4">
              <div className="text-xs text-slate-500 whitespace-nowrap truncate">{kpi.label}</div>
              <div className={`text-2xl font-semibold font-mono tabular-nums mt-1 ${kpi.tone}`}>
                {kpi.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Primary Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                On-Chain Activity & High-Risk Detections
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Daily indexed transactions vs. calibrated high-risk flags ({experiment.datasetName})
              </p>
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              Operating thresholds: Medium ≥ {(experiment.mediumThreshold * 100).toFixed(0)}% · High ≥{' '}
              {(experiment.highThreshold * 100).toFixed(0)}%
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailySeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={{ stroke: '#cbd5e1' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '6px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="total" name="Total Transactions" fill="#cbd5e1" radius={[3, 3, 0, 0]} />
                <Line
                  type="monotone"
                  dataKey="highRisk"
                  name="High-Risk Flags"
                  stroke="#dc2626"
                  strokeWidth={2.2}
                  dot={{ r: 3, fill: '#dc2626' }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Risk Distribution</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Explicit status taxonomy & zero-history cold-start coverage
            </p>
            <div className="h-44 w-full mt-4">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={riskDistData} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis type="category" dataKey="category" width={82} tick={{ fontSize: 11, fill: '#334155' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#ffffff',
                      borderColor: '#cbd5e1',
                      borderRadius: '6px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="count" name="Transactions" radius={[0, 3, 3, 0]}>
                    {riskDistData.map((entry) => (
                      <Cell key={entry.category} fill={entry.color} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pt-4 mt-2 border-t border-slate-200 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Hybrid ROC-AUC / PR-AUC</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {hybridModel.rocAuc.toFixed(3)} / {hybridModel.prAuc.toFixed(3)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Platt Calibration (Brier / ECE)</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {hybridModel.brierScore.toFixed(3)} / {hybridModel.ece.toFixed(3)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Cold-Start Structural Scored</span>
              <span className="font-mono tabular-nums font-semibold text-blue-700">
                {stats.coldStartScored} txs ({stats.coldStartHigh} flagged)
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Methodological Verification Strip (Directly answering original project drawbacks) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              M.Tech Experimental Rigor — Verified Architectural Fixes
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live quantitative comparison between the baseline flaws and the upgraded leakage-free pipeline
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('lab')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-900 transition-colors whitespace-nowrap shrink-0"
          >
            Open Model Lab & Benchmarks
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4">
          <div>
            <div className="text-xs font-medium text-slate-500">01. Leakage-Free Wallet-Grouped Split</div>
            <div className="mt-1.5 flex items-baseline gap-3">
              <span className="text-xl font-semibold font-mono tabular-nums text-slate-900">
                {(experiment.leakageAudit.groupedSplitF1 * 100).toFixed(1)}% F1
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                vs. {(experiment.leakageAudit.naiveSplitF1 * 100).toFixed(1)}% naive split
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Naive row-level time splitting leaked{' '}
              <span className="font-mono font-medium text-slate-900">
                {experiment.leakageAudit.overlappingWalletsTrainTest}/{experiment.leakageAudit.totalTestWallets}
              </span>{' '}
              test wallets into training ({(experiment.leakageAudit.overlapRatio * 100).toFixed(0)}% overlap).
              Wallet-grouped temporal splitting enforces 0% wallet overlap.
            </p>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500">02. Cold-Start Structural Fallback</div>
            <div className="mt-1.5 flex items-baseline gap-3">
              <span className="text-xl font-semibold font-mono tabular-nums text-blue-700">
                {hybridModel.coldStartCaught}/{hybridModel.coldStartTotal} Caught
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                ({(hybridModel.coldStartRecall * 100).toFixed(0)}% test recall)
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Fresh attacker wallets with fewer than {experiment.config.minHistory} prior transactions are
              scored via structural gas, approval, and calldata-entropy features instead of being dropped.
            </p>
          </div>

          <div>
            <div className="text-xs font-medium text-slate-500">03. Calibrated PR-Curve Thresholding</div>
            <div className="mt-1.5 flex items-baseline gap-3">
              <span className="text-xl font-semibold font-mono tabular-nums text-emerald-700">
                ECE {hybridModel.ece.toFixed(3)}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Window W={experiment.config.sequenceWindow} steps
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
              Replaces the arbitrary Medium = High / 2 rule and 1-step LSTM reshape with Platt-calibrated
              probabilities, multi-step wallet sequences, and validation PR-curve operating thresholds.
            </p>
          </div>
        </div>
      </section>

      {/* Recent High-Risk Queue Preview */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Latest High-Risk Detections</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Click any flagged transaction to inspect local XAI feature attributions
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('alerts')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-900 transition-colors whitespace-nowrap shrink-0"
          >
            Triage All Alerts
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <th className="py-2.5 px-4">Tx Hash</th>
                <th className="py-2.5 px-4">Sender</th>
                <th className="py-2.5 px-4 text-right">Value (ETH)</th>
                <th className="py-2.5 px-4 text-right">Gas (Gwei)</th>
                <th className="py-2.5 px-4">Pathway</th>
                <th className="py-2.5 px-4">Top Risk Driver</th>
                <th className="py-2.5 px-4 text-right">Score</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {recentHighRisk.map((tx) => {
                const topAttr = tx.attributions[0];
                return (
                  <tr
                    key={tx.hash}
                    onClick={() => onSelectTransaction(tx)}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-mono text-slate-900">
                      {tx.hash.slice(0, 12)}…{tx.hash.slice(-6)}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-600">
                      {tx.sender.slice(0, 10)}…{tx.sender.slice(-4)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900">
                      {tx.valueEth.toFixed(4)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                      {tx.gasPriceGwei.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700">{tx.scoringPathway}</td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {topAttr ? `${topAttr.label}` : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-red-700">
                      {tx.riskScore !== null ? `${(tx.riskScore * 100).toFixed(1)}%` : '—'}
                    </td>
                  </tr>
                );
              })}
              {recentHighRisk.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No high-risk transactions under the current threshold settings.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
