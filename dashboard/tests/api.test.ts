import assert from 'node:assert/strict';
import { test, afterEach } from 'node:test';
const values = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  value: {
    getItem: (k: string) => values.get(k),
    setItem: (k: string, v: string) => values.set(k, v),
    removeItem: (k: string) => values.delete(k),
  },
  configurable: true,
});
Object.defineProperty(globalThis, 'location', {
  value: new URL('http://localhost:8080'),
  configurable: true,
});
const { api, auth, logs, logout, queries, refresh, save } =
  await import('../src/lib/api.ts');
const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
  logout();
});
const tokens = { access_token: 'test-old', refresh_token: 'private-old' };
const rotated = { access_token: 'test-new', refresh_token: 'private-new' };
test('concurrent unauthorized calls rotate once and retry with new credentials', async () => {
  save(tokens);
  let rotations = 0;
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/auth/refresh')) {
      rotations++;
      assert.deepEqual(JSON.parse(String(init?.body)), {
        refresh_token: tokens.refresh_token,
      });
      assert.equal(new Headers(init?.headers).has('Authorization'), false);
      return Response.json(rotated);
    }
    return new Headers(init?.headers).get('authorization') === 'Bearer test-new'
      ? Response.json({ ok: true })
      : new Response(null, { status: 401 });
  };
  const results = await Promise.all([
    api('/metadata/files'),
    api('/admin/health/nodes'),
  ]);
  assert.deepEqual(results, [{ ok: true }, { ok: true }]);
  assert.equal(rotations, 1);
  assert.deepEqual(auth.read(), rotated);
  assert.doesNotMatch(
    JSON.stringify(logs.read()),
    /private-|test-old|test-new/,
  );
});
test('logout clears query data, credentials and history even during rotation', async () => {
  save(tokens);
  queries.setQueryData(['profile'], { username: 'private' });
  let finish!: (value: Response) => void;
  globalThis.fetch = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const task = refresh();
  logout();
  finish(Response.json(rotated));
  await task;
  assert.equal(auth.read(), null);
  assert.equal(values.size, 0);
  assert.deepEqual(logs.read(), []);
  assert.equal(queries.getQueryData(['profile']), undefined);
});
test('inspector cannot record key creation, passwords or signed links', async () => {
  globalThis.fetch = async () =>
    Response.json({
      apiKey: 'hidden',
      url: 'https://example.com/?sig=hidden',
      refresh_token: 'hidden',
    });
  await api('/auth/api-keys', { data: { password: 'hidden' } });
  await api('/download/file/signed?download=true');
  assert.doesNotMatch(JSON.stringify(logs.read()), /hidden/);
});
test('API key test failures do not rotate the dashboard session', async () => {
  save(tokens);
  globalThis.fetch = async () => new Response(null, { status: 401 });
  await assert.rejects(
    api('/admin/dlq', { anonymous: true, headers: { 'x-api-key': 'hidden' } }),
  );
  assert.deepEqual(auth.read(), tokens);
  assert.doesNotMatch(JSON.stringify(logs.read()), /hidden/);
});
test('HTTP 200 with a declined operation is not a successful mutation', async () => {
  globalThis.fetch = async () =>
    Response.json({ success: false, message: 'private stack' });
  await assert.rejects(
    api('/admin/replication/retry', { data: { replicationId: '1' } }),
    /declined/,
  );
  assert.doesNotMatch(JSON.stringify(logs.read()), /private stack/);
});
