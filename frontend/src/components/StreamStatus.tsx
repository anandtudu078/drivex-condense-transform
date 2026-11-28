import { formatInteger } from '../lib/format';
import type { ConnectionStatus, StreamStats } from '../lib/types';

const STATUS_LABEL: Record<ConnectionStatus, string> = {
    connecting: 'Connecting',
    live: 'Live',
    reconnecting: 'Reconnecting',
    offline: 'Offline',
};

export interface StreamStatusProps {
    status: ConnectionStatus;
    stats: StreamStats;
    /** Smoothed messages-per-second rate. */
    rate?: number;
    attempts?: number;
}

/** Compact live pill: connection state plus the current ingest rate. */
export function StreamStatus({ status, stats, rate = 0, attempts = 0 }: StreamStatusProps) {
    const live = status === 'live';
    const label = live ? `Live ${rate.toFixed(1)}Hz` : STATUS_LABEL[status];
    const title =
        `${STATUS_LABEL[status]}${attempts > 0 ? ` · attempt ${attempts}` : ''} · ` +
        `${formatInteger(stats.clean_count)} clean · ${formatInteger(stats.alert_count)} alerts · ` +
        `${formatInteger(stats.dlq_count)} dlq`;

    return (
        <span
            className={`status status--${status}`}
            role="status"
            aria-live="polite"
            title={title}
        >
            <span className="status__dot" aria-hidden="true" />
            {label}
        </span>
    );
}
