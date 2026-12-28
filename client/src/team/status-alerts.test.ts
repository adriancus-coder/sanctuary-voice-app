/// <reference types="node" />
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_IDS, statusAlerts, type AlertInput } from './status-alerts.ts';
import type { LanguageState, ServiceSnapshot } from '../listener/realtime.ts';

const lang = (language: string, over: Partial<LanguageState> = {}): LanguageState => ({
  language,
  voice: null,
  consumers: 1,
  active: true,
  connected: true,
  muted: false,
  lagMs: 0,
  latencyMs: 1500,
  speed: 1,
  droppedMs: 0,
  ...over,
});
const service = (languages: LanguageState[]): ServiceSnapshot => ({ churchId: 'c', running: true, startedAtMs: 0, source: 'ro', languages });
const input = (over: Partial<AlertInput> = {}): AlertInput => ({ linkLost: false, service: service([lang('en')]), troubled: 0, micSending: 'sending', micSilent: false, ...over });

describe('operator status bar alerts', () => {
  it('shows nothing when all is well', () => {
    assert.deepEqual(statusAlerts(input()), []);
  });

  it('puts the lost link first, with nothing to open', () => {
    const alerts = statusAlerts(input({ linkLost: true, troubled: 2 }));
    assert.equal(alerts[0]?.kind, 'link');
    assert.equal(alerts[0].target, null);
    assert.equal(alerts[1]?.kind, 'phones');
    assert.equal(alerts[1].count, 2);
    assert.equal(alerts[1].target, CARD_IDS.listeners);
  });

  it('tells a silent microphone from one that is not sent', () => {
    assert.equal(statusAlerts(input({ micSilent: true }))[0]?.kind, 'micSilent');
    assert.equal(statusAlerts(input({ micSending: 'idle', micSilent: true }))[0]?.kind, 'micNotSending');
    assert.equal(statusAlerts(input({ micSending: 'idle' }))[0]?.tone, 'warning');
    assert.equal(statusAlerts(input({ micSending: 'failed' }))[0]?.tone, 'problem');
    assert.deepEqual(statusAlerts(input({ micSending: 'connecting', micSilent: true })), []);
  });

  it('names each down language once, and a waiting one separately', () => {
    const alerts = statusAlerts(
      input({
        service: service([
          lang('nb', { connected: false, reconnectFailing: true }),
          lang('nb', { voice: 'Charon', connected: false, reconnectFailing: true }),
          lang('ar', { active: false, startFailures: 2 }),
          lang('uk', { active: false, capped: true }),
          lang('en', { connected: false }), // a short reconnect is not an alert
        ]),
      }),
    );
    assert.deepEqual(
      alerts.map((a) => [a.kind, a.languages]),
      [
        ['langDown', ['nb', 'ar']],
        ['langWaiting', ['uk']],
      ],
    );
  });

  it('says until when song lyrics cannot be translated, before the phones, leading to the Songs card', () => {
    const until = Date.UTC(2026, 11, 15, 8, 0);
    const alerts = statusAlerts(input({ songsSpentUntil: until, troubled: 1 }));
    assert.deepEqual(
      alerts.map((a) => [a.kind, a.tone, a.until, a.target]),
      [
        ['songsQuota', 'warning', until, CARD_IDS.songs],
        ['phones', 'warning', null, CARD_IDS.listeners],
      ],
    );
    assert.deepEqual(statusAlerts(input({ songsSpentUntil: null })), []);
  });

  it('GEMINI-SAVE says once that Google\'s credit ran out, not once per language it stopped', () => {
    const halted = { ...service([lang('en', { active: false, connected: false, startFailures: 1 }), lang('ru', { active: false, connected: false })]), halted: true };
    const alerts = statusAlerts(input({ service: halted }));
    assert.deepEqual(
      alerts.map((a) => [a.kind, a.tone, a.target]),
      [['credits', 'problem', CARD_IDS.credits]],
    );
  });

  it('GEMINI-SAVE a language closed because nobody speaks is no alert', () => {
    const waiting = { ...service([lang('en', { active: false, connected: false })]), waitingForVoice: true };
    assert.deepEqual(statusAlerts(input({ service: waiting })), []);
  });

  it('GEMINI-SAVE warns about the monthly minutes only once the server says so', () => {
    assert.deepEqual(statusAlerts(input({ usageWarning: { percent: 80, minutes: 1000, reached: false } })), []);
    const [alert] = statusAlerts(input({ usageWarning: { percent: 85, minutes: 1000, reached: true } }));
    assert.deepEqual([alert?.kind, alert?.tone, alert?.usage], ['usage', 'warning', { percent: 85, minutes: 1000 }]);
  });
});
