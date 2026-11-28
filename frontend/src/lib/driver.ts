/** In-cab limits and break math for the Driver Co-Pilot. */

const BASE_LIMIT_KMH: Record<string, number> = {
  bike: 60,
  car: 100,
  suv: 90,
  truck: 80,
  van: 85,
};

const WEATHER_FACTOR: Record<string, number> = {
  clear: 1,
  rain: 0.8,
  fog: 0.7,
  snow: 0.6,
  storm: 0.6,
  hail: 0.7,
};

const FATIGUE_LIMIT_MINS = 120;

/** Corridor safe limit, narrowed by weather and vehicle class. */
export function safeSpeedLimit(vehicleType: string, weather: string): number {
  const base = BASE_LIMIT_KMH[vehicleType.toLowerCase()] ?? 90;
  const factor = WEATHER_FACTOR[weather.toLowerCase()] ?? 1;
  return Math.round(base * factor);
}

export function breakMinutesRemaining(driveMinutes: number): number {
  return Math.max(0, Math.ceil(FATIGUE_LIMIT_MINS - driveMinutes));
}

export function breakOverdueMinutes(driveMinutes: number): number {
  return Math.max(0, Math.ceil(driveMinutes - FATIGUE_LIMIT_MINS));
}
