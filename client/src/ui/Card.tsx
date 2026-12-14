import type { ComponentChildren, JSX } from 'preact';
import { Icon, type IconName } from './Icon.tsx';

export interface CardProps {
  /** Optional heading, rendered as a real <h3> with more space above than below. */
  readonly title?: ComponentChildren;
  /** The picture in the tile at the start of the heading: what this card is about. */
  readonly icon?: IconName;
  readonly children?: ComponentChildren;
  readonly class?: string;
  readonly id?: string;
}

/**
 * A raised surface that groups one concern (a microphone, a language, a song).
 * Cards group — they are never the whole page structure and never nest.
 */
export function Card({ title, icon, children, class: className, id }: CardProps): JSX.Element {
  return (
    <section class={['sv-card', className ?? ''].filter(Boolean).join(' ')} id={id}>
      {title ? (
        <h3 class="sv-card__title">
          {icon !== undefined ? (
            <span class="sv-card__icon" aria-hidden="true">
              <Icon name={icon} size={20} />
            </span>
          ) : null}
          <span class="sv-card__label">{title}</span>
        </h3>
      ) : null}
      {children}
    </section>
  );
}
