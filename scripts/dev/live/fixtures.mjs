import {
  mkdirSync,
  openSync,
  closeSync,
  writeSync,
  ftruncateSync,
  lstatSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const MiB = 1024 ** 2;
export const folder = 'testing files';
export const cutoffs = [
  [2, 'edge-storage', 'png'],
  [5, 'upload-parts', 'bin'],
  [12, 'image-preview', 'png'],
  [20, 'replication', 'png'],
  [50, 'single-part', 'bin'],
  [100, 'edge-fill', 'bin'],
  [256, 'browser-buffer', 'bin'],
];
export function casesFor(group) {
  return cutoffs
    .filter(([size]) => group === 'all' || size === Number(group))
    .flatMap(([size, label, ext]) =>
      [-1, 0, 1].map((delta) => ({
        name:
          label +
          '-' +
          size +
          'MiB-' +
          ['below', 'exact', 'above'][delta + 1] +
          '.' +
          ext,
        size: size * MiB + delta,
        limit: size,
        delta,
        type: ext === 'png' ? 'image/png' : 'application/octet-stream',
      })),
    );
}
function uint(value) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(value);
  return b;
}
function chunk(type, data = Buffer.alloc(0)) {
  const payload = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint(data.length), payload, uint(crc32(payload))]);
}
// A valid, lossless PNG test pattern. An ancillary chunk pads the encoded
// size without changing the pixel count or introducing a decompression bomb.
function png(size) {
  const w = 320,
    h = 180,
    pixels = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * (w * 3 + 1) + 1 + x * 3;
      const stripe = Math.floor(x / 40);
      pixels[p] = stripe & 4 ? 220 : 16;
      pixels[p + 1] = stripe & 2 ? 200 : 41;
      pixels[p + 2] = stripe & 1 ? 215 : 56;
    }
  const header = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk(
      'IHDR',
      Buffer.concat([uint(w), uint(h), Buffer.from([8, 2, 0, 0, 0])]),
    ),
    chunk('IDAT', deflateSync(pixels)),
  ]);
  const tail = chunk('IEND');
  const length = size - header.length - tail.length - 12;
  const type = Buffer.from('prAV');
  const checksum = crc32(Buffer.alloc(length), crc32(type));
  return [
    Buffer.concat([header, uint(length), type]),
    Buffer.concat([uint(checksum), tail]),
  ];
}
function createOnce(path, size, write) {
  let fd;
  try {
    fd = openSync(path, 'wx', 0o600);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size !== size)
      throw new Error(
        'Existing fixture differs in size or type. Refusing to overwrite ' +
          path,
      );
    return;
  }
  try {
    ftruncateSync(fd, size);
    write(fd);
  } finally {
    closeSync(fd);
  }
}
export function generate(root = folder) {
  const dir = join(root, 'boundaries');
  mkdirSync(dir, { recursive: true });
  const text = Buffer.from(
    'Pravah CDN | Local delivery test\nVersion 1\n\n' +
      'Mumbai → Virginia → Frankfurt · UTF-8 ✓\n' +
      'Check the original bytes after gzip, signed download and version changes.\n'.repeat(
        32,
      ),
  );
  createOnce(join(root, 'pravah-test.txt'), text.length, (fd) =>
    writeFileSync(fd, text),
  );
  createOnce(join(dir, 'empty.bin'), 0, () => {});
  createOnce(join(dir, 'one-byte.bin'), 1, (fd) =>
    writeSync(fd, Buffer.from('P')),
  );
  for (const item of casesFor('all')) {
    const { name, size, type } = item;
    createOnce(join(dir, name), size, (fd) => {
      if (type === 'image/png') {
        const [first, last] = png(size);
        writeSync(fd, first, 0, first.length, 0);
        writeSync(fd, last, 0, last.length, size - last.length);
      } else {
        // Sparse holes read as zero. Distinct markers expose reordered chunks.
        for (let offset = 0; offset + 32 < size; offset += MiB) {
          const b = Buffer.from('Pravah-' + size + '-' + offset);
          writeSync(fd, b, 0, b.length, offset);
        }
        writeSync(fd, Buffer.from([0xad]), 0, 1, size - 1);
      }
    });
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  generate();
  console.log('Prepared text and 23 exact-size fixtures under ' + folder + '/');
}
