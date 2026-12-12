import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL('../data/' + name, import.meta.url));
const bytes = await read('snapshot.json');
const snapshot = JSON.parse(bytes);
const plan = JSON.parse(await read('examples.json'));
const expectedHash = (await read('snapshot.sha256')).toString().trim().split(/\s/)[0];
const hash = createHash('sha256').update(bytes).digest('hex');
assert.equal(hash, expectedHash, 'snapshot.json differs from receipt');
assert.deepEqual(snapshot.examples, plan);
assert.equal(new Set(plan.map(entry => entry.address)).size, 3);
assert.equal(snapshot.network, 'solana-mainnet-beta');
const mints = new Set(['So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']);
const programIds = {
  spl: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  token2022: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
};
const stamps = [];
function timestamp(obs) {
  assert.ok(obs && typeof obs.at === 'string');
  assert.equal(new Date(obs.at).toISOString(), obs.at);
  stamps.push(obs.at);
}

for (const { address } of plan) {
  const wallet = snapshot.wallets[address];
  timestamp(wallet.account);
  assert.ok(Number.isInteger(wallet.account.slot) && Object.hasOwn(wallet.account, 'value'));
  timestamp(wallet.balance);
  assert.ok(Number.isInteger(wallet.balance.value.context.slot));
  assert.ok(Number.isInteger(wallet.balance.value.value) && wallet.balance.value.value >= 0);
  for (const [kind, programId] of Object.entries(programIds)) {
    const observation = wallet[kind];
    timestamp(observation);
    assert.ok(Number.isInteger(observation.value.context.slot));
    for (const { account } of observation.value.value) {
      assert.equal(account.owner, programId);
      const info = account.data.parsed.info;
      assert.equal(info.owner, address);
      if (BigInt(info.tokenAmount.amount) > 0n) mints.add(info.mint);
    }
  }
}
for (const mint of mints) {
  const account = snapshot.mints[mint];
  timestamp(account);
  assert.ok(Number.isInteger(account.slot));
  assert.ok(Object.values(programIds).includes(account.value.owner));
  assert.equal(account.value.data.parsed.type, 'mint');
  const token = snapshot.tokens[mint];
  timestamp(token);
  if (token.value) assert.equal(token.value.attributes.address, mint);
  assert.equal(new URL(token.url).origin, 'https://api.geckoterminal.com');
  const pools = snapshot.pools[mint];
  timestamp(pools);
  assert.equal(pools.url, snapshot.marketUrl + '/tokens/' + mint + '/pools');
  assert.ok(Array.isArray(pools.value));
  for (const { relationships: { base_token, quote_token } } of pools.value) {
    assert.ok([base_token.data.id, quote_token.data.id].includes('solana_' + mint));
  }
}
stamps.sort();
console.log(JSON.stringify({ wallets: plan.length, mints: mints.size, observations: stamps.length,
  observationsFrom: stamps[0], observationsThrough: stamps.at(-1), sha256: hash }, null, 2));
