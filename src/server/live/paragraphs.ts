/**
 * Turns the engine's stream of text fragments into paragraphs a person can read.
 *
 * The engine sends small fragments while someone speaks and the whole turn when
 * they pause. A preacher can go a long time without pausing, so a paragraph is
 * also closed at a sentence end once it has grown long enough — otherwise the
 * "paragraph in progress" would become a wall of text.
 *
 * Every piece carries an `entry` number: the paragraph in progress is sent again
 * and again under the same number as it grows, then once more as final.
 */
export interface ParagraphPiece {
  readonly text: string;
  readonly final: boolean;
  readonly entry: number;
}

/** From this length on, the paragraph closes at the next sentence end. */
const SOFT_MAX = 280;
/** A sentence end this early in the paragraph is not worth closing on. */
const MIN_CLOSE = 120;
/** With no sentence end in sight, close at a word boundary. */
const HARD_MAX = 700;
const SENTENCE_END = /[.!?…。！？]["”»')\]]*\s+/g;

export class ParagraphFlow {
  /** Everything received in the current engine turn. */
  #turn = '';
  /** How much of the turn has already been closed as paragraphs. */
  #closed = 0;
  #entry: number;

  /** `firstEntry` lets a later flow for the same language carry on numbering instead of starting over. */
  constructor(firstEntry = 1) {
    this.#entry = firstEntry;
  }

  onFragment(fragment: string): ParagraphPiece[] {
    if (fragment.length === 0) return [];
    this.#turn += fragment;
    const out: ParagraphPiece[] = [];
    let pending = this.#turn.slice(this.#closed);
    for (;;) {
      const cut = pending.length >= SOFT_MAX ? cutPoint(pending) : -1;
      if (cut <= 0) break;
      const text = pending.slice(0, cut).trim();
      if (text.length > 0) out.push({ text, final: true, entry: this.#entry++ });
      this.#closed += cut;
      pending = this.#turn.slice(this.#closed);
    }
    const open = pending.trim();
    if (open.length > 0) out.push({ text: open, final: false, entry: this.#entry });
    return out;
  }

  /**
   * The engine went away mid-turn (the team restarted it): close what was
   * received as its own paragraph, so the next engine's words start a new one.
   */
  flush(): ParagraphPiece[] {
    const rest = this.#turn.slice(this.#closed).trim();
    this.#turn = '';
    this.#closed = 0;
    return rest.length > 0 ? [{ text: rest, final: true, entry: this.#entry++ }] : [];
  }

  /** The engine closed its turn and gave the whole text of it. */
  onTurnEnd(whole: string): ParagraphPiece[] {
    const already = this.#turn.slice(0, this.#closed);
    // The whole turn normally repeats the fragments; if it does not, trust what was already shown.
    const rest = (whole.startsWith(already) ? whole.slice(this.#closed) : this.#closed === 0 ? whole : this.#turn.slice(this.#closed)).trim();
    this.#turn = '';
    this.#closed = 0;
    return rest.length > 0 ? [{ text: rest, final: true, entry: this.#entry++ }] : [];
  }
}

/** Where to close a long paragraph: the last sentence end, else (when very long) the last space. */
function cutPoint(pending: string): number {
  let cut = -1;
  for (const match of pending.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length;
    if (end >= MIN_CLOSE && end < pending.length) cut = end;
  }
  if (cut > 0) return cut;
  if (pending.length < HARD_MAX) return -1;
  const space = pending.lastIndexOf(' ', HARD_MAX);
  return space > MIN_CLOSE ? space + 1 : -1;
}
