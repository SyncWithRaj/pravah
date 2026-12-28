import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  X,
  LoaderCircle,
  UploadCloud,
} from 'lucide-react';
import { useApp, go } from '../app/context';
import { notice, notifyError } from '../lib/api';

export function Action({
  onClick,
  children,
  confirmText,
  variant = '',
  disabled = false,
}: {
  onClick: () => Promise<unknown>;
  children: ReactNode;
  confirmText?: string;
  variant?: string;
  disabled?: boolean;
}) {
  const [busy, set] = useState(false);
  return (
    <button
      className={variant}
      disabled={busy || disabled}
      onClick={async () => {
        if (busy || (confirmText && !confirm(confirmText))) return;
        set(true);
        try {
          await onClick();
        } catch (e) {
          notifyError(e);
        } finally {
          set(false);
        }
      }}
    >
      {busy && <LoaderCircle className="spin" />}
      {children}
    </button>
  );
}
export function Panel({
  title,
  children,
  tools,
  focus = false,
  className = '',
}: {
  title: ReactNode;
  children: ReactNode;
  tools?: ReactNode;
  focus?: boolean;
  className?: string;
}) {
  const [expanded, set] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const exit = (e: KeyboardEvent) => {
      if (e.key === 'Escape') set(false);
    };
    window.addEventListener('keydown', exit);
    return () => window.removeEventListener('keydown', exit);
  }, [expanded]);
  return (
    <section className={'panel ' + className + (expanded ? ' focused' : '')}>
      <div className="panelTitle">
        <h2>{title}</h2>
        <div className="row">
          {tools}
          {focus && (
            <button
              className="icon"
              aria-label={expanded ? 'Exit focus' : 'Focus visualization'}
              title="Focus visualization"
              onClick={() => set(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          )}
        </div>
      </div>
      {children}
    </section>
  );
}
export function Dialog({
  title,
  close,
  children,
  drawer = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  drawer?: boolean;
}) {
  const message = notice.use();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      className={drawer ? 'drawer' : ''}
      aria-label={title}
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="stack pad">
        <div className="between">
          <h2>{title}</h2>
          <button aria-label="Close" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {message && (
          <div role="status" className="dialogNotice">
            {message}
          </div>
        )}
        {children}
      </div>
    </dialog>
  );
}
export function Status({ value }: { value: string }) {
  const color =
    /^(HEALTHY|OK|HIT|PEER_HIT|COMPLETED?|Connected|Operational|Available)$/i.test(
      value,
    )
      ? 'good'
      : /^(DOWN|FAILED|critical|Disconnected)$/i.test(value)
        ? 'bad'
        : /pending|miss|degraded|warning|processing|interrupt/i.test(value)
          ? 'warn'
          : 'neutral';
  return (
    <span className={'badge ' + color}>
      <i />
      {value.replaceAll('_', ' ')}
    </span>
  );
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
export function Loading() {
  return <div className="skeleton" role="status" aria-label="Loading" />;
}
export function Facts({ values }: { values: Record<string, ReactNode> }) {
  return (
    <dl>
      {Object.entries(values).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}
export function Pages() {
  const { catalog, page, setPage } = useApp(),
    count = catalog.data?.meta.totalPages || 1;
  return count > 1 ? (
    <div className="row">
      <button
        aria-label="Previous files"
        disabled={page === 1}
        onClick={() => setPage(page - 1)}
      >
        <ChevronLeft />
      </button>
      {page} / {count}
      <button
        aria-label="Next files"
        disabled={page === count}
        onClick={() => setPage(page + 1)}
      >
        <ChevronRight />
      </button>
    </div>
  ) : null;
}
export function Picker({ video = false }: { video?: boolean }) {
  const { catalog, file, select } = useApp();
  const files = (catalog.data?.data || []).filter(
    (f) => f.currentVersion && (!video || f.mimeType.startsWith('video/')),
  );
  if (catalog.isPending) return <Loading />;
  if (catalog.error) return <Empty>{catalog.error.message}</Empty>;
  return (
    <div className="row picker">
      <select
        aria-label="Select content"
        value={files.some((f) => f.id === file?.id) ? file?.id : ''}
        onChange={(e) => select(e.target.value)}
      >
        <option value="" disabled>
          {files.length
            ? 'Select ' + (video ? 'video' : 'file')
            : 'No available ' + (video ? 'videos' : 'files') + ' on this page'}
        </option>
        {files.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name} · v{f.currentVersion?.versionNumber}
          </option>
        ))}
      </select>
      <Pages />
    </div>
  );
}
export function Drop({ compact = false }: { compact?: boolean }) {
  const { transfer, canUpload } = useApp();
  const input = useRef<HTMLInputElement>(null);
  if (!canUpload)
    return <Empty>Uploads require a Streamer or Admin account.</Empty>;
  const choose = (f?: File) => {
    if (f) {
      transfer.choose(f);
      if (compact) go('uploads');
    }
  };
  return (
    <>
      <input
        hidden
        type="file"
        ref={input}
        onChange={(e) => {
          choose(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <button
        disabled={transfer.active}
        className={'drop ' + (compact ? 'compact' : '')}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          choose(e.dataTransfer.files[0]);
        }}
        onClick={() => input.current?.click()}
      >
        <UploadCloud />
        Drop a file here or browse
        {!compact && (
          <small>Resumable transfer · SHA-256 verification per chunk</small>
        )}
      </button>
    </>
  );
}
