import { memo } from 'react';
import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { ScoreBar } from './ui/ScoreBar';
import { sortVehicles, type SortDirection, type SortKey } from '../lib/fleet';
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
    key: SortKey;
    label: string;
    numeric?: boolean;
}

const COLUMNS: Column[] = [
    { key: 'vehicle_id', label: 'Vehicle' },
    { key: 'safety_score', label: 'Safety score', numeric: true },
    { key: 'speed_kmh', label: 'Speed', numeric: true },
    { key: 'drive_duration_mins', label: 'Drive time', numeric: true },
    { key: 'updated_at', label: 'Updated' },
];

interface RowProps {
    v: VehicleRecord;
    selected: boolean;
    onSelect: (id: string) => void;
    now?: number;
}

const FleetRow = memo(function FleetRow({ v, selected, onSelect, now }: RowProps) {
    return (
        <tr className={selected ? 'is-selected' : undefined}>
            <td>
                <button
                    type="button"
                    className="btn btn--ghost"
                    style={{ padding: '2px 8px' }}
                    onClick={() => onSelect(v.vehicle_id)}
                >
                    <span className="mono">{v.vehicle_id}</span>
                </button>
                <div className="feed__meta" style={{ marginTop: 2 }}>
                    {v.vehicle_type} · {v.weather} · {eventLabel(v.event_type)}
                </div>
            </td>
            <td>
                <ScoreBar score={v.safety_score} risk={v.risk_level} />
            </td>
            <td className="num">
                {formatSpeed(v.speed_kmh)} <span className="feed__meta">km/h</span>
            </td>
            <td className="num">{formatDuration(v.drive_duration_mins)}</td>
            <td>
                <Badge tone={riskTone(v.risk_level)}>{v.risk_level}</Badge>
                <div className="feed__meta" style={{ marginTop: 2 }}>
                    {formatRelative(v.updated_at, now)}
                </div>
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
                            const active = sortKey === c.key;
                            return (
                                <th key={c.key} scope="col" aria-sort={active ? (sortDirection === 'asc' ? 'ascending' : 'descending') : 'none'}>
                                    <button type="button" onClick={() => onSort(c.key)}>
                                        {c.label}
                                        {active && (
                                            <span className="table__sort" aria-hidden="true">
                                                {sortDirection === 'asc' ? '▲' : '▼'}
                                            </span>
                                        )}
                                    </button>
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
