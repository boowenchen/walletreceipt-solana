import { WSOL, USDC, SYSTEM, isAddress, isTokenAccount, parseMint, aggregateWallet, unparsedAccountMints } from './solana.js';
import { buildLine, provenance, settleWallet, totals } from './model.js';
import { LIVE_MINT_LIMIT, LIVE_POOL_LIMIT, ScanError, createReader } from './sources.js';

export async function scan(address, { snapshot, env = {}, transport = fetch, snapshotOnly = false, mintOnly = false }) {
  if (!isAddress(address)) throw new ScanError(400, 'Enter a valid 32-byte Solana wallet or token mint address.');
  const reader = createReader(snapshot, env, transport, snapshotOnly);
  const { notes } = reader;
  const addressObs = (await reader.manyAccounts([address])).get(address);
  const savedWallet = Object.hasOwn(snapshot.wallets, address);
  if (!addressObs && !savedWallet) {
    throw new ScanError(snapshotOnly ? 404 : 503, snapshotOnly
      ? 'This address has no verified snapshot. Try a live scan.'
      : 'Solana RPC could not identify this address. Try again.');
  }
  const account = addressObs?.value;
  const isMint = Boolean(parseMint(account));
  if (!isMint && (mintOnly || isTokenAccount(account) && account?.data?.parsed?.type !== 'multisig')) {
    throw new ScanError(422, 'Enter the token mint address, rather than a token account or wallet.');
  }
  if (account?.executable) throw new ScanError(422, 'This is an executable program. Enter a wallet or token mint.');
  let holdings;
  let inventoryObs = [];
  let inventorySources;
  let inventoryComplete = true;
  let decodedMints = new Map();
  if (isMint) {
    holdings = [{ mint: address, amount: null, observations: [] }];
  } else {
    const inventory = await reader.wallet(address);
    inventoryObs = Object.values(inventory);
    inventorySources = Object.fromEntries(Object.entries(inventory).map(([key, obs]) => [key, {
      source: obs?.source || 'UNAVAILABLE', at: obs?.at || null, slot: obs?.value?.context?.slot ?? null,
      provider: obs?.value?.rpcProvider || (obs?.source === 'VERIFIED_SNAPSHOT' ? 'Solana public RPC' : null),
    }]));
    if (!inventoryObs.some(Boolean)) throw new ScanError(503, 'Wallet balances are unavailable. Try a fresh scan.');
    const spendableNative = !account || account.owner === SYSTEM;
    const rawMints = unparsedAccountMints(inventory);
    if (rawMints.length) decodedMints = await reader.manyAccounts(rawMints);
    const decimals = new Map([...decodedMints].map(([mint, obs]) => [mint, parseMint(obs?.value)?.decimals]));
    const aggregated = aggregateWallet(address, inventory, spendableNative, decimals);
    holdings = aggregated.holdings;
    aggregated.problems.forEach(note => notes.add(note));
    inventoryComplete = inventoryObs.every(Boolean) && aggregated.problems.length === 0;
    if (!inventoryComplete) notes.add('Available balances are shown as a subtotal.');
  }
  const heldMints = holdings.map(item => item.mint);
  const needsBridge = heldMints.some(mint => mint !== USDC && mint !== WSOL);
  const marketMints = needsBridge ? [...new Set([WSOL, ...heldMints])] : heldMints;
  const [mints, tokenData] = await Promise.all([
    isMint ? Promise.resolve(new Map([[address, addressObs]])) : reader.manyAccounts(heldMints.filter(mint => !decodedMints.has(mint))),
    reader.tokens(heldMints),
  ]);
  for (const [mint, obs] of decodedMints) mints.set(mint, obs);
  const rank = holding => (Number(tokenData.get(holding.mint)?.value?.attributes?.price_usd) || 0) * (holding.amount ?? 1);
  const priorities = [...holdings].sort((a, b) => rank(b) - rank(a)).map(holding => holding.mint);
  if (needsBridge) priorities.unshift(WSOL);
  const poolData = await reader.pools(marketMints, [...new Set(priorities)]);
  if (!snapshotOnly && (heldMints.length > LIVE_MINT_LIMIT || marketMints.length > LIVE_POOL_LIMIT)) {
    notes.add('This scan checks up to ' + LIVE_MINT_LIMIT + ' live mint records and ' + LIVE_POOL_LIMIT +
      ' live pool lists, prioritizing priced holdings. Other holdings use available snapshots or show unknown.');
  }
  const bridge = poolData.get(WSOL);
  const lines = holdings.map(item => buildLine(item, mints.get(item.mint), tokenData.get(item.mint), poolData.get(item.mint), bridge))
    .sort((a, b) => (b.paper ?? -1) - (a.paper ?? -1));
  if (!isMint) settleWallet(lines);
  const lineSources = lines.flatMap(line => [
    { at: line.chainAsOf, source: line.chainSource }, { at: line.marketAsOf, source: line.marketSource },
  ]);
  const data = provenance([addressObs, ...inventoryObs, ...lineSources]);
  if (data.source === 'MIXED') notes.add('Live readings and verified snapshots have different observation times.');
  if (lines.some(line => line.mintAuthority === 'unknown' || line.freezeAuthority === 'unknown')) {
    notes.add('Issuer permissions could not be read for one or more mints.');
  }
  const amounts = isMint
    ? { paper: null, cash: null, gap: null, partial: lines[0].grade === '—', unknownCount: lines[0].route === 'UNKNOWN' ? 1 : 0 }
    : totals(lines, inventoryComplete);
  if (amounts.unknownCount) notes.add('Unavailable prices or estimates are excluded from the affected totals.');
  return {
    address, kind: isMint ? 'mint' : 'wallet', ...(isMint && { symbol: lines[0].symbol }),
    ...data, ...amounts, ...(inventorySources && { inventorySources }), lines, notes: [...notes], attribution: 'Powered by CoinGecko',
  };
}
