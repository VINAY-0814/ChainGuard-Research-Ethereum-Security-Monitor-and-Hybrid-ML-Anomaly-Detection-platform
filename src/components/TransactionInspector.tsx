import { X, ArrowUpRight } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { ScoredTransaction } from '../types/security';

interface TransactionInspectorProps {
  tx: ScoredTransaction | null;
  onClose: () => void;
  onInspectWallet: (address: string) => void;
}

export function shortHex(hex: string | null, head = 8, tail = 6): string {
  if (!hex) return 'Contract Creation';
  if (hex.length <= head + tail + 3) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export function formatUtcTime(unixSec: number): string {
  return new Date(unixSec * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

export function riskTextClass(category: ScoredTransaction['riskCategory']): string {
  if (category === 'High') return 'text-red-400 font-semibold';
  if (category === 'Medium') return 'text-amber-400 font-semibold';
  if (category === 'Low') return 'text-emerald-400 font-medium';
  return 'text-slate-400 font-medium';
}

export function statusTextClass(status: ScoredTransaction['status']): string {
  if (status === 'confirmed') return 'text-emerald-400';
  if (status === 'pending') return 'text-blue-400';
  if (status === 'reverted') return 'text-red-400';
  return 'text-slate-400';
}

export function TransactionInspector({
  tx,
  onClose,
  onInspectWallet,
}: TransactionInspectorProps) {
  const maxAbsAttr = tx
    ? Math.max(0.02, ...tx.attributions.map((a) => Math.abs(a.contribution)))
    : 0.02;

  return (
    <AnimatePresence>
      {tx && (
        <motion.div
          key="inspector-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Transaction Explainability Inspector"
          onClick={onClose}
        >
          <motion.div
            key="inspector-panel"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-xl bg-[#06131B]/95 backdrop-blur-xl h-full border-l border-teal-400/20 overflow-y-auto flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-teal-400/15 sticky top-0 bg-[#06131B]/95 backdrop-blur-md z-10">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-50 truncate">
                  Transaction Forensics & Attribution
                </h2>
                <p className="text-xs font-mono text-slate-400 truncate mt-0.5">{tx.hash}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close inspector"
                className="p-2 rounded-md text-slate-400 hover:text-slate-50 hover:bg-white/5 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Risk Verdict Summary */}
              <div className="grid grid-cols-3 gap-4 pb-5 border-b border-white/10">
                <div>
                  <div className="text-xs text-slate-400">Calibrated Risk</div>
                  <div className={`text-2xl font-mono tabular-nums mt-1 ${riskTextClass(tx.riskCategory)}`}>
                    {tx.riskScore !== null ? `${(tx.riskScore * 100).toFixed(1)}%` : 'N/A'}
                  </div>
                  <div className={`text-xs mt-0.5 ${riskTextClass(tx.riskCategory)}`}>
                    {tx.riskCategory}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Scoring Pathway</div>
                  <div className="text-sm font-medium text-slate-100 mt-1.5">
                    {tx.scoringPathway}
                  </div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                    Prior wallet txs: {tx.features.senderTxCount}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">Execution Status</div>
                  <div className={`text-sm font-semibold capitalize mt-1.5 ${statusTextClass(tx.status)}`}>
                    {tx.status}
                  </div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                    Block #{tx.blockNumber.toLocaleString()}
                  </div>
                </div>
              </div>

              {/* Model Sub-Scores */}
              <div>
                <h3 className="text-sm font-semibold text-slate-100 mb-3">
                  Model Sub-Score Decomposition
                </h3>
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div className="p-3 bg-[#111827] rounded-md border border-white/[0.08]">
                    <div className="text-slate-400">Random Forest</div>
                    <div className="text-base font-mono tabular-nums font-semibold text-slate-50 mt-1">
                      {tx.rfScore !== null ? `${(tx.rfScore * 100).toFixed(1)}%` : '—'}
                    </div>
                  </div>
                  <div className="p-3 bg-[#111827] rounded-md border border-white/[0.08]">
                    <div className="text-slate-400">XGBoost GBDT</div>
                    <div className="text-base font-mono tabular-nums font-semibold text-slate-50 mt-1">
                      {tx.gbdtScore !== null ? `${(tx.gbdtScore * 100).toFixed(1)}%` : '—'}
                    </div>
                  </div>
                  <div className="p-3 bg-[#111827] rounded-md border border-white/[0.08]">
                    <div className="text-slate-400">Temporal Sequence</div>
                    <div className="text-base font-mono tabular-nums font-semibold text-slate-50 mt-1">
                      {tx.temporalScore !== null ? `${(tx.temporalScore * 100).toFixed(1)}%` : '—'}
                    </div>
                  </div>
                </div>
              </div>

              {/* Local XAI Attributions */}
              <div>
                <div className="flex items-baseline justify-between mb-3">
                  <h3 className="text-sm font-semibold text-slate-100">
                    Explainable AI — Per-Feature Risk Attribution
                  </h3>
                  <span className="text-xs text-slate-400">Delta vs. benign baseline</span>
                </div>
                {tx.attributions.length === 0 ? (
                  <p className="text-sm text-slate-400">
                    Attribution unavailable because cold-start policy is set to Mark Insufficient Data.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {tx.attributions.map((attr) => {
                      const isRiskUp = attr.contribution >= 0;
                      const widthPct = Math.min(100, (Math.abs(attr.contribution) / maxAbsAttr) * 100);
                      return (
                        <div key={attr.featureKey} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-slate-300 font-medium">{attr.label}</span>
                            <span className="font-mono tabular-nums text-slate-400">
                              val {attr.rawValue}{' '}
                              <span
                                className={
                                  isRiskUp ? 'text-red-400 font-semibold' : 'text-emerald-400 font-semibold'
                                }
                              >
                                ({isRiskUp ? '+' : ''}
                                {(attr.contribution * 100).toFixed(1)}%)
                              </span>
                            </span>
                          </div>
                          <div className="h-2 bg-white/[0.06] rounded-sm overflow-hidden flex items-center">
                            <div
                              className={`h-full rounded-sm ${isRiskUp ? 'bg-red-500' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.max(4, widthPct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* On-Chain Payload Details */}
              <div className="pt-4 border-t border-white/10 space-y-3">
                <h3 className="text-sm font-semibold text-slate-100">On-Chain Metadata</h3>
                <dl className="grid grid-cols-2 gap-y-3 gap-x-4 text-xs">
                  <div>
                    <dt className="text-slate-400">Timestamp (UTC)</dt>
                    <dd className="font-mono tabular-nums text-slate-100 mt-0.5">
                      {formatUtcTime(tx.timestamp)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Value Transferred</dt>
                    <dd className="font-mono tabular-nums text-slate-100 mt-0.5">
                      {tx.valueEth.toFixed(4)} ETH
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Gas Price / Used / Limit</dt>
                    <dd className="font-mono tabular-nums text-slate-100 mt-0.5">
                      {tx.gasPriceGwei.toFixed(1)} Gwei · {tx.gasUsed.toLocaleString()} /{' '}
                      {tx.gasLimit.toLocaleString()}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Calldata Payload</dt>
                    <dd className="font-mono tabular-nums text-slate-100 mt-0.5">
                      {tx.calldataBytes} B · Entropy {tx.calldataEntropy.toFixed(2)} bits
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Method / Flags</dt>
                    <dd className="text-slate-100 mt-0.5">
                      {tx.isContractCreation
                        ? 'Contract Deployment'
                        : tx.isApprovalCall
                          ? 'ERC-20 Approve / SetApprovalForAll'
                          : 'Standard Call / Transfer'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Ground Truth / Source</dt>
                    <dd className="text-slate-100 mt-0.5">
                      {tx.label === 1 ? 'Illicit (1)' : tx.label === 0 ? 'Benign (0)' : 'Unlabelled'} ·{' '}
                      {tx.labelSource}
                    </dd>
                  </div>
                </dl>

                <div className="pt-3 space-y-2 text-xs">
                  <div>
                    <span className="text-slate-400">Sender: </span>
                    <span className="font-mono text-slate-100 break-all">{tx.sender}</span>
                  </div>
                  <div>
                    <span className="text-slate-400">Receiver: </span>
                    <span className="font-mono text-slate-100 break-all">
                      {tx.receiver ?? 'None (Contract Creation)'}
                    </span>
                  </div>
                </div>

                <div className="pt-3 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      onInspectWallet(tx.sender);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-teal-400 hover:bg-teal-300 rounded-md transition-colors whitespace-nowrap"
                  >
                    Open Sender in Wallet Forensics
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                  {tx.receiver && (
                    <button
                      type="button"
                      onClick={() => {
                        onInspectWallet(tx.receiver!);
                        onClose();
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-200 bg-white/5 border border-white/10 hover:bg-white/10 rounded-md transition-colors whitespace-nowrap"
                    >
                      Inspect Receiver
                    </button>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
