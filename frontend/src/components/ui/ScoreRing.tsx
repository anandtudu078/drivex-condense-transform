import type { RiskLevel } from '../../lib/types';

export interface ScoreRingProps {
  score: number;
  risk: RiskLevel;
  size?: number;
  stroke?: number;
  label?: string;
}

const TONE: Record<RiskLevel, string> = {
  HIGH: 'danger',
  MODERATE: 'warn',
  LOW: 'ok',
};

/** Circular 0–100 score gauge. Pure SVG, no chart dependency. */
export function ScoreRing({ score, risk, size = 84, stroke = 7, label }: ScoreRingProps) {
  const clamped = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - clamped / 100);
  const tone = TONE[risk];

  return (
    <div
      className={`ring ring--${tone}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? `Safety score ${Math.round(clamped)} out of 100, ${risk.toLowerCase()} risk`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="ring__track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
        />
        <circle
          className="ring__value"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      <span className="ring__center">
        <span className="ring__num num">{Math.round(clamped)}</span>
        <span className="ring__unit">/100</span>
      </span>
    </div>
  );
}
