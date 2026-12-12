// Replay inputs use only public endpoints. A failed run leaves the previous capture intact.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const file = name => new URL('../data/' + name, import.meta.url);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const rpcUrl = 'https://api.mainnet-beta.solana.com';
const marketUrl = 'https://api.geckoterminal.com/api/v2/networks/solana';
const sol = 'So11111111111111111111111111111111111111112';
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const spl = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const token2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const commitment = 'confirmed';
const cacheDir = new URL('../.local/capture/', import.meta.url);
const resume = process.argv.includes('--resume');

async function observed(url, init = {}) {
  const key = sha256(url + (init.body || ''));
  const cacheFile = new URL(key + '.json', cacheDir);
  if (resume) {
    const cached = await readFile(cacheFile, 'utf8').then(JSON.parse).catch(() => null);
    if (cached && Date.now() - Date.parse(cached.at) < 3600000) return cached;
  }
  if (url.startsWith(marketUrl)) await delay(2050);
  for (let attempt = 0; attempt < 9; attempt++) {
    let response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(16000) });
      const body = await response.json();
      const at = new Date().toISOString();
      if (response.ok && !body.error) {
        const observation = { at, body };
        await writeFile(cacheFile, JSON.stringify(observation));
        return observation;
      }
      if (![429, 502, 503, 504].includes(response.status) && body.error?.code !== 429) {
        throw Error('Upstream HTTP ' + response.status + ', RPC code ' + (body.error?.code ?? 'n/a'));
      }
    } catch (error) {
      if (error.message.startsWith('Upstream HTTP') || attempt === 8) throw error;
    }
    if (attempt === 8) throw Error('Upstream rate limit or service outage. Retry with npm run capture -- --resume.');
    const retryAfter = Number(response?.headers.get('retry-after'));
    console.log('Upstream retry', attempt + 1, 'HTTP', response?.status ?? 'unavailable');
    await delay(Math.max(Math.min(5500 * 2 ** attempt, 65000), Math.min(retryAfter || 0, 90) * 1000));
  }
}

async function rpc(method, params) {
  const { at, body } = await observed(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  assert.ok('result' in body && body.result.context && 'value' in body.result);
  return { at, value: body.result };
}

async function market(path) {
  const url = marketUrl + path;
  const { at, body } = await observed(url, { headers: { Accept: 'application/json;version=20230302' } });
  assert.ok(Array.isArray(body.data), 'Missing market data list');
  return { at, value: body.data, url };
}

function chunks(array, size) {
  return Array.from({ length: Math.ceil(array.length / size) }, (_, i) => array.slice(i * size, (i + 1) * size));
}

async function capture() {
  await mkdir(cacheDir, { recursive: true });
  const examples = JSON.parse(await readFile(file('examples.json'), 'utf8'));
  const data = {
    version: 1, network: 'solana-mainnet-beta', rpcUrl, marketUrl, commitment,
    startedAt: new Date().toISOString(), examples, wallets: {}, mints: {}, tokens: {}, pools: {}
  };
  const mintSet = new Set([sol, usdc]);
  const ownerAccounts = await rpc('getMultipleAccounts', [examples.map(entry => entry.address), { encoding: 'jsonParsed', commitment }]);
  assert.equal(ownerAccounts.value.value.length, examples.length);
  for (const [index, { address, name }] of examples.entries()) {
    const balance = await rpc('getBalance', [address, { commitment }]);
    const inventory = {};
    for (const [label, programId] of [['spl', spl], ['token2022', token2022]]) {
      const entry = await rpc('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed', commitment }]);
      for (const { account } of entry.value.value) {
        const info = account.data.parsed?.info;
        assert.equal(info?.owner, address);
        assert.equal(account.owner, programId);
        if (BigInt(info.tokenAmount.amount) > 0n) mintSet.add(info.mint);
      }
      inventory[label] = entry;
      await delay(400);
    }
    const account = { at: ownerAccounts.at, slot: ownerAccounts.value.context.slot, value: ownerAccounts.value.value[index] };
    data.wallets[address] = { account, balance, ...inventory };
    console.log('Captured public wallet:', name, 'slot', balance.value.context.slot);
  }
  const mints = [...mintSet].sort();
  for (const group of chunks(mints, 100)) {
    const { at, value } = await rpc('getMultipleAccounts', [group, { encoding: 'jsonParsed', commitment }]);
    assert.equal(value.value.length, group.length);
    group.forEach((mint, i) => {
      data.mints[mint] = { at, value: value.value[i], slot: value.context.slot };
    });
  }
  for (const group of chunks(mints, 30)) {
    const { at, value, url } = await market('/tokens/multi/' + group.join(','));
    const byMint = new Map(value.map(t => [t.attributes.address, t]));
    for (const mint of group) data.tokens[mint] = { at, value: byMint.get(mint) ?? null, url };
  }
  for (const mint of mints) {
    data.pools[mint] = await market('/tokens/' + mint + '/pools');
    console.log('Captured pools:', mint, data.pools[mint].value.length);
  }
  data.completedAt = new Date().toISOString();
  const bytes = JSON.stringify(data) + '\n';
  await writeFile(file('snapshot.tmp'), bytes);
  await rename(file('snapshot.tmp'), file('snapshot.json'));
  const digest = sha256(bytes);
  await writeFile(file('snapshot.sha256'), digest + '  snapshot.json\n');
  console.log('Snapshot SHA-256:', digest);
}

await capture();
