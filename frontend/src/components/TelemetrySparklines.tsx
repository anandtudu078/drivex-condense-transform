import { useMemo } from 'react';
import type { HistoryPoint } from '../lib/types';

interface SeriesSpec {
    key: 'speed' | 'g';
    label: string;
    unit: string;
    digits: number;
    min: number;
    max: number;
}

const SERIES: SeriesSpec[] = [
    { key: 'speed', label: 'Speed', unit: 'km/h', digits: 0, min: 0, max: 120 },
    { key: 'g', label: 'G-force', unit: 'g', digits: 2, min: 0, max: 1.2 },
];

const W = 260;
const H = 44;

function seriesValue(point: HistoryPoint, series: SeriesSpec): number {
    if (series.key === 'speed') return point.speed_kmh;
    return typeof point.g_net === 'number' && Number.isFinite(point.g_net) ? point.g_net : 0;
}

/**
 * The inspector's 30-packet dual telemetry trace: speed and g-force side by
 * side, both dependency-free SVG sparklines.
 */
export function TelemetrySparklines({ points }: { points: HistoryPoint[] }) {
    const window = points.slice(-30);

    const rows = useMemo(
        () =>
            SERIES.map((series) => {
                const values = window.map((point) => {
                    const raw = seriesValue(point, series);
                    return Number.isFinite(raw) ? raw : 0;
                });
                const high = Math.max(series.max, ...values);
                const coords = values.map((value, index) => {
                    const x = values.length > 1 ? (index / (values.length - 1)) * W : W;
                    const y = H - 4 - (Math.max(0, Math.min(high, value)) / high) * (H - 8);
                    return { x, y };
                });
                return {
                    series,
                    values,
                    line: coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' '),
                    area:
                        coords.length > 0
                            ? `M0,${H} L${coords
                                  .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
                                  .join(' L')} L${W},${H} Z`
                            : '',
                    latest: values[values.length - 1] ?? 0,
                };
            }),
        [window],
    );

    return (
        <div className="sparkgrid" aria-label="Speed and g-force over the last 30 packets">
            {rows.map(({ series, line, area, latest }) => (
                <div className="spark" key={series.key}>
                    <div className="spark__top">
                        <span className="spark__label">{series.label}</span>
                        <span className="spark__now num">
                            {series.key === 'speed'
                                ? Math.round(latest)
                                : latest.toFixed(series.digits)}
                            <span className="spark__unit">{series.unit}</span>
                        </span>
                    </div>
                    {line ? (
                        <svg
                            className="spark__svg"
                            viewBox={`0 0 ${W} ${H}`}
                            preserveAspectRatio="none"
                            role="img"
                            aria-label={`${series.label} trend, latest ${latest.toFixed(series.digits)} ${series.unit}`}
                        >
                            <path className="spark__area" d={area} />
                            <polyline
                                className={`spark__line spark__line--${series.key}`}
                                points={line}
                                fill="none"
                                vectorEffect="non-scaling-stroke"
                            />
                        </svg>
                    ) : (
                        <div className="spark__empty">Waiting for samples…</div>
                    )}
                </div>
            ))}
        </div>
    );
}
