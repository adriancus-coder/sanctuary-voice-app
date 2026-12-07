/**
 * The icon system: drawn stroke icons on a 24×24 grid, one consistent weight,
 * inheriting currentColor. No emoji and no Unicode glyphs anywhere in the UI —
 * every pictogram comes from here. Add new icons by adding a path, so the whole
 * set stays one visual family.
 */
import type { JSX } from 'preact';

export type IconName =
  | 'play'
  | 'pause'
  | 'mic'
  | 'mic-off'
  | 'language'
  | 'note'
  | 'check'
  | 'alert'
  | 'arrow-left'
  | 'plus'
  | 'qr'
  | 'headphones'
  | 'text'
  | 'volume'
  | 'signal'
  | 'dot'
  | 'close'
  | 'print'
  | 'refresh'
  | 'message'
  | 'block';

const PATHS: Record<IconName, JSX.Element> = {
  play: <path d="M8 5.5v13l11-6.5-11-6.5z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <rect x="7" y="5.5" width="3.3" height="13" rx="1.2" fill="currentColor" stroke="none" />
      <rect x="13.7" y="5.5" width="3.3" height="13" rx="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
    </>
  ),
  'mic-off': (
    <>
      <path d="M9 5.2A3 3 0 0 1 15 6v4m0 3a3 3 0 0 1-5.2 1.3" />
      <path d="M5.5 11.5a6.5 6.5 0 0 0 10 5.2M12 18v3" />
      <path d="M4 4l16 16" />
    </>
  ),
  language: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17M12 3.5c2.5 2.3 2.5 14.7 0 17M12 3.5c-2.5 2.3-2.5 14.7 0 17" />
    </>
  ),
  note: (
    <>
      <path d="M9 17V5l10-2v12" />
      <circle cx="6.5" cy="17" r="2.5" />
      <circle cx="16.5" cy="15" r="2.5" />
    </>
  ),
  check: <path d="M4.5 12.5l5 5 10-11" />,
  alert: (
    <>
      <path d="M12 3.5L21 19.5H3L12 3.5z" />
      <path d="M12 10v4.5M12 17.4v.1" />
    </>
  ),
  'arrow-left': <path d="M11 5l-7 7 7 7M4 12h16" />,
  plus: <path d="M12 5v14M5 12h14" />,
  qr: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1" />
      <rect x="14" y="4" width="6" height="6" rx="1" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <path d="M14 14h2v2M20 14v6M14 20h6" />
    </>
  ),
  headphones: <path d="M4 13a8 8 0 0 1 16 0M4 13v3a2.5 2.5 0 0 0 2.5 2.5H7V13H5.5M20 13v3a2.5 2.5 0 0 1-2.5 2.5H17V13h1.5" />,
  text: <path d="M5 6h14M5 11h14M5 16h9" />,
  volume: (
    <>
      <path d="M4 9v6h3.5L12 19V5L7.5 9H4z" />
      <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
    </>
  ),
  signal: <path d="M4 18h0M8.5 18v-3M13 18v-6.5M17.5 18V7" />,
  dot: <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  print: (
    <>
      <path d="M7 9V4h10v5" />
      <rect x="4" y="9" width="16" height="8" rx="2" />
      <path d="M7 14h10v6H7z" />
    </>
  ),
  refresh: <path d="M19.5 12a7.5 7.5 0 1 1-2.3-5.4M19.5 4.5v4h-4" />,
  message: <path d="M4.5 6.5h15v10h-9l-4 3.5v-3.5h-2z" />,
  block: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 6l12 12" />
    </>
  ),
};

export interface IconProps {
  readonly name: IconName;
  readonly size?: number;
  readonly title?: string;
  readonly class?: string;
}

export function Icon({ name, size = 24, title, class: className }: IconProps): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width={1.75}
      stroke-linecap="round"
      stroke-linejoin="round"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : 'true'}
      class={className}
    >
      {title ? <title>{title}</title> : null}
      {PATHS[name]}
    </svg>
  );
}
