import { useState } from 'react';
import { Copy, KeyRound } from 'lucide-react';
import { useApp } from '../app/context';
import { Action, Dialog, Empty, Panel } from '../components/ui';
import { api, base, copy, logs, notice, useData } from '../lib/api';
import { date, time } from '../lib/format';

type Key = {
  id: string;
  name: string;
  role: string;
  keyPrefix: string;
  expiresAt?: string;
  lastUsedAt?: string;
};
export function Keys() {
  const { admin, user } = useApp();
  const q = useData<Key[]>('/auth/api-keys');
  const [name, set] = useState(''),
    [days, expires] = useState(30),
    [role, select] = useState<string>(admin ? 'USER' : user.role);
  const [secret, show] = useState(''),
    [test, input] = useState(''),
    [endpoint, target] = useState('/metadata/files');
  return (
    <>
      {user.role !== 'VIEWER' && (
        <Panel title="Create API key">
          <div className="pad row">
            <label>
              Name
              <input
                maxLength={100}
                value={name}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            <label>
              Expires in days
              <input
                type="number"
                value={days}
                min="1"
                max="365"
                onChange={(e) => expires(+e.target.value)}
              />
            </label>
            <label>
              Role
              <select
                value={role}
                disabled={!admin}
                onChange={(e) => select(e.target.value)}
              >
                {['USER', 'VIEWER', 'STREAMER', 'ADMIN'].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </select>
            </label>
            <Action
              variant="primary"
              disabled={
                !name.trim() ||
                !Number.isInteger(days) ||
                days < 1 ||
                days > 365
              }
              onClick={async () => {
                const data = await api<{ apiKey: string }>('/auth/api-keys', {
                  data: { name, role, expiresInDays: days },
                });
                show(data.apiKey);
                set('');
                await q.refetch();
              }}
            >
              <KeyRound />
              Create key
            </Action>
          </div>
        </Panel>
      )}
      {secret && (
        <Dialog title="Save your key now" close={() => show('')}>
          <p>Shown once. Store it securely before closing.</p>
          <code>{secret}</code>
          <button onClick={() => void copy(secret)}>Copy key</button>
        </Dialog>
      )}
      <Panel title="Your keys">
        {q.data?.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  {['Name', 'Prefix', 'Role', 'Last used', 'Expires', ''].map(
                    (x) => (
                      <th key={x}>{x}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {q.data.map((k) => (
                  <tr key={k.id}>
                    <td>{k.name}</td>
                    <td>{k.keyPrefix}</td>
                    <td>{k.role}</td>
                    <td>{date(k.lastUsedAt)}</td>
                    <td>{date(k.expiresAt)}</td>
                    <td>
                      {user.role !== 'VIEWER' && (
                        <Action
                          variant="danger"
                          confirmText={'Revoke ' + k.name + ' immediately?'}
                          onClick={async () => {
                            await api('/auth/api-keys/' + k.id, {
                              method: 'DELETE',
                            });
                            await q.refetch();
                            notice.set('Key revoked');
                          }}
                        >
                          Revoke
                        </Action>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty>{q.error?.message || 'No keys to display.'}</Empty>
        )}
      </Panel>
      <Panel title="Test a key">
        <div className="pad row">
          <input
            type="password"
            autoComplete="off"
            placeholder="API key"
            aria-label="API key"
            value={test}
            onChange={(e) => input(e.target.value)}
          />
          <select
            aria-label="Test endpoint"
            value={endpoint}
            onChange={(e) => target(e.target.value)}
          >
            {['/metadata/files', '/admin/health/nodes', '/admin/dlq'].map(
              (x) => (
                <option key={x}>{x}</option>
              ),
            )}
          </select>
          <Action
            disabled={!test}
            onClick={async () => {
              input('');
              await api(endpoint, {
                headers: { 'x-api-key': test },
                anonymous: true,
              });
              notice.set('Key accepted · see API Inspector');
            }}
          >
            Test request
          </Action>
        </div>
      </Panel>
    </>
  );
}
export function Inspector() {
  const rows = logs.use();
  const [term, filter] = useState(''),
    [method, choose] = useState('');
  return (
    <Panel
      title="Request history"
      tools={<button onClick={() => logs.set([])}>Clear history</button>}
    >
      <div className="pad row">
        <input
          className="grow"
          type="search"
          aria-label="Search requests"
          placeholder="Filter by endpoint or status"
          value={term}
          onChange={(e) => filter(e.target.value)}
        />
        <select
          aria-label="Method"
          value={method}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All methods</option>
          {['GET', 'POST', 'DELETE', 'PUT'].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </div>
      {!rows.length && <Empty>No session requests.</Empty>}
      {rows
        .filter(
          (r) =>
            r.method.includes(method) &&
            (r.path + ' ' + r.status).includes(term),
        )
        .map((r, i) => {
          const headers = Object.entries(r.request)
            .map(
              ([k, v]) =>
                "-H '" +
                k +
                ': ' +
                String(v)
                  .replace('[redacted]', '<REDACTED>')
                  .replaceAll("'", '%27') +
                "'",
            )
            .join(' ');
          const data =
            r.input && r.input !== '[private]' && r.input !== '[multipart]'
              ? " --data '" +
                JSON.stringify(r.input).replaceAll("'", "'\\''") +
                "'"
              : r.input
                ? " --data '<BODY>'"
                : '';
          return (
            <details className="event" key={r.at + '-' + i}>
              <summary>
                <time>{time(r.at)}</time>
                <b>{r.method}</b>
                <span className="grow mono">{r.path}</span>
                <b>{r.status || 'Network'}</b>
                <small>{r.duration} ms</small>
              </summary>
              <div className="pad stack">
                <button
                  onClick={() =>
                    void copy(
                      'curl -X ' +
                        r.method +
                        " '" +
                        (base + r.path).replaceAll("'", '%27') +
                        "' " +
                        headers +
                        data,
                    )
                  }
                >
                  <Copy />
                  Copy as cURL
                </button>
                <pre>
                  {JSON.stringify(
                    {
                      headers: r.request,
                      body: r.input,
                      responseHeaders: r.response,
                      response: r.output,
                    },
                    null,
                    2,
                  )}
                </pre>
              </div>
            </details>
          );
        })}
    </Panel>
  );
}
