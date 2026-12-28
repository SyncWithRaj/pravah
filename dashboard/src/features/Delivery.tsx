import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Repeat2, Send, StopCircle } from 'lucide-react';
import { useApp } from '../app/context';
import { Empty, Facts, Panel, Picker, Status } from '../components/ui';
import { notice, request, store } from '../lib/api';
import { bytes, cacheState, headersOf, time } from '../lib/format';

import { Purge } from './Overview';

export const regions = [
  'ap-south-1',
  'us-east-1',
  'eu-central-1',
  'ap-northeast-1',
  'us-west-2',
  'eu-west-1',
  'sa-east-1',
  'ap-southeast-1',
];
interface RecordEntry {
  at: number;
  id: string;
  version?: string;
  path: string;
  region: string;
  range: string;
  status: number;
  headers: Record<string, string>;
  size: number;
  duration: number;
  headersMs: number;
  ttfb?: number;
  redirected: boolean;
  cache: string;
}
export const results = store<RecordEntry[]>([]);
const ms = (n?: number) => (n == null ? 'Unavailable' : n.toFixed(1) + ' ms');
export function Explorer({ compact = false }: { compact?: boolean }) {
  const { file, nodes, present } = useApp();
  const [region, choose] = useState(nodes.data?.nodes[0]?.region || regions[0]),
    [range, setRange] = useState(''),
    [busy, set] = useState(false);
  const control = useRef<AbortController>();
  useEffect(() => () => control.current?.abort(), []);
  const rows = results
    .use()
    .filter((r) => r.id === file?.id && r.version === file?.currentVersionId);
  const [last, prev] = rows;
  const [error, fail] = useState('');
  const send = async (location: string, partial: string) => {
    if (!file?.currentVersion || busy) return;
    if (partial && !/^\d+-\d*$/.test(partial)) {
      notice.set('Enter a byte range like 0-1023');
      return;
    }
    set(true);
    fail('');
    const start = performance.now(),
      at = Date.now(),
      path = '/download/' + file.id;
    const controller = new AbortController();
    control.current = controller;
    try {
      const { res } = await request(
        path,
        {
          headers: {
            ...(location && { 'X-Test-Client-Region': location }),
            ...(partial && { Range: 'bytes=' + partial }),
          },
          signal: controller.signal,
          timeout: 600000,
        },
        true,
      );
      const headersMs = performance.now() - start;
      const reader = res.body?.getReader();
      let size = 0;
      if (reader)
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
        }
      const duration = performance.now() - start;
      const timing = performance
        .getEntriesByType('resource')
        .filter((e) => e.startTime >= start && e.name.endsWith(path))
        .at(-1) as PerformanceResourceTiming | undefined;
      const ttfb =
        timing?.responseStart && timing.responseStart > timing.startTime
          ? timing.responseStart - timing.startTime
          : undefined;
      const entry = {
        id: file.id,
        version: file.currentVersionId,
        path,
        at,
        region: location,
        range: partial,
        headers: headersOf(res.headers),
        status: res.status,
        redirected: res.redirected,
        size,
        duration,
        headersMs,
        ttfb,
        cache: cacheState(res.headers),
      };
      results.set([entry, ...results.read()].slice(0, 40));
    } catch (e) {
      if (!controller.signal.aborted)
        fail(e instanceof Error ? e.message : 'Request failed');
    } finally {
      set(false);
    }
  };
  return (
    <Panel
      title="Request explorer"
      focus
      tools={
        !!rows.length && (
          <button className="text" onClick={() => results.set([])}>
            Clear history
          </button>
        )
      }
    >
      <div className="pad stack">
        <Picker />
        <div className="controls">
          <label>
            Client region
            <select value={region} onChange={(e) => choose(e.target.value)}>
              {[
                ...new Set([
                  ...(nodes.data?.nodes || []).map((n) => n.region),
                  ...regions,
                ]),
              ].map((r) => (
                <option key={r}>{r}</option>
              ))}
              <option value="">Core · no region</option>
            </select>
          </label>
          {!compact && (
            <label>
              Byte range
              <input
                value={range}
                placeholder="Full file"
                onChange={(e) => setRange(e.target.value)}
              />
            </label>
          )}
        </div>
        <div className="row">
          {busy ? (
            <button onClick={() => control.current?.abort()}>
              <StopCircle />
              Stop
            </button>
          ) : (
            <>
              <button
                disabled={!file?.currentVersion}
                className="primary"
                onClick={() => void send(region, range)}
              >
                <Send />
                Send request
              </button>
              <button
                disabled={!last}
                onClick={() => void send(last.region, last.range)}
              >
                <Repeat2 />
                Repeat
              </button>
              {!compact && (
                <button
                  disabled={!file?.currentVersion}
                  onClick={() => {
                    const v =
                      range ||
                      '0-' +
                        Math.min(1023, Number(file?.currentVersion?.size) - 1);
                    setRange(v);
                    void send(region, v);
                  }}
                >
                  Test range
                </button>
              )}
            </>
          )}
        </div>
        {error && <p role="alert">{error}</p>}
        {last ? (
          <>
            <div className="flow">
              {[
                'Browser',
                'Core API',
                last.redirected ? 'Redirect followed' : 'Direct response',
                last.headers['x-cdn-edge'],
                last.cache === 'PEER_HIT'
                  ? 'Peer fill'
                  : last.cache === 'MISS' && last.headers['x-cdn-edge']
                    ? 'Origin fill'
                    : last.cache,
                last.status + ' · ' + bytes(last.size),
              ]
                .filter(Boolean)
                .map((s, i) => (
                  <span key={i}>
                    {i !== 0 && <ArrowRight />}
                    <b>{s}</b>
                  </span>
                ))}
            </div>
            <p>
              GET {last.path} · {time(last.at)} · {last.region || 'Core'}{' '}
              {last.range && '· bytes=' + last.range}
            </p>
            <Facts
              values={{
                'Serving edge': last.headers['x-cdn-edge'],
                Region: last.headers['x-cdn-region'],
                Cache: <Status value={last.cache} />,
                Duration: ms(last.duration),
                ...(!compact && {
                  'Time to headers': ms(last.headersMs),
                  'TTFB · Resource Timing': ms(last.ttfb),
                  'Content type': last.headers['content-type'],
                  'Content range': last.headers['content-range'],
                  ETag: last.headers.etag,
                  'Trace ID': last.headers['x-trace-id'],
                }),
              }}
            />
            {!present && (
              <details>
                <summary>Response headers</summary>
                <pre>{JSON.stringify(last.headers, null, 2)}</pre>
              </details>
            )}
          </>
        ) : (
          <p>
            Send a real GET with browser caching disabled. Repeat it to compare
            responses.
          </p>
        )}
        {!compact && (
          <>
            <p>
              Redirect status, signature and routing strategy are hidden by
              Fetch. HTTP 206 means partial content. Only X-Cache identifies
              cache state.
            </p>
            {file && <Purge id={file.id} />}
          </>
        )}
      </div>
      {prev && !compact && <Comparison />}
    </Panel>
  );
}
export function Comparison() {
  const { file } = useApp();
  const items = results
    .use()
    .filter((r) => r.id === file?.id && r.version === file?.currentVersionId)
    .slice(0, 2)
    .reverse();
  return (
    <div className="scroll">
      {!items.length ? (
        <Empty>Request timeline · send a delivery request to begin.</Empty>
      ) : (
        <table>
          <thead>
            <tr>
              {[
                'Request',
                'Region hint',
                'Serving edge',
                'Status',
                'Cache',
                'Body',
                'Headers',
                'Duration',
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.at}>
                <td>
                  {time(r.at)} {r.range || 'Full'}
                </td>
                <td>{r.region || 'Core'}</td>
                <td>{r.headers['x-cdn-edge'] || '—'}</td>
                <td>{r.status}</td>
                <td>
                  <Status value={r.cache} />
                </td>
                <td>{bytes(r.size)}</td>
                <td>{ms(r.headersMs)}</td>
                <td>{ms(r.duration)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
