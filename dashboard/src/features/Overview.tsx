import { useEffect, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Activity as Pulse,
  ArrowUpRight,
  Box,
  Database,
  FileStack,
  Globe2,
  HardDrive,
  Pause,
  Play,
  Radio,
  Server,
  Signal,
} from 'lucide-react';
import { go, useApp } from '../app/context';
import { Chart } from '../components/Chart';
import { Empty, Panel, Status, Facts } from '../components/ui';
import { api, useData } from '../lib/api';
import { purgeSummary, type PurgeResponse } from '../lib/purge';
import { bytes, ratio, time } from '../lib/format';
import type { Activity, Jobs } from '../lib/types';
import { Network, NodeList } from './Network';
import { Action } from '../components/ui';

export function Metrics() {
  const { samples, nodes, catalog, connected, canUpload, events } = useApp();
  const last = samples.at(-1),
    health = nodes.data,
    files = catalog.data;
  const metrics: [LucideIcon, string, string | number, string][] = canUpload
    ? [
        [
          Signal,
          'Cache requests',
          last ? (last.totalHits + last.totalMisses).toLocaleString() : '—',
          'Cache access events since the Core process started',
        ],
        [
          Database,
          'Cache hit ratio',
          last ? ratio(last.totalHits, last.totalMisses) : '—',
          'Core counts peer fills as hits. No ratio without traffic.',
        ],
        [
          HardDrive,
          'Reported volume',
          last ? bytes(last.totalBytesDelivered) : '—',
          'Sum of reported cache event bytes. Core misses report zero.',
        ],
      ]
    : [
        [
          Radio,
          'Session events',
          events.length,
          'Latest 200 authorized events',
        ],
        [
          Box,
          'Telemetry',
          connected ? 'Online' : 'Offline',
          'Server acknowledgement',
        ],
      ];
  metrics.push(
    [
      Globe2,
      'Healthy edges',
      health ? health.healthy + ' / ' + health.total : '—',
      'Healthy of registered nodes',
    ],
    [
      FileStack,
      'Your files',
      files?.meta.total ?? '—',
      'Owned file records including uploads',
    ],
  );
  return (
    <div className="metrics">
      {metrics.map(([Icon, label, value, hint]) => {
        return (
          <div key={label} tabIndex={0} title={hint} className="metric">
            <div className="row">
              <Icon />
              {label}
            </div>
            <strong>{value}</strong>
          </div>
        );
      })}
    </div>
  );
}
type Kind = 'requestsPerSecond' | 'bandwidthBps' | 'ratio' | 'latency';
export function Traffic({ initial = 'requestsPerSecond' }: { initial?: Kind }) {
  const { samples, events, connected } = useApp();
  const [kind, set] = useState<Kind>(initial),
    [minutes, range] = useState(5);
  const labels = {
    requestsPerSecond: 'Requests',
    bandwidthBps: 'Bandwidth',
    ratio: 'Hit ratio',
    latency: 'Latency',
  };
  const points =
    kind === 'latency'
      ? events
          .filter((e) => e.latency !== undefined)
          .reverse()
          .map((e) => ({ at: e.at, value: e.latency! }))
      : samples
          .filter((s) => kind !== 'ratio' || s.totalHits + s.totalMisses)
          .map((s) => ({
            at: s.at,
            value:
              kind === 'ratio'
                ? (100 * s.totalHits) / (s.totalHits + s.totalMisses)
                : s[kind],
          }));
  const format = (n: number) =>
    kind === 'bandwidthBps'
      ? bytes(n) + '/s'
      : +n.toFixed(1) +
        (kind === 'ratio' ? '%' : kind === 'latency' ? ' ms' : ' req/s');
  const latest = points.at(-1);
  return (
    <Panel
      className="traffic"
      title={
        <>
          <Pulse />
          Cache traffic
        </>
      }
      focus
      tools={
        <select
          aria-label="Session window"
          value={minutes}
          onChange={(e) => range(+e.target.value)}
        >
          {[1, 5, 15].map((n) => (
            <option key={n} value={n}>
              Last {n} min
            </option>
          ))}
        </select>
      }
    >
      <div className="pad stack">
        <div className="segments">
          {(Object.keys(labels) as Kind[]).map((k) => (
            <button key={k} aria-pressed={kind === k} onClick={() => set(k)}>
              {labels[k]}
            </button>
          ))}
        </div>
        <div className="between">
          <strong>{latest ? format(latest.value) : '—'}</strong>
          <small>
            {connected ? 'Session' : 'Disconnected'} ·{' '}
            {kind === 'latency'
              ? 'cache event'
              : kind === 'ratio'
                ? 'process ratio'
                : '2s samples'}
          </small>
        </div>
        <Chart
          points={points.filter((p) => p.at >= Date.now() - minutes * 60000)}
          format={format}
        />
      </div>
    </Panel>
  );
}
export function ActivityFeed({
  short = false,
  file,
}: {
  short?: boolean;
  file?: string;
}) {
  const { events, present } = useApp();
  const [frozen, set] = useState<Activity[]>(),
    [filter, change] = useState('');
  const rows = (frozen || events).filter(
    (e) =>
      (!file || e.file === file) &&
      [e.type, e.description, e.file, e.edge, e.severity]
        .join(' ')
        .toLowerCase()
        .includes(filter.toLowerCase()),
  );
  return (
    <Panel
      title={
        <>
          <Radio />
          Live activity
        </>
      }
      tools={
        short ? (
          <button className="text" onClick={() => go('activity')}>
            View all <ArrowUpRight />
          </button>
        ) : (
          <button onClick={() => set(frozen ? undefined : events)}>
            {frozen ? (
              <>
                <Play />
                Resume
              </>
            ) : (
              <>
                <Pause />
                Pause
              </>
            )}
          </button>
        )
      }
    >
      {!short && (
        <div className="pad">
          <input
            type="search"
            aria-label="Filter events"
            placeholder="Filter by event, severity, file or edge"
            value={filter}
            onChange={(e) => change(e.target.value)}
          />
        </div>
      )}
      {!rows.length ? (
        <Empty>
          {filter
            ? 'No matching events.'
            : 'Authorized events appear here as they arrive.'}
        </Empty>
      ) : (
        rows.slice(0, short ? 5 : 200).map((e, i) => (
          <details key={e.at + '-' + i} className="event">
            <summary>
              <i className={e.severity} />
              <div>
                <b>{e.description}</b>
                <small>
                  {e.type} {e.edge || e.file?.slice(0, 8)}
                </small>
              </div>
              <time>{time(e.at)}</time>
            </summary>
            {!present && <pre>{JSON.stringify(e.details, null, 2)}</pre>}
          </details>
        ))
      )}
    </Panel>
  );
}
export function ActivityCharts() {
  const { events, nodes } = useApp();
  const [counts, record] = useState<{ at: number; value: number }[]>([]);
  useEffect(() => {
    if (!nodes.data || nodes.error) return;
    const point = { at: nodes.dataUpdatedAt, value: nodes.data.healthy };
    record((old) =>
      old.at(-1)?.at === point.at ? old : [...old.slice(-179), point],
    );
  }, [nodes.data, nodes.dataUpdatedAt, nodes.error]);
  const attempts = events
    .filter((e) => e.type === 'replication.status')
    .reverse();
  return (
    <div className="equal">
      <Panel
        title="Healthy nodes"
        tools={<small>While open · 5s checks</small>}
      >
        <div className="pad">
          <Chart points={counts} />
        </div>
      </Panel>
      <Panel
        title="Replication events"
        tools={<small>Cumulative · retained feed</small>}
      >
        <div className="pad">
          <Chart
            points={attempts.map((event, i) => ({
              at: event.at,
              value: i + 1,
            }))}
          />
        </div>
      </Panel>
    </div>
  );
}
export function CacheStats() {
  const { samples, events } = useApp();
  const last = samples.at(-1),
    hits = last?.totalHits ?? 0,
    misses = last?.totalMisses ?? 0,
    total = hits + misses;
  const access = events.filter((e) => e.type === 'cache.access');
  return (
    <Panel title="Cache performance" tools={<small>Core process</small>}>
      <div className="pad row cacheStats">
        <div
          className="ring"
          style={{
            background:
              'conic-gradient(var(--accent) ' +
              (total ? (hits / total) * 100 : 0) +
              '%, ' +
              (total ? 'var(--amber)' : 'var(--line)') +
              ' 0)',
          }}
        >
          <b>{ratio(hits, misses)}</b>
        </div>
        <Facts
          values={{
            'Hits incl. peer': last ? hits : '—',
            Misses: last ? misses : '—',
            'Peer fills in feed': access.filter((e) =>
              e.description.startsWith('PEER_FILL'),
            ).length,
            'Edge misses in feed': access.filter(
              (e) => e.edge && e.description.startsWith('MISS'),
            ).length,
          }}
        />
      </div>
    </Panel>
  );
}
export function Purge({ id }: { id: string }) {
  const { admin, present } = useApp();
  if (!admin || present) return null;
  return <FilePurge key={id} id={id} />;
}

function FilePurge({ id }: { id: string }) {
  const [result, set] = useState('');
  return (
    <div className="row">
      <Action
        disabled={!id}
        confirmText={
          'Purge cached versions of ' + id + ' from all registered edges?'
        }
        variant="danger"
        onClick={async () => {
          set('Waiting for edge confirmations…');
          try {
            const response = await api<PurgeResponse>('/admin/cache/purge', {
              data: { fileId: id },
            });
            set(time(Date.now()) + ' · ' + purgeSummary(response));
          } catch (e) {
            set('Request unconfirmed');
            throw e;
          }
        }}
      >
        Purge cache
      </Action>
      <small role="status">{result}</small>
    </div>
  );
}
export function Warnings() {
  const { admin, nodes, catalog, connected } = useApp();
  const failed = useData<Jobs>(admin ? '/admin/replication/failed' : '', 30000);
  const issues = [
    nodes.error && 'Edge health unavailable',
    catalog.error && 'Catalog unavailable',
    nodes.data &&
      nodes.data.total > nodes.data.healthy &&
      'Some nodes are not healthy',
    failed.data?.jobs.length &&
      failed.data.jobs.length + ' failed replication jobs',
    failed.error && 'Replication check unavailable',
    !connected && 'Telemetry disconnected · showing last samples',
  ].filter(Boolean);
  return issues.length ? (
    <div className="warning">{issues.join(' · ')}</div>
  ) : null;
}
export function Overview() {
  const { catalog, canUpload } = useApp();
  return (
    <>
      <Metrics />
      <Warnings />
      <div className="split">
        <Network />
        {canUpload ? <Traffic /> : <ActivityFeed short />}
      </div>
      <div className="split">
        <NodeList />
        {canUpload ? <ActivityFeed short /> : <Health />}
      </div>
      <div className="split">
        <Panel
          title="Recent content"
          tools={
            <button className="text" onClick={() => go('files')}>
              All files <ArrowUpRight />
            </button>
          }
        >
          {catalog.data?.data.length ? (
            catalog.data.data.slice(0, 5).map((f) => (
              <div className="between line" key={f.id}>
                <b>{f.name}</b>
                <small>{bytes(f.totalSize)}</small>
                <Status value={f.status} />
              </div>
            ))
          ) : (
            <Empty>No files on this page.</Empty>
          )}
        </Panel>
        {canUpload && <CacheStats />}
      </div>
    </>
  );
}
export function Health() {
  const { connected, nodes } = useApp();
  const core = useData<{ status: string; timestamp: string }>('/health', 15000);
  return (
    <Panel
      title={
        <>
          <Server />
          Service checks
        </>
      }
    >
      <div className="pad">
        <Facts
          values={{
            'Core health': (
              <Status
                value={
                  core.data?.status || (core.error ? 'Unavailable' : 'Checking')
                }
              />
            ),
            'Core timestamp': core.data ? time(core.data.timestamp) : '—',
            Socket: <Status value={connected ? 'Connected' : 'Disconnected'} />,
            Degraded: nodes.data?.degraded,
            Down: nodes.data?.down,
          }}
        />
      </div>
    </Panel>
  );
}
