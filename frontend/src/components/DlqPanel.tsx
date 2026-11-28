import { useMemo, useState } from 'react';
import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';
import { groupDlq } from '../lib/fleet';
import { formatRelative, truncate } from '../lib/format';
import type { DlqRecord } from '../lib/types';

export interface DlqPanelProps {
    entries: DlqRecord[];
    now?: number;
}

/**
 * Dead-letter view: entries collapsed by failure reason (via `groupDlq`) so
 * repeated failure modes take one row. Raw payloads are shown verbatim and
 * never parsed — they are malformed by definition.
 */
export function DlqPanel({ entries, now }: DlqPanelProps) {
    const groups = useMemo(() => groupDlq(entries), [entries]);
    const [open, setOpen] = useState<string | null>(null);

    if (groups.length === 0) {
        return (
            <EmptyState
                icon="shield"
                title="Dead-letter queue is empty"
                hint="No malformed telemetry has been routed to the DLQ. Every inbound record passed schema validation."
            />
        );
    }

    return (
        <div role="list" aria-label="Dead-letter entries">
            {groups.map((g) => {
                const isOpen = open === g.reason;
                return (
                    <div className="dlq-row" key={g.reason} role="listitem">
                        <button
                            type="button"
                            className="dlq-row__head"
                            aria-expanded={isOpen}
                            onClick={() => setOpen(isOpen ? null : g.reason)}
                        >
                            <Badge tone="danger">{g.count}×</Badge>
                            <span className="dlq-row__reason" title={g.reason}>
                                {g.reason}
                            </span>
                            <time className="feed__time" dateTime={new Date(g.latest.ingest_ts_ms).toISOString()}>
                                {formatRelative(g.latest.ingest_ts_ms, now)}
                            </time>
                            <Icon
                                name="chevron"
                                size={13}
                                className="dlq-row__chevron"
                                style={{ transform: isOpen ? 'rotate(90deg)' : undefined }}
                            />
                        </button>
                        {isOpen && (
                            <pre className="dlq-row__payload">{truncate(g.latest.raw_payload, 1200)}</pre>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
