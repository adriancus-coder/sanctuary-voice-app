/** NEXT-START-NOTICE: the button that asks for a notification when the translation starts. */
import type { JSX } from 'preact';
import { useEffect } from 'preact/hooks';
import { Button, Icon } from '../ui/index.ts';
import { t } from './i18n.ts';
import { notifyState, syncNotify, turnNotifyOff, turnNotifyOn } from './notify.ts';
import * as S from './state.ts';

export function NotifyCard(): JSX.Element | null {
  const language = S.language.value;
  useEffect(() => {
    void syncNotify();
  }, [language]);
  const state = notifyState.value;
  if (state === null) return null;
  if (state === 'on') {
    return (
      <div class="lv-notify">
        <p class="lv-notify__on" role="status">
          <Icon name="check" size={18} /> {t('notify.on')}
        </p>
        <Button variant="ghost" onClick={() => void turnNotifyOff()}>
          {t('notify.off')}
        </Button>
      </div>
    );
  }
  if (state === 'blocked') {
    return (
      <p class="lv-note" role="status">
        {t('notify.blocked')}
      </p>
    );
  }
  return (
    <div class="lv-notify">
      <Button variant="primary" icon="bell" disabled={state === 'busy'} onClick={() => void turnNotifyOn()}>
        {t('notify.button')}
      </Button>
      {state === 'failed' ? (
        <p class="lv-note" role="status">
          {t('notify.failed')}
        </p>
      ) : null}
    </div>
  );
}
