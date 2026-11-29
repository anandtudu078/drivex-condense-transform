import { describe, expect, it } from 'vitest';
import {
  LANGUAGES,
  isLanguage,
  languageMeta,
  matchesVoiceIntent,
  phrasesFor,
  speechLang,
  vocabularyFor,
  type Language,
} from './i18n';

const NATIVE_SCRIPT: Partial<Record<Language, RegExp>> = {
  hi: /[\u0900-\u097F]/,
  ta: /[\u0B80-\u0BFF]/,
  te: /[\u0C00-\u0C7F]/,
  pa: /[\u0A00-\u0A7F]/,
};

describe('language catalogue', () => {
  it('offers every requested language with a speech tag', () => {
    expect(LANGUAGES.map((entry) => entry.id)).toEqual([
      'en',
      'hi',
      'hinglish',
      'ta',
      'te',
      'pa',
    ]);
    for (const entry of LANGUAGES) {
      expect(entry.speechLang).toMatch(/^[a-z]{2}-IN$/);
      expect(entry.native.length).toBeGreaterThan(0);
    }
  });

  it('maps Hinglish onto the Hindi speech engine', () => {
    expect(speechLang('hinglish')).toBe('hi-IN');
    expect(speechLang('ta')).toBe('ta-IN');
  });

  it('rejects unknown stored values', () => {
    expect(isLanguage('hi')).toBe(true);
    expect(isLanguage('fr')).toBe(false);
    expect(isLanguage(null)).toBe(false);
    expect(languageMeta('pa').native).toBe('ਪੰਜਾਬੀ');
  });
});

describe('spoken phrases', () => {
  it('reads a high-risk pinch out in the selected language', () => {
    for (const { id } of LANGUAGES) {
      const sentence = phrasesFor(id).highRisk('DL01AB1234', 78, 'Harsh braking.');
      expect(sentence).toContain('DL01AB1234');
      expect(sentence).toContain('78');
      if (NATIVE_SCRIPT[id]) expect(sentence).toMatch(NATIVE_SCRIPT[id]!);
    }
  });

  it('speaks vehicle status with score, risk and intervention', () => {
    const hinglish = phrasesFor('hinglish').vehicleStatus(
      'DL01AB1234',
      72,
      64,
      'HIGH',
      'RISING',
      'Slow down',
    );
    expect(hinglish).toContain('Safety score 64 out of 100');
    expect(hinglish).toContain('Active intervention: Slow down');

    const hindi = phrasesFor('hi').vehicleStatus(
      'DL01AB1234',
      72,
      64,
      'HIGH',
      'STABLE',
      null,
    );
    expect(hindi).toMatch(/[\u0900-\u097F]/);
    expect(hindi).toContain('कोई हस्तक्षेप सक्रिय नहीं है');
  });

  it('summarises the fleet and localises plural-free counts', () => {
    expect(phrasesFor('en').highRiskList(1, ['DL01'])).toBe('1 high risk vehicle: DL01.');
    expect(phrasesFor('ta').noHighRisk).toMatch(/[\u0B80-\u0BFF]/);
    expect(phrasesFor('te').showAll(12)).toContain('12');
  });
});

describe('voice command vocabulary', () => {
  it('understands English intent in every language', () => {
    for (const { id } of LANGUAGES) {
      expect(matchesVoiceIntent('show high risk', id, 'highRisk')).toBe(true);
      expect(matchesVoiceIntent('show all', id, 'showAll')).toBe(true);
    }
  });

  it('understands native-script commands', () => {
    expect(matchesVoiceIntent('हाई रिस्क दिखाओ', 'hi', 'highRisk')).toBe(true);
    expect(matchesVoiceIntent('सभी दिखाओ', 'hi', 'showAll')).toBe(true);
    expect(matchesVoiceIntent('எல்லா வாகனங்கள்', 'ta', 'showAll')).toBe(true);
    expect(matchesVoiceIntent('అన్ని చూపించు', 'te', 'showAll')).toBe(true);
    expect(matchesVoiceIntent('ਸਾਰੇ ਦਿਖਾਓ', 'pa', 'showAll')).toBe(true);
    expect(matchesVoiceIntent('फ्लीट स्थिति', 'hi', 'acknowledge')).toBe(false);
  });

  it('acknowledges in each language', () => {
    for (const { id } of LANGUAGES) {
      const words = vocabularyFor(id).acknowledge;
      expect(words.length).toBeGreaterThan(0);
    }
    expect(vocabularyFor('hi').acknowledge).toContain('स्वीकार');
    expect(vocabularyFor('ta').acknowledge).toContain('ஏற்றுக்கொள்');
  });
});
