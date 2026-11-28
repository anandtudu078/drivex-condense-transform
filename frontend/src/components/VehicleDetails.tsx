import { useEffect, useRef, useState } from 'react';
import {
    formatClockTime,
    formatDuration,
    formatNumber,
    formatRelative,
    formatSpeed,
    riskTone,
    titleCase,
} from '../lib/format';
import type { DispatchDirective, DriverAction, HistoryPoint, VehicleRecord } from '../lib/types';
import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';
import { TelemetrySparklines } from './TelemetrySparklines';

export interface VehicleDetailsProps {
    vehicle: VehicleRecord | null;
    history: HistoryPoint[];
    onIntervene: (vehicleId: string, directive: string) => Promise<DriverAction>;
    /** Latest DISPATCH_ACK from the socket, used as the live confirmation. */
    lastAck: DriverAction | null;
    now: number;
}

type SendState = 'idle' | 'sending' | 'pending' | 'sent' | 'error';

const TREND_TONE: Record<string, string> = {
    RISING: 'danger',
    RECOVERING: 'ok',
    STABLE: 'neutral',
};

const ENGINE_HOT_C = 105;
const BATTERY_LOW_V = 12;

function DispatchCard({ dispatch }: { dispatch?: DispatchDirective }) {
    const priority = dispatch?.priority ?? 'NONE';
    const active = dispatch?.action !== 'NONE' && priority !== 'NONE';
    return (
        <div className={`dispatch dispatch--${priority.toLowerCase()}`}>
            <div className="dispatch__head">
                <span className="dispatch__title">Dispatch action</span>
                <span className="dispatch__priority">{priority}</span>
            </div>
            <p className="dispatch__text">
                {active
                    ? dispatch?.directive
                    : 'No intervention required at the current risk level.'}
            </p>
        </div>
    );
}

function HealthStrip({ vehicle }: { vehicle: VehicleRecord }) {
    const temp = typeof vehicle.engine_temp_c === 'number' ? vehicle.engine_temp_c : null;
    const battery = typeof vehicle.battery_v === 'number' ? vehicle.battery_v : null;
    const dtc = vehicle.dtc_code ?? null;
    const tempHot = temp !== null && temp > ENGINE_HOT_C;
    const batteryLow = battery !== null && battery < BATTERY_LOW_V;

    return (
        <div className="health" aria-label="OBD-II vehicle health">
            <div className={`health__item${tempHot ? ' is-warn' : ''}`}>
                <span className="health__label">Engine</span>
                <span className="health__value num">
                    {temp !== null ? temp.toFixed(0) : '—'}
                    <span className="health__unit">°C</span>
                </span>
            </div>
            <div className={`health__item${batteryLow ? ' is-warn' : ''}`}>
                <span className="health__label">Battery</span>
                <span className="health__value num">
                    {battery !== null ? battery.toFixed(2) : '—'}
                    <span className="health__unit">V</span>
                </span>
            </div>
            <div className={`health__item${dtc ? ' is-warn' : ''}`}>
                <span className="health__label">DTC</span>
                <span className="health__value">
                    {dtc ? <Badge tone="danger">{dtc}</Badge> : <span className="health__ok">Healthy</span>}
                </span>
            </div>
        </div>
    );
}

/** Deep inspector: OBD health, sparklines, penalties and closed-loop dispatch. */
export function VehicleDetails({ vehicle, history, onIntervene, lastAck, now }: VehicleDetailsProps) {
    const [sendState, setSendState] = useState<SendState>('idle');
    const [ack, setAck] = useState<DriverAction | null>(null);
    const [sentAt, setSentAt] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const ackRef = useRef<DriverAction | null>(null);

    useEffect(() => {
        ackRef.current = null;
        setSendState('idle');
        setAck(null);
        setSentAt(null);
        setError(null);
    }, [vehicle?.vehicle_id]);

    // The POST response is not the confirmation: the bridge broadcasts the
    // DISPATCH_ACK over the same socket as telemetry, and that is what flips
    // the inspector into its acknowledged state.
    useEffect(() => {
        if (!lastAck || !vehicle || lastAck.vehicle_id !== vehicle.vehicle_id) return;
        ackRef.current = lastAck;
        setAck(lastAck);
        setSentAt(lastAck.sent_at);
        setSendState('sent');
    }, [lastAck, vehicle?.vehicle_id]);

    if (!vehicle) {
        return (
            <section className="card details-card" aria-label="Vehicle details">
                <header className="card__head">
                    <span className="card__icon">
                        <Icon name="vehicle" size={14} />
                    </span>
                    <h3 className="card__title">Deep inspector</h3>
                </header>
                <div className="card__body">
                    <EmptyState
                        icon="vehicle"
                        title="Select a vehicle"
                        hint="Pick a marker, radar dot or fleet card to inspect live telemetry and dispatch actions."
                    />
                </div>
            </section>
        );
    }

    const corridor = vehicle.corridor_name ?? 'Corridor unknown';
    const reasons = vehicle.score_reasons ?? [];
    const trend = vehicle.risk_trend ?? 'STABLE';
    const progress =
        typeof vehicle.corridor_progress === 'number' ? vehicle.corridor_progress : null;

    const handleDispatch = async () => {
        setSendState('sending');
        setError(null);
        try {
            const action = await onIntervene(vehicle.vehicle_id, vehicle.dispatch?.directive ?? '');
            setSentAt(action.sent_at);
            if (ackRef.current?.id === action.id) {
                setAck(ackRef.current);
                setSendState('sent');
            } else {
                setSendState('pending');
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not reach the bridge');
            setSendState('error');
        }
    };

    const acknowledged = sendState === 'sent' && ack;

    return (
        <section className="card details-card" aria-label={`Details for ${vehicle.vehicle_id}`}>
            <header className="card__head">
                <span className="card__icon">
                    <Icon name="vehicle" size={14} />
                </span>
                <h3 className="card__title">Deep inspector</h3>
                <Badge tone={riskTone(vehicle.risk_level)}>{vehicle.risk_level} risk</Badge>
            </header>

            <div className="card__body">
                <div className="details__head">
                    <div>
                        <div className="details__id">{vehicle.vehicle_id}</div>
                        <div className="details__sub">
                            {corridor} · {titleCase(vehicle.weather)} · {formatRelative(vehicle.updated_at, now)}
                        </div>
                    </div>
                    <div className="details__speed">
                        <span className="details__speed-v num">{formatSpeed(vehicle.speed_kmh)}</span>
                        <span className="details__speed-u">km/h</span>
                    </div>
                </div>

                <div className="details__tags">
                    <span className={`trend trend--${TREND_TONE[trend] ?? 'neutral'}`}>
                        {trend}
                    </span>
                    <span className="details__facts">
                        Drive <strong>{formatDuration(vehicle.drive_duration_mins)}</strong> · G{' '}
                        <strong>{formatNumber(vehicle.g_net, 2)}</strong>
                        {progress !== null && (
                            <>
                                {' '}· Route <strong>{Math.round(progress * 100)}%</strong>
                            </>
                        )}{' '}
                        · {vehicle.vehicle_type}
                    </span>
                </div>

                <HealthStrip vehicle={vehicle} />

                <TelemetrySparklines points={history} />

                <DispatchCard dispatch={vehicle.dispatch} />

                <button
                    type="button"
                    className={`btn btn--alert${sendState === 'sent' ? ' is-sent' : ''}`}
                    onClick={handleDispatch}
                    disabled={sendState === 'sending' || sendState === 'pending'}
                >
                    {sendState === 'sending' ? (
                        'Publishing command…'
                    ) : sendState === 'pending' ? (
                        'Awaiting dispatch ACK…'
                    ) : sendState === 'sent' ? (
                        <>
                            <Icon name="shield" size={14} /> Dispatch acknowledged
                        </>
                    ) : (
                        <>
                            <Icon name="send" size={14} /> Dispatch intervention
                        </>
                    )}
                </button>

                {sendState === 'pending' && (
                    <p className="details__action-meta">
                        Command published — waiting for DISPATCH_ACK on /ws/telemetry…
                    </p>
                )}
                {sendState === 'sent' && sentAt && !acknowledged && (
                    <p className="details__action-meta">
                        Dispatched at {formatClockTime(sentAt)} · {corridor}
                    </p>
                )}
                {acknowledged && ack && (
                    <div
                        className={`dispatchack dispatchack--${ack.transport === 'kafka' ? 'kafka' : 'memory'}`}
                    >
                        <div className="dispatchack__head">
                            <span className="dispatchack__title">
                                <Icon name="shield" size={12} /> DISPATCH_ACK received
                            </span>
                            <span className="dispatchack__id num">{ack.id}</span>
                        </div>
                        <p className="dispatchack__text">{ack.directive ?? ack.message}</p>
                        <p className="dispatchack__meta">
                            {ack.priority ?? 'NONE'} ·{' '}
                            {ack.transport === 'kafka'
                                ? 'Kafka · nimo_dispatch_commands'
                                : 'In-memory fallback'}{' '}
                            · {formatClockTime(ack.sent_at)}
                        </p>
                    </div>
                )}
                {sendState === 'error' && <p className="details__action-error">{error}</p>}

                <div className="details__divider" />

                <div className="details__points-label">Penalty factors</div>
                {reasons.length === 0 ? (
                    <p className="details__points-empty">
                        No active penalties in the 30-packet window.
                    </p>
                ) : (
                    <ul className="points">
                        {reasons.map((reason) => (
                            <li className="point" key={reason}>
                                <span className="point__dot point__dot--warn" aria-hidden="true" />
                                <span className="point__label">{reason}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}
