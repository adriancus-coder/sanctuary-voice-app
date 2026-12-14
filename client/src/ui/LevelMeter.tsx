import type { JSX } from 'preact';

export interface LevelMeterProps {
  /** Current level, 0..1. */
  readonly level: number;
  /** Shown to the operator, e.g. "Signal detected" / the language name. */
  readonly label?: string;
  readonly tone?: 'accent' | 'ok';
  /**
   * Draw the meter as this many segments, lit from the start (the microphone's
   * level, as on a sound desk). Without it the fill is continuous.
   */
  readonly segments?: number;
}

/**
 * A horizontal audio level meter. The translation's level (line-out, monitor)
 * is one continuous fill; the microphone's is a row of segments that light up
 * whole, like the meter on a sound desk. Either way it is one `role="meter"`
 * whose value is the level, so a screen reader hears a number, not the segments.
 */
export function LevelMeter({ level, label, tone = 'accent', segments }: LevelMeterProps): JSX.Element {
  const pct = Math.max(0, Math.min(1, level)) * 100;
  const lit = segments !== undefined && segments > 0 ? (Math.round((pct / 100) * segments) / segments) * 100 : pct;
  return (
    <div
      class={['sv-meter', `sv-meter--${tone}`, segments !== undefined ? 'sv-meter--segmented' : ''].filter(Boolean).join(' ')}
      style={segments !== undefined ? { '--sv-meter-segments': String(segments) } : undefined}
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label={label}
    >
      <div class="sv-meter__fill" style={{ width: `${String(lit)}%` }} />
    </div>
  );
}
