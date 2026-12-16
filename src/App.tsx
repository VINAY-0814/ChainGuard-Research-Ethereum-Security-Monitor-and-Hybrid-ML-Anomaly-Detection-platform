import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Radio,
  BarChart3,
  Wallet,
  Bell,
  Download,
  Menu,
  X,
  Shield,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  buildEthereumResearchDataset,
  CURATED_WALLETS,
  generateLiveMempoolTx,
} from './data/ethereumDataset';
import {
  DEFAULT_EXPERIMENT_CONFIG,
  runFullExperiment,
  scoreIncomingTransactions,
} from './ml/engine';
import { parseUploadedDatasetCsv } from './ml/csvParser';
import type {
  AlertStatus,
  AlertTriageRecord,
  ExperimentConfig,
  RawTransaction,
  ScoredTransaction,
} from './types/security';
import { BackgroundVideoAnimation } from './components/BackgroundVideoAnimation';
import { OverviewView } from './components/OverviewView';
import { LiveMonitorView } from './components/LiveMonitorView';
import { ModelLabView } from './components/ModelLabView';
import { WalletForensicsView } from './components/WalletForensicsView';
import { AlertsAndExportView, buildLatexBenchmarkTable } from './components/AlertsAndExportView';
import { TransactionInspector } from './components/TransactionInspector';

type NavTab = 'overview' | 'live' | 'lab' | 'wallet' | 'alerts';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'live', label: 'Live Monitoring', icon: Radio },
  { id: 'lab', label: 'Analytics & Models', icon: BarChart3 },
  { id: 'wallet', label: 'Wallet Analysis', icon: Wallet },
  { id: 'alerts', label: 'Alerts & Export', icon: Bell },
];

const TRIAGE_STORAGE_KEY = 'chainguard_alert_triage_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [clockNow, setClockNow] = useState(() => new Date());

  const defaultDataset = useMemo(() => buildEthereumResearchDataset(202604), []);
  const [baseDataset, setBaseDataset] = useState<RawTransaction[]>(defaultDataset);
  const [datasetName, setDatasetName] = useState<string>('Ethereum Mainnet Research Corpus');
  const [isCustomDataset, setIsCustomDataset] = useState(false);
  const [csvFeedback, setCsvFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [config, setConfig] = useState<ExperimentConfig>(DEFAULT_EXPERIMENT_CONFIG);

  const { result: experiment, bundle } = useMemo(
    () => runFullExperiment(baseDataset, datasetName, config),
    [baseDataset, datasetName, config]
  );

  const [liveTxs, setLiveTxs] = useState<ScoredTransaction[]>([]);
  const [isStreaming, setIsStreaming] = useState(true);
  const streamSeqRef = useRef(1);

  const [capabilities, setCapabilities] = useState({
    etherscanConfigured: false,
    alchemyConfigured: false,
  });
  const [fetchingMainnet, setFetchingMainnet] = useState(false);
  const [mainnetFeedback, setMainnetFeedback] = useState<string | null>(null);

  const [selectedWallet, setSelectedWallet] = useState<string>(CURATED_WALLETS[1].address);
  const [inspectedTx, setInspectedTx] = useState<ScoredTransaction | null>(null);

  const [triageMap, setTriageMap] = useState<Record<string, AlertTriageRecord>>(() => {
    try {
      const saved = localStorage.getItem(TRIAGE_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as Record<string, AlertTriageRecord>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    const t = setInterval(() => setClockNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(TRIAGE_STORAGE_KEY, JSON.stringify(triageMap));
    } catch {
      // Ignore storage quota errors
    }
  }, [triageMap]);

  useEffect(() => {
    fetch('/api/config/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.etherscanConfigured === 'boolean') {
          setCapabilities({
            etherscanConfigured: data.etherscanConfigured,
            alchemyConfigured: Boolean(data.alchemyConfigured),
          });
        }
      })
      .catch(() => {
        // Preview offline fallback
      });
  }, []);

  const allTransactions = useMemo(() => {
    const seen = new Set<string>();
    const merged: ScoredTransaction[] = [];
    for (const tx of liveTxs) {
      if (!seen.has(tx.hash)) {
        seen.add(tx.hash);
        merged.push(tx);
      }
    }
    for (const tx of experiment.scoredTransactions) {
      if (!seen.has(tx.hash)) {
        seen.add(tx.hash);
        merged.push(tx);
      }
    }
    return merged;
  }, [experiment.scoredTransactions, liveTxs]);

  const existingWallets = useMemo(
    () => Array.from(new Set(baseDataset.map((t) => t.sender))),
    [baseDataset]
  );

  useEffect(() => {
    if (!isStreaming) return;
    const timer = setInterval(() => {
      const incoming = generateLiveMempoolTx(streamSeqRef.current++, existingWallets);
      const scored = scoreIncomingTransactions(bundle, baseDataset, [incoming]);
      setLiveTxs((prev) => [...scored, ...prev].slice(0, 400));
    }, 3200);
    return () => clearInterval(timer);
  }, [isStreaming, bundle, baseDataset, existingWallets]);

  const handleIngestExternalTransactions = useCallback(
    (incoming: RawTransaction[]) => {
      const scored = scoreIncomingTransactions(bundle, baseDataset, incoming);
      setLiveTxs((prev) => {
        const existingHashes = new Set(prev.map((p) => p.hash));
        const fresh = scored.filter((s) => !existingHashes.has(s.hash));
        return [...fresh, ...prev].slice(0, 500);
      });
    },
    [bundle, baseDataset]
  );

  const handleFetchAlchemyLatest = useCallback(async () => {
    setFetchingMainnet(true);
    setMainnetFeedback(null);
    try {
      const res = await fetch('/api/network/latest');
      const data = (await res.json()) as {
        source?: string;
        blockNumber?: number;
        message?: string;
        error?: string;
        transactions?: RawTransaction[];
      };
      if (!res.ok) {
        setMainnetFeedback(data.error || 'Alchemy proxy returned an error.');
      } else if (data.source === 'unconfigured') {
        setMainnetFeedback(
          'ALCHEMY_API_KEY is not configured in server Secrets. Using live simulated mempool stream.'
        );
      } else if (Array.isArray(data.transactions) && data.transactions.length > 0) {
        handleIngestExternalTransactions(data.transactions);
        setMainnetFeedback(
          `Ingested and scored ${data.transactions.length} transactions from Mainnet block #${data.blockNumber?.toLocaleString() || 'latest'}.`
        );
      } else {
        setMainnetFeedback(data.message || 'No transactions returned from latest block.');
      }
    } catch {
      setMainnetFeedback('Unable to contact server Alchemy proxy.');
    } finally {
      setFetchingMainnet(false);
    }
  }, [handleIngestExternalTransactions]);

  const handleUploadCsv = useCallback((csvText: string, fileName: string) => {
    try {
      const parsed = parseUploadedDatasetCsv(csvText);
      setBaseDataset(parsed.transactions);
      setDatasetName(fileName);
      setIsCustomDataset(true);
      setLiveTxs([]);
      setCsvFeedback({ type: 'success', message: parsed.summary });
    } catch (err) {
      setCsvFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to parse CSV file.',
      });
    }
  }, []);

  const handleResetDataset = useCallback(() => {
    setBaseDataset(defaultDataset);
    setDatasetName('Ethereum Mainnet Research Corpus');
    setIsCustomDataset(false);
    setLiveTxs([]);
    setCsvFeedback(null);
  }, [defaultDataset]);

  const handleUpdateTriage = useCallback((hash: string, status: AlertStatus, note: string) => {
    setTriageMap((prev) => ({
      ...prev,
      [hash]: { hash, status, note, updatedAt: new Date().toISOString() },
    }));
  }, []);

  const handleInspectWallet = useCallback((address: string) => {
    setSelectedWallet(address.toLowerCase());
    setActiveTab('wallet');
  }, []);

  const handleQuickExportLatex = useCallback(() => {
    const tex = buildLatexBenchmarkTable(experiment);
    const blob = new Blob([tex], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'chainguard_benchmarks.tex';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [experiment]);

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Dashboard';
  const highAlertCount = useMemo(
    () => allTransactions.filter((t) => t.riskCategory === 'High').length,
    [allTransactions]
  );

  const timeStr = clockNow.toISOString().slice(11, 19);
  const dateStr = clockNow.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex bg-[#040A0E] text-slate-100 relative overflow-x-hidden">
        <BackgroundVideoAnimation />

        {/* Desktop Left Sidebar */}
        <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-[#061017]/85 backdrop-blur-xl border-r border-teal-400/15 sticky top-0 h-screen z-20">
          <div className="px-5 py-5 border-b border-teal-400/15 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-teal-400 to-cyan-500 flex items-center justify-center text-slate-950 shadow-md shadow-teal-950/60 shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold tracking-tight text-white font-display whitespace-nowrap">
                Blockchain AI
              </div>
              <div className="text-[11px] text-teal-300 whitespace-nowrap">
                Security Detection
              </div>
            </div>
          </div>

          <nav className="flex-1 px-3 py-4 space-y-1.5" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-all whitespace-nowrap ${
                    active
                      ? 'bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-950 font-semibold shadow-md shadow-teal-950/60'
                      : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    {item.label}
                  </span>
                  {item.id === 'alerts' && highAlertCount > 0 && (
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        active ? 'text-slate-900 font-bold' : 'text-rose-400 font-semibold'
                      }`}
                    >
                      {highAlertCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="p-3 space-y-3 border-t border-teal-400/15">
            <div className="rounded-xl bg-[#081720]/90 border border-teal-400/15 p-3 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
                <span
                  className={`w-2 h-2 rounded-full ${
                    isStreaming ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {isStreaming ? 'Stream Active' : 'Stream Paused'}
              </div>
              <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                {allTransactions.length.toLocaleString()} txs · W={config.sequenceWindow}
              </div>
              <svg viewBox="0 0 160 28" className="w-full h-7">
                <polyline
                  fill="none"
                  stroke="#2dd4bf"
                  strokeWidth="1.8"
                  points="0,22 22,19 42,20 65,12 88,16 112,9 135,14 160,6"
                />
              </svg>
            </div>
            <div className="px-2 pb-1 text-[11px] text-slate-400">
              Powered by <span className="text-teal-300 font-medium">Ethereum &amp; AI</span>
            </div>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileNavOpen && (
          <div
            className="fixed inset-0 z-40 lg:hidden bg-black/75 flex"
            onClick={() => setMobileNavOpen(false)}
          >
            <aside
              className="w-64 bg-[#061017] h-full border-r border-teal-400/15 flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-4 border-b border-teal-400/15 flex items-center justify-between">
                <span className="text-base font-bold tracking-tight text-white font-display">
                  Blockchain AI
                </span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 rounded text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="p-3 space-y-1.5">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors ${
                        active
                          ? 'bg-gradient-to-r from-teal-500 to-cyan-500 text-slate-950 font-semibold'
                          : 'text-slate-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {item.label}
                    </button>
                  );
                })}
              </nav>
            </aside>
          </div>
        )}

        {/* Main Content Workspace */}
        <div className="flex-1 min-w-0 flex flex-col relative z-10">
          <header className="bg-[#061017]/80 backdrop-blur-xl border-b border-teal-400/15 px-6 py-3 flex items-center justify-between gap-6 sticky top-0 z-20">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-1.5 -ml-1.5 rounded text-slate-300 hover:bg-white/[0.06]"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-400 whitespace-nowrap shrink-0">ChainGuard AI</span>
                <span className="text-slate-600" aria-hidden="true">/</span>
                <h1 className="font-semibold text-white truncate whitespace-nowrap">
                  {currentNavLabel}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              <button
                type="button"
                onClick={() => setIsStreaming((s) => !s)}
                className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                  isStreaming
                    ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                    : 'bg-white/5 border-white/15 text-slate-300'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isStreaming ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
                  }`}
                />
                {isStreaming ? 'Live' : 'Paused'}
              </button>

              <div className="hidden md:block text-right leading-tight">
                <div className="text-xs font-mono tabular-nums text-white">{timeStr}</div>
                <div className="text-[10px] text-slate-400">{dateStr}</div>
              </div>

              <button
                type="button"
                onClick={handleQuickExportLatex}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-gradient-to-r from-teal-400 to-cyan-400 hover:from-teal-300 hover:to-cyan-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Export LaTeX
              </button>
            </div>
          </header>

          <main className="flex-1 p-5 md:p-6 max-w-[1440px] w-full mx-auto">
            <AnimatePresence mode="wait">
              <motion.div
                key={activeTab}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
              >
                {activeTab === 'overview' && (
                  <OverviewView
                    experiment={experiment}
                    allTransactions={allTransactions}
                    isStreaming={isStreaming}
                    onToggleStream={() => setIsStreaming((s) => !s)}
                    onNavigate={(tab) => setActiveTab(tab)}
                    onInspectWallet={handleInspectWallet}
                    onSelectTransaction={(tx) => setInspectedTx(tx)}
                  />
                )}

                {activeTab === 'live' && (
                  <LiveMonitorView
                    transactions={allTransactions}
                    isStreaming={isStreaming}
                    onToggleStream={() => setIsStreaming((s) => !s)}
                    onFetchAlchemyLatest={handleFetchAlchemyLatest}
                    alchemyConfigured={capabilities.alchemyConfigured}
                    fetchingMainnet={fetchingMainnet}
                    mainnetFeedback={mainnetFeedback}
                    onSelectTransaction={(tx) => setInspectedTx(tx)}
                  />
                )}

                {activeTab === 'lab' && (
                  <ModelLabView
                    experiment={experiment}
                    bundle={bundle}
                    config={config}
                    onChangeConfig={setConfig}
                    onUploadCsv={handleUploadCsv}
                    onResetDataset={handleResetDataset}
                    isCustomDataset={isCustomDataset}
                    csvFeedback={csvFeedback}
                  />
                )}

                {activeTab === 'wallet' && (
                  <WalletForensicsView
                    selectedAddress={selectedWallet}
                    onChangeAddress={setSelectedWallet}
                    allTransactions={allTransactions}
                    etherscanConfigured={capabilities.etherscanConfigured}
                    onIngestExternalTransactions={handleIngestExternalTransactions}
                    onSelectTransaction={(tx) => setInspectedTx(tx)}
                  />
                )}

                {activeTab === 'alerts' && (
                  <AlertsAndExportView
                    experiment={experiment}
                    allTransactions={allTransactions}
                    triageMap={triageMap}
                    onUpdateTriage={handleUpdateTriage}
                    onSelectTransaction={(tx) => setInspectedTx(tx)}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>

        <TransactionInspector
          tx={inspectedTx}
          onClose={() => setInspectedTx(null)}
          onInspectWallet={handleInspectWallet}
        />
      </div>
    </MotionConfig>
  );
}
