import { useMemo, useState } from 'react';
import { Play, Pause, RefreshCw, Search } from 'lucide-react';
import type { ScoredTransaction } from '../types/security';
import { formatUtcTime, riskTextClass, shortHex, statusTextClass } from './TransactionInspector';

interface LiveMonitorViewProps {
  transactions: ScoredTransaction[];
  isStreaming: boolean;
  onToggleStream: () => void;
  onFetchAlchemyLatest: () => Promise<void>;
  alchemyConfigured: boolean;
  fetchingMainnet: boolean;
  mainnetFeedback: string | null;
  onSelectTransaction: (tx: ScoredTransaction) => void;
}

type RiskFilter = 'all' | 'High' | 'Medium' | 'Cold-Start' | 'pending' | 'reverted';

export function LiveMonitorView({
  transactions,
  isStreaming,
  onToggleStream,
  onFetchAlchemyLatest,
  alchemyConfigured,
  fetchingMainnet,
  mainnetFeedback,
  onSelectTransaction,
}: LiveMonitorViewProps) {
  const [filter, setFilter] = useState<RiskFilter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...transactions]
      .sort((a, b) => b.timestamp - a.timestamp)
      .filter((tx) => {
        if (filter === 'High' && tx.riskCategory !== 'High') return false;
        if (filter === 'Medium' && tx.riskCategory !== 'Medium') return false;
        if (filter === 'Cold-Start' && tx.scoringPathway !== 'Cold-Start Structural') return false;
        if (filter === 'pending' && tx.status !== 'pending') return false;
        if (filter === 'reverted' && tx.status !== 'reverted') return false;
        if (q) {
          const hitHash = tx.hash.toLowerCase().includes(q);
          const hitSender = tx.sender.toLowerCase().includes(q);
          const hitReceiver = (tx.receiver || '').toLowerCase().includes(q);
          if (!hitHash && !hitSender && !hitReceiver) return false;
        }
        return true;
      });
  }, [transactions, filter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="space-y-4">
      {/* Control Toolbar */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onToggleStream}
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                isStreaming
                  ? 'bg-red-600 text-white hover:bg-red-500'
                  : 'bg-teal-500 text-slate-950 hover:bg-teal-400 font-semibold'
              }`}
            >
              {isStreaming ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isStreaming ? 'Pause Live Stream' : 'Start Live Mempool Stream'}
            </button>

            <button
              type="button"
              onClick={onFetchAlchemyLatest}
              disabled={fetchingMainnet}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-200 bg-white/[0.04] border border-white/10 hover:bg-white/[0.08] rounded-md transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${fetchingMainnet ? 'animate-spin' : ''}`} />
              {fetchingMainnet ? 'Fetching Block…' : 'Fetch Mainnet Block'}
            </button>

            <span className="text-xs text-slate-400">
              {isStreaming ? 'Streaming full-capture feed (no 2 tx/s drop cap)' : 'Stream paused'} ·{' '}
              {alchemyConfigured ? 'Alchemy Mainnet RPC ready' : 'Local simulated mempool active'}
            </span>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Filter by tx hash or 0x address"
              aria-label="Filter transactions by hash or address"
              className="w-full pl-8 pr-3 py-2 text-xs bg-[#040B10] border border-teal-400/20 rounded-md text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-400"
            />
          </div>
        </div>

        {mainnetFeedback && (
          <div className="text-xs text-slate-300 bg-white/[0.03] border border-white/10 rounded-md px-3 py-2">
            {mainnetFeedback}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.08]">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#040B10] border border-teal-400/15 rounded-md">
            {(
              [
                ['all', 'All'],
                ['High', 'High Risk'],
                ['Medium', 'Medium Risk'],
                ['Cold-Start', 'Cold-Start'],
                ['pending', 'Pending'],
                ['reverted', 'Reverted'],
              ] as Array<[RiskFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setFilter(key);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  filter === key
                    ? 'bg-teal-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="text-xs text-slate-400 font-mono tabular-nums">
            Showing {visibleRows.length} of {filtered.length.toLocaleString()} matching transactions
          </div>
        </div>
      </section>

      {/* High-Density Transaction Ledger */}
      <section className="bg-[#08151E]/80 backdrop-blur-md border border-teal-400/15 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] bg-white/[0.02] text-xs font-medium text-slate-400">
                <th className="py-2.5 px-4">UTC Time</th>
                <th className="py-2.5 px-4">Hash</th>
                <th className="py-2.5 px-4">Sender</th>
                <th className="py-2.5 px-4">Receiver</th>
                <th className="py-2.5 px-4 text-right">Value (ETH)</th>
                <th className="py-2.5 px-4 text-right">Gas (Gwei)</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4">Pathway</th>
                <th className="py-2.5 px-4 text-right">Score</th>
                <th className="py-2.5 px-4">Verdict</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06] text-xs">
              {visibleRows.map((tx) => (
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
                  <td className="py-2.5 px-4 font-mono text-slate-300 whitespace-nowrap">
                    {shortHex(tx.sender, 8, 4)}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                    {tx.receiver ? shortHex(tx.receiver, 8, 4) : 'Contract Deploy'}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-100 whitespace-nowrap">
                    {tx.valueEth.toFixed(4)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                    {tx.gasPriceGwei.toFixed(1)}
                  </td>
                  <td className={`py-2.5 px-4 capitalize font-medium whitespace-nowrap ${statusTextClass(tx.status)}`}>
                    {tx.status}
                  </td>
                  <td className="py-2.5 px-4 text-slate-300 whitespace-nowrap">
                    {tx.scoringPathway === 'Cold-Start Structural'
                      ? 'Cold-Start'
                      : tx.scoringPathway === 'Full Temporal Ensemble'
                        ? 'Temporal'
                        : 'Insufficient'}
                  </td>
                  <td className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${riskTextClass(tx.riskCategory)}`}>
                    {tx.riskScore !== null ? `${(tx.riskScore * 100).toFixed(1)}%` : '—'}
                  </td>
                  <td className={`py-2.5 px-4 whitespace-nowrap ${riskTextClass(tx.riskCategory)}`}>
                    {tx.riskCategory}
                  </td>
                </tr>
              ))}
              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-slate-400">
                    No transactions match the active filter. Try clearing the search or starting the live stream.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-3 border-t border-white/[0.08] flex items-center justify-between text-xs text-slate-400">
          <span className="font-mono tabular-nums">
            Page {safePage} of {totalPages}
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
    </div>
  );
}
