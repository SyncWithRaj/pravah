import { useEffect, useRef, useState } from 'react';
import {
  File,
  Film,
  Image,
  Table2,
  LayoutGrid,
  Copy,
  Trash2,
} from 'lucide-react';
import { go, useApp } from '../app/context';
import {
  Action,
  Dialog,
  Drop,
  Empty,
  Facts,
  Loading,
  Pages,
  Panel,
  Status,
} from '../components/ui';
import { api, copy, notice, queries, request, useData } from '../lib/api';
import { bytes, date } from '../lib/format';
import type { Asset, Version } from '../lib/types';
import { DownloadFile, Signed } from './Download';
import { Replicas } from './Replication';
import { ActivityFeed, Purge } from './Overview';
import { Pipeline } from './Streaming';

function Preview({ file }: { file: Asset }) {
  const [url, set] = useState('');
  const version = file.currentVersion?.versionNumber;
  useEffect(() => {
    if (url) return () => URL.revokeObjectURL(url);
  }, [url]);
  if (
    !/^image\/(png|jpeg|webp|gif|avif)$/.test(file.mimeType) ||
    Number(file.totalSize) > 12 * 1024 ** 2
  )
    return null;
  return url ? (
    <img className="preview" src={url} alt={file.name} />
  ) : (
    <Action
      onClick={async () => {
        const { res } = await request(
          '/download/' + file.id + '/versions/' + version,
          {},
          true,
        );
        set(
          URL.createObjectURL(
            new Blob([await res.arrayBuffer()], { type: file.mimeType }),
          ),
        );
      }}
    >
      Preview image
    </Action>
  );
}
function Details({ file, close }: { file: Asset; close: () => void }) {
  const { user, admin, canUpload, present, transfer } = useApp();
  const versions = useData<Version[]>(
    '/metadata/files/' + file.id + '/versions',
  );
  const input = useRef<HTMLInputElement>(null);
  const video = file.mimeType.startsWith('video/');
  return (
    <Dialog drawer title={file.name} close={close}>
      <div className="between">
        <Status value={file.status} />
        <button onClick={() => void copy(file.id)}>
          <Copy />
          Copy ID
        </button>
      </div>
      <Facts
        values={{
          'File ID': file.id,
          Type: file.mimeType,
          Size: bytes(file.totalSize),
          Created: date(file.createdAt),
          Chunks: file.uploadedChunks + ' / ' + file.totalChunks,
          Version: file.currentVersion?.versionNumber,
        }}
      />
      {file.currentVersion && (
        <>
          <div className="row">
            <button className="primary" onClick={() => go('explorer')}>
              Inspect delivery
            </button>
            {!present && <Signed file={file} />}
            <Preview file={file} />
            {video && (
              <button onClick={() => go('streaming')}>Open player</button>
            )}
          </div>
          <h3>Versions</h3>
          {versions.isPending ? (
            <Loading />
          ) : versions.error ? (
            <Empty>{versions.error.message}</Empty>
          ) : (
            versions.data?.map((v) => (
              <div className="between" key={v.id}>
                <div>
                  <b>
                    v{v.versionNumber} · {bytes(v.size)}{' '}
                    {v.isCompressed ? 'gzip' : ''}
                  </b>
                  <small>{date(v.createdAt)}</small>
                </div>
                <DownloadFile file={file} version={v} />
              </div>
            ))
          )}
          {admin && <Replicas id={file.id} />}
          {video && canUpload && <Pipeline file={file} />}
        </>
      )}
      <ActivityFeed short file={file.id} />
      {!present && (
        <>
          <div className="row">
            {canUpload && (
              <>
                <input
                  hidden
                  ref={input}
                  type="file"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      transfer.choose(f, file.id);
                      go('uploads');
                    }
                  }}
                />
                <button
                  disabled={transfer.active || file.status === 'ASSEMBLING'}
                  onClick={() => input.current?.click()}
                >
                  Upload new version
                </button>
              </>
            )}
            <Purge id={file.id} />
          </div>
          {user.role !== 'VIEWER' && (
            <Action
              variant="danger"
              disabled={transfer.active && transfer.task?.id === file.id}
              confirmText={
                'Permanently delete ' + file.name + ' and all versions?'
              }
              onClick={async () => {
                await api('/metadata/files/' + file.id, { method: 'DELETE' });
                close();
                notice.set('File deleted');
                await queries.invalidateQueries();
              }}
            >
              <Trash2 />
              Delete file
            </Action>
          )}
        </>
      )}
    </Dialog>
  );
}
export function Files() {
  const { catalog, select, canUpload, admin } = useApp();
  const [grid, toggle] = useState(false),
    [filter, search] = useState(''),
    [type, setType] = useState(''),
    [sort, order] = useState('Newest'),
    [detail, open] = useState<Asset>();
  const rows = (catalog.data?.data || [])
    .filter(
      (f) =>
        [f.name, f.id, f.status]
          .join(' ')
          .toLowerCase()
          .includes(filter.toLowerCase()) && f.mimeType.startsWith(type),
    )
    .sort((a, b) =>
      sort === 'Name'
        ? a.name.localeCompare(b.name)
        : sort === 'Largest'
          ? Number(b.totalSize) - Number(a.totalSize)
          : b.createdAt.localeCompare(a.createdAt),
    );
  return (
    <>
      {canUpload && <Drop compact />}
      <Panel
        title={'Content library · ' + (catalog.data?.meta.total ?? '—')}
        tools={
          <div className="segments">
            <button
              aria-label="Table view"
              aria-pressed={!grid}
              onClick={() => toggle(false)}
            >
              <Table2 />
            </button>
            <button
              aria-label="Grid view"
              aria-pressed={grid}
              onClick={() => toggle(true)}
            >
              <LayoutGrid />
            </button>
          </div>
        }
      >
        <div className="pad row">
          <input
            className="grow"
            type="search"
            aria-label="Search this page"
            placeholder="Search this page by name, ID or status"
            value={filter}
            onChange={(e) => search(e.target.value)}
          />
          <select
            aria-label="File type"
            value={type}
            onChange={(e) => setType(e.target.value)}
          >
            <option value="">All types</option>
            {Array.from(
              new Set(catalog.data?.data.map((f) => f.mimeType.split('/')[0])),
            ).map((t) => (
              <option key={t} value={t + '/'}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="Sort files"
            value={sort}
            onChange={(e) => order(e.target.value)}
          >
            {['Newest', 'Name', 'Largest'].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
          <Pages />
        </div>
        {catalog.isPending ? (
          <Loading />
        ) : catalog.error ? (
          <Empty>{catalog.error.message}</Empty>
        ) : !rows.length ? (
          <Empty>
            {filter || type
              ? 'No matching files on this page.'
              : 'Your content library is empty.'}
          </Empty>
        ) : (
          <div className={grid ? 'fileGrid' : 'scroll'}>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Size</th>
                  <th>Version</th>
                  <th>Created</th>
                  <th>Status</th>
                  {admin && <th>Replica jobs</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((f) => {
                  const Icon = f.mimeType.startsWith('video/')
                    ? Film
                    : f.mimeType.startsWith('image/')
                      ? Image
                      : File;
                  return (
                    <tr
                      key={f.id}
                      onClick={() => {
                        select(f.id);
                        open(f);
                      }}
                    >
                      <td>
                        <button className="text">
                          <Icon />
                          {f.name}
                        </button>
                        <small>{f.mimeType}</small>
                      </td>
                      <td>{bytes(f.totalSize)}</td>
                      <td>
                        {f.currentVersion
                          ? 'v' + f.currentVersion.versionNumber
                          : '—'}
                      </td>
                      <td>{date(f.createdAt)}</td>
                      <td>
                        <Status value={f.status} />
                      </td>
                      {admin && (
                        <td>
                          {f.replications
                            ? f.replications.filter(
                                (j) => j.status === 'COMPLETE',
                              ).length + ' / 3 complete'
                            : '—'}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {detail && <Details file={detail} close={() => open(undefined)} />}
    </>
  );
}
