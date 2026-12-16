/**
 * A thin wrapper over @simplewebauthn/server so the route handlers depend on a
 * small interface rather than the library directly — which lets tests inject a
 * fake and exercise the full ceremony plumbing (challenge storage, cookie,
 * passkey persistence, counter update, session issue) without a real
 * authenticator. The cryptographic verification itself is delegated to the
 * library and is not re-implemented here.
 *
 * Relying Party ID is the registrable domain (sanctuaryvoice.com) so a passkey
 * made on a test subdomain keeps working in production. The expected origins
 * are the configured public base URL and, when set, the team's own origin
 * (TEAM_ORIGIN, app.sanctuaryvoice.com); the RP ID is a registrable suffix of
 * both, so one passkey signs in on either.
 *
 * Verified against @simplewebauthn/server v13 on 2026-12-07.
 */
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';

export const RP_NAME = 'Sanctuary Voice';

export interface CredentialDescriptor {
  readonly id: string;
  readonly transports?: readonly AuthenticatorTransportFuture[];
}

export interface VerifiedRegistration {
  readonly credentialId: string;
  readonly publicKey: Uint8Array;
  readonly counter: number;
  readonly transports: string[];
  readonly deviceType: string;
  readonly backedUp: boolean;
}

export interface WebAuthnService {
  readonly rpId: string;
  readonly origins: string[];
  registrationOptions(input: {
    accountId: string;
    userName: string;
    userDisplayName: string;
    exclude: readonly CredentialDescriptor[];
  }): Promise<PublicKeyCredentialCreationOptionsJSON>;
  verifyRegistration(input: { response: RegistrationResponseJSON; expectedChallenge: string }): Promise<VerifiedRegistration | null>;
  authenticationOptions(input: { allow?: readonly CredentialDescriptor[] }): Promise<PublicKeyCredentialRequestOptionsJSON>;
  verifyAuthentication(input: {
    response: AuthenticationResponseJSON;
    expectedChallenge: string;
    credential: { id: string; publicKey: Uint8Array; counter: number; transports?: readonly AuthenticatorTransportFuture[] };
  }): Promise<{ newCounter: number } | null>;
}

/** Copies bytes into a fresh Uint8Array backed by a plain ArrayBuffer, which the
 *  library's credential type requires (it is stricter than a plain Uint8Array). */
function toArrayBufferView(u: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(u.byteLength);
  copy.set(u);
  return copy;
}

/**
 * The origin Android reports when a passkey is used inside the app instead of a
 * browser: not the site's address but the app's signing certificate, as
 * `android:apk-key-hash:` followed by the certificate's SHA-256 in base64url.
 * `fingerprint` is that SHA-256 the way `keytool` prints it (hex pairs with colons).
 */
export function androidAppOrigin(fingerprint: string): string {
  const hex = fingerprint.replaceAll(':', '');
  return `android:apk-key-hash:${Buffer.from(hex, 'hex').toString('base64url')}`;
}

export function createWebAuthnService(config: {
  rpId: string;
  /** The web origins a ceremony may come from (the site, and the team's own host when it has one). */
  origins: readonly string[];
  /** SHA-256 fingerprints of the Android app's signing certificates; passkeys used in the app are accepted too. */
  androidFingerprints?: readonly string[];
}): WebAuthnService {
  const rpID = config.rpId;
  const origins = [...config.origins, ...(config.androidFingerprints ?? []).map(androidAppOrigin)];
  return {
    rpId: rpID,
    origins,
    async registrationOptions(input) {
      return generateRegistrationOptions({
        rpName: RP_NAME,
        rpID,
        userName: input.userName,
        userDisplayName: input.userDisplayName,
        userID: new TextEncoder().encode(input.accountId),
        attestationType: 'none',
        excludeCredentials: input.exclude.map((c) => ({ id: c.id, ...(c.transports ? { transports: [...c.transports] } : {}) })),
        authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      });
    },
    async verifyRegistration(input) {
      // The library throws for an answer it refuses (another origin, a stale challenge): that is "not verified", not a fault.
      const result = await verifyRegistrationResponse({
        response: input.response,
        expectedChallenge: input.expectedChallenge,
        expectedOrigin: origins,
        expectedRPID: rpID,
        requireUserVerification: false,
      }).catch(() => null);
      if (result?.verified !== true) return null;
      const info = result.registrationInfo;
      return {
        credentialId: info.credential.id,
        publicKey: info.credential.publicKey,
        counter: info.credential.counter,
        transports: info.credential.transports ? [...info.credential.transports] : [],
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
      };
    },
    async authenticationOptions(input) {
      return generateAuthenticationOptions({
        rpID,
        userVerification: 'preferred',
        ...(input.allow ? { allowCredentials: input.allow.map((c) => ({ id: c.id, ...(c.transports ? { transports: [...c.transports] } : {}) })) } : {}),
      });
    },
    async verifyAuthentication(input) {
      const result = await verifyAuthenticationResponse({
        response: input.response,
        expectedChallenge: input.expectedChallenge,
        expectedOrigin: origins,
        expectedRPID: rpID,
        requireUserVerification: false,
        credential: {
          id: input.credential.id,
          publicKey: toArrayBufferView(input.credential.publicKey),
          counter: input.credential.counter,
          ...(input.credential.transports ? { transports: [...input.credential.transports] } : {}),
        },
      }).catch(() => null);
      if (result?.verified !== true) return null;
      return { newCounter: result.authenticationInfo.newCounter };
    },
  };
}
