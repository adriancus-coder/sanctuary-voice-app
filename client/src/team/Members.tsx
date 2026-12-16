/**
 * The team page (light world): who can sign in to this church, how each person
 * signs in, and, for an owner, inviting someone, changing a role, stopping
 * access and signing a person out everywhere.
 *
 * One narrow column on a phone. From 68rem: the hero panel as the heading, the
 * people as rows with aligned columns, and the invitation card beside them,
 * staying in view while the list scrolls.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Banner, Button, Card, TextField } from '../ui/index.ts';
import { api, type Account, type Member, type PendingInvitation, type Role } from './api.ts';
import { errorText, LanguageSwitch } from './TeamApp.tsx';
import { Hero, type HeroFact } from './Hero.tsx';
import { useWide } from './useWide.ts';
import { dateText, t, tCount } from './i18n.ts';
import { teamHref } from './base.ts';

/** How a person signs in, in a few words: "2 passkeys, password". */
function methods(m: Member): string {
  const parts = [m.churchAccount === true ? t('team.churchAccount') : '', m.passkeyCount > 0 ? tCount('passkeys', m.passkeyCount) : '', m.hasPassword ? t('team.password') : ''].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(', ') : t('team.noMethod');
}

const INVITE_ID = 'invite';

/** Brings the invitation form into view and puts the cursor in its email field. */
function goToInvite(): void {
  const card = document.getElementById(INVITE_ID);
  card?.scrollIntoView({ block: 'nearest' });
  card?.querySelector<HTMLInputElement>('input[type="email"]')?.focus();
}

/** The roles an owner can move someone to, from the role they have now. */
const ROLE_MOVES: Record<Role, readonly Role[]> = {
  guest: ['operator', 'owner'],
  operator: ['owner', 'guest'],
  owner: ['operator'],
};
const ROLE_ACTION: Record<Role, string> = { owner: 'team.makeOwner', operator: 'team.makeOperator', guest: 'team.makeGuest' };

/** Guests at the top of the list, so an owner sees at once who still waits for a role; the rest keep their order. */
export function guestsFirst<T extends { readonly role: Role }>(list: readonly T[]): T[] {
  return [...list.filter((m) => m.role === 'guest'), ...list.filter((m) => m.role !== 'guest')];
}

export function Members({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  const owner = account.role === 'owner';
  const [members, setMembers] = useState<Member[] | null>(null);
  /** ROLES-SIMPLE: where roles are changed (the church account), when roles come from there. */
  const [accountUrl, setAccountUrl] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingInvitation[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wide = useWide();

  const load = (): void => {
    void api
      .members()
      .then((r) => {
        setMembers(r.members);
        setAccountUrl(r.accountUrl ?? null);
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
    if (owner) {
      void api
        .invitations()
        .then((r) => {
          setPending(r.invitations);
        })
        .catch(() => undefined);
    }
  };
  useEffect(load, []);

  /** Runs one owner action on a member, then shows the list as the server now has it. */
  const act = (work: () => Promise<string | null>): void => {
    setError(null);
    setNote(null);
    setStopping(false);
    void work()
      .then((said) => {
        setNote(said);
        load();
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };

  const newcomers = owner ? (members ?? []).filter((m) => m.newcomer === true) : [];
  const kept = owner ? (members ?? []).filter((m) => m.roleKept !== undefined && m.roleKept !== null) : [];
  /** The link to the church account, where a church-account member's role is changed. */
  const accountLink = accountUrl !== null ? (
    <a class="tm-link" href={accountUrl} target="_blank" rel="noopener">
      {t('team.roleInAccount')}
    </a>
  ) : null;
  /** Opens a member's actions (where the role is set) and brings the row into view. */
  const setRoleOf = (id: string): void => {
    setStopping(false);
    setOpen(id);
    requestAnimationFrame(() => {
      document.getElementById(`member-${id}`)?.scrollIntoView({ block: 'nearest' });
    });
  };

  // Only what this page has loaded: the people, and for an owner the invitations still waiting.
  const facts: HeroFact[] = [];
  if (members !== null) facts.push({ text: tCount('people', members.length), icon: 'users' });
  if (owner && pending.length > 0) facts.push({ text: tCount('invitationsWaiting', pending.length), icon: 'mail' });

  return (
    <>
    <main class="tm tm--stage">
      <div class="tm-top">
        <a class="tm-link tm-top__back" href={teamHref('/team/settings')}>
          {t('team.back')}
        </a>
        <LanguageSwitch />
        <Button variant="ghost" onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      </div>
      {wide ? (
        <Hero title={t('team.title')} sub={account.church?.name} facts={facts}>
          {owner ? (
            <Button variant="primary" size="lg" icon="mail" onClick={goToInvite}>
              {t('team.invite')}
            </Button>
          ) : null}
        </Hero>
      ) : (
        <header class="tm-head">
          <div>
            <h1 class="tm-title">{t('team.title')}</h1>
            {account.church ? <p class="tm-sub">{account.church.name}</p> : null}
          </div>
        </header>
      )}

      {kept.length > 0 ? (
        <div class="tm-newcomers">
          <Banner tone="warning" icon="users" title={t('roleKept.title')} role="alert">
            <p>{t('roleKept.text', { names: kept.map((m) => m.displayName).join(', ') })}</p>
            {accountLink}
          </Banner>
        </div>
      ) : null}

      {newcomers.length > 0 ? (
        <div class="tm-newcomers">
          <Banner tone="accent" icon="users" title={t('newcomers.title')}>
            <p>{t(accountUrl !== null ? 'newcomers.textAccount' : 'newcomers.text')}</p>
            <ul class="tm-newcomers__list">
              {newcomers.map((m) => (
                <li key={m.id}>
                  <span>
                    {m.displayName} <span class="tm-muted tm-small">{m.email}</span>
                  </span>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setRoleOf(m.id);
                    }}
                  >
                    {t('newcomers.setRole')}
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              variant="ghost"
              onClick={() => {
                act(async () => {
                  await api.newcomersSeen(newcomers.map((m) => m.id));
                  return null;
                });
              }}
            >
              {t('newcomers.seen')}
            </Button>
          </Banner>
        </div>
      ) : null}

      <div class={owner ? 'tm-cols' : 'tm-cols tm-cols--one'}>
      <Card title={t('team.people')} icon="users" class="tm-cols__main">
        {error !== null ? (
          <p class="tm-error" role="alert">
            {error}
          </p>
        ) : null}
        {note !== null ? (
          <p class="tm-status is-ok" role="status">
            {note}
          </p>
        ) : null}
        <ul class={owner ? 'tm-set__list tm-people tm-people--manage' : 'tm-set__list tm-people'}>
          {/* The column names, on a desktop only. Each cell says what it is by itself, so this row is for the eye. */}
          {members !== null && members.length > 0 ? (
            <li class="tm-people__head" aria-hidden="true">
              <span>{t('col.name')}</span>
              <span>{t('signin.email')}</span>
              <span>{t('team.inviteRole')}</span>
            </li>
          ) : null}
          {guestsFirst(members ?? []).map((m) => (
            <li key={m.id} id={`member-${m.id}`} class={m.role === 'guest' ? 'tm-member--guest' : undefined}>
              <div class="tm-set__what">
                <span class="tm-set__name">
                  {m.displayName}
                  {m.isSelf ? <span class="tm-muted tm-member__you"> ({t('team.you')})</span> : null}
                  {owner && m.newcomer === true ? <span class="tm-status is-ok tm-member__new">{t('team.newTag')}</span> : null}
                </span>
                <span class="tm-muted tm-small tm-outlink">{m.email}</span>
                <span class="tm-people__role">
                  <span class="tm-muted tm-small">
                    {t(`role.${m.role}`)}
                    {m.roleFromAccount === true ? ` (${t('team.roleFromAccount')})` : ''}, {methods(m)}
                  </span>
                  {m.disabled ? <span class="tm-status is-bad">{t('team.stopped')}</span> : null}
                  {owner && m.roleFromAccount === true ? accountLink : null}
                </span>
              </div>
              {owner && !m.isSelf && m.role === 'guest' && m.roleFromAccount !== true && open !== m.id ? (
                // One click gives a guest the working role (ROLE-GUEST).
                <Button
                  variant="primary"
                  icon="check"
                  onClick={() => {
                    act(async () => {
                      await api.updateMember(m.id, { role: 'operator' });
                      return t('team.roleGiven', { name: m.displayName, role: t('role.operator') });
                    });
                  }}
                >
                  {t('team.makeOperator')}
                </Button>
              ) : null}
              {owner && !m.isSelf ? (
                <Button
                  variant="ghost"
                  aria-expanded={open === m.id}
                  onClick={() => {
                    setStopping(false);
                    setOpen(open === m.id ? null : m.id);
                  }}
                >
                  {open === m.id ? t('team.close') : t('team.manage')}
                </Button>
              ) : null}
              {owner && open === m.id ? (
                stopping ? (
                  <div class="tm-set__confirm" role="group" aria-label={t('team.stop')}>
                    <p>{t('team.stopConfirm', { name: m.displayName })}</p>
                    <Button
                      variant="danger"
                      onClick={() => {
                        act(async () => {
                          await api.updateMember(m.id, { disabled: true });
                          return null;
                        });
                      }}
                    >
                      {t('team.stop')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setStopping(false);
                      }}
                    >
                      {t('team.keep')}
                    </Button>
                  </div>
                ) : (
                  <div class="tm-row tm-member__actions">
                    {(m.roleFromAccount === true ? [] : ROLE_MOVES[m.role]).map((role) => (
                      <Button
                        key={role}
                        variant="outline"
                        onClick={() => {
                          act(async () => {
                            await api.updateMember(m.id, { role });
                            return null;
                          });
                        }}
                      >
                        {t(ROLE_ACTION[role])}
                      </Button>
                    ))}
                    <Button
                      variant="outline"
                      onClick={() => {
                        act(async () => t('team.signedOut', { devices: tCount('devices', (await api.signOutMember(m.id)).revoked) }));
                      }}
                    >
                      {t('team.signOutAll')}
                    </Button>
                    {m.hasPassword && m.passkeyCount > 0 ? (
                      <Button
                        variant="outline"
                        onClick={() => {
                          act(async () => t('team.passkeysRemoved', { passkeys: tCount('passkeys', (await api.removeMemberPasskeys(m.id)).removed) }));
                        }}
                      >
                        {t('team.removePasskeys')}
                      </Button>
                    ) : null}
                    {m.disabled ? (
                      <Button
                        variant="outline"
                        onClick={() => {
                          act(async () => {
                            await api.updateMember(m.id, { disabled: false });
                            return null;
                          });
                        }}
                      >
                        {t('team.restore')}
                      </Button>
                    ) : (
                      <Button
                        variant="danger"
                        onClick={() => {
                          setStopping(true);
                        }}
                      >
                        {t('team.stop')}
                      </Button>
                    )}
                  </div>
                )
              ) : null}
            </li>
          ))}
        </ul>
        {owner ? null : <p class="tm-muted tm-gap-top">{t('team.ownerOnly')}</p>}
      </Card>

      {owner ? (
        <Invite
          pending={pending}
          onChange={() => {
            load();
          }}
        />
      ) : null}
      </div>
    </main>
    </>
  );
}

function Invite({ pending, onChange }: { pending: PendingInvitation[]; onChange: () => void }): JSX.Element {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('operator');
  const [said, setSaid] = useState<{ text: string; ok: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: Event): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      const result = await api.invite(email, role);
      setSaid(result.emailed ? { text: t('team.inviteSent', { email: result.invitation.email }), ok: true } : { text: t('team.inviteNotEmailed'), ok: false });
      setEmail('');
      onChange();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  return (
    <Card title={t('team.invite')} icon="mail" class="tm-cols__side" id={INVITE_ID}>
      <p class="tm-muted">{t('team.inviteNote')}</p>
      <form
        class="tm-invite tm-gap-top"
        onSubmit={(e) => {
          void submit(e);
        }}
      >
        <TextField
          label={t('signin.email')}
          type="email"
          autocomplete="off"
          required
          value={email}
          onInput={(e) => {
            setEmail(e.currentTarget.value);
          }}
        />
        <fieldset class="tm-choice">
          <legend class="tm-choice__legend">{t('team.inviteRole')}</legend>
          {(['operator', 'owner'] as const).map((r) => (
            <label key={r} class="tm-choice__item">
              <input
                type="radio"
                name="invite-role"
                checked={role === r}
                onChange={() => {
                  setRole(r);
                }}
              />
              <span>
                <span class="tm-choice__name">{t(`role.${r}`)}</span>
                <span class="tm-muted tm-small">{t(r === 'owner' ? 'team.ownerHint' : 'team.operatorHint')}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {error !== null ? (
          <p class="tm-error" role="alert">
            {error}
          </p>
        ) : null}
        {said !== null ? (
          <p class={said.ok ? 'tm-status is-ok' : 'tm-warning'} role="status">
            {said.text}
          </p>
        ) : null}
        <div>
          <Button variant="primary" type="submit" disabled={busy}>
            {t('team.inviteSubmit')}
          </Button>
        </div>
      </form>

      {pending.length > 0 ? (
        <div class="tm-set__after">
          <h4 class="tm-set__heading tm-gap-top">{t('team.pending')}</h4>
          <ul class="tm-set__list">
            {pending.map((i) => (
              <li key={i.id}>
                <div class="tm-set__what">
                  <span class="tm-set__name">{i.email}</span>
                  <span class="tm-muted tm-small">
                    {t(`role.${i.role}`)}, {t('team.pendingUntil', { date: dateText(i.expiresAt) })}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  onClick={() => {
                    void api
                      .cancelInvitation(i.id)
                      .then(onChange)
                      .catch((err: unknown) => {
                        setError(errorText(err));
                      });
                  }}
                >
                  {t('team.pendingCancel')}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
