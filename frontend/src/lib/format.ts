/**
 * Presentation formatters. Pure, dependency-free, and unit tested.
 * Every numeric formatter is locale-stable so the table never reflows.
 */

import type { RiskLevel, Severity } from './types';

export function formatNumber(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}

export function formatSpeed(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Math.round(value).toString();
}

export function formatInteger(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatPercent(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  return `${value.toFixed(digits)}%`;
}

/** "just now", "12s ago", "4m ago", "2h ago" — never negative. */
export function formatRelative(iso: string | number | undefined, now = Date.now()): string {
  const ms = toEpochMs(iso);
  if (ms === null) return '—';
  const delta = Math.max(0, now - ms);
  const s = Math.floor(delta / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function toEpochMs(value: string | number | undefined | null): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Drive duration as "1h 24m" — the backend flags fatigue at >= 120 mins. */
export function formatDuration(mins: number): string {
  if (!Number.isFinite(mins) || mins < 0) return '—';
  const whole = Math.floor(mins);
  const h = Math.floor(whole / 60);
  const m = whole % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

export function formatClockTime(iso: string | number | undefined): string {
  const ms = toEpochMs(iso);
  if (ms === null) return '—:—:—';
  return new Date(ms).toLocaleTimeString('en-GB', { hour12: false });
}

export function riskTone(level: RiskLevel | undefined): 'danger' | 'warn' | 'ok' {
  switch (level) {
    case 'HIGH':
      return 'danger';
    case 'MODERATE':
      return 'warn';
    default:
      return 'ok';
  }
}

export function severityTone(severity: Severity | undefined): 'danger' | 'warn' | 'ok' {
  const s = String(severity ?? '').toUpperCase();
  if (s === 'CRITICAL') return 'danger';
  if (s === 'WARNING') return 'warn';
  return 'ok';
}

/** Human label for the machine-readable event types the transform emits. */
export function eventLabel(eventType: string | undefined): string {
  switch (String(eventType ?? '').toUpperCase()) {
    case 'CRUISE':
      return 'Cruising';
    case 'HARSH_BRAKE':
      return 'Harsh brake';
    case 'SHARP_CORNER':
      return 'Sharp corner';
    case 'CRASH_IMPACT':
      return 'Crash impact';
    case 'FATIGUE_CHECK':
      return 'Fatigue check';
    case 'ENGINE_OVERHEAT':
      return 'Engine overheat';
    case 'LOW_BATTERY':
      return 'Low battery';
    default:
      return eventType ? String(eventType) : 'Unknown';
  }
}

export function titleCase(value: string | undefined): string {
  if (!value) return '—';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Shortens a raw DLQ payload for display without ever parsing it. */
export function truncate(value: string, max = 220): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

export function signed(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '—';
  const s = value.toFixed(digits);
  return value > 0 ? `+${s}` : s;
}
