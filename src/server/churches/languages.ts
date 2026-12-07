/**
 * A church's event languages (the target languages it offers listeners, shown as
 * the buttons on the choose-language screen) and its live settings (voice preset,
 * listener limit). Both are church-scoped, like everything else.
 */
import type { DB } from '../db/db.ts';
import { nowIso } from '../ids.ts';
import { assertValidLanguage } from './language-code.ts';

export interface ChurchLanguage {
  readonly code: string;
  readonly nativeName: string | null;
  readonly position: number;
}

interface LanguageRow {
  code: string;
  native_name: string | null;
  position: number;
}

export class ChurchLanguageStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  list(churchId: string): ChurchLanguage[] {
    const rows = this.#db
      .prepare('SELECT code, native_name, position FROM church_language WHERE church_id = ? ORDER BY position, code')
      .all(churchId) as LanguageRow[];
    return rows.map((r) => ({ code: r.code, nativeName: r.native_name, position: r.position }));
  }

  /** Replaces the whole ordered list in one transaction; positions follow the array order. */
  set(churchId: string, languages: readonly { code: string; nativeName?: string | null }[]): ChurchLanguage[] {
    const now = nowIso();
    const seen = new Set<string>();
    const clean = languages.map((l) => {
      const code = assertValidLanguage(l.code);
      if (seen.has(code)) throw new Error(`duplicate language: ${code}`);
      seen.add(code);
      return { code, nativeName: l.nativeName ?? null };
    });
    const tx = this.#db.transaction(() => {
      this.#db.prepare('DELETE FROM church_language WHERE church_id = ?').run(churchId);
      const insert = this.#db.prepare('INSERT INTO church_language (church_id, code, native_name, position, created_at) VALUES (?, ?, ?, ?, ?)');
      clean.forEach((l, i) => {
        insert.run(churchId, l.code, l.nativeName, i, now);
      });
    });
    tx();
    return this.list(churchId);
  }
}

export interface ChurchSettings {
  readonly voiceName: string | null;
  readonly listenerLimit: number | null;
  /** Send live translation text to the worship app's translation screens too. */
  readonly bridgeText: boolean;
}

/** A partial update; an explicit `undefined` leaves a field unchanged. */
export interface ChurchSettingsPatch {
  readonly voiceName?: string | null | undefined;
  readonly listenerLimit?: number | null | undefined;
  readonly bridgeText?: boolean | undefined;
}

interface SettingsRow {
  voice_name: string | null;
  listener_limit: number | null;
  bridge_text: number;
}

const DEFAULT_SETTINGS: ChurchSettings = { voiceName: null, listenerLimit: null, bridgeText: true };

export class ChurchSettingsStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  get(churchId: string): ChurchSettings {
    const row = this.#db.prepare('SELECT voice_name, listener_limit, bridge_text FROM church_settings WHERE church_id = ?').get(churchId) as SettingsRow | undefined;
    if (!row) return DEFAULT_SETTINGS;
    return { voiceName: row.voice_name, listenerLimit: row.listener_limit, bridgeText: row.bridge_text === 1 };
  }

  update(churchId: string, patch: ChurchSettingsPatch): ChurchSettings {
    const current = this.get(churchId);
    const next: ChurchSettings = {
      voiceName: patch.voiceName !== undefined ? patch.voiceName : current.voiceName,
      listenerLimit: patch.listenerLimit !== undefined ? patch.listenerLimit : current.listenerLimit,
      bridgeText: patch.bridgeText ?? current.bridgeText,
    };
    this.#db
      .prepare(
        `INSERT INTO church_settings (church_id, voice_name, listener_limit, bridge_text, updated_at)
         VALUES (@churchId, @voiceName, @listenerLimit, @bridgeText, @now)
         ON CONFLICT(church_id) DO UPDATE SET voice_name = @voiceName, listener_limit = @listenerLimit, bridge_text = @bridgeText, updated_at = @now`,
      )
      .run({ churchId, voiceName: next.voiceName, listenerLimit: next.listenerLimit, bridgeText: next.bridgeText ? 1 : 0, now: nowIso() });
    return next;
  }
}
