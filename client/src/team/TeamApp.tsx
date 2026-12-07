/**
 * The team app shell: decides between first-run setup, sign-in, and the operator
 * screens. Passkey sign-in is the primary method on the API; this screen offers
 * the email + password fallback (passkey buttons land with the team-management
 * screens in a later stage).
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, TextField } from '../ui/index.ts';
import { api, type Account } from './api.ts';
import { Operator } from './Operator.tsx';

export function TeamApp(): JSX.Element {
  const [account, setAccount] = useState<Account | null>(null);
  const [needsFirstRun, setNeedsFirstRun] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const state = await api.authState();
        setAccount(state.account);
        setNeedsFirstRun(state.needsFirstRun);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  if (!ready) return <main class="tm tm--center" aria-busy="true" />;
  if (account) return <Operator account={account} onSignOut={() => void signOut(setAccount)} />;
  if (needsFirstRun) return <FirstRun onDone={setAccount} />;
  return <SignIn onDone={setAccount} />;
}

async function signOut(setAccount: (a: Account | null) => void): Promise<void> {
  await api.signOut().catch(() => undefined);
  setAccount(null);
}

function SignIn({ onDone }: { onDone: (a: Account) => void }): JSX.Element {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { account } = await api.signIn(email, password);
      onDone(account);
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  }

  return (
    <main class="tm tm--center">
      <Card title="Intră în cont" class="tm-auth">
        <form onSubmit={(e) => void submit(e)}>
          <TextField label="Email" type="email" autocomplete="username" value={email} onInput={(e) => { setEmail(e.currentTarget.value); }} />
          <TextField label="Parolă" type="password" autocomplete="current-password" value={password} onInput={(e) => { setPassword(e.currentTarget.value); }} />
          {error !== null ? <p class="tm-error">{error}</p> : null}
          <Button variant="primary" size="lg" block type="submit" disabled={busy}>
            Intră
          </Button>
        </form>
      </Card>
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
      setError(String(err));
      setBusy(false);
    }
  }

  return (
    <main class="tm tm--center">
      <Card title="Pornește Sanctuary Voice" class="tm-auth">
        <p class="tm-muted">Creează biserica și contul de proprietar.</p>
        <form onSubmit={(e) => void submit(e)}>
          <TextField label="Numele bisericii" value={churchName} onInput={(e) => { setChurchName(e.currentTarget.value); }} />
          <TextField label="Numele tău" value={displayName} onInput={(e) => { setDisplayName(e.currentTarget.value); }} />
          <TextField label="Email" type="email" autocomplete="username" value={email} onInput={(e) => { setEmail(e.currentTarget.value); }} />
          <TextField label="Parolă" type="password" autocomplete="new-password" hint="Cel puțin 10 caractere." value={password} onInput={(e) => { setPassword(e.currentTarget.value); }} />
          {error !== null ? <p class="tm-error">{error}</p> : null}
          <Button variant="primary" size="lg" block type="submit" disabled={busy}>
            Creează
          </Button>
        </form>
      </Card>
    </main>
  );
}
