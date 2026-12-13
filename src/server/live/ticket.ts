/**
 * The listener's pass to the realtime channel.
 *
 * `POST /api/churches/:slug/listen` is where a phone is checked: the church's
 * languages, a blocked device, the listener limit. The realtime channel is what
 * keeps a language translating, so it must not be reachable around those
 * checks. `/listen` therefore hands out a short signed ticket for this church
 * and this device code, and the channel accepts a listener only with it.
 *
 * The ticket is an expiry and an HMAC over (church, device, expiry), keyed by
 * the server's cookie secret. It is not stored anywhere. It lasts long enough
 * for the channel to reconnect by itself through a whole service.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

export const LISTENER_TICKET_TTL_MS = 12 * 60 * 60 * 1000;

function mac(secret: string, churchId: string, deviceCode: string, expiresAtMs: number): string {
  return createHmac('sha256', secret).update(`listener\n${churchId}\n${deviceCode}\n${String(expiresAtMs)}`).digest('base64url');
}

export function issueListenerTicket(secret: string, churchId: string, deviceCode: string, nowMs = Date.now()): string {
  const expiresAtMs = nowMs + LISTENER_TICKET_TTL_MS;
  return `${expiresAtMs.toString(36)}.${mac(secret, churchId, deviceCode, expiresAtMs)}`;
}

export function verifyListenerTicket(secret: string, churchId: string, deviceCode: string, ticket: string | undefined, nowMs = Date.now()): boolean {
  if (ticket === undefined) return false;
  const [expPart, sig, ...rest] = ticket.split('.');
  if (expPart === undefined || sig === undefined || rest.length > 0) return false;
  const expiresAtMs = Number.parseInt(expPart, 36);
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs < nowMs) return false;
  const expected = Buffer.from(mac(secret, churchId, deviceCode, expiresAtMs));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
