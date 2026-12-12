import assert from 'node:assert/strict';
import test from 'node:test';
import { lineSource, sourceName } from '../public/print-helpers.js';

test('a live mint with a missing market read is labeled incomplete on the label and PNG', () => {
  assert.equal(sourceName(lineSource({ marketSource: 'UNAVAILABLE', chainSource: 'LIVE' })), 'Live · incomplete');
  const missingPools = { price: { source: 'LIVE' }, pools: { source: 'UNAVAILABLE' } };
  assert.equal(lineSource({ marketInputs: missingPools, marketSource: 'LIVE', chainSource: 'LIVE' }), 'PARTIAL_LIVE');
  assert.equal(lineSource({ marketSource: 'UNAVAILABLE', chainSource: 'UNAVAILABLE' }), 'UNAVAILABLE');
  assert.equal(lineSource({ marketSource: 'VERIFIED_SNAPSHOT', chainSource: 'LIVE' }), 'MIXED');
  assert.equal(lineSource({ marketSource: 'VERIFIED_SNAPSHOT', chainSource: 'VERIFIED_SNAPSHOT' }), 'VERIFIED_SNAPSHOT');
});
