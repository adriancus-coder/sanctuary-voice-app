/**
 * A permissive BCP-47-ish language-code check, shared by the stores and routes so
 * a code is validated and normalised (lower-cased) the same way everywhere.
 */
const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z]{2,4})?$/i;

export function isValidLanguage(code: string): boolean {
  return LANGUAGE_CODE.test(code.trim());
}

export function assertValidLanguage(code: string): string {
  const trimmed = code.trim();
  if (!LANGUAGE_CODE.test(trimmed)) throw new Error(`invalid language code: ${code}`);
  return trimmed.toLowerCase();
}
