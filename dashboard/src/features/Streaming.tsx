import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { useApp } from '../app/context';
import { Panel, Picker, Facts, Status, Empty } from '../components/ui';
import { api, useData } from '../lib/api';
import type { Asset } from '../lib/types';
import { bytes, time } from '../lib/format';
import { regions } from './Delivery';
import type Hls from 'hls.js';

interface Track {
  quality: string;
  status: string;
  bitrateKbps?: number;
  masterPlaylistPath?: string;
  width: number;
  height: number;
  retryCount: number;
}
export function Pipeline({ file }: { file: Asset }) {
  const path =
    '/admin/transcoding/status/' +
    file.id +
    '/version/' +
    file.currentVersionId;
  const q = useData<{ transcodes: Track[] }>(
    file.currentVersionId ? path : '',
    10000,
  );
  const rows = q.data?.transcodes || [];
  return (
    <div className="stack">
      <div className="between">
        <h3>Transcoding · v{file.currentVersion?.versionNumber}</h3>
        <small>
          {rows.some((r) => r.masterPlaylistPath)
            ? 'Master published'
            : 'Master unconfirmed'}
        </small>
      </div>
      {rows.map((r) => (
        <div className="between" key={r.quality}>
          <b>{r.quality}</b>
          <small>
            {r.width && r.height ? r.width + ' × ' + r.height : ''}{' '}
            {r.bitrateKbps ? r.bitrateKbps + ' kbps' : ''} · {r.retryCount}{' '}
            retries
          </small>
          <Status value={r.status} />
        </div>
      ))}
      {!rows.length && (
        <p>{q.error?.message || 'No rendition records reported yet.'}</p>
      )}
    </div>
  );
}

interface Segment {
  at: number;
  number: string;
  size: number;
  edge?: string;
  cache?: string;
  rate: number;
}
function Player({ file }: { file: Asset }) {
  const { nodes, canUpload } = useApp();
  const ref = useRef<HTMLVideoElement>(null),
    engine = useRef<Hls>();
  const [attempt, set] = useState(0),
    [status, report] = useState('Ready to load');
  const [segments, update] = useState<Segment[]>([]),
    [levels, quality] = useState<string[]>([]),
    [level, chosen] = useState(-1);
  const [stats, measure] = useState<Record<string, string | number>>({});
  const [region, choose] = useState(nodes.data?.nodes[0]?.region || regions[0]);
  useEffect(() => {
    if (!attempt) return;
    const v = ref.current!,
      controller = new AbortController();
    let timer: number | undefined,
      recoveries = 0;
    report('Loading');
    update([]);
    quality([]);
    chosen(-1);
    measure({});
    async function load() {
      const { url, version } = await api<{ url: string; version: number }>(
        '/download/' + file.id + '/hls',
        {
          signal: controller.signal,
          headers: { 'X-Test-Client-Region': region },
        },
      );
      if (version !== file.currentVersion?.versionNumber) throw Error();
      const Hls = (await import('hls.js')).default;
      if (controller.signal.aborted) return;
      if (Hls.isSupported()) {
        const h = new Hls({
          debug: false,
          maxBufferLength: 30,
          xhrSetup: (xhr: XMLHttpRequest, url: string) => {
            xhr.open('GET', url, true);
            xhr.setRequestHeader('Cache-Control', 'no-cache');
          },
        });
        engine.current = h;
        h.on(Hls.Events.MANIFEST_PARSED, () => {
          quality(
            h.levels.map(
              (l) => l.height + 'p · ' + Math.round(l.bitrate / 1000) + ' kbps',
            ),
          );
          report('Ready');
          void v.play().catch(() => report('Press play'));
        });
        h.on(Hls.Events.FRAG_LOADED, (_, data) => {
          const xhr =
            data.networkDetails instanceof XMLHttpRequest
              ? data.networkDetails
              : null;
          const { loading, loaded } = data.frag.stats;
          const segment = {
            at: Date.now(),
            number: String(data.frag.sn),
            size: loaded,
            edge: xhr?.getResponseHeader('X-CDN-Edge') || undefined,
            cache: xhr?.getResponseHeader('X-Cache') || undefined,
            rate: (loaded * 1000) / Math.max(1, loading.end - loading.start),
          };
          update((old) => [segment, ...old.slice(0, 19)]);
        });
        h.on(Hls.Events.ERROR, (_, data) => {
          if (!data.fatal) return;
          if (++recoveries <= 2) {
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              h.recoverMediaError();
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              h.startLoad();
              return;
            }
          }
          report('Playback failed · reload to renew access');
          h.destroy();
          engine.current = undefined;
        });
        h.attachMedia(v);
        h.loadSource(url);
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = url;
        report('Native HLS · press play');
      } else {
        report('HLS unavailable in this browser');
        return;
      }
      timer = window.setInterval(() => {
        const h = engine.current,
          l = h?.levels[h.currentLevel];
        let buffer = 0;
        for (let i = 0; i < v.buffered.length; i++)
          if (
            v.buffered.start(i) <= v.currentTime &&
            v.buffered.end(i) >= v.currentTime
          )
            buffer = v.buffered.end(i) - v.currentTime;
        measure({
          Resolution: v.videoWidth ? v.videoWidth + ' × ' + v.videoHeight : '—',
          Bitrate: l ? Math.round(l.bitrate / 1000) + ' kbps' : '—',
          Buffer: buffer.toFixed(1) + ' s',
          'Dropped frames':
            v.getVideoPlaybackQuality?.().droppedVideoFrames ?? '—',
        });
      }, 1000);
    }
    void load().catch(() => {
      if (!controller.signal.aborted)
        report('Cannot load master · check edge health and rendition status');
    });
    return () => {
      controller.abort();
      clearInterval(timer);
      engine.current?.destroy();
      engine.current = undefined;
      v.removeAttribute('src');
      v.load();
    };
  }, [attempt, file.id, file.currentVersion?.versionNumber, region]);
  const last = segments[0];
  return (
    <div className="stack">
      <div className="row">
        <select
          aria-label="Playback region"
          value={region}
          onChange={(e) => choose(e.target.value)}
        >
          {Array.from(
            new Set([
              ...(nodes.data?.nodes || []).map((n) => n.region),
              ...regions,
            ]),
          ).map((r) => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <button className="primary" onClick={() => set(attempt + 1)}>
          <Play />
          {attempt ? 'Reload stream' : 'Load stream'}
        </button>
        <select
          disabled={!levels.length}
          aria-label="Quality"
          value={level}
          onChange={(e) => {
            chosen(+e.target.value);
            if (engine.current) engine.current.currentLevel = +e.target.value;
          }}
        >
          <option value={-1}>Auto · ABR</option>
          {levels.map((l, i) => (
            <option key={i} value={i}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <video
        ref={ref}
        controls
        playsInline
        onPlaying={() => report('Playing')}
        onWaiting={() => report('Buffering')}
        onPause={() => report('Paused')}
        onEnded={() => report('Ended')}
        onError={() => report('Playback error · reload stream')}
      />
      <div className="between">
        <h3>Playback diagnostics</h3>
        <Status value={status} />
      </div>
      <Facts
        values={{
          ...stats,
          'Serving edge': last?.edge,
          'Segment cache': last?.cache,
          'Last segment': last?.number,
          'Segment throughput': last ? bytes(last.rate) + '/s' : '—',
        }}
      />
      {canUpload && <Pipeline file={file} />}
      {!!segments.length && (
        <details>
          <summary>
            Recent segments · response headers may be browser cached
          </summary>
          {segments.map((s, i) => (
            <div className="between line" key={s.at + i}>
              <small>{time(s.at)}</small>#{s.number}
              <span>{bytes(s.size)}</span>
              <Status value={s.cache || 'Unknown'} />
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
export function Streaming() {
  const { file } = useApp();
  return (
    <Panel title="Adaptive HLS playback" focus>
      <div className="pad stack">
        <Picker video />
        {file?.mimeType.startsWith('video/') && file.currentVersion ? (
          <Player key={file.currentVersionId} file={file} />
        ) : (
          <Empty>
            Select a completed video to inspect renditions and start playback.
          </Empty>
        )}
      </div>
    </Panel>
  );
}
