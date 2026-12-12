import { USDC, WSOL, parseMint } from './solana.js';

const SCENARIOS = [100, 1000, 5000];
const usdFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usd = value => usdFormat.format(value);
const bounded = value => Math.min(100, Math.max(0, value));
const target = (n, goal) => n === null ? null : Math.round(bounded(n / goal * 100));
const gradeFor = n => n >= 85 ? 'A' : n >= 70 ? 'B' : n >= 55 ? 'C' : n >= 40 ? 'D' : 'F';

export function numeric(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export function provenance(observations) {
  const known = observations.filter(item => item?.at && item?.source);
  const sources = new Set(known.map(item => item.source));
  return {
    source: sources.size > 1 ? 'MIXED' : sources.values().next().value || 'UNAVAILABLE',
    asOf: known.map(item => item.at).sort()[0] || null,
  };
}

function poolSide(pool, mint) {
  const id = 'solana_' + mint;
  const base = pool?.relationships?.base_token?.data?.id;
  const quote = pool?.relationships?.quote_token?.data?.id;
  if (id !== base && id !== quote) return null;
  const side = id === base ? 'base' : 'quote';
  const other = side === 'base' ? quote : base;
  if (!other?.startsWith('solana_')) return null;
  const a = pool.attributes || {};
  const reserve = numeric(a.reserve_in_usd);
  const inputPrice = numeric(a[side + '_token_price_usd']);
  const outputPrice = numeric(a[(side === 'base' ? 'quote' : 'base') + '_token_price_usd']);
  return { pool, mint, side, other: other.slice(7), reserve, inputPrice, outputPrice };
}

// Each leg uses a symmetric reserve proxy, half of the pool's reported USD liquidity.
// A 1% per-leg allowance accounts for fees. Concentrated liquidity may execute differently.
export function modelLeg(input, reserve) {
  if (input == null || !(reserve > 0)) return null;
  const net = input * 0.99;
  const half = reserve / 2;
  return net / (1 + net / half);
}

function finalInput(legs, referencePrice, size) {
  let cash = size;
  let previousPrice = referencePrice;
  for (const [index, leg] of legs.entries()) {
    if (!(leg.inputPrice > 0) || !(previousPrice > 0)) return null;
    cash *= Math.min(1, leg.inputPrice / previousPrice);
    if (index === legs.length - 1) return cash;
    cash = modelLeg(cash, leg.reserve);
    if (cash === null) return null;
    previousPrice = leg.outputPrice;
  }
  return null;
}

function projectedCash(legs, referencePrice, size) {
  return modelLeg(finalInput(legs, referencePrice, size), legs.at(-1)?.reserve);
}

// Test only actual counterpart addresses, independently of token symbols and pool names.
function chooseRoute(mint, pools, bridges, price) {
  const rows = Array.isArray(pools?.value) ? pools.value : null;
  const marketLegs = (rows || []).map(row => poolSide(row, mint)).filter(Boolean);
  const bridgeRows = Array.isArray(bridges?.value) ? bridges.value : null;
  const bridgeLegs = (bridgeRows || []).map(row => poolSide(row, WSOL))
    .filter(leg => leg?.other === USDC);
  const candidates = [];
  let insufficient = false;
  const offer = legs => {
    if (legs.some(leg => leg.reserve === 0)) return;
    if (legs.some(leg => leg.reserve === null || !(leg.inputPrice > 0)) ||
        (legs.length > 1 && !(legs[0].outputPrice > 0))) {
      insufficient = true;
      return;
    }
    const benchmark = projectedCash(legs, price || legs[0].inputPrice, 1000);
    candidates.push({ legs, benchmark });
  };
  for (const leg of marketLegs) {
    if (leg.other === USDC) offer([leg]);
    if (leg.other === WSOL && mint !== USDC) {
      if (bridgeRows === null) insufficient = true;
      for (const bridge of bridgeLegs) offer([leg, bridge]);
    }
  }
  candidates.sort((a, b) => b.benchmark - a.benchmark);
  if (mint === USDC) {
    // USDC already is the settlement asset. Show the deepest observed pool for label factors.
    marketLegs.sort((a, b) => (b.reserve || 0) - (a.reserve || 0));
    return { type: 'DIRECT_USDC', legs: marketLegs.slice(0, 1), usedBridge: false };
  }
  if (candidates.length) {
    const { legs } = candidates[0];
    return { type: 'MODELED', legs, usedBridge: legs.length === 2 };
  }
  const mightUseBridge = marketLegs.some(leg => leg.other === WSOL);
  return { type: rows === null || insufficient ? 'UNKNOWN' : 'NO_ROUTE', legs: [], usedBridge: mightUseBridge };
}

function gradeLabel(line, poolAt, leg) {
  const attributes = leg?.pool.attributes || {};
  const birth = Date.parse(attributes.pool_created_at);
  const referenceTime = Date.parse(poolAt);
  const elapsed = referenceTime - birth;
  line.ageDays = Number.isFinite(elapsed) && elapsed >= 0 ? Math.floor(elapsed / 86400000) : null;
  line.reserve = leg?.reserve ?? null;
  line.volume = numeric(attributes.volume_usd?.h24);
  const flow = attributes.transactions?.h24;
  line.buys = numeric(flow?.[leg?.side === 'quote' ? 'sells' : 'buys']);
  line.sells = numeric(flow?.[leg?.side === 'quote' ? 'buys' : 'sells']);
  const balanceKnown = line.buys !== null && line.sells !== null;
  const trades = balanceKnown ? line.buys + line.sells : null;
  const twoSided = trades ? 200 * Math.min(line.buys, line.sells) / trades * Math.min(trades / 20, 1) : 0;
  const authorityKnown = line.mintAuthority !== 'unknown' && line.freezeAuthority !== 'unknown';
  const authorityPoints = Number(line.mintAuthority === 'revoked') * 40 + Number(line.freezeAuthority === 'revoked') * 60;
  const factors = [
    { label: 'Liquidity depth', percent: target(line.reserve, 250000), explanation: line.reserve === null
      ? 'No usable pool depth was observed.' : usd(line.reserve) + ' sits on both sides of this pool.' },
    { label: 'Pool age', percent: target(line.ageDays, 90), explanation: line.ageDays === null
      ? 'The pool creation date is unavailable.' : 'This pool has been open for ' + line.ageDays + ' days.' },
    { label: '24h volume', percent: target(line.volume, 100000), explanation: line.volume === null
      ? 'The last day of trading volume is unavailable.' : usd(line.volume) + ' traded in this pool in the last day.' },
    { label: 'Buy / sell balance', percent: balanceKnown ? Math.round(twoSided) : null, explanation: balanceKnown
      ? line.buys.toLocaleString('en-US') + ' buys and ' + line.sells.toLocaleString('en-US') + ' sells in the last day.'
      : 'Buy and sell counts are unavailable.' },
    { label: 'Authority safety', percent: authorityKnown ? authorityPoints : null, explanation: line.freezeAuthority === 'active'
      ? 'Issuer can still freeze this token.' : line.mintAuthority === 'active'
        ? 'The issuer can still create more tokens.' : authorityKnown ? 'Minting and freezing powers are both revoked.'
          : 'One or both issuer permissions could not be verified.' },
  ];
  line.factors = factors;
  if (line.route === 'NO_ROUTE') {
    line.score = 0;
    line.grade = 'F';
  } else if (line.route === 'UNKNOWN' || factors.some(factor => factor.percent === null)) {
    line.score = null;
    line.grade = '—';
  } else {
    const weights = [0.35, 0.15, 0.20, 0.15, 0.15];
    line.score = Math.round(factors.reduce((sum, factor, i) => sum + factor.percent * weights[i], 0));
    line.grade = gradeFor(line.score);
  }
}

export function buildLine(holding, mintObs, tokenObs, poolObs, bridgeObs) {
  const { mint, amount, frozenAmount = 0, spendable = amount } = holding;
  const info = parseMint(mintObs?.value);
  const token = tokenObs?.value?.attributes || {};
  const tokenPrice = numeric(token.price_usd);
  const routing = chooseRoute(mint, poolObs, bridgeObs, tokenPrice);
  const leg = routing.legs[0];
  const price = info?.transferRule === 'adjusted' ? null : tokenPrice > 0 ? tokenPrice : leg?.inputPrice || null;
  const chain = provenance([...(holding.observations || []), mintObs]);
  const inputs = { price: tokenObs, pools: poolObs };
  if (routing.usedBridge) inputs.bridge = bridgeObs;
  const market = provenance(Object.values(inputs));
  const marketInputs = Object.fromEntries(Object.entries(inputs).map(([key, obs]) => [
    key, { source: obs?.source || 'UNAVAILABLE', at: obs?.at || null }
  ]));
  const line = {
    mint, symbol: mint === WSOL ? 'SOL' : (token.symbol || (mint === USDC ? 'USDC' : mint.slice(0, 5) + '…')),
    name: mint === WSOL ? 'Solana' : (token.name || (mint === USDC ? 'USD Coin' : 'Unindexed token')),
    amount, spendable, frozenAmount, price, paper: amount === null || price === null ? null : amount * price,
    mintAuthority: info?.mintAuthority || 'unknown', freezeAuthority: info?.freezeAuthority || 'unknown',
    chainSource: chain.source, chainAsOf: chain.asOf, marketSource: market.source, marketAsOf: market.asOf, marketInputs,
    route: routing.type, routePools: routing.legs.map(item => ({ address: item.pool.attributes.address, name: item.pool.attributes.name })),
    warning: [],
  };
  if (line.freezeAuthority === 'active') line.warning.push('Issuer can still freeze this token.');
  if (line.mintAuthority === 'active') line.warning.push('Issuer can still create more tokens.');
  if (frozenAmount > 0) line.warning.push('Frozen token balances are excluded from cash-out.');
  if (info?.transferRule === 'blocked') line.route = 'NO_ROUTE';
  if (['unmodeled', 'adjusted'].includes(info?.transferRule) || (!info && line.route !== 'NO_ROUTE')) line.route = 'UNKNOWN';
  if (info?.transferNote) line.warning.push(info.transferNote);
  const calculate = value => {
    if (value === null) return null;
    if (line.route === 'DIRECT_USDC') return value;
    if (line.route === 'NO_ROUTE') return 0;
    if (line.route === 'UNKNOWN') return null;
    return projectedCash(routing.legs, price, value);
  };
  line.exits = SCENARIOS.map(size => {
    const cash = calculate(size);
    return { size, cash, impactPct: cash === null ? null : 100 * (1 - cash / size) };
  });
  line.cash = amount === null ? null : spendable === 0 || line.route === 'NO_ROUTE' ? 0
    : calculate(price === null ? null : spendable * price);
  if (line.route === 'MODELED' && line.cash > 0 && amount !== null) {
    const last = routing.legs.at(-1);
    line.settlement = {
      pool: last.pool.attributes.address, inputMint: last.mint, reserveUsd: last.reserve,
      inputUsd: finalInput(routing.legs, price, spendable * price), shared: false,
    };
  }
  if (info?.transferNote) line.routeExplanation = info.transferNote;
  else if (line.route === 'DIRECT_USDC') line.routeExplanation = 'Already held in USDC. No swap is modeled.';
  else if (line.route === 'NO_ROUTE') line.routeExplanation = 'No eligible USDC exit appeared in the indexed top pools.';
  else if (line.route === 'UNKNOWN') line.routeExplanation = 'A pool, price, or on-chain transfer check was unavailable.';
  else line.routeExplanation = routing.usedBridge
    ? 'Estimated through two pools, first to SOL and then to USDC.'
    : 'Estimated through one pool paired with USDC.';
  gradeLabel(line, poolObs?.at, leg);
  if (line.route === 'MODELED' && line.sells === 0) {
    line.warning.push('No sells were observed in this pool in the last 24 hours.');
  }
  return line;
}

// Different long-tail holdings and native SOL can draw from the very same final pool.
// Settle this combined size once before attributing cash back to each line.
export function settleWallet(lines) {
  const groups = new Map();
  for (const line of lines) {
    const leg = line.settlement;
    if (!leg?.pool || !(leg.inputUsd > 0)) continue;
    const key = leg.inputMint + '/' + leg.pool;
    const members = groups.get(key) || [];
    members.push(line);
    groups.set(key, members);
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const input = members.reduce((sum, item) => sum + item.settlement.inputUsd, 0);
    const reserve = Math.min(...members.map(item => item.settlement.reserveUsd));
    const proceeds = modelLeg(input, reserve);
    for (const item of members) {
      item.cash = proceeds * (item.settlement.inputUsd / input);
      item.settlement.shared = true;
    }
  }
}

export function totals(lines, completeInventory) {
  const unknownCount = lines.filter(line => line.paper === null || line.cash === null).length;
  const available = key => lines.some(line => line[key] !== null) || (!lines.length && completeInventory);
  const sum = key => available(key) ? lines.reduce((value, line) => value + (line[key] || 0), 0) : null;
  const paper = sum('paper');
  const cash = sum('cash');
  const comparable = !lines.some(line => line.paper !== null && line.cash === null || line.paper === null && line.cash > 0);
  const gap = paper === null || cash === null || !comparable ? null : Math.max(0, paper - cash);
  return { paper, cash, gap, unknownCount, partial: !completeInventory || unknownCount > 0 };
}
