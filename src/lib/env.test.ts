import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstEnv, optionalEnv } from './env.ts';

test('optionalEnv trims and treats blank as unset', () => {
  assert.equal(optionalEnv('A', { A: '  x  ' }), 'x');
  assert.equal(optionalEnv('A', { A: '   ' }), undefined);
  assert.equal(optionalEnv('A', {}), undefined);
});

test('firstEnv returns the first set name', () => {
  assert.equal(firstEnv(['A', 'B'], { B: 'b' }), 'b');
  assert.equal(firstEnv(['A', 'B'], { A: '', B: 'b' }), 'b');
  assert.equal(firstEnv(['A', 'B'], {}), undefined);
});
