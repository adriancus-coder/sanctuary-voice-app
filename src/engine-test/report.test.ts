import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockEngine } from './mock-engine.ts';
import { FakeClock } from './fake-clock.ts';
import { renderMetricsTable, renderSupportTable, table } from './report.ts';
import { computeMetrics } from './metrics.ts';
import { SessionRecorder } from './recorder.ts';

test('table escapes pipes', () => {
  const t = table(['a', 'b'], [['x|y', 'z']]);
  assert.equal(t, '| a | b |\n| --- | --- |\n| x\\|y | z |');
});

test('renderSupportTable marks support per engine', () => {
  const engine = new MockEngine({ clock: new FakeClock() });
  const t = renderSupportTable([engine.support(['en'], ['ro'])], ['en'], ['ro']);
  assert.match(t, /\| en \| ✅ \| ✅ \|/);
  assert.match(t, /\| ro \| ✅ \| ✅ \|/);
  assert.match(t, /Source auto-detected \| ✅/);
});

test('renderMetricsTable renders n/a for sessions with no output', () => {
  const recorder = new SessionRecorder(16_000, () => 0);
  const metrics = computeMetrics([], [], 1000);
  const t = renderMetricsTable([{ engineId: 'mock', target: 'en', recorder, metrics, cost: { usdPerHour: 1.5, lines: [] }, sourceSpeech: [] }]);
  assert.match(t, /\| mock \| en \| n\/a \| n\/a \| n\/a \| n\/a \| 0 \/ 0 \| n\/a \|/);
  assert.match(t, /\$1\.50/);
});
