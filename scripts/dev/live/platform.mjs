import { check, core, origin, poll, send } from './client.mjs';
export async function services(ctx) {
  const { test, info } = ctx;
  await test('Dashboard and SPA refresh', async () => {
    for (const path of ['/', '/network', '/demo']) {
      const html = await (await send(origin + path)).text();
      check(
        html.includes('id="root"') && html.includes('type="module"'),
        'React shell missing',
      );
    }
  });
  for (const [name, url] of [
    ['Nginx', '8000/healthz'],
    ['MinIO', '9000/minio/health/live'],
    ['Prometheus', '9090/-/ready'],
    ['Grafana', '3002/api/health'],
    ['Loki', '3100/ready'],
    ['Jaeger', '16686/'],
  ])
    await test(name + ' HTTP', async () => {
      if (name === 'Loki') {
        await poll(
          async () => {
            const ready = await send(
              'http://127.0.0.1:' + url,
              {},
              [200, 503],
              5000,
            );
            await ready.body?.cancel();
            return ready.status;
          },
          (status) => status === 200,
          45,
        );
        return;
      }
      const res = await send('http://127.0.0.1:' + url, {}, [200], 5000);
      await res.body?.cancel();
    });
  await test('Loki · recent Core and Edge logs', async () => {
    for (const app of ['pravah-core', 'pravah-edge']) {
      const query = new URL('http://127.0.0.1:3100/loki/api/v1/query_range');
      query.searchParams.set('query', '{app="' + app + '"}');
      query.searchParams.set('since', '10m');
      query.searchParams.set('limit', '1');
      await poll(
        async () => (await (await send(query)).json()).data.result,
        (rows) => rows.some((row) => row.values.length),
        30,
      );
    }
  });
  for (const port of [3001, 4001, 5001])
    await test('Edge ' + port + ' liveness', async () => {
      const res = await send(
        'http://127.0.0.1:' + port + '/health',
        {},
        [200],
        5000,
      );
      check((await res.json()).status === 'ok', 'edge unhealthy');
    });
  await test('Core metrics', async () => {
    const metrics = await (await send(core + '/metrics')).text();
    check(
      metrics.includes('# HELP') && metrics.includes('# TYPE'),
      'missing Prometheus exposition',
    );
  });
  const map = await ctx.api.json('/admin/health/nodes');
  ctx.nodes = map.nodes;
  const healthy = map.nodes.filter((n) => n.status === 'HEALTHY');
  ctx.region =
    healthy.find((n) => n.region === 'ap-south-1')?.region ||
    healthy[0]?.region;
  info(
    'Health · ' +
      map.healthy +
      '/' +
      map.total +
      ' healthy · ' +
      map.degraded +
      ' degraded · ' +
      map.down +
      ' down',
  );
  await test('All three local heartbeats', async () => {
    const list = await ctx.api.json('/admin/health/nodes/healthy');
    check(
      list.length === 3 &&
        healthy.length === 3 &&
        healthy.every(
          (n) => n.lastHeartbeat && list.some((h) => h.id === n.id),
        ),
      'expected three healthy registered edges with heartbeats',
    );
  });
}
export async function keys(ctx) {
  const { api, test, admin } = ctx;
  for (const role of admin ? ['USER', 'VIEWER', 'STREAMER'] : [ctx.user.role]) {
    await test(
      role + ' · create, list, authorize and revoke temporary key',
      async () => {
        const name = ctx.run + '-' + role;
        const issued = await api.json('/auth/api-keys', {
          body: { name, role, expiresInDays: 1 },
        });
        check(
          issued.name === name && /^[a-zA-Z0-9-]+$/.test(issued.id),
          'key creation mismatch',
        );
        const key = issued.apiKey;
        try {
          check(Date.parse(issued.expiresAt) > Date.now(), 'missing expiry');
          check(key && issued.role === role, 'missing key or incorrect role');
          const active = await api.json('/auth/api-keys');
          check(
            active.some((k) => k.id === issued.id) &&
              active.every((k) => !k.apiKey && !k.keyHash),
            'unexpected key list',
          );
          if (admin)
            check(
              (await api.json('/admin/api-keys')).some(
                (k) => k.id === issued.id,
              ),
              'temporary key missing from admin list',
            );
          await api.expect('/metadata/files', 200, { key });
          await api.expect('/admin/dlq', 403, { key });
          await api.expect('/upload/init', role === 'STREAMER' ? 400 : 403, {
            key,
            body: {},
          });
        } finally {
          const prefix = admin && role === 'VIEWER' ? '/admin' : '/auth';
          const revoked = await api.json(prefix + '/api-keys/' + issued.id, {
            method: 'DELETE',
          });
          check(revoked.isActive === false, 'revoke failed, inspect API keys');
        }
        await api.expect('/metadata/files', 401, { key });
      },
    );
  }
}
export async function queues(ctx) {
  const failed = await ctx.api.json('/admin/replication/failed');
  const queue = await ctx.api.json('/admin/dlq');
  check(
    Array.isArray(failed.jobs) && Array.isArray(queue.events),
    'unexpected queue format',
  );
  ctx.info(
    'Failed replications ' +
      failed.jobs.length +
      ' · DLQ view ' +
      queue.events.length,
  );
  if (queue.events.length)
    await ctx.api.expect('/admin/dlq/' + queue.events[0].id, 200);
  else ctx.skip('DLQ detail · queue empty');
}
