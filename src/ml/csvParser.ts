import type { RawTransaction, TxStatus } from '../types/security';

export interface CsvParseResult {
  transactions: RawTransaction[];
  detectedFormat: 'ethereum_onchain' | 'legacy_network_traffic';
  droppedRows: number;
  summary: string;
}

function parseCsvLines(text: string): string[][] {
  const lines = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return lines.map((line) => line.split(',').map((cell) => cell.trim().replace(/^"|"$/g, '')));
}

function makeDeterministicHash(seed: number, len: number): string {
  const chars = '0123456789abcdef';
  let h = (seed * 2654435761) >>> 0;
  let out = '0x';
  for (let i = 0; i < len; i++) {
    h = (Math.imul(h ^ (h >>> 13), 1274126177) + i) >>> 0;
    out += chars[h & 15];
  }
  return out;
}

/**
 * Parses either an Ethereum on-chain CSV or the legacy 6-feature network traffic CSV
 * (packet_size, transaction_rate, latency_ms, failed_logins, gas_used, connection_count, label).
 */
export function parseUploadedDatasetCsv(csvText: string): CsvParseResult {
  const rows = parseCsvLines(csvText);
  if (rows.length < 2) {
    throw new Error('CSV must contain a header row and data rows.');
  }

  const headers = rows[0].map((h) => h.toLowerCase());
  const dataRows = rows.slice(1, 5001); // Cap at 5000 rows for responsive browser training

  const hasLegacy =
    headers.includes('packet_size') &&
    headers.includes('transaction_rate') &&
    headers.includes('gas_used') &&
    headers.includes('label');

  const hasEthereum =
    headers.includes('value_eth') &&
    headers.includes('gas_price_gwei') &&
    headers.includes('sender');

  if (!hasLegacy && !hasEthereum) {
    throw new Error(
      'Unrecognized CSV schema. Upload either Ethereum on-chain columns (sender, value_eth, gas_price_gwei, gas_used, label) or legacy traffic columns (packet_size, transaction_rate, latency_ms, failed_logins, gas_used, connection_count, label).'
    );
  }

  const col = (name: string) => headers.indexOf(name);
  const transactions: RawTransaction[] = [];
  let droppedRows = 0;
  const baseTs = Math.floor(Date.now() / 1000) - dataRows.length * 180;

  if (hasEthereum) {
    for (let i = 0; i < dataRows.length; i++) {
      const r = dataRows[i];
      const valueEth = Number(r[col('value_eth')]);
      const gasPriceGwei = Number(r[col('gas_price_gwei')]);
      const gasLimit = col('gas_limit') >= 0 ? Number(r[col('gas_limit')]) : 120000;
      const gasUsed = col('gas_used') >= 0 ? Number(r[col('gas_used')]) : Math.round(gasLimit * 0.78);
      const rawLabel = col('label') >= 0 ? r[col('label')] : '';
      const labelNum = rawLabel === '' ? null : Number(rawLabel);

      if (
        !Number.isFinite(valueEth) ||
        !Number.isFinite(gasPriceGwei) ||
        (labelNum !== null && labelNum !== 0 && labelNum !== 1)
      ) {
        droppedRows++;
        continue;
      }

      const rawStatus = col('status') >= 0 ? r[col('status')].toLowerCase() : 'confirmed';
      const status: TxStatus =
        rawStatus === 'pending' || rawStatus === 'reverted' || rawStatus === 'dropped'
          ? rawStatus
          : 'confirmed';

      const sender = (r[col('sender')] || makeDeterministicHash(i + 1, 40)).toLowerCase();
      const receiverRaw = col('receiver') >= 0 ? r[col('receiver')] : '';
      const receiver = receiverRaw ? receiverRaw.toLowerCase() : null;
      const ts = col('timestamp') >= 0 && Number.isFinite(Number(r[col('timestamp')]))
        ? Number(r[col('timestamp')])
        : baseTs + i * 180;
      const calldataBytes = col('calldata_bytes') >= 0 ? Math.max(0, Number(r[col('calldata_bytes')]) || 0) : 68;
      const calldataEntropy =
        col('calldata_entropy') >= 0 && Number.isFinite(Number(r[col('calldata_entropy')]))
          ? Number(r[col('calldata_entropy')])
          : calldataBytes > 0
            ? 4.2
            : 0;

      transactions.push({
        hash: col('hash') >= 0 && r[col('hash')] ? r[col('hash')] : makeDeterministicHash(i + 1000, 64),
        blockNumber: 21_500_000 + i,
        timestamp: ts,
        sender,
        receiver,
        valueEth: Math.max(0, valueEth),
        gasLimit: Math.max(21000, Number.isFinite(gasLimit) ? gasLimit : 120000),
        gasPriceGwei: Math.max(1, gasPriceGwei),
        gasUsed: Math.max(0, Number.isFinite(gasUsed) ? gasUsed : 21000),
        status,
        calldataBytes,
        calldataEntropy,
        isContractCreation: receiver === null,
        isApprovalCall: col('is_approval') >= 0 ? r[col('is_approval')] === '1' : false,
        nonce: i,
        label: labelNum as 0 | 1 | null,
        labelSource: col('label_source') >= 0 && r[col('label_source')] ? r[col('label_source')] : 'Uploaded CSV',
        archetype: 'uploaded_csv',
      });
    }

    if (transactions.length < 30) {
      throw new Error('Provide at least 30 valid rows in the uploaded CSV to run train/validation/test splits.');
    }

    return {
      transactions: transactions.sort((a, b) => a.timestamp - b.timestamp),
      detectedFormat: 'ethereum_onchain',
      droppedRows,
      summary: `Parsed ${transactions.length} Ethereum on-chain transactions (${droppedRows} invalid rows cleaned).`,
    };
  }

  // Legacy 6-feature traffic CSV mapping into unified temporal transaction schema
  const numVirtualWallets = Math.max(12, Math.min(36, Math.floor(dataRows.length / 8)));
  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    const packetSize = Number(r[col('packet_size')]);
    const txRate = Number(r[col('transaction_rate')]);
    const latencyMs = Number(r[col('latency_ms')]);
    const failedLogins = Number(r[col('failed_logins')]);
    const gasUsed = Number(r[col('gas_used')]);
    const connCount = Number(r[col('connection_count')]);
    const rawLabel = Number(r[col('label')]);

    if (
      ![packetSize, txRate, latencyMs, failedLogins, gasUsed, connCount, rawLabel].every(Number.isFinite) ||
      ![0, 1, 2].includes(rawLabel)
    ) {
      droppedRows++;
      continue;
    }

    // Group rows deterministically by class-coherent wallet IDs so wallet-grouped splits remain valid
    const walletBucket = (rawLabel * 100) + (i % Math.max(4, Math.floor(numVirtualWallets / 3)));
    const sender = makeDeterministicHash(walletBucket + 77, 40);
    const receiver = makeDeterministicHash(Math.round(connCount) * 31 + i, 40);
    const intervalSec = Math.max(10, Math.round(3600 / Math.max(1, txRate)));

    transactions.push({
      hash: makeDeterministicHash(i + 5500, 64),
      blockNumber: 21_500_000 + i,
      timestamp: baseTs + i * intervalSec,
      sender,
      receiver,
      valueEth: Number((packetSize / 400).toFixed(4)),
      gasLimit: Math.max(21000, Math.round(gasUsed * 1.15)),
      gasPriceGwei: Number(Math.max(8, latencyMs / 2.2).toFixed(2)),
      gasUsed: Math.max(21000, Math.round(gasUsed)),
      status: failedLogins >= 3 ? 'reverted' : 'confirmed',
      calldataBytes: Math.max(0, Math.round(packetSize)),
      calldataEntropy: Number(Math.min(7.9, 2.2 + failedLogins * 0.65 + connCount * 0.08).toFixed(2)),
      isContractCreation: false,
      isApprovalCall: failedLogins >= 2,
      nonce: i,
      label: rawLabel === 0 ? 0 : 1,
      labelSource: `Uploaded Legacy CSV (Class ${rawLabel})`,
      archetype: 'uploaded_csv',
    });
  }

  if (transactions.length < 30) {
    throw new Error('Provide at least 30 valid rows in the uploaded CSV (sample_data_format.csv only has 3 rows).');
  }

  return {
    transactions: transactions.sort((a, b) => a.timestamp - b.timestamp),
    detectedFormat: 'legacy_network_traffic',
    droppedRows,
    summary: `Mapped ${transactions.length} legacy traffic rows into temporal transaction features (${droppedRows} invalid rows cleaned).`,
  };
}
