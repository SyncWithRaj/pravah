import { QueryClient, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { headersOf, sanitize } from './format.ts';
import type { User } from './types';

export const base = (
  import.meta.env?.VITE_CORE_API_URL ||
  location.protocol + '//' + location.hostname + ':3000/api/v1'
).replace(/\/$/, '');
export const environment =
  import.meta.env?.VITE_ENVIRONMENT ||
  (['localhost', '127.0.0.1'].includes(new URL(base).hostname)
    ? 'Local'
    : 'Remote');
export const queries = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 8000, refetchOnWindowFocus: false },
  },
});
export function store<T>(initial: T) {
  let value = initial;
  const subscribers = new Set<() => void>();
  const read = () => value;
  const subscribe = (f: () => void) => {
    subscribers.add(f);
    return () => {
      subscribers.delete(f);
    };
  };
  return {
    read,
    set: (next: T) => {
      value = next;
      subscribers.forEach((f) => f());
    },
    use: () => useSyncExternalStore(subscribe, read),
  };
}
type Session = { access_token: string; refresh_token: string };
type Entry = {
  at: number;
  method: string;
  path: string;
  duration: number;
  status: number;
  request: Record<string, string>;
  response: unknown;
  input: unknown;
  output: unknown;
};
const key = 'pravah.console.session';
function restore(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
export const auth = store(restore()),
  logs = store<Entry[]>([]),
  notice = store('');
let lifetime = new AbortController();
let rotating: Promise<void> | undefined;
export function save(tokens: Session) {
  const value = {
    access_token: tokens.access_token,
    refresh_token: tokens.refresh_token,
  };
  sessionStorage.setItem(key, JSON.stringify(value));
  auth.set(value);
}
export function logout() {
  lifetime.abort();
  lifetime = new AbortController();
  rotating = undefined;
  sessionStorage.removeItem(key);
  auth.set(null);
  queries.clear();
  logs.set([]);
  notice.set('');
}
export function refresh() {
  if (rotating) return rotating;
  const current = auth.read();
  if (!current) return Promise.reject(new Error('Sign in again'));
  const task = api<Session>('/auth/refresh', {
    data: { refresh_token: current.refresh_token },
    anonymous: true,
  })
    .then((tokens) => {
      if (current === auth.read()) save(tokens);
    })
    .catch((e) => {
      if (current === auth.read()) logout();
      throw e;
    })
    .finally(() => {
      if (rotating === task) rotating = undefined;
    });
  rotating = task;
  return task;
}
type Options = {
  method?: string;
  data?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  anonymous?: boolean;
  timeout?: number;
};
export class ApiError extends Error {
  status: number;
  constructor(status: number) {
    super(
      (
        {
          400: 'Invalid input. Check the fields and try again.',
          401: 'Authentication failed. Check your credentials.',
          403: 'Access denied for this account.',
          404: 'Resource not found.',
          409: 'Conflict. Refresh and check the current state.',
          416: 'Range outside the file.',
          429: 'Rate limit reached. Try again shortly.',
          503: 'Service unavailable. Check healthy edges.',
        } as Record<number, string>
      )[status] ||
        (status
          ? 'Request failed · HTTP ' + status
          : 'Connection failed. Check the service and browser origin.'),
    );
    this.status = status;
  }
}
export async function request(
  path: string,
  o: Options = {},
  binary = false,
): Promise<{ res: Response; data: unknown }> {
  const session = auth.read(),
    start = performance.now(),
    at = Date.now();
  const signal = AbortSignal.any([
    lifetime.signal,
    AbortSignal.timeout(o.timeout ?? 45000),
    ...(o.signal ? [o.signal] : []),
  ]);
  const headers = new Headers(o.headers);
  const form = o.data instanceof FormData;
  const method = o.method ?? (o.data ? 'POST' : 'GET');
  if (o.data && !form) headers.set('Content-Type', 'application/json');
  const send = async () => {
    if (!o.anonymous)
      headers.set('Authorization', 'Bearer ' + auth.read()?.access_token);
    return fetch(base + path, {
      method,
      headers,
      body: form ? (o.data as FormData) : JSON.stringify(o.data),
      signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: binary ? 'follow' : 'error',
    });
  };
  let res: Response | undefined, data: unknown;
  try {
    res = await send();
    if (res.status === 401 && !o.anonymous && !res.redirected) {
      if (auth.read() === session) await refresh();
      signal.throwIfAborted();
      res = await send();
    }
    if (!binary && res.headers.get('content-type')?.includes('json'))
      data = await res.json();
    if (!res.ok) {
      if (res.status === 401 && !o.anonymous && !res.redirected) logout();
      throw new ApiError(res.status);
    }
    if ((data as { success?: boolean })?.success === false)
      throw new Error('Core declined the operation.');
    return { res, data };
  } catch (e) {
    if (signal.aborted) throw new Error('Request cancelled or timed out.');
    if (e instanceof TypeError) throw new ApiError(0);
    throw e;
  } finally {
    if (!signal.aborted) {
      const privateRoute =
        path.startsWith('/auth/') || /\/(signed|hls)\b/.test(path);
      const entry = {
        at,
        method,
        path,
        duration: Math.round(performance.now() - start),
        status: res?.status ?? 0,
        request: {
          ...headersOf(headers),
          ...(headers.has('x-api-key')
            ? { 'x-api-key': '[redacted]' }
            : headers.has('authorization')
              ? { Authorization: 'Bearer [redacted]' }
              : {}),
        },
        response: res ? headersOf(res.headers) : {},
        input:
          o.data === undefined
            ? undefined
            : privateRoute
              ? '[private]'
              : form
                ? '[multipart]'
                : sanitize(o.data),
        output: privateRoute
          ? '[private]'
          : binary
            ? '[binary · time to headers]'
            : res?.ok
              ? sanitize(data)
              : '[error body omitted]',
      };
      logs.set([entry, ...logs.read()].slice(0, 80));
    }
  }
}
export async function api<T>(path: string, o?: Options) {
  return (await request(path, o)).data as T;
}
export const profile = () => api<{ user: User }>('/auth/me');
export function useData<T>(path: string, interval = 0) {
  return useQuery({
    queryKey: [path],
    queryFn: ({ signal }) => api<T>(path, { signal }),
    enabled: !!path,
    refetchInterval: (q) =>
      interval
        ? Math.min(
            60000,
            interval * 2 ** Math.min(q.state.fetchFailureCount, 3),
          )
        : false,
  });
}
export const notifyError = (e: unknown) =>
  notice.set(e instanceof Error ? e.message : 'Operation failed');
export async function copy(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    notice.set('Copied to clipboard');
  } catch {
    notice.set('Clipboard unavailable. Use HTTPS or localhost.');
  }
}
