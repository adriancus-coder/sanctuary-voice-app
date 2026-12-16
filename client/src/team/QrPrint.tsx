/**
 * The printable QR sheet: the church's name, the permanent code, the address in
 * plain letters, and "listen to the translation" in each event language — each
 * in its own language, because the people it is for chose none yet.
 */
import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Button } from '../ui/index.ts';
import { api, type QrView } from './api.ts';
import { t } from './i18n.ts';
import { teamHref } from './base.ts';

export function QrPrint(): JSX.Element {
  const [qr, setQr] = useState<QrView | null>(null);
  useEffect(() => {
    void api.qr().then(setQr);
  }, []);
  if (!qr) return <main class="tm tm--center" aria-busy="true" />;
  return (
    <main class="tm-sheet">
      <nav class="tm-sheet__bar">
        <a class="tm-sheet__back" href={teamHref('/team')}>
          {t('qr.back')}
        </a>
        <Button
          variant="primary"
          icon="print"
          onClick={() => {
            window.print();
          }}
        >
          {t('qr.print')}
        </Button>
      </nav>
      <article class="tm-sheet__page">
        <h1 class="tm-sheet__church">{qr.church.name}</h1>
        {/* The SVG comes from our own server (generated from the church address), not from user input. */}
        <div class="tm-sheet__code" role="img" aria-label={t('qr.alt', { address: qr.address })} dangerouslySetInnerHTML={{ __html: qr.svg }} />
        <p class="tm-sheet__address">{qr.address}</p>
        <ul class="tm-sheet__lines">
          {qr.lines.map((l) => (
            <li key={l.code} lang={l.code}>
              <span class="tm-sheet__lang">{l.name}</span>
              <span>{l.line}</span>
            </li>
          ))}
        </ul>
      </article>
    </main>
  );
}
