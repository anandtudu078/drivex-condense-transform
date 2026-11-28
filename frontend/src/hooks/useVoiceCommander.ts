/**
 * Native Voice Commander: Web Speech recognition for commands plus speech
 * synthesis for dispatcher feedback. No third-party voice service.
 *
 * Commands:
 *   "Show high risk" / "High risk vehicles"  → filter + spoken IDs
 *   "Show all" / "Reset"                     → clear filter + selection
 *   "Status of <vehicle_id>" / "Check <plate>" → inspect + spoken status
 *   "Fleet status" / "Alerts"                → spoken fleet summary
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RiskFilter } from '../lib/fleet';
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

    const [listening, setListening] = useState(false);
    const [transcript, setTranscript] = useState('');
    const [interim, setInterim] = useState('');
    const [response, setResponse] = useState('');

    const speak = useCallback((text: string) => {
        setResponse(text);
        if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = 'en-IN';
        utterance.rate = 1.02;
        window.speechSynthesis.speak(utterance);
    }, []);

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
                        ? ` Active intervention: ${dispatch.directive}`
                        : ' No intervention active.';
                return (
                    `${v.vehicle_id}. Speed ${Math.round(v.speed_kmh)} kilometres per hour. ` +
                    `Safety score ${Math.round(v.safety_score)} out of 100. ` +
                    `${String(v.risk_level).toLowerCase()} risk, trend ${String(v.risk_trend ?? 'STABLE').toLowerCase()}.` +
                    intervention
                );
            };

            if (/(high[\s-]?risk|show high|high risk vehicles)/.test(text)) {
                current.onRiskFilter('HIGH');
                const high = current.vehicles.filter((v) => v.risk_level === 'HIGH');
                speak(
                    high.length
                        ? `${high.length} high risk vehicle${high.length === 1 ? '' : 's'}: ${high
                              .slice(0, 6)
                              .map((v) => v.vehicle_id)
                              .join(', ')}.`
                        : 'No high risk vehicles right now.',
                );
                return;
            }

            if (/(show all|reset|clear filter|all vehicles)/.test(text)) {
                current.onRiskFilter('ALL');
                current.onClear();
                speak(`Showing all ${current.vehicles.length} vehicles.`);
                return;
            }

            if (vehicle && /(status|check|inspect|details|report)/.test(text)) {
                current.onSelect(vehicle.vehicle_id);
                speak(describe(vehicle));
                return;
            }

            if (/(fleet status|fleet|alerts|summary|status)/.test(text)) {
                const high = current.vehicles.filter((v) => v.risk_level === 'HIGH').length;
                const average = current.vehicles.length
                    ? Math.round(
                          current.vehicles.reduce((sum, v) => sum + v.safety_score, 0) /
                              current.vehicles.length,
                      )
                    : 0;
                speak(
                    `${current.vehicles.length} active vehicles. ${high} high risk. ` +
                        `${current.alerts.length} recent alerts. ${current.dlq.length} quarantined packets. ` +
                        `Average fleet health ${average} out of 100.`,
                );
                return;
            }

            if (vehicle) {
                current.onSelect(vehicle.vehicle_id);
                speak(describe(vehicle));
                return;
            }

            speak(
                'Command not recognised. Try show high risk, status of a vehicle, fleet status, or show all.',
            );
        },
        [speak],
    );

    useEffect(() => {
        if (!Ctor) return;
        const recognition = new Ctor();
        recognition.lang = 'en-IN';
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
                setResponse('Microphone access was blocked. Allow it in the browser to use voice commands.');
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
    }, [Ctor, handleCommand]);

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
