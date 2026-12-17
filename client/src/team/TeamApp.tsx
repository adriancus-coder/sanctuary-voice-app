/**
 * The team app shell: loads the interface strings (ro, en or nb), then decides
 * between first-run setup, sign-in, the pages behind an invitation or a
 * password-reset link, the printable QR page, settings, the team page and the
 * operator screens.
 *
 * Signed in, it holds the live session (the microphone, its sending to the
 * room, the live connection, the screen-awake lock and the leave question) for
 * as long as the person stays signed in, and moves between the four tabs
 * inside the page (nav.ts), so changing tab never stops the translation.
 */
import './team.css';
import type { JSX } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { BrandMark, Button, Card, TextField } from '../ui/index.ts';
import { api, ApiError, type Account, type SignInWays } from './api.ts';
import type { LiveSession } from './live-session.ts';
import { LiveStrip } from './LiveStrip.tsx';
import type { OperatorMic } from './mic.ts';
import { holdsLiveSession, inAppTarget, TeamRouter, type TeamPage } from './nav.ts';
import { Operator } from './Operator.tsx';
import { createLiveSession } from './session-browser.ts';
import { TeamBar } from './TeamBar.tsx';
import { DemoBanner } from './DemoBanner.tsx';
import { QrPrint } from './QrPrint.tsx';
import { Settings } from './Settings.tsx';
import { Glossary } from './Glossary.tsx';
import { Members } from './Members.tsx';
import { GuestHome } from './Guest.tsx';
import { InvitePage, ResetPage, SignIn } from './Access.tsx';
import { loadTeamStrings, stringsReady, t, has, teamLang, TEAM_LANGS, type TeamLang } from './i18n.ts';
import { teamPageOf } from './base.ts';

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

/**
 * The live session for the signed-in person: made once when they sign in on one
 * of the working pages, kept across every tab, ended when they sign out.
 */
function useLiveSession(account: Account | null): LiveSession<OperatorMic> | null {
  const [session, setSession] = useState<LiveSession<OperatorMic> | null>(null);
  const slug = account?.church?.slug ?? '';
  // A guest gets no live session: no microphone, no operator connection (ROLE-GUEST).
  const who = account === null || account.role === 'guest' ? null : `${account.id}/${slug}`;
  useEffect(() => {
    if (who === null || !holdsLiveSession(teamPageOf(location.pathname))) return undefined;
    const made = createLiveSession(slug);
    setSession(made);
    return () => {
      made.dispose();
      setSession(null);
    };
  }, [who, slug]);
  return session;
}

/** Links to the four tabs stay inside the page; everything else is left to the browser. */
function useTabLinks(router: TeamRouter, active: boolean): void {
  const on = useRef(active);
  on.current = active;
  useEffect(() => {
    router.start();
    const onClick = (event: MouseEvent): void => {
      if (!on.current) return;
      const link = event.target instanceof Element ? event.target.closest('a') : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      const to = inAppTarget(
        {
          href: link.href,
          target: link.target,
          download: link.hasAttribute('download'),
          button: event.button,
          modifier: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
          defaultPrevented: event.defaultPrevented,
        },
        location,
      );
      if (to === null) return;
      event.preventDefault();
      router.go(to);
    };
    document.addEventListener('click', onClick);
    return () => {
      router.stop();
      document.removeEventListener('click', onClick);
    };
  }, [router]);
}

/** After a move between tabs: to the place the address names (#speaker), else the top, and focus on the page. */
function usePlaceAfterMove(router: TeamRouter): void {
  const moves = router.moves.value;
  useEffect(() => {
    if (moves === 0) return undefined;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const place = (): void => {
      const id = decodeURIComponent(location.hash.slice(1));
      const target = id !== '' ? document.getElementById(id) : null;
      // A card that loads its data first may not be there yet: look again for a moment.
      if (id !== '' && target === null && tries++ < 20) {
        timer = setTimeout(place, 100);
        return;
      }
      if (target !== null) target.scrollIntoView();
      else window.scrollTo(0, 0);
      const main = document.querySelector('main');
      if (main !== null) {
        if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
        main.focus({ preventScroll: true });
      }
    };
    timer = setTimeout(place, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [moves]);
}

const PAGE_TITLE: Record<TeamPage, string> = { translate: 'nav.translate', team: 'nav.team', glossary: 'glossary.title', settings: 'app.settings' };

export function TeamApp(): JSX.Element {
  const [account, setAccount] = useState<Account | null>(null);
  const [needsFirstRun, setNeedsFirstRun] = useState(false);
  const [ways, setWays] = useState<SignInWays>({ account: false, local: true });
  const [ready, setReady] = useState(false);
  const [askSignOut, setAskSignOut] = useState(false);
  const router = useMemo(() => new TeamRouter(window), []);
  const session = useLiveSession(account);
  useTabLinks(router, session !== null || account?.role === 'guest');
  usePlaceAfterMove(router);
  const path = router.path.value;
  const page = router.page ?? 'translate';

  useEffect(() => {
    document.title = account !== null && stringsReady.value && holdsLiveSession(path) ? `${t(PAGE_TITLE[page])} · ${t('app.name')}` : t('app.name') || 'Sanctuary Voice';
  });

  useEffect(() => {
    void (async () => {
      try {
        const [state] = await Promise.all([api.authState(), loadTeamStrings()]);
        setAccount(state.account);
        setNeedsFirstRun(state.needsFirstRun);
        if (state.signIn) setWays(state.signIn);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  if (!ready || !stringsReady.value) return <main class="tm tm--center" aria-busy="true" />;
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
    const leave = (): void => {
      setAskSignOut(false);
      void api
        .signOut()
        .catch(() => undefined)
        .then((answer) => {
          // The session ends with the account (useLiveSession): microphone, room and connection.
          setAccount(null);
          // Signed in with the church account: end that session too; the account service sends the browser back here.
          if (answer?.endSessionUrl !== undefined) location.assign(answer.endSessionUrl);
        });
    };
    // During a service, signing out asks first.
    const signOut = (): void => {
      if (session?.running.value === true) setAskSignOut(true);
      else leave();
    };
    if (path === '/team/qr') return <QrPrint />;
    if (account.role === 'guest') {
      // A guest: the read-only glossary, and one page for everything else (ROLE-GUEST).
      return (
        <>
          <TeamBar account={account} current={page === 'glossary' ? 'glossary' : 'translate'} onSignOut={signOut} />
          <DemoBanner account={account} />
          {page === 'glossary' ? <Glossary account={account} onSignOut={signOut} /> : <GuestHome account={account} onSignOut={signOut} />}
        </>
      );
    }
    const running = session?.running.value === true;
    return (
      <>
        <TeamBar account={account} current={page} onSignOut={signOut} />
        <DemoBanner account={account} />
        {running && page !== 'translate' ? <LiveStrip session={session} /> : null}
        {page === 'settings' ? (
          <Settings account={account} onSignOut={signOut} />
        ) : page === 'team' ? (
          <Members account={account} onSignOut={signOut} />
        ) : page === 'glossary' ? (
          <Glossary account={account} onSignOut={signOut} />
        ) : session !== null ? (
          <Operator account={account} session={session} onSignOut={signOut} />
        ) : (
          <main class="tm tm--center" aria-busy="true" />
        )}
        {askSignOut && session !== null ? (
          <SignOutQuestion
            stops={session.stopsTranslationOnLeave}
            onYes={leave}
            onNo={() => {
              setAskSignOut(false);
            }}
          />
        ) : null}
      </>
    );
  }
  return (
    <main class="tm tm--center">
      <AuthBrand />
      {needsFirstRun ? <FirstRun onDone={setAccount} /> : <SignIn onDone={setAccount} ways={ways} />}
      <LanguageSwitch />
    </main>
  );
}

/** "Sign out during the service?": the app's own question, in a modal dialog. */
function SignOutQuestion({ stops, onYes, onNo }: { stops: boolean; onYes: () => void; onNo: () => void }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog !== null && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      class="tm-dialog"
      aria-labelledby="signout-title"
      aria-describedby="signout-text"
      onCancel={(e) => {
        e.preventDefault();
        onNo();
      }}
    >
      <h2 id="signout-title" class="tm-dialog__title">
        {t('signout.title')}
      </h2>
      <p id="signout-text" class="tm-dialog__text">
        {t(stops ? 'signout.stops' : 'signout.keeps')}
      </p>
      <div class="tm-dialog__actions">
        <Button variant={stops ? 'danger' : 'primary'} icon="sign-out" onClick={onYes}>
          {t('signout.yes')}
        </Button>
        <Button variant="ghost" autoFocus onClick={onNo}>
          {t('signout.no')}
        </Button>
      </div>
    </dialog>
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
