/**
 * The team's line-out links: one per event language, each with a QR code, to
 * open on the device wired to the mixer. Shown in settings; the live screen's
 * "Line-out" card says which outputs are connected.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button, Card } from '../ui/index.ts';
import { api, type Account, type LineOutLinks as Links, type ListenerInfo } from './api.ts';
import { errorText } from './TeamApp.tsx';
import { languageInTeamLang, t, tCount } from './i18n.ts';
import { teamHref } from './base.ts';

export function LineOutLinks({ account }: { account: Account }): JSX.Element {
  const [links, setLinks] = useState<Links | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api
      .lineOut()
      .then(setLinks)
      .catch((err: unknown) => {
        setError(errorText(err));
      });
  }, []);
  useEffect(() => {
    if (copied === null) return undefined;
    const timer = setTimeout(() => {
      setCopied(null);
    }, 2500);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  const copy = (code: string, url: string): void => {
    void navigator.clipboard
      .writeText(url)
      .then(() => {
        setCopied(code);
      })
      .catch(() => undefined);
  };

  return (
    <Card title={t('lineout.links')} icon="volume" id="line-out">
      <p class="tm-muted">{t('lineout.intro')}</p>
      {error !== null ? (
        <p class="tm-error tm-gap-top" role="alert">
          {error}
        </p>
      ) : null}
      {links?.outputs.length === 0 ? <p class="tm-muted tm-gap-top">{t('lineout.noLanguages')}</p> : null}
      {links && links.outputs.length > 0 ? (
        <ul class="tm-set__list tm-gap-top">
          {links.outputs.map((o) => {
            const name = languageInTeamLang(o.code);
            return (
              <li key={o.code}>
                <div class="tm-set__what">
                  <span class="tm-set__name">{name}</span>
                  <span class="tm-muted tm-small tm-outlink">{o.address}</span>
                </div>
                <div class="tm-row">
                  <a class="sv-btn sv-btn--outline sv-btn--md" href={o.url} target="_blank" rel="noreferrer">
                    {t('lineout.open')}
                  </a>
                  <Button
                    variant="outline"
                    onClick={() => {
                      copy(o.code, o.url);
                    }}
                  >
                    {copied === o.code ? t('lineout.copied') : t('lineout.copy')}
                  </Button>
                  <Button
                    variant="ghost"
                    aria-expanded={qr === o.code}
                    onClick={() => {
                      setQr(qr === o.code ? null : o.code);
                    }}
                  >
                    {qr === o.code ? t('lineout.hideQr') : t('lineout.showQr')}
                  </Button>
                </div>
                {qr === o.code ? (
                  // The SVG comes from our own server (made from the link), not from user input.
                  <div class="tm-outqr" role="img" aria-label={t('lineout.qrAlt', { language: name })} dangerouslySetInnerHTML={{ __html: o.svg }} />
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {account.role === 'owner' && links && links.outputs.length > 0 ? (
        confirming ? (
          <div class="tm-set__confirm tm-gap-top" role="group" aria-label={t('lineout.reset')}>
            <p>{t('lineout.resetConfirm')}</p>
            <Button
              variant="danger"
              onClick={() => {
                setConfirming(false);
                setQr(null);
                void api
                  .resetLineOut()
                  .then(setLinks)
                  .catch((err: unknown) => {
                    setError(errorText(err));
                  });
              }}
            >
              {t('lineout.resetYes')}
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setConfirming(false);
              }}
            >
              {t('worship.cancel')}
            </Button>
          </div>
        ) : (
          <Button
            variant="ghost"
            class="tm-gap-top"
            onClick={() => {
              setConfirming(true);
            }}
          >
            {t('lineout.reset')}
          </Button>
        )
      ) : null}
    </Card>
  );
}

/** Screen 6, left column: which outputs are connected, and whether each is sending sound. */
export function LineOutCard({ outputs }: { outputs: readonly ListenerInfo[] }): JSX.Element {
  return (
    <Card title={t('lineout.title')} icon="volume">
      {outputs.length === 0 ? (
        <p class="tm-muted">{t('lineout.none')}</p>
      ) : (
        <>
          <p class="tm-status is-ok">{tCount('outputs', outputs.length)}</p>
          <ul class="tm-langrows tm-gap-top">
            {outputs.map((o) => (
              <li class="tm-langrow" key={o.connId}>
                <span class="tm-langrow__name">{o.language !== null ? languageInTeamLang(o.language) : o.deviceCode}</span>
                <span class={o.diag?.['playing'] === true ? 'tm-langrow__count' : 'tm-langrow__count is-waiting'}>
                  {o.diag?.['playing'] === true ? t('lineout.playing') : o.diag?.['on'] === true ? t('out.connection.retrying') : t('lineout.quiet')}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <a class="tm-link tm-gap-top" href={teamHref('/team/settings#line-out')}>
        {t('lineout.manage')}
      </a>
    </Card>
  );
}
