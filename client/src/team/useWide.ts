/**
 * Whether the page is at least as wide as the desktop layout starts (68rem,
 * the same line the stylesheet draws). Used only where the desktop page is
 * built differently, not just styled differently: the page before Start.
 */
import { useEffect, useState } from 'preact/hooks';

const DESKTOP = '(min-width: 68rem)';

export function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof matchMedia === 'function' && matchMedia(DESKTOP).matches);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return undefined;
    const query = matchMedia(DESKTOP);
    const follow = (): void => {
      setWide(query.matches);
    };
    follow();
    query.addEventListener('change', follow);
    return () => {
      query.removeEventListener('change', follow);
    };
  }, []);
  return wide;
}
