// Opt-in, local Compose integration test. Never run against a shared cluster.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client, Events, check, poll, send } from './client.mjs';
import { upload } from './files.mjs';
import { edge, replicas } from './delivery.mjs';

const api = new Client();
const ctx = {
  api,
  events: new Events(),
  info: console.log,
  test: async (_, run) => run(),
};
const compose = (...args) =>
  execFileSync('docker', ['compose', ...args], {
    encoding: 'utf8',
    timeout: 60000,
  });
const probe = async (text, name, parent) =>
  upload(
    ctx,
    {
      kind: 'probe',
      name,
      blob: new Blob([text], { type: 'text/plain' }),
    },
    parent,
  );
const frankfurt = 'eu-central-1';
const mode = process.argv[2];
check(
  ['queue', 'replay', 'all', 'offline'].includes(mode),
  'choose queue, replay <id>, all or offline',
);
const password = process.env.PRAVAH_TEST_PASSWORD;
check(
  password && compose('ps', '-q', 'core-app').trim(),
  'requires local Compose and PRAVAH_TEST_PASSWORD',
);
const session = await api.json('/auth/login', {
  body: { identifier: process.env.PRAVAH_TEST_USER || 'admin', password },
});
api.token = session.access_token;
check(session.user.role === 'ADMIN', 'requires local test admin');
ctx.nodes = (await api.json('/admin/health/nodes')).nodes;
check(
  ctx.nodes.length === 3 && ctx.nodes.every((n) => n.status === 'HEALTHY'),
  'all three local nodes must be healthy',
);
const name = 'dlq-probe-' + randomBytes(4).toString('hex') + '.txt';

async function queue() {
  const file = await probe('Pravah replication probe', name);
  await replicas(ctx, file);
  execFileSync('bash', ['scripts/dev/test-dlq.sh', 'queue', file.id], {
    timeout: 30000,
  });
  const event = await poll(
    async () =>
      (await api.json('/admin/dlq')).events.find(
        (e) => e.fileId === file.id && e.edgeNodeId === 'edge-node-03',
      ),
    (e) => e?.isDeadLetter && e.attempts === 3,
    60,
  );
  await api.expect('/admin/dlq/' + event.id, 200);
  console.log('PASS three attempts and DLQ detail', event.id);
  return event.id;
}
async function replay(id) {
  const event = (await api.json('/admin/dlq')).events.find((e) => e.id === id);
  check(
    event &&
      /^dlq-probe-[a-f0-9]{8}\.txt$/.test(event.fileName) &&
      event.edgeNodeId === 'edge-node-03',
    'select only a generated probe',
  );
  await api.json('/admin/dlq/replay', { body: { replicationId: id } });
  await replicas(ctx, { id: event.fileId, size: 32 });
  check(
    !(await api.json('/admin/dlq')).events.some((e) => e.id === id),
    'DLQ still contains replay',
  );
  console.log('PASS replay completed and DLQ entry cleared');
}

async function offline() {
  const file = await probe('Revision one', name);
  await replicas(ctx, file);
  const old = await edge(ctx, file, frankfurt);
  await edge(ctx, file, frankfurt);
  const key = await api.json('/auth/api-keys', {
    body: { name, role: 'VIEWER', expiresInDays: 1 },
  });
  try {
    await api.expect('/metadata/files/' + file.id, 403, {
      method: 'DELETE',
      key: key.apiKey,
    });
    // Expire only the key created by this test. No changes to the system clock.
    compose(
      'exec',
      '-T',
      '-w',
      '/app/apps/core',
      'core-app',
      'node',
      '-e',
      `
      const {PrismaClient}=require('@prisma/client');
      const {PrismaPg}=require('@prisma/adapter-pg');
      const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.DATABASE_URL})});
      db.apiKey.update({where:{id:process.argv[1],name:process.argv[2]},data:{expiresAt:new Date(0)}})
        .finally(()=>db.$disconnect());`,
      key.id,
      name,
    );
    await api.expect('/metadata/files', 401, { key: key.apiKey });
    console.log('PASS viewer delete denied and expired key rejected');
  } finally {
    await api.json('/auth/api-keys/' + key.id, { method: 'DELETE' });
  }
  const latest = await probe('Revision two', name, file.id);
  await replicas(ctx, latest);
  const first = await send(old.url);
  check(
    first.headers.get('x-cache') !== 'HIT' &&
      (await first.text()) === 'Revision one',
    'old version was not evicted',
  );
  console.log('PASS version upgrade evicted old copy and preserved old bytes');
  const current = await edge(ctx, latest, frankfurt);
  check(
    (await edge(ctx, latest, frankfurt)).cache === 'HIT',
    'expected warm Frankfurt cache',
  );
  const waitForNode = (status) =>
    poll(
      async () => (await api.json('/admin/health/nodes')).nodes,
      (nodes) =>
        nodes.some((n) => n.id === 'edge-node-03' && n.status === status),
      60,
    );
  try {
    compose('stop', '-t', '2', 'edge-node-03');
    ctx.nodes = await waitForNode('DOWN');
    const rerouted = await edge(ctx, latest, frankfurt);
    check(rerouted.id !== 'edge-node-03', 'traffic still routed to down node');
    console.log('PASS Frankfurt down and delivery rerouted');
    await api.json('/metadata/files/' + file.id, { method: 'DELETE' });
    await api.expect('/metadata/files/' + file.id, 404);
  } finally {
    compose('start', 'edge-node-03');
  }
  // Inspect only this generated file, without warming it during recovery.
  await poll(
    async () =>
      compose(
        'exec',
        '-T',
        'edge-redis',
        'sh',
        '-c',
        'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli -n 2 EXISTS "$1"',
        'sh',
        'file:' + file.id + ':keys',
      ).trim(),
    (n) => n === '0',
    60,
  );
  await waitForNode('HEALTHY');
  for (const link of [old, current]) {
    const res = await send(link.url, {}, [404]);
    await res.body?.cancel();
  }
  console.log('PASS deletion, offline purge retry and both old URLs rejected');
}
if (mode === 'queue') await queue();
if (mode === 'replay') await replay(process.argv[3]);
if (mode === 'all') await replay(await queue());
if (mode === 'offline' || mode === 'all') await offline();
