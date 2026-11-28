/**
 * Dashboard-only derived state: corridor geometry, throughput and the
 * per-vehicle speed history used by the details chart.
 */

import { useEffect, useRef, useState } from 'react';
import { fetchRoutes, fetchVehicleHistory } from '../lib/api';
import type { HistoryPoint, Route, VehicleRecord } from '../lib/types';

const HISTORY_LIMIT = 180;

/** Corridor geometry is static; fetch once and keep it for the session. */
export function useRoutes(): Route[] {
  const [routes, setRoutes] = useState<Route[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    fetchRoutes(controller.signal)
      .then(setRoutes)
      .catch(() => {
        /* geometry is decorative; markers still render without it */
      });
    return () => controller.abort();
  }, []);
  return routes;
}

/** Smoothed clean-message rate in messages per second. */
export function useMessageRate(cleanCount: number): number {
  const previous = useRef<{ count: number; at: number } | null>(null);
  const [rate, setRate] = useState(0);

  useEffect(() => {
    const at = Date.now();
    const last = previous.current;
    if (!last) {
      previous.current = { count: cleanCount, at };
      return;
    }
    const seconds = (at - last.at) / 1000;
    // A throttled/backgrounded tab can deliver buffered frames in one burst;
    // skip those samples instead of reporting a fictional thousands-of-Hz rate.
    if (seconds < 0.4) return;
    previous.current = { count: cleanCount, at };
    if (cleanCount < last.count) return;
    const current = (cleanCount - last.count) / seconds;
    if (!Number.isFinite(current) || current > 200) return;
    setRate((prev) => (prev === 0 ? current : prev * 0.65 + current * 0.35));
  }, [cleanCount]);

  return rate;
}

/**
 * Live speed series per vehicle, seeded from the bridge's history endpoint
 * when a vehicle is selected so the chart has data before this tab saw it.
 */
export function useSpeedHistory(
  vehicles: VehicleRecord[],
  selectedId: string | null,
): HistoryPoint[] {
  const [series, setSeries] = useState<Record<string, HistoryPoint[]>>({});
  const seen = useRef(new Map<string, string>());

  useEffect(() => {
    setSeries((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const v of vehicles) {
        if (seen.current.get(v.vehicle_id) === v.updated_at) continue;
        seen.current.set(v.vehicle_id, v.updated_at);
        const point: HistoryPoint = {
          t: v.updated_at,
          speed_kmh: v.speed_kmh,
          g_net: typeof v.g_net === 'number' ? v.g_net : 0,
          safety_score: v.safety_score,
        };
        const list = next[v.vehicle_id] ? [...next[v.vehicle_id], point] : [point];
        next[v.vehicle_id] = list.length > HISTORY_LIMIT ? list.slice(-HISTORY_LIMIT) : list;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [vehicles]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    fetchVehicleHistory(selectedId, HISTORY_LIMIT)
      .then((points) => {
        if (cancelled || points.length === 0) return;
        setSeries((prev) => {
          const merged = new Map<string, HistoryPoint>();
          for (const point of [...points, ...(prev[selectedId] ?? [])]) {
            merged.set(point.t, point);
          }
          const list = [...merged.values()].sort(
            (a, b) => Date.parse(a.t) - Date.parse(b.t),
          );
          return { ...prev, [selectedId]: list.slice(-HISTORY_LIMIT) };
        });
      })
      .catch(() => {
        /* keep the live series; backfill is best-effort */
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  return selectedId ? (series[selectedId] ?? []) : [];
}
