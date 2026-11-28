/**
 * Pure derivation layer — no React, no DOM, no I/O.
 *
 * Everything the dashboard needs to *conclude* something lives here so it
 * can be unit tested without rendering a single component.
 */

import type {
  AlertRecord,
  DlqRecord,
  RiskLevel,
  StreamStats,
  VehicleRecord,
} from './types';

export type SortKey = 'safety_score' | 'speed_kmh' | 'drive_duration_mins' | 'vehicle_id' | 'updated_at';
export type SortDirection = 'asc' | 'desc';
export type RiskFilter = 'ALL' | RiskLevel;

export interface FleetKpis {
  totalVehicles: number;
  meanScore: number;
  worstScore: number;
  highRiskCount: number;
  moderateRiskCount: number;
  lowRiskCount: number;
  alertsPerMin: number;
  dlqRate: number;
}

export interface DlqGroup {
  reason: string;
  count: number;
  latest: DlqRecord;
  entries: DlqRecord[];
}

export const RISK_ORDER: Record<RiskLevel, number> = {
  HIGH: 0,
  MODERATE: 1,
  LOW: 2,
};

/** Risk bucket counts, always returning all three keys so the UI is stable. */
export function riskCounts(vehicles: VehicleRecord[]): Record<RiskLevel, number> {
  const counts: Record<RiskLevel, number> = { HIGH: 0, MODERATE: 0, LOW: 0 };
  for (const v of vehicles) {
    if (v.risk_level === 'HIGH') counts.HIGH += 1;
    else if (v.risk_level === 'MODERATE') counts.MODERATE += 1;
    else counts.LOW += 1;
  }
  return counts;
}

export function meanScore(vehicles: VehicleRecord[]): number {
  if (vehicles.length === 0) return 0;
  const sum = vehicles.reduce((acc, v) => acc + safeScore(v), 0);
  return sum / vehicles.length;
}

export function worstScore(vehicles: VehicleRecord[]): number {
  if (vehicles.length === 0) return 0;
  return Math.min(...vehicles.map(safeScore));
}

function safeScore(v: VehicleRecord): number {
  return Number.isFinite(v.safety_score) ? v.safety_score : 0;
}

/**
 * Alerts-per-minute estimated from the alert ring buffer window.
 * The ring holds at most 25 entries, so we measure the span between the
 * newest and oldest entries rather than assuming a fixed window.
 */
export function alertsPerMin(alerts: AlertRecord[], now = Date.now()): number {
  if (alerts.length === 0) return 0;
  const times = alerts
    .map((a) => Date.parse(a.received_at))
    .filter((t) => !Number.isNaN(t))
    .sort((a, b) => a - b);
  if (times.length === 0) return 0;
  if (times.length === 1) return 0;
  const spanMs = Math.max(times[times.length - 1] - times[0], 1000);
  const spanMin = Math.min(spanMs / 60000, (now - times[0]) / 60000);
  return (times.length - 1) / Math.max(spanMin, 1 / 60);
}

/** DLQ share of everything the bridge has seen, as a percentage. */
export function dlqRate(stats: StreamStats): number {
  const total = stats.clean_count + stats.alert_count + stats.dlq_count;
  if (total <= 0) return 0;
  return (stats.dlq_count / total) * 100;
}

export function deriveFleetKpis(
  vehicles: VehicleRecord[],
  alerts: AlertRecord[],
  stats: StreamStats,
  now = Date.now(),
): FleetKpis {
  const counts = riskCounts(vehicles);
  return {
    totalVehicles: vehicles.length,
    meanScore: meanScore(vehicles),
    worstScore: worstScore(vehicles),
    highRiskCount: counts.HIGH,
    moderateRiskCount: counts.MODERATE,
    lowRiskCount: counts.LOW,
    alertsPerMin: alertsPerMin(alerts, now),
    dlqRate: dlqRate(stats),
  };
}

/** Highest-risk vehicles first — this is the "what needs attention" list. */
export function topRiskVehicles(vehicles: VehicleRecord[], limit = 5): VehicleRecord[] {
  return [...vehicles]
    .sort((a, b) => {
      const risk = RISK_ORDER[a.risk_level] - RISK_ORDER[b.risk_level];
      if (risk !== 0) return risk;
      return safeScore(a) - safeScore(b);
    })
    .slice(0, limit);
}

export function sortVehicles(
  vehicles: VehicleRecord[],
  key: SortKey,
  direction: SortDirection,
): VehicleRecord[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...vehicles].sort((a, b) => {
    if (key === 'vehicle_id') {
      return a.vehicle_id.localeCompare(b.vehicle_id) * factor;
    }
    if (key === 'updated_at') {
      const at = Date.parse(a.updated_at) || 0;
      const bt = Date.parse(b.updated_at) || 0;
      return (at - bt) * factor;
    }
    const av = Number.isFinite(a[key] as number) ? (a[key] as number) : 0;
    const bv = Number.isFinite(b[key] as number) ? (b[key] as number) : 0;
    return (av - bv) * factor;
  });
}

export function filterVehicles(
  vehicles: VehicleRecord[],
  query: string,
  risk: RiskFilter,
): VehicleRecord[] {
  const q = query.trim().toLowerCase();
  return vehicles.filter((v) => {
    if (risk !== 'ALL' && v.risk_level !== risk) return false;
    if (q.length === 0) return true;
    return (
      v.vehicle_id.toLowerCase().includes(q) ||
      String(v.vehicle_type ?? '').toLowerCase().includes(q) ||
      String(v.weather ?? '').toLowerCase().includes(q) ||
      String(v.event_type ?? '').toLowerCase().includes(q)
    );
  });
}

/** Groups DLQ entries by reason so repeated failure modes collapse into one row. */
export function groupDlq(entries: DlqRecord[]): DlqGroup[] {
  const map = new Map<string, DlqRecord[]>();
  for (const e of entries) {
    const reason = e.reason || 'UNKNOWN';
    const bucket = map.get(reason);
    if (bucket) bucket.push(e);
    else map.set(reason, [e]);
  }
  return [...map.entries()]
    .map(([reason, group]) => {
      const sorted = [...group].sort(
        (a, b) => (b.ingest_ts_ms || 0) - (a.ingest_ts_ms || 0),
      );
      return {
        reason,
        count: group.length,
        latest: sorted[0],
        entries: sorted,
      };
    })
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

/** Alerts for a single vehicle, newest first. */
export function alertsForVehicle(alerts: AlertRecord[], vehicleId: string): AlertRecord[] {
  return alerts.filter((a) => a.vehicle_id === vehicleId);
}

/**
 * Rolling score history per vehicle is not retained server-side, so the
 * detail panel derives a short trend from the alert ring instead. Returns
 * the score series oldest → newest, capped at `limit` points.
 */
export function scoreTrend(
  alerts: AlertRecord[],
  vehicleId: string,
  limit = 20,
): number[] {
  return alertsForVehicle(alerts, vehicleId)
    .filter((a) => typeof a.safety_score === 'number' && Number.isFinite(a.safety_score))
    .slice(0, limit)
    .reverse()
    .map((a) => a.safety_score as number);
}

/** True when the backend's fatigue rule (drive >= 120 mins) should be surfaced. */
export function isFatigued(vehicle: Pick<VehicleRecord, 'drive_duration_mins'>): boolean {
  return Number.isFinite(vehicle.drive_duration_mins) && vehicle.drive_duration_mins >= 120;
}
