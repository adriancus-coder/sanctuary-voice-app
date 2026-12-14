/**
 * A small flag beside a language, drawn here as inline SVG (emoji flags are
 * not drawn on Windows). Which flag belongs to which language is decided in
 * one place, `src/lib/flags.ts`; a language with no sensible flag, or a church
 * that turned flags off, gets a neutral badge with the language code.
 *
 * Decoration only: hidden from screen readers. The language's name beside it
 * is the label.
 */
import type { JSX } from 'preact';
import { flagBadge, flagFor, type FlagId } from '../../../src/lib/flags.ts';

const W = 24;
const H = 16;

function bands(direction: 'h' | 'v', colours: readonly string[]): JSX.Element {
  const n = colours.length;
  return (
    <>
      {colours.map((fill, i) =>
        direction === 'h' ? (
          <rect key={i} x="0" y={(H / n) * i} width={W} height={H / n + 0.05} fill={fill} />
        ) : (
          <rect key={i} x={(W / n) * i} y="0" width={W / n + 0.05} height={H} fill={fill} />
        ),
      )}
    </>
  );
}

/** A Nordic cross: the ground, the cross, and for Norway and Iceland a second cross inside it. */
function cross(ground: string, outer: string, inner?: string): JSX.Element {
  const wide = inner !== undefined ? 4 : 3;
  return (
    <>
      <rect width={W} height={H} fill={ground} />
      <path d={`M8.5 0v${String(H)}M0 8h${String(W)}`} stroke={outer} stroke-width={wide} />
      {inner !== undefined ? <path d={`M8.5 0v${String(H)}M0 8h${String(W)}`} stroke={inner} stroke-width="2" /> : null}
    </>
  );
}

/** A five-pointed star, one point up. */
function star(cx: number, cy: number, r: number, fill: string): JSX.Element {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.4;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return <polygon points={points.join(' ')} fill={fill} />;
}

const DRAWINGS: Readonly<Record<FlagId, JSX.Element>> = {
  ro: bands('v', ['#002b7f', '#fcd116', '#ce1126']),
  ru: bands('h', ['#ffffff', '#0039a6', '#d52b1e']),
  fr: bands('v', ['#0055a4', '#ffffff', '#ef4135']),
  de: bands('h', ['#000000', '#dd0000', '#ffce00']),
  it: bands('v', ['#009246', '#ffffff', '#ce2b37']),
  nl: bands('h', ['#ae1c28', '#ffffff', '#21468b']),
  hu: bands('h', ['#ce2939', '#ffffff', '#477050']),
  bg: bands('h', ['#ffffff', '#00966e', '#d62612']),
  lt: bands('h', ['#fdb913', '#006a44', '#c1272d']),
  ee: bands('h', ['#0072ce', '#000000', '#ffffff']),
  am: bands('h', ['#d90012', '#0033a0', '#f2a800']),
  rs: bands('h', ['#c6363c', '#0c4076', '#ffffff']),
  pl: bands('h', ['#ffffff', '#dc143c']),
  ua: bands('h', ['#0057b7', '#ffd700']),
  id: bands('h', ['#ce1126', '#ffffff']),
  lv: (
    <>
      <rect width={W} height={H} fill="#9e3039" />
      <rect y="6.4" width={W} height="3.2" fill="#ffffff" />
    </>
  ),
  es: (
    <>
      <rect width={W} height={H} fill="#aa151b" />
      <rect y="4" width={W} height="8" fill="#f1bf00" />
    </>
  ),
  th: (
    <>
      <rect width={W} height={H} fill="#a51931" />
      <rect y="2.67" width={W} height="10.66" fill="#ffffff" />
      <rect y="5.33" width={W} height="5.34" fill="#2d2a4a" />
    </>
  ),
  dk: cross('#c8102e', '#ffffff'),
  se: cross('#006aa7', '#fecc00'),
  fi: cross('#ffffff', '#003580'),
  no: cross('#ba0c2f', '#ffffff', '#00205b'),
  is: cross('#02529c', '#ffffff', '#dc1e35'),
  gb: (
    <>
      <rect width={W} height={H} fill="#012169" />
      <path d="M0 0L24 16M24 0L0 16" stroke="#ffffff" stroke-width="3.2" />
      <path d="M0 0L24 16M24 0L0 16" stroke="#c8102e" stroke-width="1.2" />
      <path d="M12 0v16M0 8h24" stroke="#ffffff" stroke-width="5.4" />
      <path d="M12 0v16M0 8h24" stroke="#c8102e" stroke-width="3.2" />
    </>
  ),
  us: (
    <>
      <rect width={W} height={H} fill="#ffffff" />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <rect key={i} y={(H / 13) * 2 * i} width={W} height={H / 13} fill="#b22234" />
      ))}
      <rect width="10.5" height={(H / 13) * 7} fill="#3c3b6e" />
      {[2, 5.2, 8.4].map((x) => [2.2, 4.4, 6.5].map((y) => <circle key={`${String(x)}-${String(y)}`} cx={x} cy={y} r="0.55" fill="#ffffff" />))}
    </>
  ),
  pt: (
    <>
      <rect width={W} height={H} fill="#da291c" />
      <rect width="9.6" height={H} fill="#046a38" />
      <circle cx="9.6" cy="8" r="3.1" fill="#ffe900" />
      <circle cx="9.6" cy="8" r="1.7" fill="#da291c" />
      <circle cx="9.6" cy="8" r="0.9" fill="#ffffff" />
    </>
  ),
  br: (
    <>
      <rect width={W} height={H} fill="#009739" />
      <polygon points="12,2 21.5,8 12,14 2.5,8" fill="#fedd00" />
      <circle cx="12" cy="8" r="3.5" fill="#012169" />
      <path d="M8.7 7.2c2.4-.5 4.8.1 6.6 1.8" fill="none" stroke="#ffffff" stroke-width="0.7" />
    </>
  ),
  cz: (
    <>
      <rect width={W} height={H} fill="#d7141a" />
      <rect width={W} height="8" fill="#ffffff" />
      <polygon points="0,0 12,8 0,16" fill="#11457e" />
    </>
  ),
  sk: (
    <>
      {bands('h', ['#ffffff', '#0b4ea2', '#ee1c25'])}
      <path d="M4.6 3.8h5.8v4.6c0 2-1.4 3.2-2.9 3.9-1.5-.7-2.9-1.9-2.9-3.9z" fill="#ee1c25" stroke="#ffffff" stroke-width="0.7" />
      <path d="M7.5 5.2v5M6.4 6.5h2.2M6 8h3" fill="none" stroke="#ffffff" stroke-width="0.8" />
    </>
  ),
  hr: (
    <>
      {bands('h', ['#ff0000', '#ffffff', '#171796'])}
      <path d="M9.6 4.4h4.8v4.8c0 1.5-1.1 2.5-2.4 2.9-1.3-.4-2.4-1.4-2.4-2.9z" fill="#ffffff" stroke="#ff0000" stroke-width="0.5" />
      <path d="M9.6 4.4h1.6V6H9.6zM12.8 4.4h1.6V6h-1.6zM11.2 6h1.6v1.6h-1.6zM9.6 7.6h1.6v1.6H9.6zM12.8 7.6h1.6v1.6h-1.6zM11.2 9.2h1.6v1.6h-1.6z" fill="#ff0000" />
    </>
  ),
  gr: (
    <>
      <rect width={W} height={H} fill="#ffffff" />
      {[0, 2, 4, 6, 8].map((i) => (
        <rect key={i} y={(H / 9) * i} width={W} height={H / 9 + 0.05} fill="#0d5eaf" />
      ))}
      <rect width="8.9" height="8.9" fill="#0d5eaf" />
      <path d="M4.45 0v8.9M0 4.45h8.9" stroke="#ffffff" stroke-width="1.78" />
    </>
  ),
  tr: (
    <>
      <rect width={W} height={H} fill="#e30a17" />
      <circle cx="9" cy="8" r="4" fill="#ffffff" />
      <circle cx="10" cy="8" r="3.2" fill="#e30a17" />
      {star(13.9, 8, 1.9, '#ffffff')}
    </>
  ),
  cn: (
    <>
      <rect width={W} height={H} fill="#de2910" />
      {star(5, 5, 3, '#ffde00')}
      {star(10, 2, 1, '#ffde00')}
      {star(12, 4, 1, '#ffde00')}
      {star(12, 7, 1, '#ffde00')}
      {star(10, 9, 1, '#ffde00')}
    </>
  ),
  vn: (
    <>
      <rect width={W} height={H} fill="#da251d" />
      {star(12, 8.3, 4.6, '#ffff00')}
    </>
  ),
  jp: (
    <>
      <rect width={W} height={H} fill="#ffffff" />
      <circle cx="12" cy="8" r="4.8" fill="#bc002d" />
    </>
  ),
  kr: (
    <>
      <rect width={W} height={H} fill="#ffffff" />
      <g transform="rotate(33.7 12 8)">
        <circle cx="12" cy="8" r="4" fill="#0047a0" />
        <path d="M8 8a4 4 0 0 1 8 0a2 2 0 0 1-4 0a2 2 0 0 0-4 0z" fill="#cd2e3a" />
      </g>
      {(
        [
          [5, 3.3, -56],
          [19, 3.3, 56],
          [5, 12.7, 56],
          [19, 12.7, -56],
        ] as const
      ).map(([x, y, turn]) => (
        <path key={`${String(x)}-${String(y)}`} d="M-1.9 -1.2h3.8M-1.9 0h3.8M-1.9 1.2h3.8" transform={`translate(${String(x)} ${String(y)}) rotate(${String(turn)})`} stroke="#000000" stroke-width="0.7" />
      ))}
    </>
  ),
  il: (
    <>
      <rect width={W} height={H} fill="#ffffff" />
      <rect y="1.8" width={W} height="2" fill="#0038b8" />
      <rect y="12.2" width={W} height="2" fill="#0038b8" />
      <path d="M12 5.2l2.4 4.2H9.6zM12 10.8L9.6 6.6h4.8z" fill="none" stroke="#0038b8" stroke-width="0.6" />
    </>
  ),
  in: (
    <>
      {bands('h', ['#ff9933', '#ffffff', '#138808'])}
      <circle cx="12" cy="8" r="1.9" fill="none" stroke="#000080" stroke-width="0.5" />
      <circle cx="12" cy="8" r="0.5" fill="#000080" />
    </>
  ),
  ge: (
    <>
      <rect width={W} height={H} fill="#ffffff" />
      <path d="M12 0v16M0 8h24" stroke="#ff0000" stroke-width="2.4" />
      <path d="M5.4 2.6v3M3.9 4.1h3M18.6 2.6v3M17.1 4.1h3M5.4 10.4v3M3.9 11.9h3M18.6 10.4v3M17.1 11.9h3" stroke="#ff0000" stroke-width="0.9" />
    </>
  ),
};

export interface FlagProps {
  /** The language code ("nb", "pt-BR"). */
  readonly code: string;
  /** The church's "Arată steaguri la limbi"; off shows the code badge for every language. */
  readonly show?: boolean;
  readonly size?: 'sm' | 'md';
}

export function Flag({ code, show = true, size = 'md' }: FlagProps): JSX.Element {
  const id = show ? flagFor(code) : null;
  const sized = size === 'sm' ? ' sv-flag--sm' : '';
  if (id === null) {
    return (
      <span class={`sv-flag sv-flag--code${sized}`} aria-hidden="true">
        {flagBadge(code)}
      </span>
    );
  }
  return (
    <svg class={`sv-flag${sized}`} viewBox={`0 0 ${String(W)} ${String(H)}`} aria-hidden="true" focusable="false" data-flag={id}>
      {DRAWINGS[id]}
    </svg>
  );
}
