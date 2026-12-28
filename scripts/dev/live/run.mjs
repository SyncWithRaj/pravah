import { randomBytes } from 'node:crypto';
import { mkdirSync, appendFileSync } from 'node:fs';
import { Client, Events, check, reason, poll, send } from './client.mjs';
import { folder, generate } from './fixtures.mjs';
import { metadata, removeProbe, samples, upload } from './files.mjs';
import {
  direct,
  edge,
  replicas,
  resume,
  signedOrigin,
  streaming,
} from './delivery.mjs';
import { keys, queues, services } from './platform.mjs';
import { boundaries } from './sizes.mjs';

const mode = process.argv[2] || 'media';
const run = 'live-' + randomBytes(5).toString('hex');
const api = new Client(),
  events = new Events();
const counts = { PASS: 0, FAIL: 0, SKIP: 0 };
mkdirSync('temp', { recursive: true });
const report = 'temp/' + run + '.log';
function log(type, line) {
  if (Object.hasOwn(counts, type)) counts[type]++;
  const msg = type.padEnd(5) + ' ' + line;
  console.log(msg);
  appendFileSync(report, new Date().toISOString() + ' ' + msg + '\n', {
    mode: 0o600,
  });
}
const info = (line) => log('INFO', line);
const skip = (line) => log('SKIP', line);
async function test(label, fn) {
  try {
    const value = await fn();
    log('PASS', label);
    return value;
  } catch (err) {
    log('FAIL', label + ' · ' + reason(err));
  }
}
const ctx = { api, events, test, info, skip, run };

async function media(files) {
  const uploaded = {};
  for (const sample of files) {
    const file = await test(sample.kind + ' · upload and assembly', () =>
      upload(ctx, sample),
    );
    if (!file) continue;
    uploaded[file.kind] = file;
    await test(file.kind + ' · metadata, versions, catalog', () =>
      metadata(api, file),
    );
    await test(file.kind + ' · Core SHA-256 and 304', () => direct(ctx, file));
    await test(file.kind + ' · signed MinIO download SHA-256', () =>
      signedOrigin(ctx, file),
    );
    if (ctx.admin)
      await test(file.kind + ' · replica jobs', () => replicas(ctx, file));
    if (file.kind !== 'text')
      await test(file.kind + ' · resume two ranges', () => resume(ctx, file));
    if (ctx.region)
      await test(file.kind + ' · edge SHA-256', () =>
        edge(ctx, file, ctx.region),
      );
  }
  if (uploaded.text) {
    const old = uploaded.text;
    const second = await test('Text · create version 2', () =>
      upload(
        ctx,
        {
          ...old,
          blob: new Blob([old.blob, '\nPravah version two\n'], {
            type: 'text/plain',
          }),
        },
        old.id,
      ));
    if (second) {
      await test('Two text versions listed', () => metadata(api, second));
      await test('Version 1 still has its original bytes', () =>
        direct(ctx, old, true));
      await test('Latest text contains version 2', () => direct(ctx, second));
    }
  }
  if (uploaded.image && ctx.region) {
    const file = uploaded.image;
    for (const region of new Set([
      ...ctx.nodes.map((n) => n.region),
      'eu-west-1',
    ])) {
      const regionLabel = /^[a-z]{2}-[a-z]+-\d$/.test(region)
        ? region
        : 'configured region';
      await test('Routing and 206 · ' + regionLabel, () =>
        edge(ctx, file, region, 'range'),
      );
    }
    await test('Edge rejects out-of-bounds range', () =>
      edge(ctx, file, ctx.region, 'invalid'));
    await test('Nginx rejects unsigned content', async () => {
      const res = await send(
        'http://127.0.0.1:8000/edge/content/' + file.id,
        {},
        [401],
      );
      await res.body?.cancel();
    });
    if (ctx.admin) {
      await test('Image · purge announcement accepted', async () => {
        const result = await api.json('/admin/cache/purge', {
          body: { fileId: file.id },
        });
        check(result.allEdgesConfirmed === true, 'unconfirmed eviction');
      });
    }
    for (let i = 1; i <= 2; i++)
      await test('Image delivery ' + i, async () => {
        const result = await edge(ctx, file, ctx.region);
        if (ctx.admin)
          check(
            result.cache === (i === 1 ? 'MISS' : 'HIT'),
            'unexpected cache state after purge',
          );
      });
  }
  if (ctx.admin)
    await test('Replication failures and dead letters (read only)', () =>
      queues(ctx));
  await test('Delete only a generated probe and verify 404', () =>
    removeProbe(ctx));
  if (uploaded.video?.versionId && ctx.region)
    await test('HLS · jobs, signed master, each variant and first segment', () =>
      streaming(ctx, uploaded.video));
  else skip('HLS · needs a completed video and an eligible edge');
}
async function runChecks() {
  check(
    ['media', 'sizes', 'all', 'preflight'].includes(mode),
    'unknown test mode',
  );
  info('Report ' + report + ' · dashboard search ' + run);
  generate();
  const inputs = mode === 'sizes' ? [] : await samples(folder, run);
  for (const file of inputs)
    info(
      file.kind +
        ' · ' +
        file.blob.size +
        ' bytes · ' +
        Math.ceil(file.blob.size / (5 * 1024 ** 2)) +
        ' parts',
    );
  if (mode === 'preflight') return;
  const health = await api.json('/health', { timeout: 5000 });
  check(
    health.status === 'ok' && health.service === 'pravah-core',
    'unexpected Core service',
  );
  log('PASS', 'Core health');
  let input = '';
  process.stdin.setEncoding('utf8');
  for await (const data of process.stdin) input += data;
  const [identifier, password] = input.split('\0');
  check(identifier && password, 'missing login input');
  const session = await api.json('/auth/login', {
    body: { identifier, password },
  });
  api.token = session.access_token;
  ctx.user = (await api.json('/auth/me')).user;
  check(
    ctx.user.id && ['ADMIN', 'STREAMER'].includes(ctx.user.role),
    'use an ADMIN or STREAMER login for uploads',
  );
  ctx.admin = ctx.user.role === 'ADMIN';
  log('PASS', 'Login and profile · ' + ctx.user.role);
  await test('Anonymous access denied', () =>
    api.expect('/metadata/files', 401, { anonymous: true }));
  await test('Refresh rotation and profile', async () => {
    const rotated = await api.json('/auth/refresh', {
      body: { refresh_token: session.refresh_token },
      anonymous: true,
    });
    check(
      rotated.access_token &&
        rotated.refresh_token &&
        rotated.refresh_token !== session.refresh_token,
      'rotation did not return a new refresh token',
    );
    for (const refresh_token of [
      session.refresh_token,
      rotated.refresh_token,
    ]) {
      await api.expect('/auth/refresh', 401, {
        body: { refresh_token },
        anonymous: true,
      });
    }
    const previous = api.token;
    api.token = rotated.access_token;
    try {
      check(
        (await api.json('/auth/me')).user.id === ctx.user.id,
        'identity mismatch',
      );
    } catch (err) {
      api.token = previous;
      throw err;
    }
  });
  await test('Socket.IO authenticated acknowledgement', () =>
    events.open(api.token));
  await services(ctx);
  if (!ctx.admin)
    skip('Admin checks · keys use owner role, no purge, replication or DLQ');
  if (!ctx.region) skip('Edge delivery · no healthy nodes');
  if (mode !== 'sizes') await keys(ctx);
  if (mode !== 'media') await boundaries(ctx, process.argv[3] || 'all');
  if (mode !== 'sizes') await media(inputs);
  if (events.connected) {
    for (const type of [
      'upload.progress',
      'telemetry.throughput',
      'cache.access',
      ...(ctx.admin && mode !== 'sizes' ? ['cache.invalidated'] : []),
    ]) {
      await test('Live event · ' + type, () =>
        poll(
          () => events.counts.get(type),
          (n) => n > 0,
          6,
        ),
      );
    }
  } else log('FAIL', 'Socket disconnected, event checks incomplete');
  for (const [type, n] of events.counts) info(type + ' · ' + n + ' observed');
}
try {
  await runChecks();
} catch (e) {
  log('FAIL', 'Stopped · ' + reason(e));
} finally {
  events.close();
  info(
    counts.PASS +
      ' passed · ' +
      counts.FAIL +
      ' failed · ' +
      counts.SKIP +
      ' skipped · ' +
      report,
  );
  if (counts.FAIL) process.exitCode = 1;
}
