import type { RefObject } from 'react';
import type { ResolvedTheme } from '../hooks/useTheme';
import { LANGUAGES, type Language } from '../lib/i18n';
import { Icon } from './ui/Icon';

export type WorkspaceRole = 'manager' | 'driver';

export interface AppHeaderProps {
    query: string;
    onQueryChange: (query: string) => void;
    onSubmitSearch: () => void;
    searchRef: RefObject<HTMLInputElement>;
    theme: ResolvedTheme;
    onToggleTheme: () => void;
    status: React.ReactNode;
    role: WorkspaceRole;
    onRoleChange: (role: WorkspaceRole) => void;
    /** Spoken language for voice commands and in-cab audio. */
    language: Language;
    onLanguageChange: (language: Language) => void;
}

/** Top bar: bracketed brand, global vehicle search, live pill, theme toggle. */
export function AppHeader({
    query,
    onQueryChange,
    onSubmitSearch,
    searchRef,
    theme,
    onToggleTheme,
    status,
    role,
    onRoleChange,
    language,
    onLanguageChange,
}: AppHeaderProps) {
    return (
        <header className="app-header">
            <div className="brand">
                <span className="brand__bracket" aria-hidden="true">[</span>
                <span className="brand__mark" aria-hidden="true">
                    <Icon name="pulse" size={15} strokeWidth={2.2} />
                </span>
                <span className="brand__name">DriveX</span>
                <span className="brand__bracket" aria-hidden="true">]</span>
            </div>

            <div className="ask">
                <Icon name="search" size={15} className="ask__icon" />
                <input
                    ref={searchRef}
                    className="ask__input"
                    type="search"
                    value={query}
                    aria-label="Search vehicles, corridors, weather or events"
                    placeholder="Ask DriveX…"
                    onChange={(e) => onQueryChange(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') onSubmitSearch();
                    }}
                />
                <kbd className="ask__kbd" aria-hidden="true">/</kbd>
            </div>

            <div className="role-switch" role="group" aria-label="Workspace">
                <button
                    type="button"
                    className="role-switch__btn"
                    aria-pressed={role === 'manager'}
                    onClick={() => onRoleChange('manager')}
                >
                    <Icon name="activity" size={13} />
                    Manager Hub
                </button>
                <button
                    type="button"
                    className="role-switch__btn role-switch__btn--driver"
                    aria-pressed={role === 'driver'}
                    onClick={() => onRoleChange('driver')}
                >
                    <Icon name="vehicle" size={13} />
                    Driver Co-Pilot
                </button>
            </div>

            <div className="header__right">
                {status}
                <label className="lang-select">
                    <span className="lang-select__icon" aria-hidden="true">
                        <Icon name="globe" size={15} />
                    </span>
                    <select
                        className="lang-select__input"
                        value={language}
                        aria-label="Voice language"
                        title="Language spoken by the co-pilot and voice commands"
                        onChange={(event) =>
                            onLanguageChange(event.target.value as Language)
                        }
                    >
                        {LANGUAGES.map((entry) => (
                            <option key={entry.id} value={entry.id}>
                                {entry.native}
                            </option>
                        ))}
                    </select>
                </label>
                <button
                    type="button"
                    className="btn btn--ghost btn--icon"
                    onClick={onToggleTheme}
                    aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                    title="Toggle theme"
                >
                    <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
                </button>
            </div>
        </header>
    );
}
