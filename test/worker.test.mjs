import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handle } from '../worker/app.js';
import { scan } from '../worker/scan.js';
import { buildLine, modelLeg, totals } from '../worker/model.js';
import { isAddress, parseMint, aggregateWallet, SPL, TOKEN_2022, SYSTEM, USDC, WSOL } from '../worker/solana.js';

// Deterministic test fixtures only. Distribution snapshots come exclusively from scripts/capture.mjs.
const OWNER = '4kg8oh3jdNtn7j2wcS7TrUua31AgbLzDVkBZgTAe44aF';
const MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const OTHER = '11111111111111111111111111111112';
const AT = '2026-01-10T09:00:00.000Z';
const capture = value => ({ at: AT, value });
const observation = value => ({ at: AT, source: 'VERIFIED_SNAPSHOT', value });
const result = value => ({ context: { slot: 123 }, value });
const json = value => Response.json(value);
const neverFetch = () => { throw new Error('Test attempted unexpected network access'); };

function mintAccount(issuer = null, freeze = null, program = SPL, extensions = []) {
  return { owner: program, data: { parsed: { type: 'mint', info: {
    decimals: 6, isInitialized: true, mintAuthority: issuer, freezeAuthority: freeze, extensions,
  } } } };
}

function tokenAccount(mint, amount, program = SPL, frozen = false) {
  return { account: { owner: program, data: { parsed: { type: 'account', info: {
    owner: OWNER, mint, state: frozen ? 'frozen' : 'initialized',
    tokenAmount: { amount: String(amount), decimals: 6 },
  } } } } };
}

const token = (mint, price) => ({ id: 'solana_' + mint, type: 'token', attributes: { address: mint, price_usd: price, symbol: 'TEST', name: 'Test asset' } });
function pool(base, quote, reserve = 250000, options = {}) {
  return {
    attributes: {
      address: options.address || OTHER, name: 'Index fixture pool', reserve_in_usd: String(reserve),
      base_token_price_usd: '1', quote_token_price_usd: '1', pool_created_at: '2025-01-01T00:00:00Z',
      transactions: { h24: { buys: 100, sells: 100 } }, volume_usd: { h24: '100000' }, ...options,
    },
    relationships: { base_token: { data: { id: 'solana_' + base } }, quote_token: { data: { id: 'solana_' + quote } } },
  };
}

function snapshot() {
  return {
    examples: [{ kind: 'wallet', address: OWNER, name: 'Test owner' }],
    wallets: { [OWNER]: {
      balance: capture(result(0)), spl: capture(result([tokenAccount(MINT, 1000000000), tokenAccount(MINT, 250000000, SPL, true)])),
      token2022: capture(result([tokenAccount(USDC, 500000000, TOKEN_2022)])),
    } },
    mints: { [MINT]: capture(mintAccount()), [WSOL]: capture(mintAccount()), [USDC]: capture(mintAccount(OWNER, OWNER, TOKEN_2022)) },
    tokens: Object.fromEntries([MINT, WSOL, USDC].map(key => [key, capture(token(key, '1'))])),
    pools: { [MINT]: capture([pool(MINT, WSOL)]), [WSOL]: capture([pool(WSOL, USDC)]), [USDC]: capture([pool(WSOL, USDC)]) },
  };
}

function line({ mint = MINT, price = '1', mintInfo = mintAccount(), pools = [pool(MINT, USDC)], bridge = [], amount = 1000 } = {}) {
  return buildLine({ mint, amount }, mintInfo ? observation(mintInfo) : null, observation(token(mint, price)),
    pools === null ? null : observation(pools), bridge === null ? null : observation(bridge));
}

test('address validation enforces the decoded 32-byte length and the base58 alphabet', () => {
  for (const ok of [OWNER, MINT, OTHER, SYSTEM, USDC, WSOL, SPL, TOKEN_2022]) assert.equal(isAddress(ok), true, ok);
  for (const bad of [null, '', '1'.repeat(31), '1'.repeat(33), 'z'.repeat(44), 'O'.repeat(44)]) assert.equal(isAddress(bad), false);
});

test('mint authority tri-state checks both issuer powers and verifies the owning program', () => {
  const mint = mintAccount(null, OWNER, TOKEN_2022);
  assert.equal(parseMint(mint).mintAuthority, 'revoked');
  assert.equal(parseMint(mint).freezeAuthority, 'active');
  delete mint.data.parsed.info.mintAuthority;
  assert.equal(parseMint(mint).mintAuthority, 'unknown');
  assert.equal(parseMint({ ...mint, owner: SYSTEM }), null);
  assert.equal(parseMint({ owner: SPL, data: { parsed: { type: 'account' } } }), null);
});

test('binary SPL mints read COption fields while unparsed Token-2022 extensions withhold a cash estimate', () => {
  const raw = Buffer.alloc(82);
  raw[45] = 1;
  raw[44] = 9;
  raw.writeUInt32LE(1, 46);
  const info = parseMint({ owner: SPL, data: [raw.toString('base64'), 'base64'] });
  assert.equal(info.decimals, 9);
  assert.equal(info.mintAuthority, 'revoked');
  assert.equal(info.freezeAuthority, 'active');
  const extended = Buffer.alloc(175);
  raw.copy(extended);
  extended[165] = 1;
  assert.equal(parseMint({ owner: TOKEN_2022, data: [extended.toString('base64'), 'base64'] }).transferRule, 'unmodeled');
});

test('wallet aggregates duplicate accounts and splits out frozen units using exact base-unit arithmetic', () => {
  const balances = {
    balance: observation(result(1500000000)),
    spl: observation(result([tokenAccount(MINT, 1000011), tokenAccount(MINT, 1000022, SPL, true)])),
    token2022: observation(result([tokenAccount(USDC, 3000000, TOKEN_2022)])),
  };
  const { holdings, problems } = aggregateWallet(OWNER, balances);
  assert.equal(holdings.length, 3);
  assert.deepEqual(problems, []);
  assert.equal(holdings.find(h => h.mint === WSOL).amount, 1.5);
  assert.equal(holdings.find(h => h.mint === MINT).amount, 2.000033);
  assert.equal(holdings.find(h => h.mint === MINT).spendable, 1.000011);
  assert.equal(holdings.find(h => h.mint === MINT).frozenAmount, 1.000022);
});

test('cash curve keeps value below paper and deeper reserves reduce the modeled loss', () => {
  assert.equal(modelLeg(0, 1000), 0);
  assert.equal(modelLeg(100, 0), null);
  assert.ok(Math.abs(modelLeg(1000, 2000) - 990000 / 1990) < 1e-10);
  assert.ok(modelLeg(2000, 10000) < 2 * modelLeg(1000, 10000));
  assert.ok(modelLeg(1000, 10000) < modelLeg(1000, 100000));
  assert.ok(modelLeg(1000, 100000) < 1000);
});

test('two-hop exit requires an observed SOL / USDC bridge and discounts both pools', () => {
  const pools = [pool(MINT, WSOL)];
  const yes = line({ pools, bridge: [pool(WSOL, USDC, 500000)] });
  assert.equal(yes.route, 'MODELED');
  assert.equal(yes.routePools.length, 2);
  assert.equal(yes.cash, modelLeg(modelLeg(1000, 250000), 500000));
  assert.equal(line({ pools, bridge: [] }).route, 'NO_ROUTE');
  assert.equal(line({ pools, bridge: null }).route, 'UNKNOWN');
});

test('pool routing checks pair addresses, both token orientations and relative execution price', () => {
  const fake = pool(MINT, OTHER, 1000000000, { name: 'TEST / USDC' });
  const reverse = pool(USDC, MINT, 800000, {
    quote_token_price_usd: '0.75', transactions: { h24: { buys: 70, sells: 10 } },
  });
  const row = line({ pools: [fake, reverse] });
  assert.equal(row.cash, modelLeg(750, 800000));
  assert.equal(row.buys, 10);
  assert.equal(row.sells, 70);
  assert.equal(line({ pools: [fake] }).route, 'NO_ROUTE');
});

test('ranks eligible routes by modeled $1,000 proceeds and can use an observed pool-side price', () => {
  const thin = pool(MINT, USDC, 100);
  const better = pool(MINT, WSOL, 500000);
  const row = line({ price: null, pools: [thin, better], bridge: [pool(WSOL, USDC, 500000)] });
  assert.equal(row.routePools.length, 2);
  assert.equal(row.price, 1);
  assert.equal(row.paper, 1000);
});

test('FDA grading has the published five factors, data-relative pool age and explicit unknowns', () => {
  const strong = line();
  assert.equal(strong.score, 100);
  assert.equal(strong.grade, 'A');
  assert.equal(strong.factors.length, 5);
  assert.equal(strong.ageDays, 374);
  assert.deepEqual(strong.exits.map(item => item.size), [100, 1000, 5000]);
  assert.ok(strong.exits[2].impactPct > strong.exits[0].impactPct);
  const incomplete = line({ pools: [pool(MINT, USDC, 250000, { volume_usd: {} })] });
  assert.equal(incomplete.grade, '—');
  assert.equal(incomplete.factors.find(factor => factor.label === '24h volume').percent, null);
  assert.equal(line({ pools: [] }).grade, 'F');
  assert.equal(line({ pools: null }).cash, null);
});

test('known freeze permissions warn without treating every balance as currently frozen', () => {
  const row = line({ mintInfo: mintAccount(OWNER, OWNER) });
  assert.equal(row.freezeAuthority, 'active');
  assert.ok(row.warning.includes('Issuer can still freeze this token.'));
  assert.ok(row.cash > 0);
  assert.equal(row.factors[4].percent, 0);
  const part = buildLine({ mint: USDC, amount: 5, spendable: 3, frozenAmount: 2 },
    observation(mintAccount(OWNER, OWNER)), observation(token(USDC, 0.98)), observation([]), null);
  assert.equal(part.paper, 4.9);
  assert.equal(part.cash, 2.94);
  assert.equal(part.route, 'DIRECT_USDC');
});

test('Token-2022 nontransferable and fee-bearing mints do not receive ordinary swap estimates', () => {
  const restricted = list => mintAccount(null, null, TOKEN_2022, list);
  assert.equal(line({ mintInfo: restricted([{ extension: 'nonTransferable' }]) }).cash, 0);
  assert.equal(line({ mintInfo: restricted([{ extension: 'pausableConfig', state: { paused: true } }]) }).route, 'NO_ROUTE');
  const unknownFee = restricted([{ extension: 'transferFeeConfig', state: {} }]);
  assert.equal(line({ mintInfo: unknownFee }).cash, null);
  assert.equal(line({ mintInfo: restricted([{ extension: 'scaledUiAmountConfig' }]) }).paper, null);
  assert.equal(line({ mintInfo: null }).cash, null);
});

test('missing valuations are skipped as unknown; the receipt never calls an unpriced asset worthless', () => {
  assert.deepEqual(totals([], true), { paper: 0, cash: 0, gap: 0, unknownCount: 0, partial: false });
  assert.equal(totals([], false).paper, null);
  const amounts = totals([{ paper: 200, cash: 180 }, { paper: 50, cash: null }], true);
  assert.deepEqual(amounts, { paper: 250, cash: 180, gap: null, unknownCount: 1, partial: true });
  assert.deepEqual(totals([{ paper: null, cash: 0 }], true), { paper: null, cash: 0, gap: null, unknownCount: 1, partial: true });
});

test('snapshot wallet replay is offline, address-specific and retains the actual observation time', async () => {
  const data = snapshot();
  const report = await scan(OWNER, { snapshot: data, snapshotOnly: true, transport: neverFetch });
  assert.equal(report.source, 'VERIFIED_SNAPSHOT');
  assert.equal(report.asOf, AT);
  assert.equal(report.paper, 1750);
  assert.equal(report.lines[0].frozenAmount, 250);
  assert.equal(report.cash, 500 + modelLeg(modelLeg(1000, 250000), 250000));
  assert.equal(report.partial, false);
  await assert.rejects(scan(OTHER, { snapshot: data, snapshotOnly: true, transport: neverFetch }), { status: 404 });
});

test('wallet cash reuses a shared WSOL exit pool once, even when native SOL and separate tokens arrive together', async () => {
  const data = snapshot();
  data.wallets[OWNER].balance = capture(result(1000 * 1e9));
  data.pools[WSOL] = capture([pool(WSOL, USDC, 1000)]);
  const report = await scan(OWNER, { snapshot: data, snapshotOnly: true, transport: neverFetch });
  const directSOL = report.lines.find(item => item.mint === WSOL);
  const viaSOL = report.lines.find(item => item.mint === MINT);
  const first = modelLeg(1000, 250000);
  const shared = modelLeg(first + 1000, 1000);
  assert.equal(directSOL.settlement.shared, true);
  assert.equal(viaSOL.settlement.shared, true);
  assert.ok(Math.abs(report.cash - (500 + shared)) < 1e-10);
  assert.ok(Math.abs(directSOL.cash - shared * 1000 / (first + 1000)) < 1e-10);
  assert.ok(directSOL.cash < directSOL.exits[1].cash);
  assert.equal(viaSOL.exits[1].cash, modelLeg(first, 1000));
});

test('HTTP 429 fallbacks match the exact requested wallet and mint, exposing 429 and original UTC', async () => {
  const throttled = () => new Response(null, { status: 429 });
  const report = await scan(OWNER, { snapshot: snapshot(), transport: throttled });
  assert.equal(report.source, 'VERIFIED_SNAPSHOT');
  assert.equal(report.lines.length, 2);
  assert.ok(report.notes.some(n => n.includes('HTTP 429')));
  assert.equal(report.lines[0].marketAsOf, AT);
  await assert.rejects(scan(OTHER, { snapshot: snapshot(), transport: throttled }), { status: 503 });
});

test('single mint scenarios have no quantity, holdings or supposed wallet total', async () => {
  const report = await scan(MINT, { snapshot: snapshot(), snapshotOnly: true, transport: neverFetch });
  assert.equal(report.kind, 'mint');
  assert.equal(report.paper, null);
  assert.equal(report.lines[0].amount, null);
  assert.equal(report.lines[0].cash, null);
  assert.ok(report.lines[0].exits[1].cash > 0);
});

test('live wallet supports zero-SOL token owners, both SPL programs, batch metadata and mixed provenance', async () => {
  const data = snapshot(), methods = [], programs = [];
  const transport = async (url, init) => {
    if (init.method === 'POST') {
      const { method, params } = JSON.parse(init.body);
      methods.push(method);
      if (method === 'getMultipleAccounts') return json({ result: result(params[0].map(key => data.mints[key]?.value || null)) });
      if (method === 'getBalance') return json({ result: result(0) });
      programs.push(params[1].programId);
      return json({ result: data.wallets[OWNER][params[1].programId === SPL ? 'spl' : 'token2022'].value });
    }
    if (url.includes('/multi/')) return json({ data: Object.values(data.tokens).map(entry => entry.value) });
    return new Response(null, { status: 429 });
  };
  const report = await scan(OWNER, { snapshot: data, transport });
  assert.equal(report.source, 'MIXED');
  assert.equal(report.lines.length, 2);
  assert.equal(report.lines[0].chainSource, 'LIVE');
  assert.equal(report.lines[0].marketSource, 'MIXED');
  assert.equal(report.lines[0].marketAsOf, AT);
  assert.deepEqual(programs.sort(), [SPL, TOKEN_2022].sort());
  for (const check of ['balance', 'spl', 'token2022']) {
    assert.equal(report.inventorySources[check].source, 'LIVE');
    assert.equal(report.inventorySources[check].slot, 123);
    assert.ok(Date.parse(report.inventorySources[check].at) > 0);
  }
  assert.equal(methods.filter(name => name === 'getMultipleAccounts').length, 2);
  assert.ok(methods.includes('getBalance'));
});

test('a successful empty pool list stays distinct from an unobserved market', async () => {
  const data = snapshot();
  delete data.pools[MINT];
  const transport = async (url, init) => {
    if (init.method === 'POST') return json({ result: result([mintAccount()]) });
    if (url.includes('/multi/')) return json({ data: [token(MINT, 1)] });
    if (url.includes(WSOL)) return json({ data: [] });
    return new Response(null, { status: 429 });
  };
  const unknown = await scan(MINT, { snapshot: data, transport });
  assert.equal(unknown.lines[0].route, 'UNKNOWN');
  assert.equal(unknown.lines[0].exits[0].cash, null);
  const noPool = await scan(MINT, { snapshot: data, transport: (url, init) =>
    !init.method && url.includes('/pools') ? json({ data: [] }) : transport(url, init) });
  assert.equal(noPool.source, 'LIVE');
  assert.equal(noPool.lines[0].route, 'NO_ROUTE');
  assert.equal(noPool.lines[0].exits[0].cash, 0);
});

test('fresh market lookup uses public endpoints by default and keeps optional Pro/Demo keys in request headers only', async () => {
  const data = snapshot();
  for (const [plan, hostname] of [[null, 'api.geckoterminal.com'], ['pro', 'pro-api.coingecko.com'], ['demo', 'api.coingecko.com']]) {
    const ephemeral = crypto.randomUUID();
    const urls = [];
    const env = plan ? { COINGECKO_API_KEY: ephemeral, COINGECKO_API_PLAN: plan } : {};
    const transport = async (url, init) => {
      const endpoint = new URL(url);
      assert.equal(init.redirect, 'manual');
      if (init.method === 'POST') {
        assert.equal(endpoint.hostname, 'api.mainnet.solana.com');
        assert.ok(!JSON.stringify(init).includes(ephemeral));
        return json({ result: result([mintAccount()]) });
      }
      assert.equal(endpoint.hostname, hostname);
      assert.ok(!url.includes(ephemeral));
      if (plan) assert.ok(init.headers['x-cg-' + plan + '-api-key'] === ephemeral);
      else assert.ok(!Object.keys(init.headers).some(name => name.includes('api-key')));
      urls.push(endpoint.pathname);
      return endpoint.pathname.includes('/multi/') ? json({ data: [token(MINT, 1)] }) : json({ data: [] });
    };
    const report = await scan(MINT, { snapshot: data, env, transport });
    assert.equal(report.source, 'LIVE');
    assert.ok(urls.some(path => path.endsWith('/networks/solana/tokens/multi/' + MINT)));
    assert.ok(urls.some(path => path.endsWith('/networks/solana/tokens/' + MINT + '/pools')));
    assert.ok(!JSON.stringify(report).includes(ephemeral));
  }
});

test('the public RPC failover covers all wallet inventory calls; custom endpoints remain exclusive', async () => {
  const data = snapshot(), attempts = [];
  const transport = async (url, init) => {
    const host = new URL(url).hostname;
    if (init.method !== 'POST') return json({ data: [] });
    const { method, params } = JSON.parse(init.body);
    attempts.push([host, method]);
    if (host !== 'docs-demo.solana-mainnet.quiknode.pro') return new Response(null, { status: 403 });
    if (method === 'getMultipleAccounts') return json({ result: result(params[0].map(a => data.mints[a]?.value ?? null)) });
    if (method === 'getBalance') return json({ result: result(1e9) });
    return json({ result: result([]) });
  };
  const report = await scan(OTHER, { snapshot: data, transport });
  assert.equal(report.kind, 'wallet');
  assert.equal(attempts.filter(([host]) => host === 'api.mainnet.solana.com').length, 1);
  assert.ok(report.notes.some(note => note.includes('HTTP 403')));
  for (const item of Object.values(report.inventorySources)) {
    assert.equal(item.source, 'LIVE');
    assert.equal(item.provider, 'Quicknode public demo');
  }
  attempts.length = 0;
  await assert.rejects(scan(OTHER, { snapshot: data, env: { SOLANA_RPC_URL: 'https://configured.example/' }, transport }), { status: 503 });
  assert.deepEqual(attempts.map(([host]) => host), ['configured.example']);
});

test('captured program-owned wallets exclude program-controlled lamports while retaining their tokens', async () => {
  const data = snapshot();
  data.wallets[OWNER].account = capture({ owner: OTHER, data: ['', 'base64'] });
  data.wallets[OWNER].balance = capture(result(1e9));
  const report = await scan(OWNER, { snapshot: data, snapshotOnly: true, transport: neverFetch });
  assert.equal(report.lines.length, 2);
  assert.ok(!report.lines.some(line => line.mint === WSOL));
  assert.ok(report.notes.some(note => note.includes('controlled by a program')));
});

test('large wallet still lists every nonzero holding and labels the live pool coverage limit', async () => {
  const assets = [...'23456789ABCDEFGHJKLMNPQR'].map(ch => '1'.repeat(31) + ch);
  assert.ok(assets.every(isAddress));
  const queried = [];
  const transport = async (url, init) => {
    if (init.method === 'POST') {
      const { method, params } = JSON.parse(init.body);
      if (method === 'getMultipleAccounts') return json({ result: result(params[0].map(a => a === OWNER ? null : mintAccount())) });
      if (method === 'getBalance') return json({ result: result(0) });
      return json({ result: result(params[1].programId === SPL ? assets.map(mint => tokenAccount(mint, 1000000)) : []) });
    }
    if (url.includes('/multi/')) return json({ data: assets.map((mint, i) => token(mint, i + 1)) });
    const mint = url.split('/').at(-2);
    queried.push(mint);
    return json({ data: mint === WSOL ? [pool(WSOL, USDC)] : [pool(mint, USDC)] });
  };
  const report = await scan(OWNER, { snapshot: { mints: {}, wallets: {}, pools: {}, tokens: {} }, transport });
  assert.equal(report.lines.length, assets.length);
  assert.equal(queried.length, 20);
  assert.ok(queried.includes(assets.at(-1)));
  assert.ok(!queried.includes(assets[0]));
  assert.ok(report.unknownCount > 0 && report.partial);
  assert.ok(report.notes.some(note => note.includes('20 live pool lists')));
});

test('an incomplete unknown wallet with missing RPC data is never rendered as a zero-dollar empty wallet', async () => {
  const data = snapshot();
  const transport = async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === 'getMultipleAccounts') return json({ result: result([null]) });
    if (method === 'getTokenAccountsByOwner' && params[1].programId === SPL) return json({ result: result([]) });
    return new Response(null, { status: 429 });
  };
  const report = await scan(OTHER, { snapshot: data, transport });
  assert.equal(report.partial, true);
  assert.equal(report.paper, null);
  assert.equal(report.cash, null);
});

test('Actions discovery maps path segments, exposes mainnet version headers and needs no signing', async () => {
  const data = snapshot(), origin = 'https://app.example';
  const get = (path, init) => handle(new Request(origin + path, init), {}, data, neverFetch);
  const manifest = await get('/actions.json');
  assert.equal(manifest.headers.get('access-control-allow-origin'), '*');
  assert.ok((await manifest.json()).rules.some(rule => rule.pathPattern === '/label/*' && rule.apiPath === '/api/actions/nutrition/*'));
  const preflight = await get('/api/actions/nutrition', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('x-action-version'), '2.4');
  assert.equal(preflight.headers.get('x-blockchain-ids'), 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
  assert.match(preflight.headers.get('access-control-allow-headers'), /X-Accept-Blockchain-Ids/);
  const response = await get('/api/actions/nutrition/' + MINT + '?mode=snapshot');
  const card = await response.json();
  assert.equal(response.status, 200);
  assert.equal(card.links.actions[0].type, 'external-link');
  assert.equal(new URL(card.icon).origin, origin);
  assert.match(card.description, /Powered by CoinGecko/);
  assert.match(card.description, /VERIFIED_SNAPSHOT/);
  const next = await handle(new Request(card.links.actions[0].href, { method: 'POST', body: JSON.stringify({ account: OWNER }) }), {}, data, neverFetch);
  assert.deepEqual(await next.json(), { type: 'external-link', externalLink: origin + '/label/' + MINT + '?mode=snapshot' });
});

test('invalid Action parameters and methods return ActionError JSON with CORS', async () => {
  const request = (url, init) => handle(new Request('https://app.example' + url, init), {}, snapshot(), neverFetch);
  const invalid = await request('/api/actions/nutrition?mint=x');
  assert.equal(invalid.status, 400);
  assert.equal(invalid.headers.get('access-control-allow-origin'), '*');
  assert.ok((await invalid.json()).message);
  const badBody = await request('/api/actions/nutrition?mint=' + MINT, { method: 'POST', body: 'invalid' });
  assert.equal(badBody.status, 400);
  const wallet = await request('/api/actions/nutrition?mint=' + OWNER + '&mode=snapshot');
  assert.equal(wallet.status, 422);
  const method = await request('/api/actions/nutrition?mint=' + MINT, { method: 'DELETE' });
  assert.equal(method.status, 405);
});

test('API validation, examples and HTML label routes use the packaged assets', async () => {
  const data = snapshot();
  const env = { ASSETS: { fetch: request => new Response(new URL(request.url).pathname) } };
  const read = path => handle(new Request('https://app.example' + path), env, data, neverFetch);
  assert.deepEqual((await (await read('/api/examples')).json()).examples, data.examples);
  assert.equal((await read('/api/scan?address=bad')).status, 400);
  assert.equal((await read('/api/scan?address=' + MINT + '&mode=other')).status, 400);
  assert.equal(await (await read('/label/' + MINT)).text(), '/');
});

test('all three packaged mainnet receipts reproduce the captured account amounts through the public scan handler', async () => {
  const data = JSON.parse(await readFile(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
  assert.equal(data.examples.length, 3);
  assert.equal(data.network, 'solana-mainnet-beta');
  for (const { address } of data.examples) {
    const raw = data.wallets[address];
    const expected = new Map();
    const native = raw.balance.value.value;
    if (native > 0 && (!raw.account?.value || raw.account.value.owner === SYSTEM)) expected.set(WSOL, native / 1e9);
    for (const obs of [raw.spl, raw.token2022]) {
      for (const { account } of obs.value.value) {
        const { mint, tokenAmount } = account.data.parsed.info;
        if (BigInt(tokenAmount.amount) === 0n) continue;
        expected.set(mint, (expected.get(mint) || 0) + Number(tokenAmount.amount) / 10 ** tokenAmount.decimals);
      }
    }
    const response = await handle(new Request('https://app.example/api/scan?mode=snapshot&address=' + address), {}, data, neverFetch);
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.equal(report.source, 'VERIFIED_SNAPSHOT');
    assert.equal(report.kind, 'wallet');
    assert.equal(report.lines.length, expected.size);
    assert.ok(Date.parse(report.asOf) <= Date.parse(data.completedAt));
    for (const row of report.lines) {
      assert.ok(Math.abs(row.amount - expected.get(row.mint)) <= Math.max(1e-10, Math.abs(row.amount) * 1e-12));
      assert.ok(row.paper === null || row.cash === null || row.cash <= row.paper + 1e-8);
      assert.equal(row.chainSource, 'VERIFIED_SNAPSHOT');
      assert.equal(row.marketSource, 'VERIFIED_SNAPSHOT');
      assert.ok(row.mintAuthority !== 'unknown' && row.freezeAuthority !== 'unknown');
    }
  }
});
