import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proxyHostPort, proxyUrl, routeGlobalAgentThroughProxy } from './proxy.ts';

test('proxyUrl reads HTTPS_PROXY, then https_proxy', () => {
  assert.equal(proxyUrl({ HTTPS_PROXY: 'http://127.0.0.1:39331' }), 'http://127.0.0.1:39331');
  assert.equal(proxyUrl({ https_proxy: 'http://10.0.0.1:8080' }), 'http://10.0.0.1:8080');
  assert.equal(proxyUrl({ HTTPS_PROXY: '  ' }), undefined);
  assert.equal(proxyUrl({}), undefined);
});

test('proxyHostPort splits host and port, defaulting the port by scheme', () => {
  assert.deepEqual(proxyHostPort({ HTTPS_PROXY: 'http://127.0.0.1:39331' }), { host: '127.0.0.1', port: 39331 });
  assert.deepEqual(proxyHostPort({ HTTPS_PROXY: 'http://proxy.local' }), { host: 'proxy.local', port: 80 });
  assert.deepEqual(proxyHostPort({ HTTPS_PROXY: 'https://proxy.local' }), { host: 'proxy.local', port: 443 });
  assert.equal(proxyHostPort({}), undefined);
});

test('routeGlobalAgentThroughProxy is a no-op without a proxy', () => {
  assert.equal(routeGlobalAgentThroughProxy({}), undefined);
});
