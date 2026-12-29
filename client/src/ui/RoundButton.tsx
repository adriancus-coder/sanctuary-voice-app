import type { JSX } from 'preact';
import { Icon, type IconName } from './Icon.tsx';

export interface RoundButtonProps extends Omit<JSX.IntrinsicElements['button'], 'icon'> {
  readonly icon: IconName;
  readonly label: string;
  readonly class?: string;
}

/** The large round 96px amber pause/play control on the Listen screen. */
export function RoundButton({ icon, label, class: className, type = 'button', ...rest }: RoundButtonProps): JSX.Element {
  return (
    <button type={type} class={['sv-round', className ?? ''].filter(Boolean).join(' ')} aria-label={label} {...rest}>
      {/* A new picture is a new element, so a page's styles can let it arrive. */}
      <span key={icon} class="sv-round__icon">
        <Icon name={icon} size={40} />
      </span>
    </button>
  );
}
