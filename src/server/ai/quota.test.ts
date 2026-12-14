import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MeteredTranslator, QuotaSpentError, TextQuota, TextUsageStore, nextQuotaReset, quotaDay, rateLimitOf } from './quota.ts';
import { MockTextTranslator, type TranslateRequest } from './text.ts';
import { createLogger } from '../logger.ts';
import { openDatabase } from '../db/db.ts';

/** What the SDK throws for a 429 (an APIError: status, message, body). */
function apiError(message: string, body: unknown = null): Error {
  const err = new Error(`429 ${message}`) as Error & { status: number; body: string };
  err.name = 'RateLimitError';
  err.status = 429;
  err.body = body === null ? '' : JSON.stringify(body);
  return err;
}

const DAILY = apiError('You exceeded your current quota. Quota exceeded for metric: generativelanguage.googleapis.com/generate_requests_per_model_per_day, limit: 500 requests per day on Free Tier. Please retry in 12h40m.');
const SHORT = apiError('Resource has been exhausted (e.g. check quota).', { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '2s' }] } });

class ScriptedTranslator extends MockTextTranslator {
  readonly script: (Error | null)[];
  constructor(script: (Error | null)[]) {
    super();
    this.script = script;
  }
  override translate(request: TranslateRequest): Promise<Record<string, string>> {
    const next = this.script.shift();
    if (next) {
      this.calls.push(request);
      return Promise.reject(next);
    }
    return super.translate(request);
  }
}

const request: TranslateRequest = { text: 'Refren', targets: ['en'], kind: 'title' };

describe('rateLimitOf', () => {
  it('tells a spent daily quota from a short rate limit', () => {
    assert.deepEqual(rateLimitOf(DAILY), { kind: 'daily', retryAfterMs: (12 * 60 + 40) * 60_000 });
    assert.deepEqual(rateLimitOf(SHORT), { kind: 'short', retryAfterMs: 2000 });
    // A wait of minutes or hours is not short, whatever the limit is called.
    assert.equal(rateLimitOf(apiError('Please retry in 45540.5s.'))?.kind, 'daily');
    assert.equal(rateLimitOf(apiError('', { error: { details: [{ retryDelay: '90s' }] } }))?.kind, 'daily');
    assert.equal(rateLimitOf(apiError('Requests per day exhausted'))?.retryAfterMs, null);
    assert.equal(rateLimitOf(new Error('503 UNAVAILABLE')), null);
  });

  it('knows when Google resets daily quotas (midnight Pacific time)', () => {
    // 19:19 UTC on 14 December is 11:19 in California (PST, UTC-8): the reset is at 08:00 UTC the next day.
    const at = Date.parse('2026-12-14T19:19:00Z');
    assert.equal(quotaDay(at), '2026-12-14');
    assert.equal(new Date(nextQuotaReset(at)).toISOString(), '2026-12-15T08:00:00.000Z');
    // Summer time (PDT, UTC-7).
    assert.equal(new Date(nextQuotaReset(Date.parse('2026-07-01T12:00:00Z'))).toISOString(), '2026-07-02T07:00:00.000Z');
    // Late evening in California is already the next day in UTC: still the same Pacific day.
    assert.equal(quotaDay(Date.parse('2026-12-15T07:30:00Z')), '2026-12-14');
  });
});

describe('MeteredTranslator', () => {
  function rig(script: (Error | null)[]) {
    let now = Date.parse('2026-12-14T19:19:00Z');
    const quota = new TextQuota(() => now);
    const usage = new TextUsageStore(openDatabase(':memory:'));
    const inner = new ScriptedTranslator(script);
    const slept: number[] = [];
    const metered = new MeteredTranslator({
      inner,
      quota,
      usage,
      log: createLogger({ level: 'silent' }),
      now: () => now,
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    });
    return { metered, quota, usage, inner, slept, advance: (ms: number) => (now += ms), day: () => quotaDay(now) };
  }

  it('a spent daily quota stops every request until the time Google gives', async () => {
    const r = rig([DAILY]);
    await assert.rejects(r.metered.translate(request), QuotaSpentError);
    assert.equal(r.inner.calls.length, 1);
    assert.equal(r.quota.spentUntil, Date.parse('2026-12-14T19:19:00Z') + (12 * 60 + 40) * 60_000);
    // Song, label, title: nothing reaches the model until then.
    for (let i = 0; i < 5; i++) await assert.rejects(r.metered.translate(request), QuotaSpentError);
    assert.equal(r.inner.calls.length, 1);
    assert.equal(r.metered.today(), 1, 'held-back requests are not counted');
    r.advance(12 * 3_600_000 + 39 * 60_000);
    await assert.rejects(r.metered.translate(request), QuotaSpentError);
    r.advance(60_000);
    assert.equal(r.quota.spentUntil, null);
    assert.deepEqual(await r.metered.translate(request), { en: '[en] Refren' });
    assert.equal(r.inner.calls.length, 2);
  });

  it('a short rate limit is tried again with backoff', async () => {
    const r = rig([SHORT, SHORT]);
    assert.deepEqual(await r.metered.translate(request), { en: '[en] Refren' });
    assert.equal(r.inner.calls.length, 3);
    assert.deepEqual(r.slept, [2000, 2000]);
    assert.equal(r.quota.open, true);
    assert.equal(r.metered.today(), 3, 'each attempt is a request');
  });

  it('gives up after a few short rate limits, without closing the gate', async () => {
    const r = rig([SHORT, SHORT, SHORT, SHORT]);
    await assert.rejects(r.metered.translate(request), /429/);
    assert.equal(r.inner.calls.length, 4);
    assert.equal(r.quota.open, true);
  });

  it('counts the requests of each Pacific day', async () => {
    const r = rig([]);
    await r.metered.translate(request);
    await r.metered.translateItems?.({ items: { s1: 'x' }, targets: ['en'], kind: 'song' });
    assert.equal(r.usage.count(r.day()), 2);
    r.advance(24 * 3_600_000);
    assert.equal(r.metered.today(), 0);
  });
});
