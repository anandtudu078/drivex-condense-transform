import { describe, expect, it } from 'vitest';
import type { VehicleRecord } from '../lib/types';

/** Factory for a complete, valid VehicleRecord with overridable fields. */
export function makeVehicle(overrides: Partial<VehicleRecord> = {}): VehicleRecord {
  return {
    vehicle_id: 'DL01AB1234',
    vehicle_type: 'car',
    weather: 'rain',
    speed_kmh: 74.5,
    accel_x: 0.02,
    accel_y: -0.01,
    accel_z: 1.0,
    g_net: 1.0,
    drive_duration_mins: 49,
    severity: 'NORMAL',
    event_type: 'CRUISE',
    transform_ts_ms: 1_700_000_000_000,
    safety_score: 92,
    risk_level: 'LOW',
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

export function makeAlert(overrides: Record<string, unknown> = {}) {
  return {
    vehicle_id: 'DL01AB1234',
    received_at: new Date().toISOString(),
    severity: 'CRITICAL',
    event_type: 'HARSH_BRAKE',
    speed_kmh: 88,
    safety_score: 60,
    ...overrides,
  };
}

export function makeDlq(overrides: Record<string, unknown> = {}) {
  return {
    reason: 'MISSING_REQUIRED_FIELDS',
    raw_payload: '{"vehicle_id":"X","malformed_test":true}',
    ingest_ts_ms: Date.now(),
    received_at: new Date().toISOString(),
    ...overrides,
  };
}

export { describe, expect, it };
