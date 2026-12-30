/**
 * A church's generated / owner-edited interface strings, for languages added
 * beyond the built-in catalogs. For a built-in language only reviewed (owner
 * edited) strings are served; for any other language the generated drafts are
 * served too (see i18n/generate.ts), since listeners need them at once and
 * nobody may be around to review them mid-service.
 */
import type { DB } from '../db/db.ts';
import { nowIso } from '../ids.ts';
import type { Strings } from '../../i18n/catalog.ts';
import { builtInLocale } from '../../i18n/resolve.ts';

export interface InterfaceStringRow {
  readonly key: string;
  readonly value: string;
  readonly reviewed: boolean;
}

interface Row {
  key: string;
  value: string;
  reviewed: number;
}

export class InterfaceStringStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  /** The reviewed overrides for a language, as a flat map the resolver can overlay. */
  reviewedBundle(churchId: string, lang: string): Strings {
    const rows = this.#db
      .prepare('SELECT key, value FROM interface_string WHERE church_id = ? AND lang = ? AND reviewed = 1')
      .all(churchId, lang) as Pick<Row, 'key' | 'value'>[];
    const out: Strings = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  /** Every string for a language, generated drafts included, as a flat map. */
  bundle(churchId: string, lang: string): Strings {
    const rows = this.#db
      .prepare('SELECT key, value FROM interface_string WHERE church_id = ? AND lang = ?')
      .all(churchId, lang) as Pick<Row, 'key' | 'value'>[];
    const out: Strings = {};
    for (const r of rows) out[r.key] = r.value;
    return out;
  }

  /** What the church's bundle carries: reviewed edits over a built-in catalog, generated drafts for any other. */
  overrides(churchId: string, lang: string): Strings {
    const code = lang.toLowerCase();
    return builtInLocale(code) !== null ? this.reviewedBundle(churchId, code) : this.bundle(churchId, code);
  }

  /** Everything for a language (reviewed or not), for the owner's review screen. */
  listForReview(churchId: string, lang: string): InterfaceStringRow[] {
    const rows = this.#db
      .prepare('SELECT key, value, reviewed FROM interface_string WHERE church_id = ? AND lang = ? ORDER BY key')
      .all(churchId, lang) as Row[];
    return rows.map((r) => ({ key: r.key, value: r.value, reviewed: r.reviewed === 1 }));
  }

  upsertMany(churchId: string, lang: string, entries: readonly { key: string; value: string; reviewed?: boolean }[]): void {
    const now = nowIso();
    const stmt = this.#db.prepare(
      `INSERT INTO interface_string (church_id, lang, key, value, reviewed, updated_at)
       VALUES (@churchId, @lang, @key, @value, @reviewed, @now)
       ON CONFLICT(church_id, lang, key) DO UPDATE SET value = @value, reviewed = @reviewed, updated_at = @now`,
    );
    const tx = this.#db.transaction(() => {
      for (const e of entries) stmt.run({ churchId, lang, key: e.key, value: e.value, reviewed: e.reviewed ? 1 : 0, now });
    });
    tx();
  }

  /** Languages this church has any generated/edited strings for. */
  languages(churchId: string): string[] {
    const rows = this.#db.prepare('SELECT DISTINCT lang FROM interface_string WHERE church_id = ? ORDER BY lang').all(churchId) as { lang: string }[];
    return rows.map((r) => r.lang);
  }
}
