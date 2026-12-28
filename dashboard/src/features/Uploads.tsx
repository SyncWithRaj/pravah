import { Pause, Play } from 'lucide-react';
import { go, useApp } from '../app/context';
import { bytes } from '../lib/format';
import { Panel, Drop, Status } from '../components/ui';
import { Chart } from '../components/Chart';

export function Uploads({ compact = false }: { compact?: boolean }) {
  const { transfer: t, select } = useApp();
  const { cells, stage, task, active } = t;
  const done = stage === 'Available';
  const current = cells.findIndex((c) => c !== 'Verified');
  const pct = task ? (t.bytes / task.size) * 100 : 0;
  return (
    <Panel
      title={compact ? 'Upload' : 'Resumable upload'}
      tools={task && <Status value={stage} />}
    >
      <div className="pad stack">
        {(!task || done) && <Drop />}
        {task && (
          <>
            <div className="between">
              <b>{task.name}</b>
              <strong>{pct.toFixed(1)}%</strong>
            </div>
            <progress value={pct} max="100" />
            <div className="between mono">
              <span>
                {bytes(t.bytes)} / {bytes(task.size)}
              </span>
              {t.speed > 0 && (
                <span>
                  {bytes(t.speed)}/s avg{' '}
                  {active && current >= 0
                    ? '· ~' +
                      Math.ceil((task.size - t.bytes) / t.speed) +
                      's left'
                    : ''}
                </span>
              )}
            </div>
            <div className="chunks">
              {cells.map((c, i) => (
                <span
                  className={c}
                  key={i}
                  title={'Chunk ' + (i + 1) + ' · ' + c}
                />
              ))}
            </div>
            <div className="row muted">
              {[
                'Pending',
                'Hashing',
                'Uploading',
                'Verified',
                'Failed',
                'Retrying',
              ].map((c) => (
                <small key={c}>
                  <i className={c} />
                  {c} {cells.filter((x) => x === c).length}
                </small>
              ))}
            </div>
            <p>
              Chunk {current < 0 ? cells.length : current + 1} of {cells.length}{' '}
              · {bytes(task.chunk)} parts · one at a time
            </p>
            {t.error && <p role="alert">{t.error}</p>}
            <div className="row">
              {active ? (
                <button
                  disabled={
                    stage === 'Assembling' || stage.startsWith('Pausing')
                  }
                  onClick={t.pause}
                >
                  <Pause />
                  Pause
                </button>
              ) : done ? (
                <button
                  onClick={() => {
                    select(task.id!);
                    go('files');
                  }}
                >
                  View files
                </button>
              ) : t.reselect ? (
                <label>
                  Reselect {task.name}
                  <input
                    type="file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void t.run(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              ) : (
                <button className="primary" onClick={() => void t.run()}>
                  <Play />
                  {stage === 'Interrupted'
                    ? 'Retry transfer'
                    : task.id
                      ? 'Resume'
                      : 'Start upload'}
                </button>
              )}
              {!active && (
                <button
                  onClick={() => {
                    if (
                      done ||
                      confirm(
                        'Forget local progress? Server records are retained.',
                      )
                    )
                      t.reset();
                  }}
                >
                  {done ? 'Dismiss' : 'Forget session'}
                </button>
              )}
            </div>
            {!compact && t.rates.length > 1 && (
              <>
                <h3>Average upload speed by chunk</h3>
                <Chart points={t.rates} format={(v) => bytes(v) + '/s'} />
              </>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}
