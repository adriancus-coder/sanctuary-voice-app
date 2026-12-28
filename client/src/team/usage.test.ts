/// <reference types="node" />
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, usageText } from './usage.ts';

describe('GEMINI-SAVE usage wording', () => {
  it('shows the cost only when there is a price', () => {
    assert.equal(usageText({ minutes: 42, cost: null }, 'ro'), '42 min');
    assert.equal(usageText({ minutes: 42, cost: 1.554 }, 'ro'), '42 min · ≈ 1,55 USD');
    assert.equal(usageText({ minutes: 1200, cost: 44.4 }, 'en'), '1,200 min · ≈ 44.40 USD');
  });

  it('reads a number with a comma or a dot, empty as none, anything else as wrong', () => {
    assert.equal(parseAmount(' 0,037 '), 0.037);
    assert.equal(parseAmount('0.037'), 0.037);
    assert.equal(parseAmount(''), null);
    for (const wrong of ['0', '-1', 'abc', '1,2,3', '1 000']) assert.equal(parseAmount(wrong), undefined, wrong);
    assert.equal(parseAmount('2000', true), 2000);
    assert.equal(parseAmount('2000,5', true), undefined);
  });
});
