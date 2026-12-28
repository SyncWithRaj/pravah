import { useEffect, useRef, useState } from 'react';
import { api, ApiError, notice, queries } from '../lib/api';
import { verifiedBytes } from '../lib/format';

interface Transfer {
  name: string;
  size: number;
  modified: number;
  chunk: number;
  id?: string;
  parent?: string;
  digests: Record<number, string>;
}
type State =
  'Pending' | 'Hashing' | 'Uploading' | 'Verified' | 'Failed' | 'Retrying';
const waiting = (t: Transfer) =>
  Array<State>(Math.ceil(t.size / t.chunk)).fill('Pending');
async function hash(blob: Blob) {
  if (!crypto.subtle) throw new Error('SHA-256 requires HTTPS or localhost.');
  const digest = await crypto.subtle.digest(
    'SHA-256',
    await blob.arrayBuffer(),
  );
  return [...new Uint8Array(digest)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('');
}

export function useTransfer(owner: string, select: (id: string) => void) {
  const key = 'pravah.upload.' + owner;
  const [task, setTask] = useState<Transfer | undefined>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null') || undefined;
    } catch {
      return;
    }
  });
  const [cells, setCells] = useState<State[]>(() =>
    task ? waiting(task) : [],
  );
  const [stage, setStage] = useState(task ? 'Reselect file' : 'Idle');
  const [speed, setSpeed] = useState(0);
  const [error, setError] = useState('');
  const source = useRef<File>(),
    busy = useRef(false),
    pause = useRef(false);
  const [active, setActive] = useState(false);
  const [rates, setRates] = useState<{ at: number; value: number }[]>([]);
  useEffect(
    () => () => {
      pause.current = true;
    },
    [],
  );
  function reset() {
    if (busy.current) return;
    localStorage.removeItem(key);
    setTask(undefined);
    source.current = undefined;
    setError('');
    setStage('Idle');
    setSpeed(0);
    setCells([]);
    setRates([]);
  }
  function choose(f: File, parent?: string) {
    if (busy.current) return;
    if (f.size === 0 || f.size > 10000 * 50 * 1024 ** 2) {
      notice.set('Choose a nonempty file up to 488 GiB.');
      return;
    }
    if (
      task &&
      stage !== 'Available' &&
      !confirm(
        'Forget the previous local transfer? Its server record will remain.',
      )
    )
      return;
    if (
      parent &&
      !confirm(
        'Start a new version? This replaces the active upload session for this file.',
      )
    )
      return;
    reset();
    const next = {
      name: f.name,
      size: f.size,
      modified: f.lastModified,
      chunk: Math.max(5 * 1024 ** 2, Math.ceil(f.size / 10000)),
      parent,
      digests: {},
    };
    source.current = f;
    setTask(next);
    setCells(waiting(next));
    setStage('File selected');
  }
  async function run(reselected?: File) {
    if (!task || busy.current) return;
    const file = reselected || source.current;
    if (
      !file ||
      file.size !== task.size ||
      file.name !== task.name ||
      file.lastModified !== task.modified
    ) {
      setError(
        'Select the original file with matching name, size and modification time.',
      );
      return;
    }
    source.current = file;
    busy.current = true;
    pause.current = false;
    setActive(true);
    setError('');
    setSpeed(0);
    const t = { ...task },
      states = waiting(t);
    const update = (i: number, state: State) => {
      states[i] = state;
      setCells([...states]);
    };
    const persist = () => {
      try {
        localStorage.setItem(key, JSON.stringify(t));
      } catch {
        notice.set('Local recovery storage unavailable.');
      }
    };
    function done() {
      setStage('Available');
      localStorage.removeItem(key);
      select(t.id!);
      void queries.invalidateQueries();
      notice.set('File available · ' + t.name);
    }
    try {
      let verified = new Set<number>();
      if (!t.id) {
        setStage('Initializing');
        const data = {
          name: t.name,
          mimeType: file.type || 'application/octet-stream',
          totalSize: t.size,
          totalChunks: states.length,
        };
        const session = await api<{ fileId: string }>(
          t.parent ? '/upload/' + t.parent + '/versions' : '/upload/init',
          { data },
        );
        t.id = session.fileId;
        setTask(t);
        persist();
      } else {
        setStage('Reconciling');
        const status = await api<{
          verifiedChunks: number[];
          status: string;
          totalChunks: number;
          name: string;
        }>('/upload/status/' + t.id);
        if (status.name !== t.name || status.totalChunks !== states.length)
          throw new Error('Server session changed. Start a new transfer.');
        if (status.status === 'COMPLETED') {
          setCells(states.fill('Verified'));
          done();
          return;
        }
        if (status.status === 'ASSEMBLING') {
          setStage('Assembly in progress');
          return;
        }
        if (status.status === 'FAILED')
          throw new Error('Server assembly failed. Start a new upload.');
        verified = new Set(status.verifiedChunks);
        for (const i of verified) {
          if (!t.digests[i]) {
            verified.delete(i);
            continue;
          }
          if (reselected) {
            update(i, 'Hashing');
            if (
              (await hash(file.slice(i * t.chunk, (i + 1) * t.chunk))) !==
              t.digests[i]
            ) {
              source.current = undefined;
              throw new Error(
                'File differs from the verified chunks. Reselect the original.',
              );
            }
          }
          states[i] = 'Verified';
        }
        setCells([...states]);
      }
      setStage('Transferring');
      const start = performance.now();
      let sent = 0;
      for (let i = 0; i < states.length; i++) {
        if (pause.current) {
          setStage('Paused');
          return;
        }
        if (verified.has(i)) continue;
        const blob = file.slice(i * t.chunk, (i + 1) * t.chunk);
        try {
          update(i, 'Hashing');
          const checksum = await hash(blob);
          const data = new FormData();
          data.append('file', blob, t.name);
          data.append('checksum', checksum);
          for (let attempt = 0; ; attempt++) {
            if (pause.current) {
              update(i, 'Pending');
              setStage('Paused');
              return;
            }
            update(i, attempt ? 'Retrying' : 'Uploading');
            try {
              await api('/upload/' + t.id + '/chunk/' + i, {
                method: 'PUT',
                data,
                timeout: 300000,
              });
              break;
            } catch (e) {
              if (
                attempt >= 2 ||
                !(e instanceof ApiError) ||
                (e.status > 0 && e.status < 500 && e.status !== 429)
              )
                throw e;
              update(i, 'Retrying');
              await new Promise((resolve) =>
                setTimeout(resolve, 1000 * 2 ** attempt),
              );
            }
          }
          t.digests[i] = checksum;
          persist();
          update(i, 'Verified');
          sent += blob.size;
          const rate = (sent * 1000) / Math.max(1, performance.now() - start);
          setSpeed(rate);
          setRates((prev) => [
            ...prev.slice(-99),
            { at: Date.now(), value: rate },
          ]);
        } catch (e) {
          update(i, 'Failed');
          throw e;
        }
      }
      if (pause.current) {
        setStage('Paused');
        return;
      }
      setStage('Assembling');
      const result = await api<{ status: string }>('/upload/complete', {
        data: { fileId: t.id },
        timeout: 900000,
      });
      if (result.status !== 'COMPLETED')
        throw new Error('Assembly unconfirmed. Recheck server status.');
      done();
    } catch (e) {
      setStage('Interrupted');
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      busy.current = false;
      setActive(false);
    }
  }
  return {
    choose,
    task,
    cells,
    stage,
    active,
    error,
    speed,
    rates,
    reset,
    run,
    pause: () => {
      pause.current = true;
      setStage('Pausing after chunk');
    },
    reselect: !source.current,
    bytes: task ? verifiedBytes(cells, task.size, task.chunk) : 0,
  };
}
