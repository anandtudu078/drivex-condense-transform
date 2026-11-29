/**
 * In-cab audio: a Web Audio two-tone chime plus native speech synthesis.
 * Both are best-effort — browsers may block audio until the first gesture,
 * and the UI keeps working without them.
 */

let context: AudioContext | null = null;

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const scoped = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scoped.AudioContext ?? scoped.webkitAudioContext ?? null;
}

export function primeAudio(): AudioContext | null {
  const Ctor = audioContextCtor();
  if (!Ctor) return null;
  try {
    context ??= new Ctor();
    if (context.state === 'suspended') void context.resume().catch(() => undefined);
    return context;
  } catch {
    return null;
  }
}

/** Two rising tones; call from a user gesture the first time. */
export function playChime(): void {
  const ctx = primeAudio();
  if (!ctx) return;
  try {
    const start = ctx.currentTime;
    [880, 1174.7].forEach((frequency, index) => {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = start + index * 0.18;
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, at);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.22, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
      oscillator.connect(gain).connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.34);
    });
  } catch {
    /* audio graph unavailable */
  }
}

import { speechLang, type Language } from './i18n';

/** Pick a system voice whose language matches the requested tag when possible. */
function voiceFor(tag: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices?.() ?? [];
  const wanted = tag.toLowerCase();
  const base = wanted.split('-')[0];
  return (
    voices.find((voice) => voice.lang?.replace('_', '-').toLowerCase() === wanted) ??
    voices.find((voice) => voice.lang?.toLowerCase().startsWith(base)) ??
    null
  );
}

/**
 * Speak text in the selected language. Falls back to the closest available
 * system voice; the browser may still read the text with a default voice when
 * the language pack is not installed.
 */
export function speakText(text: string, language: Language = 'en'): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = speechLang(language);
    const voice = voiceFor(utterance.lang);
    if (voice) utterance.voice = voice;
    utterance.rate = language === 'en' ? 1.02 : 0.98;
    utterance.pitch = 1;
    window.speechSynthesis.speak(utterance);
  } catch {
    /* speech synthesis blocked */
  }
}
