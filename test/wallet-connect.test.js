import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverWallets } from '../public/wallet.js';

// Protocol fixtures exercise extension contracts using a public example address.
// No extension profile, secret, signed message or transaction is involved.
const address = '3P2ygJALjHqYSoUqsc67sFmWz7NsDH9gb8gW4w6tvAPW';

for (const name of ['Phantom', 'Solflare']) {
  test(name + ' injected connect returns its public address and supports disconnect', async t => {
    globalThis.window = new EventTarget();
    t.after(() => { delete globalThis.window; });
    const calls = [];
    const provider = {
      connect: async () => { calls.push('connect'); return { publicKey: { toString: () => address } }; },
      disconnect: () => { calls.push('disconnect'); }
    };
    if (name === 'Phantom') window.phantom = { solana: provider };
    else window.solflare = provider;
    const wallets = discoverWallets(() => {})();
    assert.deepEqual(wallets.map(wallet => wallet.name), [name]);
    assert.equal(await wallets[0].connect(), address);
    await wallets[0].disconnect();
    assert.deepEqual(calls, ['connect', 'disconnect']);
  });
}

test('Wallet Standard handles discovery, account changes, removal and duplicate injection', async t => {
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; });
  const account = { address, chains: ['solana:mainnet'] };
  let changeListener;
  let unregister;
  let disconnected = false;
  const extension = {
    name: 'Phantom', chains: ['solana:mainnet'],
    features: {
      'standard:connect': { connect: async () => ({ accounts: [account] }) },
      'standard:disconnect': { disconnect: () => { disconnected = true; } },
      'standard:events': { on: (event, callback) => {
        assert.equal(event, 'change');
        changeListener = callback;
        return () => { changeListener = null; };
      } }
    }
  };
  window.phantom = { solana: { connect: () => { throw Error('Duplicate provider selected'); } } };
  window.addEventListener('wallet-standard:app-ready', event => { unregister = event.detail.register(extension); });
  const getWallets = discoverWallets(() => {});
  const list = getWallets();
  assert.equal(list.length, 1);
  assert.equal(await list[0].connect(), address);
  const changes = [];
  const unsubscribe = list[0].listen(next => changes.push(next));
  changeListener({ accounts: [account] });
  changeListener({ accounts: [] });
  assert.deepEqual(changes, [address, null]);
  unsubscribe();
  assert.equal(changeListener, null);
  await list[0].disconnect();
  assert.equal(disconnected, true);
  delete window.phantom;
  unregister();
  assert.deepEqual(getWallets(), []);
});

test('Wallet Standard can register after the page has announced readiness', async t => {
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; });
  const all = discoverWallets(() => {});
  const register = wallet => window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', {
    detail: api => api.register(wallet)
  }));
  register({ name: 'Other chain', chains: ['eip155:1'], features: { 'standard:connect': {} } });
  register({ name: 'Solana wallet', chains: ['solana:mainnet'], features: {
    'standard:connect': { connect: async () => ({ accounts: [] }) }
  } });
  assert.deepEqual(all().map(wallet => wallet.name), ['Solana wallet']);
  await assert.rejects(all()[0].connect(), /Solana account/);
});
