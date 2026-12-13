/**
 * What a listener waits, put together for display: translation time (shared by
 * everyone on a language, measured on the server) plus delivery time (this
 * phone's own, reported by the phone). A total is shown only when both halves
 * have really been measured — never a guess.
 */
import type { ListenerInfo, ServiceSnapshot } from './api.ts';
import { streamOf } from '../listener/realtime.ts';

export type DelayLevel = 'ok' | 'warn' | 'bad';

export interface DelayView {
  readonly translationMs: number | null;
  readonly deliveryMs: number | null;
  readonly totalMs: number | null;
  readonly level: DelayLevel | null;
}

/** Under 5 s reads as simultaneous enough to follow; past 9 s people lose the thread. */
export function levelOf(totalMs: number): DelayLevel {
  if (totalMs < 5000) return 'ok';
  if (totalMs < 9000) return 'warn';
  return 'bad';
}

export function translationMsFor(service: ServiceSnapshot | null, language: string | null, voice: string | null = null): number | null {
  const lang = streamOf(service, language, voice);
  const latencyMs = lang?.latencyMs ?? null;
  if (latencyMs === null) return null;
  return latencyMs + (lang?.lagMs ?? 0);
}

export function delayOf(listener: ListenerInfo, service: ServiceSnapshot | null): DelayView {
  const translationMs = translationMsFor(service, listener.language, listener.voice);
  const deliveryMs = listener.delivery?.totalMs ?? null;
  const totalMs = translationMs !== null && deliveryMs !== null ? translationMs + deliveryMs : null;
  return { translationMs, deliveryMs, totalMs, level: totalMs !== null ? levelOf(totalMs) : null };
}
