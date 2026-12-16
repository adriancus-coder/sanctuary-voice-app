/**
 * The voices a listener can choose for the translation they hear.
 *
 * Two fixed voices of the Gemini Live model, one woman's and one man's; each
 * is multilingual, so one choice works in every language. The speaker's own
 * voice is not copied (the engine's "automatic" voice replication is off).
 *
 * The woman's voice is the default stream of a language (stored as null, track
 * tr_<lang>); line-outs and worship screens hear it too. A listener who picks
 * the man's voice gets a second stream of that language (tr_<lang>_Charon). So
 * a language costs at most two engine sessions, and the second one runs only
 * while someone listens to it (see docs/COSTS.md).
 *
 * Shared by the server (to validate a choice) and the listener app (to offer it).
 */
export interface ListenerVoice {
  /** The engine's prebuilt voice name. */
  readonly id: string;
  /** Interface-string key of its label. */
  readonly labelKey: string;
}

/** The default voice: every language's main stream speaks in it. */
export const DEFAULT_VOICE = 'Kore';

export const LISTENER_VOICES: readonly ListenerVoice[] = [
  { id: DEFAULT_VOICE, labelKey: 'voice.woman' },
  { id: 'Charon', labelKey: 'voice.man' },
];

const IDS = new Set(LISTENER_VOICES.map((v) => v.id));

export function isListenerVoice(value: unknown): value is string {
  return typeof value === 'string' && IDS.has(value);
}

/**
 * A stored or requested choice, made safe: the default voice, and anything
 * unknown, is the default stream (null); another offered voice is itself.
 */
export function normaliseVoice(value: unknown): string | null {
  return isListenerVoice(value) && value !== DEFAULT_VOICE ? value : null;
}

/**
 * The key one translated stream is known by: the language alone for the
 * default voice ("ro"), the language and the voice otherwise ("ro_Charon").
 * It names the engine session, the LiveKit track and the delay marks.
 */
export function channelKey(language: string, voice: string | null): string {
  return voice === null ? language : `${language}_${voice}`;
}

/**
 * The LiveKit track the worker publishes the operator's own sound under while a
 * song is on (and only then): the mixer's music and singing, as in the room.
 */
export const ORIGINAL_TRACK = 'song_original';

/**
 * The server's audio worker in the church's room: the only one allowed to hear
 * the operator's microphone directly (it translates it, and relays it during a
 * song as ORIGINAL_TRACK).
 */
export const WORKER_IDENTITY = 'worker';

/** The LiveKit track a stream's translated audio is published under. */
export function streamTrackName(language: string, voice: string | null = null): string {
  return `tr_${channelKey(language, voice)}`;
}
