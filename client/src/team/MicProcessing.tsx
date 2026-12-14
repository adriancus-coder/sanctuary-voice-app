/**
 * "Sound processing" on the Microphone card, folded away: gain, noise
 * reduction, low-cut filter, noise gate, compressor, limiter, echo and
 * automatic gain, with two meters (input and what is sent) so the operator sees
 * the effect. On the card (before Start and live) rather than in Settings,
 * because it belongs to this computer's input and is judged by ear and meter,
 * sometimes during the service. Saved in this browser only.
 */
import type { JSX } from 'preact';
import { Button, LevelMeter, Switch } from '../ui/index.ts';
import type { OperatorMic } from './mic.ts';
import {
  DEFAULT_PROCESSING,
  GAIN_MAX_DB,
  GAIN_MIN_DB,
  GATE_STEPS,
  HIGH_PASS_STEPS,
  SPEECH_PRESET,
  effectiveNoise,
  isDefault,
  stepGain,
  type GateThreshold,
  type HighPass,
  type MicProcessing as Processing,
  type NoiseMode,
} from './mic-processing.ts';
import { t } from './i18n.ts';

/** Shown from this much gain reduction on, so a light touch does not flicker the line. */
const LIMITING_SHOWN_FROM_DB = 1;

const GATE_LABEL: Record<string, string> = { '-60': 'proc.gate.light', '-50': 'proc.gate.medium', '-40': 'proc.gate.strong' };

function signed(db: number): string {
  return db > 0 ? `+${String(db)}` : db < 0 ? `−${String(-db)}` : '0';
}

export function MicProcessing({ mic }: { mic: OperatorMic }): JSX.Element {
  const p = mic.processing.value;
  const set = (patch: Partial<Processing>): void => {
    void mic.setProcessing({ ...p, ...patch });
  };
  const noise = effectiveNoise(p, mic.voiceIsolationSupported);
  const limiterForced = p.gainDb > 0;
  const limiting = mic.limitingDb.value;

  return (
    <details class="tm-proc">
      <summary>
        {t('proc.title')}
        {!isDefault(p) ? <span class="tm-proc__on">{t('proc.on')}</span> : null}
      </summary>
      <div class="tm-proc__body">
        <p class="tm-muted tm-small">{t('proc.intro')}</p>

        <p class="tm-select__label">{t('proc.input')}</p>
        <LevelMeter level={mic.inputLevel.value} label={t('proc.input')} segments={24} />
        <p class="tm-select__label">{t('proc.sent')}</p>
        <LevelMeter level={mic.level.value} label={t('proc.sent')} tone={mic.hasSignal.value ? 'ok' : 'accent'} segments={24} />
        {mic.processingWaiting.value ? <p class="tm-warning">{t('proc.waiting')}</p> : null}

        <p class="tm-select__label tm-gap-top">{t('proc.gain')}</p>
        <div class="tm-row" role="group" aria-label={t('proc.gain')}>
          <Button
            variant="outline"
            aria-label={t('proc.lower')}
            disabled={p.gainDb <= GAIN_MIN_DB}
            onClick={() => {
              set({ gainDb: stepGain(p.gainDb, -1) });
            }}
          >
            −
          </Button>
          <p class="tm-status" aria-live="polite">
            <strong>{t('proc.gainValue', { db: signed(p.gainDb) })}</strong>
          </p>
          <Button
            variant="outline"
            aria-label={t('proc.higher')}
            disabled={p.gainDb >= GAIN_MAX_DB}
            onClick={() => {
              set({ gainDb: stepGain(p.gainDb, 1) });
            }}
          >
            +
          </Button>
        </div>
        {limiting >= LIMITING_SHOWN_FROM_DB ? <p class="tm-muted tm-small">{t('proc.limiting', { db: Math.round(limiting) })}</p> : null}

        <label class="tm-select tm-gap-top">
          <span class="tm-select__label">{t('proc.noise')}</span>
          <select
            value={noise}
            onChange={(e) => {
              set({ noise: e.currentTarget.value as NoiseMode });
            }}
          >
            <option value="off">{t('proc.noise.off')}</option>
            <option value="browser">{t('proc.noise.browser')}</option>
            {mic.voiceIsolationSupported ? <option value="voice">{t('proc.noise.voice')}</option> : null}
          </select>
        </label>

        <label class="tm-select">
          <span class="tm-select__label">{t('proc.highPass')}</span>
          <select
            value={String(p.highPass)}
            onChange={(e) => {
              set({ highPass: Number(e.currentTarget.value) as HighPass });
            }}
          >
            {HIGH_PASS_STEPS.map((hz) => (
              <option key={hz} value={String(hz)}>
                {hz === 0 ? t('proc.highPass.off') : t('proc.highPass.hz', { hz })}
              </option>
            ))}
          </select>
        </label>

        <label class="tm-select">
          <span class="tm-select__label">{t('proc.gate')}</span>
          <select
            value={p.gate === null ? 'off' : String(p.gate)}
            onChange={(e) => {
              const v = e.currentTarget.value;
              set({ gate: v === 'off' ? null : (Number(v) as GateThreshold) });
            }}
          >
            {GATE_STEPS.map((db) => (
              <option key={String(db)} value={db === null ? 'off' : String(db)}>
                {db === null ? t('proc.gate.off') : t(GATE_LABEL[String(db)] ?? 'proc.gate.medium')}
              </option>
            ))}
          </select>
        </label>
        {p.gate !== null && mic.gateUnavailable.value ? <p class="tm-warning">{t('proc.gateUnavailable')}</p> : null}
        {p.gate !== null && !mic.gateUnavailable.value && mic.gateClosed.value ? <p class="tm-muted tm-small">{t('proc.gateClosed')}</p> : null}

        <div class="tm-proc__switches">
          <Switch
            checked={p.compressor}
            label={t('proc.compressor')}
            hint={t('proc.compressorHint')}
            onChange={(on) => {
              set({ compressor: on });
            }}
          />
          <Switch
            checked={p.limiter || limiterForced}
            disabled={limiterForced}
            label={t('proc.limiter')}
            hint={limiterForced ? t('proc.limiterAuto') : t('proc.limiterHint')}
            onChange={(on) => {
              set({ limiter: on });
            }}
          />
          <Switch
            checked={p.echo}
            label={t('proc.echo')}
            hint={t('proc.echoHint')}
            onChange={(on) => {
              set({ echo: on });
            }}
          />
          <Switch
            checked={p.autoGain}
            label={t('proc.autoGain')}
            hint={t('proc.autoGainHint')}
            onChange={(on) => {
              set({ autoGain: on });
            }}
          />
        </div>
        <p class="tm-muted tm-small">{t('proc.noiseNote')}</p>

        <div class="tm-row tm-gap-top">
          <Button
            variant="secondary"
            onClick={() => {
              void mic.setProcessing(SPEECH_PRESET);
            }}
          >
            {t('proc.preset')}
          </Button>
          <Button
            variant="ghost"
            disabled={isDefault(p)}
            onClick={() => {
              void mic.setProcessing(DEFAULT_PROCESSING);
            }}
          >
            {t('proc.reset')}
          </Button>
        </div>
        <p class="tm-muted tm-small">{t('proc.where')}</p>
      </div>
    </details>
  );
}
