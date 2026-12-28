import {
  Activity,
  ArrowUpFromLine,
  Bell,
  ChartNoAxesCombined,
  ChevronRight,
  CloudUpload,
  CodeXml,
  Database,
  FileStack,
  Film,
  Fullscreen,
  Globe2,
  HeartPulse,
  Inbox,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeft,
  Presentation,
  Radio,
  RefreshCw,
  Route,
  Search,
  Settings,
  Sun,
  MonitorPlay,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { go, history, useApp } from './context';
import { environment, notice, notifyError, queries } from '../lib/api';
import { time, safeText } from '../lib/format';
import { Dialog, Status } from '../components/ui';
import { Content, exit } from './Content';
const groups: Record<
  string,
  [string, string, LucideIcon, ('admin' | 'stream' | 'tools')?][]
> = {
  Overview: [
    ['', 'Dashboard', LayoutDashboard],
    ['activity', 'Live activity', Radio],
    ['demo', 'Live CDN demo', MonitorPlay],
  ],
  Content: [
    ['files', 'Files', FileStack],
    ['uploads', 'Uploads', CloudUpload, 'stream'],
    ['streaming', 'Video streaming', Film],
  ],
  Network: [
    ['network', 'Edge network', Globe2],
    ['explorer', 'Request explorer', Route],
    ['cache', 'Cache management', Database, 'stream'],
    ['replication', 'Replication', Layers, 'admin'],
  ],
  Observability: [
    ['analytics', 'Analytics', ChartNoAxesCombined, 'stream'],
    ['health', 'System health', HeartPulse],
    ['dlq', 'Dead letter queue', Inbox, 'admin'],
  ],
  Developers: [
    ['keys', 'API keys', KeyRound, 'tools'],
    ['inspector', 'API inspector', CodeXml, 'tools'],
  ],
  System: [['settings', 'Settings', Settings]],
};
export function Layout({ presentMode }: { presentMode: () => void }) {
  const {
    present,
    user,
    admin,
    canUpload,
    connected,
    events,
    nodes,
    samples,
    catalog,
    transfer,
  } = useApp();
  const [collapsed, collapse] = useState(false),
    [mobile, drawer] = useState(false),
    [palette, show] = useState(false),
    [alerts, bell] = useState(false),
    [search, filter] = useState('');
  const [light, theme] = useState(
    () => localStorage.getItem('pravah.theme') === 'light',
  );
  const toggle = () => {
    localStorage.setItem('pravah.theme', light ? 'dark' : 'light');
    theme(!light);
  };
  useEffect(() => {
    document.documentElement.dataset.theme = light ? 'light' : 'dark';
  }, [light]);
  const toast = notice.use();
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => notice.set(''), 4500);
      return () => clearTimeout(t);
    }
  }, [toast]);
  const path = useSyncExternalStore(
    history.subscribe,
    () => history.location.pathname,
  ).slice(1);
  const allowed = Object.entries(groups)
    .map(([name, items]) => ({
      name,
      items: items.filter(
        ([p, , , role]) =>
          (role !== 'admin' || admin) &&
          (role !== 'stream' || canUpload) &&
          (!present || (role !== 'tools' && p !== 'dlq')),
      ),
    }))
    .filter((g) => g.items.length);
  const all = allowed.flatMap((g) => g.items);
  const current = all.find(([p]) => p === path) ?? all[0];
  const [page, title] = current;
  const section = allowed.find((g) => g.items.includes(current))!.name;
  const navigate = (p: string) => {
    drawer(false);
    show(false);
    filter('');
    go(p);
  };
  useEffect(() => {
    if (path !== page) history.replace('/' + page);
    window.scrollTo(0, 0);
  }, [path, page]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        show((s) => !s);
      }
      if (e.key === 'Escape') drawer(false);
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const mini = (collapsed || present) && !mobile;
  const updated = Math.max(
    nodes.dataUpdatedAt,
    samples.at(-1)?.at || 0,
    catalog.dataUpdatedAt,
  );
  const status =
    nodes.error || !nodes.data?.total
      ? 'Unknown'
      : connected && nodes.data.healthy === nodes.data.total
        ? 'Operational'
        : 'Degraded';
  const notifications = events.filter(
    (e) => e.severity !== 'info' || e.type === 'edge.health_changed',
  );
  return (
    <div
      className={
        'shell ' +
        (mini ? 'mini ' : '') +
        (present ? 'present ' : '') +
        (mobile ? 'menuOpen' : '')
      }
    >
      {mobile && (
        <button
          className="scrim"
          aria-label="Close navigation"
          onClick={() => drawer(false)}
        />
      )}
      <aside>
        <div className="brand">
          <img src="/mark.svg" alt="Pravah" />
          {!mini && (
            <>
              Pravah
              <button
                aria-label="Collapse navigation"
                className="icon"
                onClick={() => (mobile ? drawer(false) : collapse(true))}
              >
                <PanelLeft />
              </button>
            </>
          )}
        </div>
        {mini && !present && (
          <button
            className="icon"
            aria-label="Expand navigation"
            onClick={() => collapse(false)}
          >
            <PanelLeft />
          </button>
        )}
        <nav>
          {allowed.map((g) => (
            <div key={g.name}>
              {!mini && <h4>{g.name}</h4>}
              {g.items.map(([p, name, Icon]) => (
                <a
                  key={p}
                  href={'/' + p}
                  aria-label={name}
                  title={name}
                  aria-current={page === p ? 'page' : undefined}
                  onClick={(e) => {
                    if (!e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      navigate(p);
                    }
                  }}
                >
                  <Icon />
                  {!mini && name}
                  {p === 'uploads' && transfer.active && (
                    <i className="Uploading" />
                  )}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <div className="account">
          <span className="avatar">
            {present ? 'P' : user.username.slice(0, 2).toUpperCase()}
          </span>
          {!mini && (
            <>
              <div className="grow">
                <b>{present ? 'Private' : user.username}</b>
                <small>{user.role}</small>
              </div>
              <button
                title="Sign out"
                aria-label="Sign out"
                className="icon"
                onClick={exit}
              >
                <LogOut />
              </button>
            </>
          )}
        </div>
      </aside>
      <main>
        <header>
          <div className="row">
            <button
              className="icon mobile"
              aria-label="Menu"
              onClick={() => drawer(true)}
            >
              <Menu />
            </button>
            <span className="crumb">
              {section}
              <ChevronRight />
            </span>
            <b>{title}</b>
            <small className="env">{environment}</small>
          </div>
          <div className="row toolbar">
            {!present && (
              <button
                className="search"
                aria-label="Search pages"
                onClick={() => show(true)}
              >
                <Search />
                <span>Search</span>
                <kbd>⌘ K</kbd>
              </button>
            )}
            <span
              className={'connection ' + (connected ? 'good' : 'warn')}
              title={
                connected ? 'Telemetry connected' : 'Telemetry disconnected'
              }
            >
              <i />
              <span>{connected ? 'Connected' : 'Offline'}</span>
            </span>
            {!present && (
              <>
                <button
                  className="icon"
                  aria-label="Toggle theme"
                  title="Toggle theme"
                  onClick={toggle}
                >
                  {light ? <Moon /> : <Sun />}
                </button>
                <button
                  className="icon"
                  aria-label="Notifications"
                  onClick={() => bell(true)}
                >
                  <Bell />
                  {notifications.length > 0 && <i className="warningDot" />}
                </button>
              </>
            )}
            <button
              title="Presentation mode"
              aria-label="Presentation mode"
              aria-pressed={present}
              className="icon"
              onClick={presentMode}
            >
              <Presentation />
            </button>
            {present && (
              <button
                className="icon"
                aria-label="Fullscreen"
                onClick={() =>
                  void (
                    document.fullscreenElement
                      ? document.exitFullscreen()
                      : document.documentElement.requestFullscreen()
                  ).catch(notifyError)
                }
              >
                <Fullscreen />
              </button>
            )}
          </div>
        </header>
        <div className="workspace">
          <div className="between pageTitle">
            <div className="row">
              <h1>{!page ? 'Overview' : title}</h1>
              {(!page || page === 'demo') && <Status value={status} />}
            </div>
            <div className="row">
              {updated > 0 && (
                <small className="updated">Updated {time(updated)}</small>
              )}
              <button
                className="icon"
                aria-label="Refresh"
                onClick={() => void queries.invalidateQueries()}
              >
                <RefreshCw />
              </button>
              {canUpload && !present && !['uploads', 'demo'].includes(page) && (
                <button className="primary" onClick={() => navigate('uploads')}>
                  <ArrowUpFromLine />
                  Upload file
                </button>
              )}
            </div>
          </div>
          <Content page={page} toggle={toggle} light={light} />
        </div>
      </main>
      {toast && (
        <div role="status" className="toast">
          {present ? safeText(toast) : toast}
          <button
            className="icon"
            aria-label="Dismiss"
            onClick={() => notice.set('')}
          >
            <X />
          </button>
        </div>
      )}
      {palette && (
        <Dialog title="Go to" close={() => show(false)}>
          <input
            autoFocus
            placeholder="Search pages…"
            value={search}
            onChange={(e) => filter(e.target.value)}
          />
          {all
            .filter(([, s]) => s.toLowerCase().includes(search.toLowerCase()))
            .map(([p, name, Icon]) => (
              <button className="text" key={p} onClick={() => navigate(p)}>
                <Icon />
                {name}
              </button>
            ))}
        </Dialog>
      )}
      {alerts && (
        <Dialog title="Notifications" drawer close={() => bell(false)}>
          {!notifications.length && (
            <p>No warnings or health changes this session.</p>
          )}
          {notifications.map((e, i) => (
            <div key={i} className="row">
              <Activity />
              {e.description} · {e.edge} · {time(e.at)}
            </div>
          ))}
        </Dialog>
      )}
    </div>
  );
}
