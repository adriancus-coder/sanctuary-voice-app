/**
 * LIVE-STATUS: the live event log: the exact log line, nothing secret in it,
 * the last 500 per church, the 7-day clean-up, newest first, and the plain
 * codes the operator's card words.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../db/db.ts';
import { migrate } from '../db/migrations.ts';
import { createLogger } from '../logger.ts';
import { ChurchStore } from '../churches/churches.ts';
import { KEEP_EVENTS, KEEP_MS, LiveEventLog, cleanDetail, closeCodeOf, engineErrorCode, formatLiveEventLine } from './event-log.ts';

function setup(startMs = Date.UTC(2026, 11, 18, 9, 31, 2)) {
  const db = openDatabase(':memory:');
  migrate(db);
  const churches = new ChurchStore(db);
  const church = churches.create({ name: 'Maranata Stavanger', slug: 'maranata' });
  const lines: string[] = [];
  let now = startMs;
  const log = createLogger({ level: 'info', write: (l) => lines.push(l) });
  const events = new LiveEventLog({ db, log, slugOf: (id) => churches.getById(id)?.slug, now: () => now });
  return {
    db,
    church,
    lines,
    events,
    advance: (ms: number) => {
      now += ms;
    },
    at: () => now,
  };
}

describe('LIVE-STATUS event log line', () => {
  it('is live_event church=<slug> lang=<x> kind=<...> code=<...> detail=<...>', () => {
    assert.equal(formatLiveEventLine({ church: 'maranata', lang: 'en', kind: 'engine_drop', code: 1011, detail: 'closed by server (1011 internal error)' }), 'live_event church=maranata lang=en kind=engine_drop code=1011 detail="closed by server (1011 internal error)"');
    assert.equal(formatLiveEventLine({ church: 'maranata', kind: 'service_start' }), 'live_event church=maranata lang=- kind=service_start code=- detail=-');
    // A quote or an equals sign inside a value is escaped, so the line stays one line with five fields.
    assert.equal(formatLiveEventLine({ church: 'x', kind: 'engine_error', detail: 'a "b" = c' }), 'live_event church=x lang=- kind=engine_error code=- detail="a \\"b\\" = c"');
  });

  it('is written by record() as one raw line, with the slug, not the id', () => {
    const { events, church, lines } = setup();
    events.record(church.id, { kind: 'engine_reconnect', lang: 'en', code: '1011', ms: 2000, detail: 'after 2.0 s' });
    assert.deepEqual(lines, ['live_event church=maranata lang=en kind=engine_reconnect code=1011 detail="after 2.0 s"']);
  });

  it('never carries a key, a token or a secret, and is cut to 160 characters', () => {
    assert.equal(cleanDetail('API key not valid: AIzaSyA1234567890abcdefghijklmnop'), 'API key not valid: [key]');
    assert.equal(cleanDetail('GET wss://x/ws?key=abc123&alt=1 failed'), 'GET wss://x/ws?key=[redacted]&alt=1 failed');
    assert.equal(cleanDetail('Authorization: Bearer abc.def.ghi'), 'Authorization: Bearer [token]');
    assert.equal(cleanDetail('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.sig'), 'token [token]');
    assert.equal(cleanDetail('line one\nline two'), 'line one line two');
    const long = cleanDetail('x'.repeat(400));
    assert.equal(long?.length, 160);
    const { events, church, lines, db } = setup();
    events.record(church.id, { kind: 'engine_error', code: 'invalid_key', detail: 'refused ?key=SECRET123 AIzaSyA1234567890abcdefghijklmnop' });
    assert.doesNotMatch(lines.join('\n'), /SECRET123|AIzaSy/);
    const row = db.prepare('SELECT detail FROM live_event').get() as { detail: string };
    assert.doesNotMatch(row.detail, /SECRET123|AIzaSy/);
  });
});

describe('LIVE-STATUS event store', () => {
  it('gives the newest first, at most the asked number', () => {
    const { events, church, advance } = setup();
    for (const kind of ['service_start', 'lang_start', 'engine_open', 'engine_drop', 'engine_reconnect'] as const) {
      events.record(church.id, { kind, lang: kind === 'service_start' ? null : 'en' });
      advance(1000);
    }
    const recent = events.recent(church.id, 3);
    assert.deepEqual(
      recent.map((e) => e.kind),
      ['engine_reconnect', 'engine_drop', 'engine_open'],
    );
    assert.ok((recent[0]?.atMs ?? 0) > (recent[1]?.atMs ?? 0));
  });

  it('keeps the last 500 per church', () => {
    const { events, church, db } = setup();
    for (let i = 0; i < KEEP_EVENTS + 25; i++) events.record(church.id, { kind: 'engine_drop', lang: 'en', code: String(i) });
    const count = (db.prepare('SELECT COUNT(*) AS n FROM live_event WHERE church_id = ?').get(church.id) as { n: number }).n;
    assert.equal(count, KEEP_EVENTS);
    // The oldest went, the newest stayed.
    assert.equal(events.recent(church.id, 1)[0]?.code, String(KEEP_EVENTS + 24));
    assert.equal(events.recent(church.id, KEEP_EVENTS).at(-1)?.code, '25');
  });

  it('cleans up what is older than 7 days, and shows nothing older', () => {
    const { events, church, advance, at } = setup();
    events.record(church.id, { kind: 'service_start' });
    advance(KEEP_MS - 60_000);
    events.record(church.id, { kind: 'service_stop', code: 'team' });
    advance(120_000); // the first is now just over 7 days old
    assert.deepEqual(
      events.recent(church.id).map((e) => e.kind),
      ['service_stop'],
    );
    assert.equal(events.sweep(at()), 1);
    assert.equal(events.sweep(at()), 0);
    assert.equal(events.recent(church.id).length, 1);
  });

  it('never throws for a church that is gone (the line is still written)', () => {
    const { events, lines } = setup();
    assert.doesNotThrow(() => {
      events.record('ch_gone', { kind: 'service_start' });
    });
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? '', /church=ch_gone kind=service_start|church=ch_gone lang=- kind=service_start/);
  });
});

describe('LIVE-STATUS engine error codes', () => {
  it('sorts failures into what the card words', () => {
    assert.equal(engineErrorCode('API key not valid. Please pass a valid API key.'), 'invalid_key');
    assert.equal(engineErrorCode('closed by server (1011 RESOURCE_EXHAUSTED: quota exceeded)', 1011), 'quota');
    assert.equal(engineErrorCode('got status: 429 Too Many Requests'), 'quota');
    assert.equal(engineErrorCode('The caller does not have permission (403)'), 'permission');
    assert.equal(engineErrorCode('did not open within 15s'), 'timeout');
    assert.equal(engineErrorCode('closed by server (1011 Internal error)', 1011), '1011');
    assert.equal(engineErrorCode('websocket error'), 'network');
    assert.equal(engineErrorCode('something odd'), 'unknown');
    assert.equal(closeCodeOf('closed by server (1007 invalid frame)'), 1007);
    assert.equal(closeCodeOf('Live connection closed before setup completed (code 1008): x'), 1008);
    assert.equal(closeCodeOf('no code here'), null);
  });

  it('LIVE-ERROR-REASON names the refusals Google sends while a session is opening', () => {
    const refused = (code: number, reason: string) => {
      const message = `Live connection closed before setup completed (code ${String(code)}): ${reason}`;
      return engineErrorCode(message, closeCodeOf(message));
    };
    // Cut at 123 bytes, before the word "billing".
    assert.equal(refused(1011, 'Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and bi'), 'credits');
    assert.equal(refused(1007, 'API key not valid. Please pass a valid API key.'), 'invalid_key');
    assert.equal(refused(1008, 'models/gemini-4-live-translate is not found for API version v1beta, or is not supported for bidiGenerateContent.'), 'model');
    assert.equal(refused(1008, 'Your project has been denied access. Please contact support.'), 'permission');
    assert.equal(refused(1011, 'The service is currently unavailable.'), 'unavailable');
    assert.equal(refused(1007, 'Request contains an invalid argument.'), '1007');
    assert.equal(engineErrorCode('LiveKit: engine: connection timeout'), 'livekit');
  });

  it('GEMINI-SAVE tells a refusal over billing from the ordinary rate limit', () => {
    for (const reason of [
      'Your prepayment credits are depleted. Please go to AI Studio',
      'Your project has exceeded its monthly spending cap.',
      'This API method requires billing to be enabled.',
      'Billing account is disabled.',
      'Insufficient credits.',
    ]) {
      assert.equal(engineErrorCode(reason), 'credits', reason);
    }
    assert.equal(engineErrorCode('You exceeded your current quota, please check your plan and billing details.'), 'quota', 'passes by itself: retried');
  });
});
