import { useState } from 'react';
import {
    eventLabel,
    formatClockTime,
    formatSpeed,
    titleCase,
} from '../lib/format';
import type { AlertRecord, DlqRecord, DriverAction } from '../lib/types';
import { DlqPanel } from './DlqPanel';
import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';

export interface TriageLogProps {
    alerts: AlertRecord[];
    dlq: DlqRecord[];
    actions: DriverAction[];
    onSelect: (vehicleId: string) => void;
    now: number;
}

function priorityTone(priority: string | undefined) {
    if (priority === 'IMMEDIATE') return 'danger' as const;
    if (priority === 'SCHEDULED') return 'warn' as const;
    return 'neutral' as const;
}

/** Bottom mission-log: historical anomalies, quarantined payloads, dispatches. */
export function TriageLog({ alerts, dlq, actions, onSelect, now }: TriageLogProps) {
    const [tab, setTab] = useState<'anomalies' | 'quarantine' | 'dispatches'>('anomalies');

    return (
        <section className="card triage-card" aria-label="Triage log">
            <header className="card__head">
                <span className="card__icon">
                    <Icon name="alert" size={14} />
                </span>
                <h3 className="card__title">Triage log</h3>
                <div className="seg seg--sm" role="group" aria-label="Triage view">
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={tab === 'anomalies'}
                        onClick={() => setTab('anomalies')}
                    >
                        Anomalies <span className="seg__count">{alerts.length}</span>
                    </button>
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={tab === 'quarantine'}
                        onClick={() => setTab('quarantine')}
                    >
                        Quarantine <span className="seg__count">{dlq.length}</span>
                    </button>
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={tab === 'dispatches'}
                        onClick={() => setTab('dispatches')}
                    >
                        Dispatches <span className="seg__count">{actions.length}</span>
                    </button>
                </div>
            </header>

            <div className="triage-body scroll-y">
                {tab === 'anomalies' && (
                    alerts.length === 0 ? (
                        <EmptyState
                            icon="shield"
                            title="No anomalies in the window"
                            hint="The alert topic is quiet. Threshold breaches appear here the moment they are flagged."
                        />
                    ) : (
                        <table className="table triage-table">
                            <caption className="visually-hidden">
                                Recent anomalies. {alerts.length} records.
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Time</th>
                                    <th scope="col">Vehicle</th>
                                    <th scope="col">Event</th>
                                    <th scope="col">Severity</th>
                                    <th scope="col">Speed</th>
                                    <th scope="col">Corridor</th>
                                </tr>
                            </thead>
                            <tbody>
                                {alerts.map((alert, index) => (
                                    <tr key={`${alert.vehicle_id}-${alert.received_at}-${index}`}>
                                        <td className="num triage-table__time">
                                            <time dateTime={alert.received_at}>
                                                {formatClockTime(alert.received_at)}
                                            </time>
                                        </td>
                                        <td>
                                            <button
                                                type="button"
                                                className="vehicle-link"
                                                onClick={() => onSelect(alert.vehicle_id)}
                                            >
                                                {alert.vehicle_id}
                                            </button>
                                        </td>
                                        <td>{eventLabel(alert.event_type)}</td>
                                        <td>
                                            <Badge
                                                tone={
                                                    String(alert.severity).toUpperCase() === 'CRITICAL'
                                                        ? 'danger'
                                                        : 'warn'
                                                }
                                            >
                                                {String(alert.severity ?? 'ALERT')}
                                            </Badge>
                                        </td>
                                        <td className="num">
                                            {formatSpeed(Number(alert.speed_kmh ?? 0))}
                                            <span className="cell-unit">km/h</span>
                                        </td>
                                        <td className="triage-table__route">
                                            {alert.corridor_name ?? '—'}
                                            {alert.weather ? ` · ${titleCase(alert.weather)}` : ''}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )
                )}

                {tab === 'quarantine' && (
                    <div className="triage-dlq">
                        <DlqPanel entries={dlq} now={now} />
                    </div>
                )}

                {tab === 'dispatches' && (
                    actions.length === 0 ? (
                        <EmptyState
                            icon="mic"
                            title="No dispatches sent yet"
                            hint="Send a slowdown alert from the vehicle inspector, or let a HIGH-risk recommendation trigger one."
                        />
                    ) : (
                        <table className="table triage-table">
                            <caption className="visually-hidden">
                                Recent dispatches. {actions.length} records.
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Time</th>
                                    <th scope="col">Vehicle</th>
                                    <th scope="col">Command</th>
                                    <th scope="col">Priority</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Directive</th>
                                </tr>
                            </thead>
                            <tbody>
                                {actions.map((action) => (
                                    <tr key={action.id}>
                                        <td className="num triage-table__time">
                                            <time dateTime={action.sent_at}>
                                                {formatClockTime(action.sent_at)}
                                            </time>
                                        </td>
                                        <td>
                                            <button
                                                type="button"
                                                className="vehicle-link"
                                                onClick={() => onSelect(action.vehicle_id)}
                                            >
                                                {action.vehicle_id}
                                            </button>
                                        </td>
                                        <td>
                                            <Badge
                                                tone={
                                                    action.action === 'DRIVER_ACKNOWLEDGED'
                                                        ? 'ok'
                                                        : 'neutral'
                                                }
                                            >
                                                {action.action ?? action.kind}
                                            </Badge>
                                        </td>
                                        <td>
                                            <Badge tone={priorityTone(action.priority)}>
                                                {action.priority ?? 'NONE'}
                                            </Badge>
                                        </td>
                                        <td>{titleCase(action.status)}</td>
                                        <td className="triage-table__directive">{action.message}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    )
                )}
            </div>
        </section>
    );
}
