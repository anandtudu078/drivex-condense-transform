import type { FleetKpis } from '../lib/fleet';
import { formatNumber, formatPercent } from '../lib/format';

export interface KpiStripProps {
    kpis: FleetKpis;
}

interface KpiProps {
    label: string;
    value: string;
    hint?: string;
    tone?: 'ok' | 'warn' | 'danger';
}

function Kpi({ label, value, hint, tone }: KpiProps) {
    return (
        <div className={`kpi${tone ? ` kpi--${tone}` : ''}`}>
            <div className="kpi__label">{label}</div>
            <div className="kpi__value">{value}</div>
            {hint && <div className="kpi__hint">{hint}</div>}
        </div>
    );
}

/** Top-of-dashboard summary numbers derived entirely in `lib/fleet.ts`. */
export function KpiStrip({ kpis }: KpiStripProps) {
    const meanTone = kpis.meanScore < 65 ? 'danger' : kpis.meanScore < 85 ? 'warn' : 'ok';
    return (
        <div className="kpi-strip" role="group" aria-label="Fleet key metrics">
            <Kpi
                label="Vehicles"
                value={String(kpis.totalVehicles)}
                hint={`${kpis.highRiskCount} high risk`}
            />
            <Kpi
                label="Mean score"
                value={formatNumber(kpis.meanScore, 0)}
                hint={`worst ${formatNumber(kpis.worstScore, 0)}`}
                tone={meanTone}
            />
            <Kpi
                label="High risk"
                value={String(kpis.highRiskCount)}
                hint={`${kpis.moderateRiskCount} moderate`}
                tone={kpis.highRiskCount > 0 ? 'danger' : 'ok'}
            />
            <Kpi label="Alerts / min" value={formatNumber(kpis.alertsPerMin, 1)} hint="rolling window" />
            <Kpi
                label="DLQ rate"
                value={formatPercent(kpis.dlqRate, 1)}
                hint="of ingested events"
                tone={kpis.dlqRate > 5 ? 'danger' : kpis.dlqRate > 1 ? 'warn' : 'ok'}
            />
        </div>
    );
}
