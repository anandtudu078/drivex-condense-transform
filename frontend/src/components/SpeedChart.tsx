import { useMemo } from 'react';
import { formatClockTime } from '../lib/format';
import type { HistoryPoint } from '../lib/types';

export interface SpeedChartProps {
    points: HistoryPoint[];
    label?: string;
}

const W = 320;
const H = 120;
const TOP = 8;
const BOTTOM = 8;

/**
 * Dependency-free speed area chart. Values are plotted into a fixed viewBox
 * with `preserveAspectRatio="none"` so the line stretches to the panel; axis
 * labels are HTML so they never distort.
 */
export function SpeedChart({ points, label = 'Vehicle speed over time' }: SpeedChartProps) {
    const chart = useMemo(() => {
        const speeds = points
            .map((p) => ({ t: Date.parse(p.t), v: p.speed_kmh }))
            .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v));
        const max = Math.max(120, ...speeds.map((p) => p.v));
        const span = Math.max(1, max - 0);
        const usable = H - TOP - BOTTOM;
        const coords = speeds.map((p, i) => ({
            x: speeds.length === 1 ? W : (i / (speeds.length - 1)) * W,
            y: TOP + usable - (Math.max(0, Math.min(max, p.v)) / span) * usable,
        }));
        const line = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
        const area = coords.length > 0 ? `M0,${H} L${line.replace(/ /g, ' L')} L${W},${H} Z` : '';
        const ticks = [max, (max * 2) / 3, max / 3, 0];
        return {
            max,
            line,
            area,
            ticks,
            start: speeds[0]?.t,
            end: speeds[speeds.length - 1]?.t,
            count: speeds.length,
        };
    }, [points]);

    if (chart.count < 2) {
        return (
            <div className="speed-chart speed-chart--empty">
                <span>Collecting speed samples…</span>
            </div>
        );
    }

    return (
        <div className="speed-chart" role="img" aria-label={`${label}: ${chart.count} samples, peak ${Math.round(chart.max)} km/h`}>
            <div className="speed-chart__body">
                <div className="speed-chart__y" aria-hidden="true">
                    {chart.ticks.map((tick) => (
                        <span key={tick} className="num">
                            {Math.round(tick)}
                        </span>
                    ))}
                </div>
                <svg
                    className="speed-chart__svg"
                    viewBox={`0 0 ${W} ${H}`}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                >
                    <defs>
                        <linearGradient id="speed-fill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="var(--text)" stopOpacity="0.16" />
                            <stop offset="100%" stopColor="var(--text)" stopOpacity="0" />
                        </linearGradient>
                    </defs>
                    {chart.ticks.slice(0, 3).map((tick, i) => {
                        const y = TOP + ((H - TOP - BOTTOM) * i) / 3;
                        return (
                            <line
                                key={tick}
                                className="speed-chart__grid"
                                x1={0}
                                x2={W}
                                y1={y}
                                y2={y}
                            />
                        );
                    })}
                    <path className="speed-chart__area" d={chart.area} fill="url(#speed-fill)" />
                    <polyline
                        className="speed-chart__line"
                        points={chart.line}
                        fill="none"
                        vectorEffect="non-scaling-stroke"
                    />
                </svg>
            </div>
            <div className="speed-chart__x" aria-hidden="true">
                <span>{chart.start ? formatClockTime(chart.start) : '—'}</span>
                <span>{chart.end ? formatClockTime(chart.end) : '—'}</span>
            </div>
        </div>
    );
}
