import type { ReactNode } from 'react';

export type Tone = 'ok' | 'warn' | 'danger' | 'neutral';

export interface BadgeProps {
    tone?: Tone;
    children: ReactNode;
    title?: string;
}

/** Small pill used for risk levels, severities and event types. */
export function Badge({ tone = 'neutral', children, title }: BadgeProps) {
    return (
        <span className={`badge badge--${tone}`} title={title}>
            {children}
        </span>
    );
}
