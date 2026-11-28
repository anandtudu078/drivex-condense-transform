import {
    MAP_VIEW,
    labelAnchor,
    pointAtProgress,
    polylinePoints,
    projectCoordinate,
} from '../lib/geo';
import { INDIA_PATH } from '../lib/india';
import type { Route, VehicleRecord } from '../lib/types';

const RISK_CLASS = { HIGH: 'high', MODERATE: 'mod', LOW: 'low' } as const;

export interface CorridorRadarProps {
    vehicles: VehicleRecord[];
    routes: Route[];
    selectedId: string | null;
    onSelect: (vehicleId: string) => void;
}

type Located = VehicleRecord & { lat: number; lon: number };

function located(vehicles: VehicleRecord[]): Located[] {
    return vehicles.filter(
        (v): v is Located =>
            typeof v.lat === 'number' &&
            typeof v.lon === 'number' &&
            Number.isFinite(v.lat) &&
            Number.isFinite(v.lon),
    );
}

/**
 * Radar coordinates come straight from the Kafka record's
 * `corridor_progress`, interpolated along that vehicle's route. There is no
 * client clock or animation timer deciding where a vehicle is.
 */
function radarPoint(
    vehicle: VehicleRecord,
    routes: Route[],
): { x: number; y: number } | null {
    const route = routes.find(
        (r) =>
            r.id === vehicle.corridor ||
            r.name === vehicle.corridor_name ||
            r.name === vehicle.route_corridor,
    );
    const progress = vehicle.corridor_progress;
    if (route && typeof progress === 'number' && Number.isFinite(progress)) {
        return pointAtProgress(route.waypoints, progress);
    }
    if (
        typeof vehicle.lat === 'number' &&
        typeof vehicle.lon === 'number' &&
        Number.isFinite(vehicle.lat) &&
        Number.isFinite(vehicle.lon)
    ) {
        return projectCoordinate(vehicle.lat, vehicle.lon);
    }
    return null;
}

/**
 * Lightweight SVG corridor radar: the whole fleet at a glance without tiles.
 * Dots animate between frames as positions update and double as selection
 * targets, mirroring the street map.
 */
export function CorridorRadar({ vehicles, routes, selectedId, onSelect }: CorridorRadarProps) {
    const positioned = located(vehicles).flatMap((vehicle) => {
        const point = radarPoint(vehicle, routes);
        return point ? [{ vehicle, point }] : [];
    });

    return (
        <div className="radar">
            <svg
                className="radar__svg"
                viewBox={`0 0 ${MAP_VIEW.width} ${MAP_VIEW.height}`}
                preserveAspectRatio="xMidYMid meet"
                role="img"
                aria-label={`Corridor radar showing ${positioned.length} vehicles`}
            >
                <defs>
                    <radialGradient id="radar-glow" cx="50%" cy="45%" r="55%">
                        <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.14" />
                        <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
                    </radialGradient>
                </defs>

                <ellipse cx="300" cy="310" rx="270" ry="280" fill="url(#radar-glow)" />
                <path d={INDIA_PATH} className="radar__land" />
                <path d={INDIA_PATH} className="radar__edge" fill="none" />

                {routes.map((route) => {
                    const anchor = labelAnchor(route.waypoints);
                    return (
                        <g key={route.id}>
                            <polyline className="radar__route" points={polylinePoints(route.waypoints)} />
                            <text className="radar__route-label" x={anchor.x + 7} y={anchor.y - 5}>
                                {route.name}
                            </text>
                        </g>
                    );
                })}

                {positioned.map(({ vehicle, point: { x, y } }) => {
                    const selected = vehicle.vehicle_id === selectedId;
                    const progress = vehicle.corridor_progress;
                    const risk = RISK_CLASS[vehicle.risk_level] ?? 'low';
                    return (
                        <g
                            key={vehicle.vehicle_id}
                            className={`radar-dot radar-dot--${risk}${selected ? ' is-selected' : ''}`}
                            style={{ transform: `translate(${x}px, ${y}px)` }}
                            role="button"
                            tabIndex={0}
                            aria-label={`${vehicle.vehicle_id}, ${Math.round(vehicle.speed_kmh)} km/h, ${vehicle.risk_level.toLowerCase()} risk${
                                typeof progress === 'number'
                                    ? `, ${Math.round(progress * 100)} percent along corridor`
                                    : ''
                            }`}
                            onClick={() => onSelect(vehicle.vehicle_id)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    onSelect(vehicle.vehicle_id);
                                }
                            }}
                        >
                            <circle className="radar-dot__halo" r={selected ? 15 : 9} />
                            <circle className="radar-dot__core" r={selected ? 5 : 3.6} />
                            <text className="radar-dot__label" x={11} y={-8}>
                                {vehicle.vehicle_id}
                            </text>
                        </g>
                    );
                })}
            </svg>

            <div className="radar__scale" aria-hidden="true">
                <span className="radar__scale-dot radar__scale-dot--high" /> High
                <span className="radar__scale-dot radar__scale-dot--mod" /> Moderate
                <span className="radar__scale-dot radar__scale-dot--low" /> Low
            </div>
        </div>
    );
}
