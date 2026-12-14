/**
 * Song translations on disk, so a song sung again (next week, or after the
 * worship app reconnects, or after a restart) costs no request.
 *
 * Each row is one part of a song (its title, a section name or a section's
 * lyrics) in one language, kept by the SHA-256 of the source text, the source
 * and target language, the model and the glossary terms that were used for
 * it. The lyrics are the church's own content: they are stored with the
 * church and deleted with it (ON DELETE CASCADE), and nowhere else.
 */
import { createHash } from 'node:crypto';
import type { DB } from '../db/db.ts';
import { nowIso } from '../ids.ts';
import type { GlossaryHint } from '../glossary/glossary.ts';

export type SongPartKind = 'title' | 'label' | 'section';

export interface SongPartKey {
  readonly churchId: string;
  readonly kind: SongPartKind;
  readonly text: string;
  readonly source: string;
  readonly target: string;
  readonly model: string;
  /** See `glossaryKey`. */
  readonly glossary: string;
}

export function textHash(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * What the glossary contributed to a translation: a hash of the terms that
 * occur in the text for that language, or '' when none do. Editing a term
 * that does not occur in a text leaves that text's entries as they are.
 */
export function glossaryKey(hints: readonly GlossaryHint[]): string {
  if (hints.length === 0) return '';
  const terms = hints.map((h) => JSON.stringify([Object.entries(h.forms).sort(([a], [b]) => a.localeCompare(b)), h.note ?? null])).sort();
  return createHash('sha256').update(terms.join('\n'), 'utf8').digest('hex').slice(0, 32);
}

export class SongTranslationStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  get(key: SongPartKey): string | undefined {
    const args = [key.churchId, key.kind, textHash(key.text), key.source, key.target, key.model, key.glossary];
    const row = this.#db
      .prepare('SELECT translation, used_at FROM song_translation WHERE church_id = ? AND kind = ? AND text_hash = ? AND source_lang = ? AND target_lang = ? AND model = ? AND glossary = ?')
      .get(...args) as { translation: string; used_at: string } | undefined;
    if (!row) return undefined;
    // Note the use at most once a day: what is never sung again can be told apart.
    const today = nowIso().slice(0, 10);
    if (!row.used_at.startsWith(today)) {
      this.#db.prepare('UPDATE song_translation SET used_at = ? WHERE church_id = ? AND kind = ? AND text_hash = ? AND source_lang = ? AND target_lang = ? AND model = ? AND glossary = ?').run(nowIso(), ...args);
    }
    return row.translation;
  }

  put(key: SongPartKey, translation: string): void {
    const now = nowIso();
    this.#db
      .prepare(
        `INSERT INTO song_translation (church_id, kind, text_hash, source_lang, target_lang, model, glossary, translation, created_at, used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT DO UPDATE SET translation = excluded.translation, used_at = excluded.used_at`,
      )
      .run(key.churchId, key.kind, textHash(key.text), key.source, key.target, key.model, key.glossary, translation, now, now);
  }

  /** How many parts are kept for a church (for the tests and the docs). */
  count(churchId: string): number {
    return (this.#db.prepare('SELECT COUNT(*) AS n FROM song_translation WHERE church_id = ?').get(churchId) as { n: number }).n;
  }

  songLanguage(churchId: string): string | null {
    const row = this.#db.prepare('SELECT lang FROM song_language WHERE church_id = ?').get(churchId) as { lang: string } | undefined;
    return row?.lang ?? null;
  }

  setSongLanguage(churchId: string, lang: string): void {
    this.#db
      .prepare('INSERT INTO song_language (church_id, lang, updated_at) VALUES (?, ?, ?) ON CONFLICT(church_id) DO UPDATE SET lang = excluded.lang, updated_at = excluded.updated_at')
      .run(churchId, lang, nowIso());
  }
}
