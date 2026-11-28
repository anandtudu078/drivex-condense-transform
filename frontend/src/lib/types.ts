/**
 * Wire types for the DriveX Fleet Control frontend.
 *
 * These mirror the payloads produced by the DriveX transform and the
 * FastAPI bridge exactly. Nothing here is invented: if a field is not in
 * this file it is because the stream does not send it (notably there is
 * no GPS coordinate and no driver name in the telemetry schema).
 */

export type RiskLevel = 'HIGH' | 'MODERATE' | 'LOW';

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
  vehicles: VehicleRecord[];
  alerts: AlertRecord[];
  dlq: DlqRecord[];
}

/** Every frame the socket can deliver, discriminated on `type`. */
export type StreamEnvelope =
  | ({ type: 'INITIAL_SNAPSHOT' } & SnapshotPayload)
  | { type: 'TELEMETRY_UPDATE'; vehicle: VehicleRecord; stats: StreamStats }
  | { type: 'CRITICAL_ALERT'; alert: AlertRecord; stats: StreamStats }
  | { type: 'DLQ_EVENT'; dlq: DlqRecord; stats: StreamStats };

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
    t === 'DLQ_EVENT'
  );
}
