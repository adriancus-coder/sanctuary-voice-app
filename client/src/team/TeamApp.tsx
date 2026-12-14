/**
 * The team app shell: loads the interface strings (ro, en or nb), then decides
 * between first-run setup, sign-in, the pages behind an invitation or a
 * password-reset link, the printable QR page, settings, the team page and the
 * operator screens.
 */
import './team.css';
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { BrandMark, Button, Card, TextField } from '../ui/index.ts';
import { api, ApiError, type Account } from './api.ts';
import { Operator } from './Operator.tsx';
import { QrPrint } from './QrPrint.tsx';
import { Settings } from './Settings.tsx';
import { Glossary } from './Glossary.tsx';
import { Members } from './Members.tsx';
import { InvitePage, ResetPage, SignIn } from './Access.tsx';
import { loadTeamStrings, stringsReady, t, has, teamLang, TEAM_LANGS, type TeamLang } from './i18n.ts';

/** The wording for a failed call: the server's code in the team's language, else a general line. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError && has(`error.${err.code}`)) return t(`error.${err.code}`);
  if (err instanceof ApiError && err.status < 500 && err.message.length > 0) return err.message;
  return t('error.generic');
}

const LANG_LABEL: Record<TeamLang, string> = { ro: 'Română', en: 'English', nb: 'Norsk' };

/** The interface-language choice: three plain buttons, each in its own language. */
export function LanguageSwitch(): JSX.Element {
  return (
    <div class="tm-langswitch" role="group" aria-label={t('app.language')}>
      {TEAM_LANGS.map((lang) => (
        <button
          key={lang}
          type="button"
          lang={lang}
          class={['tm-langswitch__item', teamLang.value === lang ? 'is-current' : ''].filter(Boolean).join(' ')}
          aria-pressed={teamLang.value === lang}
          onClick={() => {
            void loadTeamStrings(lang);
          }}
        >
          {LANG_LABEL[lang]}
        </button>
      ))}
    </div>
  );
}

/** The brand mark and name above the sign-in, first-run, invitation and reset cards (desktop). */
function AuthBrand(): JSX.Element {
  return (
    <p class="tm-authbrand">
      <BrandMark size={48} />
      <span>{t('app.name')}</span>
    </p>
  );
}

export function TeamApp(): JSX.Element {
  const [account, setAccount] = useState<Account | null>(null);
  const [needsFirstRun, setNeedsFirstRun] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [state] = await Promise.all([api.authState(), loadTeamStrings()]);
        setAccount(state.account);
        setNeedsFirstRun(state.needsFirstRun);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  if (!ready || !stringsReady.value) return <main class="tm tm--center" aria-busy="true" />;
  const path = location.pathname.replace(/\/+$/, '');
  // The links sent by email work whether or not someone is signed in on this device.
  if (path === '/team/invite' || path === '/team/reset') {
    const token = new URLSearchParams(location.search).get('token') ?? '';
    return (
      <main class="tm tm--center">
        <AuthBrand />
        {path === '/team/invite' ? <InvitePage token={token} /> : <ResetPage token={token} />}
        <LanguageSwitch />
      </main>
    );
  }
  if (account) {
    const signOut = (): void => {
      void api
        .signOut()
        .catch(() => undefined)
        .then(() => {
          setAccount(null);
        });
    };
    if (path === '/team/qr') return <QrPrint />;
    if (path === '/team/settings') return <Settings account={account} onSignOut={signOut} />;
    if (path === '/team/members') return <Members account={account} onSignOut={signOut} />;
    if (path === '/team/glossary') return <Glossary account={account} onSignOut={signOut} />;
    return <Operator account={account} onSignOut={signOut} />;
  }
  return (
    <main class="tm tm--center">
      <AuthBrand />
      {needsFirstRun ? <FirstRun onDone={setAccount} /> : <SignIn onDone={setAccount} />}
      <LanguageSwitch />
    </main>
  );
}

function FirstRun({ onDone }: { onDone: (a: Account) => void }): JSX.Element {
  const [churchName, setChurchName] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { account } = await api.firstRun({ churchName, displayName, email, password });
      onDone(account);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Card title={t('firstrun.title')} class="tm-auth">
      <p class="tm-muted tm-auth__note">{t('firstrun.note')}</p>
      <form
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <TextField
          label={t('firstrun.church')}
          required
          value={churchName}
          onInput={(e) => {
            setChurchName(e.currentTarget.value);
          }}
        />
        <TextField
          label={t('firstrun.yourName')}
          autocomplete="name"
          required
          value={displayName}
          onInput={(e) => {
            setDisplayName(e.currentTarget.value);
          }}
        />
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
          autocomplete="new-password"
          required
          minLength={10}
          hint={t('firstrun.passwordHint')}
          value={password}
          onInput={(e) => {
            setPassword(e.currentTarget.value);
          }}
        />
        {error !== null ? (
          <p class="tm-error" role="alert">
            {error}
          </p>
        ) : null}
        <Button variant="primary" size="lg" block type="submit" disabled={busy}>
          {t('firstrun.submit')}
        </Button>
      </form>
    </Card>
  );
}
