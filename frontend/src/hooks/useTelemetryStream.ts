/**
 * `useTelemetryStream` — the single source of truth for live fleet data.
 *
 * Responsibilities:
 *  - open the WebSocket, keep it alive, and reconnect with jittered
 *    exponential backoff when it drops
 *  - send a small keepalive frame periodically so a host that spins idle
 *    services down (Render's free plan, for instance) stays awake while the
 *    dashboard is open
 *  - treat every inbound frame as untrusted input and validate it
 *  - merge INITIAL_SNAPSHOT wholesale, upsert TELEMETRY_UPDATE by vehicle_id
 *  - keep bounded rings for alerts and DLQ (mirrors the backend's deque
 *    maxlens of 25 / 20 so memory stays flat on a long-lived dashboard)
 *  - expose a heartbeat watchdog: silence for longer than `staleMs` forces
 *    a reconnect rather than leaving a silently-dead "live" indicator
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isAlertRecord,
  isDlqRecord,
  isDriverAction,
  isStreamEnvelope,
  isVehicleRecord,
  type AlertRecord,
  type ConnectionStatus,
  type DlqRecord,
  type DriverAction,
  type StreamEnvelope,
  type StreamStats,
  type VehicleRecord,
} from '../lib/types';

export const ALERT_RING_SIZE = 25;
export const DLQ_RING_SIZE = 20;
export const ACTION_RING_SIZE = 25;
const BASE_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 15000;
const DEFAULT_STALE_MS = 15000;
/**
 * Inbound silence that spins a Render free web service down is 15 minutes.
 * Frames the browser only *receives* do not count, so the client sends this
 * harmless heartbeat every 30s. It costs nothing when nobody is watching and
 * avoids the 24/7 instance-hour burn of an external uptime pinger.
 */
export const KEEPALIVE_MS = 30000;
const KEEPALIVE_FRAME = '{"type":"PING"}';

export interface TelemetryStreamOptions {
  /** WebSocket path, resolved from VITE_WS_PATH. */
  url: string;
  /** Treat the stream as stale if no frame arrives within this window. */
  staleMs?: number;
  /** Injectable for tests. */
  WebSocketImpl?: typeof WebSocket;
  /** Injectable for tests. */
  now?: () => number;
}

export interface TelemetryStreamState {
  status: ConnectionStatus;
  vehicles: VehicleRecord[];
  alerts: AlertRecord[];
  dlq: DlqRecord[];
  actions: DriverAction[];
  /** Most recent DISPATCH_ACK, used to confirm closed-loop interventions. */
  lastAck: DriverAction | null;
  stats: StreamStats;
  lastMessageAt: number | null;
  attempts: number;
  nextRetryMs: number | null;
  /** Forces an immediate reconnect (used by the header's Retry button). */
  reconnect: () => void;
}

const EMPTY_STATS: StreamStats = { clean_count: 0, alert_count: 0, dlq_count: 0 };

function pushBounded<T>(ring: T[], entry: T, max: number): T[] {
  const next = [entry, ...ring];
  return next.length > max ? next.slice(0, max) : next;
}

/** Pure reducer body — exported so it can be tested without a socket. */
export interface StreamBuffers {
  vehicles: VehicleRecord[];
  alerts: AlertRecord[];
  dlq: DlqRecord[];
  actions: DriverAction[];
  lastAck: DriverAction | null;
  stats: StreamStats;
}

export function applyEnvelope(current: StreamBuffers, frame: StreamEnvelope): StreamBuffers {
  switch (frame.type) {
    case 'INITIAL_SNAPSHOT': {
      return {
        vehicles: (frame.vehicles ?? []).filter(isVehicleRecord),
        alerts: (frame.alerts ?? []).filter(isAlertRecord).slice(0, ALERT_RING_SIZE),
        dlq: (frame.dlq ?? []).filter(isDlqRecord).slice(0, DLQ_RING_SIZE),
        actions: (frame.actions ?? []).filter(isDriverAction).slice(0, ACTION_RING_SIZE),
        lastAck: current.lastAck,
        stats: frame.stats ?? current.stats,
      };
    }
    case 'TELEMETRY_UPDATE': {
      if (!isVehicleRecord(frame.vehicle)) return current;
      const idx = current.vehicles.findIndex(
        (v) => v.vehicle_id === frame.vehicle.vehicle_id,
      );
      const vehicles =
        idx === -1
          ? [...current.vehicles, frame.vehicle]
          : current.vehicles.map((v, i) => (i === idx ? frame.vehicle : v));
      return { ...current, vehicles, stats: frame.stats ?? current.stats };
    }
    case 'CRITICAL_ALERT': {
      if (!isAlertRecord(frame.alert)) return current;
      return {
        ...current,
        alerts: pushBounded(current.alerts, frame.alert, ALERT_RING_SIZE),
        stats: frame.stats ?? current.stats,
      };
    }
    case 'DLQ_EVENT': {
      if (!isDlqRecord(frame.dlq)) return current;
      return {
        ...current,
        dlq: pushBounded(current.dlq, frame.dlq, DLQ_RING_SIZE),
        stats: frame.stats ?? current.stats,
      };
    }
    case 'DRIVER_ALERT': {
      if (!isDriverAction(frame.action)) return current;
      return {
        ...current,
        actions: pushBounded(current.actions, frame.action, ACTION_RING_SIZE),
      };
    }
    case 'DISPATCH_ACK': {
      if (!isDriverAction(frame.dispatch)) return current;
      return {
        ...current,
        actions: pushBounded(current.actions, frame.dispatch, ACTION_RING_SIZE),
        lastAck: frame.dispatch,
      };
    }
    default:
      return current;
  }
}

/** Jittered exponential backoff: 1s, 2s, 4s, 8s, 15s (capped), ±30% jitter. */
export function backoffDelay(attempt: number, random = Math.random): number {
  const raw = Math.min(BASE_BACKOFF_MS * 2 ** Math.max(0, attempt - 1), MAX_BACKOFF_MS);
  const jitter = raw * 0.3 * (random() * 2 - 1);
  return Math.max(250, Math.round(raw + jitter));
}

export function useTelemetryStream(options: TelemetryStreamOptions): TelemetryStreamState {
  const { url, staleMs = DEFAULT_STALE_MS, WebSocketImpl, now = Date.now } = options;

  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [buffers, setBuffers] = useState<StreamBuffers>({
    vehicles: [],
    alerts: [],
    dlq: [],
    actions: [],
    lastAck: null,
    stats: EMPTY_STATS,
  });
  const [lastMessageAt, setLastMessageAt] = useState<number | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [nextRetryMs, setNextRetryMs] = useState<number | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const keepaliveRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const attemptsRef = useRef(0);
  const disposedRef = useRef(false);
  const lastMessageRef = useRef<number | null>(null);
  const [manualNonce, setManualNonce] = useState(0);

  const clearTimers = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (watchdogRef.current) {
      clearInterval(watchdogRef.current);
      watchdogRef.current = null;
    }
    if (keepaliveRef.current) {
      clearInterval(keepaliveRef.current);
      keepaliveRef.current = null;
    }
  }, []);

  useEffect(() => {
    disposedRef.current = false;
    const Impl = WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
    if (!Impl) {
      setStatus('offline');
      return;
    }

    const stopKeepalive = () => {
      if (keepaliveRef.current) {
        clearInterval(keepaliveRef.current);
        keepaliveRef.current = null;
      }
    };

    const sendKeepalive = () => {
      const socket = socketRef.current;
      if (!socket || socket.readyState !== 1 /* WebSocket.OPEN */) return;
      try {
        socket.send(KEEPALIVE_FRAME);
      } catch {
        // The socket closed between the readyState check and send; onclose
        // drives the reconnect.
      }
    };

    const connect = () => {
      if (disposedRef.current) return;
      setStatus(attemptsRef.current === 0 ? 'connecting' : 'reconnecting');
      setNextRetryMs(null);

      let socket: WebSocket;
      try {
        socket = new Impl(url);
      } catch {
        scheduleReconnect();
        return;
      }
      socketRef.current = socket;

      socket.onopen = () => {
        if (disposedRef.current) return;
        attemptsRef.current = 0;
        setAttempts(0);
        setStatus('live');
        stopKeepalive();
        keepaliveRef.current = setInterval(sendKeepalive, KEEPALIVE_MS);
      };

      socket.onmessage = (event: MessageEvent) => {
        if (disposedRef.current) return;
        lastMessageRef.current = now();
        setLastMessageAt(lastMessageRef.current);
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!isStreamEnvelope(parsed)) return;
        setBuffers((current) => applyEnvelope(current, parsed));
      };

      socket.onerror = () => {
        // `onclose` always follows an error for browser WebSockets; the
        // reconnect is scheduled there to avoid double-scheduling.
      };

      socket.onclose = () => {
        if (disposedRef.current) return;
        socketRef.current = null;
        stopKeepalive();
        scheduleReconnect();
      };
    };

    const scheduleReconnect = () => {
      if (disposedRef.current) return;
      attemptsRef.current += 1;
      setAttempts(attemptsRef.current);
      const delay = backoffDelay(attemptsRef.current);
      setNextRetryMs(delay);
      setStatus('reconnecting');
      clearTimersKeepAttempts();
      timerRef.current = setTimeout(connect, delay);
    };

    // Only clears the reconnect timer — the watchdog is managed separately.
    const clearTimersKeepAttempts = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    connect();

    watchdogRef.current = setInterval(() => {
      if (disposedRef.current) return;
      const last = lastMessageRef.current;
      if (last === null) return;
      if (now() - last > staleMs && socketRef.current) {
        // Silence past the threshold: tear the socket down and let onclose
        // drive a fresh reconnect instead of showing a false "live" state.
        const stale = socketRef.current;
        socketRef.current = null;
        try {
          stale.close();
        } catch {
          /* already closed */
        }
        scheduleReconnect();
      }
    }, Math.max(1000, Math.floor(staleMs / 3)));

    return () => {
      disposedRef.current = true;
      clearTimers();
      const socket = socketRef.current;
      socketRef.current = null;
      if (socket) {
        socket.onclose = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onopen = null;
        try {
          socket.close();
        } catch {
          /* already closed */
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, staleMs, WebSocketImpl, now, manualNonce]);

  const reconnect = useCallback(() => {
    attemptsRef.current = 0;
    setAttempts(0);
    setManualNonce((n) => n + 1);
  }, []);

  return {
    status,
    vehicles: buffers.vehicles,
    alerts: buffers.alerts,
    dlq: buffers.dlq,
    actions: buffers.actions,
    lastAck: buffers.lastAck,
    stats: buffers.stats,
    lastMessageAt,
    attempts,
    nextRetryMs,
    reconnect,
  };
}
