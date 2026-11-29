import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppHeader, type WorkspaceRole } from './components/AppHeader';
import { AssistantBanner } from './components/AssistantBanner';
import { DriverCopilot } from './components/DriverCopilot';
import { LiveMap } from './components/LiveMap';
import { PipelinePanel } from './components/PipelinePanel';
import { StreamStatus } from './components/StreamStatus';
import { TriageLog } from './components/TriageLog';
import { VehicleCards } from './components/VehicleCards';
import { VehicleDetails } from './components/VehicleDetails';
import { EmptyState } from './components/ui/EmptyState';
import { useHotkeys } from './hooks/useHotkeys';
import { useTelemetryStream } from './hooks/useTelemetryStream';
import { useLanguage } from './hooks/useLanguage';
import { useTheme } from './hooks/useTheme';
import { useMessageRate, useRoutes, useSpeedHistory } from './hooks/useDashboardData';
import { useVoiceCommander } from './hooks/useVoiceCommander';
import { UI_TICK_MS, STALE_MS, resolveWsUrl } from './lib/config';
import { intervene } from './lib/api';
import { filterVehicles, topRiskVehicles, type RiskFilter } from './lib/fleet';
import type { DriverAction, VehicleRecord } from './lib/types';

/**
 * Mission Control root. Owns view state only (search, risk filter,
 * selection); derivation lives in `lib/fleet.ts`, streaming in
 * `useTelemetryStream`, and voice in `useVoiceCommander`.
 */
export function App() {
    const stream = useTelemetryStream({ url: resolveWsUrl(), staleMs: STALE_MS });
    const theme = useTheme();
    const { language, setLanguage } = useLanguage();

    const [role, setRole] = useState<WorkspaceRole>('manager');
    const [query, setQuery] = useState('');
    const [risk, setRisk] = useState<RiskFilter>('ALL');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [now, setNow] = useState(() => Date.now());
    const [sentActions, setSentActions] = useState<DriverAction[]>([]);

    const searchRef = useRef<HTMLInputElement>(null);
    const clearedRef = useRef(false);

    const routes = useRoutes();
    const rate = useMessageRate(stream.stats.clean_count);
    const history = useSpeedHistory(stream.vehicles, selectedId);

    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), Math.max(250, UI_TICK_MS));
        return () => clearInterval(id);
    }, []);

    const visible = useMemo(
        () => filterVehicles(stream.vehicles, query, risk),
        [stream.vehicles, query, risk],
    );

    // Auto-follow the worst vehicle until the operator explicitly clears.
    useEffect(() => {
        if (stream.vehicles.length === 0) {
            setSelectedId(null);
            return;
        }
        if (clearedRef.current) return;
        setSelectedId((current) => {
            if (current && stream.vehicles.some((v) => v.vehicle_id === current)) return current;
            return topRiskVehicles(stream.vehicles, 1)[0]?.vehicle_id ?? null;
        });
    }, [stream.vehicles]);

    const selectVehicle = useCallback((vehicleId: string | null) => {
        clearedRef.current = vehicleId === null;
        setSelectedId(vehicleId);
    }, []);

    const selected: VehicleRecord | null = useMemo(
        () => stream.vehicles.find((v) => v.vehicle_id === selectedId) ?? null,
        [stream.vehicles, selectedId],
    );

    const focusSearch = useCallback(() => searchRef.current?.focus(), []);
    const clearSearch = useCallback(() => setQuery(''), []);

    useHotkeys({ onFocusSearch: focusSearch, onEscape: clearSearch });

    const handleSubmitSearch = useCallback(() => {
        const first = filterVehicles(stream.vehicles, query, risk)[0];
        if (first) selectVehicle(first.vehicle_id);
        else setQuery('');
    }, [stream.vehicles, query, risk, selectVehicle]);

    const handleIntervene = useCallback(
        async (vehicleId: string, directive: string, actionType = 'SLOWDOWN') => {
            const action = await intervene(vehicleId, directive, actionType);
            setSentActions((prev) =>
                [action, ...prev.filter((a) => a.id !== action.id)].slice(0, 25),
            );
            return action;
        },
        [],
    );

    const actions = useMemo(() => {
        const merged = new Map<string, DriverAction>();
        for (const action of [...sentActions, ...stream.actions]) merged.set(action.id, action);
        return [...merged.values()]
            .sort((a, b) => Date.parse(b.sent_at) - Date.parse(a.sent_at))
            .slice(0, 25);
    }, [sentActions, stream.actions]);

    const voice = useVoiceCommander({
        vehicles: stream.vehicles,
        alerts: stream.alerts,
        dlq: stream.dlq,
        stats: stream.stats,
        language,
        onRiskFilter: setRisk,
        onSelect: selectVehicle,
        onClear: () => {
            setRisk('ALL');
            selectVehicle(null);
        },
    });

    return (
        <div className="app-shell">
            <a className="skip-link" href="#main">
                Skip to content
            </a>

            <AppHeader
                query={query}
                onQueryChange={setQuery}
                onSubmitSearch={handleSubmitSearch}
                searchRef={searchRef}
                theme={theme.resolved}
                onToggleTheme={theme.toggle}
                role={role}
                onRoleChange={setRole}
                language={language}
                onLanguageChange={setLanguage}
                status={
                    <StreamStatus
                        status={stream.status}
                        stats={stream.stats}
                        rate={rate}
                        attempts={stream.attempts}
                    />
                }
            />

            {role === 'driver' ? (
                <main id="main" className="copilot-main">
                    <DriverCopilot
                        vehicles={stream.vehicles}
                        vehicle={selected}
                        onSelect={selectVehicle}
                        onIntervene={handleIntervene}
                        lastAck={stream.lastAck}
                        language={language}
                    />
                </main>
            ) : (
            <main id="main">
                <AssistantBanner
                    vehicles={stream.vehicles}
                    onReview={selectVehicle}
                    voice={voice}
                />

                <div className="dashboard">
                    <div className="dashboard__main">
                        <LiveMap
                            vehicles={visible}
                            routes={routes}
                            selectedId={selectedId}
                            onSelect={selectVehicle}
                            risk={risk}
                            onRiskChange={setRisk}
                            theme={theme.resolved}
                        />
                        <VehicleCards
                            vehicles={visible}
                            selectedId={selectedId}
                            onSelect={selectVehicle}
                            now={now}
                        />
                        <PipelinePanel
                            stats={stream.stats}
                            rate={rate}
                            status={stream.status}
                            lastMessageAt={stream.lastMessageAt}
                            now={now}
                        />
                    </div>

                    <aside className="dashboard__side">
                        <VehicleDetails
                            vehicle={selected}
                            history={history}
                            onIntervene={handleIntervene}
                            lastAck={stream.lastAck}
                            now={now}
                        />
                    </aside>
                </div>

                <TriageLog
                    alerts={stream.alerts}
                    dlq={stream.dlq}
                    actions={actions}
                    onSelect={selectVehicle}
                    now={now}
                />

                {stream.status === 'offline' && stream.vehicles.length === 0 && (
                    <EmptyState
                        icon="radio"
                        title="Stream offline"
                        hint="The dashboard cannot reach the telemetry bridge. It will keep retrying with exponential backoff."
                    />
                )}
            </main>
            )}

            <footer className="app-footer">
                <span>
                    {role === 'manager' ? (
                        <>
                            <kbd>/</kbd> search · <kbd>Esc</kbd> clear · hold the mic for voice ·
                            click a marker, radar dot or card to inspect
                        </>
                    ) : (
                        <>Driver co-pilot · audio pinches fire on HIGH risk or dispatch · acknowledgment posts to the Manager Hub</>
                    )}
                </span>
                <span className="app-footer__right">
                    {stream.lastMessageAt
                        ? `Last frame ${new Date(stream.lastMessageAt).toLocaleTimeString()}`
                        : 'Awaiting first frame'}
                </span>
            </footer>
        </div>
    );
}

export default App;
