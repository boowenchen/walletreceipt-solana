import { SPL, TOKEN_2022 } from './solana.js';

export const LIVE_MINT_LIMIT = 300;
export const LIVE_POOL_LIMIT = 20;
const RPC_CONFIG = { encoding: 'jsonParsed', commitment: 'confirmed' };

export class ScanError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const captured = obs => obs?.at && Object.hasOwn(obs, 'value') ? { ...obs, source: 'VERIFIED_SNAPSHOT' } : null;
const live = value => ({ at: new Date().toISOString(), source: 'LIVE', value });
const chunks = (items, count) => Array.from({ length: Math.ceil(items.length / count) }, (_, i) => items.slice(i * count, (i + 1) * count));

// Never let upstream payloads, private RPC URLs, or credentials enter API errors or logs.
class ReadFailure extends Error {}

async function fetchJson(transport, url, init) {
  let response;
  try {
    response = await transport(url, { ...init, signal: AbortSignal.timeout(4500), redirect: 'manual' });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ReadFailure('HTTP ' + response.status);
    }
    return await response.json();
  } catch (error) {
    if (error instanceof ReadFailure) throw error;
    throw new ReadFailure('timeout or unreadable response');
  }
}

export function createReader(snapshot, env, transport, snapshotOnly) {
  const notes = new Set();
  const rpcHosts = env.SOLANA_RPC_URL ? [{ name: 'Configured RPC', url: env.SOLANA_RPC_URL }] : [
    { name: 'Solana public RPC', url: 'https://api.mainnet.solana.com' },
    { name: 'Quicknode public demo', url: 'https://docs-demo.solana-mainnet.quiknode.pro/' },
  ];
  let activeRpc = 0;
  let marketUrl = 'https://api.geckoterminal.com/api/v2/networks/solana';
  const marketHeaders = { accept: 'application/json' };
  if (env.COINGECKO_API_KEY) {
    const demo = env.COINGECKO_API_PLAN === 'demo';
    marketUrl = (demo ? 'https://api.coingecko.com' : 'https://pro-api.coingecko.com') + '/api/v3/onchain/networks/solana';
    marketHeaders[demo ? 'x-cg-demo-api-key' : 'x-cg-pro-api-key'] = env.COINGECKO_API_KEY;
  }
  const recordFailure = (source, error) => notes.add(source + ' read failed (' + error.message + ').');

  async function callRpc(host, method, params) {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const payload = await fetchJson(transport, host.url, { method: 'POST', headers: {
      'content-type': 'application/json', accept: 'application/json', 'user-agent': 'WalletReceipt/1.0',
    }, body });
    if (payload?.error) {
      const code = Number.isInteger(payload.error.code) ? ' ' + payload.error.code : '';
      throw new ReadFailure('RPC' + code);
    }
    if (!payload?.result || !Object.hasOwn(payload.result, 'value')) throw new ReadFailure('incomplete RPC data');
    return { ...payload.result, rpcProvider: host.name };
  }

  async function rpc(method, params) {
    const host = rpcHosts[activeRpc];
    try {
      return await callRpc(host, method, params);
    } catch (error) {
      if (host === rpcHosts.at(-1)) throw error;
      activeRpc = 1;
      notes.add('Solana public RPC returned ' + error.message + '. Trying the Quicknode public demo.');
      return callRpc(rpcHosts[activeRpc], method, params);
    }
  }

  async function market(path) {
    const payload = await fetchJson(transport, marketUrl + path, { headers: marketHeaders });
    if (!Array.isArray(payload?.data)) throw new ReadFailure('incomplete market data');
    return payload.data;
  }

  async function manyAccounts(addresses) {
    const items = new Map(addresses.map(address => [address, captured(snapshot.mints[address] || snapshot.wallets[address]?.account)]));
    if (snapshotOnly) return items;
    for (const part of chunks(addresses.slice(0, LIVE_MINT_LIMIT), 100)) {
      try {
        const result = await rpc('getMultipleAccounts', [part, RPC_CONFIG]);
        if (!Array.isArray(result.value) || result.value.length !== part.length) throw new ReadFailure('incomplete account batch');
        part.forEach((address, i) => items.set(address, { ...live(result.value[i]), slot: result.context?.slot, provider: result.rpcProvider }));
      } catch (error) { recordFailure('Solana mint/account', error); }
    }
    return items;
  }

  async function wallet(address) {
    const saved = snapshot.wallets[address] || {};
    const fallback = Object.fromEntries(['balance', 'spl', 'token2022'].map(key => [key, captured(saved[key])]));
    if (snapshotOnly) return fallback;
    const reads = [
      ['balance', 'getBalance', [address, { commitment: 'confirmed' }]],
      ['spl', 'getTokenAccountsByOwner', [address, { programId: SPL }, RPC_CONFIG]],
      ['token2022', 'getTokenAccountsByOwner', [address, { programId: TOKEN_2022 }, RPC_CONFIG]],
    ];
    const inventory = Object.fromEntries(await Promise.all(reads.map(async ([key, method, params]) => {
      try {
        const item = await rpc(method, params);
        if (key === 'balance' ? !Number.isFinite(item.value) || item.value < 0 : !Array.isArray(item.value)) {
          throw new ReadFailure('incomplete balance data');
        }
        return [key, live(item)];
      } catch (error) {
        recordFailure('Solana ' + (key === 'balance' ? 'SOL balance' : key === 'spl' ? 'SPL holdings' : 'Token-2022 holdings'), error);
        return [key, null];
      }
    })));
    // An exact, complete wallet capture is a coherent alternative to partially refreshed holdings.
    if (Object.values(inventory).some(value => !value) && Object.values(fallback).every(Boolean)) return fallback;
    return Object.fromEntries(Object.keys(inventory).map(key => [key, inventory[key] || fallback[key]]));
  }

  async function tokens(addresses) {
    const items = new Map(addresses.map(address => [address, captured(snapshot.tokens[address])]));
    if (snapshotOnly) return items;
    // Multi-token reads support 30 mints per request on the public and Demo tiers.
    for (const part of chunks(addresses.slice(0, LIVE_MINT_LIMIT), 30)) {
      try {
        const rows = await market('/tokens/multi/' + part.join(','));
        const byAddress = new Map(rows.filter(row => row?.type === 'token').map(row => [row.attributes?.address, row]));
        part.forEach(address => items.set(address, live(byAddress.get(address) || null)));
      } catch (error) { recordFailure('CoinGecko token price', error); }
    }
    return items;
  }

  async function pools(addresses, priority) {
    const items = new Map(addresses.map(address => [address, captured(snapshot.pools[address])]));
    if (snapshotOnly) return items;
    // Four simultaneous pool requests respect the Worker's per-invocation connection budget.
    let next = 0;
    let rateLimited = false;
    const queue = priority.slice(0, LIVE_POOL_LIMIT);
    async function pull() {
      while (next < queue.length && !rateLimited) {
        const address = queue[next++];
        try {
          const rows = await market('/tokens/' + address + '/pools');
          items.set(address, live(rows));
        } catch (error) {
          recordFailure('CoinGecko pools', error);
          if (error.message === 'HTTP 429') rateLimited = true;
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(queue.length, 4) }, pull));
    return items;
  }
  return { notes, manyAccounts, wallet, tokens, pools };
}
