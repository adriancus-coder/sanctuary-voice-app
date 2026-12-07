import { type JSX } from 'preact';
import { useId } from 'preact/hooks';

export interface SwitchProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
  /** Optional helper line under the label. */
  readonly hint?: string;
  readonly disabled?: boolean;
}

/**
 * A labelled on/off switch — the real control behind "Show the text too" and
 * "Voice at songs". Built on a native checkbox for keyboard and screen-reader
 * behaviour; the track and knob are the only painted parts.
 */
export function Switch({ checked, onChange, label, hint, disabled }: SwitchProps): JSX.Element {
  const id = useId();
  return (
    <label class={['sv-switch', disabled ? 'is-disabled' : ''].filter(Boolean).join(' ')} for={id}>
      <span class="sv-switch__text">
        <span class="sv-switch__label">{label}</span>
        {hint ? <span class="sv-switch__hint">{hint}</span> : null}
      </span>
      <input
        id={id}
        type="checkbox"
        role="switch"
        class="sv-switch__input"
        checked={checked}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.currentTarget.checked);
        }}
      />
      <span class="sv-switch__track" aria-hidden="true">
        <span class="sv-switch__knob" />
      </span>
    </label>
  );
}
