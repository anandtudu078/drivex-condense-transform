import type { ConnectionStatus, StreamStats } from '../lib/types';
import { formatInteger } from '../lib/format';

const STATUS_LABEL: Record<ConnectionStatus, string> = {
    connecting: 'Connecting',
    live: 'Live',
    reconnecting: 'Reconnecting',
    offline: 'Offline',
};

export interface StreamStatusProps {
    status: ConnectionStatus;
    stats: StreamStats;
    attempts?: number;
    /** Milliseconds until the next reconnect attempt, when reconnecting. */
    nextRetryMs?: number | null;
}

/** Connection pill plus the running clean/alert/DLQ counters from the bridge. */
export function StreamStatus({ status, stats, attempts = 0, nextRetryMs = null }: StreamStatusProps) {
    const label = STATUS_LABEL[status];
    const retryHint =
        status === 'reconnecting' && attempts > 0
            ? ` · try ${attempts}${nextRetryMs && nextRetryMs > 0 ? ` in ${Math.ceil(nextRetryMs / 1000)}s` : ''}`
            : '';
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className={`status status--${status}`} role="status" aria-live="polite">
                <span className="status__dot" aria-hidden="true" />
                {label}
                {retryHint}
            </span>
            <span className="status" title="Messages consumed by the API bridge">
                clean {formatInteger(stats.clean_count)} · alerts {formatInteger(stats.alert_count)} · dlq{' '}
                {formatInteger(stats.dlq_count)}
            </span>
        </div>
    );
}
