import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import { auth, base, queries, refresh } from './api';
import { bytes, sanitize } from './format';
import type { Activity, Payloads, Sample } from './types';

export function useLive() {
  const [events, setEvents] = useState<Activity[]>([]);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [connected, setConnected] = useState(false);
  const token = auth.use()?.access_token;
  useEffect(() => {
    if (!token) return;
    let timer: number | undefined;
    let expiry = Infinity;
    try {
      const exp = JSON.parse(
        atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')),
      ).exp;
      if (exp) expiry = exp * 1000;
      if (exp)
        timer = window.setTimeout(
          () => void refresh().catch(() => {}),
          Math.max(1000, exp * 1000 - Date.now() - 15000),
        );
    } catch {
      /* HTTP 401 also handles expired sessions */
    }
    const socket = io(new URL(base).origin, {
      auth: { token },
      transports: ['websocket'],
      reconnectionDelayMax: 15000,
    });
    socket.on('connection_ack', () => setConnected(true));
    socket.on('disconnect', (reason: string) => {
      setConnected(false);
      if (
        reason === 'io server disconnect' &&
        Date.now() >= expiry - 15000 &&
        auth.read()?.access_token === token
      )
        void refresh().catch(() => {});
    });
    socket.on('connect_error', () => setConnected(false));
    socket.on('telemetry.throughput', (s: Sample) =>
      setSamples((prev) => [...prev.slice(-449), { ...s, at: Date.now() }]),
    );
    function listen<K extends keyof Payloads>(
      type: K,
      describe: (p: Payloads[K]) => string,
    ) {
      socket.on(String(type), (p: Payloads[K]) => {
        if (!p || typeof p !== 'object') return;
        const edge =
          'edgeId' in p
            ? p.edgeId
            : 'edgeNodeId' in p
              ? p.edgeNodeId
              : 'replacementNodeId' in p
                ? p.replacementNodeId
                : undefined;
        const bad =
          'newStatus' in p
            ? p.newStatus === 'DOWN'
            : 'status' in p
              ? p.status.toUpperCase() === 'FAILED'
              : type === 'dlq.alert';
        const event: Activity = {
          type,
          at: Date.now(),
          file: 'fileId' in p ? p.fileId : undefined,
          edge,
          latency: 'downloadLatencyMs' in p ? p.downloadLatencyMs : undefined,
          details: sanitize(p),
          description: describe(p),
          severity: bad
            ? 'critical'
            : 'newStatus' in p && p.newStatus === 'DEGRADED'
              ? 'warning'
              : 'info',
        };
        setEvents((prev) => [event, ...prev.slice(0, 199)]);
        if (type === 'edge.health_changed')
          void queries.invalidateQueries({ queryKey: ['/admin/health/nodes'] });
      });
    }
    listen(
      'cache.access',
      (p) => p.eventType.toUpperCase() + ' · ' + bytes(p.bytesServed),
    );
    listen(
      'upload.progress',
      (p) =>
        'Chunk ' + (p.chunkIndex + 1) + ' of ' + p.totalChunks + ' verified',
    );
    listen('edge.health_changed', (p) => p.oldStatus + ' → ' + p.newStatus);
    listen('replication.status', (p) => 'Replication · ' + p.status);
    listen(
      'replication.repaired',
      (p) => 'Repair dispatched from ' + p.deadNodeId,
    );
    listen('cache.invalidated', () => 'Invalidation announced');
    listen(
      'dlq.alert',
      (p) => 'Replication failed after ' + p.attempts + ' attempts',
    );
    return () => {
      clearTimeout(timer);
      socket.removeAllListeners();
      socket.disconnect();
      setConnected(false);
    };
  }, [token]);
  return { connected, events, samples };
}
