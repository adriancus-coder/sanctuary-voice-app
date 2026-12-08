import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PLACEHOLDER, withAddress } from './sync.ts';

test('the offline page in the app gets the site address written in', () => {
  const page = readFileSync('client/public/app-offline.html', 'utf8');
  assert.ok(page.includes(PLACEHOLDER), 'the page carries the placeholder the build replaces');

  const built = withAddress(page, 'https://next.sanctuaryvoice.com/anything?x=1');
  assert.ok(!built.includes(PLACEHOLDER));
  assert.ok(built.includes("var home = 'https://next.sanctuaryvoice.com/';"));
});

test('an address that is not https, or a page without the placeholder, stops the build', () => {
  assert.throws(() => withAddress(`var home = '${PLACEHOLDER}';`, 'http://example.com'));
  assert.throws(() => withAddress('<p>nothing to replace</p>', 'https://example.com'));
});
