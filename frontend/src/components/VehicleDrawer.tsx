import { useEffect, useRef } from 'react';
import { Badge } from './ui/Badge';
import { Icon } from './ui/Icon';
import { ScoreRing } from './ui/ScoreRing';
import { Sparkline } from './ui/Sparkline';
import { alertsForVehicle, isFatigued, scoreTrend } from '../lib/fleet';
import {
    eventLabel,
    formatDuration,
    formatNumber,
    formatRelative,
    formatSpeed,
    riskTone,
    severityTone,
} from '../lib/format';
import type { AlertRecord, VehicleRecord } from '../lib/types';

export interface VehicleDrawerProps {
    vehicle: VehicleRecord;
    alerts: AlertRecord[];
    onClose: () => void;
    now?: number;
}

const FOCUSABLE_SELECTOR = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Visible, enabled focus targets inside the panel, in DOM order. */
function focusableWithin(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => !el.hasAttribute('hidden') && el.offsetParent !== null,
    );
}

/**
 * Right-hand detail panel for one vehicle: live score, G-forces, derived
 * score trend from the alert ring, and that vehicle's alert history.
 * Closes on Escape, moves focus into the panel on open, traps Tab within it
 * while open, and restores focus to the trigger on close.
 */
export function VehicleDrawer({ vehicle, alerts, onClose, now }: VehicleDrawerProps) {
    const panelRef = useRef<HTMLElement | null>(null);
    const previouslyFocused = useRef<HTMLElement | null>(null);

    useEffect(() => {
        const panel = panelRef.current;
        previouslyFocused.current = document.activeElement as HTMLElement | null;

        // Move focus into the dialog so keyboard users land on its content.
        const initial = panel ? focusableWithin(panel)[0] : null;
        (initial ?? panel)?.focus();

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
                return;
            }
            if (e.key !== 'Tab' || !panel) return;

            const items = focusableWithin(panel);
            if (items.length === 0) {
                e.preventDefault();
                panel.focus();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement as HTMLElement | null;

            if (e.shiftKey && (active === first || !panel.contains(active))) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && active === last) {
                e.preventDefault();
                first.focus();
            }
        };

        // Capture phase so the trap runs before the global hotkey handler.
        document.addEventListener('keydown', onKeyDown, true);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            // Restore focus to whatever opened the drawer.
            previouslyFocused.current?.focus?.();
        };
    }, [onClose]);

    const history = alertsForVehicle(alerts, vehicle.vehicle_id);
    const trend = scoreTrend(alerts, vehicle.vehicle_id);
    const fatigued = isFatigued(vehicle);

    return (
        <>
            <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
            <aside
                ref={panelRef}
                tabIndex={-1}
                className="drawer"
                role="dialog"
                aria-modal="true"
                aria-label={`Vehicle ${vehicle.vehicle_id} detail`}
            >
                <header className="drawer__head">
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="mono" style={{ fontSize: 14, fontWeight: 700 }}>
                            {vehicle.vehicle_id}
                        </div>
                        <div className="feed__meta">
                            {vehicle.vehicle_type} · {vehicle.weather} · updated{' '}
                            {formatRelative(vehicle.updated_at, now)}
                        </div>
                    </div>
                    <Badge tone={riskTone(vehicle.risk_level)}>{vehicle.risk_level} risk</Badge>
                    <button
                        type="button"
                        className="btn btn--ghost btn--icon"
                        onClick={onClose}
                        aria-label="Close detail"
                    >
                        <Icon name="close" size={15} />
                    </button>
                </header>

                <div className="drawer__body">
                    <section className="drawer__section">
                        <h4>Safety score</h4>
                        <div className="score-hero">
                            <ScoreRing
                                score={vehicle.safety_score}
                                risk={vehicle.risk_level}
                                size={78}
                                stroke={6}
                            />
                            <div className="score-hero__meta">
                                <div className="score-hero__label">Current event</div>
                                <div style={{ marginTop: 5, fontSize: 15, fontWeight: 700 }}>
                                    {eventLabel(vehicle.event_type)}
                                </div>
                                {fatigued && (
                                    <div className="score-hero__risk">
                                        <Badge tone="warn" title="Drive time >= 120 minutes">
                                            Fatigue threshold
                                        </Badge>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div style={{ marginTop: 12 }}>
                            <Sparkline
                                values={trend}
                                label={`Safety score trend for ${vehicle.vehicle_id}`}
                            />
                        </div>
                    </section>

                    <section className="drawer__section">
                        <h4>Live telemetry</h4>
                        <div className="grid-2">
                            <div className="stat">
                                <div className="stat__k">Speed</div>
                                <div className="stat__v">
                                    {formatSpeed(vehicle.speed_kmh)}{' '}
                                    <span className="cell-unit">km/h</span>
                                </div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Drive time</div>
                                <div className="stat__v">
                                    {formatDuration(vehicle.drive_duration_mins)}
                                </div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Net G</div>
                                <div className="stat__v">{formatNumber(vehicle.g_net, 2)}</div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Severity</div>
                                <div className="stat__v" style={{ fontSize: 13 }}>
                                    {String(vehicle.severity ?? 'NORMAL')}
                                </div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Accel X</div>
                                <div className="stat__v">{formatNumber(vehicle.accel_x, 2)}</div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Accel Y</div>
                                <div className="stat__v">{formatNumber(vehicle.accel_y, 2)}</div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Accel Z</div>
                                <div className="stat__v">{formatNumber(vehicle.accel_z, 2)}</div>
                            </div>
                            <div className="stat">
                                <div className="stat__k">Event</div>
                                <div className="stat__v" style={{ fontSize: 13 }}>
                                    {eventLabel(vehicle.event_type)}
                                </div>
                            </div>
                        </div>
                    </section>

                    <section className="drawer__section">
                        <h4>Recent alerts ({history.length})</h4>
                        {history.length === 0 ? (
                            <p className="feed__meta">
                                No alerts recorded for this vehicle in the current window.
                            </p>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                                {history.map((a, i) => {
                                    const tone = severityTone(a.severity);
                                    return (
                                        <div
                                            key={`${a.received_at}-${i}`}
                                            className={`feed__item feed__item--${tone}`}
                                        >
                                            <div className="feed__main">
                                                <div className="feed__title">
                                                    <Badge tone={tone}>
                                                        {String(a.severity ?? 'ALERT')}
                                                    </Badge>
                                                    <Badge tone="neutral">
                                                        {eventLabel(a.event_type)}
                                                    </Badge>
                                                </div>
                                                <div className="feed__meta">
                                                    {typeof a.speed_kmh === 'number'
                                                        ? `${formatSpeed(a.speed_kmh)} km/h`
                                                        : 'speed n/a'}
                                                </div>
                                            </div>
                                            <time className="feed__time" dateTime={a.received_at}>
                                                {formatRelative(a.received_at, now)}
                                            </time>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </section>
                </div>
            </aside>
        </>
    );
}
