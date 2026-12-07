import type { ComponentChildren, JSX } from 'preact';

export interface CardProps {
  /** Optional heading, rendered as a real <h3> with more space above than below. */
  readonly title?: ComponentChildren;
  readonly children?: ComponentChildren;
  readonly class?: string;
  readonly id?: string;
}

/**
 * A raised surface that groups one concern (a microphone, a language, a song).
 * Cards group — they are never the whole page structure and never nest.
 */
export function Card({ title, children, class: className, id }: CardProps): JSX.Element {
  return (
    <section class={['sv-card', className ?? ''].filter(Boolean).join(' ')} id={id}>
      {title ? <h3 class="sv-card__title">{title}</h3> : null}
      {children}
    </section>
  );
}
