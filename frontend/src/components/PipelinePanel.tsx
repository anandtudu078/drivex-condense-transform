import { formatInteger, formatRelative } from '../lib/format';
import type { ConnectionStatus, StreamStats } from '../lib/types';
import { Icon } from './ui/Icon';

export interface PipelinePanelProps {
    stats: StreamStats;
    rate: number;
    status: ConnectionStatus;
    lastMessageAt: number | null;
    now: number;
}

/** Compact view of what the Condense stream bridge has processed. */
export function PipelinePanel({ stats, rate, status, lastMessageAt, now }: PipelinePanelProps) {
    const healthy = status === 'live';
    return (
        <section className="card pipeline-card" aria-label="Condense stream pipeline">
            <header className="card__head">
                <span className="card__icon">
                    <Icon name="activity" size={14} />
                </span>
                <h3 className="card__title">Condense stream pipeline</h3>
                <span className={`pipeline__state${healthy ? ' is-live' : ''}`}>
                    <span className="status__dot" aria-hidden="true" />
                    {healthy ? `${rate.toFixed(1)} msg/s` : status}
                </span>
            </header>
            <div className="card__body">
                <div className="pipeline">
                    <div className="pipe">
                        <span className="pipe__k">Clean telemetry</span>
                        <strong className="pipe__v num">{formatInteger(stats.clean_count)}</strong>
                    </div>
                    <span className="pipe__arrow" aria-hidden="true">
                        <Icon name="chevron" size={13} />
                    </span>
                    <div className="pipe">
                        <span className="pipe__k">Alerts</span>
                        <strong className="pipe__v pipe__v--warn num">{formatInteger(stats.alert_count)}</strong>
                    </div>
                    <span className="pipe__arrow" aria-hidden="true">
                        <Icon name="chevron" size={13} />
                    </span>
                    <div className="pipe">
                        <span className="pipe__k">Quarantined</span>
                        <strong className="pipe__v pipe__v--danger num">{formatInteger(stats.dlq_count)}</strong>
                    </div>
                </div>
                <div className="pipeline__meta">
                    <span>
                        Bridge{' '}
                        <strong>{lastMessageAt ? formatRelative(lastMessageAt, now) : 'awaiting frame'}</strong>
                    </span>
                    <span>Transform → clean · alert · DLQ</span>
                </div>
            </div>
        </section>
    );
}
