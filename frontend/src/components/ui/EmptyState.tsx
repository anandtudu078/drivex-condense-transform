export interface EmptyStateProps {
    title: string;
    hint?: string;
}

/** Neutral placeholder shown when a panel has no data yet. */
export function EmptyState({ title, hint }: EmptyStateProps) {
    return (
        <div className="empty" role="status">
            <svg
                className="empty__icon"
                width="28"
                height="28"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                aria-hidden="true"
            >
                <path d="M3 7h18M3 12h18M3 17h10" strokeLinecap="round" />
            </svg>
            <p className="empty__title">{title}</p>
            {hint && <p className="empty__hint">{hint}</p>}
        </div>
    );
}
