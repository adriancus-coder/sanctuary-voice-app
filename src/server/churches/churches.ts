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
  /** DEMO-CHURCH: the demo's last day (YYYY-MM-DD, Europe/Oslo), from the church account; null = not a demo. */
  readonly demoUntil: string | null;
  /** Minutes of live translation allowed per day (Europe/Oslo); null = no limit. */
  readonly liveMinutesPerDay: number | null;
  /** CHURCH-ICON: the church's own home-screen icon set (src/lib/church-icon.ts); null = the usual mark. */
  readonly appIcon: string | null;
}

/** What the church account says about a church (claim `church_info`). */
export interface DemoInfo {
  readonly demoUntil: string | null;
  readonly liveMinutesPerDay: number | null;
}

interface ChurchRow {
  id: string;
  slug: string;
  name: string;
  created_at: string;
  updated_at: string;
  demo_until: string | null;
  live_minutes_per_day: number | null;
  app_icon: string | null;
}

const rowToChurch = (r: ChurchRow): Church => ({
  id: r.id,
  slug: r.slug,
  name: r.name,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  demoUntil: r.demo_until,
  liveMinutesPerDay: r.live_minutes_per_day,
  appIcon: r.app_icon,
});

/** A church with its demo row (DEMO-CHURCH), if any. */
const SELECT = 'SELECT c.*, d.demo_until, d.live_minutes_per_day FROM church c LEFT JOIN church_demo d ON d.church_id = c.id';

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
    const church: Church = { id: newId('ch'), slug, name, createdAt: now, updatedAt: now, demoUntil: null, liveMinutesPerDay: null, appIcon: null };
    this.#db
      .prepare('INSERT INTO church (id, slug, name, created_at, updated_at) VALUES (@id, @slug, @name, @createdAt, @updatedAt)')
      .run(church);
    return church;
  }

  /** DEMO-CHURCH: stores what the church account says; returns the church as it is now. */
  setDemo(id: string, info: DemoInfo): Church | undefined {
    const current = this.getById(id);
    if (!current) return undefined;
    const limit = info.demoUntil !== null ? info.liveMinutesPerDay : null;
    if (current.demoUntil === info.demoUntil && current.liveMinutesPerDay === limit) return current;
    if (info.demoUntil === null) this.#db.prepare('DELETE FROM church_demo WHERE church_id = ?').run(id);
    else {
      this.#db
        .prepare(
          `INSERT INTO church_demo (church_id, demo_until, live_minutes_per_day) VALUES (?, ?, ?)
           ON CONFLICT (church_id) DO UPDATE SET demo_until = excluded.demo_until, live_minutes_per_day = excluded.live_minutes_per_day`,
        )
        .run(id, info.demoUntil, limit);
    }
    return this.getById(id);
  }

  getById(id: string): Church | undefined {
    const row = this.#db.prepare(`${SELECT} WHERE c.id = ?`).get(id) as ChurchRow | undefined;
    return row ? rowToChurch(row) : undefined;
  }

  getBySlug(slug: string): Church | undefined {
    const row = this.#db.prepare(`${SELECT} WHERE c.slug = ?`).get(slug) as ChurchRow | undefined;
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
    const rows = this.#db.prepare(`${SELECT} ORDER BY c.created_at ASC`).all() as ChurchRow[];
    return rows.map(rowToChurch);
  }
}
