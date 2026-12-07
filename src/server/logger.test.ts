import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger, formatLine } from './logger.ts';

const at = new Date('2026-01-02T03:04:05.000Z');

describe('formatLine', () => {
  it('emits a JSON object with level, time and msg', () => {
    const obj = JSON.parse(formatLine('info', 'hello', { a: 1 }, at)) as Record<string, unknown>;
    assert.equal(obj['level'], 'info');
    assert.equal(obj['msg'], 'hello');
    assert.equal(obj['time'], '2026-01-02T03:04:05.000Z');
    assert.equal(obj['a'], 1);
  });

  it('redacts sensitive keys at any depth', () => {
    const obj = JSON.parse(formatLine('info', 'm', { password: 'p', nested: { token: 't', ok: 1 } }, at)) as Record<string, unknown>;
    assert.equal(obj['password'], '[redacted]');
    assert.deepEqual(obj['nested'], { token: '[redacted]', ok: 1 });
  });
});

describe('createLogger', () => {
  it('respects the level threshold', () => {
    const lines: string[] = [];
    const log = createLogger({ level: 'warn', write: (l) => lines.push(l), now: () => at });
    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');
    assert.equal(lines.length, 2);
  });

  it('child loggers carry bindings', () => {
    const lines: string[] = [];
    const log = createLogger({ level: 'info', write: (l) => lines.push(l), now: () => at }).child({ churchId: 'ch_1' });
    log.info('x', { extra: true });
    const obj = JSON.parse(lines[0] ?? '{}') as Record<string, unknown>;
    assert.equal(obj['churchId'], 'ch_1');
    assert.equal(obj['extra'], true);
  });

  it('is silent at level silent', () => {
    const lines: string[] = [];
    const log = createLogger({ level: 'silent', write: (l) => lines.push(l) });
    log.error('nope');
    assert.equal(lines.length, 0);
  });
});
