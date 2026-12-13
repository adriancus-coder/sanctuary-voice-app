'use strict';
// SV-ECHO-GUARD — unit tests for lib/echo-guard.js.
const assert = require('assert');
const { createEchoGuard } = require('../lib/echo-guard');

const g = createEchoGuard({ windowMs: 60000 });
const t0 = 1000000;
g.remember('e1', 'Dumnezeu ne iubește pe toți și ne cheamă la El.', t0);
g.remember('e1', 'God loves us all and calls us to Him.', t0);

// The read-aloud voice, re-recognised (punctuation/diacritics differ).
assert.strictEqual(g.isEcho('e1', 'dumnezeu ne iubeste pe toti si ne cheama la el', t0 + 5000), true);
// A partial echo with a couple of extra words still counts.
assert.strictEqual(g.isEcho('e1', 'Dumnezeu ne iubește pe toți și ne cheamă la El acum', t0 + 5000), true);
// New sermon text is not an echo.
assert.strictEqual(g.isEcho('e1', 'Astăzi citim din Evanghelia după Ioan capitolul trei', t0 + 5000), false);
// Short phrases (Amin, Aleluia) are never dropped.
assert.strictEqual(g.isEcho('e1', 'ne iubește', t0 + 5000), false);
// Other events are independent.
assert.strictEqual(g.isEcho('e2', 'Dumnezeu ne iubește pe toți și ne cheamă la El.', t0 + 5000), false);
// Memory expires after the window, so a real repetition later goes through.
assert.strictEqual(g.isEcho('e1', 'Dumnezeu ne iubește pe toți și ne cheamă la El.', t0 + 61000), false);
// clear() forgets the event.
g.remember('e1', 'Dumnezeu ne iubește pe toți și ne cheamă la El.', t0 + 62000);
g.clear('e1');
assert.strictEqual(g.isEcho('e1', 'Dumnezeu ne iubește pe toți și ne cheamă la El.', t0 + 63000), false);

console.log('test-echo-guard: ok');
