import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HelpDesk, THREAD_TTL_MS } from './help-desk.ts';
import { MockTextTranslator } from '../ai/text.ts';

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe('HelpDesk', () => {
  it('keeps only the actions a person tried, and remembers an escalation', () => {
    const desk = new HelpDesk();
    desk.report('c1', 'DEV1', { issue: 'noSound', tried: ['volume', 'startSound', 'reconnect'], solved: null, escalated: false });
    assert.deepEqual(desk.summary('c1', 'DEV1')?.tried, ['startSound', 'reconnect']);
    desk.report('c1', 'DEV1', { issue: 'noSound', tried: [], solved: false, escalated: true });
    desk.report('c1', 'DEV1', { issue: 'noSound', tried: [], solved: false, escalated: false });
    assert.equal(desk.summary('c1', 'DEV1')?.escalated, true);
  });

  it('limits how fast and how much a phone writes', () => {
    const c = clock();
    const desk = new HelpDesk({ now: c.now, limits: { chatPerDevice: 3, chatWindowMs: 60_000, chatGapMs: 1000 } });
    assert.equal(desk.allowChat('c1', 'A'), 'ok');
    assert.equal(desk.allowChat('c1', 'A'), 'slow'); // too soon
    c.advance(1500);
    assert.equal(desk.allowChat('c1', 'A'), 'ok');
    c.advance(1500);
    assert.equal(desk.allowChat('c1', 'A'), 'ok');
    c.advance(1500);
    assert.equal(desk.allowChat('c1', 'A'), 'slow'); // 3 in the window
    assert.equal(desk.allowChat('c1', 'B'), 'ok'); // another phone is not affected
    c.advance(60_000);
    assert.equal(desk.allowChat('c1', 'A'), 'ok');
  });

  it('limits a whole church', () => {
    const c = clock();
    const desk = new HelpDesk({ now: c.now, limits: { chatPerChurchHour: 2, triagePerChurchHour: 1 } });
    assert.equal(desk.allowChat('c1', 'A'), 'ok');
    assert.equal(desk.allowChat('c1', 'B'), 'ok');
    assert.equal(desk.allowChat('c1', 'C'), 'busy');
    assert.equal(desk.allowChat('c2', 'C'), 'ok');
    assert.equal(desk.allowTriage('c1', 'A'), true);
    assert.equal(desk.allowTriage('c1', 'B'), false);
  });

  it('limits AI sorting per phone', () => {
    const desk = new HelpDesk({ limits: { triagePerDevice: 2 } });
    assert.equal(desk.allowTriage('c1', 'A'), true);
    assert.equal(desk.allowTriage('c1', 'A'), true);
    assert.equal(desk.allowTriage('c1', 'A'), false);
  });

  it('translates a listener message into the team language once, and keeps the original', async () => {
    const desk = new HelpDesk();
    const translator = new MockTextTranslator();
    desk.addListenerMessage('c1', 'A', 'No oigo nada', 'es');
    desk.addTeamMessage('c1', 'A', 'Încearcă din nou');
    const [first, second] = await Promise.all([desk.view('c1', 'A', 'ro', translator), desk.view('c1', 'A', 'ro', translator)]);
    assert.equal(translator.calls.length, 1);
    assert.equal(translator.calls[0]?.kind, 'chat');
    assert.equal(first?.messages[0]?.text, '[ro] No oigo nada');
    assert.equal(first.messages[0].original, 'No oigo nada');
    assert.equal(second?.messages[1]?.text, 'Încearcă din nou');
    await desk.view('c1', 'A', 'ro', translator);
    assert.equal(translator.calls.length, 1);
    assert.equal(desk.summary('c1', 'A')?.escalated, true);
  });

  it('does not translate a message already in the team language, and shows a failed one as written', async () => {
    const desk = new HelpDesk();
    const translator = new MockTextTranslator();
    desk.addListenerMessage('c1', 'A', 'Nu aud', 'ro');
    let view = await desk.view('c1', 'A', 'ro', translator);
    assert.equal(translator.calls.length, 0);
    assert.equal(view?.messages[0]?.untranslated, false);
    translator.fail = true;
    desk.addListenerMessage('c1', 'A', 'Jeg hører ikke', 'nb');
    view = await desk.view('c1', 'A', 'ro', translator);
    assert.equal(view?.messages[1]?.text, 'Jeg hører ikke');
    assert.equal(view.messages[1].untranslated, true);
    view = await desk.view('c1', 'A', 'ro', null);
    assert.equal(view?.messages[1]?.untranslated, true);
  });

  it('drops a church’s threads when its service stops, and an idle thread after a while', () => {
    const c = clock();
    const desk = new HelpDesk({ now: c.now });
    desk.addListenerMessage('c1', 'A', 'x', 'en');
    desk.addListenerMessage('c2', 'B', 'y', 'en');
    desk.clearChurch('c1');
    assert.equal(desk.summary('c1', 'A'), null);
    assert.notEqual(desk.summary('c2', 'B'), null);
    c.advance(THREAD_TTL_MS + 1);
    assert.equal(desk.summary('c2', 'B'), null);
  });
});

describe('HelpDesk: resolving', () => {
  it('the team marks it resolved; writing again opens it again', () => {
    const desk = new HelpDesk();
    desk.addListenerMessage('c1', 'A', 'x', 'en');
    desk.resolve('c1', 'A');
    assert.equal(desk.summary('c1', 'A')?.solved, true);
    desk.addListenerMessage('c1', 'A', 'still nothing', 'en');
    assert.equal(desk.summary('c1', 'A')?.solved, null);
  });
});
