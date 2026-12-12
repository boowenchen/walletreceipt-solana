export const SPL = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL = 'So11111111111111111111111111111111111111112';
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const SYSTEM = '11111111111111111111111111111111';
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function isAddress(address) {
  if (typeof address !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address)) return false;
  let n = 0n;
  for (const ch of address) n = n * 58n + BigInt(BASE58.indexOf(ch));
  const bytes = n === 0n ? 0 : Math.ceil(n.toString(16).length / 2);
  return bytes + address.match(/^1*/)[0].length === 32;
}

export function isTokenAccount(account) {
  return account?.owner === SPL || account?.owner === TOKEN_2022;
}

function decodeRaw(account) {
  if (!Array.isArray(account?.data) || account.data[1] !== 'base64') return null;
  try { return Uint8Array.from(atob(account.data[0]), char => char.charCodeAt(0)); }
  catch { return null; }
}

function encodeAddress(bytes) {
  let leading = 0;
  let n = 0n;
  for (const byte of bytes) {
    if (n === 0n && byte === 0) leading++;
    n = n * 256n + BigInt(byte);
  }
  let out = '';
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  return '1'.repeat(leading) + out;
}

function binaryMint(account) {
  const bytes = decodeRaw(account);
  if (!bytes || (bytes.length !== 82 && !(account.owner === TOKEN_2022 && bytes.length > 165 && bytes[165] === 1)) ||
      bytes[45] !== 1) return null;
  const view = new DataView(bytes.buffer);
  const permission = offset => {
    const flag = view.getUint32(offset, true);
    return flag === 0 ? 'revoked' : flag === 1 ? 'active' : 'unknown';
  };
  const extended = bytes.length > 82;
  return {
    mintAuthority: permission(0), freezeAuthority: permission(46), decimals: bytes[44], program: account.owner,
    transferRule: extended ? 'unmodeled' : 'standard',
    transferNote: extended ? 'The RPC returned unparsed Token-2022 extensions; proceeds are unknown.' : '',
  };
}

function binaryAccount(account, knownDecimals) {
  const bytes = decodeRaw(account);
  if (!bytes || (bytes.length !== 165 && !(account.owner === TOKEN_2022 && bytes.length > 165 && bytes[165] === 2))) return null;
  const mint = encodeAddress(bytes.subarray(0, 32));
  const decimals = knownDecimals?.get(mint);
  if (decimals == null) return null;
  return {
    mint, owner: encodeAddress(bytes.subarray(32, 64)), state: ['', 'initialized', 'frozen'][bytes[108]],
    tokenAmount: { decimals, amount: new DataView(bytes.buffer).getBigUint64(64, true).toString() },
  };
}

export function unparsedAccountMints(inventory) {
  const mints = new Set();
  for (const [key, program] of [['spl', SPL], ['token2022', TOKEN_2022]]) {
    for (const row of inventory[key]?.value?.value || []) {
      if (row.account?.owner !== program) continue;
      const bytes = decodeRaw(row.account);
      if (bytes?.length >= 165) mints.add(encodeAddress(bytes.subarray(0, 32)));
    }
  }
  return [...mints];
}

function authority(value) {
  if (value === null) return 'revoked';
  return isAddress(value) ? 'active' : 'unknown';
}

export function parseMint(account) {
  const parsed = account?.data?.parsed;
  if (!isTokenAccount(account)) return null;
  if (!parsed) return binaryMint(account);
  if (parsed.type !== 'mint' || !parsed.info) return null;
  const { mintAuthority, freezeAuthority, extensions = [], decimals, isInitialized } = parsed.info;
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255 || isInitialized === false) return null;
  const ext = Array.isArray(extensions) ? extensions : [];
  let transferRule = 'standard';
  let transferNote = '';
  if (ext.some(item => item.extension === 'nonTransferable')) {
    transferRule = 'blocked';
    transferNote = 'This mint is non-transferable.';
  } else if (ext.some(item => item.extension === 'pausableConfig' && item.state?.paused)) {
    transferRule = 'blocked';
    transferNote = 'Transfers are currently paused on this mint.';
  } else if (ext.some(item => item.extension === 'transferHook' && item.state?.programId ||
                            item.extension === 'transferFeeConfig' &&
                            [item.state?.olderTransferFee, item.state?.newerTransferFee]
                              .some(fee => fee?.transferFeeBasisPoints !== 0))) {
    transferRule = 'unmodeled';
    transferNote = 'A transfer hook or custom transfer fee makes proceeds uncertain.';
  } else if (ext.some(item => ['scaledUiAmountConfig', 'interestBearingConfig'].includes(item.extension))) {
    transferRule = 'adjusted';
    transferNote = 'This mint uses an adjusted display quantity. Its USD valuation is unavailable.';
  }
  return {
    mintAuthority: authority(mintAuthority), freezeAuthority: authority(freezeAuthority),
    decimals, transferRule, transferNote, program: account.owner,
  };
}

// Keep token-account balances in base units until all accounts for a mint are added.
export function aggregateWallet(owner, balances, nativeSpendable = true, knownDecimals = new Map()) {
  const groups = new Map();
  const problems = new Set();
  const add = (mint, raw, frozen, decimals, obs) => {
    if (raw === 0n) return;
    const item = groups.get(mint) || { mint, units: 0n, locked: 0n, decimals, observations: [] };
    if (item.decimals !== decimals) {
      problems.add('Conflicting decimal precision on a token account.');
      return;
    }
    item.units += raw;
    item.locked += frozen;
    if (!item.observations.includes(obs)) item.observations.push(obs);
    groups.set(mint, item);
  };
  const lamports = balances.balance?.value?.value;
  if (nativeSpendable && Number.isSafeInteger(lamports) && lamports >= 0) {
    add(WSOL, BigInt(lamports), 0n, 9, balances.balance);
  } else if (nativeSpendable && lamports != null) {
    problems.add('The SOL balance exceeded exact RPC numeric precision or was invalid.');
  } else if (!nativeSpendable && lamports > 0) {
    problems.add('Account-owned SOL is excluded because this address is controlled by a program.');
  }
  for (const [key, program] of [['spl', SPL], ['token2022', TOKEN_2022]]) {
    const obs = balances[key];
    const rows = obs?.value?.value;
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      const account = row.account;
      const parsed = account?.data?.parsed;
      const info = parsed?.type === 'account' ? parsed.info : binaryAccount(account, knownDecimals);
      const quantity = info?.tokenAmount;
      if (account?.owner !== program || !info || info.owner !== owner ||
          !isAddress(info.mint) || !quantity || !/^\d+$/.test(quantity.amount) ||
          !Number.isInteger(quantity.decimals) || quantity.decimals < 0 || quantity.decimals > 255 ||
          !['initialized', 'frozen'].includes(info.state)) {
        problems.add('An unreadable token account was omitted.');
        continue;
      }
      const raw = BigInt(quantity.amount);
      add(info.mint, raw, info.state === 'frozen' ? raw : 0n, quantity.decimals, obs);
    }
  }
  const holdings = Array.from(groups.values(), item => {
    const scale = 10 ** item.decimals;
    return {
      mint: item.mint, amount: Number(item.units) / scale, frozenAmount: Number(item.locked) / scale,
      spendable: Number(item.units - item.locked) / scale, observations: item.observations,
    };
  });
  return { holdings, problems: [...problems] };
}
