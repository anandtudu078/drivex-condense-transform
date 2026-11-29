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

/** Telemetry may omit the drive time or send a non-finite value; treat it as 0. */
function safeDriveMinutes(driveMinutes: number): number {
  return Number.isFinite(driveMinutes) ? Math.max(0, driveMinutes) : 0;
}

export function breakMinutesRemaining(driveMinutes: number): number {
  return Math.max(0, Math.ceil(FATIGUE_LIMIT_MINS - safeDriveMinutes(driveMinutes)));
}

export function breakOverdueMinutes(driveMinutes: number): number {
  return Math.max(0, Math.ceil(safeDriveMinutes(driveMinutes) - FATIGUE_LIMIT_MINS));
}

/** False when the vehicle's telemetry does not report drive time at all. */
export function hasDriveDuration(driveMinutes: number | null | undefined): driveMinutes is number {
  return typeof driveMinutes === 'number' && Number.isFinite(driveMinutes);
}
