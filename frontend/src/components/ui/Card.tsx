import type { ReactNode } from 'react';

export interface CardProps {
    title?: ReactNode;
    icon?: ReactNode;
    actions?: ReactNode;
    children: ReactNode;
    className?: string;
    /** Removes body padding, for full-bleed content such as tables. */
    flush?: boolean;
}

/** Bordered surface with an optional header. */
export function Card({ title, icon, actions, children, className, flush }: CardProps) {
    return (
        <section className={className ? `card ${className}` : 'card'}>
            {(title || actions) && (
                <header className="card__head">
                    {icon && <span className="card__icon">{icon}</span>}
                    {title && <h3 className="card__title">{title}</h3>}
                    {actions && <div className="card__actions">{actions}</div>}
                </header>
            )}
            <div className={flush ? 'card__body card__body--flush' : 'card__body'}>{children}</div>
        </section>
    );
}
