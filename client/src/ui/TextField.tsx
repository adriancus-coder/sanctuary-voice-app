import { type JSX } from 'preact';
import { useId } from 'preact/hooks';

export interface TextFieldProps extends Omit<JSX.IntrinsicElements['input'], 'label'> {
  readonly label: string;
  readonly hint?: string;
  readonly error?: string;
  readonly class?: string;
}

/** A labelled text input with an optional hint and an error that names the problem. */
export function TextField({ label, hint, error, class: className, ...rest }: TextFieldProps): JSX.Element {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div class={['sv-field', error ? 'has-error' : '', className ?? ''].filter(Boolean).join(' ')}>
      <label class="sv-field__label" for={id}>
        {label}
      </label>
      <input id={id} class="sv-field__input" aria-invalid={error ? 'true' : undefined} aria-describedby={describedBy} {...rest} />
      {hint && !error ? (
        <p id={`${id}-hint`} class="sv-field__hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-err`} class="sv-field__error">
          {error}
        </p>
      ) : null}
    </div>
  );
}
