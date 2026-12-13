/**
 * The headphones rule: translated sound must not play out loud in the room
 * from a phone's speaker.
 *
 * In the installed app (Android now, iOS later) the audio output is read and
 * no sound plays without headphones. A browser cannot tell (not without the
 * microphone permission, which is never asked for this), so there the person
 * confirms once, "Am căștile puse", before the first sound; nothing is
 * measured. Line-out pages never use this.
 *
 * The church can turn the rule off ("Cere căști pentru ascultare").
 */
export interface HeadphoneRule {
  /** Running inside the installed app. */
  readonly inApp: boolean;
  /** The church's setting; on unless the server says otherwise. */
  readonly required: boolean;
  /** What the app's native side reports; null when it cannot tell. */
  readonly connected: boolean | null;
}

/** True when no translated sound may play: the app, the rule on, and no headphones. */
export function soundHeld(rule: HeadphoneRule): boolean {
  return rule.inApp && rule.required && rule.connected === false;
}

/**
 * What the phone tells the team about headphones. Only the installed app has
 * anything to say; a browser adds nothing to its report.
 * `heldForHeadphones` is true when the person wants sound and the rule is
 * what keeps it off.
 */
export function headphoneReport(rule: HeadphoneRule, wantsSound: boolean): { headphones?: boolean; heldForHeadphones?: boolean } {
  if (!rule.inApp || rule.connected === null) return {};
  return { headphones: rule.connected, heldForHeadphones: soundHeld(rule) && wantsSound };
}

/**
 * True when a browser must ask "Am căștile puse" before playing: the rule is on
 * and the person has not confirmed yet on this page. The installed app never
 * asks; it reads the headphones instead.
 */
export function confirmNeeded(rule: HeadphoneRule, confirmed: boolean): boolean {
  return !rule.inApp && rule.required && !confirmed;
}
