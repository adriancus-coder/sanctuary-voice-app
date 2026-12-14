/**
 * "Limba vorbitorului" in Settings: the languages the preacher speaks.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, Icon } from '../ui/index.ts';
import { api } from './api.ts';
import { t, languageInTeamLang } from './i18n.ts';
import { errorText } from './TeamApp.tsx';
import { AddLanguage } from './AddLanguage.tsx';
import { MoreHelp } from './Before.tsx';

/** At most this many speaker languages (the server's limit). */
const MAX_SPEAKER_LANGUAGES = 4;

/**
 * "Limba vorbitorului" (audit H10): which languages the preacher speaks, the
 * usual one first. Listeners of that language are told from the start that
 * the speaker already speaks their language; another listed language is
 * followed at once when detected, an unlisted one only after a few seconds.
 * A change applies at once, also during a service.
 */
export function SpeakerLanguages({ owner }: { owner: boolean }): JSX.Element {
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const [isDefault, setIsDefault] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const show = (r: { settings: { speakerLanguages: readonly string[]; speakerLanguagesInUse: readonly string[] } }): void => {
    setCodes(r.settings.speakerLanguagesInUse);
    setIsDefault(r.settings.speakerLanguages.length === 0);
  };
  useEffect(() => {
    api
      .settings()
      .then(show)
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  }, []);

  const save = (next: readonly string[]): void => {
    setError(null);
    api
      .setSpeakerLanguages(next)
      .then(show)
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };

  const list = codes ?? [];

  return (
    <Card title={t('speaker.title')} icon="voice" id="speaker">
      {codes === null ? <p class="tm-muted">{t('app.loading')}</p> : null}
      <ul class="tm-chips">
        {list.map((code, i) => (
          <li key={code} class="tm-chip" lang={code}>
            {i === 0 ? t('speaker.usual', { language: languageInTeamLang(code) }) : languageInTeamLang(code)}
            {owner && list.length > 1 ? (
              <button
                type="button"
                class="tm-chip__remove"
                aria-label={t('langs.remove', { language: languageInTeamLang(code) })}
                onClick={() => {
                  save(list.filter((c) => c !== code));
                }}
              >
                <Icon name="close" size={16} />
              </button>
            ) : null}
          </li>
        ))}
        {owner && codes !== null && list.length < MAX_SPEAKER_LANGUAGES ? (
          <li class="tm-chips__add">
            <AddLanguage
              languages={list.map((code) => ({ code }))}
              label={t('speaker.add')}
              onAdd={(code) => {
                save([...list, code]);
              }}
            />
          </li>
        ) : null}
      </ul>
      {owner && list.length > 1 ? (
        <div class="tm-cardactions">
          <Button
            variant="ghost"
            icon="refresh"
            onClick={() => {
              const [first, ...rest] = list;
              if (first !== undefined) save([...rest, first]);
            }}
          >
            {t('speaker.rotate')}
          </Button>
        </div>
      ) : null}
      <MoreHelp>{isDefault ? t('speaker.noteDefault') : t('speaker.note')}</MoreHelp>
      {!owner ? <p class="tm-muted tm-gap-top">{t('settings.ownerOnly')}</p> : null}
      {error !== null ? (
        <p class="tm-error tm-gap-top" role="alert">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
