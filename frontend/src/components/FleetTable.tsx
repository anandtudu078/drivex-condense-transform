import { memo } from 'react';
import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';
import { ScoreBar } from './ui/ScoreBar';
import { isFatigued, sortVehicles, type SortDirection, type SortKey } from '../lib/fleet';
import {
    eventLabel,
    formatDuration,
    formatRelative,
    formatSpeed,
    riskTone,
} from '../lib/format';
import type { VehicleRecord } from '../lib/types';

export interface FleetTableProps {
    vehicles: VehicleRecord[];
    sortKey: SortKey;
    sortDirection: SortDirection;
    onSort: (key: SortKey) => void;
    selectedId: string | null;
    onSelect: (vehicleId: string) => void;
    now?: number;
}

interface Column {
    key?: SortKey;
    label: string;
}

const COLUMNS: Column[] = [
    { key: 'vehicle_id', label: 'Vehicle' },
    { key: 'safety_score', label: 'Safety score' },
    { key: 'speed_kmh', label: 'Speed' },
    { key: 'drive_duration_mins', label: 'Drive time' },
    { label: 'Risk' },
    { key: 'updated_at', label: 'Updated' },
];

interface RowProps {
    v: VehicleRecord;
    selected: boolean;
    onSelect: (id: string) => void;
    now?: number;
}

const FleetRow = memo(function FleetRow({ v, selected, onSelect, now }: RowProps) {
    const fatigued = isFatigued(v);
    return (
        <tr className={selected ? 'is-selected' : undefined}>
            <td>
                <button
                    type="button"
                    className="vehicle-link"
                    onClick={() => onSelect(v.vehicle_id)}
                    title="Open vehicle detail"
                >
                    {v.vehicle_id}
                </button>
                <div className="cell-sub">
                    {v.vehicle_type} · {v.weather} · {eventLabel(v.event_type)}
                </div>
            </td>
            <td>
                <ScoreBar score={v.safety_score} risk={v.risk_level} />
            </td>
            <td className="num">
                {formatSpeed(v.speed_kmh)}
                <span className="cell-unit">km/h</span>
            </td>
            <td className="num" style={fatigued ? { color: 'var(--warn)' } : undefined}>
                {formatDuration(v.drive_duration_mins)}
            </td>
            <td>
                <Badge tone={riskTone(v.risk_level)}>{v.risk_level}</Badge>
            </td>
            <td>
                <span className="cell-time">{formatRelative(v.updated_at, now)}</span>
            </td>
        </tr>
    );
});

/** Sortable, selectable fleet table. Sorting is delegated to `lib/fleet.ts`. */
export function FleetTable({
    vehicles,
    sortKey,
    sortDirection,
    onSort,
    selectedId,
    onSelect,
    now,
}: FleetTableProps) {
    if (vehicles.length === 0) {
        return (
            <EmptyState
                icon="vehicle"
                title="No vehicles match"
                hint="Telemetry appears here as soon as the clean topic delivers a record for the current filter."
            />
        );
    }

    const rows = sortVehicles(vehicles, sortKey, sortDirection);

    return (
        <div className="table-wrap">
            <table className="table">
                <caption className="visually-hidden">
                    Live fleet telemetry, sortable by column. {rows.length} vehicles shown.
                </caption>
                <thead>
                    <tr>
                        {COLUMNS.map((c) => {
                            const active = c.key !== undefined && sortKey === c.key;
                            const ariaSort = active
                                ? sortDirection === 'asc'
                                    ? 'ascending'
                                    : 'descending'
                                : c.key
                                  ? 'none'
                                  : undefined;
                            return (
                                <th key={c.label} scope="col" aria-sort={ariaSort}>
                                    {c.key ? (
                                        <button type="button" onClick={() => onSort(c.key as SortKey)}>
                                            {c.label}
                                            {active && (
                                                <Icon
                                                    className="table__sort"
                                                    name={
                                                        sortDirection === 'asc'
                                                            ? 'arrow-up'
                                                            : 'arrow-down'
                                                    }
                                                    size={11}
                                                    strokeWidth={2.2}
                                                />
                                            )}
                                        </button>
                                    ) : (
                                        c.label
                                    )}
                                </th>
                            );
                        })}
                    </tr>
                </thead>
                <tbody>
                    {rows.map((v) => (
                        <FleetRow
                            key={v.vehicle_id}
                            v={v}
                            selected={selectedId === v.vehicle_id}
                            onSelect={onSelect}
                            now={now}
                        />
                    ))}
                </tbody>
            </table>
        </div>
    );
}
