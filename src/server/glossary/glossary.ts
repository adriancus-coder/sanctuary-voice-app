/**
 * The church's glossary (audit H8): biblical names, theological and liturgical
 * terms and the church's own expressions, each with the form the church wants
 * in every language it uses. It is fed to every prompt that produces text or
 * speech for listeners, so "Duhul Sfânt" is always "the Holy Spirit" and never
 * "the Saint Ghost".
 *
 * An entry is a concept, not a source→target pair: `forms` holds its agreed
 * form per language ({ ro: "Cina Domnului", en: "the Lord's Supper", … }), so
 * the same entry works whichever language the preacher, a notice or a song is
 * in.
 *
 * Two ways in, sized for a real-time pipeline:
 *  - text prompts (notices, "Alt mesaj", songs) get only the entries whose
 *    words occur in the text being translated (`matchEntries`), so the prompt
 *    stays small;
 *  - the live speech engine cannot know the text in advance, so it gets one
 *    instruction per target language with every entry that has a form in that
 *    language, capped in count and size (`liveInstruction`).
 */
import type { DB } from '../db/db.ts';
import { badRequest, notFound } from '../errors.ts';
import { newId, nowIso } from '../ids.ts';
import { STARTER_GLOSSARY } from './starter.ts';

export interface GlossaryEntry {
  readonly id: string;
  /** The agreed form per language, keyed by base language code ("ro", "en", "nb"). */
  readonly forms: Readonly<Record<string, string>>;
  /** For the team and the model: when to use it, what to avoid. */
  readonly note: string | null;
}

/** What a text prompt is given for one entry. */
export interface GlossaryHint {
  readonly forms: Readonly<Record<string, string>>;
  readonly note?: string;
}

export const MAX_ENTRIES = 500;
export const MAX_FORM_LENGTH = 120;
export const MAX_NOTE_LENGTH = 200;
/** At most this many entries go into one text prompt. */
export const MAX_TEXT_HINTS = 40;
/** The live instruction is capped so a big glossary cannot slow down every (re)connect. */
export const MAX_LIVE_TERMS = 150;
export const MAX_LIVE_CHARS = 6000;

/** "nb-NO", "no" and "nn" share one column; "en-US" is "en". */
export function glossaryLanguage(code: string): string {
  const base = code.toLowerCase().split('-')[0] ?? code.toLowerCase();
  return base === 'no' || base === 'nn' ? 'nb' : base;
}

/** Lower case, no diacritics ("Împărăția" → "imparatia", "ё" → "е"). */
export function normalise(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

function words(text: string): string[] {
  return normalise(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 0);
}

/**
 * The part of a word that must begin a word of the text. Inflected languages
 * change the ending ("Duhul" → "Duhului", "Domnul" → "Domnului"), so long
 * words drop their last two letters; words of three letters or fewer must
 * match whole.
 */
function stemOf(word: string): { stem: string; whole: boolean } {
  return word.length <= 3 ? { stem: word, whole: true } : { stem: word.slice(0, Math.max(3, word.length - 2)), whole: false };
}

/** Whether every word of `form` occurs (possibly inflected) among `textWords`. */
function formOccurs(form: string, textWords: readonly string[]): boolean {
  const formWords = words(form);
  if (formWords.length === 0) return false;
  return formWords.every((w) => {
    const { stem, whole } = stemOf(w);
    return textWords.some((t) => (whole ? t === stem : t.startsWith(stem)));
  });
}

/**
 * The entries that matter for one text: those with a form (in any language)
 * whose words occur in it. Generous on purpose: an extra line in the prompt
 * costs little, a missed term is the error this exists to prevent.
 */
export function matchEntries(entries: readonly GlossaryEntry[], text: string, limit = MAX_TEXT_HINTS): GlossaryEntry[] {
  const textWords = [...new Set(words(text))];
  if (textWords.length === 0) return [];
  const out: GlossaryEntry[] = [];
  for (const entry of entries) {
    if (Object.values(entry.forms).some((form) => formOccurs(form, textWords))) out.push(entry);
    if (out.length >= limit) break;
  }
  return out;
}

/** The hints for a text prompt: matched entries that have a form in at least one target language. */
export function hintsFor(entries: readonly GlossaryEntry[], text: string, targets: readonly string[]): GlossaryHint[] {
  const wanted = new Set(targets.map(glossaryLanguage));
  return matchEntries(entries, text)
    .filter((e) => Object.keys(e.forms).some((lang) => wanted.has(lang)))
    .map((e) => ({ forms: e.forms, ...(e.note !== null ? { note: e.note } : {}) }));
}

/** The general religious context, said once whatever the glossary holds. */
export const LIVE_CONTEXT =
  'You are interpreting a Christian church service: a sermon, prayers, Bible readings and announcements. Translate faithfully and completely, in a reverent, natural register. When the speaker quotes the Bible, use the wording of the standard Bible translation in the target language, and use the names of biblical people, places and books as that Bible spells them. Do not add, explain or summarise anything.';

/**
 * The system instruction for one live target language: the religious context
 * and the church's terms that have a form in that language, as
 * "other forms → target form". Entries without a form in the target are left
 * out (there is nothing to enforce). Capped by `MAX_LIVE_TERMS` and
 * `MAX_LIVE_CHARS`, earliest entries first.
 */
export function liveInstruction(entries: readonly GlossaryEntry[], target: string): string {
  const lang = glossaryLanguage(target);
  const lines: string[] = [];
  let size = 0;
  for (const entry of entries) {
    const wanted = entry.forms[lang];
    if (wanted === undefined || wanted.trim() === '') continue;
    const others = [...new Set(Object.entries(entry.forms).filter(([l, f]) => l !== lang && f.trim() !== '').map(([, f]) => f.trim()))];
    if (others.length === 0) continue;
    const line = `- ${others.join(' / ')} → ${wanted.trim()}${entry.note !== null ? ` (${entry.note})` : ''}`;
    if (lines.length >= MAX_LIVE_TERMS || size + line.length + 1 > MAX_LIVE_CHARS) break;
    lines.push(line);
    size += line.length + 1;
  }
  if (lines.length === 0) return LIVE_CONTEXT;
  return `${LIVE_CONTEXT}\n\nThis church's glossary. Whenever the speaker uses one of these terms (in any form or inflection), say it in the target language exactly as given after the arrow:\n${lines.join('\n')}`;
}

/** The glossary block of a text prompt's system instruction; empty when there are no hints. */
export function textGlossaryBlock(hints: readonly GlossaryHint[] | undefined): string {
  if (hints === undefined || hints.length === 0) return '';
  const lines = hints.map((h) => {
    const forms = Object.entries(h.forms)
      .filter(([, f]) => f.trim() !== '')
      .map(([lang, f]) => `${lang}: ${f.trim()}`)
      .join(' | ');
    return `- ${forms}${h.note !== undefined ? ` (${h.note})` : ''}`;
  });
  return ` Use this church's glossary: whenever the text contains one of these terms, in any form or inflection, translate it into each target language with the form given for that language code. Quote Bible verses and spell biblical names as the standard Bible of the target language does.\n${lines.join('\n')}\n`;
}

/** A short, stable fingerprint of the hints, so a cached translation is redone when its glossary lines change. */
export function hintsKey(hints: readonly GlossaryHint[]): string {
  return hints.map((h) => `${JSON.stringify(h.forms)}${h.note ?? ''}`).join('\n');
}

// ── Storage ────────────────────────────────────────────────────────────────

interface EntryRow {
  id: string;
  forms: string;
  note: string | null;
}

function parseForms(raw: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    const out: Record<string, string> = {};
    for (const [lang, form] of Object.entries(parsed as Record<string, unknown>)) if (typeof form === 'string') out[lang] = form;
    return out;
  } catch {
    return {};
  }
}

/** Trims, drops empty forms, merges language variants; throws on nothing left or something too long. */
export function cleanForms(input: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [code, raw] of Object.entries(input)) {
    if (!/^[a-z]{2,3}(-[a-z]{2,4})?$/i.test(code)) throw badRequest(`"${code}" is not a language code.`);
    const form = raw.trim().replace(/\s+/g, ' ');
    if (form === '') continue;
    if (form.length > MAX_FORM_LENGTH) throw badRequest(`A term can have at most ${String(MAX_FORM_LENGTH)} characters.`);
    out[glossaryLanguage(code)] = form;
  }
  if (Object.keys(out).length < 2) throw badRequest('Write the term in at least two languages: the one spoken and one it is translated into.');
  return out;
}

function cleanNote(note: string | null | undefined): string | null {
  const n = (note ?? '').trim().replace(/\s+/g, ' ');
  if (n.length > MAX_NOTE_LENGTH) throw badRequest(`A note can have at most ${String(MAX_NOTE_LENGTH)} characters.`);
  return n === '' ? null : n;
}

export class GlossaryStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  /** The church's entries, oldest first (the order the live instruction keeps when it has to cut). */
  list(churchId: string): GlossaryEntry[] {
    const rows = this.#db.prepare('SELECT id, forms, note FROM glossary_entry WHERE church_id = ? ORDER BY created_at, rowid').all(churchId) as EntryRow[];
    return rows.map((r) => ({ id: r.id, forms: parseForms(r.forms), note: r.note }));
  }

  count(churchId: string): number {
    return (this.#db.prepare('SELECT COUNT(*) AS n FROM glossary_entry WHERE church_id = ?').get(churchId) as { n: number }).n;
  }

  add(churchId: string, input: { forms: Readonly<Record<string, string>>; note?: string | null | undefined }): GlossaryEntry {
    if (this.count(churchId) >= MAX_ENTRIES) throw badRequest(`The glossary can hold at most ${String(MAX_ENTRIES)} terms.`);
    const forms = cleanForms(input.forms);
    const note = cleanNote(input.note);
    const now = nowIso();
    const id = newId('gl');
    this.#db
      .prepare('INSERT INTO glossary_entry (id, church_id, forms, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, churchId, JSON.stringify(forms), note, now, now);
    return { id, forms, note };
  }

  update(churchId: string, id: string, input: { forms: Readonly<Record<string, string>>; note?: string | null | undefined }): GlossaryEntry {
    const forms = cleanForms(input.forms);
    const note = cleanNote(input.note);
    const info = this.#db
      .prepare('UPDATE glossary_entry SET forms = ?, note = ?, updated_at = ? WHERE id = ? AND church_id = ?')
      .run(JSON.stringify(forms), note, nowIso(), id, churchId);
    if (info.changes === 0) throw notFound('That term was not found.');
    return { id, forms, note };
  }

  remove(churchId: string, id: string): void {
    const info = this.#db.prepare('DELETE FROM glossary_entry WHERE id = ? AND church_id = ?').run(id, churchId);
    if (info.changes === 0) throw notFound('That term was not found.');
  }

  /**
   * Adds the built-in starter terms the church does not have yet (an entry is
   * already there when any of its forms is, ignoring case and diacritics), so
   * pressing it twice, or after editing a starter term, adds nothing twice.
   * Returns how many were added.
   */
  addStarter(churchId: string): number {
    const known = new Set<string>();
    for (const e of this.list(churchId)) for (const [lang, form] of Object.entries(e.forms)) known.add(`${lang}:${normalise(form)}`);
    const room = MAX_ENTRIES - this.count(churchId);
    const fresh = STARTER_GLOSSARY.filter((s) => !Object.entries(s.forms).some(([lang, form]) => known.has(`${lang}:${normalise(form)}`))).slice(0, Math.max(0, room));
    const insert = this.#db.prepare('INSERT INTO glossary_entry (id, church_id, forms, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
    const now = nowIso();
    this.#db.transaction(() => {
      for (const s of fresh) insert.run(newId('gl'), churchId, JSON.stringify(s.forms), s.note ?? null, now, now);
    })();
    return fresh.length;
  }
}
