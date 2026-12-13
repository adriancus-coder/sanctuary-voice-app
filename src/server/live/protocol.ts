/**
 * Reading what a phone sends on the realtime channel. Anything on the wire is
 * untrusted, so each message is checked against its shape before the rest of
 * the server sees it; anything else is dropped silently.
 */
import type { RawData } from 'ws';
import { z } from 'zod';
import type { ClientMessage } from './realtime.ts';
import { LISTENER_VOICES } from '../../lib/voices.ts';
import { HELP_ISSUES, HELP_STEPS, HELP_MESSAGE_ID, HELP_MESSAGE_MAX, HELP_TRIAGE_MAX } from '../../lib/help.ts';

const LANGUAGE = z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i);
const VOICE = z.enum(LISTENER_VOICES.map((v) => v.id) as [string, ...string[]]);
/** Diagnostics are a small flat record; cap it so a phone cannot park data here. */
const STATE = z.record(z.string().max(40), z.union([z.string().max(400), z.number(), z.boolean(), z.null()])).refine((r) => Object.keys(r).length <= 24);

const clientMessage = z.discriminatedUnion('t', [
  // voice: absent keeps the current one, null is the default (the speaker's own voice).
  z.object({ t: z.literal('subscribe'), language: LANGUAGE, voice: VOICE.nullable().optional() }),
  z.object({ t: z.literal('diag'), state: STATE }),
  z.object({ t: z.literal('problem'), state: STATE }),
  z.object({ t: z.literal('played'), seq: z.number().int().nonnegative(), transitMs: z.number(), bufferMs: z.number().nullable() }),
  z.object({ t: z.literal('tone'), played: z.boolean() }),
  z.object({ t: z.literal('ping'), c: z.number() }),
  z.object({ t: z.literal('help'), issue: z.enum(HELP_ISSUES).nullable(), tried: z.array(z.enum(HELP_STEPS)).max(20), solved: z.boolean().nullable(), escalated: z.boolean() }),
  z.object({ t: z.literal('chat'), id: z.string().regex(HELP_MESSAGE_ID), text: z.string().trim().min(1).max(HELP_MESSAGE_MAX) }),
  z.object({ t: z.literal('triage'), text: z.string().trim().min(1).max(HELP_TRIAGE_MAX) }),
]);

export function rawToString(raw: RawData): string {
  if (Buffer.isBuffer(raw)) return raw.toString('utf8');
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf8');
  return Buffer.from(raw).toString('utf8'); // ArrayBuffer
}

export function parseClientMessage(raw: RawData | string): ClientMessage | null {
  try {
    const text = typeof raw === 'string' ? raw : rawToString(raw);
    if (text.length > 8192) return null;
    const parsed = clientMessage.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
