import type { ReactNode } from 'react';

export interface CardProps {
    title?: ReactNode;
    actions?: ReactNode;
    children: ReactNode;
    className?: string;
}

/** Bordered surface with an optional header. */
export function Card({ title, actions, children, className }: CardProps) {
    return (
        <section className={className ? `card ${className}` : 'card'}>
            {(title || actions) && (
                <header className="card__head">
                    {title && <h3 className="card__title">{title}</h3>}
                    {actions && <div className="card__actions" style={{ marginLeft: 'auto' }}>{actions}</div>}
                </header>
            )}
            <div className="card__body">{children}</div>
        </section>
    );
}
