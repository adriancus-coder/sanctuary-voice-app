/**
 * The voice a language's translation is spoken in.
 *
 * Every language has exactly one stream (one engine session, one LiveKit track
 * `tr_<lang>`), so one voice at a time. The team chooses it per language on the
 * Live screen and it is stored with the church's event language. Null is the
 * default: the engine's automatic voice, which follows the speaker's own. The
 * other choices are two fixed, multilingual voices of the Gemini Live model.
 *
 * Listeners do not choose a voice: a second voice was a second paid session of
 * the same speech (GEMINI-SAVE). A phone still showing an older page may ask for
 * one; it gets the language's stream.
 */
export interface StreamVoice {
  /** The engine's prebuilt voice name; null = the speaker's own voice. */
  readonly id: string | null;
  /** Team interface-string key of its label. */
  readonly labelKey: string;
}

/** What the team can choose, the default first. */
export const STREAM_VOICES: readonly StreamVoice[] = [
  { id: null, labelKey: 'langs.voice.speaker' },
  { id: 'Kore', labelKey: 'langs.voice.woman' },
  { id: 'Charon', labelKey: 'langs.voice.man' },
];

/** The prebuilt voices by name, for validating a request. */
export const PRESET_VOICES = STREAM_VOICES.map((v) => v.id).filter((id): id is string => id !== null);

/** A stored choice, made safe: anything not offered (any more) is the speaker's own voice. */
export function normaliseVoice(value: unknown): string | null {
  return typeof value === 'string' && PRESET_VOICES.includes(value) ? value : null;
}

/** The label key of a stored voice. */
export function voiceLabelKey(voice: string | null | undefined): string {
  return STREAM_VOICES.find((v) => v.id === (voice ?? null))?.labelKey ?? 'langs.voice.speaker';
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

/** The LiveKit track a language's translated audio is published under. */
export function streamTrackName(language: string): string {
  return `tr_${language}`;
}
