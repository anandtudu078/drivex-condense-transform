/**
 * Global keyboard shortcuts:
 *   /        focus the vehicle search
 *   Escape   clear the search
 *
 * Shortcuts are ignored while typing in an input so they never hijack normal
 * text entry.
 */

import { useEffect } from 'react';

export interface HotkeyHandlers {
    onFocusSearch: () => void;
    onEscape: () => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function useHotkeys(handlers: HotkeyHandlers): void {
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.metaKey || event.ctrlKey || event.altKey) return;

            if (event.key === 'Escape') {
                handlers.onEscape();
                return;
            }
            if (isTypingTarget(event.target)) return;

            if (event.key === '/') {
                event.preventDefault();
                handlers.onFocusSearch();
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [handlers]);
}
