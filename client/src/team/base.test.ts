/// <reference types="node" />
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { servedAtTeamRoot, setTeamBase, teamHref, teamPageOf } from './base.ts';
import { inAppTarget, TeamRouter, type WindowLike } from './nav.ts';

describe('the team app at /team or at the root of its own host', () => {
  it('links to team pages under /team on the main site', () => {
    assert.equal(teamHref('/team', '/team'), '/team');
    assert.equal(teamHref('/team/settings#speaker', '/team'), '/team/settings#speaker');
    assert.equal(teamPageOf('/team/settings/', '/team'), '/team/settings');
  });

  it('links to the same pages at the root of the team host', () => {
    assert.equal(teamHref('/team', ''), '/');
    assert.equal(teamHref('/team/members', ''), '/members');
    assert.equal(teamHref('/team/settings#speaker', ''), '/settings#speaker');
    assert.equal(teamHref('/team?x=1', ''), '/?x=1');
    assert.equal(teamHref('/team/invite?token=a', ''), '/invite?token=a');
    assert.equal(teamHref('/betania', ''), '/betania', 'not a team page: unchanged');
  });

  it('names an address of the team host by its page under /team', () => {
    assert.equal(teamPageOf('/', ''), '/team');
    assert.equal(teamPageOf('/settings', ''), '/team/settings');
    assert.equal(teamPageOf('/invite', ''), '/team/invite');
  });

  it('knows the team host by the server mark', () => {
    assert.equal(servedAtTeamRoot({ querySelector: () => ({}) }), true);
    assert.equal(servedAtTeamRoot({ querySelector: () => null }), false);
  });

  it('moves between tabs at the root of the team host', () => {
    setTeamBase('');
    try {
      const here = { origin: 'https://app.example', pathname: '/', search: '', hash: '' };
      const click = { target: '', download: false, button: 0, modifier: false, defaultPrevented: false };
      assert.equal(inAppTarget({ ...click, href: 'https://app.example/settings' }, here), '/settings');
      assert.equal(inAppTarget({ ...click, href: 'https://app.example/qr' }, here), null, 'the QR sheet is not a tab');
      const pushed: string[] = [];
      const win: WindowLike = {
        location: here,
        history: { pushState: (_d, _u, url) => pushed.push(String(url)) },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      const router = new TeamRouter(win);
      assert.equal(router.page, 'translate');
      router.go('/members');
      assert.deepEqual(pushed, ['/members']);
      assert.equal(router.path.value, '/team/members');
      assert.equal(router.page, 'team');
    } finally {
      setTeamBase('/team');
    }
  });
});
