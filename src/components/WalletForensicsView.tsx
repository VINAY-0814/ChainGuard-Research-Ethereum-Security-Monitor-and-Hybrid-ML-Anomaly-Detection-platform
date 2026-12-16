import { useMemo, useState } from 'react';
import { Search, Download, Cpu } from 'lucide-react';
import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import { CURATED_WALLETS } from '../data/ethereumDataset';
import type { RawTransaction, ScoredTransaction } from '../types/security';
import { formatUtcTime, riskTextClass, shortHex, statusTextClass } from './TransactionInspector';

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const FORENSICS_PRISM_IMAGE = '/src/assets/images/forensics_node_prism_1797410743491.jpg';

interface WalletForensicsViewProps {
  selectedAddress: string;
  onChangeAddress: (addr: string) => void;
  allTransactions: ScoredTransaction[];
  etherscanConfigured: boolean;
  onIngestExternalTransactions: (txs: RawTransaction[]) => void;
  onSelectTransaction: (tx: ScoredTransaction) => void;
}

export function WalletForensicsView({
  selectedAddress,
  onChangeAddress,
  allTransactions,
  etherscanConfigured,
  onIngestExternalTransactions,
  onSelectTransaction,
}: WalletForensicsViewProps) {
  const [inputValue, setInputValue] = useState(selectedAddress);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [fetchStatus, setFetchStatus] = useState<string | null>(null);
  const [isFetching, setIsFetching] = useState(false);
  const [prismImgFailed, setPrismImgFailed] = useState(false);

  const normalizedAddr = selectedAddress.trim().toLowerCase();

  const walletTxs = useMemo(() => {
    if (!ETH_ADDRESS_RE.test(normalizedAddr)) return [];
    return allTransactions
      .filter((tx) => tx.sender === normalizedAddr || tx.receiver === normalizedAddr)
      .sort((a, b) => a.timestamp - b.timestamp);
  }, [allTransactions, normalizedAddr]);

  const metrics = useMemo(() => {
    let sentEth = 0;
    let receivedEth = 0;
    let revertedCount = 0;
    let selfTransferCount = 0;
    let contractCreations = 0;
    let maxRisk = 0;
    let coldStartCount = 0;
    const counterparties = new Map<
      string,
      { address: string; count: number; totalEth: number; maxRisk: number; direction: 'out' | 'in' | 'both' }
    >();

    for (const tx of walletTxs) {
      const isOut = tx.sender === normalizedAddr;
      const isIn = tx.receiver === normalizedAddr;
      if (tx.status === 'reverted') revertedCount++;
      if (tx.scoringPathway === 'Cold-Start Structural') coldStartCount++;
      if (tx.riskScore !== null && tx.riskScore > maxRisk) maxRisk = tx.riskScore;

      if (isOut) sentEth += tx.valueEth;
      if (isIn) receivedEth += tx.valueEth;

      if (tx.receiver === null) {
        contractCreations++;
        continue;
      }
      if (tx.sender === tx.receiver) {
        selfTransferCount++;
        continue;
      }

      const peer = isOut ? tx.receiver : tx.sender;
      const prev = counterparties.get(peer);
      const dir = prev
        ? prev.direction === (isOut ? 'out' : 'in')
          ? prev.direction
          : 'both'
        : isOut
          ? 'out'
          : 'in';

      counterparties.set(peer, {
        address: peer,
        count: (prev?.count || 0) + 1,
        totalEth: (prev?.totalEth || 0) + tx.valueEth,
        maxRisk: Math.max(prev?.maxRisk || 0, tx.riskScore ?? 0),
        direction: dir,
      });
    }

    const topPeers = [...counterparties.values()]
      .sort((a, b) => b.totalEth - a.totalEth || b.count - a.count)
      .slice(0, 10);

    return {
      txCount: walletTxs.length,
      sentEth,
      receivedEth,
      uniqueCounterparties: counterparties.size,
      revertedCount,
      selfTransferCount,
      contractCreations,
      maxRisk,
      coldStartCount,
      topPeers,
    };
  }, [walletTxs, normalizedAddr]);

  const sequenceData = useMemo(
    () =>
      walletTxs.map((tx, idx) => ({
        seq: `#${idx + 1}`,
        valueEth: Number(tx.valueEth.toFixed(3)),
        riskPct: tx.riskScore !== null ? Number((tx.riskScore * 100).toFixed(1)) : 0,
        gasGwei: tx.gasPriceGwei,
      })),
    [walletTxs]
  );

  function handleApplyAddress(addr: string) {
    const clean = addr.trim().toLowerCase();
    setInputValue(clean);
    setFetchStatus(null);
    if (!ETH_ADDRESS_RE.test(clean)) {
      setValidationError('Enter a valid 0x Ethereum address with 40 hex characters.');
      return;
    }
    setValidationError(null);
    onChangeAddress(clean);
  }

  async function handleFetchEtherscan() {
    const clean = inputValue.trim().toLowerCase();
    if (!ETH_ADDRESS_RE.test(clean)) {
      setValidationError('Enter a valid 0x Ethereum address before fetching from Etherscan.');
      return;
    }
    setValidationError(null);
    onChangeAddress(clean);
    setIsFetching(true);
    setFetchStatus(null);

    try {
      const res = await fetch(`/api/wallet/${encodeURIComponent(clean)}`);
      const body = (await res.json()) as {
        source?: string;
        message?: string;
        error?: string;
        transactions?: RawTransaction[];
      };

      if (!res.ok) {
        setFetchStatus(body.error || 'Etherscan proxy returned an error.');
      } else if (body.source === 'unconfigured') {
        setFetchStatus(
          'ETHERSCAN_API_KEY is not configured in server Secrets. Displaying local research dataset records.'
        );
      } else if (Array.isArray(body.transactions) && body.transactions.length > 0) {
        onIngestExternalTransactions(body.transactions);
        setFetchStatus(
          `Ingested and ML-scored ${body.transactions.length} live Ethereum Mainnet transactions via server proxy.`
        );
      } else {
        setFetchStatus(body.message || 'No new mainnet transactions returned for this address.');
      }
    } catch {
      setFetchStatus('Unable to reach server Etherscan proxy.');
    } finally {
      setIsFetching(false);
    }
  }

  const profileMatch = CURATED_WALLETS.find((w) => w.address === normalizedAddr);

  return (
    <div className="space-y-6">
      {/* Forensics Entity Header & Address Lookup */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-9 p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleApplyAddress(inputValue);
                }}
                placeholder="0x... (40 hex characters)"
                aria-label="Ethereum wallet address"
                className="w-full pl-9 pr-3 py-2 text-xs font-mono bg-[#040B10] border border-teal-400/20 rounded-md text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-400"
              />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleApplyAddress(inputValue)}
                className="px-4 py-2 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-md transition-colors whitespace-nowrap"
              >
                Inspect Wallet
              </button>
              <button
                type="button"
                onClick={handleFetchEtherscan}
                disabled={isFetching}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/10 hover:bg-white/[0.08] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {isFetching ? 'Fetching…' : 'Fetch Etherscan Live'}
              </button>
            </div>
          </div>

          {validationError && <p className="text-xs text-red-400 font-medium">{validationError}</p>}
          {fetchStatus && (
            <p className="text-xs text-slate-300 bg-white/[0.03] border border-white/10 rounded-md px-3 py-2">
              {fetchStatus}
            </p>
          )}

          <div className="pt-2 border-t border-white/[0.08]">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-400">
                Curated Research Archetypes
              </span>
              <span className="text-xs text-slate-500">
                {etherscanConfigured ? 'Etherscan live proxy enabled' : 'Server Etherscan key optional'}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {CURATED_WALLETS.map((w) => {
                const active = w.address === normalizedAddr;
                return (
                  <button
                    key={w.address}
                    type="button"
                    onClick={() => handleApplyAddress(w.address)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-teal-500 text-slate-950 font-semibold border-teal-400'
                        : 'bg-white/[0.03] text-slate-300 border-white/10 hover:bg-white/[0.07]'
                    }`}
                  >
                    {w.name}
                  </button>
                );
              })}
            </div>
            {profileMatch && (
              <p className="text-xs text-slate-300 mt-2.5">
                <span className="font-semibold text-slate-100">{profileMatch.name}:</span>{' '}
                {profileMatch.description}
              </p>
            )}
          </div>
        </div>

        {/* Visual Editorial Forensics Frame */}
        <div className="hidden lg:block lg:col-span-3 relative min-h-[160px] border-l border-teal-400/15 bg-[#040B10]">
          {!prismImgFailed ? (
            <img
              src={FORENSICS_PRISM_IMAGE}
              alt="Precision titanium and smoked quartz cryptographic inspection hardware"
              referrerPolicy="no-referrer"
              onError={() => setPrismImgFailed(true)}
              className="w-full h-full object-cover opacity-80"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#0B222D] to-[#040B10]">
              <Cpu className="w-12 h-12 text-teal-400/30" />
            </div>
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#08151E] via-transparent to-transparent" />
          <div className="absolute bottom-3 left-4 right-4 text-[11px] text-slate-300 font-mono truncate">
            {shortHex(normalizedAddr, 10, 8)}
          </div>
        </div>
      </section>

      {/* Wallet KPI Strip */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg">
        <div className="grid grid-cols-2 md:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-white/[0.08]">
          <div className="p-4">
            <div className="text-xs text-slate-400">Transactions</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-50 mt-1">
              {metrics.txCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">Total Sent (ETH)</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-50 mt-1">
              {metrics.sentEth.toFixed(3)}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">Verified Counterparties</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-50 mt-1">
              {metrics.uniqueCounterparties}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Excl. {metrics.selfTransferCount} self · {metrics.contractCreations} deploy
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">Reverted Txs</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-50 mt-1">
              {metrics.revertedCount}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">Peak Risk Score</div>
            <div
              className={`text-xl font-semibold font-mono tabular-nums mt-1 ${
                metrics.maxRisk >= 0.65
                  ? 'text-red-400'
                  : metrics.maxRisk >= 0.35
                    ? 'text-amber-400'
                    : 'text-emerald-400'
              }`}
            >
              {metrics.txCount > 0 ? `${(metrics.maxRisk * 100).toFixed(1)}%` : '—'}
            </div>
          </div>
          <div className="p-4">
            <div className="text-xs text-slate-400">Cold-Start Scored</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-blue-400 mt-1">
              {metrics.coldStartCount}
            </div>
          </div>
        </div>
      </section>

      {walletTxs.length === 0 ? (
        <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg p-10 text-center">
          <p className="text-sm font-medium text-slate-100">No stored transactions for this address</p>
          <p className="text-xs text-slate-400 mt-1">
            Select a curated research wallet above or click Fetch Etherscan Live to pull on-chain history.
          </p>
        </section>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-6 bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg p-5">
              <div className="flex items-baseline justify-between mb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-50">
                    Ego-Network Counterparty Graph
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Click any counterparty node to pivot investigation (top {metrics.topPeers.length} peers)
                  </p>
                </div>
                <span className="text-xs text-slate-400">Red = high-risk flow</span>
              </div>

              <div className="w-full h-64 bg-[#040B10] border border-teal-400/15 rounded-md overflow-hidden">
                <svg viewBox="0 0 480 260" className="w-full h-full">
                  {metrics.topPeers.map((peer, idx) => {
                    const angle = (idx / Math.max(1, metrics.topPeers.length)) * Math.PI * 2 - Math.PI / 2;
                    const px = 240 + Math.cos(angle) * 145;
                    const py = 130 + Math.sin(angle) * 92;
                    const edgeColor =
                      peer.maxRisk >= 0.65 ? '#ef4444' : peer.maxRisk >= 0.35 ? '#f59e0b' : '#475569';
                    const strokeW = Math.min(4, 1 + Math.log1p(peer.count));
                    return (
                      <g key={`edge-${peer.address}`}>
                        <line
                          x1={240}
                          y1={130}
                          x2={px}
                          y2={py}
                          stroke={edgeColor}
                          strokeWidth={strokeW}
                          strokeOpacity={0.65}
                        />
                        <text
                          x={(240 + px) / 2}
                          y={(130 + py) / 2 - 4}
                          textAnchor="middle"
                          className="fill-slate-400 text-[9px] font-mono"
                        >
                          {peer.totalEth.toFixed(1)} ETH
                        </text>
                      </g>
                    );
                  })}

                  <circle cx={240} cy={130} r={22} fill="#1e293b" stroke="#60a5fa" strokeWidth={1.5} />
                  <text
                    x={240}
                    y={133}
                    textAnchor="middle"
                    className="fill-slate-100 text-[9px] font-mono font-semibold"
                  >
                    {normalizedAddr.slice(0, 6)}
                  </text>

                  {metrics.topPeers.map((peer, idx) => {
                    const angle = (idx / Math.max(1, metrics.topPeers.length)) * Math.PI * 2 - Math.PI / 2;
                    const px = 240 + Math.cos(angle) * 145;
                    const py = 130 + Math.sin(angle) * 92;
                    const fill =
                      peer.maxRisk >= 0.65 ? '#dc2626' : peer.maxRisk >= 0.35 ? '#d97706' : '#2563eb';
                    return (
                      <g
                        key={peer.address}
                        onClick={() => handleApplyAddress(peer.address)}
                        className="cursor-pointer"
                      >
                        <circle cx={px} cy={py} r={13} fill={fill} />
                        <text
                          x={px}
                          y={py + 23}
                          textAnchor="middle"
                          className="fill-slate-300 text-[9px] font-mono"
                        >
                          {peer.address.slice(0, 6)}…{peer.address.slice(-3)}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </section>

            <section className="lg:col-span-6 bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg p-5">
              <div className="mb-3">
                <h2 className="text-base font-semibold text-slate-50">
                  Sequential Risk & Value Trajectory
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Chronological wallet transaction sequence showing temporal escalation
                </p>
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={sequenceData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="seq" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                    <YAxis yAxisId="left" tick={{ fontSize: 11, fill: '#94a3b8' }} unit="%" domain={[0, 100]} />
                    <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11, fill: '#94a3b8' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#06131B',
                        borderColor: 'rgba(255,255,255,0.15)',
                        borderRadius: '6px',
                        fontSize: '12px',
                        color: '#f8fafc',
                      }}
                    />
                    <Bar yAxisId="right" dataKey="valueEth" name="Value (ETH)" fill="#334155" radius={[3, 3, 0, 0]} />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="riskPct"
                      name="Calibrated Risk (%)"
                      stroke="#ef4444"
                      strokeWidth={2.4}
                      dot={{ r: 3, fill: '#ef4444' }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </section>
          </div>

          <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-50">
                Wallet Transaction Ledger ({walletTxs.length})
              </h2>
              <span className="text-xs text-slate-400">Click a row for XAI attribution</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                    <th className="py-2.5 px-4">UTC Time</th>
                    <th className="py-2.5 px-4">Hash</th>
                    <th className="py-2.5 px-4">Direction</th>
                    <th className="py-2.5 px-4">Counterparty</th>
                    <th className="py-2.5 px-4 text-right">Value (ETH)</th>
                    <th className="py-2.5 px-4 text-right">Gas (Gwei)</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Pathway</th>
                    <th className="py-2.5 px-4 text-right">Risk Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {[...walletTxs].reverse().map((tx) => {
                    const isSelf = tx.sender === tx.receiver;
                    const isOut = tx.sender === normalizedAddr;
                    return (
                      <tr
                        key={tx.hash}
                        onClick={() => onSelectTransaction(tx)}
                        className="hover:bg-white/[0.04] cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400 whitespace-nowrap">
                          {formatUtcTime(tx.timestamp).slice(5)}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-100 whitespace-nowrap">
                          {shortHex(tx.hash, 10, 4)}
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-200 whitespace-nowrap">
                          {tx.receiver === null ? 'Deploy' : isSelf ? 'Self' : isOut ? 'Outbound' : 'Inbound'}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-300 whitespace-nowrap">
                          {tx.receiver === null
                            ? 'Contract Creation'
                            : shortHex(isOut ? tx.receiver : tx.sender, 8, 4)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100">
                          {tx.valueEth.toFixed(4)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300">
                          {tx.gasPriceGwei.toFixed(1)}
                        </td>
                        <td className={`py-2.5 px-4 capitalize font-medium ${statusTextClass(tx.status)}`}>
                          {tx.status}
                        </td>
                        <td className="py-2.5 px-4 text-slate-300 whitespace-nowrap">
                          {tx.scoringPathway === 'Cold-Start Structural' ? 'Cold-Start' : 'Temporal'}
                        </td>
                        <td className={`py-2.5 px-4 text-right font-mono tabular-nums ${riskTextClass(tx.riskCategory)}`}>
                          {tx.riskScore !== null ? `${(tx.riskScore * 100).toFixed(1)}%` : 'N/A'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
