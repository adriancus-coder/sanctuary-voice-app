/**
 * The list of a page's sections, beside its cards on a desktop: one link per
 * section in the page's order, the one in view marked. It stays in view while
 * the cards scroll. Each link is an ordinary anchor to the section's id, so it
 * works without this script and the address can be shared.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon, type IconName } from '../ui/index.ts';
import { sectionInView } from '../../../src/lib/section-in-view.ts';

export interface PageSection {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
}

/** The section the address names (`/team/settings#speaker`), if it is one of these. */
function sectionInAddress(sections: readonly PageSection[]): string | null {
  let id = '';
  try {
    id = decodeURIComponent(location.hash.slice(1));
  } catch {
    /* a malformed address names nothing */
  }
  return sections.some((s) => s.id === id) ? id : null;
}

export function SectionNav({ label, sections }: { label: string; sections: readonly PageSection[] }): JSX.Element {
  const [current, setCurrent] = useState<string | null>(() => sectionInAddress(sections) ?? sections[0]?.id ?? null);
  /** After a jump to a section, the jump's own scrolling must not move the mark off it. */
  const holdUntil = useRef(0);
  const hold = (id: string): void => {
    holdUntil.current = performance.now() + 400;
    setCurrent(id);
  };

  // Follow the reader: on every scroll or resize, mark the section in view.
  useEffect(() => {
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      if (performance.now() < holdUntil.current) return;
      const boxes = sections.flatMap((s) => {
        const rect = document.getElementById(s.id)?.getBoundingClientRect();
        return rect ? [{ id: s.id, top: rect.top, bottom: rect.bottom }] : [];
      });
      const id = sectionInView(boxes, innerHeight);
      if (id !== null) setCurrent(id);
    };
    const later = (): void => {
      if (frame === 0) frame = requestAnimationFrame(measure);
    };
    const jumped = (): void => {
      const id = sectionInAddress(sections);
      if (id !== null) hold(id);
    };
    addEventListener('scroll', later, { passive: true });
    addEventListener('resize', later);
    addEventListener('hashchange', jumped);
    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      removeEventListener('scroll', later);
      removeEventListener('resize', later);
      removeEventListener('hashchange', jumped);
    };
  }, []);

  // Arriving on a link to one section: the page is drawn after the browser has
  // looked for the anchor, and the cards above it grow as their data arrives.
  // Bring the section to the top and keep it there until that settles or the
  // reader takes over.
  useEffect(() => {
    const id = sectionInAddress(sections);
    const target = id !== null ? document.getElementById(id) : null;
    if (id === null || target === null) return undefined;
    let landing = true;
    const land = (): void => {
      if (!landing) return;
      hold(id);
      target.scrollIntoView({ block: 'start' });
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(land) : null;
    if (target.parentElement !== null) observer?.observe(target.parentElement);
    const stop = (): void => {
      landing = false;
      observer?.disconnect();
    };
    const taken = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    for (const event of taken) addEventListener(event, stop, { once: true, passive: true });
    const timer = setTimeout(stop, 3000);
    land();
    return () => {
      stop();
      clearTimeout(timer);
      for (const event of taken) removeEventListener(event, stop);
    };
  }, []);

  return (
    <nav class="tm-sections" aria-label={label}>
      <ul>
        {sections.map((s) => (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              class={s.id === current ? 'tm-sections__link is-current' : 'tm-sections__link'}
              aria-current={s.id === current ? 'true' : undefined}
              onClick={() => {
                hold(s.id);
              }}
            >
              <Icon name={s.icon} size={18} />
              <span>{s.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
