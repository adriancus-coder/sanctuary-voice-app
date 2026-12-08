/**
 * Passkeys in the browser: turns the server's options into what the browser's
 * own passkey dialog needs, and the browser's answer back into plain JSON for
 * the server to verify. Nothing is decided here; the server checks everything.
 */

/** True when this browser (or the Android app's web view) can create and use passkeys. */
export function passkeysSupported(): boolean {
  return typeof window.PublicKeyCredential === 'function' && 'credentials' in navigator;
}

function toBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function toText(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function descriptor(c: PublicKeyCredentialDescriptorJSON): PublicKeyCredentialDescriptor {
  return {
    id: toBytes(c.id),
    type: 'public-key',
    ...(c.transports ? { transports: c.transports as AuthenticatorTransport[] } : {}),
  };
}

/** The person closed the dialog or the device said no: not an error to report in red. */
export function wasCancelled(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError');
}

/** Opens the browser's dialog to create a passkey; resolves with the JSON the server verifies. */
export async function createPasskey(options: PublicKeyCredentialCreationOptionsJSON): Promise<unknown> {
  const publicKey: PublicKeyCredentialCreationOptions = {
    rp: options.rp,
    user: { id: toBytes(options.user.id), name: options.user.name, displayName: options.user.displayName },
    challenge: toBytes(options.challenge),
    pubKeyCredParams: options.pubKeyCredParams.map((p) => ({ type: 'public-key', alg: p.alg })),
    excludeCredentials: (options.excludeCredentials ?? []).map(descriptor),
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.authenticatorSelection ? { authenticatorSelection: options.authenticatorSelection } : {}),
    ...(options.attestation ? { attestation: options.attestation as AttestationConveyancePreference } : {}),
  };
  const created = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!created) throw new DOMException('No passkey was created.', 'NotAllowedError');
  const response = created.response as AuthenticatorAttestationResponse;
  return {
    id: created.id,
    rawId: toText(created.rawId),
    type: created.type,
    clientExtensionResults: created.getClientExtensionResults(),
    ...(created.authenticatorAttachment ? { authenticatorAttachment: created.authenticatorAttachment } : {}),
    response: {
      clientDataJSON: toText(response.clientDataJSON),
      attestationObject: toText(response.attestationObject),
      transports: response.getTransports(),
    },
  };
}

/** Opens the browser's dialog to sign in with a passkey; resolves with the JSON the server verifies. */
export async function usePasskey(options: PublicKeyCredentialRequestOptionsJSON): Promise<unknown> {
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: toBytes(options.challenge),
    allowCredentials: (options.allowCredentials ?? []).map(descriptor),
    ...(options.rpId !== undefined ? { rpId: options.rpId } : {}),
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.userVerification ? { userVerification: options.userVerification as UserVerificationRequirement } : {}),
  };
  const got = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!got) throw new DOMException('No passkey was used.', 'NotAllowedError');
  const response = got.response as AuthenticatorAssertionResponse;
  return {
    id: got.id,
    rawId: toText(got.rawId),
    type: got.type,
    clientExtensionResults: got.getClientExtensionResults(),
    ...(got.authenticatorAttachment ? { authenticatorAttachment: got.authenticatorAttachment } : {}),
    response: {
      clientDataJSON: toText(response.clientDataJSON),
      authenticatorData: toText(response.authenticatorData),
      signature: toText(response.signature),
      ...(response.userHandle ? { userHandle: toText(response.userHandle) } : {}),
    },
  };
}

/** A first guess at a name for a new passkey: the kind of device this is. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return '';
}
