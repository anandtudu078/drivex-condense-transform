import { Icon, type IconName } from './Icon';

export interface EmptyStateProps {
    title: string;
    hint?: string;
    icon?: IconName;
}

/** Neutral placeholder shown when a panel has no data yet. */
export function EmptyState({ title, hint, icon = 'inbox' }: EmptyStateProps) {
    return (
        <div className="empty" role="status">
            <span className="empty__icon">
                <Icon name={icon} size={20} />
            </span>
            <p className="empty__title">{title}</p>
            {hint && <p className="empty__hint">{hint}</p>}
        </div>
    );
}
