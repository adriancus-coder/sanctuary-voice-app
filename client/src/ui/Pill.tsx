import type { ComponentChildren, JSX } from 'preact';
import { Icon, type IconName } from './Icon.tsx';

export interface PillProps extends Omit<JSX.IntrinsicElements['button'], 'icon'> {
  readonly icon?: IconName;
  readonly active?: boolean;
  readonly children?: ComponentChildren;
  readonly class?: string;
}

/**
 * A rounded pill (radius 22). Used as the language chip on the Listen screen
 * that returns to the language chooser, and for the device/status chips.
 */
export function Pill({ icon, active, children, class: className, type = 'button', ...rest }: PillProps): JSX.Element {
  return (
    <button type={type} class={['sv-pill', active ? 'is-active' : '', className ?? ''].filter(Boolean).join(' ')} {...rest}>
      {icon ? <Icon name={icon} size={18} /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}
