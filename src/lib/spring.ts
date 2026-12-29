/**
 * The motion of things a finger can hold (the participant page's sheets): a
 * spring described the way Apple describes it, by damping ratio and response,
 * and the three small rules around a gesture: where a flick is heading, how an
 * edge gives way, and how fast the finger was moving. Pure numbers; the page
 * side is client/src/listener/BottomSheet.tsx.
 */

export interface Motion {
  /** Position, px. */
  readonly x: number;
  /** Velocity, px/s. */
  readonly v: number;
}

export interface SpringShape {
  /** 1 settles without passing the target; below 1 it passes it a little. */
  readonly damping: number;
  /** Roughly how quickly it gets there, in seconds. Not a duration. */
  readonly response: number;
}

/** Where the spring is `dt` seconds later. Exact, so a dropped frame changes nothing. Damping from above 0 to 1. */
export function springStep({ x, v }: Motion, target: number, dt: number, { damping, response }: SpringShape): Motion {
  const w = (2 * Math.PI) / response;
  const d = x - target;
  if (damping >= 1) {
    const c = v + w * d;
    const e = Math.exp(-w * dt);
    return { x: target + (d + c * dt) * e, v: (v - w * c * dt) * e };
  }
  const wd = w * Math.sqrt(1 - damping * damping);
  const a = damping * w;
  const b = (v + a * d) / wd;
  const e = Math.exp(-a * dt);
  const cos = Math.cos(wd * dt);
  const sin = Math.sin(wd * dt);
  return { x: target + e * (d * cos + b * sin), v: e * (v * cos - (a * b + wd * d) * sin) };
}

export function atRest({ x, v }: Motion, target: number): boolean {
  return Math.abs(x - target) < 0.5 && Math.abs(v) < 10;
}

/** Where something let go at `x` with velocity `v` would come to rest by itself. */
export function project({ x, v }: Motion, deceleration = 0.998): number {
  return x + ((v / 1000) * deceleration) / (1 - deceleration);
}

/** Past an edge the thing follows the finger less and less. */
export function rubberBand(overshoot: number, size: number, give = 0.55): number {
  return (overshoot * size * give) / (size + give * Math.abs(overshoot));
}

export interface Sample {
  readonly x: number;
  /** ms */
  readonly at: number;
}

/** The finger's velocity (px/s) over its last 100 ms; 0 if it was held still before letting go. */
export function velocityOf(samples: readonly Sample[], now: number): number {
  const recent = samples.filter((s) => now - s.at <= 100);
  const first = recent[0];
  const last = recent[recent.length - 1];
  if (first === undefined || last === undefined || last.at - first.at < 1) return 0;
  return ((last.x - first.x) / (last.at - first.at)) * 1000;
}
