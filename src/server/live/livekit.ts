/**
 * LiveKit access tokens. Audio to phones travels over WebRTC through LiveKit
 * Cloud; this mints the scoped JWTs each party needs:
 *
 *   - operator  → publishes the microphone, does not subscribe;
 *   - worker    → the server-side agent: subscribes to the mic and publishes one
 *                 translated audio track per language;
 *   - listener  → subscribes only (to the one language track it chose), never
 *                 publishes. Listeners have no account; the identity is their
 *                 device code;
 *   - monitor   → a team member listening to a translation in their own
 *                 browser: subscribes only, and is hidden, so it is no
 *                 listener, no consumer and invisible to the worker.
 *
 * App state, text, commands and diagnostics do NOT go over LiveKit — they use
 * the app's own realtime channel (see realtime.ts). Verified against
 * livekit-server-sdk v2 (AccessToken + VideoGrant) on 2026-12-07.
 */
import { AccessToken } from 'livekit-server-sdk';
import { AppError } from '../errors.ts';
import { streamTrackName } from '../../lib/voices.ts';

export type LiveRole = 'operator' | 'worker' | 'listener' | 'monitor';

export interface LiveKitConfig {
  readonly url: string;
  readonly apiKey: string;
  readonly apiSecret: string;
}

/** One room per church: the church's single live service. */
export function roomName(churchId: string): string {
  return `church_${churchId}`;
}

/** The track name a stream's translated audio is published under (its key: see channelKey in src/lib/voices.ts). */
export function trackName(language: string, voice: string | null = null): string {
  return streamTrackName(language, voice);
}

const TTL_SECONDS: Record<LiveRole, number> = {
  operator: 6 * 60 * 60,
  worker: 6 * 60 * 60,
  listener: 4 * 60 * 60,
  monitor: 6 * 60 * 60,
};

export async function mintToken(
  config: LiveKitConfig,
  input: { churchId: string; identity: string; role: LiveRole; name?: string },
): Promise<{ token: string; url: string; room: string; identity: string }> {
  const room = roomName(input.churchId);
  const at = new AccessToken(config.apiKey, config.apiSecret, {
    identity: input.identity,
    ttl: TTL_SECONDS[input.role],
    ...(input.name !== undefined ? { name: input.name } : {}),
  });
  at.addGrant({
    roomJoin: true,
    room,
    canPublish: input.role !== 'listener' && input.role !== 'monitor',
    canSubscribe: input.role !== 'operator',
    // A monitor is not shown to the room: nobody counts or reads it.
    ...(input.role === 'monitor' ? { hidden: true } : {}),
    // State/text/commands use the app's own channel, so no data channel here.
    canPublishData: false,
  });
  const token = await at.toJwt();
  return { token, url: config.url, room, identity: input.identity };
}

export function requireLiveKit(config: LiveKitConfig | undefined): LiveKitConfig {
  if (!config) throw new AppError(503, 'live_audio_unavailable', 'Live audio is not configured on this server.');
  return config;
}
