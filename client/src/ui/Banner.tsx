import type { ComponentChildren, JSX } from 'preact';
import { Icon, type IconName } from './Icon.tsx';

export type BannerTone = 'accent' | 'ok' | 'problem' | 'warning' | 'neutral';

export interface BannerProps {
  readonly tone?: BannerTone;
  readonly icon?: IconName;
  readonly title?: ComponentChildren;
  readonly children?: ComponentChildren;
  readonly role?: 'status' | 'alert';
}

/**
 * An inline status/notice block — the base for a listener's problem advice and
 * the full-screen quick-signal banner. It states what happened and, where
 * relevant, what to do; it never apologises or stays vague.
 */
export function Banner({ tone = 'neutral', icon, title, children, role = 'status' }: BannerProps): JSX.Element {
  return (
    <div class={['sv-banner', `sv-banner--${tone}`].join(' ')} role={role}>
      {icon ? (
        <span class="sv-banner__icon">
          <Icon name={icon} size={22} />
        </span>
      ) : null}
      <div class="sv-banner__body">
        {title ? <p class="sv-banner__title">{title}</p> : null}
        {children ? <div class="sv-banner__text">{children}</div> : null}
      </div>
    </div>
  );
}
