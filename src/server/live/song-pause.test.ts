import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RESUME_AFTER_SONG_MS, SongPause, type SongPauseTimers } from './song-pause.ts';
import type { SongPauseView } from './service.ts';

function make(enabled = true, resumeAfterMs: number | null = 3000) {
  const applied: SongPauseView[] = [];
  const pending: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const timers: SongPauseTimers = {
    set(fn, ms) {
      const t = { fn, ms, cleared: false };
      pending.push(t);
      return t;
    },
    clear(handle) {
      (handle as { cleared: boolean }).cleared = true;
    },
  };
  const setting = { enabled };
  const pause = new SongPause({ apply: (_church, view) => applied.push(view), enabled: () => setting.enabled, timers, ...(resumeAfterMs !== null ? { resumeAfterMs } : {}) });
  const fire = () => {
    for (const t of pending.splice(0)) if (!t.cleared) t.fn();
  };
  return { pause, applied, pending, fire, setting };
}

describe('SongPause', () => {
  it('resumes 1.5 s after the song is cleared by default', () => {
    assert.equal(RESUME_AFTER_SONG_MS, 1500);
    const { pause, pending } = make(true, null);
    pause.songOn('ch');
    pause.songOff('ch');
    assert.equal(pending[0]?.ms, 1500);
  });

  it('pauses when a song comes on and resumes only after the wait once it is cleared', () => {
    const { pause, applied, pending, fire } = make();
    pause.songOn('ch');
    pause.songOn('ch'); // the next section: nothing new
    assert.deepEqual(applied, [{ song: true, paused: true }]);

    pause.songOff('ch');
    assert.equal(applied.length, 1, 'still paused during the wait');
    assert.equal(pending[0]?.ms, 3000);
    fire();
    assert.deepEqual(applied.at(-1), { song: false, paused: false });
  });

  it('stays paused when the next song comes on during the wait', () => {
    const { pause, applied, fire } = make();
    pause.songOn('ch');
    pause.songOff('ch');
    pause.songOn('ch');
    fire();
    assert.deepEqual(applied, [{ song: true, paused: true }]);
    assert.deepEqual(pause.view('ch'), { song: true, paused: true });
  });

  it('lets the operator resume or pause for the rest of the song, and forgets that when the song ends', () => {
    const { pause, applied, fire } = make();
    pause.songOn('ch');
    assert.deepEqual(pause.resume('ch'), { song: true, paused: false });
    pause.songOn('ch');
    assert.deepEqual(applied.at(-1), { song: true, paused: false });
    assert.deepEqual(pause.pause('ch'), { song: true, paused: true });
    pause.songOff('ch');
    fire();
    pause.resume('ch'); // no song: nothing to override
    pause.songOn('ch');
    assert.deepEqual(applied.at(-1), { song: true, paused: true });
  });

  it('does not pause by itself when the church turned it off, but the operator still can', () => {
    const { pause, applied } = make(false);
    pause.songOn('ch');
    assert.deepEqual(applied.at(-1), { song: true, paused: false });
    pause.pause('ch');
    assert.deepEqual(applied.at(-1), { song: true, paused: true });

    const other = make(false);
    other.pause.songOn('ch');
    other.setting.enabled = true;
    other.pause.refresh('ch');
    assert.deepEqual(other.applied.at(-1), { song: true, paused: true });
  });
});
