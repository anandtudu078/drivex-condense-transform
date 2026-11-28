import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppHeader, type TabKey } from './components/AppHeader';
import { AlertsFeed } from './components/AlertsFeed';
import { DlqPanel } from './components/DlqPanel';
import { FleetTable } from './components/FleetTable';
import { KpiStrip } from './components/KpiStrip';
import { StreamStatus } from './components/StreamStatus';
import { VehicleDrawer } from './components/VehicleDrawer';
import { Card } from './components/ui/Card';
import { EmptyState } from './components/ui/EmptyState';
import { useHotkeys } from './hooks/useHotkeys';
import { useTelemetryStream } from './hooks/useTelemetryStream';
import { useTheme } from './hooks/useTheme';
import { UI_TICK_MS, STALE_MS, resolveWsUrl } from './lib/config';
import { deriveFleetKpis, filterVehicles, type RiskFilter, type SortKey } from './lib/fleet';
import type { VehicleRecord } from './lib/types';

const RISK_FILTERS: Array<{ key: RiskFilter; label: string }> = [
    { key: 'ALL', label: 'All' },
    { key: 'HIGH', label: 'High' },
    { key: 'MODERATE', label: 'Moderate' },
    { key: 'LOW', label: 'Low' },
];

/**
 * Dashboard root. Owns view state only (tab, search, sort, selection) and
 * delegates every derivation to `lib/fleet.ts` and all streaming concerns to
 * `useTelemetryStream`. A single 1 Hz tick keeps relative timestamps fresh
 * without re-rendering on every inbound frame.
 */
export function App() {
    const stream = useTelemetryStream({ url: resolveWsUrl(), staleMs: STALE_MS });
    const theme = useTheme();

    const [tab, setTab] = useState<TabKey>('fleet');
    const [query, setQuery] = useState('');
    const [risk, setRisk] = useState<RiskFilter>('ALL');
    const [sortKey, setSortKey] = useState<SortKey>('safety_score');
    const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());

    const searchRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), Math.max(250, UI_TICK_MS));
        return () => clearInterval(id);
    }, []);

    const handleTab = useCallback((next: TabKey) => setTab(next), []);
    const handleEscape = useCallback(() => {
        setSelectedId((current) => {
            if (current) return null;
            setQuery('');
            return null;
        });
    }, []);
    const focusSearch = useCallback(() => {
        setTab('fleet');
        searchRef.current?.focus();
    }, []);

    useHotkeys({ onFocusSearch: focusSearch, onEscape: handleEscape, onTab: handleTab });

    const visible = useMemo(
        () => filterVehicles(stream.vehicles, query, risk),
        [stream.vehicles, query, risk],
    );
    const kpis = useMemo(
        () => deriveFleetKpis(stream.vehicles, stream.alerts, stream.stats, now),
        [stream.vehicles, stream.alerts, stream.stats, now],
    );

    const selected: VehicleRecord | null = useMemo(
        () => stream.vehicles.find((v) => v.vehicle_id === selectedId) ?? null,
        [stream.vehicles, selectedId],
    );

    const handleSort = useCallback(
        (key: SortKey) => {
            setSortKey((currentKey) => {
                if (currentKey === key) {
                    setSortDirection((d) => (d === 'asc' ? 'desc' : 'asc'));
                    return currentKey;
                }
                setSortDirection(key === 'vehicle_id' ? 'asc' : 'asc');
                return key;
            });
        },
        [],
    );

    const counts = {
        fleet: stream.vehicles.length,
        alerts: stream.alerts.length,
        dlq: stream.dlq.length,
    };

    return (
        <div className="app-shell">
            <a className="skip-link" href="#main">
                Skip to content
            </a>

            <AppHeader
                tab={tab}
                onTab={handleTab}
                counts={counts}
                theme={theme.resolved}
                onToggleTheme={theme.toggle}
                status={
                    <StreamStatus
                        status={stream.status}
                        stats={stream.stats}
                        attempts={stream.attempts}
                        nextRetryMs={stream.nextRetryMs}
                    />
                }
            />

            <main id="main">
                <KpiStrip kpis={kpis} />

                {tab === 'fleet' && (
                    <>
                        <div className="toolbar">
                            <div className="search">
                                <span className="search__icon" aria-hidden="true">
                                    ⌕
                                </span>
                                <input
                                    ref={searchRef}
                                    className="search__input"
                                    type="search"
                                    placeholder="Search vehicle, type, weather or event…  (press /)"
                                    value={query}
                                    aria-label="Search fleet"
                                    onChange={(e) => setQuery(e.target.value)}
                                />
                            </div>
                            <div className="seg" role="group" aria-label="Filter by risk level">
                                {RISK_FILTERS.map((f) => (
                                    <button
                                        key={f.key}
                                        type="button"
                                        className="seg__btn"
                                        aria-pressed={risk === f.key}
                                        onClick={() => setRisk(f.key)}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                            <button type="button" className="btn" onClick={stream.reconnect}>
                                Retry stream
                            </button>
                        </div>

                        <Card title={`Fleet (${visible.length})`}>
                            <FleetTable
                                vehicles={visible}
                                sortKey={sortKey}
                                sortDirection={sortDirection}
                                onSort={handleSort}
                                selectedId={selectedId}
                                onSelect={setSelectedId}
                                now={now}
                            />
                        </Card>
                    </>
                )}

                {tab === 'alerts' && (
                    <Card title="Critical alerts">
                        <AlertsFeed alerts={stream.alerts} onSelect={setSelectedId} now={now} />
                    </Card>
                )}

                {tab === 'dlq' && (
                    <Card title="Dead-letter queue">
                        <DlqPanel entries={stream.dlq} now={now} />
                    </Card>
                )}

                {stream.status === 'offline' && stream.vehicles.length === 0 && (
                    <EmptyState
                        title="Stream offline"
                        hint="The dashboard cannot reach the telemetry bridge. It will keep retrying with exponential backoff."
                    />
                )}
            </main>

            <footer className="app-footer">
                <span>
                    <kbd>/</kbd> search · <kbd>a</kbd> alerts · <kbd>d</kbd> dead-letter · <kbd>f</kbd> fleet ·{' '}
                    <kbd>Esc</kbd> clear
                </span>
                <span style={{ marginLeft: 'auto' }}>
                    {stream.lastMessageAt
                        ? `Last frame ${new Date(stream.lastMessageAt).toLocaleTimeString()}`
                        : 'Awaiting first frame'}
                </span>
            </footer>

            {selected && (
                <VehicleDrawer
                    vehicle={selected}
                    alerts={stream.alerts}
                    onClose={() => setSelectedId(null)}
                    now={now}
                />
            )}
        </div>
    );
}

export default App;
