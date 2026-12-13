import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ParagraphFlow } from './paragraphs.ts';

describe('ParagraphFlow', () => {
  it('grows one paragraph under one number, then closes it when the turn ends', () => {
    const flow = new ParagraphFlow();
    assert.deepEqual(flow.onFragment('Good morning'), [{ text: 'Good morning', final: false, entry: 1 }]);
    assert.deepEqual(flow.onFragment(' everyone.'), [{ text: 'Good morning everyone.', final: false, entry: 1 }]);
    assert.deepEqual(flow.onTurnEnd('Good morning everyone.'), [{ text: 'Good morning everyone.', final: true, entry: 1 }]);
    // The next paragraph takes the next number.
    assert.deepEqual(flow.onFragment('Let us pray.'), [{ text: 'Let us pray.', final: false, entry: 2 }]);
  });

  it('closes a long paragraph at a sentence end without waiting for a pause', () => {
    const flow = new ParagraphFlow();
    const sentence = 'This is a sentence that is long enough to matter for the test. ';
    let closed = 0;
    let lastOpen = '';
    for (let i = 0; i < 8; i++) {
      for (const piece of flow.onFragment(sentence)) {
        if (piece.final) {
          closed++;
          assert.ok(piece.text.endsWith('.'), 'a closed paragraph ends on a sentence');
          assert.ok(piece.text.length <= 400);
        } else lastOpen = piece.text;
      }
    }
    assert.ok(closed >= 1);
    // When the engine finally ends the turn, only what was not yet closed comes out.
    const end = flow.onTurnEnd(sentence.repeat(8));
    assert.equal(end.length, 1);
    const [rest] = end;
    assert.ok(rest);
    assert.equal(rest.text, lastOpen);
    assert.equal(rest.final, true);
  });

  it('never repeats closed text and never loses any', () => {
    const flow = new ParagraphFlow();
    const words = Array.from({ length: 400 }, (_, i) => (i % 13 === 12 ? `word${String(i)}.` : `word${String(i)}`));
    const finals: string[] = [];
    for (const w of words) for (const piece of flow.onFragment(`${w} `)) if (piece.final) finals.push(piece.text);
    for (const piece of flow.onTurnEnd(`${words.join(' ')} `)) finals.push(piece.text);
    assert.equal(finals.join(' '), words.join(' '));
  });

  it('takes a turn that arrives whole, with no fragments before it', () => {
    const flow = new ParagraphFlow();
    assert.deepEqual(flow.onTurnEnd('Amen.'), [{ text: 'Amen.', final: true, entry: 1 }]);
    assert.deepEqual(flow.onTurnEnd('   '), []);
  });

  it('flush closes the unfinished paragraph, and the next words start a new one', () => {
    const flow = new ParagraphFlow(10);
    assert.deepEqual(flow.onFragment('Hello '), [{ text: 'Hello', final: false, entry: 10 }]);
    assert.deepEqual(flow.flush(), [{ text: 'Hello', final: true, entry: 10 }]);
    assert.deepEqual(flow.flush(), []);
    assert.deepEqual(flow.onTurnEnd('World'), [{ text: 'World', final: true, entry: 11 }]);
  });
});
