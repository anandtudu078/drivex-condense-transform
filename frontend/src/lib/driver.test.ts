import { describe, expect, it } from 'vitest';
import {
  breakMinutesRemaining,
  breakOverdueMinutes,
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
});
