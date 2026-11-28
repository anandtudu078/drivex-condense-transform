import type { VoiceCommander } from '../hooks/useVoiceCommander';
import { topRiskVehicles } from '../lib/fleet';
import { eventLabel, titleCase } from '../lib/format';
import type { VehicleRecord } from '../lib/types';
import { Icon } from './ui/Icon';

export interface AssistantBannerProps {
    vehicles: VehicleRecord[];
    onReview: (vehicleId: string) => void;
    voice: VoiceCommander;
}

/**
 * Operator assistant strip. Shows the live voice transcript while the
 * commander is listening, the latest spoken reply after a command, or a
 * derived fleet notification when idle.
 */
export function AssistantBanner({ vehicles, onReview, voice }: AssistantBannerProps) {
    const attention = vehicles.filter((v) => v.risk_level === 'HIGH');
    const worst = topRiskVehicles(vehicles, 1)[0];
    const corridor = worst?.corridor_name ?? 'the corridor';

    let notification: string;
    if (vehicles.length === 0) {
        notification = 'Waiting for the first telemetry frame. Positions appear as soon as a GPS-equipped record arrives.';
    } else if (worst && attention.length > 0) {
        const count = attention.length;
        notification =
            `${count} vehicle${count === 1 ? '' : 's'} need attention: ${worst.vehicle_id} is ` +
            `${eventLabel(worst.event_type).toLowerCase()} in ${titleCase(worst.weather)} on ${corridor}. ` +
            'Recommended action: send a cab slowdown alert.';
    } else {
        notification = `${vehicles.length} vehicles reporting nominal behaviour. No action needed.`;
    }

    const liveDraft = voice.interim || voice.transcript;
    const message = voice.listening
        ? liveDraft
            ? `“${liveDraft}”`
            : 'Listening for a command…'
        : voice.response || notification;

    return (
        <div className={`assistant${attention.length > 0 ? ' assistant--alert' : ''}`} role="status">
            <span className="assistant__label">
                <Icon name="sparkles" size={14} />
                DriveX assistant
            </span>
            <span className="assistant__dot" aria-hidden="true" />
            <p className={`assistant__text${voice.listening ? ' assistant__text--voice' : ''}`}>
                {message}
            </p>

            {!voice.listening && worst && attention.length > 0 && (
                <button
                    type="button"
                    className="assistant__action"
                    onClick={() => onReview(worst.vehicle_id)}
                >
                    Review {worst.vehicle_id}
                </button>
            )}

            <button
                type="button"
                className={`assistant__voice${voice.listening ? ' is-listening' : ''}`}
                disabled={!voice.supported}
                aria-pressed={voice.listening}
                title={
                    voice.supported
                        ? 'Hold to talk: “show high risk”, “status of DL01AB1234”, “fleet status”'
                        : 'Voice commands require Chrome or Edge'
                }
                onPointerDown={(event) => {
                    event.preventDefault();
                    voice.start();
                }}
                onPointerUp={voice.stop}
                onPointerLeave={voice.stop}
                onPointerCancel={voice.stop}
                onKeyDown={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        voice.start();
                    }
                }}
                onKeyUp={(event) => {
                    if (event.key === ' ' || event.key === 'Enter') {
                        event.preventDefault();
                        voice.stop();
                    }
                }}
            >
                <Icon name="mic" size={13} />
                {voice.listening ? 'Listening' : 'Hold to talk'}
            </button>
        </div>
    );
}
