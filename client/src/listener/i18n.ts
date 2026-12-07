/**
 * Rendering strings in the listener's chosen language. The server resolves the
 * whole bundle (English-filled, church overrides applied); the client only looks
 * keys up and fills placeholders. Everything a listener sees goes through `t`.
 */
import { signal } from '@preact/signals';
import type { Bundle } from './api.ts';

export const bundle = signal<Bundle | null>(null);

export function t(key: string, params?: Record<string, string | number>): string {
  const template = bundle.value?.strings[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    return value === undefined ? `{${name}}` : String(value);
  });
}
