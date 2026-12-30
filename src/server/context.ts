/**
 * The application context: the long-lived objects every request handler needs.
 * It is built once at startup and handed to `buildApp`. Routes read stores and
 * services from here rather than reaching for module-level singletons, which
 * keeps the whole app constructible in a test with an in-memory database and
 * injected fakes (an in-memory mailer, a fake WebAuthn verifier).
 */
import type { Config } from './config.ts';
import type { DB } from './db/db.ts';
import type { Logger } from './logger.ts';
import { ChurchStore } from './churches/churches.ts';
import { ChurchLanguageStore, ChurchSettingsStore } from './churches/languages.ts';
import { InterfaceStringStore } from './i18n/store.ts';
import { InterfaceStringGenerator } from './i18n/generate.ts';
import { AccountStore } from './auth/accounts.ts';
import { SessionStore } from './auth/sessions.ts';
import { PasskeyStore } from './auth/passkeys.ts';
import { InvitationStore } from './auth/invitations.ts';
import { PasswordResetStore } from './auth/reset.ts';
import { ChallengeStore } from './auth/challenges.ts';
import { createWebAuthnService, type WebAuthnService } from './auth/webauthn.ts';
import { AccountSignIn } from './auth/account-sso.ts';
import { MemoryMailer, NoMailer, ResendMailer, type Mailer } from './mail/mailer.ts';
import { RealtimeHub } from './live/realtime.ts';
import { LiveServiceRegistry, type EngineFactory, type TransportFactory, type PumpScheduler } from './live/registry.ts';
import { BlockedDeviceStore, DeviceHistoryStore, ChurchSignalStore, DiagnosticStore } from './live/operator-store.ts';
import { DelayTracker } from './live/delay.ts';
import { SignalCueStore, SignalService } from './live/signal-service.ts';
import { GeminiTextTranslator, type TextTranslator } from './ai/text.ts';
import { GeminiHelpTriage, type HelpTriage } from './ai/help-triage.ts';
import { HelpDesk } from './live/help-desk.ts';
import { GeminiVoiceSynth, type VoiceSynth } from './ai/voice.ts';
import { BridgeStore } from './bridge/store.ts';
import { SongService } from './bridge/songs.ts';
import { SongTranslationStore } from './bridge/song-store.ts';
import { MeteredTranslator, TextQuota, TextUsageStore } from './ai/quota.ts';
import { BridgeHub } from './bridge/hub.ts';
import { SongPause } from './live/song-pause.ts';
import { EngineUsage } from './live/engine-usage.ts';
import { DemoMinutes } from './live/demo-minutes.ts';
import { LiveEventLog } from './live/event-log.ts';
import { StartNotice, type StartNoticeDeps } from './push/start-notice.ts';
import { resolveBundle } from '../i18n/resolve.ts';
import { churchIcon } from '../lib/church-icon.ts';
import { GlossaryStore, hintsFor, liveInstruction } from './glossary/glossary.ts';

export interface AppContext {
  readonly config: Config;
  readonly db: DB;
  readonly log: Logger;
  readonly churches: ChurchStore;
  readonly churchLanguages: ChurchLanguageStore;
  readonly churchSettings: ChurchSettingsStore;
  readonly interfaceStrings: InterfaceStringStore;
  /** Translates the listener interface once for a church language the app does not ship. */
  readonly interfaceGenerator: InterfaceStringGenerator;
  readonly accounts: AccountStore;
  readonly sessions: SessionStore;
  readonly passkeys: PasskeyStore;
  readonly invitations: InvitationStore;
  readonly resets: PasswordResetStore;
  readonly challenges: ChallengeStore;
  readonly webauthn: WebAuthnService;
  /** Sign-in with the church account (cont.sanctuaryvoice.com); null while it is not configured. */
  readonly accountSignIn: AccountSignIn | null;
  readonly mailer: Mailer;
  readonly hub: RealtimeHub;
  readonly live: LiveServiceRegistry;
  readonly blockedDevices: BlockedDeviceStore;
  readonly deviceHistory: DeviceHistoryStore;
  readonly diagnostics: DiagnosticStore;
  /** Per-listener delay over the current service (memory only). */
  readonly delays: DelayTracker;
  readonly signals: ChurchSignalStore;
  readonly signalCues: SignalCueStore;
  readonly signalService: SignalService;
  /** Text translation and speech synthesis; null when no engine key is configured. */
  readonly translator: TextTranslator | null;
  /** The text model's daily quota (closed while it is spent) and the requests counted per day. */
  readonly textQuota: TextQuota;
  readonly textUsage: TextUsageStore;
  readonly voice: VoiceSynth | null;
  /** The bridge to the worship app: what is stored, the songs in memory, the live socket. */
  readonly bridgeStore: BridgeStore;
  readonly songs: SongService;
  readonly bridge: BridgeHub;
  /** Pauses the speech translation while a song is on the worship app's screen. */
  readonly songPause: SongPause;
  /** Follows the church setting and the song on screen: the original sound at songs on or off. */
  readonly syncSongOriginal: (churchId: string) => void;
  /** The church's glossary of religious terms, fed to every translation prompt. */
  readonly glossary: GlossaryStore;
  /** The listeners' guided help and their conversations with the team (memory only). */
  readonly help: HelpDesk;
  /** Sorts a listener's own description of a problem; null without an engine key. */
  readonly helpTriage: HelpTriage | null;
  /** DEMO-CHURCH: live minutes per day, the daily limit and the demo's end. */
  readonly demoMinutes: DemoMinutes;
  /** GEMINI-SAVE: engine-minutes per church, day and language, and their estimated cost. */
  readonly engineUsage: EngineUsage;
  /** LIVE-STATUS: every live event as a log line and, the last 500 per church for 7 days, in the database. */
  readonly liveEvents: LiveEventLog;
  /** NEXT-START-NOTICE: tells the phones that asked when the live translation starts. */
  readonly startNotice: StartNotice;
}

export interface ContextOverrides {
  readonly mailer?: Mailer;
  readonly webauthn?: WebAuthnService;
  /** Live-path seams, injected so tests drive a mock engine + in-memory transport with a manual pump. */
  readonly engineFactory?: EngineFactory;
  readonly transportFactory?: TransportFactory;
  readonly pumpScheduler?: PumpScheduler;
  /** How long a language keeps running after its last consumer left; tests pass 0. */
  readonly lingerMs?: number;
  /** Text and voice seams; pass null to run without them. */
  readonly translator?: TextTranslator | null;
  readonly voice?: VoiceSynth | null;
  /** How long after a song is cleared the speech translation resumes (tests shorten it). */
  readonly songResumeAfterMs?: number;
  /** The AI that sorts a listener's description of a problem; pass null to run without it. */
  readonly helpTriage?: HelpTriage | null;
  /** The clock of the demo minutes and of the engine-minutes (tests move it by hand). */
  readonly demoNow?: () => number;
  /** The push services, the clock and the first minute of the start notice (tests replace them). */
  readonly startNotice?: Pick<StartNoticeDeps, 'fetch' | 'now' | 'announceAfterMs'>;
}

export function createContext(input: { config: Config; db: DB; log: Logger }, overrides: ContextOverrides = {}): AppContext {
  const { config, db, log } = input;
  const mailer =
    overrides.mailer ??
    (config.resend ? new ResendMailer({ apiKey: config.resend.apiKey, from: config.emailFrom, log }) : config.isProduction ? new NoMailer() : new MemoryMailer(log));
  const webauthn = overrides.webauthn ?? createWebAuthnService({ rpId: config.rpId, origins: [config.publicBaseUrl, ...(config.teamOrigin !== null ? [config.teamOrigin] : [])], androidFingerprints: config.android.fingerprints });
  const engineTranslator = overrides.translator !== undefined ? overrides.translator : config.gemini ? new GeminiTextTranslator({ apiKey: config.gemini.apiKey }) : null;
  // Every caller goes through the meter: each request is counted, and none is sent while the daily quota is spent.
  const textQuota = new TextQuota();
  const textUsage = new TextUsageStore(db);
  const translator = engineTranslator !== null ? new MeteredTranslator({ inner: engineTranslator, quota: textQuota, usage: textUsage, log }) : null;
  const voice = overrides.voice !== undefined ? overrides.voice : config.gemini ? new GeminiVoiceSynth({ apiKey: config.gemini.apiKey }) : null;
  const helpTriage = overrides.helpTriage !== undefined ? overrides.helpTriage : config.gemini ? new GeminiHelpTriage({ apiKey: config.gemini.apiKey }) : null;
  const help = new HelpDesk();
  const hub = new RealtimeHub({ helpOf: (churchId, device) => help.summary(churchId, device) });
  const glossary = new GlossaryStore(db);
  // The church store is made further down; the event log reads it only when it writes.
  const liveEvents = new LiveEventLog({ db, log, slugOf: (churchId) => churches.getById(churchId)?.slug });
  const glossaryFor = (churchId: string, text: string, targets: readonly string[]) => hintsFor(glossary.list(churchId), text, targets);
  const live = new LiveServiceRegistry({
    config,
    log,
    hub,
    ...(overrides.engineFactory ? { engineFactory: overrides.engineFactory } : {}),
    ...(overrides.transportFactory ? { transportFactory: overrides.transportFactory } : {}),
    ...(overrides.pumpScheduler ? { scheduler: overrides.pumpScheduler } : {}),
    ...(overrides.lingerMs !== undefined ? { lingerMs: overrides.lingerMs } : {}),
    instructionsFor: (churchId, language) => liveInstruction(glossary.list(churchId), language),
    voiceFor: (churchId, language) => churchLanguages.voiceOf(churchId, language),
    speakerLanguagesOf: (churchId) => churchSettings.get(churchId).speakerLanguages,
    recordEvent: (churchId, event) => {
      liveEvents.record(churchId, event);
    },
    silenceModeOf: (churchId) => churchSettings.get(churchId).silenceMode,
    onAudioSent: (churchId, language, ms) => {
      engineUsage.add(churchId, language, ms);
    },
  });
  const churches = new ChurchStore(db);
  const churchLanguages = new ChurchLanguageStore(db);
  const signals = new ChurchSignalStore(db);
  const signalCues = new SignalCueStore(db);
  const signalService = new SignalService({ signals, cues: signalCues, languages: churchLanguages, churches, hub, translator, voice, log, glossaryFor });
  const churchSettings = new ChurchSettingsStore(db);
  const engineUsage = new EngineUsage({ db, log, settingsOf: (churchId) => churchSettings.get(churchId), ...(overrides.demoNow !== undefined ? { now: overrides.demoNow } : {}) });
  const languagesOf = (churchId: string): string[] => churchLanguages.list(churchId).map((l) => l.code);
  const bridgeStore = new BridgeStore(db);
  const interfaceStrings = new InterfaceStringStore(db);
  const songs = new SongService({ translator, voice, hub, log, languagesOf, slugOf: (churchId) => churches.getById(churchId)?.slug, glossaryFor, store: new SongTranslationStore(db), quota: textQuota, likelySongLang: (churchId) => live.speakerLanguages(churchId)[0] ?? null, onSongChange: (churchId) => { syncSongOriginal(churchId); }, onEvent: (churchId, event) => { liveEvents.record(churchId, event); } });
  /** The operator's own sound goes to the room only while a song is on, and only where the church allows it. */
  const syncSongOriginal = (churchId: string): void => {
    live.setSongOriginal(churchId, churchSettings.get(churchId).songOriginal && songs.inSong(churchId));
  };
  const songPause = new SongPause({
    apply: (churchId, view) => {
      live.setSongPause(churchId, view);
    },
    enabled: (churchId) => churchSettings.get(churchId).pauseAtSongs,
    ...(overrides.songResumeAfterMs !== undefined ? { resumeAfterMs: overrides.songResumeAfterMs } : {}),
  });
  const delays = new DelayTracker();
  const demoMinutes = new DemoMinutes({
    db,
    churches,
    live,
    hub,
    log,
    // The same as the operator's Stop (routes/live.ts).
    stop: async (churchId) => {
      await live.stop(churchId, 'demo');
      delays.clear(churchId);
      help.clearChurch(churchId);
    },
    ...(overrides.demoNow !== undefined ? { now: overrides.demoNow } : {}),
  });
  const bridge = new BridgeHub({ store: bridgeStore, songs, songPause, live, log, languagesOf, sendsText: (churchId) => churchSettings.get(churchId).bridgeText });
  const startNotice = new StartNotice({
    db,
    log,
    subject: config.publicBaseUrl,
    isRunning: (churchId) => live.isRunning(churchId),
    watching: (churchId) => new Set(hub.listeners(churchId).filter((l) => l.role === 'listener' && l.diag?.['visible'] === true).map((l) => l.deviceCode)),
    message: (churchId, language) => {
      const church = churches.getById(churchId);
      if (!church) return null;
      const body = resolveBundle(language, interfaceStrings.overrides(churchId, language)).strings['push.started'] ?? '';
      return { title: church.name, body, url: `/${church.slug}`, icon: churchIcon(church.appIcon).small };
    },
    ...overrides.startNotice,
  });
  live.tap({
    onStarted: (churchId) => {
      startNotice.started(churchId);
    },
    onStopped: (churchId) => {
      startNotice.stopped(churchId);
    },
  });
  return {
    config,
    db,
    log,
    churches,
    churchLanguages,
    churchSettings,
    interfaceStrings,
    interfaceGenerator: new InterfaceStringGenerator({ store: interfaceStrings, translator, log, languagesOf, glossaryFor }),
    accounts: new AccountStore(db),
    sessions: new SessionStore(db),
    passkeys: new PasskeyStore(db),
    invitations: new InvitationStore(db),
    resets: new PasswordResetStore(db),
    challenges: new ChallengeStore(db),
    webauthn,
    accountSignIn: config.account !== null ? new AccountSignIn(config) : null,
    mailer,
    hub,
    live,
    blockedDevices: new BlockedDeviceStore(db),
    deviceHistory: new DeviceHistoryStore(db),
    diagnostics: new DiagnosticStore(db),
    delays,
    signals,
    signalCues,
    signalService,
    translator,
    textQuota,
    textUsage,
    voice,
    bridgeStore,
    songs,
    bridge,
    songPause,
    syncSongOriginal,
    glossary,
    help,
    helpTriage,
    demoMinutes,
    engineUsage,
    liveEvents,
    startNotice,
  };
}
