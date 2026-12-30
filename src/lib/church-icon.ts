/**
 * CHURCH-ICON: the participant app's icon on the home screen. A church can have
 * its own drawn set (scripts/draw-church-icon.ts, files in client/public/icons);
 * every other church gets the Sanctuary Voice mark.
 */
const CHURCH_ICON_SETS: readonly string[] = ['bpms'];

export interface ChurchIcon {
  /** What an iPhone puts on the home screen. */
  readonly apple: string;
  readonly small: string;
  readonly large: string;
  /** For Android, which cuts it to its own shape. */
  readonly maskable: string;
}

/** The files of a church's icon; `set` is what the church row holds (null or unknown = the usual mark). */
export function churchIcon(set: string | null): ChurchIcon {
  const own = set !== null && CHURCH_ICON_SETS.includes(set) ? set : null;
  return {
    apple: own === null ? '/icons/apple-touch-icon.png' : `/icons/${own}-apple-touch-icon.png`,
    small: `/icons/${own ?? 'icon'}-192.png`,
    large: `/icons/${own ?? 'icon'}-512.png`,
    maskable: own === null ? '/icons/maskable-512.png' : `/icons/${own}-maskable-512.png`,
  };
}
