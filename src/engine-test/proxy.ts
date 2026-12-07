/**
 * Outbound HTTPS in this (and any proxied) environment leaves through an egress
 * proxy named by HTTPS_PROXY: the client opens a CONNECT tunnel to it and TLS is
 * re-terminated there with a CA trusted via NODE_EXTRA_CA_CERTS. The engines'
 * WebSocket clients do not read HTTPS_PROXY themselves, so each engine is pointed
 * at the proxy explicitly:
 *
 *   - Azure via `SpeechConfig.setProxy(host, port)`, which makes the Speech SDK
 *     route its WebSocket through its own bundled proxy agent;
 *   - Gemini by routing Node's global https/http agent through an
 *     `HttpsProxyAgent` — the `@google/genai` SDK creates its `ws` socket with
 *     `new WebSocket(url, { headers })` and no `agent`, so it falls back to the
 *     global agent.
 *
 * TLS verification is never disabled here. When no HTTPS_PROXY is set every
 * function below is a no-op and the engines connect directly.
 */
import http from 'node:http';
import https from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { optionalEnv, type Env } from '../lib/env.ts';

/** The configured outbound proxy URL, or undefined when none is set. */
export function proxyUrl(env: Env = process.env): string | undefined {
  return optionalEnv('HTTPS_PROXY', env) ?? optionalEnv('https_proxy', env);
}

/** Host and port of the configured proxy, for SDKs that take them separately. */
export function proxyHostPort(env: Env = process.env): { host: string; port: number } | undefined {
  const url = proxyUrl(env);
  if (url === undefined) return undefined;
  const parsed = new URL(url);
  const port = parsed.port.length > 0 ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80;
  return { host: parsed.hostname, port };
}

let installed = false;

/**
 * Routes Node's default https/http agents through the proxy, so the `ws` client
 * the Gemini SDK creates without an agent option tunnels through it too.
 * Idempotent. Returns the proxy URL it installed, or undefined when none is set.
 */
export function routeGlobalAgentThroughProxy(env: Env = process.env): string | undefined {
  const url = proxyUrl(env);
  if (url === undefined) return undefined;
  if (!installed) {
    const agent = new HttpsProxyAgent(url);
    // An HttpsProxyAgent is an http.Agent that CONNECT-tunnels to the proxy; it
    // is installed as the default agent for both protocols. The https.globalAgent
    // slot is typed for an https.Agent instance, which this deliberately is not.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
    https.globalAgent = agent;
    http.globalAgent = agent;
    installed = true;
  }
  return url;
}
