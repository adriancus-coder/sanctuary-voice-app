/**
 * A church's event languages (the target languages it offers listeners, shown as
 * the buttons on the choose-language screen) and its live settings (voice preset,
 * listener limit). Both are church-scoped, like everything else.
 */
import { DEFAULT_SILENCE_MODE, silenceMode, type SilenceMode } from '../../lib/silence-saving.ts';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { DB } from '../db/db.ts';
import { nowIso } from '../ids.ts';
import { normaliseVoice } from '../../lib/voices.ts';
import { assertValidLanguage } from './language-code.ts';

export interface ChurchLanguage {
  readonly code: string;
  readonly nativeName: string | null;
  readonly position: number;
  /** The voice its translation is spoken in (src/lib/voices.ts); null = the speaker's own. */
  readonly voice: string | null;
}

interface LanguageRow {
  code: string;
  native_name: string | null;
  position: number;
  voice: string | null;
}

export class ChurchLanguageStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  list(churchId: string): ChurchLanguage[] {
    const rows = this.#db
      .prepare('SELECT code, native_name, position, voice FROM church_language WHERE church_id = ? ORDER BY position, code')
      .all(churchId) as LanguageRow[];
    return rows.map((r) => ({ code: r.code, nativeName: r.native_name, position: r.position, voice: normaliseVoice(r.voice) }));
  }

  /** Replaces the whole ordered list in one transaction; positions follow the array order. A language that stays keeps its voice. */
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
      const voices = new Map(this.list(churchId).map((l) => [l.code, l.voice]));
      this.#db.prepare('DELETE FROM church_language WHERE church_id = ?').run(churchId);
      const insert = this.#db.prepare('INSERT INTO church_language (church_id, code, native_name, position, voice, created_at) VALUES (?, ?, ?, ?, ?, ?)');
      clean.forEach((l, i) => {
        insert.run(churchId, l.code, l.nativeName, i, voices.get(l.code) ?? null, now);
      });
    });
    tx();
    return this.list(churchId);
  }

  voiceOf(churchId: string, code: string): string | null {
    const row = this.#db.prepare('SELECT voice FROM church_language WHERE church_id = ? AND code = ?').get(churchId, code) as { voice: string | null } | undefined;
    return normaliseVoice(row?.voice);
  }

  /** Sets the voice of one event language; false when the church does not have that language. */
  setVoice(churchId: string, code: string, voice: string | null): boolean {
    return this.#db.prepare('UPDATE church_language SET voice = ? WHERE church_id = ? AND code = ?').run(normaliseVoice(voice), churchId, code).changes > 0;
  }

  /**
   * Adds one language at the end of the list, leaving the others as they are, so
   * it can be done while a service runs without touching anyone already
   * listening. Adding a language the church already has changes nothing.
   */
  add(churchId: string, code: string, nativeName: string | null = null): ChurchLanguage[] {
    const clean = assertValidLanguage(code);
    const tx = this.#db.transaction(() => {
      const exists = this.#db.prepare('SELECT 1 FROM church_language WHERE church_id = ? AND code = ?').get(churchId, clean);
      if (exists !== undefined) return;
      const row = this.#db.prepare('SELECT COALESCE(MAX(position), -1) AS last FROM church_language WHERE church_id = ?').get(churchId) as { last: number };
      this.#db
        .prepare('INSERT INTO church_language (church_id, code, native_name, position, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(churchId, clean, nativeName, row.last + 1, nowIso());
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
  /**
   * The installed app plays translated sound only while wired or Bluetooth
   * headphones are connected. Browsers and line-out pages are not affected.
   */
  readonly requireHeadphones: boolean;
  /** Pause the speech translation while the worship app has a song on screen. */
  readonly pauseAtSongs: boolean;
  /**
   * While a song is on, listeners and line-outs may also hear the operator's own
   * sound (the mixer's music and singing) under the song voice. Off by default.
   */
  readonly songOriginal: boolean;
  /**
   * "Arată steaguri la limbi": a small flag beside each language on the
   * listener, line-out and team screens. Off shows the language code instead.
   */
  readonly showFlags: boolean;
  /**
   * The languages the church's speakers use, the usual one first (audit H10).
   * Empty means the built-in default (Romanian, then Norwegian).
   */
  readonly speakerLanguages: readonly string[];
  /** GEMINI-SAVE: USD per engine-minute as the owner entered it; null = no cost estimate. */
  readonly engineMinutePrice: number | null;
  /** GEMINI-SAVE: engine-minutes a month to be warned about (from 80 %); null = no warning. */
  readonly engineMinutesWarning: number | null;
  /** SILENCE-GENTLE: "Economie la liniște". */
  readonly silenceMode: SilenceMode;
}

/** A partial update; an explicit `undefined` leaves a field unchanged. */
export interface ChurchSettingsPatch {
  readonly voiceName?: string | null | undefined;
  readonly listenerLimit?: number | null | undefined;
  readonly bridgeText?: boolean | undefined;
  readonly requireHeadphones?: boolean | undefined;
  readonly pauseAtSongs?: boolean | undefined;
  readonly songOriginal?: boolean | undefined;
  readonly showFlags?: boolean | undefined;
  readonly speakerLanguages?: readonly string[] | undefined;
  readonly engineMinutePrice?: number | null | undefined;
  readonly engineMinutesWarning?: number | null | undefined;
  readonly silenceMode?: SilenceMode | undefined;
}

interface SettingsRow {
  voice_name: string | null;
  listener_limit: number | null;
  bridge_text: number;
  require_headphones: number;
  pause_at_songs: number;
  song_original: number;
  show_flags: number;
  speaker_languages: string | null;
  engine_minute_price: number | null;
  engine_minutes_warning: number | null;
  silence_mode: string;
}

/** At most this many speaker languages: the engine only needs the likely ones. */
export const MAX_SPEAKER_LANGUAGES = 4;

/** Validates, lower-cases and de-duplicates a speaker-language list, keeping its order. */
export function cleanSpeakerLanguages(codes: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of codes) {
    const code = assertValidLanguage(c);
    if (!out.includes(code)) out.push(code);
  }
  if (out.length > MAX_SPEAKER_LANGUAGES) throw new Error(`at most ${String(MAX_SPEAKER_LANGUAGES)} speaker languages`);
  return out;
}

function parseSpeakerLanguages(raw: string | null): string[] {
  return (raw ?? '').split(',').filter((c) => c.length > 0);
}

const DEFAULT_SETTINGS: ChurchSettings = { voiceName: null, listenerLimit: null, bridgeText: true, requireHeadphones: true, pauseAtSongs: true, songOriginal: false, showFlags: true, speakerLanguages: [], engineMinutePrice: null, engineMinutesWarning: null, silenceMode: DEFAULT_SILENCE_MODE };

export class ChurchSettingsStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  get(churchId: string): ChurchSettings {
    const row = this.#db.prepare('SELECT voice_name, listener_limit, bridge_text, require_headphones, pause_at_songs, song_original, show_flags, speaker_languages, engine_minute_price, engine_minutes_warning, silence_mode FROM church_settings WHERE church_id = ?').get(churchId) as SettingsRow | undefined;
    if (!row) return DEFAULT_SETTINGS;
    return { voiceName: row.voice_name, listenerLimit: row.listener_limit, bridgeText: row.bridge_text === 1, requireHeadphones: row.require_headphones === 1, pauseAtSongs: row.pause_at_songs === 1, songOriginal: row.song_original === 1, showFlags: row.show_flags === 1, speakerLanguages: parseSpeakerLanguages(row.speaker_languages), engineMinutePrice: row.engine_minute_price, engineMinutesWarning: row.engine_minutes_warning, silenceMode: silenceMode(row.silence_mode) };
  }

  update(churchId: string, patch: ChurchSettingsPatch): ChurchSettings {
    const current = this.get(churchId);
    const next: ChurchSettings = {
      voiceName: patch.voiceName !== undefined ? patch.voiceName : current.voiceName,
      listenerLimit: patch.listenerLimit !== undefined ? patch.listenerLimit : current.listenerLimit,
      bridgeText: patch.bridgeText ?? current.bridgeText,
      requireHeadphones: patch.requireHeadphones ?? current.requireHeadphones,
      pauseAtSongs: patch.pauseAtSongs ?? current.pauseAtSongs,
      songOriginal: patch.songOriginal ?? current.songOriginal,
      showFlags: patch.showFlags ?? current.showFlags,
      speakerLanguages: patch.speakerLanguages !== undefined ? cleanSpeakerLanguages(patch.speakerLanguages) : current.speakerLanguages,
      engineMinutePrice: patch.engineMinutePrice !== undefined ? patch.engineMinutePrice : current.engineMinutePrice,
      engineMinutesWarning: patch.engineMinutesWarning !== undefined ? patch.engineMinutesWarning : current.engineMinutesWarning,
      silenceMode: patch.silenceMode ?? current.silenceMode,
    };
    this.#db
      .prepare(
        `INSERT INTO church_settings (church_id, voice_name, listener_limit, bridge_text, require_headphones, pause_at_songs, song_original, show_flags, speaker_languages, engine_minute_price, engine_minutes_warning, silence_mode, updated_at)
         VALUES (@churchId, @voiceName, @listenerLimit, @bridgeText, @requireHeadphones, @pauseAtSongs, @songOriginal, @showFlags, @speakerLanguages, @engineMinutePrice, @engineMinutesWarning, @silenceMode, @now)
         ON CONFLICT(church_id) DO UPDATE SET voice_name = @voiceName, listener_limit = @listenerLimit, bridge_text = @bridgeText, require_headphones = @requireHeadphones, pause_at_songs = @pauseAtSongs, song_original = @songOriginal, show_flags = @showFlags, speaker_languages = @speakerLanguages, engine_minute_price = @engineMinutePrice, engine_minutes_warning = @engineMinutesWarning, silence_mode = @silenceMode, updated_at = @now`,
      )
      .run({ churchId, voiceName: next.voiceName, listenerLimit: next.listenerLimit, bridgeText: next.bridgeText ? 1 : 0, requireHeadphones: next.requireHeadphones ? 1 : 0, pauseAtSongs: next.pauseAtSongs ? 1 : 0, songOriginal: next.songOriginal ? 1 : 0, showFlags: next.showFlags ? 1 : 0, speakerLanguages: next.speakerLanguages.length > 0 ? next.speakerLanguages.join(',') : null, engineMinutePrice: next.engineMinutePrice, engineMinutesWarning: next.engineMinutesWarning, silenceMode: next.silenceMode, now: nowIso() });
    return next;
  }

  /** The key in this church's line-out links; made on first use. */
  lineOutKey(churchId: string): string {
    const row = this.#db.prepare('SELECT line_out_key FROM church_settings WHERE church_id = ?').get(churchId) as { line_out_key: string | null } | undefined;
    return row?.line_out_key ?? this.resetLineOutKey(churchId);
  }

  /** Replaces the key: links handed out before stop working. */
  resetLineOutKey(churchId: string): string {
    const key = randomBytes(12).toString('base64url');
    this.update(churchId, {}); // makes sure the settings row exists
    this.#db.prepare('UPDATE church_settings SET line_out_key = ?, updated_at = ? WHERE church_id = ?').run(key, nowIso(), churchId);
    return key;
  }

  /** Whether `key` opens this church's line-out. Compared without leaking where it differs. */
  isLineOutKey(churchId: string, key: string | undefined): boolean {
    if (key === undefined || key.length === 0) return false;
    const expected = Buffer.from(this.lineOutKey(churchId));
    const given = Buffer.from(key);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
