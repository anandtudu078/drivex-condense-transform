import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { eventLabel, formatRelative, formatSpeed, severityTone } from '../lib/format';
import type { AlertRecord } from '../lib/types';

export interface AlertsFeedProps {
    alerts: AlertRecord[];
    onSelect: (vehicleId: string) => void;
    now?: number;
}

/** Newest-first critical/warning feed straight from the alert topic. */
export function AlertsFeed({ alerts, onSelect, now }: AlertsFeedProps) {
    if (alerts.length === 0) {
        return (
            <EmptyState
                title="No critical alerts"
                hint="The alert topic is quiet. Alerts appear here the moment the transform flags a CRITICAL or WARNING event."
            />
        );
    }

    return (
        <div className="feed scroll-y" role="list" aria-label="Critical alerts">
            {alerts.map((a, i) => {
                const tone = severityTone(a.severity);
                const key = `${a.vehicle_id}-${a.received_at}-${i}`;
                return (
                    <article key={key} className={`feed__item feed__item--${tone}`} role="listitem">
                        <div className="feed__main">
                            <div className="feed__title">
                                <button
                                    type="button"
                                    className="btn btn--ghost"
                                    style={{ padding: '1px 6px' }}
                                    onClick={() => onSelect(a.vehicle_id)}
                                    title="Open vehicle detail"
                                >
                                    <span className="feed__vid">{a.vehicle_id}</span>
                                </button>
                                <Badge tone={tone}>{String(a.severity ?? 'ALERT')}</Badge>
                                <Badge tone="neutral">{eventLabel(a.event_type)}</Badge>
                            </div>
                            <div className="feed__meta">
                                {typeof a.speed_kmh === 'number' ? `${formatSpeed(a.speed_kmh)} km/h` : 'speed n/a'}
                                {typeof a.safety_score === 'number' ? ` · score ${Math.round(a.safety_score)}` : ''}
                                {a.weather ? ` · ${a.weather}` : ''}
                            </div>
                        </div>
                        <time className="feed__time" dateTime={a.received_at}>
                            {formatRelative(a.received_at, now)}
                        </time>
                    </article>
                );
            })}
        </div>
    );
}
