import {
  check,
  hash,
  localUrl,
  origin,
  poll,
  send,
  verifyBody,
} from './client.mjs';
const ports = [3001, 4001, 5001, 8000];
export function signedEdge(raw, file, base) {
  const url = localUrl(raw, ports, base);
  const path = '/edge/content/' + file.id;
  check(
    (url.pathname === path || url.pathname.startsWith(path + '/hls/')) &&
      url.searchParams.get('v') === String(file.version) &&
      url.searchParams.has('sig') &&
      Number(url.searchParams.get('exp')) > Date.now() / 1000,
    'missing or expired local edge signature',
  );
  return url;
}
function cache(res) {
  const label = res.headers.get('x-cache');
  return ['HIT', 'PEER_HIT', 'MISS'].includes(label) ? label : 'unavailable';
}
export async function direct(ctx, file, version = false) {
  const path =
    '/download/' + file.id + (version ? '/versions/' + file.version : '');
  const res = await ctx.api.raw(path, { timeout: 180000 });
  await verifyBody(res, file);
  ctx.info(
    'Core HTTP 200 · ' + file.size + ' decoded bytes · cache ' + cache(res),
  );
  if (file.kind === 'text')
    check(
      res.headers.get('content-encoding') === 'gzip',
      'missing Core gzip header',
    );
  const etag = res.headers.get('etag');
  check(etag, 'missing ETag');
  await ctx.api.expect(path, 304, { headers: { 'If-None-Match': etag } });
  return cache(res);
}
export async function resume(ctx, file) {
  const split = Math.min(150123, Math.floor(file.size / 2));
  check(split > 0, 'need at least two bytes for resume');
  const digest = hash();
  for (const [start, end] of [
    [0, split - 1],
    [split, file.size - 1],
  ]) {
    const res = await ctx.api.raw(
      '/download/' + file.id + '/versions/' + file.version,
      {
        headers: { Range: 'bytes=' + start + '-' + (start ? '' : end) },
        status: [206],
        timeout: 180000,
      },
    );
    check(
      res.headers.get('content-range') === `bytes ${start}-${end}/${file.size}`,
      'incorrect Core range',
    );
    let bytes = 0;
    for await (const part of res.body) {
      bytes += part.length;
      digest.update(part);
    }
    check(bytes === end - start + 1, 'short range');
  }
  check(
    digest.digest('hex') === file.digest,
    'resumed bytes differ from source',
  );
}
export async function signedOrigin(ctx, file) {
  const link = await ctx.api.json(
    '/download/' + file.id + '/signed?download=true',
  );
  const url = localUrl(link.url, [9000]);
  check(
    link.expiresIn > 0 && url.searchParams.has('X-Amz-Signature'),
    'missing storage signature',
  );
  await verifyBody(await send(url, {}, [200], 180000), file);
}
export async function edge(ctx, file, region, mode = 'full') {
  const start = performance.now();
  const range =
    mode === 'range'
      ? 'bytes=0-' + Math.min(file.size - 1, 1023)
      : mode === 'invalid'
        ? 'bytes=' + file.size + '-'
        : null;
  const headers = range ? { Range: range } : {};
  const redirect = await ctx.api.raw('/download/' + file.id, {
    headers: { ...headers, 'X-Test-Client-Region': region },
    status: [302],
  });
  await redirect.body?.cancel();
  const url = signedEdge(redirect.headers.get('location'), file);
  const strategy = redirect.headers.get('x-cdn-strategy');
  const selected = redirect.headers.get('x-cdn-region');
  const expected = ctx.nodes.find(
    (n) => n.region === region && n.status === 'HEALTHY',
  );
  check(
    strategy === (expected ? 'exact-region' : 'nearest-geo') &&
      (!expected || selected === region),
    'unexpected routing strategy or region',
  );
  // Never forward the Core bearer to the edge.
  const res = await send(
    url,
    { headers: { ...headers, Origin: origin } },
    [mode === 'invalid' ? 416 : range ? 206 : 200],
    180000,
  );
  const served = ctx.nodes.find((n) => n.id === res.headers.get('x-cdn-edge'));
  check(
    served &&
      served.region === selected &&
      res.headers.get('x-cdn-region') === selected,
    'edge identity does not match Core redirect',
  );
  check(
    ['*', origin].includes(res.headers.get('access-control-allow-origin')),
    'edge CORS origin missing',
  );
  if (mode === 'invalid') {
    await res.body?.cancel();
    check(
      res.headers.get('content-range') === 'bytes */' + file.size,
      '416 missing resource size',
    );
  } else if (range) {
    const end = Math.min(file.size, 1024);
    check(
      res.headers.get('content-range') === `bytes 0-${end - 1}/${file.size}`,
      'incorrect edge Content-Range',
    );
    const part = Buffer.from(await res.arrayBuffer());
    check(
      part.equals(Buffer.from(await file.blob.slice(0, end).arrayBuffer())),
      'edge range bytes differ',
    );
  } else {
    if (
      file.kind === 'text' &&
      res.headers.get('content-encoding') !== 'gzip'
    ) {
      await res.body?.cancel();
      check(false, 'edge omitted Content-Encoding for gzip text');
    }
    await verifyBody(res, file);
  }
  const id = /^edge-node-\d+$/.test(served.id) ? served.id : 'registered edge';
  ctx.info(
    `302 → ${id} · ${strategy} · HTTP ${res.status} · X-Cache ${cache(res)} · ${Math.round(performance.now() - start)} ms`,
  );
  return { id: served.id, cache: cache(res), url };
}
export async function replicas(ctx, file) {
  const count = Math.min(
    ctx.nodes.filter((n) => n.status === 'HEALTHY').length,
    3,
  );
  check(count > 0, 'no healthy edge for replication');
  const result = await poll(
    () => ctx.api.json('/admin/replication/status/' + file.id),
    (r) => r.failed > 0 || r.completed >= count,
    30,
  );
  const bypass = result.jobs.filter(
    (j) => j.lastError === 'Bypassed: Exceeds RAM Limit',
  ).length;
  ctx.info(
    result.completed +
      ' complete, ' +
      bypass +
      ' reported bypass, ' +
      result.failed +
      ' failed',
  );
  check(
    !result.failed &&
      new Set(
        result.jobs
          .filter((j) => j.status === 'COMPLETE')
          .map((j) => j.edgeNodeId),
      ).size === count,
    'incomplete or duplicate jobs',
  );
  if (file.kind !== 'text')
    check(
      bypass === (file.size > 20 * 1024 ** 2 ? count : 0),
      'unexpected 20 MiB replication bypass count',
    );
}
async function playlist(url) {
  const text = await (await send(url)).text();
  check(text.startsWith('#EXTM3U'), 'malformed HLS response');
  const paths = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'));
  check(paths.length, 'empty HLS playlist');
  return paths;
}
export async function streaming(ctx, file) {
  const path = '/admin/transcoding/status/' + file.id;
  let last = '';
  const { transcodes } = await poll(
    () => ctx.api.json(path + '/version/' + file.versionId),
    (data) => {
      const completed = data.transcodes.filter(
        (r) => r.status === 'COMPLETED',
      ).length;
      const progress = completed + '/' + data.totalRecords;
      if (last !== progress) {
        ctx.info('Transcoding · ' + progress + ' completed');
        last = progress;
      }
      return data.transcodes.some((t) => t.masterPlaylistPath);
    },
    600,
  );
  const all = await ctx.api.json(path);
  check(
    all.totalRecords >= transcodes.length &&
      transcodes.every((t) => t.status === 'COMPLETED'),
    'incomplete rendition jobs',
  );
  const master = await ctx.api.json('/download/' + file.id + '/hls', {
    headers: { 'X-Test-Client-Region': ctx.region },
  });
  const masterUrl = signedEdge(master.url, file);
  const variants = await playlist(masterUrl);
  check(
    variants.length === transcodes.length,
    'master count differs from completed jobs',
  );
  const probe = [masterUrl];
  for (const variant of variants) {
    const child = signedEdge(variant, file, masterUrl);
    const segments = await playlist(child);
    const first = signedEdge(segments[0], file, child);
    if (probe.length === 1) probe.push(child, first);
    const res = await send(first);
    const transport = new Uint8Array(await res.arrayBuffer());
    check(
      transport.length >= 188 &&
        transport.length % 188 === 0 &&
        transport[0] === 0x47,
      'invalid MPEG-TS segment',
    );
    ctx.info(
      'Signed variant · ' +
        segments.length +
        ' segments · first ' +
        transport.length +
        ' bytes · ' +
        cache(res),
    );
  }
  if (ctx.admin) {
    const read = async (url, expected, throughProxy = false) => {
      const target = new URL(url);
      if (throughProxy) target.port = '8000';
      const res = await send(target);
      await res.arrayBuffer();
      if (throughProxy)
        check(
          res.headers.get('x-proxy-cache') === 'BYPASS',
          'signed HLS must reach Edge on every request',
        );
      check(
        cache(res) === expected,
        'HLS ' + url.pathname.split('.').pop() + ' expected ' + expected,
      );
    };
    const mumbai = masterUrl.port === '3001';
    for (const url of probe) {
      await read(url, 'HIT');
      if (mumbai) await read(url, 'HIT', true);
    }
    const result = await ctx.api.json('/admin/cache/purge', {
      body: { fileId: file.id },
    });
    check(result.allEdgesConfirmed, 'HLS purge unconfirmed');
    for (const url of probe) await read(url, 'MISS', mumbai);
    if (mumbai) ctx.info('Signed HLS revalidated through Nginx');
    ctx.info('Master, variant and segment evicted');
  }
}
