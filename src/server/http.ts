/**
 * A minimal outbound JSON-over-HTTPS client that works both behind this cloud
 * environment's egress proxy (HTTPS_PROXY → CONNECT tunnel) and directly on
 * Render where no proxy is set. Node's global `fetch` (undici) ignores
 * http.globalAgent and the proxy env vars, so outbound calls that must traverse
 * the proxy go through here, which routes node:https through an HttpsProxyAgent
 * when HTTPS_PROXY is present. TLS verification is never disabled.
 */
import https from 'node:https';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { optionalEnv } from '../lib/env.ts';

function proxyUrl(): string | undefined {
  return optionalEnv('HTTPS_PROXY') ?? optionalEnv('https_proxy');
}

export interface JsonResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly body: unknown;
}

export async function postJson(
  url: string,
  payload: unknown,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<JsonResponse> {
  const target = new URL(url);
  const data = Buffer.from(JSON.stringify(payload));
  const proxy = proxyUrl();
  return new Promise<JsonResponse>((resolve, reject) => {
    const req = https.request(
      target,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': String(data.length), ...options.headers },
        ...(proxy ? { agent: new HttpsProxyAgent(proxy) } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body: unknown = text;
          try {
            body = text.length > 0 ? JSON.parse(text) : null;
          } catch {
            /* leave as text */
          }
          const status = res.statusCode ?? 0;
          resolve({ status, ok: status >= 200 && status < 300, body });
        });
      },
    );
    req.setTimeout(options.timeoutMs ?? 15_000, () => {
      req.destroy(new Error('request timed out'));
    });
    req.on('error', reject);
    req.end(data);
  });
}
