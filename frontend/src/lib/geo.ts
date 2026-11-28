/**
 * Equirectangular projection for the SVG corridor radar. The window is fixed
 * so a vehicle's lat/lon always lands on the same radar pixel, independent of
 * container size (the SVG scales).
 */

export const MAP_VIEW = { width: 600, height: 620 } as const;

const BOUNDS = {
  minLon: 68.0,
  maxLon: 97.5,
  minLat: 6.5,
  maxLat: 35.8,
} as const;

const PAD = 26;

export interface MapPoint {
  x: number;
  y: number;
}

export function projectCoordinate(lat: number, lon: number): MapPoint {
  const x =
    PAD + ((lon - BOUNDS.minLon) / (BOUNDS.maxLon - BOUNDS.minLon)) * (MAP_VIEW.width - 2 * PAD);
  const y =
    PAD + ((BOUNDS.maxLat - lat) / (BOUNDS.maxLat - BOUNDS.minLat)) * (MAP_VIEW.height - 2 * PAD);
  return { x, y };
}

export function pointAtProgress(
  waypoints: Array<[number, number]>,
  progress: number,
): MapPoint {
  const points = waypoints.map(([lat, lon]) => projectCoordinate(lat, lon));
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0];

  const segments: number[] = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    const length = Math.hypot(
      points[i + 1].x - points[i].x,
      points[i + 1].y - points[i].y,
    );
    segments.push(length);
    total += length;
  }
  if (total <= 0) return points[0];

  const target = Math.max(0, Math.min(1, progress)) * total;
  let travelled = 0;
  for (let i = 0; i < segments.length; i += 1) {
    if (travelled + segments[i] >= target) {
      const t = segments[i] > 0 ? (target - travelled) / segments[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        y: points[i].y + (points[i + 1].y - points[i].y) * t,
      };
    }
    travelled += segments[i];
  }
  return points[points.length - 1];
}

export function polylinePoints(waypoints: Array<[number, number]>): string {
  return waypoints
    .map((p) => {
      const { x, y } = projectCoordinate(p[0], p[1]);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/** Midpoint of a corridor's waypoints, used for its text label. */
export function labelAnchor(waypoints: Array<[number, number]>): MapPoint {
  const mid = waypoints[Math.floor(waypoints.length / 2)] ?? [22, 78];
  return projectCoordinate(mid[0], mid[1]);
}
