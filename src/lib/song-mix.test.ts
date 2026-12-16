import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_BALANCE, DUCK_DOWN_S, DUCK_UP_S, DUCKED_SHARE, ORIGINAL_OUT_S, SongMix, clampBalance, mixLevels, type GainParam } from './song-mix.ts';
import { SongReadings } from './song-reading.ts';

/** An AudioParam stand-in: keeps the automation and tells the value at any time, as Web Audio would. */
class FakeParam implements GainParam {
  value = 1;
  events: { kind: 'set' | 'ramp'; value: number; time: number }[] = [];
  cancelScheduledValues(time: number): void {
    this.events = this.events.filter((e) => e.time < time);
  }
  setValueAtTime(value: number, time: number): void {
    this.events.push({ kind: 'set', value, time });
  }
  linearRampToValueAtTime(value: number, time: number): void {
    this.events.push({ kind: 'ramp', value, time });
  }
  /** The value at time t, from the automation. */
  at(t: number): number {
    let value = this.value;
    let time = 0;
    for (const e of this.events) {
      if (e.time <= t) {
        value = e.value;
        time = e.time;
        continue;
      }
      if (e.kind === 'ramp') return value + ((e.value - value) * (t - time)) / (e.time - time);
      break;
    }
    return value;
  }
  /** Moves "now" on: the param's value is what the automation says it is then. */
  advance(t: number): void {
    this.value = this.at(t);
  }
}

function mix(balance = DEFAULT_BALANCE): { music: FakeParam; voice: FakeParam; m: SongMix; go: (t: number) => void } {
  const music = new FakeParam();
  const voice = new FakeParam();
  let now = 0;
  const m = new SongMix(music, voice, () => now, balance);
  return {
    music,
    voice,
    m,
    go: (t) => {
      now = t;
      music.advance(t);
      voice.advance(t);
    },
  };
}

const near = (a: number, b: number, what: string): void => {
  assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${String(a)} ≈ ${String(b)}`);
};

describe('song mix: ducking the original under the reading', () => {
  it('silent outside a song; in at the start; down to a quarter while the voice reads, in short ramps; back after', () => {
    const { music, m, go } = mix();
    near(music.value, 0, 'no original outside a song');
    m.setOriginal(true);
    go(1);
    near(music.value, 1, 'the original at its level once the song is on');

    // The reading starts at 1 s: down smoothly, not a jump, and there in 150 ms.
    m.setReading(true);
    near(music.at(1), 1, 'starts from where it is: no click');
    assert.ok(music.at(1 + DUCK_DOWN_S / 2) < 1 && music.at(1 + DUCK_DOWN_S / 2) > DUCKED_SHARE, 'half way down half way through');
    near(music.at(1 + DUCK_DOWN_S), DUCKED_SHARE, 'about 25 % while the voice reads');
    go(3);
    near(music.value, DUCKED_SHARE, 'held down while it reads');

    // The reading ends at 3 s: back up, a little slower.
    m.setReading(false);
    near(music.at(3), DUCKED_SHARE, 'starts from the ducked level');
    assert.ok(music.at(3 + DUCK_UP_S / 2) < 1, 'still coming back half way');
    near(music.at(3 + DUCK_UP_S), 1, 'back to its level');
    const ramps = music.events.filter((e) => e.kind === 'ramp').map((e) => e.time);
    assert.deepEqual(ramps.map((t) => Math.round(t * 1000)), [300, 1150, 3600], 'short fades: in 0.3 s, down in 0.15 s, back in 0.6 s');
  });

  it('a reading cut short half way down comes back from where it got to', () => {
    const { music, m, go } = mix();
    m.setOriginal(true);
    go(1);
    m.setReading(true);
    go(1 + DUCK_DOWN_S / 2);
    const midway = music.value;
    assert.ok(midway < 1 && midway > DUCKED_SHARE);
    m.setReading(false);
    near(music.at(1 + DUCK_DOWN_S / 2), midway, 'no jump at the turn');
    near(music.at(1 + DUCK_DOWN_S / 2 + DUCK_UP_S), 1, 'back up');
  });

  it('the song ends: out within a second, from wherever it is (also mid-reading)', () => {
    const { music, m, go } = mix();
    m.setOriginal(true);
    go(1);
    m.setReading(true);
    go(2);
    m.setOriginal(false);
    near(music.at(2), DUCKED_SHARE, 'from the ducked level');
    near(music.at(2 + ORIGINAL_OUT_S), 0, 'silent');
    near(music.at(2.999), 0, 'out within a second');
    // A reading after the song does not bring the original back.
    go(3);
    m.setReading(false);
    near(music.at(10), 0, 'stays out');
  });

  it('the reading alone (no original) changes nothing in the music', () => {
    const { music, m } = mix();
    m.setReading(true);
    m.setReading(false);
    assert.equal(music.events.length, 0);
    near(music.value, 0, 'silent');
  });

  it('the balance sets both levels, keeps both audible, and moves them without a jump', () => {
    assert.deepEqual(mixLevels(50), { music: 1, voice: 1, musicDucked: DUCKED_SHARE });
    const music = mixLevels(0);
    near(music.music, 1, 'all music: full music');
    near(music.voice, 0.2, 'the reading stays audible');
    const voice = mixLevels(100);
    near(voice.voice, 1, 'all voice: full voice');
    near(voice.music, 0.2, 'the music stays audible');
    near(voice.musicDucked, 0.2 * DUCKED_SHARE, 'ducked from its own level');
    assert.equal(clampBalance(140), 100);
    assert.equal(clampBalance(-3), 0);
    assert.equal(clampBalance('x'), DEFAULT_BALANCE);
    assert.equal(clampBalance(33.4), 33);

    const { music: m, voice: v, m: mx, go } = mix();
    mx.setOriginal(true);
    go(1);
    mx.setBalance(100);
    near(m.at(1), 1, 'from where it was');
    go(2);
    near(m.value, 0.2, 'music down to its new level');
    near(v.value, 1, 'voice at full');
    mx.setReading(true);
    go(3);
    near(m.value, 0.2 * DUCKED_SHARE, 'ducked from the new level');
  });
});

describe('song readings: each section once per song', () => {
  it('reads a new section once, not the chorus again, and starts over with the next song', () => {
    const r = new SongReadings();
    assert.equal(r.shouldRead('Ce mare ești Tu', 'verse1', true), true, 'first verse');
    assert.equal(r.shouldRead('Ce mare ești Tu', 'verse1', true), false, 'the same section sent again (its voice arrived late)');
    assert.equal(r.shouldRead('Ce mare ești Tu', 'chorus', true), true, 'the chorus, first time');
    assert.equal(r.shouldRead('Ce mare ești Tu', 'verse2', true), true);
    assert.equal(r.shouldRead('Ce mare ești Tu', 'chorus', true), false, 'the chorus again: not read');
    assert.equal(r.wasRead('chorus'), true, 'the lyrics card can offer to read it again');
    assert.equal(r.shouldRead('Isus e Domn', 'chorus', true), true, 'another song: read again');
    r.clear();
    assert.equal(r.shouldRead('Isus e Domn', 'chorus', true), true, 'cleared: starts over');
  });

  it('a section without its voice yet is not counted: it is read when the voice arrives', () => {
    const r = new SongReadings();
    assert.equal(r.shouldRead('S', 'v1', false), false);
    assert.equal(r.wasRead('v1'), false);
    assert.equal(r.shouldRead('S', 'v1', true), true);
  });
});
