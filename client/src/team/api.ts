/**
 * The team app's server calls (operator + sign-in). Cookies carry the session, so
 * every request is same-origin with credentials.
 */
export interface Account {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly role: 'owner' | 'operator';
  readonly church?: { readonly slug: string; readonly name: string } | null;
}
export interface AuthState {
  readonly needsFirstRun: boolean;
  readonly account: Account | null;
}
export interface LanguageState {
  readonly language: string;
  readonly consumers: number;
  readonly active: boolean;
  readonly connected: boolean;
  readonly muted: boolean;
  readonly lagMs: number;
  readonly latencyMs: number | null;
  readonly speed: number;
  readonly droppedMs: number;
}
export interface ServiceSnapshot {
  readonly churchId: string;
  readonly running: boolean;
  readonly source: string | null;
  readonly languages: readonly LanguageState[];
}
export interface EventLanguage {
  readonly code: string;
  readonly nativeName: string | null;
  /** The church's own name for the language, or the language's name in itself. */
  readonly displayName: string;
  readonly position: number;
}
export interface SignalDef {
  readonly id: string;
  readonly translations: Record<string, string>;
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? { accept: 'application/json' } : { accept: 'application/json', 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(problem?.error?.message ?? `${url} → ${String(res.status)}`);
  }
  return (await res.json()) as T;
}

export const api = {
  authState: () => call<AuthState>('GET', '/api/auth/state'),
  signIn: (email: string, password: string) => call<{ account: Account }>('POST', '/api/auth/sign-in', { email, password }),
  firstRun: (input: { churchName: string; email: string; displayName: string; password: string }) => call<{ account: Account }>('POST', '/api/auth/first-run', input),
  signOut: () => call<{ ok: boolean }>('POST', '/api/auth/sign-out'),

  state: () => call<{ state: ServiceSnapshot }>('GET', '/api/live/state'),
  start: () => call<{ state: ServiceSnapshot }>('POST', '/api/live/start'),
  stop: () => call<{ state: ServiceSnapshot }>('POST', '/api/live/stop'),
  languages: () => call<{ languages: EventLanguage[] }>('GET', '/api/team/languages'),
  signals: () => call<{ signals: SignalDef[] }>('GET', '/api/live/signals'),
  fireSignal: (id: string) => call<{ ok: boolean }>('POST', `/api/live/signals/${encodeURIComponent(id)}`),
  command: (target: string, command: string, data?: Record<string, unknown>) => call<{ ok: boolean }>('POST', '/api/live/command', { target, command, ...(data ? { data } : {}) }),
  resolve: (device: string) => call<{ ok: boolean }>('POST', `/api/live/listeners/${encodeURIComponent(device)}/resolve`),
  block: (deviceCode: string, blocked: boolean) => call<{ ok: boolean }>('POST', '/api/live/block', { deviceCode, blocked }),
};
