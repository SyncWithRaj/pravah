import { useState } from 'react';
import { useApp } from '../app/context';
import {
  Action,
  Empty,
  Loading,
  Panel,
  Picker,
  Status,
} from '../components/ui';
import { api, notice, queries, useData } from '../lib/api';
import type { Job, Jobs } from '../lib/types';
import { date, safeText } from '../lib/format';

export function Replicas({ id }: { id: string }) {
  const { nodes, admin } = useApp();
  const q = useData<Jobs>(
    admin && id ? '/admin/replication/status/' + id : '',
    10000,
  );
  if (!admin) return null;
  if (!id) return <Empty>Select completed content to inspect placement.</Empty>;
  if (q.isPending) return <Loading />;
  if (!q.data) return <Empty>{q.error?.message}</Empty>;
  const data = q.data;
  const skipped = (job: Job) => job.lastError?.startsWith('Bypassed:');
  const healthy = data.jobs.filter(
    (j) =>
      !skipped(j) &&
      j.status === 'COMPLETE' &&
      nodes.data?.nodes.some(
        (n) => n.id === j.edgeNodeId && n.status === 'HEALTHY',
      ),
  ).length;
  return (
    <div className="stack">
      <div className="between">
        <h3>Replica jobs</h3>
        <small>
          {data.completed} complete · {data.pending + data.inProgress} pending /
          running · {data.failed} failed
        </small>
      </div>
      <div className="replicas">
        {nodes.data?.nodes.map((n) => {
          const job = data.jobs.find((j) => j.edgeNodeId === n.id);
          return (
            <div key={n.id}>
              <small>{n.region}</small>
              <b>{n.name}</b>
              <Status
                value={
                  job && skipped(job) ? 'Bypassed' : job?.status || 'Unassigned'
                }
              />
              <small>
                {n.status} · {job?.attempts ?? 0} attempts
              </small>
            </div>
          );
        })}
      </div>
      <div className="between">
        {nodes.data && (
          <Status value={healthy < 3 ? 'Below target' : 'Complete'} />
        )}
        <small>
          {nodes.data ? healthy : '—'} healthy / 3 target · cache residency
          unconfirmed
        </small>
      </div>
    </div>
  );
}
async function operate(path: string, data?: object) {
  const result = await api<{
    replayedCount?: number;
    dispatchedJobsCount?: number;
    repairedFilesCount?: number;
  }>(path, { method: 'POST', data });
  notice.set(
    result.replayedCount !== undefined
      ? result.replayedCount + ' events replayed'
      : result.dispatchedJobsCount !== undefined
        ? result.dispatchedJobsCount +
          ' jobs dispatched across ' +
          result.repairedFilesCount +
          ' files'
        : 'Job requeued',
  );
  await queries.invalidateQueries();
}
function JobList({ rows, dlq = false }: { rows: Job[]; dlq?: boolean }) {
  if (!rows.length) return <Empty>No failed jobs reported.</Empty>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>File</th>
            <th>Node</th>
            <th>Attempts</th>
            <th>Updated</th>
            <th>Failure</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((j) => (
            <tr key={j.id}>
              <td>{j.fileName || j.fileId}</td>
              <td>{j.edgeNodeName || j.edgeNodeId}</td>
              <td>{j.attempts}</td>
              <td>{date(j.deadLetterAt || j.updatedAt)}</td>
              <td>
                <details>
                  <summary>Details</summary>
                  <pre>
                    {safeText(
                      j.lastError ||
                        j.deadLetterReason ||
                        'No details supplied',
                    )}
                  </pre>
                </details>
              </td>
              <td>
                <Action
                  confirmText="Requeue this replication job?"
                  onClick={() =>
                    operate(
                      dlq ? '/admin/dlq/replay' : '/admin/replication/retry',
                      { replicationId: j.id },
                    )
                  }
                >
                  {dlq ? 'Replay' : 'Retry'}
                </Action>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
function Distribution() {
  const { catalog, nodes, select } = useApp();
  const rows =
    catalog.data?.data.filter((f) => f.currentVersion && f.replications) || [];
  if (!rows.length || !nodes.data) return null;
  const counts = nodes.data.nodes.map((n) => [
    n.name,
    rows.filter((f) =>
      f.replications?.some(
        (j) => j.edgeNodeId === n.id && j.status === 'COMPLETE',
      ),
    ).length,
  ]);
  return (
    <Panel title="Distribution · current catalog page">
      <div className="pad row">
        {counts.map(([name, count]) => (
          <span className="badge neutral" key={name}>
            {name} · {count} complete
          </span>
        ))}
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Healthy complete</th>
              <th>In flight</th>
              <th>Failed</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((f) => {
              const jobs = f.replications!;
              const bypass = Number(f.currentVersion?.size) > 20 * 1024 ** 2;
              const healthy = jobs.filter(
                (j) =>
                  j.status === 'COMPLETE' &&
                  nodes.data.nodes.some(
                    (n) => n.id === j.edgeNodeId && n.status === 'HEALTHY',
                  ),
              ).length;
              return (
                <tr key={f.id}>
                  <td>
                    <button
                      className="text"
                      onClick={() => {
                        select(f.id);
                        window.scrollTo(0, 0);
                      }}
                    >
                      {f.name}
                    </button>
                  </td>
                  <td className={bypass || healthy < 3 ? 'warn' : 'good'}>
                    {bypass ? 'Over 20 MiB · check bypass' : healthy + ' / 3'}
                  </td>
                  <td>
                    {
                      jobs.filter((j) =>
                        ['PENDING', 'IN_PROGRESS'].includes(j.status),
                      ).length
                    }
                  </td>
                  <td>{jobs.filter((j) => j.status === 'FAILED').length}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
export function Replication() {
  const { file, nodes, present } = useApp();
  const [edge, select] = useState('');
  const failed = useData<Jobs>('/admin/replication/failed', 30000);
  return (
    <>
      <Panel title="File placement">
        <div className="pad stack">
          <Picker />
          <Replicas id={file?.id || ''} />
          <p>
            Core hashes the file ID onto a ring with 100 virtual points per
            healthy node. It targets up to three distinct nodes.
          </p>
        </div>
      </Panel>
      <Distribution />
      {!present && (
        <Panel title="Request replica re-placement">
          <div className="pad stack">
            <p>
              Re-evaluate files assigned to a node against the current healthy
              ring. This does not change its health.
            </p>
            <div className="row">
              <select
                aria-label="Affected node"
                value={edge}
                onChange={(e) => select(e.target.value)}
              >
                <option value="">Choose node</option>
                {nodes.data?.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name} · {n.status}
                  </option>
                ))}
              </select>
              <Action
                disabled={!edge}
                confirmText="Re-evaluate all files assigned to this node?"
                onClick={() =>
                  operate(
                    '/admin/replication/failover/' + encodeURIComponent(edge),
                  )
                }
              >
                Request re-placement
              </Action>
            </div>
          </div>
        </Panel>
      )}
      {!present && (
        <Panel title="Failed replication tasks">
          {failed.data ? (
            <JobList rows={failed.data.jobs} />
          ) : (
            <Empty>{failed.error?.message || 'Checking jobs…'}</Empty>
          )}
        </Panel>
      )}
    </>
  );
}
export function DLQ() {
  const q = useData<{ events: Job[] }>('/admin/dlq', 30000);
  return (
    <Panel
      title="Dead letters & failed jobs"
      tools={
        <Action
          variant="danger"
          disabled={!q.data?.events.length}
          confirmText="Replay all currently failed and dead-letter jobs across the cluster?"
          onClick={() => operate('/admin/dlq/replay-all')}
        >
          Replay all
        </Action>
      }
    >
      {q.data ? (
        <JobList rows={q.data.events} dlq />
      ) : (
        <Empty>{q.error?.message || 'Checking queue…'}</Empty>
      )}
    </Panel>
  );
}
