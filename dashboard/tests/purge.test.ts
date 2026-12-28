import { test } from 'node:test';
import assert from 'node:assert/strict';
import { purgeSummary } from '../src/lib/purge.ts';

test('reports only acknowledged evictions and identifies incomplete purges', () => {
  const east = { edgeId: 'edge-node-02', confirmed: true };
  const west = { edgeId: 'edge-node-03', confirmed: false };
  assert.equal(
    purgeSummary({ edges: [east, west] }),
    'File purge confirmed by 1/2 edges. Unconfirmed on edge-node-03.',
  );
  assert.equal(
    purgeSummary({ edges: [east, { ...west, confirmed: true }] }),
    'File purge confirmed by 2/2 edges.',
  );
});

test('older Core responses and empty registrations never imply eviction', () => {
  assert.match(purgeSummary({}), /confirmations unavailable/);
  assert.match(purgeSummary({ edges: [] }), /Eviction unconfirmed/);
});
