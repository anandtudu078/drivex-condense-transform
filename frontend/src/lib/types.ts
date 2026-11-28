/**
 * Wire types for the DriveX Fleet Control frontend.
 *
 * These mirror the payloads produced by the DriveX transform and the
 * FastAPI bridge exactly. Nothing here is invented: if a field is not in
 * this file it is because the stream does not send it (notably there is
 * no GPS coordinate and no driver name in the telemetry schema).
 */

export type RiskLevel = 'HIGH' | 'MODERATE' | 'LOW';

export type RiskTrend = 'RISING' | 'RECOVERING' | 'STABLE';

export interface DispatchDirective {
  action: string;
  directive: string;
  priority: 'NONE' | 'SCHEDULED' | 'IMMEDIATE' | string;
}

export type Severity = 'NORMAL' | 'WARNING' | 'CRITICAL' | string;

export type EventType =
  | 'CRUISE'
  | 'HARSH_BRAKE'
  | 'SHARP_CORNER'
  | 'CRASH_IMPACT'
  | 'FATIGUE_CHECK'
  | string;

/** One enriched telemetry record as held in `FleetState.vehicles`. */
export interface VehicleRecord {
  vehicle_id: string;
  vehicle_type: string;
  weather: string;
  speed_kmh: number;
  accel_x: number;
  accel_y: number;
  accel_z: number;
  g_net: number;
  drive_duration_mins: number;
  severity: Severity;
  event_type: EventType;
  transform_ts_ms: number;
  timestamp?: string;
  /** Derived server-side by `FleetState.score()`. 0–100. */
  safety_score: number;
  risk_level: RiskLevel;
  /** ISO-8601, when the API bridge last refreshed this vehicle. */
  updated_at: string;
  /** GPS position, only present when the producer sends it. */
  lat?: number;
  lon?: number;
  heading_deg?: number;
  /** Corridor id + display name (e.g. `nh48`, `NH-48`). */
  corridor?: string;
  corridor_name?: string;
  route_corridor?: string;
  /** Server-computed position along the corridor, 0..1. */
  corridor_progress?: number;
  /** OBD-II / CAN-bus health telemetry. */
  engine_temp_c?: number | null;
  battery_v?: number | null;
  dtc_code?: string | null;
  alert_category?: string | null;
  /** Compound scoring context from the API. */
  risk_trend?: RiskTrend;
  score_reasons?: string[];
  dispatch?: DispatchDirective;
}

/** One point of the bridge's per-vehicle speed/score history. */
export interface HistoryPoint {
  t: string;
  speed_kmh: number;
  g_net?: number;
  safety_score: number;
}

export interface RouteFleetCount {
  name: string;
  vehicles: number;
}

/** Aggregate counters included in the initial snapshot. */
export interface FleetSummary {
  vehicles: number;
  average_health: number;
  high_risk: number;
  moderate_risk: number;
  low_risk: number;
  alerts: number;
  dlq_errors: number;
  routes: RouteFleetCount[];
}

/** A corridor polyline from `/api/routes`, in [lat, lon] order. */
export interface Route {
  id: string;
  name: string;
  label: string;
  waypoints: Array<[number, number]>;
}

/** Result of the `POST /api/vehicles/{id}/alert` driver action. */
export interface DriverAction {
  id: string;
  vehicle_id: string;
  kind: string;
  status: string;
  message: string;
  priority?: string;
  speed_kmh?: number | null;
  corridor?: string | null;
  directive?: string;
  action?: string;
  /** `kafka` when published, `memory` for the offline fallback. */
  transport?: string;
  issued_at?: string;
  sent_at: string;
}

/** A critical/warning entry from the alert topic. */
export interface AlertRecord extends Partial<VehicleRecord> {
  vehicle_id: string;
  received_at: string;
  severity?: Severity;
  event_type?: EventType;
}

/** A dead-letter entry. `raw_payload` is malformed by definition — never parse it. */
export interface DlqRecord {
  reason: string;
  raw_payload: string;
  ingest_ts_ms: number;
  received_at: string;
}

export interface StreamStats {
  clean_count: number;
  alert_count: number;
  dlq_count: number;
}

export interface SnapshotPayload {
  timestamp: string;
  stats: StreamStats;
  fleet?: FleetSummary;
  vehicles: VehicleRecord[];
  alerts: AlertRecord[];
  dlq: DlqRecord[];
  actions?: DriverAction[];
  active_dispatches?: DriverAction[];
}

/** Every frame the socket can deliver, discriminated on `type`. */
export type StreamEnvelope =
  | ({ type: 'INITIAL_SNAPSHOT' } & SnapshotPayload)
  | { type: 'TELEMETRY_UPDATE'; vehicle: VehicleRecord; stats: StreamStats }
  | { type: 'CRITICAL_ALERT'; alert: AlertRecord; stats: StreamStats }
  | { type: 'DLQ_EVENT'; dlq: DlqRecord; stats: StreamStats }
  | { type: 'DRIVER_ALERT'; action: DriverAction }
  | { type: 'DISPATCH_ACK'; dispatch: DriverAction };

/** Heartbeats are liveness-only frames; they carry no fleet data. */
export interface HeartbeatEnvelope {
  type: 'HEARTBEAT';
  timestamp: string;
  stats: StreamStats;
}

export type ConnectionStatus =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'offline';

/** Narrowing helpers — the socket is untrusted input, so we validate. */
export function isVehicleRecord(value: unknown): value is VehicleRecord {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.vehicle_id === 'string' &&
    v.vehicle_id.length > 0 &&
    typeof v.safety_score === 'number' &&
    Number.isFinite(v.safety_score)
  );
}

export function isDlqRecord(value: unknown): value is DlqRecord {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.reason === 'string' && typeof v.raw_payload === 'string';
}

export function isDriverAction(value: unknown): value is DriverAction {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    typeof v.vehicle_id === 'string' &&
    typeof v.sent_at === 'string'
  );
}

export function isAlertRecord(value: unknown): value is AlertRecord {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.vehicle_id === 'string';
}

export function isStreamEnvelope(value: unknown): value is StreamEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const t = (value as Record<string, unknown>).type;
  return (
    t === 'INITIAL_SNAPSHOT' ||
    t === 'TELEMETRY_UPDATE' ||
    t === 'CRITICAL_ALERT' ||
    t === 'DLQ_EVENT' ||
    t === 'DRIVER_ALERT' ||
    t === 'DISPATCH_ACK'
  );
}
