/// <reference types="node" />
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { holdsLiveSession, inAppTarget, normalizePath, tabOfPath, TeamRouter, type LinkClick, type PlaceLike, type WindowLike } from './nav.ts';

const here: PlaceLike = { origin: 'https://dev.sanctuaryvoice.com', pathname: '/team', search: '', hash: '' };
const click = (href: string, more: Partial<LinkClick> = {}): LinkClick => ({
  href,
  target: '',
  download: false,
  button: 0,
  modifier: false,
  defaultPrevented: false,
  ...more,
});

/** A window with a working history: pushState moves the address, back/forward fire popstate. */
function fakeWindow(start: string): WindowLike & { back(): void; forward(): void; pushes: string[]; listeners: number } {
  const entries: string[] = [start];
  let at = 0;
  const pops = new Set<() => void>();
  const place = (): PlaceLike => {
    const url = new URL(entries[at] ?? '/', here.origin);
    return { origin: url.origin, pathname: url.pathname, search: url.search, hash: url.hash };
  };
  const win = {
    pushes: [] as string[],
    get location() {
      return place();
    },
    history: {
      pushState(_data: unknown, _unused: string, url?: string | URL | null) {
        entries.splice(at + 1);
        entries.push(String(url));
        at = entries.length - 1;
        win.pushes.push(String(url));
      },
    },
    addEventListener(_type: 'popstate', listener: () => void) {
      pops.add(listener);
    },
    removeEventListener(_type: 'popstate', listener: () => void) {
      pops.delete(listener);
    },
    get listeners() {
      return pops.size;
    },
    back() {
      at = Math.max(0, at - 1);
      for (const pop of pops) pop();
    },
    forward() {
      at = Math.min(entries.length - 1, at + 1);
      for (const pop of pops) pop();
    },
  };
  return win;
}

describe('team tabs: addresses', () => {
  it('knows the four tabs by their address, with or without a final slash', () => {
    assert.equal(tabOfPath('/team'), 'translate');
    assert.equal(tabOfPath('/team/'), 'translate');
    assert.equal(tabOfPath('/team/members'), 'team');
    assert.equal(tabOfPath('/team/glossary'), 'glossary');
    assert.equal(tabOfPath('/team/settings/'), 'settings');
    assert.equal(tabOfPath('/team/qr'), null);
    assert.equal(tabOfPath('/betel'), null);
    assert.equal(normalizePath('/'), '/');
  });

  it('keeps the microphone away from the QR sheet and the emailed-link pages', () => {
    assert.equal(holdsLiveSession('/team/settings'), true);
    assert.equal(holdsLiveSession('/team/somewhere'), true);
    assert.equal(holdsLiveSession('/team/qr'), false);
    assert.equal(holdsLiveSession('/team/invite'), false);
    assert.equal(holdsLiveSession('/team/reset/'), false);
  });
});

describe('team tabs: which clicks stay in the page', () => {
  it('a plain click on a tab link stays in the page, with its #place kept', () => {
    assert.equal(inAppTarget(click('https://dev.sanctuaryvoice.com/team/settings'), here), '/team/settings');
    assert.equal(inAppTarget(click('/team/settings#speaker'), here), '/team/settings#speaker');
    assert.equal(inAppTarget(click('https://dev.sanctuaryvoice.com/team/'), { ...here, pathname: '/team/glossary' }), '/team');
  });

  it('leaves everything else to the browser', () => {
    assert.equal(inAppTarget(click('/team/qr'), here), null, 'the QR sheet is its own page');
    assert.equal(inAppTarget(click('/betel/line-out/en'), here), null);
    assert.equal(inAppTarget(click('https://example.com/team'), here), null, 'another site');
    assert.equal(inAppTarget(click('/team/settings', { target: '_blank' }), here), null, 'a new tab');
    assert.equal(inAppTarget(click('/team/settings', { modifier: true }), here), null, 'Ctrl/Cmd/Shift click');
    assert.equal(inAppTarget(click('/team/settings', { button: 1 }), here), null, 'middle click');
    assert.equal(inAppTarget(click('/team/settings', { download: true }), here), null);
    assert.equal(inAppTarget(click('/team/settings', { defaultPrevented: true }), here), null, 'already handled');
    assert.equal(inAppTarget(click('#speaker'), { ...here, pathname: '/team/settings' }), null, 'a place on the same page');
  });
});

describe('team tabs: the router', () => {
  it('pushes each tab onto the history, follows back and forward, and ignores the address already open', () => {
    const win = fakeWindow('/team');
    const router = new TeamRouter(win);
    router.start();
    assert.equal(router.page, 'translate');

    router.go('/team/members');
    router.go('/team/glossary');
    router.go('/team/settings#speaker');
    router.go('/team/settings#speaker');
    assert.deepEqual(win.pushes, ['/team/members', '/team/glossary', '/team/settings#speaker'], 'one entry per move, none for the same address');
    assert.equal(router.page, 'settings');

    win.back();
    assert.equal(router.page, 'glossary');
    assert.equal(router.lastKind, 'pop');
    win.back();
    win.back();
    assert.equal(router.page, 'translate');
    win.forward();
    assert.equal(router.page, 'team');
    assert.equal(router.moves.value, 7, 'three clicks and four back/forward moves');

    router.stop();
    assert.equal(win.listeners, 0);
  });
});
