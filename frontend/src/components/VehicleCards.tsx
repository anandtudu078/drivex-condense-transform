import { useState } from 'react';
import type { SortDirection, SortKey } from '../lib/fleet';
import { formatSpeed, riskTone } from '../lib/format';
import type { RiskTrend, VehicleRecord } from '../lib/types';
import { FleetTable } from './FleetTable';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';

export type VehicleView = 'cards' | 'table';

export interface VehicleCardsProps {
    vehicles: VehicleRecord[];
    selectedId: string | null;
    onSelect: (vehicleId: string) => void;
    now: number;
}

const TREND: Record<RiskTrend, { label: string; symbol: string; tone: string }> = {
    RISING: { label: 'Rising risk', symbol: '↑', tone: 'danger' },
    RECOVERING: { label: 'Recovering', symbol: '↓', tone: 'ok' },
    STABLE: { label: 'Stable', symbol: '→', tone: 'neutral' },
};

function ScoreDial({ score, tone }: { score: number; tone: 'danger' | 'warn' | 'ok' }) {
    const clamped = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
    const radius = 16;
    const circumference = 2 * Math.PI * radius;
    return (
        <span className={`vdial vdial--${tone}`} role="img" aria-label={`Safety score ${Math.round(clamped)} of 100`}>
            <svg viewBox="0 0 40 40" aria-hidden="true">
                <circle className="vdial__track" cx="20" cy="20" r={radius} />
                <circle
                    className="vdial__value"
                    cx="20"
                    cy="20"
                    r={radius}
                    strokeDasharray={circumference}
                    strokeDashoffset={circumference * (1 - clamped / 100)}
                    transform="rotate(-90 20 20)"
                />
            </svg>
            <span className="vdial__num num">{Math.round(clamped)}</span>
        </span>
    );
}

/** Fleet matrix: dial cards (default) or the sortable table. */
export function VehicleCards({ vehicles, selectedId, onSelect, now }: VehicleCardsProps) {
    const [view, setView] = useState<VehicleView>('cards');
    const [sortKey, setSortKey] = useState<SortKey>('safety_score');
    const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

    const handleSort = (key: SortKey) => {
        setSortKey((current) => {
            if (current === key) {
                setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                return current;
            }
            setSortDirection(key === 'updated_at' ? 'desc' : 'asc');
            return key;
        });
    };

    return (
        <section className="card fleet-card" aria-label="Fleet vehicles">
            <header className="card__head">
                <span className="card__icon">
                    <Icon name="vehicle" size={14} />
                </span>
                <h3 className="card__title">
                    Fleet matrix <span className="card__count">{vehicles.length}</span>
                </h3>
                <div className="seg seg--sm" role="group" aria-label="Vehicle view">
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={view === 'cards'}
                        onClick={() => setView('cards')}
                    >
                        Cards
                    </button>
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={view === 'table'}
                        onClick={() => setView('table')}
                    >
                        Table
                    </button>
                </div>
            </header>

            {vehicles.length === 0 ? (
                <div className="card__body">
                    <EmptyState
                        icon="vehicle"
                        title="No vehicles match"
                        hint="Adjust the search or risk filter. New telemetry appears as it arrives."
                    />
                </div>
            ) : view === 'table' ? (
                <div className="card__body card__body--flush">
                    <FleetTable
                        vehicles={vehicles}
                        sortKey={sortKey}
                        sortDirection={sortDirection}
                        onSort={handleSort}
                        selectedId={selectedId}
                        onSelect={onSelect}
                        now={now}
                    />
                </div>
            ) : (
                <div className="card__body card__body--flush">
                    <div className="vcard-row">
                        {vehicles.map((v) => {
                            const selected = v.vehicle_id === selectedId;
                            const tone = riskTone(v.risk_level);
                            const trend = TREND[v.risk_trend ?? 'STABLE'];
                            return (
                                <button
                                    key={v.vehicle_id}
                                    type="button"
                                    className={`vcard vcard--${tone}${selected ? ' is-selected' : ''}`}
                                    aria-pressed={selected}
                                    onClick={() => onSelect(v.vehicle_id)}
                                >
                                    <span className="vcard__top">
                                        <span className="vcard__id">{v.vehicle_id}</span>
                                        <span className={`vcard__risk vcard__risk--${tone}`}>
                                            {v.risk_level}
                                        </span>
                                    </span>

                                    <span className="vcard__body">
                                        <ScoreDial score={v.safety_score} tone={tone} />
                                        <span className="vcard__meta">
                                            <span className="vcard__route" title={v.corridor_name}>
                                                {v.corridor_name ?? 'Unassigned'}
                                            </span>
                                            <span className="vcard__row">
                                                <span>
                                                    <strong className="num">{formatSpeed(v.speed_kmh)}</strong>{' '}
                                                    <span className="vcard__unit">km/h</span>
                                                </span>
                                                <strong className="num">
                                                    {Math.round(v.safety_score)}/100
                                                </strong>
                                            </span>
                                            <span className={`vcard__trend vcard__trend--${trend.tone}`}>
                                                {trend.symbol} {trend.label}
                                            </span>
                                        </span>
                                    </span>

                                    <span className="vcard__label">Safety progress</span>
                                    <span className="vcard__track">
                                        <span
                                            className={`vcard__fill vcard__fill--${tone}`}
                                            style={{ width: `${Math.max(0, Math.min(100, v.safety_score))}%` }}
                                        />
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </section>
    );
}
