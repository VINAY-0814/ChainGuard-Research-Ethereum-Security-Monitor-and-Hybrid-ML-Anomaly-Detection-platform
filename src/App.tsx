import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Activity,
  FlaskConical,
  Wallet,
  ShieldAlert,
  Download,
  Menu,
  X,
} from 'lucide-react';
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
import { OverviewView } from './components/OverviewView';
import { LiveMonitorView } from './components/LiveMonitorView';
import { ModelLabView } from './components/ModelLabView';
import { WalletForensicsView } from './components/WalletForensicsView';
import { AlertsAndExportView, buildLatexBenchmarkTable } from './components/AlertsAndExportView';
import { TransactionInspector } from './components/TransactionInspector';

type NavTab = 'overview' | 'live' | 'lab' | 'wallet' | 'alerts';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'live', label: 'Live Monitor', icon: Activity },
  { id: 'lab', label: 'Model Lab', icon: FlaskConical },
  { id: 'wallet', label: 'Wallet Forensics', icon: Wallet },
  { id: 'alerts', label: 'Alerts & Export', icon: ShieldAlert },
];

const TRIAGE_STORAGE_KEY = 'chainguard_alert_triage_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Dataset & ML experiment state
  const defaultDataset = useMemo(() => buildEthereumResearchDataset(202604), []);
  const [baseDataset, setBaseDataset] = useState<RawTransaction[]>(defaultDataset);
  const [datasetName, setDatasetName] = useState<string>('Ethereum Mainnet Research Corpus');
  const [isCustomDataset, setIsCustomDataset] = useState(false);
  const [csvFeedback, setCsvFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );
  const [config, setConfig] = useState<ExperimentConfig>(DEFAULT_EXPERIMENT_CONFIG);

  // Train & evaluate all 4 models whenever base dataset or experimental config changes
  const { result: experiment, bundle } = useMemo(
    () => runFullExperiment(baseDataset, datasetName, config),
    [baseDataset, datasetName, config]
  );

  // Live appended transactions (from live stream or Etherscan/Alchemy server proxy)
  const [liveTxs, setLiveTxs] = useState<ScoredTransaction[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const streamSeqRef = useRef(1);

  // Server capabilities (/api/config/capabilities)
  const [capabilities, setCapabilities] = useState({
    etherscanConfigured: false,
    alchemyConfigured: false,
  });
  const [fetchingMainnet, setFetchingMainnet] = useState(false);
  const [mainnetFeedback, setMainnetFeedback] = useState<string | null>(null);

  // Wallet forensics & XAI inspector state
  const [selectedWallet, setSelectedWallet] = useState<string>(CURATED_WALLETS[1].address);
  const [inspectedTx, setInspectedTx] = useState<ScoredTransaction | null>(null);

  // Persistent alert triage state
  const [triageMap, setTriageMap] = useState<Record<string, AlertTriageRecord>>(() => {
    try {
      const saved = localStorage.getItem(TRIAGE_STORAGE_KEY);
      return saved ? (JSON.parse(saved) as Record<string, AlertTriageRecord>) : {};
    } catch {
      return {};
    }
  });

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
        // Offline / preview fallback
      });
  }, []);

  // Re-score appended live transactions if the trained bundle changes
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

  // Live full-capture mempool simulator
  useEffect(() => {
    if (!isStreaming) return;
    const timer = setInterval(() => {
      const incoming = generateLiveMempoolTx(streamSeqRef.current++, existingWallets);
      const scored = scoreIncomingTransactions(bundle, baseDataset, [incoming]);
      setLiveTxs((prev) => [...scored, ...prev].slice(0, 400));
    }, 2600);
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
          'ALCHEMY_API_KEY is not configured in server Secrets. Start the local mempool stream above to evaluate live scoring.'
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

  const handleInspectWalletFromDrawer = useCallback((address: string) => {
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

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Overview';
  const highAlertCount = useMemo(
    () => allTransactions.filter((t) => t.riskCategory === 'High').length,
    [allTransactions]
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="px-5 py-4 border-b border-slate-200">
          <span className="text-base font-bold tracking-tight text-slate-900 font-display whitespace-nowrap">
            ChainGuard Research
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  {item.label}
                </span>
                {item.id === 'alerts' && highAlertCount > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-slate-300' : 'text-red-700 font-semibold'
                    }`}
                  >
                    {highAlertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Active Split Protocol</div>
          <div>
            {config.splitStrategy === 'wallet_grouped_time'
              ? 'Wallet-Grouped (0% Leak)'
              : 'Naive Time (Leakage Test)'}
          </div>
          <div className="font-mono tabular-nums text-[11px] text-slate-400">
            W={config.sequenceWindow} · {allTransactions.length} indexed txs
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 lg:hidden bg-slate-900/30 flex"
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            className="w-64 bg-white h-full border-r border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-base font-bold tracking-tight text-slate-900 font-display">
                ChainGuard Research
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 rounded text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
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
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-sm font-medium rounded-md transition-colors ${
                      active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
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

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean Single-Row Top Header */}
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-1.5 -ml-1.5 rounded text-slate-600 hover:bg-slate-100"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 whitespace-nowrap shrink-0">Ethereum Security</span>
              <span className="text-slate-300" aria-hidden="true">/</span>
              <h1 className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {currentNavLabel}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={handleQuickExportLatex}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Export LaTeX Table
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              experiment={experiment}
              allTransactions={allTransactions}
              onNavigate={(tab) => setActiveTab(tab)}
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
        </main>
      </div>

      {/* Transaction Explainability Side Drawer */}
      <TransactionInspector
        tx={inspectedTx}
        onClose={() => setInspectedTx(null)}
        onInspectWallet={handleInspectWalletFromDrawer}
      />
    </div>
  );
}
