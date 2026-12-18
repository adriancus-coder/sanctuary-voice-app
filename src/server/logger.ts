/**
 * A tiny structured logger. One JSON object per line on stdout, with a level,
 * a timestamp, a message and arbitrary fields. Child loggers carry bindings
 * (a request id, a church id) so every line in a request is correlated.
 *
 * It is deliberately dependency-free and synchronous: the volume here is low
 * (one service, state and text over the realtime channel, not per-audio-frame),
 * and a predictable, greppable line format is worth more than throughput. The
 * formatting is a pure function so it can be unit tested.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
  /**
   * Writes one already formatted line as it is, at the info level (no JSON, no
   * bindings): for lines meant to be searched for by their own words in the
   * hosting logs, such as `live_event church=… kind=…` (live/event-log.ts).
   */
  line(text: string): void;
  /** Returns a new logger that merges `bindings` into every line. */
  child(bindings: LogFields): Logger;
}

/** Keys whose values are replaced with "[redacted]" wherever they appear. */
const REDACT = new Set(['password', 'secret', 'token', 'apikey', 'api_key', 'authorization', 'cookie', 'challenge']);

function redact(value: unknown, seen = new WeakSet<object>()): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((v) => redact(v, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = REDACT.has(k.toLowerCase()) ? '[redacted]' : redact(v, seen);
  }
  return out;
}

/** Builds the JSON line for a log record. Exported for tests. */
export function formatLine(level: LogLevel, msg: string, fields: LogFields, now: Date): string {
  const record: LogFields = { level, time: now.toISOString(), msg, ...(redact(fields) as LogFields) };
  return JSON.stringify(record);
}

export interface LoggerOptions {
  readonly level?: LogLevel;
  readonly bindings?: LogFields;
  /** Sink for finished lines; defaults to stdout. Overridden in tests. */
  readonly write?: (line: string) => void;
  readonly now?: () => Date;
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  const bindings = options.bindings ?? {};
  const write = options.write ?? ((line: string) => process.stdout.write(line + '\n'));
  const now = options.now ?? (() => new Date());

  const log = (at: LogLevel, msg: string, fields?: LogFields): void => {
    if (RANK[at] < RANK[level]) return;
    write(formatLine(at, msg, { ...bindings, ...fields }, now()));
  };

  return {
    debug: (msg, fields) => {
      log('debug', msg, fields);
    },
    info: (msg, fields) => {
      log('info', msg, fields);
    },
    warn: (msg, fields) => {
      log('warn', msg, fields);
    },
    error: (msg, fields) => {
      log('error', msg, fields);
    },
    line: (text) => {
      if (RANK.info < RANK[level]) return;
      write(text);
    },
    child: (extra) => createLogger({ level, bindings: { ...bindings, ...extra }, write, now }),
  };
}
