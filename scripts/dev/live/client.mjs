import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const core = 'http://127.0.0.1:3000/api/v1';
export const origin = 'http://localhost:8080';
export class CheckError extends Error {}
export function check(value, message) {
  if (!value) throw new CheckError(message);
}
export function reason(error) {
  // Never print exception text from fetch, JSON, WebSocket or the filesystem.
  if (error instanceof CheckError) return error.message;
  if (error?.name === 'TimeoutError') return 'request timed out';
  if (error?.name === 'SyntaxError') return 'expected JSON';
  const code = error?.cause?.code || error?.code;
  return /^[A-Z_0-9]{2,32}$/.test(code || '')
    ? code
    : 'unexpected response or transport failure';
}
export function localUrl(raw, ports, base) {
  let url;
  try {
    url = new URL(raw, base);
  } catch {
    throw new CheckError('invalid destination');
  }
  check(
    url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      ports.includes(Number(url.port)) &&
      !url.username &&
      !url.password,
    'destination outside local Compose ports',
  );
  return url;
}
export async function send(
  url,
  options = {},
  statuses = [200],
  timeout = 30000,
) {
  const res = await fetch(url, {
    ...options,
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(timeout),
  });
  if (!statuses.includes(res.status)) {
    await res.body?.cancel();
    throw new CheckError(
      'HTTP ' + res.status + ' expected ' + statuses.join('/'),
    );
  }
  return res;
}
export class Client {
  async raw(
    path,
    {
      body,
      method = body ? 'POST' : 'GET',
      headers = {},
      key,
      anonymous = false,
      status,
      timeout,
    } = {},
  ) {
    check(path.startsWith('/') && !path.startsWith('//'), 'invalid Core path');
    const h = new Headers(headers);
    if (key) h.set('X-API-Key', key);
    else if (!anonymous && this.token)
      h.set('Authorization', 'Bearer ' + this.token);
    if (body && !(body instanceof FormData)) {
      h.set('Content-Type', 'application/json');
      body = JSON.stringify(body);
    }
    return send(
      core + path,
      { method, headers: h, body },
      status ?? (method === 'POST' ? [200, 201] : [200]),
      timeout,
    );
  }
  async json(path, options) {
    const res = await this.raw(path, options);
    const data = await res.json();
    check(data?.success !== false, 'operation declined by Core');
    return data;
  }
  async expect(path, code, options = {}) {
    const res = await this.raw(path, { ...options, status: [code] });
    await res.body?.cancel();
  }
}

export function hash() {
  return createHash('sha256');
}
export async function verifyBody(res, file) {
  const digest = hash();
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    check(size <= file.size, 'received more bytes than expected');
    digest.update(chunk);
  }
  check(
    size === file.size && digest.digest('hex') === file.digest,
    'download differs from local SHA-256 or size',
  );
  return size;
}
export async function poll(read, ready, seconds) {
  const deadline = Date.now() + seconds * 1000;
  let value;
  do {
    value = await read();
    if (ready(value)) return value;
    await sleep(2000);
  } while (Date.now() < deadline);
  throw new CheckError('condition unmet after ' + seconds + 's');
}

// Minimal Engine.IO v4 WebSocket transport for the default Socket.IO namespace.
// Only record allowlisted event counts. File events must belong to this run.
export class Events {
  ids = new Set();
  counts = new Map();
  connected = false;
  async open(token) {
    const ws = (this.socket = new WebSocket(
      'ws://127.0.0.1:3000/socket.io/?EIO=4&transport=websocket',
    ));
    await new Promise((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        this.connected = false;
        reject(new CheckError('Socket.IO handshake failed'));
      };
      const timer = setTimeout(() => {
        fail();
        ws.close();
      }, 8000);
      ws.onclose = ws.onerror = fail;
      ws.onmessage = ({ data }) => {
        if (typeof data !== 'string') return;
        if (data.startsWith('0')) ws.send('40' + JSON.stringify({ token }));
        if (data === '2') ws.send('3');
        if (data.startsWith('41') || data.startsWith('44')) {
          fail();
          ws.close();
        }
        if (!data.startsWith('42')) return;
        try {
          const [type, payload] = JSON.parse(data.slice(2));
          if (type === 'connection_ack' && payload?.status === 'connected') {
            this.connected = true;
            clearTimeout(timer);
            resolve();
          }
          if (
            type === 'telemetry.throughput' ||
            type === 'edge.health_changed' ||
            ([
              'cache.access',
              'upload.progress',
              'replication.status',
              'cache.invalidated',
              'dlq.alert',
              'replication.repaired',
            ].includes(type) &&
              this.ids.has(payload?.fileId))
          ) {
            this.counts.set(type, 1 + (this.counts.get(type) || 0));
          }
        } catch {
          /* Ignore non-event frames */
        }
      };
    });
  }
  close() {
    this.socket?.close();
  }
}
