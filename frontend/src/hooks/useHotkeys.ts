/**
 * Global keyboard shortcuts. Kept deliberately small:
 *   /        focus the fleet search input
 *   Escape   clear the search / close the detail panel
 *   a        jump to the Alerts tab
 *   d        jump to the Dead-letter tab
 *   f        jump to the Fleet tab
 *
 * Shortcuts are ignored while the user is typing in an input so they never
 * hijack normal text entry.
 */

import { useEffect } from 'react';

export interface HotkeyHandlers {
  onFocusSearch: () => void;
  onEscape: () => void;
  onTab: (tab: 'fleet' | 'alerts' | 'dlq') => void;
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

      switch (event.key) {
        case '/':
          event.preventDefault();
          handlers.onFocusSearch();
          break;
        case 'a':
        case 'A':
          handlers.onTab('alerts');
          break;
        case 'd':
        case 'D':
          handlers.onTab('dlq');
          break;
        case 'f':
        case 'F':
          handlers.onTab('fleet');
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}
