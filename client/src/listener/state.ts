/**
 * The listener app's reactive state, as signals. One place so screens read the
 * same values and the orchestrator (ListenerApp) is the only writer.
 */
import { computed, signal } from '@preact/signals';
import { isNativeApp } from '../native.ts';
import { confirmNeeded, soundHeld, type HeadphoneRule } from '../../../src/lib/headphones.ts';
import type { ChurchInfo } from './api.ts';
import type { HelpIssue, HelpStep } from '../../../src/lib/help.ts';
import { streamOf, type ServiceSnapshot } from './realtime.ts';

export type Phase = 'loading' | 'choose' | 'live' | 'error';

export interface SongView {
  /** The section's identity (the same section sung again has the same one). */
  readonly hash: string;
  readonly title: string;
  readonly section: string;
  readonly text: string;
  readonly nextLabel: string | null;
  /** The first line of the section that follows, already in this language. */
  readonly nextLine: string | null;
  /** False when it could not be translated now: the section is shown as sung. */
  readonly translated: boolean;
}

/** A finished paragraph of text. */
export interface Paragraph {
  readonly entry: number;
  readonly text: string;
}
/** The paragraph being spoken right now; everything from `freshFrom` on has only just arrived. */
export interface Progress {
  readonly entry: number;
  readonly text: string;
  readonly freshFrom: number;
}
export interface TextFlow {
  readonly paragraphs: readonly Paragraph[];
  readonly progress: Progress | null;
}
export const EMPTY_FLOW: TextFlow = { paragraphs: [], progress: null };
/** How many finished paragraphs a phone keeps on screen. */
const KEEP_PARAGRAPHS = 40;

/** Adds one piece from the server to a flow of text. */
export function addToFlow(flow: TextFlow, piece: { text: string; final: boolean; entry: number }): TextFlow {
  if (piece.final) {
    const others = flow.paragraphs.filter((p) => p.entry !== piece.entry);
    const paragraphs = [...others, { entry: piece.entry, text: piece.text }].slice(-KEEP_PARAGRAPHS);
    return { paragraphs, progress: flow.progress !== null && flow.progress.entry <= piece.entry ? null : flow.progress };
  }
  const before = flow.progress !== null && flow.progress.entry === piece.entry ? flow.progress : null;
  const grew = before !== null && piece.text.length > before.text.length;
  return {
    paragraphs: flow.paragraphs,
    progress: { entry: piece.entry, text: piece.text, freshFrom: before === null ? 0 : grew ? before.text.length : before.freshFrom },
  };
}
export interface SignalBanner {
  readonly id: string;
  readonly text: string;
}

export const phase = signal<Phase>('loading');
/** Why the app could not open or join, in a form the screen can word in the listener's language. */
export type ErrorKind = 'noConnection' | 'noChurch' | 'noAddress' | 'blocked' | 'full' | 'noAudio' | 'demoEnded' | 'other';
export const errorKind = signal<ErrorKind>('other');
export const church = signal<ChurchInfo | null>(null);
export const language = signal<string | null>(null);
export const deviceCode = signal<string | null>(null);

export const service = signal<ServiceSnapshot | null>(null);
/** DEMO-CHURCH: the demo's daily translation time is spent; the waiting screen says it ended for today. */
export const dayLimit = signal(false);
export const connected = signal(false);
export const weakConnection = signal(false);
export const lowBandwidth = signal(false);

export const playing = signal(false);
/** The audio room's link: anything but 'connected' shows "the sound was interrupted, reconnecting". */
export const audioLink = signal<'connected' | 'reconnecting' | 'disconnected'>('connected');
/** The listener asked to hear audio (tapped play) but it has not started yet → show the big tap button. */
export const awaitingTap = signal(false);

/**
 * Headphones, as the installed app reports them; null in a browser, where
 * there is no such state.
 */
export const headphones = signal<boolean | null>(null);
/** The person asked for sound and has not paused it (it may be held back meanwhile). */
export const wantSound = signal(false);
export function headphoneRule(): HeadphoneRule {
  return { inApp: isNativeApp(), required: church.value?.requireHeadphones !== false, connected: headphones.value };
}
/** The installed app is keeping the sound off until headphones are connected. */
export const heldForHeadphones = computed(() => soundHeld(headphoneRule()));
/** In a browser: the person tapped "Am căștile puse" on this page load (a reload asks again). */
export const headphonesConfirmed = signal(false);
/** In a browser: the "Pune-ți căștile" step stands open, waiting for the confirmation. */
export const askingHeadphones = signal(false);
/** A browser must ask for the confirmation before any sound. */
export function headphonesUnconfirmed(): boolean {
  return confirmNeeded(headphoneRule(), headphonesConfirmed.value);
}

export const showText = signal(false);
export const songVoice = signal(true);
/** The listener's choice: the original sound at songs (on by default, heard where the church sends it). */
export const songOriginal = signal(true);
/** The balance between music and voice at songs, 0..100. */
export const songBalance = signal(50);
/** The current section's voice, for "read again" on the lyrics card. */
export const songAudioUrl = signal<string | null>(null);
/** The voice is reading a song section right now. */
export const songReading = signal(false);
/** Reading text size, in steps around the default (0). */
export const textSize = signal(0);
export const transcript = signal<TextFlow>(EMPTY_FLOW);
/** The speaker's own words, shown when they speak this phone's language. */
export const sourceFlow = signal<TextFlow>(EMPTY_FLOW);
export const song = signal<SongView | null>(null);

export const banner = signal<SignalBanner | null>(null);
/** A message from the team: typed text already in this language, or a built-in one worded from the bundle. */
export interface TeamMessage {
  readonly text: string | null;
  readonly preset: string | null;
}
export const operatorMessage = signal<TeamMessage | null>(null);
export const problemSent = signal(false);

/**
 * The guided help ("Am o problemă"), null while closed. `choose`: what is
 * wrong; `finding`: a description is being sorted; `steps`: one fix at a
 * time; `solved`: it works now; `chat`: writing to the team.
 */
export type HelpStage = 'choose' | 'finding' | 'steps' | 'solved' | 'chat';
export interface HelpState {
  readonly stage: HelpStage;
  readonly issue: HelpIssue | null;
  readonly steps: readonly HelpStep[];
  readonly index: number;
  /** The steps whose button the person pressed. */
  readonly tried: readonly HelpStep[];
  /** What the person typed: kept from the description into the message to the team. */
  readonly draft: string;
}
export const help = signal<HelpState | null>(null);
/** One line of the conversation with the team, kept for this page load. */
export interface ChatLine {
  readonly id: string;
  readonly from: 'me' | 'team';
  readonly text: string;
  readonly status: 'sending' | 'sent' | 'failed';
}
export const chat = signal<readonly ChatLine[]>([]);

/**
 * Why nothing is translated for this phone right now although the service
 * runs, as the string that says it; null when it is being translated.
 */
export function pausedNote(): 'listen.paused' | 'listen.waitingSpeaker' | 'listen.waitingPlace' | null {
  const s = service.value;
  if (s?.running !== true) return null;
  const mine = streamOf(s, language.value);
  if (s.halted === true && mine?.active !== true) return 'listen.paused';
  if (s.waitingForVoice === true) return 'listen.waitingSpeaker';
  if (mine?.capped === true) return 'listen.waitingPlace';
  return null;
}

/** The per-language state for the language this phone is listening to. */
export function currentLanguageState(): { active: boolean; muted: boolean; capped: boolean } | null {
  const found = streamOf(service.value, language.value);
  return found ? { active: found.active, muted: found.muted, capped: found.capped === true } : null;
}
