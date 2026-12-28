import { openAsBlob } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { check, hash } from './client.mjs';

const types = {
  video: {
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mkv: 'video/x-matroska',
    avi: 'video/x-msvideo',
  },
  image: {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
  },
  text: { txt: 'text/plain' },
};
export const chunkSize = 5 * 1024 ** 2;
export async function samples(folder, run) {
  const entries = (await readdir(folder, { withFileTypes: true })).filter(
    (e) => e.isFile() && !e.name.startsWith('.'),
  );
  const files = [];
  for (const [kind, extensions] of Object.entries(types)) {
    const matches = entries.filter((e) =>
      Object.hasOwn(extensions, extname(e.name).slice(1).toLowerCase()),
    );
    check(
      matches.length === 1,
      'expected exactly one ' +
        kind +
        ' file (' +
        Object.keys(extensions).join(', ') +
        ')',
    );
    const name = matches[0].name;
    const ext = extname(name).slice(1).toLowerCase();
    const blob = await openAsBlob(join(folder, name), {
      type: extensions[ext],
    });
    check(
      blob.size > 0 && blob.size <= chunkSize * 10000,
      kind + ' file empty or too large',
    );
    files.push({ kind, blob, name: run + '-' + kind + '.' + ext });
  }
  return files;
}

export async function upload(ctx, file, parent) {
  const { api, events, info } = ctx;
  const { blob, name } = file;
  const stride = file.singlePart ? blob.size : chunkSize;
  const totalChunks = Math.ceil(blob.size / stride);
  const session = await api.json(
    parent ? '/upload/' + parent + '/versions' : '/upload/init',
    {
      body: { name, mimeType: blob.type, totalSize: blob.size, totalChunks },
    },
  );
  const id = session.fileId;
  check(
    /^[a-f0-9-]{36}$/i.test(id) &&
      (!parent || id === parent) &&
      session.totalChunks === totalChunks,
    'unexpected upload session',
  );
  events.ids.add(id);
  const status = () => api.json('/upload/status/' + id);
  const digest = hash();
  const put = async (index, chunk, checksum) => {
    const body = new FormData();
    body.append('file', new Blob([chunk], { type: blob.type }), name);
    body.append('checksum', checksum);
    const path = '/upload/' + id + '/chunk/' + index;
    const result = await api.json(path, {
      method: 'PUT',
      body,
      timeout: 120000,
    });
    check(
      result.chunkIndex === index && result.uploadedChunks === index + 1,
      'unexpected chunk acknowledgement',
    );
  };
  if (file.tryOversize) {
    await ctx.test(
      'Single multipart part of ' + blob.size + ' bytes rejected with 413',
      async () => {
        const body = new FormData();
        const sha = hash();
        for await (const data of blob.stream()) sha.update(data);
        body.append('file', blob, name);
        body.append('checksum', sha.digest('hex'));
        await api.expect('/upload/' + id + '/chunk/0', 413, {
          method: 'PUT',
          body,
          timeout: 120000,
        });
        check(
          (await status()).verifiedChunks.length === 0,
          'oversize part counted as verified',
        );
      },
    );
  }
  let i = 0;
  while (i < totalChunks) {
    const chunk = new Uint8Array(
      await blob.slice(i * stride, (i + 1) * stride).arrayBuffer(),
    );
    digest.update(chunk);
    const checksum = hash().update(chunk).digest('hex');
    if (file.kind === 'text' && !parent && i === 0) {
      await ctx.test('Reject incorrect SHA-256 before retry', async () => {
        const body = new FormData();
        body.append('file', new Blob([chunk]), name);
        body.append(
          'checksum',
          (checksum[0] === '0' ? '1' : '0') + checksum.slice(1),
        );
        await api.expect('/upload/' + id + '/chunk/0', 400, {
          method: 'PUT',
          body,
        });
        check(
          (await status()).verifiedChunks.length === 0,
          'invalid part marked verified',
        );
      });
    }
    await put(i, chunk, checksum);
    if (i === 0 && file.kind === 'image') {
      await ctx.test('Duplicate PUT counts once', () =>
        put(i, chunk, checksum),
      );
    }
    if (i === 0 && totalChunks > 1) {
      const saved = await status();
      check(
        saved.totalChunks === totalChunks &&
          saved.verifiedChunks.length === 1 &&
          saved.verifiedChunks[0] === 0,
        'server resume position incorrect',
      );
      i = saved.verifiedChunks[0] + 1;
      info(
        'Resuming at chunk ' +
          (i + 1) +
          ' of ' +
          totalChunks +
          ' from server status',
      );
    } else i++;
    if (i === totalChunks || i % 10 === 0)
      info(name + ' · ' + i + '/' + totalChunks + ' acknowledged');
  }
  const saved = await status();
  check(
    saved.verifiedChunks.length === totalChunks &&
      saved.verifiedChunks.every((index, n) => index === n),
    'server missing chunks',
  );
  const done = await api.json('/upload/complete', {
    body: { fileId: id },
    timeout: 300000,
  });
  check(
    done.status === 'COMPLETED' && done.fileId === id,
    'assembly not confirmed',
  );
  return {
    ...file,
    id,
    digest: digest.digest('hex'),
    size: blob.size,
    version: parent ? 2 : 1,
  };
}

export async function metadata(api, file) {
  const path = '/metadata/files/' + file.id;
  const detail = await api.json(path);
  check(
    detail.name === file.name &&
      Number(detail.totalSize) === file.size &&
      detail.status === 'COMPLETED' &&
      detail.mimeType === file.blob.type &&
      detail.currentVersion.versionNumber === file.version,
    'file details differ from input',
  );
  const versions = await api.json(path + '/versions');
  check(
    versions.length === file.version &&
      versions.some(
        (v) =>
          v.id === detail.currentVersionId &&
          v.versionNumber === file.version &&
          v.isCompressed === (file.kind === 'text'),
      ),
    'unexpected version or gzip metadata',
  );
  file.versionId = detail.currentVersionId;
  const page = await api.json('/metadata/files?page=1&limit=50');
  check(
    page.meta.page === 1 && page.data.some((row) => row.id === file.id),
    'file missing on first page',
  );
}

export async function removeProbe(ctx) {
  const name = ctx.run + '-delete.txt';
  const file = await upload(ctx, {
    name,
    kind: 'probe',
    blob: new Blob(['Disposable deletion test'], { type: 'text/plain' }),
  });
  const path = '/metadata/files/' + file.id;
  const detail = await ctx.api.json(path);
  check(
    detail.name === name &&
      detail.id === file.id &&
      detail.ownerId === ctx.user.id,
    'refusing to delete unverified probe',
  );
  await ctx.api.json(path, { method: 'DELETE' });
  await ctx.api.expect(path, 404);
}
