/**
 * "Add a language": a button that opens a short picker of the languages the
 * church does not offer yet. Used before the service (screen 5) and while it
 * runs, where adding one leaves everyone already listening as they are.
 */
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Button } from '../ui/index.ts';
import type { EventLanguage } from './api.ts';
import { t, languageInTeamLang } from './i18n.ts';

/** Languages offered under "Add a language". Others can be added by the owner through the API. */
export const CANDIDATES = ['ro', 'nb', 'en', 'ru', 'uk', 'pl', 'de', 'fr', 'es', 'it', 'pt', 'ar', 'fa', 'ti', 'am', 'sw', 'so', 'tr', 'hu', 'bg', 'sr', 'lt', 'lv', 'fi', 'sv', 'da', 'nl', 'el', 'hi', 'ur', 'zh', 'vi', 'tl'];

function ownName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code === 'nb' ? 'no' : code);
    if (name !== undefined && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    /* unknown code */
  }
  return code;
}

export function AddLanguage({ languages, busy = false, label, onAdd }: { languages: readonly Pick<EventLanguage, 'code'>[]; busy?: boolean; label?: string; onAdd: (code: string) => void }): JSX.Element | null {
  const [adding, setAdding] = useState(false);
  const available = CANDIDATES.filter((c) => !languages.some((l) => l.code === c));
  const [choice, setChoice] = useState(available[0] ?? '');
  // Keep the pending choice valid as languages are added.
  const picked = available.includes(choice) ? choice : (available[0] ?? '');
  if (available.length === 0) return null;

  if (!adding) {
    return (
      <Button
        variant="ghost"
        icon="plus"
        class="tm-gap-top"
        onClick={() => {
          setAdding(true);
        }}
      >
        {label ?? t('langs.add')}
      </Button>
    );
  }
  return (
    <form
      class="tm-addlang"
      onSubmit={(e) => {
        e.preventDefault();
        if (picked !== '') onAdd(picked);
        setAdding(false);
      }}
    >
      <label class="tm-select">
        <span class="tm-select__label">{t('langs.choose')}</span>
        <select
          value={picked}
          onChange={(e) => {
            setChoice(e.currentTarget.value);
          }}
        >
          {available.map((code) => (
            <option key={code} value={code}>
              {`${ownName(code)} (${languageInTeamLang(code)})`}
            </option>
          ))}
        </select>
      </label>
      <div class="tm-row">
        <Button variant="secondary" type="submit" disabled={busy}>
          {t('langs.confirm')}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setAdding(false);
          }}
        >
          {t('langs.cancel')}
        </Button>
      </div>
    </form>
  );
}
