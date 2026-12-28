import { history, useApp } from './context';
import { environment, logout, notice, queries } from '../lib/api';
import { Action, Facts, Panel, Picker } from '../components/ui';
import {
  ActivityCharts,
  ActivityFeed,
  CacheStats,
  Health,
  Metrics,
  Overview,
  Purge,
  Traffic,
  Warnings,
} from '../features/Overview';
import { Architecture, Network, NodeList } from '../features/Network';
import { Uploads } from '../features/Uploads';
import { Comparison, Explorer, results } from '../features/Delivery';
import { DLQ, Replicas, Replication } from '../features/Replication';
import { Files } from '../features/Files';
import { Streaming } from '../features/Streaming';
import { Inspector, Keys } from '../features/Developer';

export function exit() {
  results.set([]);
  logout();
  history.replace('/');
  if (document.fullscreenElement) void document.exitFullscreen();
}
function Demo() {
  const { canUpload, admin, file } = useApp();
  const last = results
    .use()
    .find((r) => r.id === file?.id && r.version === file?.currentVersionId);
  return (
    <>
      <Metrics />
      <Warnings />
      <div className="split demo">
        <Network highlight={last?.headers['x-cdn-edge']} />
        <Explorer compact />
      </div>
      <Panel title="Last two requests">
        <Comparison />
      </Panel>
      <div className="split">
        {canUpload && <Uploads compact />}
        {admin && (
          <Panel title="Distribution">
            <div className="pad">
              <Replicas id={file?.id || ''} />
            </div>
          </Panel>
        )}
      </div>
      {file?.mimeType.startsWith('video/') && <Streaming />}
      <ActivityFeed short />
    </>
  );
}
export function Content({
  page,
  toggle,
  light,
}: {
  page: string;
  toggle: () => void;
  light: boolean;
}) {
  const { user, file, present, admin } = useApp();
  switch (page) {
    case 'demo':
      return <Demo />;
    case 'activity':
      return <ActivityFeed />;
    case 'network':
      return (
        <>
          <Warnings />
          <Network />
          <NodeList />
        </>
      );
    case 'uploads':
      return <Uploads />;
    case 'files':
      return <Files />;
    case 'streaming':
      return <Streaming />;
    case 'explorer':
      return <Explorer />;
    case 'replication':
      return <Replication />;
    case 'analytics':
      return (
        <>
          <Metrics />
          <div className="equal">
            <Traffic />
            <Traffic initial="bandwidthBps" />
            <Traffic initial="latency" />
            <Traffic initial="ratio" />
          </div>
          <ActivityCharts />
          <ActivityFeed short />
        </>
      );
    case 'health':
      return (
        <>
          <Warnings />
          <Health />
          <NodeList />
          <ActivityFeed />
        </>
      );
    case 'cache':
      return (
        <>
          <div className="equal">
            <CacheStats />
            <Traffic initial="ratio" />
          </div>
          {admin && !present && (
            <Panel title="File invalidation">
              <div className="pad stack">
                <Picker />
                <Purge key={file?.id} id={file?.id || ''} />
              </div>
            </Panel>
          )}
          <Panel title="Cache resolution">
            <Architecture />
          </Panel>
          <ActivityFeed />
        </>
      );
    case 'dlq':
      return <DLQ />;
    case 'keys':
      return <Keys />;
    case 'inspector':
      return <Inspector />;
    case 'settings':
      return (
        <Panel title="Account & preferences">
          <div className="stack pad">
            <Facts
              values={{
                Account: present ? 'Private' : user.username,
                Email: present ? 'Hidden' : user.email,
                Role: user.role,
                Environment: environment,
              }}
            />
            <div className="row">
              <button onClick={toggle}>{light ? 'Dark' : 'Light'} theme</button>
              <Action
                onClick={async () => {
                  await queries.refetchQueries(
                    { queryKey: ['profile'] },
                    { throwOnError: true },
                  );
                  notice.set('Account rechecked');
                }}
              >
                Recheck profile
              </Action>
              <button onClick={exit}>Sign out</button>
            </div>
          </div>
        </Panel>
      );
    default:
      return <Overview />;
  }
}
