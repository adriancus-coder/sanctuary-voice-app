/**
 * The headphones rule: translated sound must not play out loud in the room
 * from a phone's speaker.
 *
 * It applies to the installed app only (Android now, iOS later), because only
 * there can the audio output be read. In a browser or the installed web app
 * nothing about headphones is asked, shown or measured: `inApp` is false and
 * every answer here is "carry on". Line-out pages never use this.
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
