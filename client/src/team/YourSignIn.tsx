/**
 * "Your sign-in", a card on the settings page: the signed-in person's own
 * passkeys (add, rename, remove) and password (set or change).
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, TextField } from '../ui/index.ts';
import { api, ApiError, type Passkey } from './api.ts';
import { addPasskeyHere } from './Access.tsx';
import { deviceName, passkeysSupported, wasCancelled } from './passkey.ts';
import { errorText } from './TeamApp.tsx';
import { dateText, t } from './i18n.ts';

export function YourSignIn(): JSX.Element {
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState(deviceName());
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = (): void => {
    void Promise.all([api.passkeys(), api.me()])
      .then(([list, me]) => {
        setPasskeys(list.passkeys);
        setHasPassword(me.account.hasPassword === true);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };
  useEffect(load, []);

  const run = (work: () => Promise<unknown>, onFail?: (err: unknown) => string | null): void => {
    setBusy(true);
    setError(null);
    void work()
      .then(() => {
        setAdding(false);
        setRenaming(null);
        setRemoving(null);
        load();
      })
      .catch((err: unknown) => {
        setError(onFail ? onFail(err) : errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Card title={t('access.title')} icon="key" id="sign-in">
      {error !== null ? (
        <p class="tm-error" role="alert">
          {error}
        </p>
      ) : null}

      <h4 class="tm-set__heading tm-gap-top">{t('access.passkeys')}</h4>
      <p class="tm-muted">{t('passkey.what')}</p>
      {passkeys?.length === 0 ? <p class="tm-muted tm-gap-top">{t('access.noPasskeys')}</p> : null}
      {passkeys && passkeys.length > 0 ? (
        <ul class="tm-set__list">
          {passkeys.map((p) => (
            <li key={p.id}>
              {renaming?.id === p.id ? (
                <form
                  class="tm-inline tm-set__confirm"
                  onSubmit={(e) => {
                    e.preventDefault();
                    run(() => api.renamePasskey(p.id, renaming.name.trim()));
                  }}
                >
                  <TextField
                    label={t('access.passkeyName')}
                    required
                    maxLength={60}
                    value={renaming.name}
                    onInput={(e) => {
                      setRenaming({ id: p.id, name: e.currentTarget.value });
                    }}
                  />
                  <div class="tm-row tm-inline__end">
                    <Button variant="primary" type="submit" disabled={busy}>
                      {t('access.save')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setRenaming(null);
                      }}
                    >
                      {t('access.cancel')}
                    </Button>
                  </div>
                </form>
              ) : removing === p.id ? (
                <div class="tm-set__confirm" role="group" aria-label={t('access.remove')}>
                  <p>{t('access.removeConfirm', { name: p.name })}</p>
                  <Button
                    variant="danger"
                    disabled={busy}
                    onClick={() => {
                      run(() => api.removePasskey(p.id));
                    }}
                  >
                    {t('access.removeYes')}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setRemoving(null);
                    }}
                  >
                    {t('access.cancel')}
                  </Button>
                </div>
              ) : (
                <>
                  <div class="tm-set__what">
                    <span class="tm-set__name">{p.name}</span>
                    <span class="tm-muted tm-small">
                      {t('access.added', { date: dateText(p.createdAt) })},{' '}
                      {p.lastUsedAt ? t('access.lastUsed', { date: dateText(p.lastUsedAt) }) : t('access.neverUsed')}
                    </span>
                  </div>
                  <div class="tm-row">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setRemoving(null);
                        setRenaming({ id: p.id, name: p.name });
                      }}
                    >
                      {t('access.rename')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setRenaming(null);
                        setRemoving(p.id);
                      }}
                    >
                      {t('access.remove')}
                    </Button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {passkeysSupported() ? (
        adding ? (
          <form
            class="tm-inline tm-gap-top"
            onSubmit={(e) => {
              e.preventDefault();
              run(
                () => addPasskeyHere(name.trim()),
                (err) => (wasCancelled(err) ? null : err instanceof ApiError ? errorText(err) : t('passkey.failed')),
              );
            }}
          >
            <TextField
              label={t('access.passkeyName')}
              hint={t('access.passkeyNameHint')}
              maxLength={60}
              value={name}
              onInput={(e) => {
                setName(e.currentTarget.value);
              }}
            />
            <div class="tm-row tm-inline__end">
              <Button variant="primary" type="submit" disabled={busy}>
                {t('passkey.add')}
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAdding(false);
                }}
              >
                {t('access.cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <div class="tm-gap-top">
            <Button
              variant="outline"
              onClick={() => {
                setAdding(true);
              }}
            >
              {t('passkey.title')}
            </Button>
          </div>
        )
      ) : (
        <p class="tm-muted tm-gap-top">{t('passkey.unsupported')}</p>
      )}

      {hasPassword === null ? null : <PasswordPart has={hasPassword} onSaved={load} />}
    </Card>
  );
}

function PasswordPart({ has, onSaved }: { has: boolean; onSaved: () => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.setPassword(next, has ? current : undefined);
      setOpen(false);
      setCurrent('');
      setNext('');
      setSaved(true);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 400 && has ? t('access.currentWrong') : errorText(err));
    }
    setBusy(false);
  }

  return (
    <div class="tm-set__section">
      <h4 class="tm-set__heading">{t('access.password')}</h4>
      <p class="tm-muted">{has ? t('access.hasPassword') : t('access.noPassword')}</p>
      {saved && !open ? (
        <p class="tm-status is-ok" role="status">
          {t('access.passwordSaved')}
        </p>
      ) : null}
      {open ? (
        <form
          class="tm-invite tm-gap-top"
          onSubmit={(e) => {
            void submit(e);
          }}
        >
          {has ? (
            <TextField
              label={t('access.current')}
              type="password"
              autocomplete="current-password"
              required
              value={current}
              onInput={(e) => {
                setCurrent(e.currentTarget.value);
              }}
            />
          ) : null}
          <TextField
            label={t('access.new')}
            type="password"
            autocomplete="new-password"
            required
            minLength={10}
            hint={t('firstrun.passwordHint')}
            value={next}
            onInput={(e) => {
              setNext(e.currentTarget.value);
            }}
          />
          {error !== null ? (
            <p class="tm-error" role="alert">
              {error}
            </p>
          ) : null}
          <div class="tm-row">
            <Button variant="primary" type="submit" disabled={busy}>
              {t('access.save')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setOpen(false);
                setError(null);
              }}
            >
              {t('access.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <div class="tm-gap-top">
          <Button
            variant="outline"
            onClick={() => {
              setSaved(false);
              setOpen(true);
            }}
          >
            {has ? t('access.change') : t('access.set')}
          </Button>
        </div>
      )}
    </div>
  );
}
