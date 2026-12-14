/**
 * The rules of the operator's sound processing: what can be set, the safe
 * defaults, how a saved choice is read back, and the noise gate's decision.
 * The audio graph that applies them lives in mic.ts; the controls in
 * MicProcessing.tsx.
 *
 * The defaults change nothing: with them the raw microphone is sent exactly as
 * before. Everything here is set per browser (this computer and its input), not
 * per church, because the right gain depends on the cable and the mixing desk.
 *
 * Two kinds of processing:
 * - the browser's own voice processing (noise suppression, voice isolation,
 *   echo cancellation, automatic gain): asked for when the microphone is
 *   captured, so changing it captures the microphone again (a short gap);
 * - our own chain (gain, high-pass filter, noise gate, compressor, limiter):
 *   Web Audio nodes, changed live without a gap.
 */

export type NoiseMode = 'off' | 'browser' | 'voice';
/** High-pass corner in Hz; 0 = off. */
export const HIGH_PASS_STEPS = [0, 80, 120, 200] as const;
export type HighPass = (typeof HIGH_PASS_STEPS)[number];
/** Noise gate threshold in dBFS; null = off. Lower = gentler (opens for quieter sound). */
export const GATE_STEPS = [null, -60, -50, -40] as const;
export type GateThreshold = (typeof GATE_STEPS)[number];

export const GAIN_MIN_DB = -12;
export const GAIN_MAX_DB = 24;
export const GAIN_STEP_DB = 3;

export interface MicProcessing {
  readonly noise: NoiseMode;
  readonly echo: boolean;
  readonly autoGain: boolean;
  readonly gainDb: number;
  readonly highPass: HighPass;
  readonly gate: GateThreshold;
  readonly compressor: boolean;
  readonly limiter: boolean;
}

/** Nothing changed: the raw feed, as sent before this existed. */
export const DEFAULT_PROCESSING: MicProcessing = {
  noise: 'off',
  echo: false,
  autoGain: false,
  gainDb: 0,
  highPass: 0,
  gate: null,
  compressor: false,
  limiter: false,
};

/** A good starting point for a plain microphone in a hall (offered as one tap, never applied by itself). */
export const SPEECH_PRESET: MicProcessing = {
  ...DEFAULT_PROCESSING,
  noise: 'browser',
  highPass: 80,
  compressor: true,
  limiter: true,
};

export function clampGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  const stepped = Math.round(db / GAIN_STEP_DB) * GAIN_STEP_DB;
  return Math.max(GAIN_MIN_DB, Math.min(GAIN_MAX_DB, stepped));
}

export function stepGain(db: number, direction: 1 | -1): number {
  return clampGainDb(clampGainDb(db) + direction * GAIN_STEP_DB);
}

export function gainOfDb(db: number): number {
  return 10 ** (clampGainDb(db) / 20);
}

/** Reads a saved choice; anything missing or odd falls back to the default for that field. */
export function parseProcessing(raw: string | null): MicProcessing {
  if (raw === null || raw === '') return DEFAULT_PROCESSING;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return DEFAULT_PROCESSING;
  }
  if (typeof data !== 'object' || data === null) return DEFAULT_PROCESSING;
  const d = data as Partial<Record<keyof MicProcessing, unknown>>;
  const bool = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);
  const def = DEFAULT_PROCESSING;
  return {
    noise: d.noise === 'browser' || d.noise === 'voice' || d.noise === 'off' ? d.noise : def.noise,
    echo: bool(d.echo, def.echo),
    autoGain: bool(d.autoGain, def.autoGain),
    gainDb: typeof d.gainDb === 'number' ? clampGainDb(d.gainDb) : def.gainDb,
    highPass: (HIGH_PASS_STEPS as readonly unknown[]).includes(d.highPass) ? (d.highPass as HighPass) : def.highPass,
    gate: (GATE_STEPS as readonly unknown[]).includes(d.gate) ? (d.gate as GateThreshold) : def.gate,
    compressor: bool(d.compressor, def.compressor),
    limiter: bool(d.limiter, def.limiter),
  };
}

export function isDefault(p: MicProcessing): boolean {
  return (Object.keys(DEFAULT_PROCESSING) as (keyof MicProcessing)[]).every((k) => p[k] === DEFAULT_PROCESSING[k]);
}

/** Our own chain is needed (otherwise the raw track is sent, as before). */
export function chainActive(p: MicProcessing): boolean {
  return p.gainDb !== 0 || p.highPass !== 0 || p.gate !== null || p.compressor || p.limiter;
}

/** Any boost above 0 dB brings the limiter in, so a loud moment cannot clip. */
export function limiterOn(p: MicProcessing): boolean {
  return p.limiter || p.gainDb > 0;
}

/** Strong voice isolation is offered only where the browser knows the constraint. */
export function effectiveNoise(p: MicProcessing, voiceIsolationSupported: boolean): NoiseMode {
  return p.noise === 'voice' && !voiceIsolationSupported ? 'browser' : p.noise;
}

/** The browser processing asked for at capture. */
export function captureConstraints(p: MicProcessing, voiceIsolationSupported: boolean): Record<string, boolean> {
  const noise = effectiveNoise(p, voiceIsolationSupported);
  return {
    echoCancellation: p.echo,
    noiseSuppression: noise !== 'off',
    autoGainControl: p.autoGain,
    ...(voiceIsolationSupported ? { voiceIsolation: noise === 'voice' } : {}),
  };
}

/** True when going from one choice to the other needs the microphone captured again. */
export function needsRecapture(a: MicProcessing, b: MicProcessing): boolean {
  return a.noise !== b.noise || a.echo !== b.echo || a.autoGain !== b.autoGain;
}

/** Gate: closed level (−30 dB, not silence, so a word that starts softly is still there). */
export const GATE_FLOOR = 0.03;
export const GATE_HYSTERESIS_DB = 6;
export const GATE_HOLD_MS = 400;

export interface GateState {
  open: boolean;
  belowMs: number;
}

/**
 * One step of the noise gate for a block of audio at `levelDb`. Opens at once
 * at the threshold; closes only after the level stayed `hysteresisDb` below it
 * for `holdMs`, so pauses between words do not chop the speech.
 *
 * Self-contained on purpose (no outside names): its source is also run inside
 * the audio worklet (mic.ts), where nothing else is in scope.
 */
export function gateStep(state: GateState, levelDb: number, blockMs: number, thresholdDb: number, hysteresisDb: number, holdMs: number): void {
  if (levelDb >= thresholdDb) {
    state.open = true;
    state.belowMs = 0;
    return;
  }
  if (!state.open) return;
  if (levelDb < thresholdDb - hysteresisDb) {
    state.belowMs += blockMs;
    if (state.belowMs >= holdMs) state.open = false;
  } else {
    state.belowMs = 0;
  }
}

/** −60 … 0 dBFS → 0 … 1, the same scale as the microphone meter. */
export function meterOfRms(rms: number): number {
  const db = rms > 0 ? 20 * Math.log10(rms) : -100;
  return Math.max(0, Math.min(1, (db + 60) / 60));
}
