/**
 * Password hashing with scrypt (built into Node — no native dependency). The
 * stored string is self-describing: `scrypt$N$r$p$salt$hash`, all base64url, so
 * parameters can be raised later without a migration. Verification is constant
 * time and never throws on a bad stored value — it returns false.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { badRequest } from '../errors.ts';

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

const N = 16_384; // CPU/memory cost
const R = 8;
const P = 1;
const KEYLEN = 32;
const SALT_BYTES = 16;

export const MIN_PASSWORD_LENGTH = 10;

export function assertStrongPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw badRequest(`Use a password of at least ${String(MIN_PASSWORD_LENGTH)} characters.`, { password: 'Too short.' });
  }
  if (password.length > 200) throw badRequest('That password is too long.', { password: 'Too long.' });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${String(N)}$${String(R)}$${String(P)}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltStr = parts[4];
  const hashStr = parts[5];
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || saltStr === undefined || hashStr === undefined) return false;
  try {
    const salt = Buffer.from(saltStr, 'base64url');
    const expected = Buffer.from(hashStr, 'base64url');
    const derived = await scrypt(password, salt, expected.length, { N: n, r, p, maxmem: 64 * 1024 * 1024 });
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
