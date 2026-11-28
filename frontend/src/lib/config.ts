/**
 * Runtime configuration. Everything is injected at build/dev time via Vite
 * env vars (VITE_*) and defaults to origin-relative paths so the app works
 * behind the dev proxy and the nginx reverse proxy without any change.
 */

function readEnv(key: string, fallback: string): string {
    const value = import.meta.env?.[key];
    return typeof value === 'string' && value.length > 0 ? value : fallback;
}

/** Absolute or origin-relative base for REST calls. */
export const API_BASE = readEnv('VITE_API_BASE', '');

/** WebSocket path, resolved against the current origin. */
export const WS_PATH = readEnv('VITE_WS_PATH', '/ws/telemetry');

/** Interval at which the dashboard refreshes relative timestamps. */
export const UI_TICK_MS = Number(readEnv('VITE_UI_TICK_MS', '1000'));

/** Treat the stream as stale (and reconnect) after this much silence. */
export const STALE_MS = Number(readEnv('VITE_STALE_MS', '15000'));

/** Build an absolute ws:// or wss:// URL from a path, honouring API_BASE. */
export function resolveWsUrl(path: string = WS_PATH): string {
    if (/^wss?:\/\//.test(path)) return path;
    if (typeof window === 'undefined') return path;

    const base = API_BASE ? new URL(API_BASE, window.location.origin) : window.location;
    const proto = base.protocol === 'https:' ? 'wss:' : 'ws:';
    const clean = path.startsWith('/') ? path : `/${path}`;
    return `${proto}//${base.host}${clean}`;
}

/** Absolute REST URL for a path such as `/api/snapshot`. */
export function apiUrl(path: string): string {
    const clean = path.startsWith('/') ? path : `/${path}`;
    return `${API_BASE}${clean}`;
}
