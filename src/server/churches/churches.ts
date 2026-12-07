/**
 * The church model. A church is the top-level tenant: every other row and every
 * live room belongs to one. It has a stable `slug` that forms its permanent
 * listener address (sanctuaryvoice.com/<slug>) — the printed QR never changes,
 * so the slug is validated strictly and, once set, is not part of ordinary edits.
 */
import type { DB } from '../db/db.ts';
import { conflict, badRequest } from '../errors.ts';
import { newId, nowIso } from '../ids.ts';

export interface Church {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface ChurchRow {
  id: string;
  slug: string;
  name: string;
  created_at: string;
  updated_at: string;
}

const rowToChurch = (r: ChurchRow): Church => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])?$/;
/** Reserved so a church slug can never shadow an app route under the public origin. */
const RESERVED_SLUGS = new Set([
  'api', 'app', 'admin', 'team', 'static', 'assets', 'health', 'auth', 'sign-in', 'signin',
  'invite', 'settings', 'operator', 'listen', 'line-out', 'lineout', 'design', 'docs', 'www', 'public',
]);

/** Turns a display name into a candidate slug (letters, digits, single hyphens). */
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

export function assertValidSlug(slug: string): void {
  if (!SLUG_RE.test(slug)) {
    throw badRequest('A church address uses 2–40 lowercase letters, digits and hyphens, and cannot start or end with a hyphen.', { slug });
  }
  if (RESERVED_SLUGS.has(slug)) throw conflict(`"${slug}" is reserved and cannot be used as a church address.`, 'slug_reserved');
}

export class ChurchStore {
  readonly #db: DB;
  constructor(db: DB) {
    this.#db = db;
  }

  create(input: { name: string; slug?: string }): Church {
    const name = input.name.trim();
    if (name.length < 2) throw badRequest('A church needs a name of at least 2 characters.', { name: 'Too short.' });
    const slug = (input.slug ?? slugify(name)).trim();
    assertValidSlug(slug);
    if (this.getBySlug(slug)) throw conflict(`The address "${slug}" is already taken.`, 'slug_taken');
    const now = nowIso();
    const church: Church = { id: newId('ch'), slug, name, createdAt: now, updatedAt: now };
    this.#db
      .prepare('INSERT INTO church (id, slug, name, created_at, updated_at) VALUES (@id, @slug, @name, @createdAt, @updatedAt)')
      .run(church);
    return church;
  }

  getById(id: string): Church | undefined {
    const row = this.#db.prepare('SELECT * FROM church WHERE id = ?').get(id) as ChurchRow | undefined;
    return row ? rowToChurch(row) : undefined;
  }

  getBySlug(slug: string): Church | undefined {
    const row = this.#db.prepare('SELECT * FROM church WHERE slug = ?').get(slug) as ChurchRow | undefined;
    return row ? rowToChurch(row) : undefined;
  }

  rename(id: string, name: string): Church {
    const trimmed = name.trim();
    if (trimmed.length < 2) throw badRequest('A church needs a name of at least 2 characters.', { name: 'Too short.' });
    const now = nowIso();
    const info = this.#db.prepare('UPDATE church SET name = ?, updated_at = ? WHERE id = ?').run(trimmed, now, id);
    const church = this.getById(id);
    if (info.changes === 0 || !church) throw conflict('That church no longer exists.', 'not_found');
    return church;
  }

  /** Whether any church exists yet — drives the first-run "create your church" flow. */
  isEmpty(): boolean {
    const row = this.#db.prepare('SELECT COUNT(*) AS n FROM church').get() as { n: number };
    return row.n === 0;
  }

  list(): Church[] {
    const rows = this.#db.prepare('SELECT * FROM church ORDER BY created_at ASC').all() as ChurchRow[];
    return rows.map(rowToChurch);
  }
}
