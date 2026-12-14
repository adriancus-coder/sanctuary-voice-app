/**
 * The church's glossary (light world, one narrow column): biblical names,
 * church terms and the church's own expressions, each with the form wanted in
 * every language. Any team member can keep it; the translation uses it for
 * notices, "Alt mesaj" and songs at once, and for live speech from the next
 * start of a language.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card, TextField } from '../ui/index.ts';
import { api, type Account, type GlossaryEntry, type GlossaryView } from './api.ts';
import { errorText, LanguageSwitch } from './TeamApp.tsx';
import { TeamBar } from './TeamBar.tsx';
import { t, tCount } from './i18n.ts';

interface Draft {
  readonly id: string | null;
  readonly forms: Record<string, string>;
  readonly note: string;
}

const blank = (): Draft => ({ id: null, forms: {}, note: '' });

/** Search ignores case and diacritics, like the matching on the server. */
const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function Glossary({ account, onSignOut }: { account: Account; onSignOut: () => void }): JSX.Element {
  const [view, setView] = useState<GlossaryView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ code: string; text: string } | null>(null);

  const load = (): void => {
    void api
      .glossary()
      .then(setView)
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  };
  useEffect(load, []);

  const run = (work: () => Promise<string | null>): void => {
    setBusy(true);
    setError(null);
    setNote(null);
    void work()
      .then((said) => {
        setNote(said);
        load();
      })
      .catch((err: unknown) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const save = (d: Draft): void => {
    run(async () => {
      const note = d.note.trim() === '' ? null : d.note;
      if (d.id === null) await api.addGlossaryEntry(d.forms, note);
      else await api.updateGlossaryEntry(d.id, d.forms, note);
      setDraft(null);
      return t('glossary.saved');
    });
  };

  const languages = view?.languages ?? [];
  const nameOf = (code: string): string => languages.find((l) => l.code === code)?.name ?? code;
  const q = fold(query.trim());
  const shown = (view?.entries ?? []).filter((e) => q === '' || Object.values(e.forms).some((f) => fold(f).includes(q)) || fold(e.note ?? '').includes(q));

  return (
    <>
    <TeamBar account={account} current="glossary" onSignOut={onSignOut} />
    <main class="tm tm--narrow">
      <div class="tm-top">
        <a class="tm-link tm-top__back" href="/team/settings">
          {t('team.back')}
        </a>
        <LanguageSwitch />
        <Button variant="ghost" onClick={onSignOut}>
          {t('app.signOut')}
        </Button>
      </div>
      <header class="tm-head">
        <div>
          <h1 class="tm-title">{t('glossary.title')}</h1>
          {account.church ? <p class="tm-sub">{account.church.name}</p> : null}
        </div>
      </header>

      <Card title={t('glossary.how')} icon="info">
        <p class="tm-muted">{t('glossary.intro')}</p>
        <p class="tm-muted tm-gap-top">{t('glossary.when')}</p>
      </Card>

      <Card title={view ? tCount('terms', view.entries.length) : t('glossary.terms')} icon="book">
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
        <div class="tm-row tm-gap-top">
          <Button
            disabled={busy || draft !== null}
            onClick={() => {
              setNote(null);
              setDraft(blank());
            }}
          >
            {t('glossary.add')}
          </Button>
          {view && view.starterMissing > 0 ? (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                run(async () => {
                  const r = await api.addGlossaryStarter();
                  return tCount('termsAdded', r.added);
                });
              }}
            >
              {t('glossary.starter', { n: view.starterMissing })}
            </Button>
          ) : null}
        </div>
        {view && view.starterMissing > 0 && view.entries.length === 0 ? <p class="tm-muted tm-small tm-gap-top">{t('glossary.starterHint')}</p> : null}

        {draft !== null && draft.id === null ? <EntryForm draft={draft} languages={languages} busy={busy} onChange={setDraft} onSave={save} onCancel={() => { setDraft(null); }} /> : null}

        {(view?.entries.length ?? 0) > 8 ? (
          <div class="tm-gap-top">
            <TextField
              label={t('glossary.search')}
              value={query}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
              }}
            />
          </div>
        ) : null}

        <ul class="tm-set__list tm-glossary">
          {shown.map((entry: GlossaryEntry) =>
            draft !== null && draft.id === entry.id ? (
              <li key={entry.id}>
                <EntryForm draft={draft} languages={languages} busy={busy} onChange={setDraft} onSave={save} onCancel={() => { setDraft(null); }} />
              </li>
            ) : (
              <li key={entry.id}>
                <div class="tm-set__what">
                  <span class="tm-set__name">{Object.values(entry.forms)[0]}</span>
                  <dl class="tm-glossary__forms">
                    {Object.entries(entry.forms)
                      .slice(1)
                      .map(([code, form]) => (
                        <div key={code}>
                          <dt>{nameOf(code)}</dt>
                          <dd lang={code}>{form}</dd>
                        </div>
                      ))}
                  </dl>
                  {entry.note !== null ? <span class="tm-muted tm-small">{entry.note}</span> : null}
                </div>
                {removing === entry.id ? (
                  <div class="tm-set__confirm" role="group" aria-label={t('glossary.remove')}>
                    <p>{t('glossary.removeConfirm', { term: Object.values(entry.forms)[0] ?? '' })}</p>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        setRemoving(null);
                        run(async () => {
                          await api.removeGlossaryEntry(entry.id);
                          return t('glossary.removed');
                        });
                      }}
                    >
                      {t('glossary.remove')}
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setRemoving(null);
                      }}
                    >
                      {t('glossary.keep')}
                    </Button>
                  </div>
                ) : (
                  <div class="tm-row">
                    <Button
                      variant="ghost"
                      disabled={busy || draft !== null}
                      onClick={() => {
                        setNote(null);
                        setDraft({ id: entry.id, forms: { ...entry.forms }, note: entry.note ?? '' });
                      }}
                    >
                      {t('glossary.edit')}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={busy}
                      onClick={() => {
                        setRemoving(entry.id);
                      }}
                    >
                      {t('glossary.remove')}
                    </Button>
                  </div>
                )}
              </li>
            ),
          )}
        </ul>
      </Card>

      <Card title={t('glossary.liveTitle')} icon="signal">
        <p class="tm-muted">{t('glossary.liveNote')}</p>
        <div class="tm-row tm-gap-top">
          {languages
            .filter((l) => l.code !== 'ro')
            .map((l) => (
              <Button
                key={l.code}
                variant={preview?.code === l.code ? 'primary' : 'outline'}
                onClick={() => {
                  void api
                    .glossaryLiveInstruction(l.code)
                    .then((r) => {
                      setPreview({ code: l.code, text: r.instruction });
                    })
                    .catch((err: unknown) => {
                      setError(errorText(err));
                    });
                }}
              >
                {l.name}
              </Button>
            ))}
        </div>
        {preview !== null ? <pre class="tm-glossary__preview">{preview.text}</pre> : null}
      </Card>
    </main>
    </>
  );
}

/** Add or edit one term: a field per language and a note. */
function EntryForm({
  draft,
  languages,
  busy,
  onChange,
  onSave,
  onCancel,
}: {
  draft: Draft;
  languages: readonly { code: string; name: string }[];
  busy: boolean;
  onChange: (d: Draft) => void;
  onSave: (d: Draft) => void;
  onCancel: () => void;
}): JSX.Element {
  const filled = Object.values(draft.forms).filter((f) => f.trim() !== '').length;
  return (
    <form
      class="tm-glossary__form tm-gap-top"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft);
      }}
    >
      {languages.map((l) => (
        <TextField
          key={l.code}
          label={l.name}
          lang={l.code}
          maxLength={120}
          value={draft.forms[l.code] ?? ''}
          onInput={(e) => {
            onChange({ ...draft, forms: { ...draft.forms, [l.code]: e.currentTarget.value } });
          }}
        />
      ))}
      <TextField
        label={t('glossary.note')}
        hint={t('glossary.noteHint')}
        maxLength={200}
        value={draft.note}
        onInput={(e) => {
          onChange({ ...draft, note: e.currentTarget.value });
        }}
      />
      {filled < 2 ? <p class="tm-muted tm-small">{t('glossary.twoLanguages')}</p> : null}
      <div class="tm-row">
        <Button type="submit" disabled={busy || filled < 2}>
          {t('glossary.save')}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t('glossary.cancel')}
        </Button>
      </div>
    </form>
  );
}
