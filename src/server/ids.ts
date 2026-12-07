/**
 * Identifier and short-code generation, and a couple of time helpers.
 *
 * Record ids are URL-safe, sortable-enough and collision-resistant: a type
 * prefix (so an id is self-describing in logs) plus 120 bits of randomness in
 * Crockford base32. Human-facing codes (device codes, invitation tokens) have
 * their own alphabets and are generated here too so the rules live in one place.
 */
import { randomBytes, randomInt } from 'node:crypto';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // no I, L, O, U — unambiguous

function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += CROCKFORD.charAt((value >>> bits) & 31);
    }
  }
  if (bits > 0) out += CROCKFORD.charAt((value << (5 - bits)) & 31);
  return out;
}

/** A prefixed random id, e.g. `ch_8Z9...` (15 random bytes → 24 base32 chars). */
export function newId(prefix: string): string {
  return `${prefix}_${base32(randomBytes(15))}`;
}

/**
 * A short device code shown to a listener, e.g. "A7K3". Four characters from an
 * alphabet with no easily confused glyphs, so it can be read aloud and typed.
 */
const DEVICE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0, 1
export function newDeviceCode(length = 4): string {
  let out = '';
  for (let i = 0; i < length; i++) out += DEVICE_ALPHABET.charAt(randomInt(DEVICE_ALPHABET.length));
  return out;
}

/** A long, opaque, URL-safe secret for session tokens and invitation links. */
export function newSecret(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function nowIso(now: Date = new Date()): string {
  return now.toISOString();
}
