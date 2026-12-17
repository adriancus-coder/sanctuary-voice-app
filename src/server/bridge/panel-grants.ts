/**
 * WORSHIP-TRANSLATE-PANEL: one-time codes that open the live-translation panel
 * inside the worship app's operator screen.
 *
 * The worship app's server asks for one (with the church's pairing token and
 * the person's church-account `sub`) each time its operator screen loads; the
 * panel page, framed by the worship app, trades it once for a team session of
 * that person. A code lasts two minutes, works once, and only its hash is kept,
 * in memory: a restart simply means the worship page asks again.
 */
import { hashToken, issueToken } from '../auth/tokens.ts';

/** How long a code waits for the panel page to use it. */
export const PANEL_CODE_TTL_MS = 2 * 60 * 1000;

export interface PanelGrant {
  readonly accountId: string;
  readonly churchId: string;
  /** The worship app's page origin: the only one allowed to frame the panel and talk to it. */
  readonly origin: string;
  readonly expiresAtMs: number;
}

export class PanelGrants {
  readonly #grants = new Map<string, PanelGrant>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  issue(input: { accountId: string; churchId: string; origin: string }): { code: string; expiresAtMs: number } {
    this.#prune();
    const { token, hash } = issueToken(24);
    const expiresAtMs = this.#now() + PANEL_CODE_TTL_MS;
    this.#grants.set(hash, { ...input, expiresAtMs });
    return { code: token, expiresAtMs };
  }

  /** The origin a live code was given for, without using the code (the page's frame-ancestors). */
  originOf(code: string): string | null {
    const grant = this.#live(code);
    return grant?.origin ?? null;
  }

  /** Uses the code: the grant once, then never again. */
  consume(code: string): PanelGrant | null {
    const grant = this.#live(code);
    if (grant === null) return null;
    this.#grants.delete(hashToken(code));
    return grant;
  }

  #live(code: string): PanelGrant | null {
    if (code.length < 16 || code.length > 128) return null;
    const grant = this.#grants.get(hashToken(code));
    if (!grant) return null;
    if (grant.expiresAtMs <= this.#now()) {
      this.#grants.delete(hashToken(code));
      return null;
    }
    return grant;
  }

  #prune(): void {
    const now = this.#now();
    for (const [hash, grant] of this.#grants) if (grant.expiresAtMs <= now) this.#grants.delete(hash);
  }
}
