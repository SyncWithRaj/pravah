import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { casesFor, generate, MiB } from './fixtures.mjs';
import { hash, verifyBody, reason, Client } from './client.mjs';
import { signedEdge, resume, edge } from './delivery.mjs';
import { upload, chunkSize } from './files.mjs';

test('23 fixtures have exact lengths, all PNG chunks have valid CRCs and reruns never replace a file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pravah-fixtures-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  generate(dir);
  assert.equal(casesFor('all').length, 21);
  for (const { name, size, type } of casesFor('all')) {
    const path = join(dir, 'boundaries', name);
    assert.equal((await stat(path)).size, size);
    if (type !== 'image/png') continue;
    const png = await readFile(path);
    let offset = 8;
    while (offset < png.length) {
      const n = png.readUInt32BE(offset);
      assert.equal(
        png.readUInt32BE(offset + n + 8),
        crc32(png.subarray(offset + 4, offset + n + 8)),
      );
      offset += n + 12;
    }
    assert.equal(offset, png.length);
  }
  assert.equal((await stat(join(dir, 'boundaries', 'empty.bin'))).size, 0);
  assert.equal((await stat(join(dir, 'boundaries', 'one-byte.bin'))).size, 1);
  const path = join(dir, 'pravah-test.txt');
  await writeFile(path, 'personal content');
  assert.throws(() => generate(dir), /Refusing to overwrite/);
  assert.equal(await readFile(path, 'utf8'), 'personal content');
});

test('Multer installed with Nest accepts one byte below 50 MiB and rejects exact and larger parts', async () => {
  const load = createRequire(
    new URL('../../../apps/core/package.json', import.meta.url),
  );
  const multer = createRequire(load.resolve('@nestjs/platform-express'))(
    'multer',
  );
  const limit = 50 * MiB;
  for (const delta of [-1, 0, 1]) {
    const head = Buffer.from(
      '--test\r\nContent-Disposition: form-data; name="file"; filename="size.bin"\r\nContent-Type: application/octet-stream\r\n\r\n',
    );
    const end = Buffer.from('\r\n--test--\r\n');
    const req = Readable.from([head, Buffer.alloc(limit + delta), end], {
      objectMode: false,
    });
    req.headers = {
      'content-type': 'multipart/form-data; boundary=test',
      'content-length': String(head.length + limit + delta + end.length),
    };
    const result = await new Promise((resolve) =>
      multer({ limits: { fileSize: limit, files: 1 } }).single('file')(
        req,
        {},
        (err) => resolve(err?.code || req.file.size),
      ),
    );
    assert.equal(result, delta < 0 ? limit - 1 : 'LIMIT_FILE_SIZE');
  }
});
test('client rejects other hosts and credentials in signed URLs and never echoes error contents', () => {
  const file = { id: 'f', version: 1 };
  const path = '/edge/content/f?v=1&exp=4102444800&sig=fake';
  assert.equal(signedEdge('http://localhost:3001' + path, file).port, '3001');
  for (const h of [
    'https://example.org',
    'http://localhost:8080',
    'http://a:b@localhost:3001',
  ])
    assert.throws(() => signedEdge(h + path, file));
  assert.doesNotMatch(reason(new Error('secret')), /secret/);
});
test('resumed ranges use exact offsets and detect incorrect content', async () => {
  const value = Buffer.from('abcdefgh');
  const file = {
    size: 8,
    digest: hash().update(value).digest('hex'),
    version: 1,
  };
  const api = {
    raw: async (_, o) =>
      o.headers.Range === 'bytes=0-3'
        ? new Response('abcd', { headers: { 'content-range': 'bytes 0-3/8' } })
        : new Response('efgh', { headers: { 'content-range': 'bytes 4-7/8' } }),
  };
  await resume({ api }, file);
  await assert.rejects(verifyBody(new Response('abcdEFGH'), file), /SHA-256/);
});
test('second chunk follows server status, multipart SHA and combined checksum match', async () => {
  const id = '12345678-1234-1234-1234-123456789012';
  const parts = [];
  const api = {
    json: async (path, o) => {
      if (path === '/upload/init') return { fileId: id, totalChunks: 2 };
      if (path === '/upload/status/' + id)
        return { totalChunks: 2, verifiedChunks: [...parts] };
      if (path === '/upload/complete')
        return { status: 'COMPLETED', fileId: id };
      const idx = parts.length;
      assert.equal(path, '/upload/' + id + '/chunk/' + idx);
      const data = new Uint8Array(await o.body.get('file').arrayBuffer());
      assert.equal(hash().update(data).digest('hex'), o.body.get('checksum'));
      parts.push(idx);
      return { chunkIndex: idx, uploadedChunks: idx + 1 };
    },
  };
  const input = Buffer.alloc(chunkSize + 1, 5);
  const file = await upload(
    { api, info: () => {}, events: { ids: new Set() } },
    { name: 'file', kind: 'video', blob: new Blob([input]) },
  );
  assert.equal(file.digest, hash().update(input).digest('hex'));
  assert.deepEqual(parts, [0, 1]);
});
test('edge request follows only the signed destination, drops bearer, 206 without X-Cache is unknown', async (t) => {
  const api = new Client();
  api.token = 'dummy';
  const node = { id: 'edge-node-01', region: 'ap-south-1', status: 'HEALTHY' };
  const file = { id: 'f', version: 1, size: 3, blob: new Blob(['abc']) };
  t.mock.method(globalThis, 'fetch', async (url, o) => {
    if (String(url).includes('/api/v1/download/')) {
      assert.equal(o.headers.get('Authorization'), 'Bearer dummy');
      return new Response(null, {
        status: 302,
        headers: {
          Location:
            'http://localhost:3001/edge/content/f?v=1&exp=4102444800&sig=fake',
          'x-cdn-region': node.region,
          'x-cdn-strategy': 'exact-region',
        },
      });
    }
    assert.equal(new Headers(o.headers).has('authorization'), false);
    return new Response('abc', {
      status: 206,
      headers: {
        'x-cdn-region': node.region,
        'x-cdn-edge': node.id,
        'Access-Control-Allow-Origin': '*',
        'Content-Range': 'bytes 0-2/3',
      },
    });
  });
  const result = await edge(
    { api, nodes: [node], info: () => {} },
    file,
    node.region,
    'range',
  );
  assert.equal(result.cache, 'unavailable');
});
