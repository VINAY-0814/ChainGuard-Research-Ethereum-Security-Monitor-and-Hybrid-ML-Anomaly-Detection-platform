import type { RawTransaction, TxStatus, WalletArchetype } from '../types/security';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number, mean: number, std: number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + z * std;
}

function randomHex(rng: () => number, length: number): string {
  const chars = '0123456789abcdef';
  let out = '0x';
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(rng() * 16)];
  }
  return out;
}

export interface CuratedWalletProfile {
  address: string;
  name: string;
  archetype: WalletArchetype;
  description: string;
}

export const CURATED_WALLETS: CuratedWalletProfile[] = [
  {
    address: '0x7a250d5630b4cf539739df2c5dacb4c659f2488d',
    name: 'DeFi Active Trader (Benign)',
    archetype: 'defi_trader',
    description: 'High-volume DEX swap wallet with steady cadence and verified benign activity.',
  },
  {
    address: '0x94c1f7e82a0b44e8c9012f384b8d1a4c6e55091b',
    name: 'Inferno-Style Approval Drainer',
    archetype: 'phishing_drainer',
    description: 'Rapid bursts of ERC-20 approval calls and high-priority gas outflow sweeps.',
  },
  {
    address: '0x3f88a1c02b94e7d6104fa2e8b9c310d4a5e78c22',
    name: 'Flash-Loan Protocol Exploiter',
    archetype: 'flashloan_exploiter',
    description: 'Reverted probe calls followed by high-gas complex calldata exploit transactions.',
  },
  {
    address: '0x11d49c8f7a62e0b193c4d8f20a55e67c9b31a40e',
    name: 'Fresh Throwaway Drainer (Cold-Start)',
    archetype: 'cold_start_attacker',
    description: 'Only 2 transactions total — missed by MIN_HISTORY=3, caught by Cold-Start Structural model.',
  },
  {
    address: '0x62b7e4a91f30c85d2e149a7c8b0f31e4d6a29c77',
    name: 'Structured Mixer Hop Wallet',
    archetype: 'mixer_launderer',
    description: 'Rapid round-ETH transfers fanning out across unique unassociated counterparties.',
  },
];

interface WalletSpec {
  address: string;
  archetype: WalletArchetype;
  label: 0 | 1;
  labelSource: string;
  txCount: number;
  startOffsetSec: number;
}

export function buildEthereumResearchDataset(seed = 202604): RawTransaction[] {
  const rng = mulberry32(seed);
  const baseTimestamp = Math.floor(Date.now() / 1000) - 14 * 86400; // 14-day window
  const baseBlock = 21_450_000;

  // Shared counterparty pools (DEX routers, bridges, normal addresses, illicit drop addresses)
  const benignPool = Array.from({ length: 42 }, () => randomHex(rng, 40));
  const illicitDropPool = Array.from({ length: 24 }, () => randomHex(rng, 40));

  const walletSpecs: WalletSpec[] = [];

  // Curated wallets first so Wallet Forensics always has rich deterministic profiles
  walletSpecs.push(
    {
      address: CURATED_WALLETS[0].address,
      archetype: 'defi_trader',
      label: 0,
      labelSource: 'Verified Benign Entity',
      txCount: 24,
      startOffsetSec: 2 * 3600,
    },
    {
      address: CURATED_WALLETS[1].address,
      archetype: 'phishing_drainer',
      label: 1,
      labelSource: 'Etherscan Phish-Hack Tag',
      txCount: 22,
      startOffsetSec: 6 * 86400,
    },
    {
      address: CURATED_WALLETS[2].address,
      archetype: 'flashloan_exploiter',
      label: 1,
      labelSource: 'Rekt / Chainabuse Verified',
      txCount: 16,
      startOffsetSec: 8 * 86400,
    },
    {
      address: CURATED_WALLETS[3].address,
      archetype: 'cold_start_attacker',
      label: 1,
      labelSource: 'ScamSniffer Zero-Day Tag',
      txCount: 2,
      startOffsetSec: 12 * 86400 + 3600,
    },
    {
      address: CURATED_WALLETS[4].address,
      archetype: 'mixer_launderer',
      label: 1,
      labelSource: 'OFAC / Mixer Cluster Tag',
      txCount: 18,
      startOffsetSec: 9 * 86400,
    }
  );

  // Add remaining wallets across the 14-day timeline so train/val/test have balanced archetypes
  const extraSpecs: Array<{ archetype: WalletArchetype; count: number; label: 0 | 1; source: string; minTx: number; maxTx: number }> = [
    { archetype: 'normal_user', count: 20, label: 0, source: 'Verified Benign Entity', minTx: 12, maxTx: 20 },
    { archetype: 'defi_trader', count: 10, label: 0, source: 'Verified Benign Entity', minTx: 14, maxTx: 22 },
    { archetype: 'phishing_drainer', count: 6, label: 1, source: 'Etherscan Phish-Hack Tag', minTx: 10, maxTx: 16 },
    { archetype: 'flashloan_exploiter', count: 4, label: 1, source: 'Rekt / Chainabuse Verified', minTx: 9, maxTx: 14 },
    { archetype: 'mixer_launderer', count: 4, label: 1, source: 'OFAC / Mixer Cluster Tag', minTx: 10, maxTx: 15 },
    { archetype: 'cold_start_attacker', count: 8, label: 1, source: 'ScamSniffer Zero-Day Tag', minTx: 1, maxTx: 2 },
  ];

  for (const spec of extraSpecs) {
    for (let i = 0; i < spec.count; i++) {
      const txCount = spec.minTx + Math.floor(rng() * (spec.maxTx - spec.minTx + 1));
      // Spread start times evenly across the 14 days so grouped temporal splits contain all classes
      const frac = (i + 0.35 + rng() * 0.3) / spec.count;
      const startOffsetSec = Math.floor(frac * 12.8 * 86400);
      walletSpecs.push({
        address: randomHex(rng, 40),
        archetype: spec.archetype,
        label: spec.label,
        labelSource: spec.source,
        txCount,
        startOffsetSec,
      });
    }
  }

  const txs: RawTransaction[] = [];

  for (const w of walletSpecs) {
    let currentTime = baseTimestamp + w.startOffsetSec;
    let nonce = w.archetype === 'cold_start_attacker' ? 0 : Math.floor(rng() * 14);
    const localCounterparties = Array.from({ length: 4 }, () => benignPool[Math.floor(rng() * benignPool.length)]);

    for (let i = 0; i < w.txCount; i++) {
      // Inter-arrival time by archetype
      let dt = 18000;
      if (w.archetype === 'normal_user') dt = Math.max(900, normal(rng, 28000, 12000));
      else if (w.archetype === 'defi_trader') dt = Math.max(240, normal(rng, 7200, 3600));
      else if (w.archetype === 'phishing_drainer') dt = Math.max(12, normal(rng, 140, 95));
      else if (w.archetype === 'flashloan_exploiter') dt = Math.max(18, normal(rng, 320, 210));
      else if (w.archetype === 'mixer_launderer') dt = Math.max(35, normal(rng, 480, 240));
      else if (w.archetype === 'cold_start_attacker') dt = Math.max(10, normal(rng, 65, 30));

      if (i > 0) currentTime += Math.round(dt);
      const blockNumber = baseBlock + Math.floor((currentTime - baseTimestamp) / 12);

      // Network baseline gas ~ 18-32 Gwei with slight diurnal wave
      const networkGas = 22 + 6 * Math.sin(currentTime / 14400) + normal(rng, 0, 2.2);

      let valueEth = 0.25;
      let gasLimit = 21000;
      let gasPriceGwei = Math.max(8, networkGas);
      let gasUsed = 21000;
      let calldataBytes = 0;
      let calldataEntropy = 0;
      let isContractCreation = false;
      let isApprovalCall = false;
      let status: TxStatus = 'confirmed';
      let receiver: string | null = localCounterparties[i % localCounterparties.length];

      // Add realistic overlap/noise so metrics are academically honest (not 100% synthetic perfection)
      const noiseRoll = rng();

      switch (w.archetype) {
        case 'normal_user': {
          valueEth = Math.max(0.005, Math.exp(normal(rng, -0.8, 0.9)));
          const isTokenTx = rng() < 0.35;
          gasLimit = isTokenTx ? Math.round(normal(rng, 78000, 18000)) : 21000;
          gasUsed = Math.min(gasLimit, Math.round(gasLimit * (isTokenTx ? 0.72 + rng() * 0.2 : 1)));
          gasPriceGwei = Math.max(10, networkGas * (0.9 + rng() * 0.28));
          calldataBytes = isTokenTx ? 68 : 0;
          calldataEntropy = isTokenTx ? Math.min(5.2, Math.max(2.0, normal(rng, 3.1, 0.55))) : 0;
          isApprovalCall = isTokenTx && rng() < 0.08;
          status = rng() < 0.03 ? 'reverted' : 'confirmed';
          // Occasional self-transfer to test counterparty edge case
          if (rng() < 0.04) receiver = w.address;
          break;
        }
        case 'defi_trader': {
          valueEth = Math.max(0.05, Math.exp(normal(rng, 0.65, 1.05)));
          gasLimit = Math.round(Math.max(95000, normal(rng, 220000, 65000)));
          gasUsed = Math.min(gasLimit, Math.round(gasLimit * (0.62 + rng() * 0.26)));
          gasPriceGwei = Math.max(12, networkGas * (1.05 + rng() * 0.55));
          calldataBytes = Math.round(Math.max(68, normal(rng, 290, 110)));
          calldataEntropy = Math.min(6.4, Math.max(2.6, normal(rng, 4.3, 0.65)));
          isApprovalCall = rng() < 0.14;
          status = rng() < 0.08 ? 'reverted' : 'confirmed';
          receiver = benignPool[Math.floor(rng() * 12)];
          break;
        }
        case 'phishing_drainer': {
          valueEth = Math.max(0.2, Math.exp(normal(rng, 1.85, 0.95)));
          gasLimit = Math.round(Math.max(65000, normal(rng, 145000, 48000)));
          gasUsed = Math.min(gasLimit, Math.round(gasLimit * (0.76 + rng() * 0.21)));
          gasPriceGwei = Math.max(20, networkGas * (1.75 + rng() * 1.4));
          calldataBytes = Math.round(Math.max(68, normal(rng, 360, 140)));
          calldataEntropy = Math.min(7.7, Math.max(3.8, normal(rng, 5.75, 0.7)));
          isApprovalCall = rng() < 0.58;
          status = rng() < 0.14 ? 'reverted' : 'confirmed';
          receiver = illicitDropPool[Math.floor(rng() * illicitDropPool.length)];
          if (noiseRoll < 0.09) {
            // Subtle benign-looking decoy transaction
            valueEth = 0.08;
            gasPriceGwei = networkGas * 1.05;
            isApprovalCall = false;
          }
          break;
        }
        case 'flashloan_exploiter': {
          const isProbe = i < 3;
          valueEth = isProbe ? 0.02 + rng() * 0.1 : Math.max(1.5, Math.exp(normal(rng, 2.7, 0.85)));
          gasLimit = Math.round(Math.max(260000, normal(rng, 780000, 260000)));
          gasUsed = Math.min(gasLimit, Math.round(gasLimit * (0.81 + rng() * 0.18)));
          gasPriceGwei = Math.max(24, networkGas * (2.1 + rng() * 1.9));
          calldataBytes = Math.round(Math.max(320, normal(rng, 1480, 520)));
          calldataEntropy = Math.min(7.9, Math.max(4.6, normal(rng, 6.45, 0.55)));
          isContractCreation = i === 0 || rng() < 0.22;
          receiver = isContractCreation ? null : illicitDropPool[Math.floor(rng() * illicitDropPool.length)];
          status = isProbe && rng() < 0.55 ? 'reverted' : 'confirmed';
          break;
        }
        case 'mixer_launderer': {
          const tiers = [1, 1, 10, 10, 25, 100];
          valueEth = tiers[Math.floor(rng() * tiers.length)] + (rng() < 0.15 ? normal(rng, 0, 0.12) : 0);
          valueEth = Math.max(0.5, valueEth);
          gasLimit = Math.round(Math.max(120000, normal(rng, 320000, 75000)));
          gasUsed = Math.min(gasLimit, Math.round(gasLimit * (0.82 + rng() * 0.15)));
          gasPriceGwei = Math.max(18, networkGas * (1.5 + rng() * 1.05));
          calldataBytes = Math.round(Math.max(180, normal(rng, 580, 170)));
          calldataEntropy = Math.min(7.8, Math.max(4.4, normal(rng, 6.1, 0.6)));
          receiver = randomHex(rng, 40); // High fan-out unique counterparties
          status = rng() < 0.06 ? 'reverted' : 'confirmed';
          break;
        }
        case 'cold_start_attacker': {
          valueEth = Math.max(1.2, Math.exp(normal(rng, 2.15, 0.7)));
          gasLimit = Math.round(Math.max(110000, normal(rng, 290000, 90000)));
          gasUsed = Math.min(gasLimit, Math.round(gasLimit * (0.84 + rng() * 0.14)));
          gasPriceGwei = Math.max(25, networkGas * (2.25 + rng() * 1.6));
          calldataBytes = Math.round(Math.max(164, normal(rng, 620, 240)));
          calldataEntropy = Math.min(7.9, Math.max(4.8, normal(rng, 6.25, 0.55)));
          isContractCreation = i === 0 && rng() < 0.4;
          isApprovalCall = !isContractCreation && rng() < 0.65;
          receiver = isContractCreation ? null : illicitDropPool[Math.floor(rng() * illicitDropPool.length)];
          status = rng() < 0.1 ? 'reverted' : 'confirmed';
          break;
        }
        default:
          break;
      }

      // Mark a few most-recent transactions as pending/dropped for realistic Live Overview metrics
      const ageFromEnd = baseTimestamp + 14 * 86400 - currentTime;
      if (ageFromEnd < 1800 && rng() < 0.25) {
        status = rng() < 0.8 ? 'pending' : 'dropped';
      }

      txs.push({
        hash: randomHex(rng, 64),
        blockNumber,
        timestamp: currentTime,
        sender: w.address,
        receiver,
        valueEth: Number(valueEth.toFixed(4)),
        gasLimit: Math.max(21000, gasLimit),
        gasPriceGwei: Number(gasPriceGwei.toFixed(2)),
        gasUsed: status === 'pending' || status === 'dropped' ? 0 : Math.max(21000, gasUsed),
        status,
        calldataBytes,
        calldataEntropy: Number(calldataEntropy.toFixed(2)),
        isContractCreation,
        isApprovalCall,
        nonce: nonce++,
        label: w.label,
        labelSource: w.labelSource,
        archetype: w.archetype,
      });
    }
  }

  return txs.sort((a, b) => a.timestamp - b.timestamp);
}

export function generateLiveMempoolTx(seq: number, existingWallets: string[]): RawTransaction {
  const rng = mulberry32(990001 + seq * 7919);
  const roll = rng();
  const now = Math.floor(Date.now() / 1000);
  const networkGas = 23.5;

  // 22% suspicious/anomalous events in live stream so researchers see active detections
  const isColdStartAttack = roll < 0.08;
  const isDrainer = roll >= 0.08 && roll < 0.16;
  const isFlashExploit = roll >= 0.16 && roll < 0.22;

  const sender = isColdStartAttack
    ? randomHex(rng, 40)
    : existingWallets.length > 0 && rng() < 0.72
      ? existingWallets[Math.floor(rng() * existingWallets.length)]
      : randomHex(rng, 40);

  let receiver: string | null = randomHex(rng, 40);
  let valueEth = Number(Math.max(0.01, Math.exp(normal(rng, -0.5, 0.85))).toFixed(4));
  let gasLimit = 21000;
  let gasPriceGwei = Number((networkGas * (0.95 + rng() * 0.35)).toFixed(2));
  let calldataBytes = 0;
  let calldataEntropy = 0;
  let isContractCreation = false;
  let isApprovalCall = false;
  let status: TxStatus =
    rng() < 0.52 ? 'pending' : rng() < 0.9 ? 'confirmed' : rng() < 0.97 ? 'reverted' : 'dropped';
  let archetype: WalletArchetype = 'normal_user';

  if (isColdStartAttack) {
    archetype = 'cold_start_attacker';
    valueEth = Number(Math.max(2.1, Math.exp(normal(rng, 2.2, 0.65))).toFixed(4));
    gasLimit = Math.round(240000 + rng() * 190000);
    gasPriceGwei = Number((networkGas * (2.4 + rng() * 1.5)).toFixed(2));
    calldataBytes = Math.round(380 + rng() * 520);
    calldataEntropy = Number((5.9 + rng() * 1.5).toFixed(2));
    isApprovalCall = rng() < 0.65;
    isContractCreation = !isApprovalCall && rng() < 0.35;
    if (isContractCreation) receiver = null;
  } else if (isDrainer) {
    archetype = 'phishing_drainer';
    valueEth = Number(Math.max(1.4, Math.exp(normal(rng, 1.9, 0.7))).toFixed(4));
    gasLimit = Math.round(135000 + rng() * 95000);
    gasPriceGwei = Number((networkGas * (1.9 + rng() * 1.4)).toFixed(2));
    calldataBytes = Math.round(220 + rng() * 320);
    calldataEntropy = Number((5.5 + rng() * 1.4).toFixed(2));
    isApprovalCall = true;
  } else if (isFlashExploit) {
    archetype = 'flashloan_exploiter';
    valueEth = Number(Math.max(4.5, Math.exp(normal(rng, 2.8, 0.75))).toFixed(4));
    gasLimit = Math.round(580000 + rng() * 640000);
    gasPriceGwei = Number((networkGas * (2.6 + rng() * 1.8)).toFixed(2));
    calldataBytes = Math.round(920 + rng() * 980);
    calldataEntropy = Number((6.2 + rng() * 1.4).toFixed(2));
    status = rng() < 0.3 ? 'reverted' : 'pending';
  } else if (rng() < 0.4) {
    archetype = 'defi_trader';
    gasLimit = Math.round(140000 + rng() * 110000);
    calldataBytes = Math.round(130 + rng() * 180);
    calldataEntropy = Number((3.6 + rng() * 1.1).toFixed(2));
  }

  const gasUsed =
    status === 'pending' || status === 'dropped' ? 0 : Math.round(gasLimit * (0.72 + rng() * 0.22));

  return {
    hash: randomHex(rng, 64),
    blockNumber: 21_550_800 + seq,
    timestamp: now,
    sender,
    receiver,
    valueEth,
    gasLimit,
    gasPriceGwei,
    gasUsed,
    status,
    calldataBytes,
    calldataEntropy,
    isContractCreation,
    isApprovalCall,
    nonce: isColdStartAttack ? 0 : Math.floor(rng() * 60),
    label: null,
    labelSource: 'Live Mempool Stream',
    archetype,
  };
}
