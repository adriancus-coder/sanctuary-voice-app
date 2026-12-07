/**
 * Quick signals: a short cue the operator sends to the whole room at once,
 * bypassing the engine. Each is translated (and, in a later stage, voiced) in
 * advance for every language, so a tap delivers an instant banner in each
 * listener's language — no translation latency.
 *
 * The five defaults ship with ro/nb/en/ru text built in; a church can override
 * or extend the list (church_signal), and anything a listener's language is
 * missing falls back to English, never Romanian.
 */
export interface SignalDef {
  readonly id: string;
  readonly translations: Readonly<Record<string, string>>;
}

export const DEFAULT_SIGNALS: readonly SignalDef[] = [
  { id: 'stand', translations: { ro: 'Ne ridicăm', nb: 'Vi reiser oss', en: 'We stand', ru: 'Встаём' } },
  { id: 'sit', translations: { ro: 'Ne așezăm', nb: 'Vi setter oss', en: 'We sit', ru: 'Садимся' } },
  { id: 'pray', translations: { ro: 'Ne rugăm', nb: 'La oss be', en: 'Let us pray', ru: 'Помолимся' } },
  { id: 'bible', translations: { ro: 'Citim din Biblie', nb: 'Vi leser fra Bibelen', en: 'We read from the Bible', ru: 'Читаем из Библии' } },
  { id: 'break', translations: { ro: 'Pauză scurtă', nb: 'Kort pause', en: 'Short break', ru: 'Короткий перерыв' } },
];

/** The signal's text in a language (English fallback, then the id as a last resort). */
export function signalText(def: SignalDef, lang: string): string {
  const base = lang.toLowerCase().split('-')[0] ?? lang;
  return def.translations[base] ?? def.translations['en'] ?? def.id;
}
