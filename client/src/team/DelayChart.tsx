/**
 * One listener's delay over the service: total and delivery time in seconds
 * against clock time, on one axis. Guides mark where the delay starts to read
 * as high (5 s) and too high (9 s). The pointer or the arrow keys read out any
 * moment; the same values are in the table underneath.
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { DelaySample } from './api.ts';
import { t, secondsText, timeText } from './i18n.ts';

const HEIGHT = 200;
const M = { top: 14, right: 76, bottom: 26, left: 30 };
const MAX_POINTS = 240;
// Validated as a pair on white (colour-blind separation and contrast); neither is a status colour.
const TOTAL = '#3b5bdb';
const DELIVERY = '#b0408f';

interface Point {
  readonly atMs: number;
  readonly total: number | null;
  readonly delivery: number;
}

function thin(series: readonly DelaySample[]): Point[] {
  const step = Math.max(1, Math.ceil(series.length / MAX_POINTS));
  const out: Point[] = [];
  for (let i = 0; i < series.length; i += step) {
    const s = series[i];
    if (s) out.push({ atMs: s.atMs, total: s.translationMs !== null ? s.translationMs + s.deliveryMs : null, delivery: s.deliveryMs });
  }
  const last = series[series.length - 1];
  if (last && out[out.length - 1]?.atMs !== last.atMs) {
    out.push({ atMs: last.atMs, total: last.translationMs !== null ? last.translationMs + last.deliveryMs : null, delivery: last.deliveryMs });
  }
  return out;
}

export function DelayChart({ series }: { series: readonly DelaySample[] }): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(560);
  const [at, setAt] = useState<number | null>(null);
  const drawn = series.length > 0;

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) setWidth(Math.max(260, Math.round(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
    // The plot only exists once there is something to draw.
  }, [drawn]);

  const points = thin(series);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return <p class="tm-muted">{t('delay.chartEmpty')}</p>;

  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const span = Math.max(1, last.atMs - first.atMs);
  const peak = points.reduce((m, p) => Math.max(m, p.total ?? 0, p.delivery), 0);
  const yMax = Math.max(6, Math.ceil(peak / 1000 + 0.5));
  const tickStep = yMax <= 8 ? 2 : yMax <= 16 ? 4 : Math.ceil(yMax / 4);
  const ticks: number[] = [];
  for (let v = 0; v <= yMax; v += tickStep) ticks.push(v);
  const x = (ms: number): number => M.left + (points.length === 1 ? plotW / 2 : ((ms - first.atMs) / span) * plotW);
  const y = (ms: number): number => M.top + plotH - (ms / 1000 / yMax) * plotH;

  const path = (value: (p: Point) => number | null): string => {
    let d = '';
    let pen = false;
    for (const p of points) {
      const v = value(p);
      if (v === null) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${x(p.atMs).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    }
    return d;
  };

  // End labels: keep the two names apart when the lines finish close together.
  const lastTotal = [...points].reverse().find((p) => p.total !== null);
  let totalLabelY = lastTotal?.total != null ? y(lastTotal.total) : null;
  let deliveryLabelY = y(last.delivery);
  if (totalLabelY !== null && Math.abs(totalLabelY - deliveryLabelY) < 14) {
    const mid = (totalLabelY + deliveryLabelY) / 2;
    totalLabelY = mid - 7;
    deliveryLabelY = mid + 7;
  }

  const nearest = (clientX: number): number => {
    const rect = box.current?.getBoundingClientRect();
    const px = clientX - (rect?.left ?? 0);
    let best = 0;
    let bestGap = Infinity;
    points.forEach((p, i) => {
      const gap = Math.abs(x(p.atMs) - px);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    });
    return best;
  };
  const shown = at !== null ? points[Math.min(at, points.length - 1)] : undefined;
  const guides = [
    { ms: 5000, label: t('delay.limitWarn') },
    { ms: 9000, label: t('delay.limitBad') },
  ].filter((g) => g.ms / 1000 <= yMax);

  return (
    <div class="tm-chart">
      <ul class="tm-chart__legend">
        <li>
          <span class="tm-chart__key" style={{ background: TOTAL }} />
          {t('delay.series.total')}
        </li>
        <li>
          <span class="tm-chart__key" style={{ background: DELIVERY }} />
          {t('delay.series.delivery')}
        </li>
      </ul>
      <div
        class="tm-chart__plot"
        ref={box}
        tabIndex={0}
        role="group"
        aria-label={t('delay.overService')}
        onPointerMove={(e) => {
          setAt(nearest(e.clientX));
        }}
        onPointerLeave={() => {
          setAt(null);
        }}
        onBlur={() => {
          setAt(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
          e.preventDefault();
          const from = at ?? points.length - 1;
          setAt(Math.max(0, Math.min(points.length - 1, from + (e.key === 'ArrowRight' ? 1 : -1))));
        }}
      >
        <svg width={width} height={HEIGHT} viewBox={`0 0 ${String(width)} ${String(HEIGHT)}`} aria-hidden="true">
          {ticks.map((v) => (
            <g key={v}>
              <line class="tm-chart__grid" x1={M.left} x2={M.left + plotW} y1={y(v * 1000)} y2={y(v * 1000)} />
              <text class="tm-chart__tick" x={M.left - 8} y={y(v * 1000)} text-anchor="end" dominant-baseline="middle">
                {v}
              </text>
            </g>
          ))}
          {guides.map((g) => (
            <g key={g.ms}>
              <line class="tm-chart__guide" x1={M.left} x2={M.left + plotW} y1={y(g.ms)} y2={y(g.ms)} />
              <text class="tm-chart__tick" x={M.left + 4} y={y(g.ms) - 5}>
                {g.label}
              </text>
            </g>
          ))}
          <text class="tm-chart__tick" x={M.left} y={HEIGHT - 6}>
            {timeText(first.atMs)}
          </text>
          {points.length > 1 ? (
            <text class="tm-chart__tick" x={M.left + plotW} y={HEIGHT - 6} text-anchor="end">
              {timeText(last.atMs)}
            </text>
          ) : null}
          <path class="tm-chart__line" d={path((p) => p.delivery)} stroke={DELIVERY} />
          <path class="tm-chart__line" d={path((p) => p.total)} stroke={TOTAL} />
          {points.length === 1 ? (
            <>
              <circle class="tm-chart__dot" cx={x(first.atMs)} cy={y(first.delivery)} r={4} fill={DELIVERY} />
              {first.total !== null ? <circle class="tm-chart__dot" cx={x(first.atMs)} cy={y(first.total)} r={4} fill={TOTAL} /> : null}
            </>
          ) : null}
          {totalLabelY !== null ? (
            <text class="tm-chart__name" x={M.left + plotW + 8} y={totalLabelY} dominant-baseline="middle">
              {t('delay.series.total')}
            </text>
          ) : null}
          <text class="tm-chart__name" x={M.left + plotW + 8} y={deliveryLabelY} dominant-baseline="middle">
            {t('delay.series.delivery')}
          </text>
          {shown ? (
            <g>
              <line class="tm-chart__cross" x1={x(shown.atMs)} x2={x(shown.atMs)} y1={M.top} y2={M.top + plotH} />
              <circle class="tm-chart__dot" cx={x(shown.atMs)} cy={y(shown.delivery)} r={4} fill={DELIVERY} />
              {shown.total !== null ? <circle class="tm-chart__dot" cx={x(shown.atMs)} cy={y(shown.total)} r={4} fill={TOTAL} /> : null}
            </g>
          ) : null}
        </svg>
        {shown ? (
          <div class="tm-chart__tip" style={x(shown.atMs) > width / 2 ? { right: `${String(width - x(shown.atMs) + 10)}px` } : { left: `${String(x(shown.atMs) + 10)}px` }} aria-live="polite">
            <p class="tm-chart__tiptime">{timeText(shown.atMs)}</p>
            <p>
              <span class="tm-chart__key" style={{ background: TOTAL }} />
              <strong>{shown.total !== null ? t('delay.seconds', { seconds: secondsText(shown.total) }) : t('delay.unknown')}</strong> {t('delay.series.total')}
            </p>
            <p>
              <span class="tm-chart__key" style={{ background: DELIVERY }} />
              <strong>{t('delay.seconds', { seconds: secondsText(shown.delivery) })}</strong> {t('delay.series.delivery')}
            </p>
          </div>
        ) : null}
      </div>
      <details class="tm-chart__table">
        <summary>{t('delay.values')}</summary>
        <table class="tm-table tm-table--plain">
          <thead>
            <tr>
              <th scope="col">{t('delay.time')}</th>
              <th scope="col">{t('delay.series.total')}</th>
              <th scope="col">{t('delay.series.delivery')}</th>
            </tr>
          </thead>
          <tbody>
            {points
              .slice(-30)
              .reverse()
              .map((p) => (
                <tr key={p.atMs}>
                  <td>{timeText(p.atMs)}</td>
                  <td>{p.total !== null ? t('delay.seconds', { seconds: secondsText(p.total) }) : t('delay.unknown')}</td>
                  <td>{t('delay.seconds', { seconds: secondsText(p.delivery) })}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
