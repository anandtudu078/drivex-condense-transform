import { riskTone } from '../../lib/format';
import type { RiskLevel } from '../../lib/types';

export interface ScoreBarProps {
    score: number;
    risk: RiskLevel;
}

/** Inline 0–100 safety score meter; tone follows the risk level. */
export function ScoreBar({ score, risk }: ScoreBarProps) {
    const clamped = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0;
    const tone = riskTone(risk);
    return (
        <div className="score" aria-label={`Safety score ${Math.round(clamped)} out of 100`}>
            <div className="score__track">
                <div className={`score__fill score__fill--${tone}`} style={{ width: `${clamped}%` }} />
            </div>
            <span className="score__val num">{Math.round(clamped)}</span>
        </div>
    );
}
