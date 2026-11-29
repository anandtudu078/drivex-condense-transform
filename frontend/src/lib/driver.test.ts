import { describe, expect, it } from 'vitest';
import {
  breakMinutesRemaining,
  breakOverdueMinutes,
  hasDriveDuration,
  safeSpeedLimit,
} from './driver';

describe('safeSpeedLimit', () => {
  it('uses the vehicle class base limit in clear weather', () => {
    expect(safeSpeedLimit('CAR', 'clear')).toBe(100);
    expect(safeSpeedLimit('truck', 'CLEAR')).toBe(80);
    expect(safeSpeedLimit('BIKE', 'clear')).toBe(60);
  });

  it('narrows the limit in rain and fog', () => {
    expect(safeSpeedLimit('car', 'rain')).toBe(80);
    expect(safeSpeedLimit('car', 'fog')).toBe(70);
    expect(safeSpeedLimit('truck', 'rain')).toBe(64);
  });

  it('falls back to a conservative limit for unknown classes', () => {
    expect(safeSpeedLimit('hovercraft', 'clear')).toBe(90);
  });
});

describe('break countdown', () => {
  it('counts down from 120 minutes of drive time', () => {
    expect(breakMinutesRemaining(0)).toBe(120);
    expect(breakMinutesRemaining(95)).toBe(25);
    expect(breakMinutesRemaining(135)).toBe(0);
  });

  it('reports how far past the break limit a driver is', () => {
    expect(breakOverdueMinutes(110)).toBe(0);
    expect(breakOverdueMinutes(135)).toBe(15);
  });

  it('treats the limit as inclusive', () => {
    expect(breakMinutesRemaining(120)).toBe(0);
    expect(breakOverdueMinutes(120)).toBe(0);
    expect(breakOverdueMinutes(120.5)).toBe(1);
  });

  it('never returns NaN for missing or non-finite drive time', () => {
    expect(breakMinutesRemaining(Number.NaN)).toBe(120);
    expect(breakOverdueMinutes(Number.NaN)).toBe(0);
    expect(breakMinutesRemaining(Number.POSITIVE_INFINITY)).toBe(120);
    expect(breakOverdueMinutes(Number.POSITIVE_INFINITY)).toBe(0);
    expect(breakMinutesRemaining(-15)).toBe(120);
  });
});

describe('hasDriveDuration', () => {
  it('only accepts finite numbers', () => {
    expect(hasDriveDuration(0)).toBe(true);
    expect(hasDriveDuration(93.4)).toBe(true);
    expect(hasDriveDuration(Number.NaN)).toBe(false);
    expect(hasDriveDuration(Number.NEGATIVE_INFINITY)).toBe(false);
    expect(hasDriveDuration(undefined)).toBe(false);
    expect(hasDriveDuration(null)).toBe(false);
  });
});
