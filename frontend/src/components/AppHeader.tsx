import type { ResolvedTheme } from '../hooks/useTheme';

export type TabKey = 'fleet' | 'alerts' | 'dlq';

export interface AppHeaderProps {
    tab: TabKey;
    onTab: (tab: TabKey) => void;
    counts: { fleet: number; alerts: number; dlq: number };
    theme: ResolvedTheme;
    onToggleTheme: () => void;
    status: React.ReactNode;
}

const TABS: Array<{ key: TabKey; label: string; hint: string }> = [
    { key: 'fleet', label: 'Fleet', hint: 'f' },
    { key: 'alerts', label: 'Alerts', hint: 'a' },
    { key: 'dlq', label: 'Dead-letter', hint: 'd' },
];

/** Sticky top bar: brand, tab switcher, live status and theme toggle. */
export function AppHeader({
    tab,
    onTab,
    counts,
    theme,
    onToggleTheme,
    status,
}: AppHeaderProps) {
    return (
        <header className="app-header">
            <div className="brand">
                <span className="brand__dot" aria-hidden="true" />
                <span>DriveX</span>
                <span className="brand__sub">Fleet Control</span>
            </div>

            <nav className="tabs" role="tablist" aria-label="Dashboard sections">
                {TABS.map((t) => (
                    <button
                        key={t.key}
                        type="button"
                        role="tab"
                        className="tabs__btn"
                        aria-selected={tab === t.key}
                        title={`${t.label} (${t.hint})`}
                        onClick={() => onTab(t.key)}
                    >
                        {t.label}
                        {counts[t.key] > 0 && <span className="tabs__count">{counts[t.key]}</span>}
                    </button>
                ))}
            </nav>

            <div className="header__spacer" />

            {status}

            <button
                type="button"
                className="btn btn--ghost btn--icon"
                onClick={onToggleTheme}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                title="Toggle theme"
            >
                {theme === 'dark' ? '☀' : '☾'}
            </button>
        </header>
    );
}
