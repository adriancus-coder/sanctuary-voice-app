/**
 * Opaque bearer tokens (sessions, invitations, password resets). The caller
 * holds the raw token; the database holds only its SHA-256, so a database leak
 * does not yield usable tokens. Lookups hash the presented token and compare.
 */
import { createHash } from 'node:crypto';
import { newSecret } from '../ids.ts';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url');
}

export interface IssuedToken {
  /** Given to the client once; never stored. */
  readonly token: string;
  /** Stored in the database in place of the token. */
  readonly hash: string;
}

export function issueToken(bytes = 32): IssuedToken {
  const token = newSecret(bytes);
  return { token, hash: hashToken(token) };
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export function isEmail(email: string): boolean {
  return EMAIL_RE.test(email.trim());
}
