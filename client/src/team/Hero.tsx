/**
 * The dark panel across the top of a team page on a desktop (from 68rem): what
 * the page is, a few facts taken from what the page has already loaded, and at
 * most one action on the right. It is a piece of the dark world set into the
 * light page; the faint voice bars behind it are decoration and never move.
 *
 * Before Start it is the stage for the one large button; on the other pages it
 * is the page's heading.
 */
import type { ComponentChildren, JSX } from 'preact';
import { Icon, type IconName } from '../ui/index.ts';

export interface HeroFact {
  readonly text: string;
  /** The picture before the text; none while the fact is not known yet. */
  readonly icon?: IconName;
  /**
   * `ok` and `warning` say whether something is ready (never by colour alone:
   * the icon differs too); `plain` is a neutral fact; `unknown` is still loading.
   */
  readonly tone?: 'ok' | 'warning' | 'plain' | 'unknown';
}

export interface HeroProps {
  /** The page's heading (an h1). */
  readonly title: string;
  /** A state in a pill above the heading ("Traducerea este oprită"). */
  readonly state?: string;
  /** One quiet line under the heading (the church's name). */
  readonly sub?: string | undefined;
  readonly facts?: readonly HeroFact[];
  /** `stage`: the page before Start, with its large glowing button. */
  readonly size?: 'page' | 'stage';
  /** The action on the right: one button, and at most one short line under it. */
  readonly children?: ComponentChildren;
}

/** Heights of the faint voice bars, as a share of the panel's height. Still: decoration, not a meter. */
const BARS: readonly number[] = [18, 34, 52, 30, 64, 82, 46, 28, 58, 90, 70, 38, 22, 48, 76, 96, 60, 32, 44, 72, 88, 54, 26, 40, 66, 84, 50, 30, 20, 36];

export function Hero({ title, state, sub, facts = [], size = 'page', children }: HeroProps): JSX.Element {
  const action = children !== undefined && children !== null && children !== false;
  return (
    <section class={['tm-hero', `tm-hero--${size}`, action ? '' : 'tm-hero--plain'].filter(Boolean).join(' ')} data-theme="dark" aria-labelledby="tm-hero-title">
      <div class="tm-hero__bars" aria-hidden="true">
        {BARS.map((height, i) => (
          <span key={i} style={{ height: `${String(height)}%` }} />
        ))}
      </div>
      <div class="tm-hero__main">
        {state !== undefined ? (
          <p class="tm-hero__state">
            <span class="tm-hero__dot" aria-hidden="true" />
            {state}
          </p>
        ) : null}
        <div class="tm-hero__heading">
          <h1 class="tm-hero__title" id="tm-hero-title">
            {title}
          </h1>
          {sub !== undefined ? <p class="tm-hero__sub">{sub}</p> : null}
        </div>
        {facts.length > 0 ? (
          <ul class="tm-hero__facts">
            {facts.map((fact) => (
              <li key={fact.text} class={`tm-hero__fact is-${fact.tone ?? 'plain'}`}>
                {fact.icon !== undefined ? <Icon name={fact.icon} size={18} /> : null}
                <span>{fact.text}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {action ? <div class="tm-hero__action">{children}</div> : null}
    </section>
  );
}
