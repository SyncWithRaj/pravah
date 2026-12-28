// A low-rate, single-client latency sample. Uses only a freshly generated file.
import { randomBytes } from 'node:crypto';
import { cpus, totalmem, release } from 'node:os';
import {
  Client,
  Events,
  check,
  verifyBody,
  send,
} from '../scripts/dev/live/client.mjs';
import { upload } from '../scripts/dev/live/files.mjs';
import { edge, replicas } from '../scripts/dev/live/delivery.mjs';

const api = new Client();
const password = process.env.PRAVAH_TEST_PASSWORD;
check(password, 'Export PRAVAH_TEST_PASSWORD for the disposable local admin');
const session = await api.json('/auth/login', {
  body: { identifier: process.env.PRAVAH_TEST_USER || 'admin', password },
});
check(session.user.role === 'ADMIN', 'Local admin required');
api.token = session.access_token;
const nodes = (await api.json('/admin/health/nodes')).nodes;
const ctx = { nodes, api, events: new Events(), info: () => {} };
const file = await upload(ctx, {
  name: 'benchmark-' + randomBytes(5).toString('hex') + '.bin',
  blob: new Blob([randomBytes(1024 ** 2)], {
    type: 'application/octet-stream',
  }),
  kind: 'binary',
});
const stats = {};
const sample = async (label, request, count) => {
  const ms = [];
  for (let i = 0; i < count; i++) {
    const t = performance.now();
    const res = await request();
    check(res.headers.get('x-cache') === 'HIT', 'expected a warm hit');
    await verifyBody(res, file);
    ms.push(performance.now() - t);
  }
  const sorted = [...ms].sort((a, b) => a - b);
  const percentile = (p) => Number(sorted[Math.ceil(count * p) - 1].toFixed(2));
  stats[label] = {
    count,
    p50: percentile(0.5),
    p95: percentile(0.95),
    ms: ms.map((t) => Number(t.toFixed(2))),
  };
};
try {
  await replicas(ctx, file);
  const warm = await edge(ctx, file, 'ap-south-1');
  const direct = () => api.raw('/download/' + file.id);
  await verifyBody(await direct(), file);
  await sample('core', direct, 40);
  await sample('edge', () => send(warm.url), 40);
  console.log(
    JSON.stringify(
      {
        date: new Date().toISOString(),
        node: process.version,
        cpu: cpus()[0].model,
        logical: cpus().length,
        memoryGiB: Math.round(totalmem() / 1024 ** 3),
        kernel: release(),
        stats,
      },
      null,
      2,
    ),
  );
} finally {
  await api.json('/metadata/files/' + file.id, { method: 'DELETE' });
}
