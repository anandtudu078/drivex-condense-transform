import { useCallback, useEffect, useRef, useState } from 'react';
import { playChime, primeAudio, speakText } from '../lib/audio';
import {
    breakMinutesRemaining,
    breakOverdueMinutes,
    hasDriveDuration,
    safeSpeedLimit,
} from '../lib/driver';
import { formatSpeed, formatDuration, riskTone, titleCase } from '../lib/format';
import { phrasesFor, speechLang, vocabularyFor, type Language } from '../lib/i18n';
import type { DriverAction, RiskTrend, VehicleRecord } from '../lib/types';
import { Badge } from './ui/Badge';
import { EmptyState } from './ui/EmptyState';
import { Icon } from './ui/Icon';

/* ------------------------- native speech recognition ------------------------ */

interface SpeechAlternative {
    transcript: string;
}

interface SpeechResult {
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

const TREND_TONE: Record<RiskTrend, string> = {
    RISING: 'danger',
    RECOVERING: 'ok',
    STABLE: 'neutral',
};

const TREND_LABEL: Record<RiskTrend, string> = {
    RISING: 'Risk rising',
    RECOVERING: 'Recovering',
    STABLE: 'Stable',
};

type AckState = 'idle' | 'sending' | 'sent' | 'error';

export interface DriverCopilotProps {
    vehicles: VehicleRecord[];
    vehicle: VehicleRecord | null;
    onSelect: (vehicleId: string) => void;
    onIntervene: (
        vehicleId: string,
        directive: string,
        action?: string,
    ) => Promise<DriverAction>;
    lastAck: DriverAction | null;
    /** Spoken language for pinches, acknowledgements and voice input. */
    language: Language;
}

/** In-cab HUD: glanceable speed, safety and fatigue with hands-free audio. */
export function DriverCopilot({
    vehicles,
    vehicle,
    onSelect,
    onIntervene,
    lastAck,
    language,
}: DriverCopilotProps) {
    const phrases = phrasesFor(language);
    const [btReady, setBtReady] = useState(true);
    const [ackState, setAckState] = useState<AckState>('idle');
    const [ackError, setAckError] = useState<string | null>(null);
    const [voiceNote, setVoiceNote] = useState('');
    const [listening, setListening] = useState(false);
    const [audioNote, setAudioNote] = useState('');

    const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
    const acknowledgeRef = useRef<() => void>(() => undefined);
    const prevRiskRef = useRef<string | null>(null);
    const prevVehicleRef = useRef<string | null>(null);
    const seenAckRef = useRef<string | null>(null);
    const Ctor = useRef(recognitionCtor()).current;

    const acknowledge = useCallback(async () => {
        if (!vehicle) return;
        setAckState('sending');
        setAckError(null);
        try {
            await onIntervene(
                vehicle.vehicle_id,
                'Driver acknowledged and reducing speed',
                'DRIVER_ACKNOWLEDGED',
            );
            setAckState('sent');
            setVoiceNote(phrases.compliancePosted);
            if (btReady) speakText(phrases.acknowledged, language);
        } catch (err) {
            setAckState('error');
            setAckError(err instanceof Error ? err.message : 'Could not post compliance');
        }
    }, [vehicle, onIntervene, btReady, phrases, language]);

    acknowledgeRef.current = () => {
        void acknowledge();
    };

    // One-shot voice acknowledgment: "acknowledged" / "acknowledge".
    useEffect(() => {
        if (!Ctor) return;
        const recognition = new Ctor();
        recognition.lang = speechLang(language);
        recognition.continuous = false;
        recognition.interimResults = false;
        recognition.onresult = (event) => {
            let transcript = '';
            for (let i = event.resultIndex; i < event.results.length; i += 1) {
                transcript += event.results[i][0]?.transcript ?? '';
            }
            const text = transcript.trim();
            const ackWords = vocabularyFor(language).acknowledge;
            if (ackWords.some((word) => text.toLowerCase().includes(word))) {
                acknowledgeRef.current();
            } else if (text) {
                setVoiceNote(phrasesFor(language).heard(text));
            }
        };
        recognition.onend = () => setListening(false);
        recognition.onerror = (event) => {
            setListening(false);
            setVoiceNote(
                event.error === 'not-allowed'
                    ? phrasesFor(language).micBlocked
                    : phrasesFor(language).voiceUnavailable,
            );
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
    }, [Ctor, language]);

    // Zero-touch audio pinch when the selected vehicle turns HIGH risk.
    useEffect(() => {
        if (!vehicle) {
            prevVehicleRef.current = null;
            prevRiskRef.current = null;
            return;
        }
        if (prevVehicleRef.current !== vehicle.vehicle_id) {
            prevVehicleRef.current = vehicle.vehicle_id;
            prevRiskRef.current = null;
            setAckState('idle');
            setAckError(null);
            setVoiceNote('');
        }
        if (vehicle.risk_level === 'HIGH' && prevRiskRef.current !== 'HIGH') {
            if (btReady) {
                playChime();
                const reason = vehicle.score_reasons?.[0] ?? 'Unsafe driving detected.';
                speakText(
                    phrases.highRisk(
                        vehicle.vehicle_id,
                        Math.round(vehicle.speed_kmh),
                        reason,
                    ),
                    language,
                );
            }
        }
        prevRiskRef.current = vehicle.risk_level;
    }, [vehicle, btReady, phrases, language]);

    // A new dispatch command for this vehicle also triggers the pinch.
    useEffect(() => {
        if (!lastAck || !vehicle || lastAck.vehicle_id !== vehicle.vehicle_id) return;
        if (seenAckRef.current === lastAck.id) return;
        seenAckRef.current = lastAck.id;
        const kind = String(lastAck.action ?? lastAck.kind ?? '').toUpperCase();
        if (kind === 'DRIVER_ACKNOWLEDGED') return;
        setAckState('idle');
        if (btReady) {
            playChime();
            speakText(
                phrases.dispatch(
                    vehicle.vehicle_id,
                    lastAck.directive ?? lastAck.message,
                ),
                language,
            );
        }
    }, [lastAck, vehicle, btReady, phrases, language]);

    const handleTestVoice = () => {
        primeAudio();
        playChime();
        speakText(phrases.audioCheck, language);
        setAudioNote(phrases.testSent);
        setBtReady(true);
    };

    const startVoice = () => {
        if (!recognitionRef.current || listening) return;
        setVoiceNote(phrases.listening);
        try {
            recognitionRef.current.start();
            setListening(true);
        } catch {
            setVoiceNote('Voice acknowledgment is already listening.');
        }
    };

    if (!vehicle) {
        return (
            <section className="copilot" aria-label="Driver co-pilot">
                <div className="card">
                    <div className="card__body">
                        <EmptyState
                            icon="vehicle"
                            title="Waiting for a vehicle"
                            hint="The co-pilot binds to the selected vehicle. Pick one from the fleet or wait for the first telemetry frame."
                        />
                    </div>
                </div>
            </section>
        );
    }

    const vehicleType = vehicle.vehicle_type.toUpperCase();
    const limit = safeSpeedLimit(vehicle.vehicle_type, vehicle.weather);
    const overLimit = vehicle.speed_kmh > limit;
    const tone = riskTone(vehicle.risk_level);
    const trend = (vehicle.risk_trend ?? 'STABLE') as RiskTrend;
    const driveMinutes = hasDriveDuration(vehicle.drive_duration_mins)
        ? vehicle.drive_duration_mins
        : null;
    const remaining = driveMinutes === null ? 0 : breakMinutesRemaining(driveMinutes);
    const overdue = driveMinutes === null ? 0 : breakOverdueMinutes(driveMinutes);
    const fatigueProgress =
        driveMinutes === null ? 0 : Math.min(100, (driveMinutes / 120) * 100);

    const activeDispatch =
        lastAck &&
        lastAck.vehicle_id === vehicle.vehicle_id &&
        String(lastAck.action ?? lastAck.kind ?? '').toUpperCase() !== 'DRIVER_ACKNOWLEDGED'
            ? lastAck
            : null;
    const showBanner = vehicle.risk_level === 'HIGH' || Boolean(activeDispatch);
    const bannerText = activeDispatch
        ? activeDispatch.directive ?? activeDispatch.message
        : vehicle.score_reasons?.[0] ?? 'Safety score is below the safe threshold.';

    const circumference = 2 * Math.PI * 48;
    const score = Math.max(0, Math.min(100, vehicle.safety_score));

    return (
        <section className="copilot" aria-label="Driver co-pilot">
            <header className="copilot__header">
                <div>
                    <div className="copilot__eyebrow">Driver co-pilot · in-cab HUD</div>
                    <h2 className="copilot__title">
                        {vehicle.vehicle_id}
                        <span className={`vclass vclass--${vehicleType.toLowerCase()}`}>
                            {vehicleType}
                        </span>
                    </h2>
                    <p className="copilot__sub">
                        {vehicle.corridor_name ?? 'Corridor unknown'} · {titleCase(vehicle.weather)}
                    </p>
                </div>
                <Badge tone={tone}>{vehicle.risk_level} risk</Badge>
            </header>

            <div className="bt-bar">
                <label className="bt-bar__vehicle">
                    <span className="bt-bar__label">Vehicle plate</span>
                    <span className="bt-bar__selectrow">
                        <select
                            className="bt-bar__select"
                            value={vehicle.vehicle_id}
                            onChange={(event) => onSelect(event.target.value)}
                            aria-label="Select vehicle"
                        >
                            {vehicles.map((candidate) => (
                                <option key={candidate.vehicle_id} value={candidate.vehicle_id}>
                                    {candidate.vehicle_id} · {candidate.vehicle_type.toUpperCase()}
                                </option>
                            ))}
                        </select>
                        <span className={`vclass vclass--${vehicleType.toLowerCase()}`}>
                            {vehicleType}
                        </span>
                    </span>
                </label>

                <button
                    type="button"
                    className={`bt-bar__status${btReady ? ' is-ready' : ''}`}
                    aria-pressed={btReady}
                    onClick={() => setBtReady((ready) => !ready)}
                    title="Toggle in-cab Bluetooth audio"
                >
                    <span className="bt-bar__dot" aria-hidden="true" />
                    Bluetooth Audio:{' '}
                    {btReady ? 'Ready (Helmet / Cab HFP)' : 'Muted'}
                </button>

                <button type="button" className="btn bt-bar__test" onClick={handleTestVoice}>
                    <Icon name="pulse" size={13} />
                    Test Voice Pinch
                </button>
            </div>
            {audioNote && <p className="copilot__audio-note">{audioNote}</p>}

            {showBanner && (
                <div className="copilot-alert" role="alert">
                    <div className="copilot-alert__head">
                        <Icon name="alert" size={15} />
                        {vehicle.risk_level === 'HIGH' ? 'HIGH RISK' : 'DISPATCH COMMAND'}
                        {activeDispatch && (
                            <span className="copilot-alert__priority">
                                {activeDispatch.priority ?? 'IMMEDIATE'}
                            </span>
                        )}
                    </div>
                    <p className="copilot-alert__text">{bannerText}</p>
                    <div className="copilot-alert__actions">
                        <button
                            type="button"
                            className="btn btn--alert copilot-alert__ack"
                            onClick={() => void acknowledge()}
                            disabled={ackState === 'sending' || ackState === 'sent'}
                        >
                            <Icon name="shield" size={15} />
                            {ackState === 'sending'
                                ? 'Posting compliance…'
                                : ackState === 'sent'
                                  ? 'Acknowledged'
                                  : 'Acknowledge & Slow Down'}
                        </button>
                        <button
                            type="button"
                            className="btn btn--ghost copilot-alert__voice"
                            onClick={startVoice}
                            disabled={!Ctor || listening}
                            title={Ctor ? 'Say “acknowledged”' : 'Speech recognition is unavailable'}
                        >
                            <Icon name="mic" size={14} />
                            {listening ? 'Listening…' : 'Voice ack'}
                        </button>
                    </div>
                    {ackState === 'sent' && (
                        <p className="copilot-alert__meta">
                            DRIVER_ACKNOWLEDGED posted · compliance is visible in the Manager Hub
                            triage log.
                        </p>
                    )}
                    {ackError && <p className="copilot-alert__error">{ackError}</p>}
                    {voiceNote && <p className="copilot-alert__meta">{voiceNote}</p>}
                </div>
            )}

            <div className="copilot-grid">
                <section className={`copilot-metric copilot-speed${overLimit ? ' is-over' : ''}`}>
                    <span className="copilot-metric__label">Live speed</span>
                    <div className="copilot-speed__value num">
                        {formatSpeed(vehicle.speed_kmh)}
                        <span className="copilot-speed__unit">km/h</span>
                    </div>
                    <div className="copilot-speed__limit">
                        Safe limit <strong>{limit} km/h</strong> · {titleCase(vehicle.weather)} ·{' '}
                        {vehicleType}
                    </div>
                    <div className="copilot-speed__bar" aria-hidden="true">
                        <span
                            className="copilot-speed__fill"
                            style={{ width: `${Math.min(100, (vehicle.speed_kmh / Math.max(limit, 1)) * 80)}%` }}
                        />
                        <span className="copilot-speed__limit-mark" />
                    </div>
                    <p className={`copilot-speed__status${overLimit ? ' is-over' : ''}`}>
                        {overLimit
                            ? `Over the safe limit by ${Math.round(vehicle.speed_kmh - limit)} km/h`
                            : 'Within the corridor safe limit'}
                    </p>
                </section>

                <section className="copilot-metric copilot-score">
                    <span className="copilot-metric__label">Safety score</span>
                    <div className={`copilot-ring copilot-ring--${tone}`}>
                        <svg viewBox="0 0 120 120" aria-hidden="true">
                            <circle className="copilot-ring__track" cx="60" cy="60" r="48" />
                            <circle
                                className="copilot-ring__value"
                                cx="60"
                                cy="60"
                                r="48"
                                strokeDasharray={circumference}
                                strokeDashoffset={circumference * (1 - score / 100)}
                                transform="rotate(-90 60 60)"
                            />
                        </svg>
                        <span className="copilot-ring__num num">{Math.round(score)}</span>
                    </div>
                    <span className={`trend trend--${TREND_TONE[trend] ?? 'neutral'}`}>
                        {TREND_LABEL[trend] ?? trend}
                    </span>
                </section>

                <section className={`copilot-metric copilot-break${overdue > 0 ? ' is-over' : ''}`}>
                    <span className="copilot-metric__label">Break countdown</span>
                    <div className="copilot-break__value num">
                        {driveMinutes === null ? '—' : overdue > 0 ? overdue : remaining}
                        <span className="copilot-break__unit">
                            {driveMinutes === null
                                ? 'drive time unavailable'
                                : overdue > 0
                                  ? 'min overdue'
                                  : 'min to break'}
                        </span>
                    </div>
                    <div className="copilot-break__track" aria-hidden="true">
                        <span
                            className="copilot-break__fill"
                            style={{ width: `${fatigueProgress}%` }}
                        />
                    </div>
                    <p className="copilot-break__meta">
                        {driveMinutes === null
                            ? 'This vehicle does not report drive time, so no break countdown is available.'
                            : overdue > 0
                              ? `Drive time ${formatDuration(driveMinutes)} — take a 15-minute break now.`
                              : `Drive time ${formatDuration(driveMinutes)} of the 120-minute limit.`}
                    </p>
                </section>
            </div>

            <p className="copilot__footnote">
                Audio pinches trigger automatically on HIGH risk or an incoming dispatch command.
                Bluetooth status, compliance and acknowledgement are recorded in the Manager Hub.
            </p>
        </section>
    );
}
