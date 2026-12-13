import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STARTUP_LINES, catalogKeyOf, type StartupLine } from './startup-lines.ts';
import { CATALOGS, LISTENER_LOCALES } from './catalog.ts';

describe('built-in startup lines', () => {
  it('exist in every built-in listener language and say exactly what the catalog says', () => {
    assert.deepEqual(Object.keys(STARTUP_LINES).sort(), [...LISTENER_LOCALES].sort());
    for (const [lang, lines] of Object.entries(STARTUP_LINES)) {
      for (const [key, text] of Object.entries(lines)) {
        assert.ok(text.trim().length > 0, `${lang}.${key}`);
        assert.equal(text, CATALOGS[lang]?.[catalogKeyOf(key as StartupLine)], `${lang}.${key}`);
      }
    }
  });
});
