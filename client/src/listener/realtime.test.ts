import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { RealtimeClient } from './realtime.ts';

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('RealtimeClient', () => {
  it('drops a socket that stops answering pings and connects again', async () => {
    // A server that accepts the connection and then never answers: a half-open socket.
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(server, 'listening');
    let connections = 0;
    server.on('connection', () => {
      connections += 1;
    });
    const port = (server.address() as AddressInfo).port;
    (globalThis as { location?: { href: string } }).location = { href: `http://127.0.0.1:${String(port)}/` };

    const changes: boolean[] = [];
    const client = new RealtimeClient('/ws', { onMessage: () => undefined, onConnectedChange: (c) => changes.push(c) }, { pongTimeoutMs: 200 });
    client.start();
    await waitFor(() => changes.includes(true));
    await waitFor(() => changes.includes(false)); // no pong → treated as lost
    await waitFor(() => connections >= 2); // and reconnected (first retry after 1 s)
    client.close();
    for (const ws of server.clients) ws.terminate();
    server.close();
  });

  it('keeps a socket that answers', async () => {
    const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(server, 'listening');
    server.on('connection', (ws) => {
      ws.on('message', (raw) => {
        const m = JSON.parse((raw as Buffer).toString('utf8')) as { t: string; c: number };
        if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', c: m.c, s: Date.now() }));
      });
    });
    const port = (server.address() as AddressInfo).port;
    (globalThis as { location?: { href: string } }).location = { href: `http://127.0.0.1:${String(port)}/` };

    const changes: boolean[] = [];
    const client = new RealtimeClient('/ws', { onMessage: () => undefined, onConnectedChange: (c) => changes.push(c) }, { pongTimeoutMs: 300 });
    client.start();
    await waitFor(() => changes.includes(true));
    await new Promise((r) => setTimeout(r, 2000)); // past the early pings and several timeouts
    assert.deepEqual(changes, [true]);
    assert.ok(client.serverNow() !== null);
    client.close();
    for (const ws of server.clients) ws.terminate();
    server.close();
  });
});
