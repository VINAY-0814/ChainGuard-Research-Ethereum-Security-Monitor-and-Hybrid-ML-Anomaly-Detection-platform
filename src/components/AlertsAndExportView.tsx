import { useMemo, useState } from 'react';
import { Copy, Check, Download } from 'lucide-react';
import type {
  AlertStatus,
  AlertTriageRecord,
  ExperimentResult,
  ScoredTransaction,
} from '../types/security';
import { formatUtcTime, riskTextClass, shortHex } from './TransactionInspector';

interface AlertsAndExportViewProps {
  experiment: ExperimentResult;
  allTransactions: ScoredTransaction[];
  triageMap: Record<string, AlertTriageRecord>;
  onUpdateTriage: (hash: string, status: AlertStatus, note: string) => void;
  onSelectTransaction: (tx: ScoredTransaction) => void;
}

export function buildLatexBenchmarkTable(experiment: ExperimentResult): string {
  const rows = experiment.models
    .map(
      (m) =>
        `${m.modelName.replace('&', '\\&')} & ${(m.precision * 100).toFixed(1)}\\% & ${(m.recall * 100).toFixed(1)}\\% & ${(m.f1 * 100).toFixed(1)}\\% & ${m.rocAuc.toFixed(3)} & ${m.prAuc.toFixed(3)} & ${m.ece.toFixed(3)} & ${(m.coldStartRecall * 100).toFixed(0)}\\% \\\\`
    )
    .join('\n');

  return `\\begin{table}[htbp]
\\centering
\\caption{Held-Out Test Set Performance on ${experiment.datasetName} (Split: ${experiment.config.splitStrategy === 'wallet_grouped_time' ? 'Wallet-Grouped Temporal, 0\\% Wallet Overlap' : 'Naive Temporal Split'}, Window $W=${experiment.config.sequenceWindow}$, High Cutoff $\\tau_H=${experiment.highThreshold.toFixed(2)}$).}
\\label{tab:ethereum_ml_benchmarks}
\\begin{tabular}{lccccccc}
\\toprule
Model Architecture & Prec. & Rec. & F1 & ROC-AUC & PR-AUC & ECE & Cold-Start Rec. \\\\
\\midrule
${rows}
\\bottomrule
\\end{tabular}
\\end{table}

% Leakage Audit Summary:
% Naive Time Split Overlapping Wallets: ${experiment.leakageAudit.overlappingWalletsTrainTest}/${experiment.leakageAudit.totalTestWallets} (${(experiment.leakageAudit.overlapRatio * 100).toFixed(1)}%)
% Naive Split F1: ${(experiment.leakageAudit.naiveSplitF1 * 100).toFixed(1)}% vs Wallet-Grouped F1: ${(experiment.leakageAudit.groupedSplitF1 * 100).toFixed(1)}% (Gap: ${(experiment.leakageAudit.f1InflationGap * 100).toFixed(1)}%)`;
}

function triggerDownload(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function AlertsAndExportView({
  experiment,
  allTransactions,
  triageMap,
  onUpdateTriage,
  onSelectTransaction,
}: AlertsAndExportViewProps) {
  const [riskScope, setRiskScope] = useState<'high_medium' | 'high' | 'medium'>('high_medium');
  const [statusFilter, setStatusFilter] = useState<'all' | AlertStatus>('all');
  const [page, setPage] = useState(1);
  const [copiedLatex, setCopiedLatex] = useState(false);
  const pageSize = 15;

  const alerts = useMemo(() => {
    return allTransactions
      .filter((tx) => {
        if (riskScope === 'high' && tx.riskCategory !== 'High') return false;
        if (riskScope === 'medium' && tx.riskCategory !== 'Medium') return false;
        if (riskScope === 'high_medium' && tx.riskCategory !== 'High' && tx.riskCategory !== 'Medium') {
          return false;
        }
        const triage = triageMap[tx.hash]?.status || 'Unreviewed';
        if (statusFilter !== 'all' && triage !== statusFilter) return false;
        return true;
      })
      .sort((a, b) => (b.riskScore ?? 0) - (a.riskScore ?? 0) || b.timestamp - a.timestamp);
  }, [allTransactions, riskScope, statusFilter, triageMap]);

  const totalPages = Math.max(1, Math.ceil(alerts.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleAlerts = alerts.slice((safePage - 1) * pageSize, safePage * pageSize);

  const latexCode = useMemo(() => buildLatexBenchmarkTable(experiment), [experiment]);

  async function handleCopyLatex() {
    try {
      await navigator.clipboard.writeText(latexCode);
      setCopiedLatex(true);
      setTimeout(() => setCopiedLatex(false), 1800);
    } catch {
      triggerDownload('chainguard_benchmarks.tex', latexCode, 'text/plain;charset=utf-8');
    }
  }

  function handleExportCsv() {
    const header = [
      'timestamp_utc',
      'hash',
      'sender',
      'receiver',
      'value_eth',
      'gas_price_gwei',
      'status',
      'risk_score',
      'risk_category',
      'scoring_pathway',
      'top_xai_driver',
      'triage_status',
      'analyst_note',
    ].join(',');
    const rows = alerts.map((tx) => {
      const t = triageMap[tx.hash];
      const topDriver = tx.attributions[0]?.label || '';
      const safeNote = (t?.note || '').replace(/"/g, '""');
      return [
        formatUtcTime(tx.timestamp),
        tx.hash,
        tx.sender,
        tx.receiver ?? 'CONTRACT_CREATION',
        tx.valueEth,
        tx.gasPriceGwei,
        tx.status,
        tx.riskScore ?? '',
        tx.riskCategory,
        tx.scoringPathway,
        `"${topDriver}"`,
        t?.status || 'Unreviewed',
        `"${safeNote}"`,
      ].join(',');
    });
    triggerDownload('chainguard_triaged_alerts.csv', [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  }

  function handleExportExperimentJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      datasetName: experiment.datasetName,
      config: experiment.config,
      thresholds: {
        medium: experiment.mediumThreshold,
        high: experiment.highThreshold,
      },
      leakageAudit: experiment.leakageAudit,
      models: experiment.models,
      featureImportances: experiment.featureImportances,
    };
    triggerDownload(
      'chainguard_experiment_report.json',
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
  }

  return (
    <div className="space-y-6">
      {/* Triage Filter Bar */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-50">
              Paginated Alert Triage Queue ({alerts.length})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Model risk flags are calibrated statistical indicators, not confirmed legal proof of fraud. Triage decisions persist locally.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/10 hover:bg-white/[0.08] rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Alerts CSV
            </button>
            <button
              type="button"
              onClick={handleExportExperimentJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export Experiment JSON
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#040B10] border border-white/[0.06] rounded-md">
            {(
              [
                ['high_medium', 'High & Medium'],
                ['high', 'High Only'],
                ['medium', 'Medium Only'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setRiskScope(k);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  riskScope === k ? 'bg-teal-500 text-slate-950 font-semibold' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#040B10] border border-white/[0.06] rounded-md">
            {(['all', 'Unreviewed', 'Confirmed Illicit', 'False Positive', 'Escalated'] as const).map(
              (st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStatusFilter(st);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    statusFilter === st
                      ? 'bg-teal-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {st === 'all' ? 'All Statuses' : st}
                </button>
              )
            )}
          </div>
        </div>
      </section>

      {/* Alert Queue Table */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                <th className="py-2.5 px-4">Time (UTC)</th>
                <th className="py-2.5 px-4">Tx Hash</th>
                <th className="py-2.5 px-4">Sender</th>
                <th className="py-2.5 px-4 text-right">Value (ETH)</th>
                <th className="py-2.5 px-4 text-right">Score</th>
                <th className="py-2.5 px-4">Top XAI Driver</th>
                <th className="py-2.5 px-4">Triage Disposition</th>
                <th className="py-2.5 px-4">Analyst Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {visibleAlerts.map((tx) => {
                const record = triageMap[tx.hash] || {
                  hash: tx.hash,
                  status: 'Unreviewed' as AlertStatus,
                  note: '',
                  updatedAt: '',
                };
                return (
                  <tr key={tx.hash} className="hover:bg-white/[0.04] transition-colors">
                    <td
                      onClick={() => onSelectTransaction(tx)}
                      className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap cursor-pointer"
                    >
                      {formatUtcTime(tx.timestamp).slice(5)}
                    </td>
                    <td
                      onClick={() => onSelectTransaction(tx)}
                      className="py-2.5 px-4 font-mono text-blue-400 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      {shortHex(tx.hash, 10, 4)}
                    </td>
                    <td
                      onClick={() => onSelectTransaction(tx)}
                      className="py-2.5 px-4 font-mono text-slate-300 whitespace-nowrap cursor-pointer"
                    >
                      {shortHex(tx.sender, 8, 4)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100 whitespace-nowrap">
                      {tx.valueEth.toFixed(4)}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${riskTextClass(tx.riskCategory)}`}
                    >
                      {tx.riskScore !== null ? `${(tx.riskScore * 100).toFixed(1)}%` : '—'} ·{' '}
                      {tx.riskCategory}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 max-w-[180px] truncate">
                      {tx.attributions[0]?.label || tx.scoringPathway}
                    </td>
                    <td className="py-2.5 px-4">
                      <select
                        value={record.status}
                        aria-label={`Triage status for ${tx.hash}`}
                        onChange={(e) =>
                          onUpdateTriage(tx.hash, e.target.value as AlertStatus, record.note)
                        }
                        className="text-xs bg-[#040B10] border border-white/10 rounded px-2 py-1 text-slate-200 focus:outline-none focus:border-blue-500"
                      >
                        <option value="Unreviewed">Unreviewed</option>
                        <option value="Confirmed Illicit">Confirmed Illicit</option>
                        <option value="False Positive">False Positive</option>
                        <option value="Escalated">Escalated</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-4">
                      <input
                        type="text"
                        value={record.note}
                        onChange={(e) => onUpdateTriage(tx.hash, record.status, e.target.value)}
                        placeholder="Add verification note…"
                        aria-label={`Analyst note for ${tx.hash}`}
                        className="w-44 text-xs bg-[#040B10] border border-white/10 rounded px-2 py-1 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                      />
                    </td>
                  </tr>
                );
              })}
              {visibleAlerts.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    No alerts match the selected risk tier and triage filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
          <span className="font-mono tabular-nums">
            Page {safePage} of {totalPages} · {alerts.length} alerts total
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 border border-white/10 rounded-md bg-white/[0.04] text-slate-200 hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 border border-white/10 rounded-md bg-white/[0.04] text-slate-200 hover:bg-white/[0.08] disabled:opacity-35 transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      </section>

      {/* Dissertation LaTeX Export Panel */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-50">
              Dissertation-Ready LaTeX Benchmark Table
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Auto-synced with your active Model Lab configuration, leakage audit, and held-out test metrics
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLatex}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/10 hover:bg-white/[0.08] rounded-md transition-colors whitespace-nowrap"
            >
              {copiedLatex ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedLatex ? 'Copied' : 'Copy LaTeX'}
            </button>
            <button
              type="button"
              onClick={() =>
                triggerDownload('chainguard_benchmarks.tex', latexCode, 'text/plain;charset=utf-8')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-md transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download .tex
            </button>
          </div>
        </div>

        <pre className="p-4 bg-[#040B10] border border-white/[0.08] rounded-md text-[11px] font-mono text-slate-300 overflow-x-auto leading-relaxed">
          {latexCode}
        </pre>
      </section>
    </div>
  );
}
