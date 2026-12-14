/**
 * What a person types to reach their church from the front page: the word in
 * the church's address ("betel"), the whole link ("sanctuaryvoice.com/betel",
 * with or without https), or the church's name as it is written ("Betel Oslo").
 * Returns the address word to try, or null when there is nothing to try.
 */
export function churchSlugFromInput(input: string): string | null {
  let text = input.trim();
  if (text === '') return null;
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const slash = text.indexOf('/');
  if (slash >= 0) {
    // A link: the church is the first word of the path.
    text = text.slice(slash + 1).split(/[/?#]/, 1)[0] ?? '';
  } else if (/^[^\s.]+(\.[^\s.]+)+$/.test(text)) {
    // A bare site name ("sanctuaryvoice.com") names no church.
    return null;
  }
  try {
    text = decodeURIComponent(text);
  } catch {
    /* not percent-encoded: keep it as typed */
  }
  const slug = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? null : slug;
}
