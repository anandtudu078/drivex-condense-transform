/**
 * Native Voice Commander: Web Speech recognition for commands plus speech
 * synthesis for dispatcher feedback. No third-party voice service.
 *
 * The spoken language follows the operator's language setting; commands are
 * understood in English, Hindi, Hinglish, Tamil, Telugu and Punjabi.
 *
 * Commands:
 *   "Show high risk" / "High risk vehicles"  → filter + spoken IDs
 *   "Show all" / "Reset"                     → clear filter + selection
 *   "Status of <vehicle_id>" / "Check <plate>" → inspect + spoken status
 *   "Fleet status" / "Alerts"                → spoken fleet summary
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { speakText } from '../lib/audio';
import type { RiskFilter } from '../lib/fleet';
import {
    matchesVoiceIntent,
    phrasesFor,
    speechLang,
    type Language,
} from '../lib/i18n';
import type {
    AlertRecord,
    DlqRecord,
    StreamStats,
    VehicleRecord,
} from '../lib/types';

interface SpeechAlternative {
    transcript: string;
}

interface SpeechResult {
    isFinal: boolean;
    0: SpeechAlternative;
}

interface SpeechResultList {
    length: number;
    [index: number]: SpeechResult;
}

interface SpeechResultEvent {
    resultIndex: number;
    results: SpeechResultList;
}

interface SpeechRecognitionLike {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onresult: ((event: SpeechResultEvent) => void) | null;
    onend: (() => void) | null;
    onerror: ((event: { error?: string }) => void) | null;
    start: () => void;
    stop: () => void;
    abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): SpeechRecognitionCtor | null {
    if (typeof window === 'undefined') return null;
    const scoped = window as unknown as {
        SpeechRecognition?: SpeechRecognitionCtor;
        webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    return scoped.SpeechRecognition ?? scoped.webkitSpeechRecognition ?? null;
}

export interface VoiceCommanderOptions {
    vehicles: VehicleRecord[];
    alerts: AlertRecord[];
    dlq: DlqRecord[];
    stats: StreamStats;
    language: Language;
    onRiskFilter: (risk: RiskFilter) => void;
    onSelect: (vehicleId: string) => void;
    onClear: () => void;
}

export interface VoiceCommander {
    supported: boolean;
    listening: boolean;
    transcript: string;
    interim: string;
    response: string;
    start: () => void;
    stop: () => void;
}

function compact(value: string): string {
    return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function useVoiceCommander(options: VoiceCommanderOptions): VoiceCommander {
    const Ctor = useMemo(recognitionCtor, []);
    const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
    const optionsRef = useRef(options);
    optionsRef.current = options;

    const { language } = options;
    const phrases = useMemo(() => phrasesFor(language), [language]);

    const [listening, setListening] = useState(false);
    const [transcript, setTranscript] = useState('');
    const [interim, setInterim] = useState('');
    const [response, setResponse] = useState('');

    const speak = useCallback(
        (text: string) => {
            setResponse(text);
            speakText(text, language);
        },
        [language],
    );

    const handleCommand = useCallback(
        (raw: string) => {
            const current = optionsRef.current;
            const text = raw.toLowerCase().trim();
            if (!text) return;

            const plate = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
            const vehicle = current.vehicles.find(
                (v) => plate.includes(compact(v.vehicle_id)),
            );

            const describe = (v: VehicleRecord) => {
                const dispatch = v.dispatch;
                const intervention =
                    dispatch && dispatch.priority !== 'NONE' && dispatch.directive
                        ? dispatch.directive
                        : null;
                return phrases.vehicleStatus(
                    v.vehicle_id,
                    Math.round(v.speed_kmh),
                    Math.round(v.safety_score),
                    (v.risk_level === 'HIGH' || v.risk_level === 'LOW'
                        ? v.risk_level
                        : 'MEDIUM') as 'HIGH' | 'MEDIUM' | 'LOW',
                    (v.risk_trend ?? 'STABLE') as 'RISING' | 'RECOVERING' | 'STABLE',
                    intervention,
                );
            };

            if (matchesVoiceIntent(text, language, 'highRisk')) {
                current.onRiskFilter('HIGH');
                const high = current.vehicles.filter((v) => v.risk_level === 'HIGH');
                speak(
                    high.length
                        ? phrases.highRiskList(
                              high.length,
                              high.slice(0, 6).map((v) => v.vehicle_id),
                          )
                        : phrases.noHighRisk,
                );
                return;
            }

            if (matchesVoiceIntent(text, language, 'showAll')) {
                current.onRiskFilter('ALL');
                current.onClear();
                speak(phrases.showAll(current.vehicles.length));
                return;
            }

            if (vehicle && matchesVoiceIntent(text, language, 'vehicle')) {
                current.onSelect(vehicle.vehicle_id);
                speak(describe(vehicle));
                return;
            }

            if (matchesVoiceIntent(text, language, 'fleet')) {
                const high = current.vehicles.filter((v) => v.risk_level === 'HIGH').length;
                const average = current.vehicles.length
                    ? Math.round(
                          current.vehicles.reduce((sum, v) => sum + v.safety_score, 0) /
                              current.vehicles.length,
                      )
                    : 0;
                speak(
                    phrases.fleetSummary(
                        current.vehicles.length,
                        high,
                        current.alerts.length,
                        current.dlq.length,
                        average,
                    ),
                );
                return;
            }

            if (vehicle) {
                current.onSelect(vehicle.vehicle_id);
                speak(describe(vehicle));
                return;
            }

            speak(phrases.notRecognised);
        },
        [language, phrases, speak],
    );

    useEffect(() => {
        if (!Ctor) return;
        const recognition = new Ctor();
        recognition.lang = speechLang(language);
        recognition.continuous = false;
        recognition.interimResults = true;

        recognition.onresult = (event) => {
            let finalText = '';
            let draft = '';
            for (let i = event.resultIndex; i < event.results.length; i += 1) {
                const result = event.results[i];
                if (result.isFinal) finalText += result[0].transcript;
                else draft += result[0].transcript;
            }
            if (draft) setInterim(draft);
            if (finalText.trim()) {
                setTranscript(finalText.trim());
                setInterim('');
                handleCommand(finalText.trim());
            }
        };
        recognition.onend = () => {
            setListening(false);
            setInterim('');
        };
        recognition.onerror = (event) => {
            setListening(false);
            setInterim('');
            if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
                setResponse(phrases.micBlocked);
            }
        };

        recognitionRef.current = recognition;
        return () => {
            recognition.onresult = null;
            recognition.onend = null;
            recognition.onerror = null;
            try {
                recognition.abort();
            } catch {
                /* already stopped */
            }
            recognitionRef.current = null;
        };
    }, [Ctor, handleCommand, language, phrases]);

    useEffect(() => {
        return () => {
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
            }
        };
    }, []);

    const start = useCallback(() => {
        const recognition = recognitionRef.current;
        if (!recognition || listening) return;
        setTranscript('');
        setInterim('');
        try {
            recognition.start();
            setListening(true);
        } catch {
            /* recognition already running */
        }
    }, [listening]);

    const stop = useCallback(() => {
        try {
            recognitionRef.current?.stop();
        } catch {
            /* already stopped */
        }
        setListening(false);
    }, []);

    return {
        supported: Boolean(Ctor),
        listening,
        transcript,
        interim,
        response,
        start,
        stop,
    };
}
