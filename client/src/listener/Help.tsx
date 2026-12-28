/**
 * The guided help behind "Am o problemă": the person says what is wrong (by
 * tapping, or in their own words, which the AI sorts), then sees one fix at a
 * time, each one a thing the app really does or a state it really knows
 * about (see src/lib/help.ts). When nothing helped, they write to the team in
 * their own language; the team reads it translated and answers here.
 *
 * Presentational: every action is handed in by ListenerApp, which owns the
 * audio, the connection and the realtime channel.
 */
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { HELP_ACTIONS, HELP_ISSUES, HELP_TRIAGE_MAX, HELP_MESSAGE_MAX, type HelpIssue, type HelpStep } from '../../../src/lib/help.ts';
import { Button, Icon } from '../ui/index.ts';
import { t } from './i18n.ts';
import * as S from './state.ts';

/** Steps worded by strings the app already has. */
const STEP_KEY: Partial<Record<HelpStep, string>> = {
  waitingPlace: 'listen.waitingPlace',
  paused: 'listen.paused',
  waitingSpeaker: 'listen.waitingSpeaker',
  connectHeadphones: 'headphones.connect',
};
export function stepText(step: HelpStep): string {
  return t(STEP_KEY[step] ?? `help.step.${step}`);
}

export interface HelpProps {
  readonly onIssue: (issue: HelpIssue) => void;
  readonly onDescribe: (text: string) => void;
  readonly onAction: (step: HelpStep) => void;
  readonly onWorked: () => void;
  readonly onNext: () => void;
  readonly onToTeam: () => void;
  readonly onSend: (text: string) => void;
  readonly onBack: () => void;
  readonly onClose: () => void;
}

export function Help(props: HelpProps): JSX.Element | null {
  const state = S.help.value;
  const box = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(null);
  const open = state !== null;
  // Focus moves into the sheet when it opens or changes stage, and back to where the person was when it closes.
  useEffect(() => {
    if (!open) return;
    returnTo.current = document.activeElement;
    return () => {
      const back = returnTo.current;
      if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
    };
  }, [open]);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [state?.stage, state?.index]);
  if (state === null) return null;

  return (
    <div class="lv-help" role="dialog" aria-modal="true" aria-labelledby="lv-help-title">
      <div class="lv-help__box" ref={box}>
        <header class="lv-help__top">
          {state.stage !== 'choose' ? (
            <button type="button" class="lv-help__icon" aria-label={t('help.back')} onClick={props.onBack}>
              <Icon name="arrow-left" />
            </button>
          ) : (
            <span class="lv-help__icon lv-help__icon--mark" aria-hidden="true">
              <Icon name="alert" />
            </span>
          )}
          <h2 class="lv-help__title" id="lv-help-title" tabIndex={-1}>
            {state.stage === 'chat' ? t('help.toTeam') : state.stage === 'choose' || state.stage === 'finding' ? t('help.title') : t(`help.issue.${state.issue ?? 'other'}`)}
          </h2>
          <button type="button" class="lv-help__icon" aria-label={t('help.close')} onClick={props.onClose}>
            <Icon name="close" />
          </button>
        </header>
        {state.stage === 'choose' || state.stage === 'finding' ? <Choose {...props} finding={state.stage === 'finding'} draft={state.draft} /> : null}
        {state.stage === 'steps' ? <Steps {...props} state={state} /> : null}
        {state.stage === 'solved' ? (
          <div class="lv-help__body">
            <p class="lv-help__done" role="status">
              <Icon name="check" /> {t('help.solved')}
            </p>
            <Button variant="primary" size="lg" block onClick={props.onClose}>
              {t('help.close')}
            </Button>
          </div>
        ) : null}
        {state.stage === 'chat' ? <Chat {...props} draft={state.draft} /> : null}
      </div>
    </div>
  );
}

function Choose({ onIssue, onDescribe, finding, draft }: HelpProps & { finding: boolean; draft: string }): JSX.Element {
  const [text, setText] = useState(draft);
  return (
    <div class="lv-help__body">
      <div class="lv-help__issues">
        {HELP_ISSUES.filter((i) => i !== 'other').map((issue) => (
          <button
            key={issue}
            type="button"
            class="lv-help__issue"
            disabled={finding}
            onClick={() => {
              onIssue(issue);
            }}
          >
            {t(`help.issue.${issue}`)}
          </button>
        ))}
      </div>
      <form
        class="lv-help__describe"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim() !== '') onDescribe(text.trim());
        }}
      >
        <label class="lv-help__label" for="lv-help-describe">
          {t('help.describeLabel')}
        </label>
        <input
          id="lv-help-describe"
          class="sv-field__input lv-help__input"
          value={text}
          maxLength={HELP_TRIAGE_MAX}
          disabled={finding}
          onInput={(e) => {
            setText(e.currentTarget.value);
          }}
        />
        <Button variant="secondary" type="submit" block disabled={finding || text.trim() === ''}>
          {finding ? t('help.finding') : t('help.find')}
        </Button>
      </form>
    </div>
  );
}

function Steps({ state, onAction, onWorked, onNext, onToTeam }: HelpProps & { state: S.HelpState }): JSX.Element {
  const step = state.steps[state.index];
  if (step === undefined) {
    // Nothing (more) to try here: the team is the next step.
    return (
      <div class="lv-help__body">
        <p class="lv-help__text">{t('help.noMore')}</p>
        <Button variant="primary" size="lg" icon="message" block onClick={onToTeam}>
          {t('help.toTeam')}
        </Button>
      </div>
    );
  }
  const action = HELP_ACTIONS.has(step);
  return (
    <div class="lv-help__body">
      <p class="lv-help__count">{t('help.stepOf', { n: String(state.index + 1), total: String(state.steps.length) })}</p>
      <p class="lv-help__text">{stepText(step)}</p>
      {action ? (
        <Button
          variant="primary"
          size="lg"
          block
          onClick={() => {
            onAction(step);
          }}
        >
          {t(`help.do.${step}`)}
        </Button>
      ) : null}
      <div class="lv-help__row">
        <Button variant={action ? 'secondary' : 'primary'} onClick={onWorked}>
          {t('help.worked')}
        </Button>
        <Button variant="outline" onClick={onNext}>
          {t('help.next')}
        </Button>
      </div>
      <button type="button" class="lv-help__link" onClick={onToTeam}>
        {t('help.toTeam')}
      </button>
    </div>
  );
}

function Chat({ onSend, draft }: HelpProps & { draft: string }): JSX.Element {
  const [text, setText] = useState(draft);
  const lines = S.chat.value;
  const list = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <div class="lv-help__body lv-help__body--chat">
      <p class="lv-help__note">{t('help.chatNote')}</p>
      {lines.length > 0 ? (
        <ol class="lv-chat" ref={list} aria-live="polite">
          {lines.map((line) => (
            <li key={line.id} class={line.from === 'me' ? 'lv-chat__line is-me' : 'lv-chat__line'}>
              {line.from === 'team' ? <span class="lv-chat__who">{t('msg.fromTeam')}</span> : null}
              <span class="lv-chat__text">{line.text}</span>
              {line.status === 'failed' ? <span class="lv-chat__failed">{t('help.notSent')}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
      <form
        class="lv-help__describe"
        onSubmit={(e) => {
          e.preventDefault();
          const value = text.trim();
          if (value === '') return;
          onSend(value);
          setText('');
        }}
      >
        <label class="lv-help__label" for="lv-help-message">
          {t('help.chatLabel')}
        </label>
        <input
          id="lv-help-message"
          class="sv-field__input lv-help__input"
          value={text}
          maxLength={HELP_MESSAGE_MAX}
          onInput={(e) => {
            setText(e.currentTarget.value);
          }}
        />
        <Button variant="primary" size="lg" type="submit" icon="message" block disabled={text.trim() === ''}>
          {t('help.send')}
        </Button>
      </form>
    </div>
  );
}
