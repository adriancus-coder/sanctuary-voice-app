/**
 * Which section of a long page counts as "the one in view", for a section list
 * that marks where the reader is.
 *
 * Sections are given in page order with their edges in viewport coordinates
 * (as `getBoundingClientRect()` reports them). The answer is the first section,
 * in that order, of which at least half is on screen (or which fills at least
 * half of the screen, for a section taller than the window). When no section
 * reaches that, it is the one showing the most; when none shows at all, null.
 *
 * "First in page order" matters where sections sit side by side: two cards at
 * the same height are both in view, and the earlier one is the answer.
 */
export interface SectionBox {
  readonly id: string;
  readonly top: number;
  readonly bottom: number;
}

export function sectionInView(sections: readonly SectionBox[], viewportHeight: number): string | null {
  let best: { id: string; shown: number } | null = null;
  for (const section of sections) {
    const height = section.bottom - section.top;
    if (height <= 0 || viewportHeight <= 0) continue;
    const shown = Math.min(section.bottom, viewportHeight) - Math.max(section.top, 0);
    if (shown <= 0) continue;
    if (shown >= Math.min(height, viewportHeight) / 2) return section.id;
    if (best === null || shown > best.shown) best = { id: section.id, shown };
  }
  return best?.id ?? null;
}
