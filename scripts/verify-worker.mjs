// Public, read-only smoke test against the running Worker. Live results are time-dependent.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const origin = new URL(process.env.WALLETRECEIPT_URL || 'http://127.0.0.1:8794');
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname));
const usdc = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const unsavedMint = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const unsavedWallet = '51Gn3jVNu5Hwfk95CwefWAiZUAtwSjXkqsFGh2agfNLS';
const examples = JSON.parse(await readFile(new URL('../data/examples.json', import.meta.url)));
const startedAt = new Date().toISOString();

async function get(path, init) {
  const response = await fetch(new URL(path, origin), { ...init, signal: AbortSignal.timeout(60000) });
  const body = await response.json();
  assert.equal(response.status, 200, path + ' returned ' + response.status + ' ' + (body.message || ''));
  return { body, headers: response.headers };
}
function scan(address, mode) {
  return get('/api/scan?address=' + address + (mode ? '&mode=' + mode : '')).then(r => r.body);
}
function lookup(result) {
  const inputCounts = {};
  for (const line of result.lines) {
    for (const [key, read] of Object.entries(line.marketInputs)) {
      const counts = (inputCounts[key] ||= {});
      counts[read.source] = (counts[read.source] || 0) + 1;
    }
  }
  return { address: result.address, kind: result.kind, source: result.source, asOf: result.asOf,
    partial: result.partial, positions: result.lines.length, paperUsd: result.paper, cashUsd: result.cash,
    gapUsd: result.gap, notes: result.notes, inventorySources: result.inventorySources,
    marketSources: [...new Set(result.lines.map(l => l.marketSource))], inputCounts,
    marketCounts: Object.fromEntries([...new Set(result.lines.map(l => l.marketSource))].map(source =>
      [source, result.lines.filter(line => line.marketSource === source).length])),
    chainSources: [...new Set(result.lines.map(l => l.chainSource))] };
}
function checkLiveInventory(receipt) {
  assert.equal(receipt.kind, 'wallet');
  for (const part of ['balance', 'spl', 'token2022']) {
    const observation = receipt.inventorySources[part];
    assert.equal(observation.source, 'LIVE', 'The mainnet inventory read is required for ' + part);
    assert.ok(Number.isInteger(observation.slot) && observation.slot > 0);
  }
}

const listing = await get('/api/examples');
assert.deepEqual(listing.body.examples.map(e => e.address), examples.map(e => e.address));
const receipts = [];
for (const { name, address } of examples) {
  const result = await scan(address, 'snapshot');
  assert.equal(result.kind, 'wallet');
  assert.equal(result.source, 'VERIFIED_SNAPSHOT');
  assert.equal(result.partial, false);
  assert(result.paper >= result.cash && result.cash > 0);
  receipts.push({ name, ...lookup(result) });
}
const snapshotLabel = await scan(usdc, 'snapshot');
assert.equal(snapshotLabel.kind, 'mint');
assert.equal(snapshotLabel.lines[0].freezeAuthority, 'active');
assert.equal(snapshotLabel.lines[0].route, 'DIRECT_USDC');
const discovery = await get('/actions.json');
assert(discovery.body.rules.some(rule => rule.pathPattern === '/label/*'));
const actionPath = '/api/actions/nutrition?mint=' + usdc + '&mode=snapshot';
const metadata = await get(actionPath);
assert.equal(metadata.headers.get('x-action-version'), '2.4');
assert.equal(metadata.headers.get('access-control-allow-origin'), '*');
assert.match(metadata.body.description, /Issuer can still freeze this token/);
assert.match(metadata.body.description, /Powered by CoinGecko/);
const next = await get(metadata.body.links.actions[0].href, { method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: examples[0].address }) });
assert.equal(next.body.type, 'external-link');
const labelUrl = new URL(next.body.externalLink);
assert.equal(labelUrl.pathname, '/label/' + usdc);
const html = await fetch(labelUrl);
assert.equal(html.status, 200);
assert.match(await html.text(), /WalletReceipt/);

const freshWallet = await scan(examples[0].address);
checkLiveInventory(freshWallet);
const freshMint = await scan(unsavedMint);
assert.equal(freshMint.kind, 'mint');
assert.equal(freshMint.lines[0].chainSource, 'LIVE', 'Uncached mint must be read from mainnet.');
assert.equal(freshMint.lines[0].mint, unsavedMint);
const independentWallet = await scan(unsavedWallet);
checkLiveInventory(independentWallet);

const evidence = { startedAt, completedAt: new Date().toISOString(), receipts,
  snapshotMint: { mint: usdc, freezeAuthority: snapshotLabel.lines[0].freezeAuthority,
    mintAuthority: snapshotLabel.lines[0].mintAuthority, route: snapshotLabel.lines[0].route },
  actions: { version: metadata.headers.get('x-action-version'), chain: metadata.headers.get('x-blockchain-ids'),
    get: 'action', post: next.body.type, openedPath: labelUrl.pathname, pageStatus: html.status },
  liveWallet: lookup(freshWallet), uncapturedLiveMint: lookup(freshMint), uncapturedLiveWallet: lookup(independentWallet),
  attribution: 'Powered by CoinGecko' };
await mkdir(new URL('../docs/', import.meta.url), { recursive: true });
await writeFile(new URL('../docs/runtime-check.json', import.meta.url), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify({ walletSource: freshWallet.source, mintSource: freshMint.source,
  mintMarketSource: freshMint.lines[0].marketSource, mintRoute: freshMint.lines[0].route, examples: receipts.length }));
