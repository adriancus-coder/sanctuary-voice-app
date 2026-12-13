/**
 * The voices a listener can choose for the translation they hear.
 *
 * By default the engine speaks the translation in a copy of the speaker's own
 * voice ("auto", stored as null). A listener may instead pick one of a few
 * preset voices of the Gemini Live model; each is multilingual, so the same
 * choice works in every language. The list is short on purpose: every voice in
 * use for a language is one more engine session for that language while
 * someone listens to it (see docs/COSTS.md).
 *
 * Shared by the server (to validate a choice) and the listener app (to offer it).
 */
export interface ListenerVoice {
  /** The engine's prebuilt voice name. */
  readonly id: string;
  /** Interface-string key of its label. */
  readonly labelKey: string;
}

export const LISTENER_VOICES: readonly ListenerVoice[] = [
  { id: 'Kore', labelKey: 'voice.womanCalm' },
  { id: 'Aoede', labelKey: 'voice.womanWarm' },
  { id: 'Charon', labelKey: 'voice.manCalm' },
  { id: 'Orus', labelKey: 'voice.manDeep' },
];

const IDS = new Set(LISTENER_VOICES.map((v) => v.id));

export function isListenerVoice(value: unknown): value is string {
  return typeof value === 'string' && IDS.has(value);
}

/** A stored or requested choice, made safe: anything unknown means the default ("auto"). */
export function normaliseVoice(value: unknown): string | null {
  return isListenerVoice(value) ? value : null;
}

/**
 * The key one translated stream is known by: the language alone for the
 * default voice ("ro"), the language and the voice otherwise ("ro_Kore").
 * It names the engine session, the LiveKit track and the delay marks.
 */
export function channelKey(language: string, voice: string | null): string {
  return voice === null ? language : `${language}_${voice}`;
}

/** The LiveKit track a stream's translated audio is published under. */
export function streamTrackName(language: string, voice: string | null = null): string {
  return `tr_${channelKey(language, voice)}`;
}
