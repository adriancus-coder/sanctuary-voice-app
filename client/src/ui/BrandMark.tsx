import type { JSX } from 'preact';

export interface BrandMarkProps {
  /** The side of the square, in px. */
  readonly size?: number;
  readonly class?: string;
}

/**
 * The Sanctuary Voice mark: a rounded square in night blue with five amber
 * voice bars. Its colours are the brand's own and do not follow the theme (the
 * faint edge keeps it visible on the dark ground). Decoration: the name beside
 * it is the label.
 */
export function BrandMark({ size = 32, class: className }: BrandMarkProps): JSX.Element {
  return (
    <svg class={['sv-mark', className ?? ''].filter(Boolean).join(' ')} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="9" fill="#15193a" />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" fill="none" stroke="#a9afd6" stroke-opacity="0.3" />
      <g fill="#f5b83d">
        <rect x="5" y="12.5" width="3" height="7" rx="1.5" />
        <rect x="9.75" y="9.5" width="3" height="13" rx="1.5" />
        <rect x="14.5" y="6.5" width="3" height="19" rx="1.5" />
        <rect x="19.25" y="10.5" width="3" height="11" rx="1.5" />
        <rect x="24" y="13" width="3" height="6" rx="1.5" />
      </g>
    </svg>
  );
}
