import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bytes,
  cacheState,
  headersOf,
  ratio,
  safeText,
  sanitize,
  verifiedBytes,
  validResume,
} from '../src/lib/format.ts';

test('partial content and latency never imply a cache hit', () => {
  for (const status of [200, 206]) {
    const res = new Response(null, {
      status,
      headers: { 'Content-Range': 'bytes 0-99/1000' },
    });
    assert.equal(cacheState(res.headers), 'Unknown');
  }
});
test('reports actual cache headers including peer fills', () => {
  for (const value of ['HIT', 'MISS', 'PEER_HIT'])
    assert.equal(cacheState(new Headers({ 'X-Cache': value })), value);
});
test('suppresses private headers and signed redirects', () => {
  assert.deepEqual(
    headersOf(
      new Headers({
        Authorization: 'Bearer abc',
        Location: 'https://example.test/?sig=private',
        'X-Api-Key': 'abc',
        'X-Cache': 'MISS',
        'Content-Range': 'bytes 0-8/9',
      }),
    ),
    { 'content-range': 'bytes 0-8/9', 'x-cache': 'MISS' },
  );
});
test('redacts nested credentials and embedded URLs', () => {
  const details = {
    password: 'unsafe',
    nested: [
      {
        refresh_token: 'unsafe',
        apiKey: 'unsafe',
        src: 'https://example.test?sig=unsafe',
        description: 'Bearer unsafe',
        message: 'unsafe',
        user: 'user@example.net',
        label: 'prv_live_unsafe',
        more: 'eyJunsafe.test.test',
      },
    ],
  };
  assert.doesNotMatch(JSON.stringify(sanitize(details)), /unsafe|user@example/);
  assert.doesNotMatch(safeText('sig=unsafe token=unsafe'), /unsafe/);
});
test('counts only acknowledged bytes, including a shorter final chunk', () => {
  assert.equal(verifiedBytes(['Verified', 'Failed', 'Verified'], 11, 5), 6);
  assert.equal(verifiedBytes(['Pending', 'Uploading'], 9, 5), 0);
});
test('rejects full, shifted or changed resume responses', () => {
  assert.equal(validResume(100, 500, 206, 'bytes 100-499/500'), true);
  assert.equal(validResume(100, 500, 200, 'bytes 100-499/500'), false);
  assert.equal(validResume(100, 500, 206, 'bytes 0-499/500'), false);
  assert.equal(validResume(100, 500, 206, 'bytes 100-500/501'), false);
});
test('empty traffic has no ratio and real zeroes remain visible', () => {
  assert.equal(ratio(0, 0), '—');
  assert.equal(ratio(0, 8), '0.0%');
  assert.equal(ratio(1, 3), '25.0%');
  assert.equal(bytes(0), '0 B');
  assert.equal(bytes(1024 ** 2), '1 MiB');
});
