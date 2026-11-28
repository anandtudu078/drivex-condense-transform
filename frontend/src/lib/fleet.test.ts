import { describe, expect, it } from 'vitest';
import {
  alertsForVehicle,
  alertsPerMin,
  deriveFleetKpis,
  dlqRate,
  filterVehicles,
  groupDlq,
  isFatigued,
  meanScore,
  riskCounts,
  scoreTrend,
  sortVehicles,
  topRiskVehicles,
  worstScore,
} from './fleet';
import { makeAlert, makeDlq, makeVehicle } from '../test/factories';

describe('riskCounts', () => {
  it('always returns all three buckets even when empty', () => {
    expect(riskCounts([])).toEqual({ HIGH: 0, MODERATE: 0, LOW: 0 });
  });

  it('buckets vehicles by risk level', () => {
    const counts = riskCounts([
      makeVehicle({ risk_level: 'HIGH' }),
      makeVehicle({ risk_level: 'HIGH' }),
      makeVehicle({ risk_level: 'MODERATE' }),
      makeVehicle({ risk_level: 'LOW' }),
    ]);
    expect(counts).toEqual({ HIGH: 2, MODERATE: 1, LOW: 1 });
  });
});

describe('meanScore / worstScore', () => {
  it('returns 0 for an empty fleet rather than NaN', () => {
    expect(meanScore([])).toBe(0);
    expect(worstScore([])).toBe(0);
  });

  it('averages finite scores and ignores non-finite values', () => {
    const fleet = [
      makeVehicle({ safety_score: 90 }),
      makeVehicle({ safety_score: 50 }),
      makeVehicle({ safety_score: Number.NaN }),
    ];
    expect(meanScore(fleet)).toBeCloseTo(140 / 3, 5);
    expect(worstScore(fleet)).toBe(0);
  });
});

describe('alertsPerMin', () => {
  it('returns 0 with no alerts', () => {
    expect(alertsPerMin([], Date.now())).toBe(0);
  });

  it('returns 0 for a single alert (no measurable span)', () => {
    expect(alertsPerMin([makeAlert()], Date.now())).toBe(0);
  });

  it('computes a rate across the newest/oldest span', () => {
    const base = Date.now();
    const alerts = [
      makeAlert({ received_at: new Date(base).toISOString() }),
      makeAlert({ received_at: new Date(base - 60_000).toISOString() }),
      makeAlert({ received_at: new Date(base - 120_000).toISOString() }),
    ];
    // 2 intervals over a 2 minute span => ~1 per minute.
    expect(alertsPerMin(alerts, base)).toBeCloseTo(1, 1);
  });
});

describe('dlqRate', () => {
  it('is 0 when nothing was consumed', () => {
    expect(dlqRate({ clean_count: 0, alert_count: 0, dlq_count: 0 })).toBe(0);
  });

  it('is the DLQ share of all consumed events', () => {
    expect(dlqRate({ clean_count: 90, alert_count: 5, dlq_count: 5 })).toBeCloseTo(5, 5);
  });
});

describe('sortVehicles', () => {
  const fleet = [
    makeVehicle({ vehicle_id: 'B', safety_score: 70, speed_kmh: 60 }),
    makeVehicle({ vehicle_id: 'A', safety_score: 90, speed_kmh: 30 }),
    makeVehicle({ vehicle_id: 'C', safety_score: 50, speed_kmh: 90 }),
  ];

  it('sorts numerically ascending and descending', () => {
    expect(sortVehicles(fleet, 'safety_score', 'asc').map((v) => v.vehicle_id)).toEqual(['C', 'B', 'A']);
    expect(sortVehicles(fleet, 'safety_score', 'desc').map((v) => v.vehicle_id)).toEqual(['A', 'B', 'C']);
  });

  it('sorts vehicle_id lexically', () => {
    expect(sortVehicles(fleet, 'vehicle_id', 'asc').map((v) => v.vehicle_id)).toEqual(['A', 'B', 'C']);
  });

  it('does not mutate the input array', () => {
    const before = fleet.map((v) => v.vehicle_id);
    sortVehicles(fleet, 'speed_kmh', 'asc');
    expect(fleet.map((v) => v.vehicle_id)).toEqual(before);
  });
});

describe('filterVehicles', () => {
  const fleet = [
    makeVehicle({ vehicle_id: 'DL01AB1234', vehicle_type: 'car', risk_level: 'LOW' }),
    makeVehicle({ vehicle_id: 'JH10CD5678', vehicle_type: 'truck', risk_level: 'HIGH' }),
  ];

  it('returns everything for an empty query and ALL filter', () => {
    expect(filterVehicles(fleet, '', 'ALL')).toHaveLength(2);
  });

  it('filters by risk level', () => {
    const high = filterVehicles(fleet, '', 'HIGH');
    expect(high).toHaveLength(1);
    expect(high[0].vehicle_id).toBe('JH10CD5678');
  });

  it('matches case-insensitively on vehicle id and type', () => {
    expect(filterVehicles(fleet, 'truck', 'ALL')).toHaveLength(1);
    expect(filterVehicles(fleet, 'jh10', 'ALL')).toHaveLength(1);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterVehicles(fleet, 'zzz-none', 'ALL')).toHaveLength(0);
  });
});

describe('topRiskVehicles', () => {
  it('orders HIGH before MODERATE before LOW, then by ascending score', () => {
    const fleet = [
      makeVehicle({ vehicle_id: 'low', risk_level: 'LOW', safety_score: 99 }),
      makeVehicle({ vehicle_id: 'high-b', risk_level: 'HIGH', safety_score: 60 }),
      makeVehicle({ vehicle_id: 'high-a', risk_level: 'HIGH', safety_score: 30 }),
      makeVehicle({ vehicle_id: 'mod', risk_level: 'MODERATE', safety_score: 70 }),
    ];
    expect(topRiskVehicles(fleet, 3).map((v) => v.vehicle_id)).toEqual(['high-a', 'high-b', 'mod']);
  });

  it('respects the limit', () => {
    const fleet = Array.from({ length: 10 }, (_, i) => makeVehicle({ vehicle_id: `V${i}` }));
    expect(topRiskVehicles(fleet, 4)).toHaveLength(4);
  });
});

describe('groupDlq', () => {
  it('collapses entries by reason, newest first, sorted by count', () => {
    const entries = [
      makeDlq({ reason: 'BAD_JSON', ingest_ts_ms: 100 }),
      makeDlq({ reason: 'BAD_JSON', ingest_ts_ms: 200 }),
      makeDlq({ reason: 'MISSING_FIELDS', ingest_ts_ms: 300 }),
    ];
    const groups = groupDlq(entries);
    expect(groups.map((g) => g.reason)).toEqual(['BAD_JSON', 'MISSING_FIELDS']);
    expect(groups[0].count).toBe(2);
    expect(groups[0].latest.ingest_ts_ms).toBe(200);
  });

  it('labels a missing reason as UNKNOWN', () => {
    expect(groupDlq([makeDlq({ reason: '' })]).map((g) => g.reason)).toEqual(['UNKNOWN']);
  });

  it('returns an empty list for no entries', () => {
    expect(groupDlq([])).toEqual([]);
  });
});

describe('alertsForVehicle / scoreTrend', () => {
  const alerts = [
    makeAlert({ vehicle_id: 'A', safety_score: 80 }),
    makeAlert({ vehicle_id: 'B', safety_score: 40 }),
    makeAlert({ vehicle_id: 'A', safety_score: 55 }),
  ];

  it('filters alerts to a single vehicle', () => {
    expect(alertsForVehicle(alerts, 'A')).toHaveLength(2);
    expect(alertsForVehicle(alerts, 'Z')).toHaveLength(0);
  });

  it('returns the trend oldest to newest', () => {
    // Alerts arrive newest-first in the ring, so the trend reverses them.
    expect(scoreTrend(alerts, 'A')).toEqual([55, 80]);
  });

  it('ignores alerts with no numeric score', () => {
    expect(scoreTrend([makeAlert({ vehicle_id: 'A', safety_score: undefined })], 'A')).toEqual([]);
  });
});

describe('isFatigued', () => {
  it('flags drive time at or above the 120 minute threshold', () => {
    expect(isFatigued({ drive_duration_mins: 120 })).toBe(true);
    expect(isFatigued({ drive_duration_mins: 119.9 })).toBe(false);
  });

  it('is false for non-finite input', () => {
    expect(isFatigued({ drive_duration_mins: Number.NaN })).toBe(false);
  });
});

describe('deriveFleetKpis', () => {
  it('aggregates every KPI from the raw stream', () => {
    const fleet = [
      makeVehicle({ vehicle_id: 'A', risk_level: 'HIGH', safety_score: 40 }),
      makeVehicle({ vehicle_id: 'B', risk_level: 'LOW', safety_score: 90 }),
    ];
    const kpis = deriveFleetKpis(fleet, [], { clean_count: 8, alert_count: 1, dlq_count: 1 });
    expect(kpis.totalVehicles).toBe(2);
    expect(kpis.meanScore).toBe(65);
    expect(kpis.worstScore).toBe(40);
    expect(kpis.highRiskCount).toBe(1);
    expect(kpis.lowRiskCount).toBe(1);
    expect(kpis.dlqRate).toBeCloseTo(10, 5);
  });
});
