/**
 * Web push with node:crypto only: VAPID (RFC 8292, an ES256 JWT) and the
 * aes128gcm message encryption (RFC 8291 / 8188). Ported from the worship app's
 * lib/push.js, which runs it in production.
 */
import { createCipheriv, createDecipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type KeyObject } from 'node:crypto';

const JWT_TTL_SECONDS = 12 * 60 * 60;

export interface VapidKeys {
  /** The 65-byte uncompressed point, base64url: what a browser subscribes with. */
  readonly publicKey: string;
  readonly privateKey: string;
}
export interface SubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

export function generateVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const d = privateKey.export({ format: 'jwk' }).d;
  if (d === undefined) throw new Error('no private key');
  return { publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-65).toString('base64url'), privateKey: d };
}

export function signingKey(keys: VapidKeys): KeyObject {
  const pub = Buffer.from(keys.publicKey, 'base64url');
  return createPrivateKey({
    format: 'jwk',
    key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33, 65).toString('base64url'), d: keys.privateKey },
  });
}

/** `Authorization: vapid t=<jwt>, k=<public key>` for one push service. */
export function vapidHeader(endpoint: string, subject: string, publicKey: string, key: KeyObject, now: number): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + JWT_TTL_SECONDS, sub: subject })}`;
  const signature = sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  return `vapid t=${head}.${signature}, k=${publicKey}`;
}

const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer => Buffer.from(hkdfSync('sha256', ikm, salt, info, length));

function contentKeys(authSecret: Buffer, shared: Buffer, clientPub: Buffer, serverPub: Buffer, salt: Buffer): { key: Buffer; nonce: Buffer } {
  const ikm = hkdf(authSecret, shared, Buffer.concat([Buffer.from('WebPush: info\0'), clientPub, serverPub]), 32);
  return { key: hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), nonce: hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12) };
}

export function validKeys(keys: SubscriptionKeys): boolean {
  if (Buffer.from(keys.auth, 'base64url').length !== 16) return false;
  try {
    // Fails for a point that is not on the curve, which could never be encrypted for.
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    ecdh.computeSecret(Buffer.from(keys.p256dh, 'base64url'));
    return true;
  } catch {
    return false;
  }
}

/** The encrypted body for one subscription. */
export function encrypt(payload: string, keys: SubscriptionKeys): Buffer {
  const clientPub = Buffer.from(keys.p256dh, 'base64url');
  const ecdh = createECDH('prime256v1');
  const serverPub = ecdh.generateKeys();
  const salt = randomBytes(16);
  const { key, nonce } = contentKeys(Buffer.from(keys.auth, 'base64url'), ecdh.computeSecret(clientPub), clientPub, serverPub, salt);
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  // One record, ended by its delimiter byte.
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([serverPub.length]), serverPub, body]);
}

/** The phone's side, for tests: opens what `encrypt` made. */
export function decrypt(message: Buffer, clientPrivateKey: Buffer, auth: string): string {
  const salt = message.subarray(0, 16);
  const end = 21 + (message[20] ?? 0);
  const serverPub = message.subarray(21, end);
  const body = message.subarray(end);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(clientPrivateKey);
  const { key, nonce } = contentKeys(Buffer.from(auth, 'base64url'), ecdh.computeSecret(serverPub), ecdh.getPublicKey(), serverPub, salt);
  const decipher = createDecipheriv('aes-128-gcm', key, nonce);
  decipher.setAuthTag(body.subarray(body.length - 16));
  const plain = Buffer.concat([decipher.update(body.subarray(0, body.length - 16)), decipher.final()]);
  return plain.subarray(0, plain.length - 1).toString();
}
