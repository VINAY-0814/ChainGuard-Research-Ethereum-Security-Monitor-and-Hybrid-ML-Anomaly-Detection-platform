import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ETH_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function getTrimmedEnv(name: string): string {
  const val = process.env[name];
  return typeof val === 'string' ? val.trim() : '';
}

// Simple per-IP sliding window rate limiter for API routes (30 req / 60s)
const rateBuckets = new Map<string, number[]>();
const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;

function apiRateLimiter(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const timestamps = (rateBuckets.get(ip) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
  if (timestamps.length >= RATE_LIMIT_MAX) {
    res.status(429).json({
      error: 'Rate limit exceeded. Please wait before issuing more blockchain API requests.',
    });
    return;
  }
  timestamps.push(now);
  rateBuckets.set(ip, timestamps);
  next();
}

function shannonEntropyHex(hexStr: string): number {
  const clean = hexStr.startsWith('0x') ? hexStr.slice(2) : hexStr;
  if (clean.length < 4) return 0;
  const freq = new Map<string, number>();
  const bytes = Math.floor(clean.length / 2);
  for (let i = 0; i < bytes * 2; i += 2) {
    const b = clean.slice(i, i + 2);
    freq.set(b, (freq.get(b) || 0) + 1);
  }
  let entropy = 0;
  for (const count of freq.values()) {
    const p = count / bytes;
    entropy -= p * Math.log2(p);
  }
  return Number(Math.min(8, entropy).toFixed(3));
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/config/capabilities', (_req: Request, res: Response) => {
    const etherscanConfigured = getTrimmedEnv('ETHERSCAN_API_KEY').length > 0;
    const alchemyConfigured = getTrimmedEnv('ALCHEMY_API_KEY').length > 0;
    res.json({
      etherscanConfigured,
      alchemyConfigured,
    });
  });

  app.get('/api/wallet/:address', apiRateLimiter, async (req: Request, res: Response) => {
    const rawAddress = String(req.params.address || '').trim();
    if (!ETH_ADDRESS_RE.test(rawAddress)) {
      res.status(400).json({ error: 'Invalid Ethereum address. Must be 0x followed by 40 hex characters.' });
      return;
    }

    const address = rawAddress.toLowerCase();
    const apiKey = getTrimmedEnv('ETHERSCAN_API_KEY');
    if (!apiKey) {
      res.json({
        source: 'unconfigured',
        message: 'ETHERSCAN_API_KEY is not configured on the server. Using local research forensics dataset.',
        transactions: [],
      });
      return;
    }

    try {
      const params = new URLSearchParams({
        chainid: '1',
        module: 'account',
        action: 'txlist',
        address,
        startblock: '0',
        endblock: '99999999',
        page: '1',
        offset: '60',
        sort: 'desc',
        apikey: apiKey,
      });

      const upstream = await fetchWithTimeout(
        `https://api.etherscan.io/v2/api?${params.toString()}`,
        { method: 'GET', headers: { Accept: 'application/json' } }
      );

      if (!upstream.ok) {
        res.status(502).json({ error: `Etherscan upstream returned HTTP ${upstream.status}` });
        return;
      }

      const payload = (await upstream.json()) as {
        status?: string;
        message?: string;
        result?: unknown;
      };

      if (!Array.isArray(payload.result)) {
        const msg = typeof payload.result === 'string' ? payload.result : payload.message || 'No transactions returned';
        res.json({
          source: 'etherscan',
          message: msg,
          transactions: [],
        });
        return;
      }

      const normalized = payload.result.slice(0, 60).map((item: Record<string, unknown>) => {
        const inputHex = typeof item.input === 'string' ? item.input : '0x';
        const calldataBytes = Math.max(0, Math.floor((inputHex.length - 2) / 2));
        const methodSig = inputHex.slice(0, 10).toLowerCase();
        const isApprovalCall = methodSig === '0x095ea7b3' || methodSig === '0xa22cb465';
        const toAddr = typeof item.to === 'string' && item.to.trim() ? item.to.toLowerCase() : null;
        const valueWei = Number(item.value || 0);
        const gasPriceWei = Number(item.gasPrice || 0);
        const isError = String(item.isError || '0') === '1';

        return {
          hash: String(item.hash || ''),
          blockNumber: Number(item.blockNumber || 0),
          timestamp: Number(item.timeStamp || Math.floor(Date.now() / 1000)),
          sender: String(item.from || '').toLowerCase(),
          receiver: toAddr,
          valueEth: Number((valueWei / 1e18).toFixed(6)),
          gasLimit: Number(item.gas || 21000),
          gasPriceGwei: Number((gasPriceWei / 1e9).toFixed(3)),
          gasUsed: Number(item.gasUsed || 21000),
          status: isError ? 'reverted' : 'confirmed',
          calldataBytes,
          calldataEntropy: shannonEntropyHex(inputHex),
          isContractCreation: toAddr === null,
          isApprovalCall,
          nonce: Number(item.nonce || 0),
          label: null,
          labelSource: 'Etherscan Mainnet Live',
          archetype: 'live_mainnet',
        };
      });

      res.json({
        source: 'etherscan',
        count: normalized.length,
        transactions: normalized,
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      res.status(504).json({
        error: isTimeout ? 'Etherscan request timed out.' : 'Failed to query Etherscan upstream.',
      });
    }
  });

  app.get('/api/network/latest', apiRateLimiter, async (_req: Request, res: Response) => {
    const apiKey = getTrimmedEnv('ALCHEMY_API_KEY');
    if (!apiKey) {
      res.json({
        source: 'unconfigured',
        message: 'ALCHEMY_API_KEY is not configured on the server.',
        transactions: [],
      });
      return;
    }

    try {
      const upstream = await fetchWithTimeout(
        `https://eth-mainnet.g.alchemy.com/v2/${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'eth_getBlockByNumber',
            params: ['latest', true],
          }),
        }
      );

      if (!upstream.ok) {
        res.status(502).json({ error: `Alchemy upstream returned HTTP ${upstream.status}` });
        return;
      }

      const data = (await upstream.json()) as {
        result?: {
          number?: string;
          timestamp?: string;
          transactions?: Array<Record<string, unknown>>;
        };
      };

      const block = data.result;
      if (!block || !Array.isArray(block.transactions)) {
        res.json({ source: 'alchemy', transactions: [] });
        return;
      }

      const blockNumber = parseInt(String(block.number || '0x0'), 16);
      const timestamp = parseInt(String(block.timestamp || '0x0'), 16) || Math.floor(Date.now() / 1000);

      const normalized = block.transactions.slice(0, 25).map((tx) => {
        const inputHex = typeof tx.input === 'string' ? tx.input : '0x';
        const calldataBytes = Math.max(0, Math.floor((inputHex.length - 2) / 2));
        const methodSig = inputHex.slice(0, 10).toLowerCase();
        const isApprovalCall = methodSig === '0x095ea7b3' || methodSig === '0xa22cb465';
        const toAddr = typeof tx.to === 'string' && tx.to.trim() ? tx.to.toLowerCase() : null;
        const valueWei = parseInt(String(tx.value || '0x0'), 16) || 0;
        const gasLimit = parseInt(String(tx.gas || '0x5208'), 16) || 21000;
        const gasPriceWei = parseInt(String(tx.gasPrice || '0x0'), 16) || 0;

        return {
          hash: String(tx.hash || ''),
          blockNumber,
          timestamp,
          sender: String(tx.from || '').toLowerCase(),
          receiver: toAddr,
          valueEth: Number((valueWei / 1e18).toFixed(6)),
          gasLimit,
          gasPriceGwei: Number((gasPriceWei / 1e9).toFixed(3)),
          gasUsed: Math.round(gasLimit * 0.72),
          status: 'confirmed',
          calldataBytes,
          calldataEntropy: shannonEntropyHex(inputHex),
          isContractCreation: toAddr === null,
          isApprovalCall,
          nonce: parseInt(String(tx.nonce || '0x0'), 16) || 0,
          label: null,
          labelSource: 'Alchemy Mainnet Latest Block',
          archetype: 'live_mainnet',
        };
      });

      res.json({
        source: 'alchemy',
        blockNumber,
        transactions: normalized,
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      res.status(504).json({
        error: isTimeout ? 'Alchemy RPC request timed out.' : 'Failed to query Alchemy RPC upstream.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ChainGuard Research server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
