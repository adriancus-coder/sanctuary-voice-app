/**
 * Getting into the team's side (light world, one small card in the middle of
 * the page): sign-in with the church account first when it is configured, then
 * a passkey and email + password (while LOCAL_SIGNIN is on), asking
 * for a password-reset link, choosing the new password from that link, and
 * accepting an invitation.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, TextField } from '../ui/index.ts';
import { api, ApiError, type Account, type InvitationView, type Passkey, type SignInWays } from './api.ts';
import { createPasskey, deviceName, passkeysSupported, usePasskey, wasCancelled } from './passkey.ts';
import { errorText } from './TeamApp.tsx';
import { t } from './i18n.ts';
import { teamHref } from './base.ts';

const MIN_PASSWORD = 10;

/** Creates a passkey on this device for the signed-in account and stores it on the server. */
export async function addPasskeyHere(name: string): Promise<Passkey> {
  const options = await api.passkeyOptions();
  const response = await createPasskey(options);
  return (await api.addPasskey(response, name)).passkey;
}

function ErrorLine({ text }: { text: string | null }): JSX.Element | null {
  if (text === null) return null;
  return (
    <p class="tm-error" role="alert">
      {text}
    </p>
  );
}

/** What the server said when the church-account sign-in came back without a session (`?account=` on the sign-in page). */
type AccountNotice = 'unreachable' | 'expired' | 'cancelled' | 'failed' | 'no_app' | 'no_email' | 'unknown' | 'disabled' | 'no_church' | 'unknown_church' | 'church_refused';
const NOTICES: readonly AccountNotice[] = ['unreachable', 'expired', 'cancelled', 'failed', 'no_app', 'no_email', 'unknown', 'disabled', 'no_church', 'unknown_church', 'church_refused'];
const NO_ACCESS: readonly AccountNotice[] = ['no_app', 'no_email', 'unknown', 'disabled', 'no_church', 'unknown_church', 'church_refused'];

/** Reads the notice once and takes it out of the address, so a reload starts clean. */
function takeAccountNotice(): AccountNotice | null {
  const params = new URLSearchParams(location.search);
  const raw = params.get('account');
  if (raw === null) return null;
  params.delete('account');
  const rest = params.toString();
  history.replaceState(history.state, '', `${location.pathname}${rest === '' ? '' : `?${rest}`}${location.hash}`);
  return (NOTICES as readonly string[]).includes(raw) ? (raw as AccountNotice) : null;
}

/** Off to the account service; it sends the browser back to this page signed in. */
function signInWithAccount(): void {
  location.assign(`/auth/login?next=${encodeURIComponent(location.pathname)}`);
}

/** The person is known at the account service but may not use Sanctuary Voice here. */
function NoAccess({ notice, onBack }: { notice: AccountNotice; onBack: () => void }): JSX.Element {
  return (
    <Card title={t('noaccess.title')} class="tm-auth">
      <p class="tm-auth__note" role="alert">
        {t(`noaccess.${notice}`)}
      </p>
      <Button
        variant="primary"
        size="lg"
        block
        onClick={() => {
          location.assign('/auth/switch');
        }}
      >
        {t('noaccess.switch')}
      </Button>
      <button type="button" class="tm-link tm-auth__aside" onClick={onBack}>
        {t('noaccess.back')}
      </button>
    </Card>
  );
}

export function SignIn({ onDone, ways = { account: false, local: true } }: { onDone: (a: Account) => void; ways?: SignInWays }): JSX.Element {
  const [notice, setNotice] = useState<AccountNotice | null>(() => (ways.account ? takeAccountNotice() : null));
  const [forgot, setForgot] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canPasskey = passkeysSupported();

  async function withPasskey(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const options = await api.passkeySignInOptions();
      const response = await usePasskey(options);
      onDone((await api.passkeySignIn(response)).account);
    } catch (err) {
      if (!wasCancelled(err)) setError(t('signin.passkeyFailed'));
      setBusy(false);
    }
  }

  async function withPassword(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone((await api.signIn(email, password)).account);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  if (notice !== null && NO_ACCESS.includes(notice)) {
    return (
      <NoAccess
        notice={notice}
        onBack={() => {
          setNotice(null);
        }}
      />
    );
  }

  if (forgot) {
    return (
      <ForgotPassword
        email={email}
        onBack={() => {
          setForgot(false);
        }}
      />
    );
  }

  const unreachable = notice === 'unreachable';
  const accountLine = notice === null ? null : unreachable ? `${t('account.unreachable')}${ways.local ? ` ${t('account.unreachableFallback')}` : ''}` : t(`account.${notice}`);
  const accountFirst = ways.account ? (
    <>
      <Button variant="primary" size="lg" block disabled={busy} onClick={signInWithAccount}>
        {unreachable ? t('account.retry') : t('signin.account')}
      </Button>
      <p class="tm-muted tm-auth__lead">{t('signin.accountNote')}</p>
      <ErrorLine text={accountLine} />
    </>
  ) : null;

  // Only the church account (LOCAL_SIGNIN off).
  if (ways.account && !ways.local) {
    return (
      <Card title={t('signin.title')} class="tm-auth">
        {accountFirst}
      </Card>
    );
  }

  return (
    <Card title={t('signin.title')} class="tm-auth">
      {accountFirst}
      {accountFirst !== null ? <p class="tm-auth__or">{t('signin.asBefore')}</p> : null}
      {canPasskey ? (
        <>
          <Button
            variant={ways.account ? 'outline' : 'primary'}
            size="lg"
            block
            disabled={busy}
            onClick={() => {
              void withPasskey();
            }}
          >
            {t('signin.passkey')}
          </Button>
          <p class="tm-auth__or">{t('signin.or')}</p>
        </>
      ) : null}
      <form
        onSubmit={(e) => {
          void withPassword(e);
        }}
      >
        <TextField
          label={t('signin.email')}
          type="email"
          autocomplete="username"
          required
          value={email}
          onInput={(e) => {
            setEmail(e.currentTarget.value);
          }}
        />
        <TextField
          label={t('signin.password')}
          type="password"
          autocomplete="current-password"
          required
          value={password}
          onInput={(e) => {
            setPassword(e.currentTarget.value);
          }}
        />
        <ErrorLine text={error} />
        <Button variant={canPasskey || ways.account ? 'outline' : 'primary'} size="lg" block type="submit" disabled={busy}>
          {t('signin.submit')}
        </Button>
      </form>
      <button
        type="button"
        class="tm-link tm-auth__aside"
        onClick={() => {
          setError(null);
          setForgot(true);
        }}
      >
        {t('signin.forgot')}
      </button>
    </Card>
  );
}

function ForgotPassword({ email: known, onBack }: { email: string; onBack: () => void }): JSX.Element {
  const [email, setEmail] = useState(known);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.requestReset(email);
      setSent(true);
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  return (
    <Card title={t('forgot.title')} class="tm-auth">
      {sent ? (
        <p class="tm-auth__note" role="status">
          {t('forgot.sent')}
        </p>
      ) : (
        <>
          <p class="tm-muted tm-auth__note">{t('forgot.note')}</p>
          <form
            onSubmit={(e) => {
              void submit(e);
            }}
          >
            <TextField
              label={t('signin.email')}
              type="email"
              autocomplete="username"
              required
              value={email}
              onInput={(e) => {
                setEmail(e.currentTarget.value);
              }}
            />
            <ErrorLine text={error} />
            <Button variant="primary" size="lg" block type="submit" disabled={busy}>
              {t('forgot.submit')}
            </Button>
          </form>
        </>
      )}
      <button type="button" class="tm-link tm-auth__aside" onClick={onBack}>
        {t('forgot.back')}
      </button>
    </Card>
  );
}

/** The page behind the link in a password-reset email. */
export function ResetPage({ token }: { token: string }): JSX.Element {
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.confirmReset(token, password);
      setDone(true);
    } catch (err) {
      // A too-short password is caught by the field itself; what the server refuses here is the link.
      setError(err instanceof ApiError && err.status === 400 ? t('reset.invalid') : errorText(err));
    }
    setBusy(false);
  }

  if (done) {
    return (
      <Card title={t('reset.title')} class="tm-auth">
        <p class="tm-auth__note" role="status">
          {t('reset.done')}
        </p>
        <a class="sv-btn sv-btn--primary sv-btn--lg sv-btn--block" href={teamHref('/team')}>
          {t('reset.signIn')}
        </a>
      </Card>
    );
  }
  return (
    <Card title={t('reset.title')} class="tm-auth">
      <form
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <TextField
          label={t('reset.password')}
          type="password"
          autocomplete="new-password"
          required
          minLength={MIN_PASSWORD}
          hint={t('firstrun.passwordHint')}
          value={password}
          onInput={(e) => {
            setPassword(e.currentTarget.value);
          }}
        />
        <ErrorLine text={error} />
        <Button variant="primary" size="lg" block type="submit" disabled={busy || token === ''}>
          {t('reset.submit')}
        </Button>
      </form>
    </Card>
  );
}

/** The page behind the link in an invitation email: join, then add a passkey. */
export function InvitePage({ token }: { token: string }): JSX.Element {
  const [invitation, setInvitation] = useState<InvitationView | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [joined, setJoined] = useState<{ needsCredential: boolean } | null>(null);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canPasskey = passkeysSupported();

  useEffect(() => {
    api.invitation(token).then(setInvitation, () => {
      setInvalid(true);
    });
  }, [token]);

  const enter = (): void => {
    location.replace(teamHref('/team'));
  };

  async function join(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.acceptInvitation(token, { displayName: name, ...(password.length > 0 ? { password } : {}) });
      if (canPasskey) setJoined({ needsCredential: result.needsCredential });
      else enter();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? t('invite.invalid') : errorText(err));
    }
    setBusy(false);
  }

  async function addPasskey(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await addPasskeyHere(deviceName());
      enter();
    } catch (err) {
      if (!wasCancelled(err)) setError(t('passkey.failed'));
      setBusy(false);
    }
  }

  if (invalid) {
    return (
      <Card title={t('signin.title')} class="tm-auth">
        <p class="tm-auth__note">{t('invite.invalid')}</p>
        <a class="sv-btn sv-btn--outline sv-btn--lg sv-btn--block" href={teamHref('/team')}>
          {t('reset.signIn')}
        </a>
      </Card>
    );
  }
  if (!invitation) return <div aria-busy="true" />;

  if (joined) {
    return (
      <Card title={t('passkey.title')} class="tm-auth">
        <p class="tm-auth__note">{t('passkey.what')}</p>
        {joined.needsCredential ? <p class="tm-warning tm-auth__note">{t('passkey.needed')}</p> : null}
        <div class="tm-auth__stack">
          <ErrorLine text={error} />
          <Button
            variant="primary"
            size="lg"
            block
            disabled={busy}
            onClick={() => {
              void addPasskey();
            }}
          >
            {t('passkey.add')}
          </Button>
          {joined.needsCredential ? null : (
            <Button variant="ghost" size="lg" block onClick={enter}>
              {t('passkey.later')}
            </Button>
          )}
        </div>
      </Card>
    );
  }

  return (
    <Card title={t('invite.title', { church: invitation.churchName ?? t('app.name') })} class="tm-auth">
      <p class="tm-muted tm-auth__note">{t('invite.note', { role: t(`role.${invitation.role}`).toLocaleLowerCase(), email: invitation.email })}</p>
      <form
        onSubmit={(e) => {
          void join(e);
        }}
      >
        <TextField
          label={t('invite.name')}
          autocomplete="name"
          required
          maxLength={80}
          value={name}
          onInput={(e) => {
            setName(e.currentTarget.value);
          }}
        />
        <TextField
          label={t('signin.password')}
          type="password"
          autocomplete="new-password"
          required={!canPasskey}
          minLength={MIN_PASSWORD}
          hint={canPasskey ? t('invite.passwordOptional') : t('firstrun.passwordHint')}
          value={password}
          onInput={(e) => {
            setPassword(e.currentTarget.value);
          }}
        />
        <ErrorLine text={error} />
        <Button variant="primary" size="lg" block type="submit" disabled={busy}>
          {t('invite.submit')}
        </Button>
      </form>
    </Card>
  );
}
