import { useState } from 'react';
import { Network as Diagram, Globe2, Table2, ArrowRight } from 'lucide-react';
import { useApp } from '../app/context';
import { environment } from '../lib/api';
import type { Edge } from '../lib/types';
import { date } from '../lib/format';
import { Panel, Dialog, Facts, Empty, Loading, Status } from '../components/ui';
import { Geography } from '../components/Geography';

export function EdgeTable({ open }: { open: (n: Edge) => void }) {
  const { nodes } = useApp();
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Edge node</th>
            <th>Region</th>
            <th>Health</th>
            <th>Missed</th>
            <th>Last heartbeat</th>
          </tr>
        </thead>
        <tbody>
          {nodes.data?.nodes.map((n) => (
            <tr key={n.id}>
              <td>
                <button className="text" onClick={() => open(n)}>
                  {n.name}
                </button>
              </td>
              <td className="mono">{n.region}</td>
              <td>
                <Status value={n.status} />
              </td>
              <td>{n.missedCycles}</td>
              <td>
                {n.lastHeartbeat ? date(n.lastHeartbeat) : 'Awaiting signal'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function EdgeDetails({
  node,
  close,
}: {
  node: Edge;
  close: () => void;
}) {
  const { nodes, events, present, catalog, admin } = useApp();
  const n = nodes.data?.nodes.find((x) => x.id === node.id) ?? node;
  const access = events.filter(
    (e) => e.edge === n.id && e.type === 'cache.access',
  );
  return (
    <Dialog title={n.name} close={close} drawer>
      <Status value={n.status} />
      <Facts
        values={{
          Identifier: n.id,
          Region: n.region,
          Coordinates: n.latitude + ', ' + n.longitude,
          'Last heartbeat': date(n.lastHeartbeat),
          'Missed checks': n.missedCycles,
          ...(!present && {
            Endpoint: n.endpointUrl.split(/[?#]/)[0].replace(/\/\/.*@/, '//'),
          }),
          ...(admin &&
            catalog.data && {
              'Complete jobs on page': catalog.data.data.filter((f) =>
                f.replications?.some(
                  (j) => j.edgeNodeId === n.id && j.status === 'COMPLETE',
                ),
              ).length,
            }),
          'Cache events in feed': access.length,
          'Last event': access[0]?.description,
        }}
      />
      <p>
        Health updates every five seconds. Storage capacity and current load are
        unavailable from this endpoint.
      </p>
    </Dialog>
  );
}
export function Architecture() {
  return (
    <div className="pad stack">
      <p>
        Configured paths · routing requires a client region and a healthy edge.
      </p>
      <div className="flow">
        {[
          'Client',
          'Core API',
          'Signed redirect',
          'Selected edge',
          'Redis / disk',
          'Peer or MinIO',
        ].map((s, i) => (
          <span key={s}>
            {i !== 0 && <ArrowRight />}
            <b>{s}</b>
          </span>
        ))}
      </div>
      <div className="flow">
        {[
          'Core upload',
          'MinIO',
          'Kafka events',
          'BullMQ replication',
          'Edge cache',
        ].map((s, i) => (
          <span key={s}>
            {i !== 0 && <ArrowRight />}
            <b>{s}</b>
          </span>
        ))}
      </div>
      <p>
        Redis also stores heartbeat keys. Without an eligible route, Core
        handles the download.
      </p>
    </div>
  );
}
export function Network({ highlight }: { highlight?: string }) {
  const { nodes: q } = useApp();
  const [mode, set] = useState(0),
    [node, open] = useState<Edge>();
  const list = q.data?.nodes ?? [];
  return (
    <Panel
      title={
        <>
          <Globe2 />
          Edge network
        </>
      }
      className="network"
      focus
      tools={
        <div className="segments">
          {[Globe2, Diagram, Table2].map((Icon, i) => (
            <button
              key={i}
              title={['Geographic', 'Logical', 'Table'][i]}
              aria-label={['Geographic', 'Logical', 'Table'][i]}
              aria-pressed={mode === i}
              onClick={() => set(i)}
            >
              <Icon />
            </button>
          ))}
        </div>
      }
    >
      {mode === 1 ? (
        <Architecture />
      ) : q.isPending ? (
        <Loading />
      ) : q.error ? (
        <Empty>{q.error.message}</Empty>
      ) : !list.length ? (
        <Empty>No edge nodes registered.</Empty>
      ) : mode === 2 ? (
        <EdgeTable open={open} />
      ) : (
        <Geography nodes={list} open={open} highlight={highlight} />
      )}
      <div className="legend between">
        <small>{environment} · logical regions</small>
        <div className="row">
          {['Healthy', 'Degraded', 'Down'].map((x) => (
            <small key={x}>
              <i className={x.toUpperCase()} />
              {x}
            </small>
          ))}
        </div>
      </div>
      {node && <EdgeDetails node={node} close={() => open(undefined)} />}
    </Panel>
  );
}
export function NodeList() {
  const [node, open] = useState<Edge>();
  const { nodes } = useApp();
  return (
    <Panel title="Edge status" tools={<small>5s checks</small>}>
      {nodes.data?.total ? (
        <EdgeTable open={open} />
      ) : (
        <Empty>
          {nodes.error?.message || 'No registered nodes available.'}
        </Empty>
      )}
      {node && <EdgeDetails node={node} close={() => open(undefined)} />}
    </Panel>
  );
}
