/**
 * NEXT-START-NOTICE: "tell me when it starts" on this phone. The browser asks
 * for the permission, once, on the person's tap. The choice is kept per church;
 * the server gets the phone's push address and the language to write in.
 */
import { signal } from '@preact/signals';
import * as S from './state.ts';

/** `null`: this browser cannot (an iPhone outside the home-screen app, the Android shell): nothing is offered. */
export type NotifyState = 'off' | 'on' | 'busy' | 'blocked' | 'failed' | null;

const slugKey = (): string => `sv:notify:${S.church.peek()?.church.slug ?? ''}`;

function wanted(): boolean {
  try {
    return localStorage.getItem(slugKey()) === '1';
  } catch {
    return false;
  }
}
function remember(on: boolean): void {
  try {
    if (on) localStorage.setItem(slugKey(), '1');
    else localStorage.removeItem(slugKey());
  } catch {
    /* private mode: holds for this visit */
  }
}

export const notifyState = signal<NotifyState>(null);

async function post(path: string, body: object): Promise<void> {
  const slug = S.church.peek()?.church.slug ?? '';
  const res = await fetch(`/api/churches/${encodeURIComponent(slug)}/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} → ${String(res.status)}`);
}

async function register(): Promise<void> {
  const key = S.church.peek()?.pushKey;
  if (key === undefined) throw new Error('no key');
  const worker = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: key };
  let sub = await worker.pushManager.getSubscription();
  if (sub !== null) {
    // Made with another server key (the server was set up anew): it would never be reached.
    const used = sub.options.applicationServerKey;
    const same = used !== null && btoa(String.fromCharCode(...new Uint8Array(used))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === key;
    if (!same) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await worker.pushManager.subscribe(options);
  const { endpoint, keys } = sub.toJSON();
  await post('notify', { endpoint, keys, language: S.language.peek() ?? 'en', deviceCode: S.deviceCode.peek() });
}

/**
 * On opening and after a change of language: shows the right state, and renews
 * what the server holds, because the browser may have changed the push address.
 */
export async function syncNotify(): Promise<void> {
  if (S.church.peek()?.pushKey === undefined || !('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
  // Without the service worker (it failed to install) nothing could arrive.
  if ((await navigator.serviceWorker.getRegistration()) === undefined) return;
  if (Notification.permission === 'denied') {
    notifyState.value = 'blocked';
    return;
  }
  if (!wanted() || Notification.permission !== 'granted') {
    notifyState.value = 'off';
    return;
  }
  notifyState.value = 'on';
  // Offline now: the server still has what it was told last time.
  await register().catch(() => undefined);
}

export async function turnNotifyOn(): Promise<void> {
  notifyState.value = 'busy';
  try {
    // First, while the tap still counts: iPhone asks only straight after one.
    const answer = await Notification.requestPermission();
    if (answer !== 'granted') {
      notifyState.value = answer === 'denied' ? 'blocked' : 'off';
      return;
    }
    await register();
    remember(true);
    notifyState.value = 'on';
  } catch {
    notifyState.value = 'failed';
  }
}

export async function turnNotifyOff(): Promise<void> {
  notifyState.value = 'busy';
  try {
    const worker = await navigator.serviceWorker.ready;
    const sub = await worker.pushManager.getSubscription();
    // The browser keeps its address: another church on this phone may be using it.
    if (sub !== null) await post('notify/off', { endpoint: sub.endpoint });
    remember(false);
    notifyState.value = 'off';
  } catch {
    notifyState.value = 'on';
  }
}
