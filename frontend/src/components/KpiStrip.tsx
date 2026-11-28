import type { FleetKpis } from '../lib/fleet';
import { formatNumber, formatPercent } from '../lib/format';
import { Icon, type IconName } from './ui/Icon';
import { ScoreRing } from './ui/ScoreRing';
import type { RiskLevel } from '../lib/types';

export interface KpiStripProps {
    kpis: FleetKpis;
}

interface TileProps {
    icon: IconName;
    label: string;
    value: string;
    hint?: string;
    tone?: 'ok' | 'warn' | 'danger';
}

function Tile({ icon, label, value, hint, tone }: TileProps) {
    return (
        <div className={`tile${tone ? ` tile--${tone}` : ''}`}>
            <div className="tile__top">
                <Icon name={icon} size={13} className="tile__icon" />
                <span className="tile__label">{label}</span>
            </div>
            <div className="tile__value">{value}</div>
            {hint && <div className="tile__hint">{hint}</div>}
        </div>
    );
}

function riskFor(score: number): RiskLevel {
    return score < 65 ? 'HIGH' : score < 85 ? 'MODERATE' : 'LOW';
}

function riskSegments(kpis: FleetKpis) {
    const total = Math.max(kpis.totalVehicles, 1);
    return [
        { key: 'high', count: kpis.highRiskCount, pct: (kpis.highRiskCount / total) * 100 },
        { key: 'moderate', count: kpis.moderateRiskCount, pct: (kpis.moderateRiskCount / total) * 100 },
        { key: 'low', count: kpis.lowRiskCount, pct: (kpis.lowRiskCount / total) * 100 },
    ];
}

/** Fleet health summary: mean safety score, risk mix and headline counters. */
export function KpiStrip({ kpis }: KpiStripProps) {
    const segments = riskSegments(kpis);
    const dlqTone = kpis.dlqRate > 5 ? 'danger' : kpis.dlqRate > 1 ? 'warn' : 'ok';

    return (
        <div className="overview" role="group" aria-label="Fleet key metrics">
            <div className="health-card">
                <ScoreRing
                    score={kpis.meanScore}
                    risk={riskFor(kpis.meanScore)}
                    size={88}
                    stroke={7}
                    label={`Mean fleet safety score ${Math.round(kpis.meanScore)} of 100`}
                />
                <div className="health-card__main">
                    <div className="health-card__eyebrow">Fleet safety score</div>
                    <div className="health-card__headline">
                        <span className="health-card__value">{formatNumber(kpis.meanScore, 0)}</span>
                        <span className="health-card__unit">/ 100</span>
                    </div>
                    <div className="health-card__hint">
                        {kpis.totalVehicles === 0
                            ? 'Waiting for the first clean telemetry frame'
                            : `Worst vehicle ${formatNumber(kpis.worstScore, 0)} · ${kpis.highRiskCount} need attention`}
                    </div>

                    <div
                        className="riskbar"
                        role="img"
                        aria-label={`Risk mix: ${kpis.highRiskCount} high, ${kpis.moderateRiskCount} moderate, ${kpis.lowRiskCount} low`}
                    >
                        {segments.map((s) => (
                            <span
                                key={s.key}
                                className={`riskbar__seg riskbar__seg--${s.key}`}
                                style={{ width: `${s.pct}%` }}
                            />
                        ))}
                    </div>
                    <div className="risk-legend">
                        <span className="risk-legend__item">
                            <span className="risk-legend__dot risk-legend__dot--high" />
                            <span className="risk-legend__num">{kpis.highRiskCount}</span> high
                        </span>
                        <span className="risk-legend__item">
                            <span className="risk-legend__dot risk-legend__dot--moderate" />
                            <span className="risk-legend__num">{kpis.moderateRiskCount}</span> moderate
                        </span>
                        <span className="risk-legend__item">
                            <span className="risk-legend__dot risk-legend__dot--low" />
                            <span className="risk-legend__num">{kpis.lowRiskCount}</span> low
                        </span>
                    </div>
                </div>
            </div>

            <Tile
                icon="vehicle"
                label="Vehicles"
                value={String(kpis.totalVehicles)}
                hint={`${kpis.highRiskCount} high risk`}
                tone={kpis.highRiskCount > 0 ? 'danger' : undefined}
            />
            <Tile
                icon="activity"
                label="Alerts / min"
                value={formatNumber(kpis.alertsPerMin, 1)}
                hint="rolling alert window"
            />
            <Tile
                icon="alert"
                label="DLQ rate"
                value={formatPercent(kpis.dlqRate, 1)}
                hint="of ingested events"
                tone={dlqTone}
            />
        </div>
    );
}
