/**
 * Rendering strings in the listener's chosen language. The server resolves the
 * whole bundle (English-filled, church strings applied); the client only looks
 * keys up and fills placeholders. Everything a listener sees goes through `t`.
 *
 * English is compiled in, so before the first bundle arrives (or if it never
 * does) a label is English, never a raw key or an empty space.
 */
import { signal } from '@preact/signals';
import type { Bundle } from './api.ts';
import { en } from '../../../src/i18n/locales/en.ts';

export const bundle = signal<Bundle | null>(null);

export function t(key: string, params?: Record<string, string | number>): string {
  const template = bundle.value?.strings[key] ?? en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) => {
    const value = params[name];
    return value === undefined ? `{${name}}` : String(value);
  });
}
