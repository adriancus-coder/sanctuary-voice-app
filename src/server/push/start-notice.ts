/**
 * NEXT-START-NOTICE: a notification on the phones that asked for one when the
 * church's live translation starts.
 *
 * - A start is announced once it has run for a minute, so a Start pressed by
 *   mistake reaches nobody.
 * - Stopping and starting again within half an hour is the same event: it is not
 *   announced again. The time is on disk, so a restart of the server keeps it.
 * - A phone that has the page open in front of the person is left out: that page
 *   begins by itself.
 */
import type { DB } from '../db/db.ts';
import type { Logger } from '../logger.ts';
import { encrypt, generateVapidKeys, signingKey, validKeys, vapidHeader, type SubscriptionKeys, type VapidKeys } from './web-push.ts';

export const ANNOUNCE_AFTER_MS = 60_000;
export const SAME_EVENT_MS = 30 * 60_000;
/** After this the news is old: a phone that was off does not get it any more. */
const TTL_SECONDS = 60 * 60;
const SEND_TIMEOUT_MS = 10_000;
const AT_ONCE = 20;
/** Enough for any church; keeps a stranger from filling the disk. */
const MAX_PER_CHURCH = 5000;

/**
 * The browsers' own push services. The address comes from the phone, so only
 * these are accepted: the server never calls an address a stranger made up.
 */
const PUSH_HOSTS = ['fcm.googleapis.com', '.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'];
export function isPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return false;
  return PUSH_HOSTS.some((host) => (host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host));
}

export interface PhoneSubscription {
  readonly endpoint: string;
  readonly keys: SubscriptionKeys;
  readonly language: string;
  readonly deviceCode: string | null;
}
interface Row {
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly language: string;
  readonly device_code: string | null;
}
export interface StartNoticeDeps {
  readonly db: DB;
  readonly log: Logger;
  /** Who sends, for the push services: this server's address. */
  readonly subject: string;
  readonly isRunning: (churchId: string) => boolean;
  /** The devices whose page is open in front of the person now. */
  readonly watching: (churchId: string) => ReadonlySet<string>;
  /** What the notification says to a phone in this language; null when the church is gone. */
  readonly message: (churchId: string, language: string) => { title: string; body: string; url: string; icon: string } | null;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly announceAfterMs?: number;
}

export class StartNotice {
  readonly #d: StartNoticeDeps;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #keys: VapidKeys | null = null;
  readonly #waiting = new Map<string, NodeJS.Timeout>();

  constructor(deps: StartNoticeDeps) {
    this.#d = deps;
    this.#fetch = deps.fetch ?? fetch;
    this.#now = deps.now ?? Date.now;
  }

  /** This server's key pair, made the first time it is needed and kept in the database: a new one would silence every phone. */
  #vapid(): VapidKeys {
    if (this.#keys !== null) return this.#keys;
    const made = generateVapidKeys();
    this.#d.db.prepare('INSERT INTO push_key (id, public_key, private_key) VALUES (1, ?, ?) ON CONFLICT(id) DO NOTHING').run(made.publicKey, made.privateKey);
    const row = this.#d.db.prepare('SELECT public_key, private_key FROM push_key WHERE id = 1').get() as { public_key: string; private_key: string };
    this.#keys = { publicKey: row.public_key, privateKey: row.private_key };
    return this.#keys;
  }

  get publicKey(): string {
    return this.#vapid().publicKey;
  }

  /** Keeps a phone's subscription, or brings its language up to date. False when it cannot be used. */
  subscribe(churchId: string, sub: PhoneSubscription): boolean {
    if (!isPushEndpoint(sub.endpoint) || !validKeys(sub.keys)) return false;
    const { n } = this.#d.db.prepare('SELECT COUNT(*) AS n FROM push_subscription WHERE church_id = ? AND endpoint <> ?').get(churchId, sub.endpoint) as { n: number };
    if (n >= MAX_PER_CHURCH) return false;
    this.#d.db
      .prepare(
        `INSERT INTO push_subscription (church_id, endpoint, p256dh, auth, language, device_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(church_id, endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, language = excluded.language, device_code = excluded.device_code`,
      )
      .run(churchId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, sub.language, sub.deviceCode, new Date(this.#now()).toISOString());
    return true;
  }

  unsubscribe(churchId: string, endpoint: string): void {
    this.#d.db.prepare('DELETE FROM push_subscription WHERE church_id = ? AND endpoint = ?').run(churchId, endpoint);
  }

  /** The live translation started: announced in a minute, if it is still running. */
  started(churchId: string): void {
    clearTimeout(this.#waiting.get(churchId));
    const timer = setTimeout(() => {
      this.#waiting.delete(churchId);
      if (!this.#d.isRunning(churchId)) return;
      void this.announce(churchId).catch((err: unknown) => {
        this.#d.log.warn('start notice failed', { churchId, error: String(err) });
      });
    }, this.#d.announceAfterMs ?? ANNOUNCE_AFTER_MS);
    timer.unref();
    this.#waiting.set(churchId, timer);
  }

  stopped(churchId: string): void {
    const waiting = this.#waiting.get(churchId);
    clearTimeout(waiting);
    this.#waiting.delete(churchId);
    // Only an event that was announced moves the time on: one stopped within its first minute never happened.
    if (waiting === undefined) this.#d.db.prepare('UPDATE push_notice SET last_at = ? WHERE church_id = ?').run(this.#now(), churchId);
  }

  /** Sends it now, unless this is still the event that was announced last. Returns how many phones got it. */
  async announce(churchId: string): Promise<number> {
    const last = this.#d.db.prepare('SELECT last_at FROM push_notice WHERE church_id = ?').get(churchId) as { last_at: number } | undefined;
    if (last !== undefined && this.#now() - last.last_at < SAME_EVENT_MS) return 0;
    this.#d.db.prepare('INSERT INTO push_notice (church_id, last_at) VALUES (?, ?) ON CONFLICT(church_id) DO UPDATE SET last_at = excluded.last_at').run(churchId, this.#now());
    const watching = this.#d.watching(churchId);
    const rows = (this.#d.db.prepare('SELECT endpoint, p256dh, auth, language, device_code FROM push_subscription WHERE church_id = ?').all(churchId) as Row[]).filter(
      (r) => r.device_code === null || !watching.has(r.device_code),
    );
    let sent = 0;
    for (let i = 0; i < rows.length; i += AT_ONCE) {
      const results = await Promise.all(rows.slice(i, i + AT_ONCE).map((row) => this.#send(churchId, row)));
      sent += results.filter(Boolean).length;
    }
    if (rows.length > 0) this.#d.log.info('start notice sent', { churchId, phones: rows.length, sent });
    return sent;
  }

  async #send(churchId: string, row: Row): Promise<boolean> {
    try {
      const message = this.#d.message(churchId, row.language);
      if (message === null) return false;
      const vapid = this.#vapid();
      const res = await this.#fetch(row.endpoint, {
        method: 'POST',
        headers: {
          authorization: vapidHeader(row.endpoint, this.#d.subject, vapid.publicKey, signingKey(vapid), this.#now()),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: String(TTL_SECONDS),
          urgency: 'high',
        },
        body: new Uint8Array(encrypt(JSON.stringify(message), row)),
        redirect: 'error',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      // Gone: the person removed the app or took the permission back.
      if (res.status === 404 || res.status === 410) this.unsubscribe(churchId, row.endpoint);
      else if (!res.ok) this.#d.log.warn('push service refused a notice', { churchId, status: res.status });
      return res.ok;
    } catch (err) {
      this.#d.log.warn('push service not reached', { churchId, error: err instanceof Error ? err.name : 'error' });
      return false;
    }
  }
}
