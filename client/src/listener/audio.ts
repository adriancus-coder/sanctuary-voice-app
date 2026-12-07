/**
 * The listener's audio: a LiveKit room joined with the listener token, subscribed
 * to exactly one language track (never all of them, to save the phone's data),
 * attached to a single <audio> element. Audio only starts after the person taps —
 * browsers block autoplay — so `play()` is called from the tap handler.
 *
 * NOT verified against a live LiveKit project in this environment (no creds); it
 * is written to the documented livekit-client v2 API.
 */
import { Room, RoomEvent, Track, type RemoteTrack, type RemoteTrackPublication } from 'livekit-client';

export interface ListenerAudioHandlers {
  onPlayingChange?(playing: boolean): void;
  onError?(message: string): void;
}

export class ListenerAudio {
  readonly #audio: HTMLAudioElement;
  readonly #handlers: ListenerAudioHandlers;
  #room: Room | null = null;
  #trackName: string;
  #wantPlaying = false;

  constructor(handlers: ListenerAudioHandlers = {}) {
    this.#handlers = handlers;
    this.#trackName = '';
    const el = new Audio();
    el.autoplay = false;
    el.addEventListener('playing', () => this.#handlers.onPlayingChange?.(true));
    el.addEventListener('pause', () => this.#handlers.onPlayingChange?.(false));
    el.addEventListener('waiting', () => this.#handlers.onPlayingChange?.(false));
    this.#audio = el;
  }

  async connect(url: string, token: string, trackName: string): Promise<void> {
    this.#trackName = trackName;
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.#room = room;
    room.on(RoomEvent.TrackPublished, (pub: RemoteTrackPublication) => {
      this.#maybeSubscribe(pub);
    });
    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub: RemoteTrackPublication) => {
      if (pub.trackName === this.#trackName && track.kind === Track.Kind.Audio) {
        track.attach(this.#audio);
        if (this.#wantPlaying) void this.#audio.play().catch(() => undefined);
      }
    });
    try {
      await room.connect(url, token, { autoSubscribe: false });
      for (const participant of room.remoteParticipants.values()) {
        for (const pub of participant.trackPublications.values()) this.#maybeSubscribe(pub);
      }
    } catch (err) {
      this.#handlers.onError?.(String(err));
    }
  }

  #maybeSubscribe(pub: RemoteTrackPublication): void {
    if (pub.trackName === this.#trackName) pub.setSubscribed(true);
  }

  /** Subscribe to a different language's track; call after the server grant for the new language. */
  switchTrack(trackName: string): void {
    const previous = this.#trackName;
    this.#trackName = trackName;
    const room = this.#room;
    if (!room) return;
    for (const participant of room.remoteParticipants.values()) {
      for (const pub of participant.trackPublications.values()) {
        if (pub.trackName === previous && previous !== trackName) pub.setSubscribed(false);
        if (pub.trackName === trackName) pub.setSubscribed(true);
      }
    }
  }

  async play(): Promise<void> {
    this.#wantPlaying = true;
    try {
      await this.#audio.play();
    } catch (err) {
      this.#handlers.onError?.(String(err));
    }
  }

  pause(): void {
    this.#wantPlaying = false;
    this.#audio.pause();
  }

  get wantsPlaying(): boolean {
    return this.#wantPlaying;
  }

  close(): void {
    this.#audio.pause();
    void this.#room?.disconnect();
    this.#room = null;
  }
}

/** A no-op stand-in for environments without the audio APIs (SSR, tests, no LiveKit). */
export function audioSupported(): boolean {
  return typeof window !== 'undefined' && typeof window.WebSocket !== 'undefined';
}

/** Keeps the screen awake (dimmed) so audio does not stop; released on close. Best-effort. */
export async function requestWakeLock(): Promise<() => void> {
  try {
    // Missing support throws (older browsers) and is caught below.
    const sentinel = await navigator.wakeLock.request('screen');
    return () => {
      void sentinel.release().catch(() => undefined);
    };
  } catch {
    return () => undefined;
  }
}
