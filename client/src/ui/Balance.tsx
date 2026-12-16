import { type JSX } from 'preact';
import { useId } from 'preact/hooks';

export interface BalanceProps {
  /** 0 (the start side) to 100 (the end side). */
  readonly value: number;
  readonly onChange: (value: number) => void;
  readonly label: string;
  /** The words at the two ends, e.g. "Music" and "Voice". */
  readonly start: string;
  readonly end: string;
}

/**
 * A balance between two things heard together (the music and the voice at
 * songs): a native range, so the keyboard, screen readers and a phone's drag
 * all work; the two ends are named, and the middle is marked, where both are
 * at full level.
 */
export function Balance({ value, onChange, label, start, end }: BalanceProps): JSX.Element {
  const id = useId();
  return (
    <div class="sv-balance">
      <label class="sv-balance__label" for={id}>
        {label}
      </label>
      <div class="sv-balance__row">
        <span class="sv-balance__end" aria-hidden="true">
          {start}
        </span>
        <span class="sv-balance__track">
          <input
            id={id}
            type="range"
            class="sv-balance__input"
            min={0}
            max={100}
            step={5}
            value={value}
            aria-valuetext={`${start} ${String(100 - value)}, ${end} ${String(value)}`}
            onInput={(e) => {
              onChange(Number(e.currentTarget.value));
            }}
          />
        </span>
        <span class="sv-balance__end" aria-hidden="true">
          {end}
        </span>
      </div>
    </div>
  );
}
