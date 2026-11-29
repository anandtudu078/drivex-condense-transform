/**
 * Spoken-language preference, persisted to localStorage. Voice synthesised by
 * the co-pilot and recognised by the commander both follow this setting.
 */

import { useCallback, useEffect, useState } from 'react';
import {
  LANGUAGES,
  isLanguage,
  languageMeta,
  type Language,
  type LanguageMeta,
} from '../lib/i18n';

const STORAGE_KEY = 'drivex.language';

/** Browser default is English; a stored choice always wins. */
function readStored(): Language {
  if (typeof window === 'undefined') return 'en';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (isLanguage(raw)) return raw;
    const browser = window.navigator.language?.toLowerCase() ?? '';
    const match = LANGUAGES.find(
      (entry) => browser === entry.speechLang.toLowerCase(),
    );
    if (match) return match.id;
    if (browser.startsWith('hi')) return 'hi';
  } catch {
    /* storage unavailable (private mode) — fall through to English */
  }
  return 'en';
}

export interface UseLanguageResult {
  language: Language;
  meta: LanguageMeta;
  setLanguage: (next: Language) => void;
}

export function useLanguage(): UseLanguageResult {
  const [language, setLanguageState] = useState<Language>(readStored);
  const meta = languageMeta(language);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = meta.htmlLang;
    }
  }, [meta.htmlLang]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* storage unavailable — session-only preference */
    }
  }, []);

  return { language, meta, setLanguage };
}

export { STORAGE_KEY as LANGUAGE_STORAGE_KEY };
