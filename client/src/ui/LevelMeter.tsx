import type { JSX } from 'preact';

export interface LevelMeterProps {
  /** Current level, 0..1. */
  readonly level: number;
  /** Shown to the operator, e.g. "Signal detected" / the language name. */
  readonly label?: string;
  readonly tone?: 'accent' | 'ok';
}

/**
 * A horizontal audio level meter for the microphone and line-out cards. A
 * single continuous fill (not a row of segments, which reads as a rating), with
 * a subtle peak marker. The numeric level drives the width directly.
 */
export function LevelMeter({ level, label, tone = 'accent' }: LevelMeterProps): JSX.Element {
  const pct = Math.max(0, Math.min(1, level)) * 100;
  return (
    <div
      class={['sv-meter', `sv-meter--${tone}`].join(' ')}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label}
    >
      <div class="sv-meter__fill" style={{ width: `${String(pct)}%` }} />
    </div>
  );
}
