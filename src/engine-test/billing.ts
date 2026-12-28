/**
 * GEMINI-SAVE: whether a refusal from Google is about money (the prepaid credit
 * is spent, the spending cap is reached, billing is off). Trying again cannot
 * help until somebody pays, so nothing may retry on it by itself.
 *
 * Google's reasons arrive cut to 123 bytes (the WebSocket limit), so each one is
 * told from the start of its sentence. The ordinary rate limit also mentions
 * billing ("exceeded your current quota, please check your plan and billing
 * details"): it passes by itself and is not one of these.
 */
const BILLING: readonly RegExp[] = [
  /prepay\w* credit/,
  /\bcredits? (balance )?(is|are|has been|have been) (depleted|exhausted|used up)/,
  /\b(insufficient|not enough|no remaining|out of) (prepaid )?(credit|funds)/,
  /spend(ing)? (cap|limit)\b/,
  /billing (account )?(is |has been )?(not (active|enabled|open)|disabled|closed)/,
  /(requires?|enable) billing\b/,
];

export function isBillingRefusal(message: string): boolean {
  const m = message.toLowerCase();
  return BILLING.some((r) => r.test(m));
}
