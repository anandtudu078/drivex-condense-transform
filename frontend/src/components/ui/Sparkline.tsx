export interface SparklineProps {
    values: number[];
    min?: number;
    max?: number;
    label?: string;
}

/**
 * Dependency-free SVG sparkline (0–100 domain by default). Uses a fixed
 * 100x40 viewBox and preserves aspect ratio so it scales to any container
 * without a resize observer or a charting library.
 */
export function Sparkline({ values, min = 0, max = 100, label }: SparklineProps) {
    if (values.length < 2) {
        return (
            <svg className="sparkline" viewBox="0 0 100 40" role="img" aria-label={label ?? 'No trend data'}>
                <text x="50" y="22" textAnchor="middle" fontSize="9" fill="var(--text-dim)">
                    not enough data
                </text>
            </svg>
        );
    }

    const span = max - min || 1;
    const stepX = 100 / (values.length - 1);
    const points = values.map((v, i) => {
        const clamped = Math.max(min, Math.min(max, Number.isFinite(v) ? v : min));
        const y = 36 - ((clamped - min) / span) * 32;
        return `${(i * stepX).toFixed(2)},${y.toFixed(2)}`;
    });

    const last = points[points.length - 1].split(',');

    return (
        <svg
            className="sparkline"
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            role="img"
            aria-label={label ?? 'Safety score trend'}
        >
            <polyline
                points={points.join(' ')}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="1.5"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
            />
            <circle cx={last[0]} cy={last[1]} r="2" fill="var(--accent)" vectorEffect="non-scaling-stroke" />
        </svg>
    );
}
