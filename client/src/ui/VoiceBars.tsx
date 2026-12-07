import type { JSX } from 'preact';

export interface VoiceBarsProps {
  /** Bars move only while translated audio is actually playing. */
  readonly active: boolean;
  readonly count?: number;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly label?: string;
}

/**
 * The amber voice bars. They rise and fall only while translated audio is
 * playing; paused, they lie flat and grey. Decorative to a screen reader (the
 * playing state is announced in text elsewhere), so it is aria-hidden with an
 * optional label for sighted context. Motion is CSS and respects reduced-motion
 * (there the bars hold a steady amber height while active).
 */
export function VoiceBars({ active, count = 7, size = 'md', label }: VoiceBarsProps): JSX.Element {
  return (
    <div class={['sv-bars', `sv-bars--${size}`, active ? 'is-active' : 'is-paused'].join(' ')} aria-hidden="true" title={label}>
      {Array.from({ length: count }, (_, i) => (
        <span key={i} class="sv-bars__bar" style={`--i:${String(i)}`} />
      ))}
    </div>
  );
}
