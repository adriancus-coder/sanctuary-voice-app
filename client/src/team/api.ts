/**
 * The team app's server calls (operator + sign-in). Cookies carry the session, so
 * every request is same-origin with credentials.
 */
import type { SilenceMode } from '../../../src/lib/silence-saving.ts';
import type { LiveStatusView } from './live-status.ts';
import type { EngineUsageView } from './usage.ts';
import type { ServiceSnapshot, ListenerInfo } from '../listener/realtime.ts';
import type { HelpIssue, HelpStep } from '../../../src/lib/help.ts';

export type { ServiceSnapshot, ListenerInfo };

/** A guest (ROLE-GUEST) may look but not change anything; invitations still give owner or operator. */
export type Role = 'owner' | 'operator' | 'guest';
export interface Account {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: Role;
  readonly hasPassword?: boolean;
  readonly passkeyCount?: number;
  /** DEMO-CHURCH: `demoUntil` is the demo's last day (YYYY-MM-DD); null/absent for a normal church. */
  readonly church?: { readonly slug: string; readonly name: string; readonly demoUntil?: string | null; readonly liveMinutesPerDay?: number | null } | null;
}
/** DEMO-CHURCH: the demo's end and today's live minutes (from /api/live/state). */
export interface DemoStatus {
  readonly demoUntil: string | null;
  readonly ended: boolean;
  readonly limitMinutes: number | null;
  readonly usedMinutes: number;
  readonly usedSeconds: number;
  readonly limitReached: boolean;
}
/** One of the signed-in person's passkeys. */
export interface Passkey {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt?: string | null;
}
/** Someone on the church's team, as the team page lists them. */
export interface Member {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: Role;
  readonly disabled: boolean;
  readonly hasPassword: boolean;
  readonly passkeyCount: number;
  readonly isSelf: boolean;
  /** Linked to the church account (signs in at cont.sanctuaryvoice.com). */
  readonly churchAccount?: boolean;
  /** Made by their first church-account sign-in. */
  readonly joinedViaAccount?: boolean;
  /** Made that way and not yet seen by an owner. */
  readonly newcomer?: boolean;
  /** ROLES-SIMPLE: the role is set in the church account; shown here, not edited. */
  readonly roleFromAccount?: boolean;
  /** The role the church account asks for but that is kept back so the church keeps an owner. */
  readonly roleKept?: Role | null;
}
/** An owner kept as owner because the church account would leave the church without one. */
export interface RoleKept {
  readonly id: string;
  readonly displayName: string;
  readonly wanted: Role;
}
/** Someone who joined through the church account and no owner has looked at yet. */
export interface Newcomer {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: Role;
  readonly joinedAt: string | null;
}
export interface PendingInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: Role;
  readonly expiresAt: string;
}
/** What an invitation link shows before it is accepted. */
export interface InvitationView {
  readonly email: string;
  readonly role: Role;
  readonly churchName: string | null;
}
/** One term of the church's glossary: its agreed form per language. */
export interface GlossaryEntry {
  readonly id: string;
  readonly forms: Readonly<Record<string, string>>;
  readonly note: string | null;
}
export interface GlossaryView {
  readonly entries: readonly GlossaryEntry[];
  /** The glossary's columns: the spoken language, the event languages, any other a term uses. */
  readonly languages: readonly { readonly code: string; readonly name: string }[];
  /** Built-in starter terms the church does not have yet. */
  readonly starterMissing: number;
}
/** Which ways of signing in the server offers: the church account (single sign-on), today's passkey / password. */
export interface SignInWays {
  readonly account: boolean;
  readonly local: boolean;
}
export interface AuthState {
  readonly needsFirstRun: boolean;
  readonly account: Account | null;
  /** Absent from a server older than the church-account sign-in: then only today's sign-in. */
  readonly signIn?: SignInWays;
}
export interface EventLanguage {
  readonly code: string;
  readonly nativeName: string | null;
  /** The church's own name for the language, or the language's name in itself. */
  readonly displayName: string;
  readonly position: number;
  /** The voice its translation is spoken in; null or absent = the speaker's own. */
  readonly voice?: string | null;
}
export interface SignalLanguageStatus {
  readonly code: string;
  readonly text: string;
  readonly translated: boolean;
  readonly voiced: boolean;
}
export interface SignalStatus {
  readonly id: string;
  readonly translations: Record<string, string>;
  readonly languages: readonly SignalLanguageStatus[];
}
export interface SignalsView {
  readonly signals: readonly SignalStatus[];
  readonly canTranslate: boolean;
  readonly canVoice: boolean;
}
export interface HelpThread {
  readonly issue: HelpIssue | null;
  readonly tried: readonly HelpStep[];
  readonly solved: boolean | null;
  readonly escalated: boolean;
  readonly messages: readonly {
    readonly id: string;
    readonly from: 'listener' | 'team';
    readonly text: string;
    readonly original: string | null;
    readonly language: string | null;
    readonly untranslated: boolean;
    readonly atMs: number;
  }[];
}
export interface DelaySample {
  readonly atMs: number;
  readonly translationMs: number | null;
  readonly deliveryMs: number;
}
export interface Visit {
  readonly connectedAt: string;
  readonly disconnectedAt: string;
  readonly language: string | null;
  readonly device: string | null;
  readonly status: string;
  readonly problem: boolean;
  readonly weak: boolean;
  readonly delaySamples: number;
  readonly avgDeliveryMs: number | null;
  readonly maxDeliveryMs: number | null;
}
export interface ListenerDetail {
  readonly listener: ListenerInfo | null;
  readonly translation: { readonly latencyMs: number | null; readonly queuedMs: number } | null;
  readonly series: readonly DelaySample[];
  readonly history: { readonly name: string | null; readonly firstSeenAt: string; readonly lastSeenAt: string; readonly services: number } | null;
  readonly visits: readonly Visit[];
  readonly blocked: boolean;
  /** The phone's guided help and its conversation with the team, in the team member's language. */
  readonly help?: HelpThread | null;
}
export interface QrView {
  readonly url: string;
  readonly address: string;
  readonly svg: string;
  readonly church: { readonly name: string; readonly slug: string };
  readonly lines: readonly { readonly code: string; readonly name: string; readonly line: string }[];
}
export interface ChurchSettings {
  readonly voiceName: string | null;
  readonly listenerLimit: number | null;
  readonly requireHeadphones: boolean;
  /** "Arată steaguri la limbi" (absent from an older server: flags are shown). */
  readonly showFlags?: boolean;
  /** The speaker languages the church set, the usual one first; empty when it uses the default. */
  readonly speakerLanguages: readonly string[];
  /** The speaker languages in use: the church's own, or the default. */
  readonly speakerLanguagesInUse: readonly string[];
  /** USD per engine-minute the owner entered; null = no cost estimate. */
  readonly engineMinutePrice?: number | null;
  /** Engine-minutes a month to be warned about; null = no warning. */
  readonly engineMinutesWarning?: number | null;
  /** "Economie la liniște" (absent from an older server). */
  readonly silenceMode?: SilenceMode;
}
/** The connection to the worship app, as the team sees it. Tokens never reach the browser. */
export interface BridgeView {
  readonly pairings: readonly { readonly id: string; readonly worshipName: string; readonly pairedAt: string; readonly lastSeenAt: string | null }[];
  readonly connections: readonly { readonly id: string; readonly eventName: string; readonly connectedAt: string; readonly expiresAt: string; readonly online: boolean }[];
  readonly online: boolean;
  /** `targets`: the languages song lyrics are translated into now (heard by a listener, or on the worship app's screen). */
  readonly songs: { readonly sections: number; readonly translated: number; readonly targets: readonly string[]; readonly current: { readonly title: string; readonly label: string } | null };
  /** While the Google key's daily limit is spent, no text is translated: until about when (ISO). */
  readonly quotaSpentUntil: string | null;
  readonly canTranslate: boolean;
  readonly canVoice: boolean;
  readonly sendText: boolean;
  readonly pauseAtSongs: boolean;
  /** The mixer's own sound goes to listeners during songs (off by default). */
  readonly songOriginal: boolean;
}
/** Text translation requests today (the whole server, per Google's day), and its daily limit. */
export interface TextUsage {
  readonly textRequests: number;
  /** When Google's day, and with it the daily limit, starts again (ISO). */
  readonly resetsAt: string;
  readonly quotaSpentUntil: string | null;
  readonly configured: boolean;
}
/** The line-out links: one per event language, with its QR code. */
export interface LineOutLinks {
  readonly outputs: readonly { readonly code: string; readonly name: string; readonly url: string; readonly address: string; readonly svg: string }[];
}
export interface BridgeCode {
  readonly code: string;
  readonly expiresAt: string;
}
export type MessagePreset = 'start-audio' | 'volume' | 'headphones';
export type RemoteCommand = 'reconnect' | 'test-tone' | 'switch-text' | 'change-language' | 'low-bandwidth' | 'reload';
/** What "Repară întârzierea" did (see the server's planDelayFix). */
export type DelayFix = 'jump' | 'restart' | 'reconnect';

/** A failed call: the server's own code (for wording in the team's language) and message. */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(res.status, problem?.error?.code ?? 'error', problem?.error?.message ?? `${url} → ${String(res.status)}`);
  }
  return (await res.json()) as T;
}

const enc = encodeURIComponent;

export const api = {
  authState: () => call<AuthState>('GET', '/api/auth/state'),
  signIn: (email: string, password: string) => call<{ account: Account }>('POST', '/api/auth/sign-in', { email, password }),
  firstRun: (input: { churchName: string; email: string; displayName: string; password: string }) => call<{ account: Account }>('POST', '/api/auth/first-run', input),
  /** `endSessionUrl` when the session came from the church account: the browser goes there so that session ends too. */
  signOut: () => call<{ ok: boolean; endSessionUrl?: string }>('POST', '/api/auth/sign-out'),

  passkeySignInOptions: () => call<PublicKeyCredentialRequestOptionsJSON>('POST', '/api/auth/passkeys/auth/options'),
  passkeySignIn: (response: unknown) => call<{ account: Account }>('POST', '/api/auth/passkeys/auth', { response }),
  passkeyOptions: () => call<PublicKeyCredentialCreationOptionsJSON>('POST', '/api/auth/passkeys/options'),
  addPasskey: (response: unknown, name: string) => call<{ passkey: Passkey }>('POST', '/api/auth/passkeys', { response, name }),
  passkeys: () => call<{ passkeys: Passkey[] }>('GET', '/api/auth/passkeys'),
  renamePasskey: (id: string, name: string) => call<{ passkey: { id: string; name: string } }>('PATCH', `/api/auth/passkeys/${enc(id)}`, { name }),
  removePasskey: (id: string) => call<{ ok: boolean }>('DELETE', `/api/auth/passkeys/${enc(id)}`),
  me: () => call<{ account: Account }>('GET', '/api/auth/me'),
  /** The worship app's panel: its one-time code for a session of this person, and the page it may talk to. */
  worshipPanelSession: (code: string) => call<{ ok: boolean; account: Account; parentOrigin: string }>('POST', '/api/team/worship-panel/session', { code }),
  setPassword: (password: string, currentPassword?: string) =>
    call<{ ok: boolean }>('POST', '/api/auth/password', { password, ...(currentPassword !== undefined ? { currentPassword } : {}) }),
  requestReset: (email: string) => call<{ ok: boolean }>('POST', '/api/auth/password-reset/request', { email }),
  confirmReset: (token: string, password: string) => call<{ ok: boolean }>('POST', '/api/auth/password-reset/confirm', { token, password }),
  invitation: (token: string) => call<InvitationView>('GET', `/api/auth/invitations/${enc(token)}`),
  acceptInvitation: (token: string, input: { displayName: string; password?: string }) =>
    call<{ account: Account; needsCredential: boolean }>('POST', `/api/auth/invitations/${enc(token)}/accept`, input),

  members: () => call<{ members: Member[]; accountUrl?: string | null }>('GET', '/api/team/members'),
  newcomers: () => call<{ newcomers: Newcomer[]; roleKept?: RoleKept[]; accountUrl?: string | null }>('GET', '/api/team/newcomers'),
  newcomersSeen: (ids?: readonly string[]) => call<{ seen: number }>('POST', '/api/team/newcomers/seen', ids !== undefined ? { ids } : {}),
  updateMember: (id: string, change: { role?: Role; disabled?: boolean }) =>
    call<{ member: { id: string; role: Role; disabled: boolean } }>('PATCH', `/api/team/members/${enc(id)}`, change),
  signOutMember: (id: string) => call<{ revoked: number }>('POST', `/api/team/members/${enc(id)}/revoke-sessions`),
  removeMemberPasskeys: (id: string) => call<{ removed: number }>('DELETE', `/api/team/members/${enc(id)}/passkeys`),
  invite: (email: string, role: Role) => call<{ invitation: PendingInvitation; emailed: boolean }>('POST', '/api/team/invitations', { email, role }),
  invitations: () => call<{ invitations: PendingInvitation[] }>('GET', '/api/team/invitations'),
  cancelInvitation: (id: string) => call<{ ok: boolean }>('DELETE', `/api/team/invitations/${enc(id)}`),

  state: () => call<{ state: ServiceSnapshot; listeners?: number; demo?: DemoStatus | null }>('GET', '/api/live/state'),
  /** LIVE-STATUS: the status card's figures and the last live events (Owner and Operator). */
  liveStatus: () => call<LiveStatusView>('GET', '/api/live/status'),
  /** LIVE-STATUS: this page's own LiveKit reconnects and connection quality, for the event log. */
  liveEvent: (event: { kind: string; code?: string; ms?: number; detail?: string }) => call<{ ok: true }>('POST', '/api/live/events', event),
  start: () => call<{ state: ServiceSnapshot }>('POST', '/api/live/start'),
  stop: () => call<{ state: ServiceSnapshot }>('POST', '/api/live/stop'),
  operatorToken: () => call<{ livekit: { url: string; token: string; room: string }; identity: string }>('GET', '/api/live/operator-token'),
  /** Hear a translation in this browser: subscribe-only, hidden, never a listener. */
  monitorToken: () => call<{ livekit: { url: string; token: string; room: string }; identity: string }>('GET', '/api/live/monitor-token'),

  languages: () => call<{ languages: EventLanguage[] }>('GET', '/api/team/languages'),
  /** Adds one language; any team member, also while the service runs. */
  addLanguage: (code: string) => call<{ languages: EventLanguage[] }>('POST', '/api/team/languages', { code }),
  /** The voice of one language's translation (null = the speaker's own); a running one follows at once. */
  /** After Google's credit was topped up: the only thing that makes the server try Google again. */
  restartEngine: () => call<{ ok: boolean; state: ServiceSnapshot }>('POST', '/api/live/restart-engine'),
  setVoice: (language: string, voice: string | null) => call<{ ok: boolean; language: string; voice: string | null }>('PUT', '/api/live/voice', { language, voice }),
  setLanguages: (codes: readonly string[]) => call<{ languages: EventLanguage[] }>('PUT', '/api/team/languages', { languages: codes.map((code) => ({ code })) }),
  settings: () => call<{ settings: ChurchSettings }>('GET', '/api/team/settings'),
  glossary: () => call<GlossaryView>('GET', '/api/team/glossary'),
  addGlossaryEntry: (forms: Record<string, string>, note: string | null) => call<{ entry: GlossaryEntry }>('POST', '/api/team/glossary', { forms, note }),
  updateGlossaryEntry: (id: string, forms: Record<string, string>, note: string | null) => call<{ entry: GlossaryEntry }>('PUT', `/api/team/glossary/${enc(id)}`, { forms, note }),
  removeGlossaryEntry: (id: string) => call<{ ok: boolean }>('DELETE', `/api/team/glossary/${enc(id)}`),
  addGlossaryStarter: () => call<GlossaryView & { added: number }>('POST', '/api/team/glossary/starter'),
  glossaryLiveInstruction: (language: string) => call<{ instruction: string }>('GET', `/api/team/glossary/live-instruction?language=${enc(language)}`),
  setListenerLimit: (listenerLimit: number | null) => call<{ settings: ChurchSettings }>('PATCH', '/api/team/settings', { listenerLimit }),
  setRequireHeadphones: (requireHeadphones: boolean) => call<{ settings: ChurchSettings }>('PATCH', '/api/team/settings', { requireHeadphones }),
  setShowFlags: (showFlags: boolean) => call<{ settings: ChurchSettings }>('PATCH', '/api/team/settings', { showFlags }),
  engineUsage: () => call<EngineUsageView>('GET', '/api/live/usage'),
  setEngineUsage: (patch: { engineMinutePrice?: number | null; engineMinutesWarning?: number | null }) => call<{ settings: ChurchSettings }>('PATCH', '/api/team/settings', patch),
  setSilenceMode: (silenceMode: SilenceMode) => call<{ settings: ChurchSettings }>('PATCH', '/api/team/settings', { silenceMode }),
  setSpeakerLanguages: (speakerLanguages: readonly string[]) => call<{ settings: ChurchSettings }>('PATCH', '/api/team/settings', { speakerLanguages }),
  qr: () => call<QrView>('GET', '/api/team/qr'),

  signals: () => call<SignalsView>('GET', '/api/live/signals'),
  fireSignal: (id: string) => call<{ ok: boolean; id: string }>('POST', `/api/live/signals/${enc(id)}`),
  cancelSignal: (id: string) => call<{ ok: boolean }>('POST', `/api/live/signals/${enc(id)}/cancel`),
  broadcast: (text: string) => call<{ ok: boolean; id: string; texts: Record<string, string> }>('POST', '/api/live/broadcast', { text }),

  /** `lang`: the team member's language, which the listener's own messages are translated into. */
  listener: (device: string, lang: string) => call<ListenerDetail>('GET', `/api/live/listeners/${enc(device)}?lang=${enc(lang)}`),
  nameListener: (device: string, name: string | null) => call<{ ok: boolean }>('PUT', `/api/live/listeners/${enc(device)}/name`, { name }),
  messagePreset: (deviceCode: string, preset: MessagePreset) => call<{ ok: boolean }>('POST', '/api/live/message', { deviceCode, preset }),
  messageText: (deviceCode: string, text: string) => call<{ ok: boolean }>('POST', '/api/live/message', { deviceCode, text }),
  command: (target: string, command: RemoteCommand, data?: Record<string, unknown>) => call<{ ok: boolean }>('POST', '/api/live/command', { target, command, ...(data ? { data } : {}) }),
  /** Reload or reconnect every listener phone at once; says how many phones were reached. */
  commandAll: (command: 'reload' | 'reconnect') => call<{ ok: boolean; command: string; devices: number; spreadMs: number }>('POST', '/api/live/command-all', { command }),
  resolve: (device: string) => call<{ ok: boolean }>('POST', `/api/live/listeners/${enc(device)}/resolve`),
  fixDelay: (target: { language?: string; deviceCode?: string; connId?: string }) => call<{ ok: boolean; language: string; done: DelayFix[]; failed: DelayFix[] }>('POST', '/api/live/fix-delay', target),
  bridge: () => call<BridgeView>('GET', '/api/team/bridge'),
  usage: () => call<TextUsage>('GET', '/api/team/usage'),
  setBridgeText: (sendText: boolean) => call<{ ok: boolean }>('PATCH', '/api/team/bridge', { sendText }),
  setPauseAtSongs: (pauseAtSongs: boolean) => call<{ ok: boolean }>('PATCH', '/api/team/bridge', { pauseAtSongs }),
  setSongOriginal: (songOriginal: boolean) => call<{ ok: boolean }>('PATCH', '/api/team/bridge', { songOriginal }),
  /** "Reia acum" (false) / "Pune pauză" (true) for the song on screen. */
  songPause: (paused: boolean) => call<{ songPause: { song: boolean; paused: boolean } }>('POST', '/api/live/song-pause', { paused }),
  bridgePairCode: () => call<BridgeCode>('POST', '/api/bridge/pair-code'),
  bridgeConnectCode: () => call<BridgeCode>('POST', '/api/team/bridge/connect-code'),
  bridgeUnpair: (pairingId: string) => call<{ ok: boolean }>('POST', '/api/team/bridge/unpair', { pairingId }),
  bridgeDisconnect: (connectionId: string) => call<{ ok: boolean }>('POST', '/api/team/bridge/disconnect', { connectionId }),
  lineOut: () => call<LineOutLinks>('GET', '/api/team/line-out'),
  resetLineOut: () => call<LineOutLinks>('POST', '/api/team/line-out/reset'),
  blocked: () => call<{ blocked: string[] }>('GET', '/api/live/blocked'),
  block: (deviceCode: string, blocked: boolean) => call<{ ok: boolean; blocked: string[] }>('POST', '/api/live/block', { deviceCode, blocked }),
};
