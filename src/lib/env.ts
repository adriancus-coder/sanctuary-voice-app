/**
 * Small helpers for reading configuration from the process environment.
 * Keys are never read from files or hard-coded: environment only.
 */

export type Env = Readonly<Record<string, string | undefined>>;

/** Returns the trimmed value of `name`, or `undefined` when unset or blank. */
export function optionalEnv(name: string, env: Env = process.env): string | undefined {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const value = raw.trim();
  return value.length > 0 ? value : undefined;
}

/** Returns the first set variable among `names`, or `undefined`. */
export function firstEnv(names: readonly string[], env: Env = process.env): string | undefined {
  for (const name of names) {
    const value = optionalEnv(name, env);
    if (value !== undefined) return value;
  }
  return undefined;
}
