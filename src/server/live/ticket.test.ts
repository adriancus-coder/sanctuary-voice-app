import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { issueListenerTicket, verifyListenerTicket, LISTENER_TICKET_TTL_MS } from './ticket.ts';

const SECRET = 'a-test-secret-of-some-length';

describe('listener ticket', () => {
  it('is accepted for the church and device it was issued for', () => {
    const t = issueListenerTicket(SECRET, 'ch_1', 'ABCD', 1000);
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'ABCD', t, 2000), true);
  });

  it('is refused for another device, another church, another secret or when missing', () => {
    const t = issueListenerTicket(SECRET, 'ch_1', 'ABCD', 1000);
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'WXYZ', t, 2000), false);
    assert.equal(verifyListenerTicket(SECRET, 'ch_2', 'ABCD', t, 2000), false);
    assert.equal(verifyListenerTicket('another-secret-entirely', 'ch_1', 'ABCD', t, 2000), false);
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'ABCD', undefined, 2000), false);
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'ABCD', 'garbage', 2000), false);
  });

  it('expires, and its expiry cannot be changed', () => {
    const t = issueListenerTicket(SECRET, 'ch_1', 'ABCD', 0);
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'ABCD', t, LISTENER_TICKET_TTL_MS - 1), true);
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'ABCD', t, LISTENER_TICKET_TTL_MS + 1), false);
    const [, sig] = t.split('.');
    const forged = `${(LISTENER_TICKET_TTL_MS * 10).toString(36)}.${sig ?? ''}`;
    assert.equal(verifyListenerTicket(SECRET, 'ch_1', 'ABCD', forged, LISTENER_TICKET_TTL_MS + 1), false);
  });
});
