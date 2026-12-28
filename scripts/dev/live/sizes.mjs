import { execFile } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { check } from './client.mjs';
import { casesFor, folder, MiB } from './fixtures.mjs';
import { metadata, upload } from './files.mjs';
import { direct, edge, replicas } from './delivery.mjs';

// Runs inside the serving container. The password stays there. Only read the
// exact keys and disk path for this run's file, never enumerate other content.
const inspectCache = `
const fs=require('node:fs'),Redis=require('ioredis'),env=process.env;
const db=new Redis({host:env.REDIS_HOST,port:Number(env.REDIS_PORT||6379),db:Number(env.REDIS_DB||0),password:env.REDIS_PASSWORD,maxRetriesPerRequest:1});
db.on('error',()=>{});
(async()=>{
  const key='file:'+process.argv[1]+':1';
  const meta=await db.hgetall(key+':meta');
  const ram=await db.strlen(key+':data');
  const path=(env.CACHE_DISK_PATH||'/tmp/pravah-disk-cache')+'/'+process.argv[1]+'/v1/content.bin';
  const disk=fs.existsSync(path)?fs.statSync(path).size:0;
  console.log(JSON.stringify({ram,disk,backed:meta.isDiskBacked,threshold:Number(env.DISK_CACHE_THRESHOLD_BYTES||2097152)}));
})().catch(()=>{process.exitCode=1}).finally(()=>db.disconnect());
`;
async function residency(ctx, file, served) {
  const service = new Map([
    ['edge-node-01', 'edge-app'],
    ['edge-node-02', 'edge-node-02'],
    ['edge-node-03', 'edge-node-03'],
  ]).get(served.id);
  check(service, 'unknown Compose service');
  const { stdout } = await promisify(execFile)(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      '-w',
      '/app/apps/edge',
      service,
      'node',
      '-e',
      inspectCache,
      file.id,
    ],
    { timeout: 12000 },
  );
  const { ram, disk, backed, threshold } = JSON.parse(stdout);
  ctx.info(
    'Observed data bytes · Redis ' + Number(ram) + ' · disk ' + Number(disk),
  );
  if (file.size > 100 * MiB)
    check(
      !ram && !disk && backed === undefined,
      'unexpected cache entry above 100 MiB',
    );
  else if (file.size >= threshold)
    check(
      disk === file.size && !ram && backed === '1',
      'expected disk-backed object',
    );
  else
    check(
      ram === file.size && !disk && backed === '0',
      'expected Redis-backed object',
    );
}
export async function boundaries(ctx, group) {
  const { api, test, info } = ctx;
  const cases = casesFor(group);
  check(cases.length, 'unknown size group');
  const invalid = {
    name: ctx.run + '-invalid.bin',
    mimeType: 'application/octet-stream',
    totalSize: 1,
    totalChunks: 1,
  };
  for (const [label, fields] of [
    ['zero bytes', { totalSize: 0 }],
    ['zero chunks', { totalChunks: 0 }],
    ['10,001 chunks', { totalChunks: 10001 }],
  ]) {
    await test('Init rejects ' + label, () =>
      api.expect('/upload/init', 400, { body: { ...invalid, ...fields } }),
    );
  }
  cases.unshift({
    name: 'one-byte.bin',
    size: 1,
    type: 'application/octet-stream',
  });
  for (const item of cases) {
    const label = item.name;
    const file = await test(label + ' · upload and assembly', async () => {
      const blob = await openAsBlob(join(folder, 'boundaries', item.name), {
        type: item.type,
      });
      check(blob.size === item.size, 'fixture changed size');
      return upload(ctx, {
        name: ctx.run + '-' + label,
        kind: 'boundary',
        blob,
        singlePart: item.limit === 50 && item.delta < 0,
        tryOversize: item.limit === 50 && item.delta >= 0,
      });
    });
    if (!file) continue;
    await test(label + ' · metadata', () => metadata(api, file));
    await test(label + ' · Core SHA-256 and ETag', () => direct(ctx, file));
    if (ctx.admin)
      await test(label + ' · replica jobs', () => replicas(ctx, file));
    if (item.limit === 12 || item.limit === 256)
      info(
        'Browser check · ' +
          (item.limit === 12
            ? 'Preview image'
            : 'download without file picker') +
          (item.delta > 0 ? ' blocked' : ' allowed'),
      );
    if (!ctx.region || item.limit === 256) continue;
    const result = await test(label + ' · signed edge bytes', () =>
      edge(ctx, file, ctx.region),
    );
    const repeat = await test(label + ' · repeated edge bytes', () =>
      edge(ctx, file, ctx.region),
    );
    if (result && repeat && [2, 20, 100].includes(item.limit)) {
      await test(label + ' · actual cache residency', () =>
        residency(ctx, file, repeat),
      );
      await test(label + ' · repeated X-Cache', () =>
        check(
          repeat.cache === (file.size > 100 * MiB ? 'MISS' : 'HIT'),
          'unexpected repeated cache result',
        ),
      );
    }
  }
}
