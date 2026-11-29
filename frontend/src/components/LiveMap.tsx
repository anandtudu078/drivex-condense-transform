import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import type { RiskFilter } from '../lib/fleet';
import type { ResolvedTheme } from '../hooks/useTheme';
import type { Route, VehicleRecord } from '../lib/types';
import { Icon } from './ui/Icon';
import { CorridorRadar } from './CorridorRadar';

const FLEET_VIEW = { center: [21.5, 79.0] as [number, number], zoom: 5 };
const TRACK_ZOOM = 13;

const ESRI = (service: string) =>
    `https://server.arcgisonline.com/ArcGIS/rest/services/${service}/MapServer/tile/{z}/{y}/{x}`;

const CARTO_DARK = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';

type BasemapStyle = 'streets' | 'satellite';

interface TileSource {
    url: string;
    options?: L.TileLayerOptions;
}

interface Basemap {
    layers: TileSource[];
    attribution: string;
    maxNativeZoom: number;
}

const ESRI_ROADS =
    'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> ' +
    '&mdash; Esri, HERE, Garmin, USGS, OpenStreetMap contributors';

const ESRI_IMAGERY =
    'Imagery &copy; <a href="https://www.esri.com/" target="_blank" rel="noreferrer">Esri</a> ' +
    '&mdash; Esri, Maxar, Earthstar Geographics';

const OSM_CARTO =
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> ' +
    'contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>';

/**
 * Full-colour basemaps rather than the old flat gray canvas: Esri's street map
 * reads like a consumer map product, CARTO's dark style keeps that in dark
 * mode, and satellite imagery is offered as a second style. None need a key.
 */
function basemap(theme: ResolvedTheme, style: BasemapStyle): Basemap {
    if (style === 'satellite') {
        return {
            attribution: ESRI_IMAGERY,
            maxNativeZoom: 19,
            layers: [
                { url: ESRI('World_Imagery') },
                {
                    url: ESRI('Reference/World_Boundaries_and_Places'),
                    options: { zIndex: 2 },
                },
            ],
        };
    }
    if (theme === 'dark') {
        return {
            attribution: OSM_CARTO,
            maxNativeZoom: 20,
            layers: [{ url: CARTO_DARK, options: { subdomains: 'abcd' } }],
        };
    }
    return {
        attribution: ESRI_ROADS,
        maxNativeZoom: 19,
        layers: [{ url: ESRI('World_Street_Map') }],
    };
}

const FILTERS: Array<{ key: RiskFilter; label: string }> = [
    { key: 'ALL', label: 'All' },
    { key: 'HIGH', label: 'High' },
    { key: 'MODERATE', label: 'Moderate' },
    { key: 'LOW', label: 'Low' },
];

const RISK_CLASS = { HIGH: 'high', MODERATE: 'mod', LOW: 'low' } as const;

type LocatedVehicle = VehicleRecord & { lat: number; lon: number };

function hasLocation(v: VehicleRecord): v is LocatedVehicle {
    return (
        typeof v.lat === 'number' &&
        typeof v.lon === 'number' &&
        Number.isFinite(v.lat) &&
        Number.isFinite(v.lon)
    );
}

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (char) => {
        switch (char) {
            case '&':
                return '&amp;';
            case '<':
                return '&lt;';
            case '>':
                return '&gt;';
            case '"':
                return '&quot;';
            default:
                return '&#39;';
        }
    });
}

function markerIcon(vehicle: LocatedVehicle, selected: boolean): L.DivIcon {
    const risk = RISK_CLASS[vehicle.risk_level] ?? 'low';
    const id = escapeHtml(vehicle.vehicle_id);
    return L.divIcon({
        className: 'vmarker-wrap',
        html:
            `<span class="vmarker vmarker--${risk}${selected ? ' is-selected' : ''}">` +
            `<span class="vmarker__pulse"></span>` +
            `<span class="vmarker__dot"></span>` +
            `<span class="vmarker__label">${id}</span>` +
            `</span>`,
        iconSize: [14, 14],
        iconAnchor: [7, 7],
    });
}

export interface LiveMapProps {
    vehicles: VehicleRecord[];
    routes: Route[];
    selectedId: string | null;
    onSelect: (vehicleId: string) => void;
    risk: RiskFilter;
    onRiskChange: (risk: RiskFilter) => void;
    theme: ResolvedTheme;
}

/**
 * Multi-style basemap (Esri streets, CARTO dark, Esri satellite) with live
 * vehicle markers and corridor overlays. Leaflet is used imperatively so
 * marker updates at stream rate never re-create the map or trigger React churn.
 */
export function LiveMap({
    vehicles,
    routes,
    selectedId,
    onSelect,
    risk,
    onRiskChange,
    theme,
}: LiveMapProps) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<L.Map | null>(null);
    const tileRef = useRef<L.LayerGroup | null>(null);
    const routesRef = useRef<L.LayerGroup | null>(null);
    const markersRef = useRef<Map<string, L.Marker>>(new Map());
    const markerStateRef = useRef<Map<string, string>>(new Map());
    const onSelectRef = useRef(onSelect);
    const [follow, setFollow] = useState(false);
    const [radar, setRadar] = useState(false);
    const [style, setStyle] = useState<BasemapStyle>('streets');
    const [tilesFailed, setTilesFailed] = useState(false);

    onSelectRef.current = onSelect;

    const located = vehicles.filter(hasLocation);
    const selected = located.find((v) => v.vehicle_id === selectedId) ?? null;

    // Create the map exactly once.
    useEffect(() => {
        if (!containerRef.current) return;

        const map = L.map(containerRef.current, {
            center: FLEET_VIEW.center,
            zoom: FLEET_VIEW.zoom,
            minZoom: 3,
            maxZoom: 18,
            zoomControl: true,
            worldCopyJump: true,
        });
        mapRef.current = map;
        routesRef.current = L.layerGroup().addTo(map);

        const observer = new ResizeObserver(() => map.invalidateSize());
        observer.observe(containerRef.current);

        return () => {
            observer.disconnect();
            markersRef.current.forEach((marker) => marker.remove());
            markersRef.current.clear();
            markerStateRef.current.clear();
            tileRef.current = null;
            routesRef.current = null;
            mapRef.current = null;
            map.remove();
        };
    }, []);

    // Basemap follows the app theme and the chosen map style; tiles are the
    // only network dependency.
    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;

        if (tileRef.current) {
            map.removeLayer(tileRef.current);
            tileRef.current = null;
        }

        const config = basemap(theme, style);
        let failed = false;
        let errors = 0;
        const layers = config.layers.map((source, index) => {
            const layer = L.tileLayer(source.url, {
                attribution: index === 0 ? config.attribution : undefined,
                maxNativeZoom: config.maxNativeZoom,
                maxZoom: 18,
                detectRetina: true,
                ...source.options,
            });
            if (index === 0) {
                layer.on('tileerror', () => {
                    errors += 1;
                    if (errors >= 4 && !failed) {
                        failed = true;
                        setTilesFailed(true);
                    }
                });
                layer.on('tileload', () => {
                    errors = 0;
                    if (failed) {
                        failed = false;
                        setTilesFailed(false);
                    }
                });
            }
            return layer;
        });
        const group = L.layerGroup(layers);
        group.addTo(map);
        tileRef.current = group;
    }, [theme, style]);

    // Corridor geometry from the bridge.
    useEffect(() => {
        const group = routesRef.current;
        if (!group) return;
        group.clearLayers();
        const color = theme === 'dark' ? '#5f6f7d' : '#7d8d9c';
        for (const route of routes) {
            if (!Array.isArray(route.waypoints) || route.waypoints.length < 2) continue;
            L.polyline(route.waypoints, {
                color,
                weight: 2,
                opacity: 0.55,
                interactive: false,
                lineCap: 'round',
            }).addTo(group);
        }
    }, [routes, theme]);

    // Upsert live markers without tearing down the map.
    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        const markers = markersRef.current;
        const seen = new Set<string>();

        for (const vehicle of vehicles) {
            if (!hasLocation(vehicle)) continue;
            seen.add(vehicle.vehicle_id);
            const isSelected = vehicle.vehicle_id === selectedId;
            const icon = markerIcon(vehicle, isSelected);
            const signature = `${vehicle.risk_level}|${isSelected ? 1 : 0}`;

            let marker = markers.get(vehicle.vehicle_id);
            if (marker) {
                marker.setLatLng([vehicle.lat, vehicle.lon]);
                // Replacing the icon every frame would drop hover state; only
                // rebuild it when the risk bucket or selection changes.
                if (markerStateRef.current.get(vehicle.vehicle_id) !== signature) {
                    marker.setIcon(icon);
                    markerStateRef.current.set(vehicle.vehicle_id, signature);
                }
            } else {
                marker = L.marker([vehicle.lat, vehicle.lon], {
                    icon,
                    keyboard: true,
                    riseOnHover: true,
                    title: `${vehicle.vehicle_id} · ${Math.round(vehicle.speed_kmh)} km/h`,
                    zIndexOffset: isSelected ? 1000 : 0,
                });
                marker.on('click', () => onSelectRef.current(vehicle.vehicle_id));
                markers.set(vehicle.vehicle_id, marker);
                markerStateRef.current.set(vehicle.vehicle_id, signature);
                marker.addTo(map);
            }
            marker.setZIndexOffset(isSelected ? 1000 : 0);
            marker.getElement()?.setAttribute(
                'title',
                `${vehicle.vehicle_id} · ${Math.round(vehicle.speed_kmh)} km/h`,
            );
        }

        for (const [id, marker] of markers) {
            if (!seen.has(id)) {
                marker.remove();
                markers.delete(id);
                markerStateRef.current.delete(id);
            }
        }
    }, [vehicles, selectedId]);

    // The Leaflet canvas is hidden (not unmounted) for the radar view, so it
    // must be told to re-measure when it becomes visible again.
    useEffect(() => {
        if (radar) return;
        const frame = window.requestAnimationFrame(() => mapRef.current?.invalidateSize());
        return () => window.cancelAnimationFrame(frame);
    }, [radar]);

    // Follow the selected vehicle while tracking is enabled.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !follow) return;
        const target = vehicles.find((v) => v.vehicle_id === selectedId);
        if (!target || !hasLocation(target)) return;
        if (map.getZoom() < 11) {
            map.setView([target.lat, target.lon], TRACK_ZOOM);
        } else {
            map.panTo([target.lat, target.lon], { animate: true, duration: 0.4 });
        }
    }, [follow, selectedId, vehicles]);

    const toggleFollow = () => {
        const next = !follow;
        setFollow(next);
        const map = mapRef.current;
        if (next && map && selected) {
            map.flyTo([selected.lat, selected.lon], TRACK_ZOOM, { duration: 0.8 });
        }
    };

    const resetView = () => {
        setFollow(false);
        setRadar(false);
        mapRef.current?.flyTo(FLEET_VIEW.center, FLEET_VIEW.zoom, { duration: 0.8 });
    };

    const toggleRadar = () => {
        setRadar((current) => {
            const next = !current;
            if (!next) {
                window.requestAnimationFrame(() => mapRef.current?.invalidateSize());
            }
            return next;
        });
    };

    return (
        <section className="card map-card" aria-label="Live fleet map">
            <header className="card__head">
                <span className="card__icon">
                    <Icon name="map" size={14} />
                </span>
                <h3 className="card__title">Live corridor map</h3>
                <div className="seg seg--sm" role="group" aria-label="Filter map by risk level">
                    {FILTERS.map((f) => (
                        <button
                            key={f.key}
                            type="button"
                            className="seg__btn"
                            aria-pressed={risk === f.key}
                            onClick={() => onRiskChange(f.key)}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            </header>

            <div className="map">
                <div ref={containerRef} className={`map__canvas${radar ? ' is-hidden' : ''}`} />
                {radar && (
                    <CorridorRadar
                        vehicles={vehicles}
                        routes={routes}
                        selectedId={selectedId}
                        onSelect={onSelect}
                    />
                )}

                <div className="map__controls">
                    {!radar && (
                        <span className="map__styles" role="group" aria-label="Basemap">
                            <button
                                type="button"
                                className={`map__ctl${style === 'streets' ? ' is-on' : ''}`}
                                aria-pressed={style === 'streets'}
                                onClick={() => setStyle('streets')}
                                title="Street map"
                            >
                                <Icon name="map" size={12} />
                                Map
                            </button>
                            <button
                                type="button"
                                className={`map__ctl${style === 'satellite' ? ' is-on' : ''}`}
                                aria-pressed={style === 'satellite'}
                                onClick={() => setStyle('satellite')}
                                title="Satellite imagery"
                            >
                                <Icon name="globe" size={12} />
                                Satellite
                            </button>
                        </span>
                    )}
                    <button
                        type="button"
                        className={`map__ctl${radar ? ' is-on' : ''}`}
                        aria-pressed={radar}
                        onClick={toggleRadar}
                        title={radar ? 'Switch to the street map' : 'Switch to the corridor radar'}
                    >
                        <Icon name={radar ? 'map' : 'pulse'} size={12} />
                        {radar ? 'Street' : 'Radar'}
                    </button>
                    {!radar && (
                        <button
                            type="button"
                            className={`map__ctl${follow ? ' is-on' : ''}`}
                            aria-pressed={follow}
                            onClick={toggleFollow}
                            disabled={!selected}
                            title={follow ? 'Stop tracking the selected vehicle' : 'Track the selected vehicle'}
                        >
                            <Icon name="target" size={12} />
                            {follow ? 'Tracking' : 'Track'}
                        </button>
                    )}
                    <button
                        type="button"
                        className="map__ctl"
                        onClick={resetView}
                        title="Reset to fleet view"
                        aria-label="Reset map to fleet view"
                    >
                        <Icon name="map" size={12} />
                    </button>
                </div>

                {!radar && tilesFailed && (
                    <div className="map__notice">
                        Basemap tiles unavailable — showing live positions over route geometry.
                    </div>
                )}

                {located.length === 0 && (
                    <div className="map__empty">
                        <Icon name="map" size={18} />
                        <span>
                            {vehicles.length === 0
                                ? 'Awaiting the first telemetry frame'
                                : 'No GPS coordinates in the current stream'}
                        </span>
                    </div>
                )}

                {!radar && (
                    <div className="map__legend" aria-hidden="true">
                        <span className="map__legend-item">
                            <span className="map__dot map__dot--high" /> High
                        </span>
                        <span className="map__legend-item">
                            <span className="map__dot map__dot--mod" /> Moderate
                        </span>
                        <span className="map__legend-item">
                            <span className="map__dot map__dot--low" /> Low
                        </span>
                    </div>
                )}
                <div className="map__live">
                    <span className="map__live-dot" aria-hidden="true" />
                    {located.length} live
                </div>
            </div>
        </section>
    );
}
