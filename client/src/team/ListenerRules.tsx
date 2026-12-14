/**
 * Rules for who may listen: the listener limit and the blocked phones.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, TextField } from '../ui/index.ts';
import { api, type Account } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { t } from './i18n.ts';

/**
 * The listener limit (owner) and the blocked phones. In Settings both sit in a
 * card; on the live screen only the blocked phones stay, folded away, so a
 * phone blocked by mistake can be let back in without leaving the service.
 */
export function ListenerRules({ account, place }: { account: Account; place: 'live' | 'settings' }): JSX.Element {
  const live = place === 'live';
  const owner = account.role === 'owner';
  const [limit, setLimit] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [blocked, setBlocked] = useState<readonly string[]>([]);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (): void => {
    void api
      .settings()
      .then((r) => {
        setLimit(r.settings.listenerLimit);
        // Keep what the owner has already started typing.
        setDraft((typed) => (typed !== '' ? typed : r.settings.listenerLimit !== null ? String(r.settings.listenerLimit) : ''));
      })
      .catch(() => undefined);
    void api
      .blocked()
      .then((r) => {
        setBlocked(r.blocked);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!live) load();
    // Settings loads at once; the live fold loads when it is opened.
  }, [live]);

  const content = (
    <div class="tm-rules__body">
      {live ? null : (
        <>
          {owner ? (
            <form
              class="tm-inline"
              onSubmit={(e) => {
                e.preventDefault();
                const n = draft.trim() === '' ? null : Number.parseInt(draft, 10);
                if (n !== null && (!Number.isFinite(n) || n < 1)) return;
                setError(null);
                void api
                  .setListenerLimit(n)
                  .then((r) => {
                    setLimit(r.settings.listenerLimit);
                    setSaved(true);
                    setTimeout(() => {
                      setSaved(false);
                    }, 2500);
                  })
                  .catch((err: unknown) => {
                    setError(errorText(err));
                  });
              }}
            >
              <TextField
                label={t('limit.label')}
                hint={t('limit.note')}
                type="number"
                inputMode="numeric"
                min={1}
                placeholder={t('limit.none')}
                value={draft}
                onInput={(e) => {
                  setDraft(e.currentTarget.value);
                }}
              />
              <Button variant="secondary" type="submit">
                {t('limit.save')}
              </Button>
            </form>
          ) : (
            <p class="tm-muted">{limit !== null ? t('limit.current', { n: limit }) : t('limit.none')}</p>
          )}
        </>
      )}
      <div aria-live="polite">
        {saved ? <p class="tm-status is-ok">{limit !== null ? t('limit.current', { n: limit }) : t('limit.none')}</p> : null}
        {error !== null ? <p class="tm-error">{error}</p> : null}
      </div>
      {live ? null : <h4 class="tm-detail__heading">{t('blocked.title')}</h4>}
      {blocked.length === 0 ? (
        <p class="tm-muted">{t('blocked.none')}</p>
      ) : (
        <ul class="tm-blocked">
          {blocked.map((code) => (
            <li key={code}>
              <span class="tm-code tm-code--plain">{code}</span>
              <Button
                variant="outline"
                onClick={() => {
                  void api
                    .block(code, false)
                    .then((r) => {
                      setBlocked(r.blocked);
                    })
                    .catch((err: unknown) => {
                      setError(errorText(err));
                    });
                }}
              >
                {t('action.unblock')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  if (!live) {
    return (
      <Card title={t('limit.title')} icon="users" id="listeners">
        {content}
      </Card>
    );
  }
  return (
    <details
      class="tm-rules"
      onToggle={(e) => {
        if (e.currentTarget.open) load();
      }}
    >
      <summary>{t('blocked.title')}</summary>
      {content}
    </details>
  );
}
