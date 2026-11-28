/**
 * REST helpers for the pieces the WebSocket does not carry: corridor
 * geometry, per-vehicle history and driver actions. All paths are relative
 * to the configured API base (the Vite/nginx proxy in dev and prod).
 */

import { apiUrl } from './config';
import type { DriverAction, HistoryPoint, Route } from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: { Accept: 'application/json', ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === 'string') detail = body.detail;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

export async function fetchRoutes(signal?: AbortSignal): Promise<Route[]> {
  const data = await request<{ routes: Route[] }>('/api/routes', { signal });
  return Array.isArray(data.routes) ? data.routes : [];
}

export async function fetchVehicleHistory(
  vehicleId: string,
  limit = 180,
): Promise<HistoryPoint[]> {
  const data = await request<{ points: HistoryPoint[] }>(
    `/api/vehicles/${encodeURIComponent(vehicleId)}/history?limit=${limit}`,
  );
  return Array.isArray(data.points) ? data.points : [];
}

export async function intervene(
  vehicleId: string,
  directive?: string,
  action = 'SLOWDOWN',
): Promise<DriverAction> {
  return request<DriverAction>('/api/intervene', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      vehicle_id: vehicleId,
      directive: directive ?? null,
      action,
    }),
  });
}

export async function sendSlowdownAlert(
  vehicleId: string,
  message?: string,
): Promise<DriverAction> {
  return request<DriverAction>(`/api/vehicles/${encodeURIComponent(vehicleId)}/alert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(message ? { message } : {}),
  });
}
