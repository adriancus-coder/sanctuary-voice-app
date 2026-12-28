/**
 * The listener's guided help ("Am o problemă"): what can be wrong, and the
 * steps that may fix it, each one something the app really does (start the
 * sound, reconnect, reload, change the language, show the text, play a test
 * sound) or a plain explanation of a state the app already knows about
 * (the service has not started, a song is on, the speaker speaks your language).
 *
 * The plan is worked out on the phone from the phone's own state, so it is
 * instant, costs nothing and works on a bad connection. The AI only helps
 * where words are free text: sorting a description into one of these issues,
 * and translating the conversation with the team.
 *
 * Shared by the server (to validate what a phone reports) and the listener app.
 */

/** What the person says is wrong. */
export const HELP_ISSUES = ['noSound', 'cutting', 'delay', 'language', 'text', 'other'] as const;
export type HelpIssue = (typeof HELP_ISSUES)[number];

/**
 * One step of the guide. Action steps have a button that does it on the phone;
 * the rest explain something the person can check or wait for.
 */
export const HELP_STEPS = [
  // explanations of a known state
  'offline',
  'notStarted',
  'song',
  'speakerYours',
  'waitingPlace',
  'paused',
  'waitingSpeaker',
  'langStarting',
  'connectHeadphones',
  'weak',
  'keepOpen',
  'volume',
  'delayNormal',
  // actions
  'startSound',
  'testTone',
  'reconnect',
  'reload',
  'changeLanguage',
  'showText',
] as const;
export type HelpStep = (typeof HELP_STEPS)[number];

/** Steps whose button does something on the phone. */
export const HELP_ACTIONS: ReadonlySet<HelpStep> = new Set<HelpStep>(['startSound', 'testTone', 'reconnect', 'reload', 'changeLanguage', 'showText']);

/** What the phone knows about itself when the guide opens or moves on. */
export interface HelpView {
  /** The realtime channel is up. */
  readonly connected: boolean;
  /** The team has started the translation. */
  readonly running: boolean;
  /** The speech translation is paused for a song on the worship app's screen. */
  readonly songPaused: boolean;
  /** The speaker speaks this phone's language: there is nothing to translate. */
  readonly muted: boolean;
  /** This language waits for a free place under the church's cap on streams. */
  readonly capped: boolean;
  /** The translation is stopped until the team restarts it (Google's credit ran out). */
  readonly paused?: boolean;
  /** Nobody has spoken for a long while: the translation starts by itself at the next word. */
  readonly waitingSpeaker?: boolean;
  /** This language's translation is running (false: starting or reconnecting; null: unknown). */
  readonly languageActive: boolean | null;
  /** The installed app holds the sound until headphones are connected. */
  readonly heldForHeadphones: boolean;
  /** The sound is playing now. */
  readonly playing: boolean;
  /** The repeated breaks of the connection made the phone call it weak. */
  readonly weak: boolean;
  /** The reading screen is on. */
  readonly showText: boolean;
  /** The church offers more than one language. */
  readonly languages: number;
}

/**
 * The steps for an issue, most likely first. A state that fully explains the
 * issue comes first; actions follow, cheapest first, ending with a reload.
 */
export function helpSteps(issue: HelpIssue, v: HelpView): HelpStep[] {
  const steps: HelpStep[] = [];
  const add = (step: HelpStep, when = true): void => {
    if (when && !steps.includes(step)) steps.push(step);
  };
  // Without the connection nothing else can be checked; reconnecting is the fix.
  if (!v.connected) {
    add('offline');
    add('reconnect');
  }
  switch (issue) {
    case 'noSound':
      add('notStarted', !v.running);
      add('song', v.running && v.songPaused);
      add('speakerYours', v.running && v.muted);
      add('waitingPlace', v.running && v.capped);
      add('paused', v.running && v.paused === true);
      add('waitingSpeaker', v.running && v.waitingSpeaker === true);
      add('langStarting', v.running && v.languageActive === false && !v.capped && v.paused !== true && v.waitingSpeaker !== true);
      add('connectHeadphones', v.heldForHeadphones);
      add('startSound', !v.playing && !v.heldForHeadphones);
      add('testTone', !v.heldForHeadphones);
      add('volume');
      add('reconnect');
      add('reload');
      break;
    case 'cutting':
      add('weak', v.weak);
      add('keepOpen');
      add('reconnect');
      add('reload');
      break;
    case 'delay':
      add('delayNormal');
      add('reconnect');
      add('reload');
      break;
    case 'language':
      add('speakerYours', v.running && v.muted);
      add('changeLanguage', v.languages > 1);
      break;
    case 'text':
      add('notStarted', !v.running);
      add('showText', !v.showText);
      add('reconnect');
      break;
    case 'other':
      break;
  }
  return steps;
}

/** A short id a phone gives each chat message it sends, so the server's answer can name it. */
export const HELP_MESSAGE_ID = /^[0-9A-Za-z]{4,16}$/;
/** The longest chat message a phone may send. */
export const HELP_MESSAGE_MAX = 500;
/** The longest description sent to be sorted into an issue. */
export const HELP_TRIAGE_MAX = 300;
