import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { Action } from '../components/ui';
import { api, copy, notice, notifyError, request } from '../lib/api';
import { bytes, validResume } from '../lib/format';
import type { Asset, Version } from '../lib/types';
type Writer = {
  write: (v: Uint8Array) => Promise<void>;
  close: () => Promise<void>;
  abort: () => Promise<void>;
};
type FileWindow = Window & {
  showSaveFilePicker?: (o: {
    suggestedName: string;
  }) => Promise<{ createWritable: () => Promise<Writer> }>;
};
export function DownloadFile({
  file,
  version,
}: {
  file: Asset;
  version: Version;
}) {
  const [offset, update] = useState(0),
    [active, set] = useState(false);
  const ref = useRef<{
    bytes: number;
    writer?: Writer;
    parts: Blob[];
    pause: boolean;
    control?: AbortController;
  }>({ bytes: 0, parts: [], pause: false });
  const total = Number(version.size);
  useEffect(() => {
    const state = ref.current;
    return () => {
      state.control?.abort();
      void state.writer?.abort().catch(() => {});
    };
  }, []);
  async function start() {
    const state = ref.current;
    set(true);
    state.pause = false;
    try {
      if (!state.writer && !state.bytes) {
        const picker = (window as FileWindow).showSaveFilePicker;
        if (picker)
          state.writer = await picker
            .call(window, { suggestedName: file.name.replace(/[\\/]/g, '_') })
            .then((h) => h.createWritable());
        else if (total > 256 * 1024 ** 2)
          throw new Error(
            'Use a browser with Save File support or copy a signed URL for large files.',
          );
      }
      state.control = new AbortController();
      const { res } = await request(
        '/download/' + file.id + '/versions/' + version.versionNumber,
        {
          headers: state.bytes ? { Range: 'bytes=' + state.bytes + '-' } : {},
          signal: state.control.signal,
          timeout: 3600000,
        },
        true,
      );
      if (
        state.bytes &&
        !validResume(
          state.bytes,
          total,
          res.status,
          res.headers.get('content-range'),
        )
      ) {
        await res.body?.cancel();
        throw new Error(
          'Server did not resume at the requested offset. Close and restart.',
        );
      }
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (state.writer) await state.writer.write(value);
        else {
          if (state.bytes + value.length > 256 * 1024 ** 2) {
            await reader.cancel();
            throw new Error(
              'Buffer limit exceeded. Use a signed URL or a browser with Save File support.',
            );
          }
          state.parts.push(new Blob([value]));
        }
        state.bytes += value.length;
        update(state.bytes);
        if (state.pause && state.bytes < total) {
          await reader.cancel();
          return;
        }
      }
      if (!version.isCompressed && state.bytes !== total)
        throw new Error('Incomplete transfer. Resume to continue.');
      if (state.writer) {
        await state.writer.close();
        state.writer = undefined;
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(
          new Blob(state.parts, { type: 'application/octet-stream' }),
        );
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      }
      state.parts = [];
      state.bytes = 0;
      update(0);
      notice.set('Transfer finished');
    } catch (e) {
      if (version.isCompressed) {
        state.parts = [];
        state.bytes = 0;
        update(0);
        await state.writer?.abort().catch(() => {});
        state.writer = undefined;
      }
      if (!(e instanceof DOMException && e.name === 'AbortError'))
        notifyError(e);
    } finally {
      set(false);
    }
  }
  return (
    <div className="row">
      {active ? (
        <button
          disabled={version.isCompressed}
          onClick={() => {
            ref.current.pause = true;
          }}
        >
          Pause
        </button>
      ) : (
        <button onClick={() => void start()}>
          <Download />
          {offset ? 'Resume' : 'Download'}
        </button>
      )}
      {(active || offset > 0) && (
        <small>{bytes(offset)} · keep this panel open</small>
      )}
    </div>
  );
}
export function Signed({ file }: { file: Asset }) {
  return (
    <Action
      confirmText="Copy a temporary bearer link? Anyone with this link may access the object until expiry."
      onClick={async () => {
        const { url } = await api<{ url: string }>(
          '/download/' + file.id + '/signed?download=true',
        );
        await copy(url);
      }}
    >
      Copy signed URL
    </Action>
  );
}
