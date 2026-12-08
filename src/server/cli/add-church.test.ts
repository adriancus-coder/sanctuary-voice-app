import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp } from '../test-support.ts';
import { AppError } from '../errors.ts';
import { addChurch } from './add-church.ts';

describe('add-church', () => {
  it('creates a second church whose owner comes in through the printed invitation link', async () => {
    const { app, ctx } = await freshApp();
    const first = await app.inject({
      method: 'POST',
      url: '/api/auth/first-run',
      payload: { churchName: 'Biserica Filadelfia', displayName: 'Ana', email: 'ana@example.org', password: 'a long enough password' },
    });
    assert.equal(first.statusCode, 201);

    const added = addChurch(ctx.db, ctx.config.publicBaseUrl, { name: 'Biserica Betel', email: 'Dan@Example.org', slug: 'betel' });
    assert.equal(added.church.slug, 'betel');
    assert.ok(added.inviteUrl.startsWith('https://next.sanctuaryvoice.com/team/invite?token='));
    const token = new URL(added.inviteUrl).searchParams.get('token') ?? '';

    const seen = await app.inject({ method: 'GET', url: `/api/auth/invitations/${token}` });
    assert.deepEqual(seen.json(), { email: 'Dan@Example.org', role: 'owner', churchName: 'Biserica Betel' });

    const accepted = await app.inject({
      method: 'POST',
      url: `/api/auth/invitations/${token}/accept`,
      payload: { displayName: 'Dan', password: 'another long password' },
    });
    assert.equal(accepted.statusCode, 201);
    const account = ctx.accounts.getByEmail('dan@example.org');
    assert.equal(account?.role, 'owner');
    assert.equal(account.churchId, added.church.id);

    // Both churches answer at their own address.
    for (const slug of ['betel', ctx.churches.getById(ctx.accounts.getByEmail('ana@example.org')?.churchId ?? '')?.slug ?? '']) {
      const info = await app.inject({ method: 'GET', url: `/api/churches/${slug}` });
      assert.equal(info.statusCode, 200, slug);
    }
    await app.close();
  });

  it('refuses an email that already has an account, a taken address and a bad email', async () => {
    const { app, ctx } = await freshApp();
    await app.inject({
      method: 'POST',
      url: '/api/auth/first-run',
      payload: { churchName: 'Biserica Filadelfia', slug: 'filadelfia', displayName: 'Ana', email: 'ana@example.org', password: 'a long enough password' },
    });
    const code = (fn: () => unknown): string => {
      try {
        fn();
      } catch (err) {
        return err instanceof AppError ? err.code : String(err);
      }
      return 'no error';
    };
    assert.equal(code(() => addChurch(ctx.db, 'https://x.test', { name: 'Betel', email: 'ANA@example.org' })), 'email_taken');
    assert.equal(code(() => addChurch(ctx.db, 'https://x.test', { name: 'Betel', email: 'dan@example.org', slug: 'filadelfia' })), 'slug_taken');
    assert.equal(code(() => addChurch(ctx.db, 'https://x.test', { name: 'Betel', email: 'not an email' })), 'bad_request');
    assert.equal(ctx.churches.getBySlug('betel'), undefined);
    // A waiting invitation holds the email too.
    addChurch(ctx.db, 'https://x.test', { name: 'Betel', email: 'dan@example.org' });
    assert.equal(code(() => addChurch(ctx.db, 'https://x.test', { name: 'Elim', email: 'Dan@example.org' })), 'invitation_pending');
    assert.equal(ctx.churches.getBySlug('elim'), undefined);
    await app.close();
  });
});
