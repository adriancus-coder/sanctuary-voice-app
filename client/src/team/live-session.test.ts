/// <reference types="node" />
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { LiveSession, type LiveSessionDeps } from './live-session.ts';
import { TeamRouter, type WindowLike } from './nav.ts';
import type { ServerMessage, ServiceSnapshot } from '../listener/realtime.ts';
import type { MicPermission, MicSending } from './mic.ts';

const snapshot = (running: boolean): ServiceSnapshot => ({ churchId: 'c1', running, startedAtMs: running ? 1_000 : null, source: null, languages: [] });

class FakeMic {
  readonly permission = signal<MicPermission>('unknown');
  readonly sending = signal<MicSending>('idle');
  readonly level = signal(0);
  readonly hasSignal = signal(false);
  readonly calls = { enable: 0, publish: 0, unpublish: 0, dispose: 0 };
  enable(): Promise<boolean> {
    this.calls.enable++;
    this.permission.value = 'granted';
    return Promise.resolve(true);
  }
  publish(): Promise<void> {
    this.calls.publish++;
    this.sending.value = 'sending';
    return Promise.resolve();
  }
  unpublish(): Promise<void> {
    this.calls.unpublish++;
    this.sending.value = 'idle';
    return Promise.resolve();
  }
  dispose(): void {
    this.calls.dispose++;
  }
}

/** A page with real events (beforeunload, visibilitychange) and a counting wake lock. */
function fakePage(): LiveSessionDeps['page'] & { win: EventTarget; doc: EventTarget & { visibilityState: string }; locks: { taken: number; released: number } } {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const locks = { taken: 0, released: 0 };
  return {
    win,
    doc,
    locks,
    addEventListener: (type, listener) => {
      win.addEventListener(type, listener);
    },
    removeEventListener: (type, listener) => {
      win.removeEventListener(type, listener);
    },
    document: doc,
    wakeLock: {
      request: () => {
        locks.taken++;
        return Promise.resolve({
          release: () => {
            locks.released++;
            return Promise.resolve();
          },
        });
      },
    },
  };
}

interface Harness {
  session: LiveSession<FakeMic>;
  mics: FakeMic[];
  page: ReturnType<typeof fakePage>;
  push: (message: ServerMessage) => void;
  channel: { started: number; closed: number };
  grantTurn: () => void;
  turnSignal: () => AbortSignal | null;
}

function harness(options: { wasEnabled?: boolean; turnAtOnce?: boolean } = {}): Harness {
  const mics: FakeMic[] = [];
  const page = fakePage();
  const channel = { started: 0, closed: 0 };
  let onMessage: ((message: ServerMessage) => void) | null = null;
  let granted: (() => void) | null = null;
  let turn: AbortSignal | null = null;
  const session = new LiveSession<FakeMic>({
    createMic: () => {
      const mic = new FakeMic();
      mics.push(mic);
      return mic;
    },
    micWasEnabled: () => options.wasEnabled ?? true,
    openChannel: (handlers) => {
      onMessage = handlers.onMessage;
      return {
        start: () => {
          channel.started++;
        },
        close: () => {
          channel.closed++;
        },
      };
    },
    loadState: () => new Promise(() => undefined),
    loadLanguages: () => Promise.resolve([]),
    holdMicTurn: (grant, abort) => {
      granted = grant;
      turn = abort;
      if (options.turnAtOnce ?? true) grant();
    },
    page,
    now: () => 61_000,
  });
  made.push(session);
  return {
    session,
    mics,
    page,
    channel,
    push: (message) => {
      onMessage?.(message);
    },
    grantTurn: () => {
      granted?.();
    },
    turnSignal: () => turn,
  };
}

/** Every session a test made is ended after it, so no clock is left running. */
const made: LiveSession<FakeMic>[] = [];
afterEach(() => {
  for (const session of made.splice(0)) session.dispose();
});

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function leaveAsked(page: ReturnType<typeof fakePage>): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  page.win.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('live session: one microphone for the whole team app', () => {
  it('moving through every tab and back keeps the same microphone, sending, never stopped', async () => {
    const { session, mics, page, push } = harness();
    await settle();
    push({ t: 'state', service: snapshot(true) });
    await settle();
    const mic = session.mic;
    assert.equal(mic.sending.value, 'sending');

    // The team app's router, as the tabs use it; the session is not tied to any tab.
    const entries: string[] = ['/team'];
    let at = 0;
    const pops = new Set<() => void>();
    const win: WindowLike = {
      get location() {
        const url = new URL(entries[at] ?? '/', 'https://dev.sanctuaryvoice.com');
        return { origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash };
      },
      history: {
        pushState: (_d, _u, url) => {
          entries.splice(at + 1);
          entries.push(String(url));
          at = entries.length - 1;
        },
      },
      addEventListener: (_t, l) => {
        pops.add(l);
      },
      removeEventListener: (_t, l) => {
        pops.delete(l);
      },
    };
    const router = new TeamRouter(win);
    router.start();
    for (const to of ['/team/members', '/team/glossary', '/team/settings', '/team', '/team/settings#speaker']) {
      router.go(to);
      await settle();
    }
    for (let i = 0; i < 5; i++) {
      at = Math.max(0, at - 1);
      for (const pop of pops) pop();
      await settle();
    }
    assert.equal(router.page, 'translate');

    assert.equal(mics.length, 1, 'one microphone was made');
    assert.equal(session.mic, mic, 'and it is still the same one');
    assert.deepEqual(mic.calls, { enable: 1, publish: 1, unpublish: 0, dispose: 0 });
    assert.equal(mic.sending.value, 'sending');
    assert.equal(leaveAsked(page), true, 'the leave question is still armed');
  });

  it('sends only while the service runs: Stop ends the sending, Start sends again', async () => {
    const { session, push } = harness();
    await settle();
    assert.equal(session.mic.calls.publish, 0, 'nothing sent before the service starts');
    push({ t: 'state', service: snapshot(true) });
    await settle();
    session.setService(snapshot(false));
    await settle();
    assert.equal(session.mic.calls.unpublish, 1);
    assert.equal(session.mic.sending.value, 'idle');
    push({ t: 'state', service: snapshot(true) });
    await settle();
    assert.equal(session.mic.calls.publish, 2);
  });

  it('a second tab waits for its turn and sends only once the first tab lets go', async () => {
    const { session, push, grantTurn } = harness({ turnAtOnce: false });
    push({ t: 'state', service: snapshot(true) });
    await settle();
    assert.deepEqual(session.mic.calls, { enable: 0, publish: 0, unpublish: 0, dispose: 0 }, 'no microphone while another tab sends');
    grantTurn();
    await settle();
    assert.equal(session.mic.calls.enable, 1);
    assert.equal(session.mic.calls.publish, 1);
  });

  it('signing out ends everything: microphone, connection, its turn, the leave question and the screen lock', async () => {
    const { session, page, push, channel, turnSignal } = harness();
    await settle();
    push({ t: 'state', service: snapshot(true) });
    await settle();
    assert.equal(session.stopsTranslationOnLeave, true, 'signing out now asks first');
    session.dispose();
    await settle();
    assert.equal(session.mic.calls.dispose, 1);
    assert.equal(channel.closed, 1);
    assert.equal(turnSignal()?.aborted, true);
    assert.equal(leaveAsked(page), false);
    assert.equal(page.locks.released, page.locks.taken);
  });
});

describe('live session: the browser leave question', () => {
  it('is asked only while the service runs', async () => {
    const { session, page, push } = harness();
    await settle();
    assert.equal(leaveAsked(page), false, 'no service: leaving is free');
    push({ t: 'state', service: snapshot(true) });
    await settle();
    assert.equal(leaveAsked(page), true, 'running: the browser asks first');
    session.setService(snapshot(false));
    await settle();
    assert.equal(leaveAsked(page), false, 'stopped: free again');
  });

  it('signing out asks first only when this device is sending the microphone', async () => {
    const { session, push } = harness({ wasEnabled: false });
    push({ t: 'state', service: snapshot(true) });
    await settle();
    assert.equal(session.running.value, true);
    assert.equal(session.stopsTranslationOnLeave, false, 'the microphone was never turned on here');
    await session.mic.enable();
    await settle();
    assert.equal(session.stopsTranslationOnLeave, true);
  });
});

describe('live session: the screen stays awake for the whole service', () => {
  it('takes the lock when it starts, again whenever the page is visible again, and lets go when it stops', async () => {
    const { session, page, push } = harness();
    push({ t: 'state', service: snapshot(true) });
    await settle();
    assert.equal(page.locks.taken, 1);
    assert.equal(session.screenAwake.value, true);

    // The browser lets go of the lock while the page is hidden.
    page.doc.visibilityState = 'hidden';
    page.doc.dispatchEvent(new Event('visibilitychange'));
    assert.equal(session.screenAwake.value, false);
    page.doc.visibilityState = 'visible';
    page.doc.dispatchEvent(new Event('visibilitychange'));
    await settle();
    assert.equal(page.locks.taken, 2);
    assert.equal(session.screenAwake.value, true);

    session.setService(snapshot(false));
    await settle();
    assert.equal(session.screenAwake.value, false);
    assert.ok(page.locks.released >= 1);
  });
});
