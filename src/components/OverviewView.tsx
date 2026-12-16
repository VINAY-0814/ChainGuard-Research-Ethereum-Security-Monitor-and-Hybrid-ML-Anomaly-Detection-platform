import { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  ArrowRight,
  Box,
  ShieldCheck,
  AlertTriangle,
  Zap,
  Brain,
  Search,
  Download,
  Radio,
  Cpu,
  Bell,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { ExperimentResult, ScoredTransaction } from '../types/security';
import { formatUtcTime, riskTextClass, shortHex } from './TransactionInspector';

interface OverviewViewProps {
  experiment: ExperimentResult;
  allTransactions: ScoredTransaction[];
  isStreaming: boolean;
  onToggleStream: () => void;
  onNavigate: (tab: 'live' | 'lab' | 'wallet' | 'alerts') => void;
  onInspectWallet: (address: string) => void;
  onSelectTransaction: (tx: ScoredTransaction) => void;
}

type VolumeWindow = '6H' | '24H' | '7D' | 'ALL';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

export function OverviewView({
  experiment,
  allTransactions,
  isStreaming,
  onToggleStream,
  onNavigate,
  onInspectWallet,
  onSelectTransaction,
}: OverviewViewProps) {
  const [volumeWindow, setVolumeWindow] = useState<VolumeWindow>('ALL');
  const [quickAddress, setQuickAddress] = useState('');
  const [quickAddrError, setQuickAddrError] = useState<string | null>(null);

  const stats = useMemo(() => {
    let low = 0;
    let medium = 0;
    let high = 0;
    let insufficient = 0;
    let coldStartCaught = 0;

    for (const tx of allTransactions) {
      if (tx.riskCategory === 'Low') low++;
      else if (tx.riskCategory === 'Medium') medium++;
      else if (tx.riskCategory === 'High') high++;
      else insufficient++;

      if (tx.scoringPathway === 'Cold-Start Structural' && tx.riskCategory === 'High') {
        coldStartCaught++;
      }
    }

    const total = Math.max(1, allTransactions.length);
    const safePct = (low / total) * 100;
    const medPct = (medium / total) * 100;
    const highPct = (high / total) * 100;
    const alertsCount = high + medium;

    return {
      total: allTransactions.length,
      low,
      medium,
      high,
      insufficient,
      safePct,
      medPct,
      highPct,
      alertsCount,
      coldStartCaught,
    };
  }, [allTransactions]);

  const volumeSeries = useMemo(() => {
    if (allTransactions.length === 0) return [];
    const sorted = [...allTransactions].sort((a, b) => a.timestamp - b.timestamp);
    const maxTs = sorted[sorted.length - 1].timestamp;
    const cutoffSec =
      volumeWindow === '6H'
        ? maxTs - 6 * 3600
        : volumeWindow === '24H'
          ? maxTs - 24 * 3600
          : volumeWindow === '7D'
            ? maxTs - 7 * 86400
            : 0;

    const scoped = sorted.filter((t) => t.timestamp >= cutoffSec);
    const buckets = new Map<string, { label: string; total: number; safe: number; risky: number }>();

    for (const tx of scoped) {
      const iso = new Date(tx.timestamp * 1000).toISOString();
      const label =
        volumeWindow === '6H' || volumeWindow === '24H' ? iso.slice(11, 16) : iso.slice(5, 10);
      const b = buckets.get(label) || { label, total: 0, safe: 0, risky: 0 };
      b.total += 1;
      if (tx.riskCategory === 'High' || tx.riskCategory === 'Medium') b.risky += 1;
      else b.safe += 1;
      buckets.set(label, b);
    }

    return [...buckets.values()].slice(-16);
  }, [allTransactions, volumeWindow]);

  const kpiSparklines = useMemo(() => {
    const pts = volumeSeries.slice(-10);
    if (pts.length >= 2) {
      return pts.map((p, idx) => ({
        i: idx,
        total: p.total,
        safe: p.safe,
        high: p.risky,
        alerts: Math.max(1, p.risky),
      }));
    }
    return [
      { i: 0, total: 10, safe: 8, high: 2, alerts: 2 },
      { i: 1, total: 14, safe: 11, high: 3, alerts: 3 },
      { i: 2, total: 18, safe: 15, high: 3, alerts: 3 },
    ];
  }, [volumeSeries]);

  const riskPieData = useMemo(
    () => [
      { name: 'Low Risk', value: Math.max(1, stats.low), color: '#10b981' },
      { name: 'Medium Risk', value: stats.medium, color: '#f59e0b' },
      { name: 'High Risk', value: stats.high, color: '#f43f5e' },
    ],
    [stats]
  );

  const liveFeedRows = useMemo(
    () => [...allTransactions].sort((a, b) => b.timestamp - a.timestamp).slice(0, 6),
    [allTransactions]
  );

  const recentAlertRows = useMemo(
    () =>
      allTransactions
        .filter((t) => t.riskCategory === 'High' || t.riskCategory === 'Medium')
        .sort((a, b) => b.timestamp - a.timestamp)
        .slice(0, 4),
    [allTransactions]
  );

  const hybridModel =
    experiment.models.find((m) => m.modelId === 'hybrid_ensemble') || experiment.models[0];

  const modelTrendData = useMemo(
    () =>
      experiment.models.map((m) => ({
        name:
          m.modelId === 'random_forest'
            ? 'RF'
            : m.modelId === 'gbdt_xgboost'
              ? 'GBDT'
              : m.modelId === 'temporal_bilstm'
                ? 'SeqNet'
                : 'Hybrid',
        f1: Number((m.f1 * 100).toFixed(1)),
        auc: Number((m.rocAuc * 100).toFixed(1)),
      })),
    [experiment.models]
  );

  const accuracyPct = hybridModel.accuracy * 100;
  const ringRadius = 36;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - Math.min(1, hybridModel.accuracy));

  function handleQuickAnalyze() {
    const clean = quickAddress.trim().toLowerCase();
    if (!ETH_ADDRESS_RE.test(clean)) {
      setQuickAddrError('Enter a valid 0x address (40 hex chars) to inspect.');
      return;
    }
    setQuickAddrError(null);
    onInspectWallet(clean);
  }

  return (
    <div className="space-y-5">
      {/* Hero Banner with Emerald-Teal & Amber Gold Floating Ethereum Crystal */}
      <motion.section
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        className="relative overflow-hidden rounded-2xl border border-teal-400/20 bg-gradient-to-r from-[#071821]/90 via-[#0A222B]/80 to-[#112422]/75 backdrop-blur-md px-6 py-6 md:px-8 md:py-7"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-7 space-y-2.5 relative z-10">
            <div className="flex items-center gap-2 text-xs text-teal-300 font-medium">
              <span>Real-Time Blockchain Monitoring</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span className="text-slate-300">
                {experiment.config.splitStrategy === 'wallet_grouped_time'
                  ? 'Wallet-Grouped Temporal Validation'
                  : 'Naive Split Audit Mode'}
              </span>
            </div>

            <h2 className="text-[clamp(1.85rem,3.2vw,2.75rem)] font-bold leading-[1.12] tracking-tight text-white">
              Smarter Detection.
              <br />
              <span className="bg-gradient-to-r from-amber-300 via-teal-300 to-cyan-300 bg-clip-text text-transparent">
                Safer Blockchain.
              </span>
            </h2>

            <p className="text-sm text-slate-300 max-w-xl">
              AI-powered Ethereum anomaly detection with calibrated hybrid ensembles, zero-history
              cold-start scoring, and per-transaction XAI attributions.
            </p>
          </div>

          <div className="lg:col-span-5 relative h-40 md:h-44 flex items-center justify-center">
            <div className="relative w-64 h-44 flex items-center justify-center">
              <div className="absolute w-36 h-36 rounded-full bg-teal-500/25 blur-2xl" />
              <div className="absolute w-24 h-24 rounded-full bg-amber-400/18 blur-xl translate-x-6 -translate-y-4" />

              <svg
                viewBox="0 0 260 180"
                className="absolute inset-0 w-full h-full pointer-events-none"
                aria-hidden="true"
              >
                <ellipse
                  cx="130"
                  cy="96"
                  rx="110"
                  ry="36"
                  fill="none"
                  stroke="url(#orbitGradTeal)"
                  strokeWidth="1"
                  strokeDasharray="4 4"
                />
                <ellipse
                  cx="130"
                  cy="96"
                  rx="82"
                  ry="26"
                  fill="none"
                  stroke="rgba(45,212,191,0.35)"
                  strokeWidth="1"
                />
                <defs>
                  <linearGradient id="orbitGradTeal" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.2" />
                    <stop offset="50%" stopColor="#2dd4bf" stopOpacity="0.7" />
                    <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.3" />
                  </linearGradient>
                </defs>
              </svg>

              <div className="relative z-10 animate-float-slow">
                <svg viewBox="0 0 120 150" className="w-24 h-32 drop-shadow-[0_0_24px_rgba(20,184,166,0.5)]">
                  <defs>
                    <linearGradient id="ethTopTealL" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#5eead4" />
                      <stop offset="100%" stopColor="#0d9488" />
                    </linearGradient>
                    <linearGradient id="ethTopTealR" x1="0" y1="0" x2="1" y2="1">
                      <stop offset="0%" stopColor="#fcd34d" />
                      <stop offset="100%" stopColor="#0891b2" />
                    </linearGradient>
                    <linearGradient id="ethBotTealL" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#0f766e" />
                      <stop offset="100%" stopColor="#064e3b" />
                    </linearGradient>
                    <linearGradient id="ethBotTealR" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#06b6d4" />
                      <stop offset="100%" stopColor="#115e59" />
                    </linearGradient>
                  </defs>
                  <polygon points="60,8 22,72 60,94" fill="url(#ethTopTealL)" opacity="0.95" />
                  <polygon points="60,8 98,72 60,94" fill="url(#ethTopTealR)" opacity="0.95" />
                  <polygon points="60,55 22,72 60,94" fill="#99f6e4" opacity="0.35" />
                  <polygon points="60,55 98,72 60,94" fill="#fde68a" opacity="0.3" />
                  <polygon points="60,104 22,82 60,142" fill="url(#ethBotTealL)" opacity="0.92" />
                  <polygon points="60,104 98,82 60,142" fill="url(#ethBotTealR)" opacity="0.92" />
                </svg>
              </div>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Row 1: 4 Tinted KPI Cards with Sparklines */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="relative overflow-hidden rounded-xl border border-cyan-400/25 bg-gradient-to-br from-[#0D2B38]/85 via-[#091D29]/90 to-[#07131C]/90 backdrop-blur-md p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-cyan-500/20 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                <Box className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs text-slate-300">Total Transactions</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-white mt-0.5">
                  {stats.total.toLocaleString()}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-teal-300 mt-0.5">
                  {experiment.labelledRecords} labelled · {stats.coldStartCaught} cold-start caught
                </div>
              </div>
            </div>
            <div className="w-20 h-12 shrink-0 self-end">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={kpiSparklines}>
                  <Area type="monotone" dataKey="total" stroke="#22d3ee" strokeWidth={2} fill="#22d3ee" fillOpacity={0.18} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-emerald-400/25 bg-gradient-to-br from-[#0C2F27]/85 via-[#08201E]/90 to-[#061418]/90 backdrop-blur-md p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs text-slate-300">Safe Transactions</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-white mt-0.5">
                  {stats.safePct.toFixed(1)}%
                </div>
                <div className="text-[11px] font-mono tabular-nums text-emerald-300 mt-0.5">
                  {stats.low.toLocaleString()} low-risk verified
                </div>
              </div>
            </div>
            <div className="w-20 h-12 shrink-0 self-end">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={kpiSparklines}>
                  <Area type="monotone" dataKey="safe" stroke="#10b981" strokeWidth={2} fill="#10b981" fillOpacity={0.18} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-rose-400/25 bg-gradient-to-br from-[#34131E]/85 via-[#21101C]/90 to-[#110E18]/90 backdrop-blur-md p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-500/20 border border-rose-400/30 flex items-center justify-center text-rose-300 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs text-slate-300">High Risk</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-white mt-0.5">
                  {stats.high.toLocaleString()}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-rose-300 mt-0.5">
                  {stats.highPct.toFixed(1)}% of indexed flow
                </div>
              </div>
            </div>
            <div className="w-20 h-12 shrink-0 self-end">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={kpiSparklines}>
                  <Area type="monotone" dataKey="high" stroke="#f43f5e" strokeWidth={2} fill="#f43f5e" fillOpacity={0.2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-amber-400/25 bg-gradient-to-br from-[#322312]/85 via-[#1E1914]/90 to-[#0C1419]/90 backdrop-blur-md p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-500/20 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <div className="text-xs text-slate-300">Alerts</div>
                <div className="text-2xl font-bold font-mono tabular-nums text-white mt-0.5">
                  {stats.alertsCount.toLocaleString()}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-amber-300 mt-0.5">
                  {stats.high} high · {stats.medium} medium
                </div>
              </div>
            </div>
            <div className="w-20 h-12 shrink-0 self-end">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={kpiSparklines}>
                  <Area type="monotone" dataKey="alerts" stroke="#f59e0b" strokeWidth={2} fill="#f59e0b" fillOpacity={0.2} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </section>

      {/* Row 2: Transaction Volume + AI Risk Score + Live Transaction Feed */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-5 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-white">Transaction Volume</h3>
              <p className="text-[11px] text-slate-400">Total, Safe &amp; Risky trajectory</p>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-[#050C12] border border-white/10 rounded-md">
              {(['6H', '24H', '7D', 'ALL'] as VolumeWindow[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setVolumeWindow(w)}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors ${
                    volumeWindow === w
                      ? 'bg-gradient-to-r from-teal-500 to-cyan-600 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>

          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={volumeSeries} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="volTotalTeal" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2dd4bf" stopOpacity={0.35} />
                    <stop offset="100%" stopColor="#2dd4bf" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="volSafeEmerald" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#10b981" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#10b981" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#06131B',
                    borderColor: 'rgba(45,212,191,0.35)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
                <Area type="monotone" dataKey="total" name="Total" stroke="#2dd4bf" strokeWidth={2.2} fill="url(#volTotalTeal)" />
                <Area type="monotone" dataKey="safe" name="Safe" stroke="#10b981" strokeWidth={2} fill="url(#volSafeEmerald)" />
                <Area type="monotone" dataKey="risky" name="Risky" stroke="#f43f5e" strokeWidth={2} fillOpacity={0} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-3 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-5 flex flex-col justify-between">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-teal-300" />
            <h3 className="text-sm font-semibold text-white">AI Risk Score</h3>
          </div>

          <div className="relative h-44 w-full flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={riskPieData}
                  dataKey="value"
                  innerRadius={52}
                  outerRadius={70}
                  paddingAngle={3}
                  stroke="none"
                >
                  {riskPieData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-2xl font-bold font-mono tabular-nums text-white">
                {stats.safePct.toFixed(1)}%
              </span>
              <span className="text-[11px] text-emerald-400 font-medium">Low Risk</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/10 text-center text-xs">
            <div>
              <div className="text-emerald-400 font-medium">Low</div>
              <div className="font-mono tabular-nums text-slate-200 mt-0.5">
                {stats.safePct.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-amber-400 font-medium">Medium</div>
              <div className="font-mono tabular-nums text-slate-200 mt-0.5">
                {stats.medPct.toFixed(1)}%
              </div>
            </div>
            <div>
              <div className="text-rose-400 font-medium">High</div>
              <div className="font-mono tabular-nums text-slate-200 mt-0.5">
                {stats.highPct.toFixed(1)}%
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-white">Live Transaction Feed</h3>
            <button
              type="button"
              onClick={onToggleStream}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                isStreaming
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                  : 'bg-white/5 border-white/15 text-slate-300 hover:bg-white/10'
              }`}
            >
              {isStreaming ? 'Streaming Live' : 'Start Live'}
            </button>
          </div>

          <div className="divide-y divide-white/[0.06] flex-1">
            {liveFeedRows.map((tx) => (
              <button
                key={tx.hash}
                type="button"
                onClick={() => onSelectTransaction(tx)}
                className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-white/[0.04] rounded px-1.5 -mx-1.5 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-mono text-slate-100 truncate">
                    {shortHex(tx.hash, 6, 4)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    From {shortHex(tx.sender, 6, 4)} → {tx.receiver ? shortHex(tx.receiver, 6, 4) : 'Deploy'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xs font-mono tabular-nums text-slate-100">
                    {tx.valueEth.toFixed(2)} ETH
                  </div>
                  <div className={`text-[11px] font-mono tabular-nums ${riskTextClass(tx.riskCategory)}`}>
                    {tx.riskCategory} · {formatUtcTime(tx.timestamp).slice(11)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Row 3: Risk Distribution + Recent Alerts + Model Performance */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        <div className="lg:col-span-4 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-5 flex flex-col justify-between">
          <div className="flex items-center gap-2 mb-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">Risk Distribution</h3>
          </div>

          <div className="grid grid-cols-2 gap-3 items-center my-auto">
            <div className="relative h-36">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={riskPieData}
                    dataKey="value"
                    innerRadius={40}
                    outerRadius={56}
                    paddingAngle={2}
                    stroke="none"
                  >
                    {riskPieData.map((entry) => (
                      <Cell key={entry.name} fill={entry.color} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-base font-bold font-mono tabular-nums text-white">
                  {stats.safePct.toFixed(1)}%
                </span>
                <span className="text-[10px] text-emerald-400">Safe</span>
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-emerald-400">Low Risk</span>
                <span className="font-mono tabular-nums text-slate-200">{stats.low}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-amber-400">Medium Risk</span>
                <span className="font-mono tabular-nums text-slate-200">{stats.medium}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-rose-400">High Risk</span>
                <span className="font-mono tabular-nums text-slate-200">{stats.high}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Insufficient</span>
                <span className="font-mono tabular-nums text-slate-300">{stats.insufficient}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-rose-400" />
              <h3 className="text-sm font-semibold text-white">Recent Alerts</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="inline-flex items-center gap-1 text-xs text-teal-300 hover:text-teal-200 transition-colors"
            >
              View All
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="space-y-2.5 flex-1">
            {recentAlertRows.map((tx) => (
              <button
                key={tx.hash}
                type="button"
                onClick={() => onSelectTransaction(tx)}
                className="w-full flex items-center justify-between gap-2 text-left py-1.5 px-2 -mx-2 rounded hover:bg-white/[0.04] transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-100 truncate">
                    {tx.attributions[0]?.label || 'Anomalous on-chain pattern'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate">
                    {shortHex(tx.sender, 7, 4)} · {tx.valueEth.toFixed(2)} ETH
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className={`text-xs ${riskTextClass(tx.riskCategory)}`}>
                    {tx.riskCategory}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-slate-500">
                    {formatUtcTime(tx.timestamp).slice(11)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-4 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-sm font-semibold text-white">Model Performance</h3>
            <button
              type="button"
              onClick={() => onNavigate('lab')}
              className="inline-flex items-center gap-1 text-xs text-teal-300 hover:text-teal-200 transition-colors"
            >
              View Details
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 items-center">
            <div className="flex items-center justify-center">
              <svg viewBox="0 0 96 96" className="w-24 h-24">
                <circle cx="48" cy="48" r={ringRadius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="8" />
                <circle
                  cx="48"
                  cy="48"
                  r={ringRadius}
                  fill="none"
                  stroke="#10b981"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  transform="rotate(-90 48 48)"
                />
                <text x="48" y="46" textAnchor="middle" className="fill-white text-[14px] font-mono font-bold">
                  {accuracyPct.toFixed(1)}%
                </text>
                <text x="48" y="60" textAnchor="middle" className="fill-emerald-400 text-[9px]">
                  Accuracy
                </text>
              </svg>
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Precision</span>
                <span className="font-mono tabular-nums font-semibold text-slate-100">
                  {(hybridModel.precision * 100).toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Recall</span>
                <span className="font-mono tabular-nums font-semibold text-slate-100">
                  {(hybridModel.recall * 100).toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">F1-Score</span>
                <span className="font-mono tabular-nums font-semibold text-slate-100">
                  {(hybridModel.f1 * 100).toFixed(1)}%
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">ROC-AUC</span>
                <span className="font-mono tabular-nums font-semibold text-teal-300">
                  {(hybridModel.rocAuc * 100).toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          <div className="h-16 w-full mt-2">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={modelTrendData} margin={{ top: 4, right: 8, left: -24, bottom: 0 }}>
                <XAxis dataKey="name" tick={{ fontSize: 9, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <YAxis domain={[50, 100]} tick={{ fontSize: 9, fill: '#94a3b8' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#06131B',
                    borderColor: 'rgba(45,212,191,0.35)',
                    borderRadius: '6px',
                    fontSize: '11px',
                  }}
                />
                <Line type="monotone" dataKey="auc" name="ROC-AUC %" stroke="#2dd4bf" strokeWidth={2} dot={{ r: 2.5, fill: '#fbbf24' }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Row 4: Wallet Analysis Bar + Quick Actions Bar */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-5 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-4 space-y-2.5">
          <div className="text-xs font-semibold text-white">Wallet Analysis</div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={quickAddress}
                onChange={(e) => setQuickAddress(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleQuickAnalyze();
                }}
                placeholder="Enter wallet address (0x...)"
                aria-label="Enter wallet address to analyze"
                className="w-full pl-8 pr-3 py-2 text-xs font-mono bg-[#040B10] border border-teal-400/20 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-400"
              />
            </div>
            <button
              type="button"
              onClick={handleQuickAnalyze}
              className="px-4 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-teal-400 to-cyan-400 hover:from-teal-300 hover:to-cyan-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Analyze
            </button>
          </div>
          {quickAddrError && <p className="text-[11px] text-rose-400">{quickAddrError}</p>}
        </div>

        <div className="lg:col-span-7 rounded-xl border border-teal-400/15 bg-[#08151E]/80 backdrop-blur-md p-4 space-y-2.5">
          <div className="text-xs font-semibold text-white">Quick Actions</div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate('wallet')}
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-cyan-200 bg-cyan-500/15 border border-cyan-400/30 hover:bg-cyan-500/25 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              Collect Historical Data
            </button>
            <button
              type="button"
              onClick={onToggleStream}
              className={`inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                isStreaming
                  ? 'text-rose-200 bg-rose-500/15 border-rose-400/35 hover:bg-rose-500/25'
                  : 'text-emerald-200 bg-emerald-500/15 border-emerald-400/35 hover:bg-emerald-500/25'
              }`}
            >
              <Radio className="w-3.5 h-3.5 shrink-0" />
              {isStreaming ? 'Pause Live Monitoring' : 'Start Live Monitoring'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('lab')}
              className="inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-medium text-amber-200 bg-amber-500/15 border border-amber-400/35 hover:bg-amber-500/25 rounded-lg transition-colors whitespace-nowrap"
            >
              <Cpu className="w-3.5 h-3.5 shrink-0" />
              Train &amp; Benchmark Model
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
