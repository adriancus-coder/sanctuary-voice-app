import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ROOM_COMMAND_MAX_WAIT_MS, roomCommandWait } from './room-command.ts';

describe('roomCommandWait', () => {
  it('acts at once without a wait, or with a wrong one', () => {
    assert.equal(roomCommandWait({}), 0);
    assert.equal(roomCommandWait({ delayMs: -5 }), 0);
    assert.equal(roomCommandWait({ delayMs: 'soon' }), 0);
    assert.equal(roomCommandWait({ delayMs: Number.NaN }), 0);
  });

  it('waits what the server says, never longer than the cap', () => {
    assert.equal(roomCommandWait({ delayMs: 1234.7 }), 1234);
    assert.equal(roomCommandWait({ delayMs: 999_999 }), ROOM_COMMAND_MAX_WAIT_MS);
  });
});
