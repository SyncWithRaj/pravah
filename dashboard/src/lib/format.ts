export const bytes = (n: number | string) => {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '—';
  const i = Math.min(4, Math.max(0, Math.floor(Math.log2(v) / 10)));
  return (
    (v / 1024 ** i).toLocaleString('en-US', {
      maximumFractionDigits: i ? 2 : 0,
    }) +
    ' ' +
    ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
  );
};
export const time = (t: number | string = Date.now()) =>
  new Date(t).toLocaleTimeString('en-GB');
export const date = (t?: string) =>
  t
    ? new Date(t).toLocaleString('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : '—';
export const ratio = (hits: number, misses: number) =>
  hits + misses ? ((hits * 100) / (hits + misses)).toFixed(1) + '%' : '—';
export function safeText(s: string) {
  return s
    .replace(/\bBearer\s+[^\s,"]+/gi, '[private]')
    .replace(
      /https?:\/\/[^\s"]+|prv_live_\S+|eyJ[\w.-]+|[\w.+-]+@[\w.-]+|(?:bearer|password|secret|sig|token|api.key|authorization|credential|signature)\s*[:= ]+\s*[^\s,]+/gi,
      '[private]',
    )
    .slice(0, 400);
}
export function sanitize(data: unknown): unknown {
  if (Array.isArray(data)) return data.slice(0, 20).map(sanitize);
  if (data && typeof data === 'object')
    return Object.fromEntries(
      Object.entries(data).map(([k, v]) => [
        k,
        /auth|secret|password|key|cookie|token|url|path|signature|credential|email|identifier|username|error|message|reason|stack|payload|^sig$/i.test(
          k,
        )
          ? '[redacted]'
          : sanitize(v),
      ]),
    );
  return typeof data === 'string' ? safeText(data) : data;
}
export function headersOf(headers: Headers) {
  return Object.fromEntries(
    [...headers]
      .filter(([key]) =>
        /^(content-(range|type|length|encoding)|etag|x-cdn-[\w-]+|x-cache|x-trace-id|x-request-id|traceparent|cache-control|range|x-test-client-region|accept-ranges)$/.test(
          key,
        ),
      )
      .map(([key, v]) => [key, safeText(v)]),
  );
}
export const cacheState = (headers: Headers) =>
  headersOf(headers)['x-cache'] || 'Unknown';
export function verifiedBytes(states: string[], size: number, chunk: number) {
  return states.reduce(
    (n, state, i) =>
      state === 'Verified' ? n + Math.min(chunk, size - i * chunk) : n,
    0,
  );
}
export function validResume(
  offset: number,
  total: number,
  status: number,
  range: string | null,
) {
  return status === 206 && range === `bytes ${offset}-${total - 1}/${total}`;
}
