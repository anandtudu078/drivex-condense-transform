import { useState } from 'react';
import type { AlertRecord, DlqRecord } from '../lib/types';
import { AlertsFeed } from './AlertsFeed';
import { DlqPanel } from './DlqPanel';
import { Icon } from './ui/Icon';

export interface LiveAlertsPanelProps {
    alerts: AlertRecord[];
    dlq: DlqRecord[];
    onSelect: (vehicleId: string) => void;
    now: number;
}

/** Combined alert feed and quarantine view, mirroring the map's right rail. */
export function LiveAlertsPanel({ alerts, dlq, onSelect, now }: LiveAlertsPanelProps) {
    const [tab, setTab] = useState<'alerts' | 'quarantine'>('alerts');

    return (
        <section className="card alerts-card" aria-label="Live alerts and quarantined packets">
            <header className="card__head">
                <span className="card__icon">
                    <Icon name="alert" size={14} />
                </span>
                <h3 className="card__title">Live alerts &amp; quarantined packets</h3>
                <div className="seg seg--sm" role="group" aria-label="Alert view">
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={tab === 'alerts'}
                        onClick={() => setTab('alerts')}
                    >
                        Alerts <span className="seg__count">{alerts.length}</span>
                    </button>
                    <button
                        type="button"
                        className="seg__btn"
                        aria-pressed={tab === 'quarantine'}
                        onClick={() => setTab('quarantine')}
                    >
                        Quarantine <span className="seg__count">{dlq.length}</span>
                    </button>
                </div>
            </header>

            <div className="alerts-card__body scroll-y">
                {tab === 'alerts' ? (
                    <AlertsFeed alerts={alerts} onSelect={onSelect} now={now} />
                ) : (
                    <DlqPanel entries={dlq} now={now} />
                )}
            </div>
        </section>
    );
}
