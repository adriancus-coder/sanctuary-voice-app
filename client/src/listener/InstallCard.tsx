/**
 * PWA-INSTALL: the card that puts this church's page on the phone's home
 * screen. Android: one button opens the browser's own question. iPhone has no
 * such question, so the button opens the three steps.
 */
import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { Button, Icon } from '../ui/index.ts';
import { t } from './i18n.ts';
import { installLater, installOffer, promptInstall } from './install.ts';

export function InstallCard(): JSX.Element | null {
  const [steps, setSteps] = useState(false);
  const way = installOffer.value;
  if (way === null) return null;
  return (
    <section class="lv-install" aria-labelledby="lv-install-title">
      <div class="lv-install__top">
        <span class="lv-tileicon" aria-hidden="true">
          <Icon name="phone" size={22} />
        </span>
        <div class="lv-install__words">
          <h2 class="lv-install__title" id="lv-install-title">
            {t('install.title')}
          </h2>
          <p class="lv-note">{t('install.text')}</p>
        </div>
      </div>
      {steps ? (
        <ol class="lv-install__steps" role="status">
          <li>
            <Icon name="share" size={22} />
            <span>{t('install.step1')}</span>
          </li>
          <li>
            <Icon name="add-box" size={22} />
            <span>{t('install.step2')}</span>
          </li>
          <li>
            <Icon name="language" size={22} />
            <span>{t('install.step3')}</span>
          </li>
        </ol>
      ) : null}
      <div class="lv-install__actions">
        {steps ? null : (
          <Button
            variant="secondary"
            onClick={() => {
              if (way === 'steps') setSteps(true);
              else void promptInstall();
            }}
          >
            {t('install.button')}
          </Button>
        )}
        <Button variant="ghost" onClick={installLater}>
          {steps ? t('msg.ok') : t('install.later')}
        </Button>
      </div>
    </section>
  );
}
