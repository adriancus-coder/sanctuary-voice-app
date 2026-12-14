/**
 * The deploy files stay true to the code: `.env.example` names every variable
 * the server reads, and `render.yaml` sets only variables the server knows,
 * keeps the database on the disk and carries no secret values.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ENV_KEYS } from './config.ts';

const read = (name: string): string => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

/** `- key: NAME` entries with the line that follows each (its value, generator or sync flag). */
function renderEnv(yaml: string): Map<string, string> {
  const entries = new Map<string, string>();
  const lines = yaml.split('\n');
  lines.forEach((line, i) => {
    const key = /^\s*- key:\s*(\S+)\s*$/.exec(line)?.[1];
    if (key !== undefined) entries.set(key, (lines[i + 1] ?? '').trim());
  });
  return entries;
}

describe('deploy files', () => {
  const example = read('.env.example');
  const yaml = read('render.yaml');
  const env = renderEnv(yaml);

  it('.env.example names every variable the server reads', () => {
    const named = new Set([...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));
    const missing = ENV_KEYS.filter((key) => !named.has(key));
    assert.deepEqual(missing, []);
  });

  it('render.yaml sets only variables the server knows (and the Node version)', () => {
    const unknown = [...env.keys()].filter((key) => key !== 'NODE_VERSION' && !ENV_KEYS.includes(key));
    assert.deepEqual(unknown, []);
    assert.equal(env.has('PORT'), false, 'Render provides PORT');
  });

  it('render.yaml carries no secret values', () => {
    for (const key of ['GOOGLE_API_KEY', 'LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET', 'RESEND_API_KEY']) {
      assert.equal(env.get(key), 'sync: false', key);
    }
    assert.equal(env.get('COOKIE_SECRET'), 'generateValue: true');
    assert.equal(env.has('GEMINI_API_KEY'), false);
  });

  it('render.yaml describes one service, production on `main`, with the database on its disk', () => {
    assert.equal([...yaml.matchAll(/^\s*- type:/gm)].length, 1);
    assert.match(yaml, /^\s*name: sanctuary-voice-next$/m);
    assert.match(yaml, /^\s*branch: main$/m);
    assert.match(yaml, /^\s*domains:\n\s*- sanctuaryvoice\.com$/m);
    assert.equal(env.get('PUBLIC_BASE_URL'), 'value: https://sanctuaryvoice.com');
    assert.match(yaml, /^\s*healthCheckPath: \/health$/m);
    const mount = /^\s*mountPath:\s*(\S+)$/m.exec(yaml)?.[1];
    assert.ok(mount);
    assert.ok(env.get('DATABASE_PATH')?.startsWith(`value: ${mount}/`));
    assert.equal(env.get('NODE_ENV'), 'value: production');
    // The web client is built with dev dependencies, which production installs skip.
    assert.match(yaml, /buildCommand: npm ci --include=dev && npm run build:client/);
  });

  it('pins a Node release that package.json accepts', () => {
    const pinned = env.get('NODE_VERSION')?.replace('value: ', '') ?? '';
    const pkg = JSON.parse(read('package.json')) as { engines: { node: string } };
    const wanted = Number(/^>=(\d+)$/.exec(pkg.engines.node)?.[1]);
    assert.ok(Number(pinned.split('.')[0]) >= wanted, `NODE_VERSION ${pinned} against engines ${pkg.engines.node}`);
  });
});
