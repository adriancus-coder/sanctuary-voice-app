import type { ComponentChildren, JSX } from 'preact';
import { Icon, type IconName } from './Icon.tsx';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'lg';

export interface ButtonProps extends Omit<JSX.IntrinsicElements['button'], 'size' | 'icon'> {
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly block?: boolean;
  readonly icon?: IconName;
  readonly children?: ComponentChildren;
  readonly class?: string;
}

/**
 * The product's one button. The action names itself (the label is the verb);
 * `danger` is the red-outlined "stop" treatment, `outline` the quiet secondary
 * for "I have a problem" and the like. Always at least a 44px touch target.
 */
export function Button({ variant = 'primary', size = 'md', block, icon, children, class: className, type = 'button', ...rest }: ButtonProps): JSX.Element {
  const classes = ['sv-btn', `sv-btn--${variant}`, `sv-btn--${size}`, block ? 'sv-btn--block' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <button type={type} class={classes} {...rest}>
      {icon ? <Icon name={icon} size={size === 'lg' ? 24 : 20} /> : null}
      {children ? <span>{children}</span> : null}
    </button>
  );
}
