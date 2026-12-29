/**
 * The sheet that rises from the bottom of the participant's phone ("Opțiuni",
 * "Am o problemă"). It moves on a spring and belongs to the finger: dragged by
 * its header it follows 1:1, a flick carries on at the finger's speed, letting
 * go early brings it back, and it can be caught at any moment, also while
 * opening or closing. It leaves the way it came. With reduced motion it is
 * simply there or not. On a wide screen it is a card in the middle that is not
 * dragged.
 */
import type { ComponentChildren, JSX, TargetedMouseEvent, TargetedPointerEvent } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { atRest, project, rubberBand, springStep, velocityOf, type Motion, type Sample, type SpringShape } from '../../../src/lib/spring.ts';
import { Icon } from '../ui/index.ts';
import { t } from './i18n.ts';

const SETTLE: SpringShape = { damping: 1, response: 0.35 };
/** Only after a flick, which brought momentum with it, may the sheet pass its place a little. */
const FLICKED: SpringShape = { damping: 0.8, response: 0.35 };
/** px/s from which letting go counts as a flick. */
const FLICK = 300;
/** The finger moves this far before a press on the header becomes a drag. */
const SLOP = 8;
/** The card on a wide screen only drifts by this much while it appears. */
const WIDE_TRAVEL = 24;

const matches = (query: string): boolean => window.matchMedia(query).matches;

export interface BottomSheetProps {
  readonly class?: string;
  readonly titleId: string;
  readonly title: string;
  /** Stands at the start of the header: a picture or the way back. */
  readonly start: JSX.Element;
  /** The sheet has left the screen. */
  readonly onClosed: () => void;
  /** A tap beside the sheet closes it. */
  readonly closeBeside?: boolean;
  /** Changes when the content becomes another page: the focus goes to the title again. */
  readonly pageKey?: string;
  readonly children: (close: () => void) => ComponentChildren;
}

export function BottomSheet({ class: className, titleId, title, start, onClosed, closeBeside, pageKey, children }: BottomSheetProps): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const closed = useRef(onClosed);
  closed.current = onClosed;
  /** Where the sheet is on screen now: 0 open, `travel()` gone. Every movement starts from here. */
  const now = useRef<Motion>({ x: 0, v: 0 });
  const frame = useRef(0);
  const leaving = useRef(false);
  /** On its way: it can be caught anywhere, not only by its header. */
  const moving = useRef(false);
  const drag = useRef<{ id: number; from: number; startX: number; moved: boolean; samples: Sample[] } | null>(null);
  /** A drag that ends over a button must not press it. */
  const swallowClick = useRef(false);

  const wide = (): boolean => matches('(min-width: 40rem)');
  const travel = (): number => (wide() ? WIDE_TRAVEL : (box.current?.offsetHeight ?? 0));

  function place(motion: Motion): void {
    now.current = motion;
    const shown = Math.max(0, Math.min(1, 1 - motion.x / Math.max(1, travel())));
    if (box.current) {
      box.current.style.transform = motion.x === 0 ? '' : `translateY(${motion.x.toFixed(2)}px)`;
      box.current.style.opacity = wide() ? shown.toFixed(3) : '';
    }
    if (scrim.current) scrim.current.style.opacity = shown.toFixed(3);
  }

  function stop(): void {
    cancelAnimationFrame(frame.current);
  }

  function setMoving(on: boolean): void {
    moving.current = on;
    box.current?.classList.toggle('is-moving', on);
  }

  function moveTo(open: boolean, shape: SpringShape = SETTLE): void {
    stop();
    leaving.current = !open;
    // On its way out the sheet no longer stands between the person and the screen under it.
    root.current?.classList.toggle('is-leaving', !open);
    setMoving(true);
    const finish = (): void => {
      setMoving(false);
      place({ x: open ? 0 : travel(), v: 0 });
      if (!open) closed.current();
    };
    if (matches('(prefers-reduced-motion: reduce)')) {
      finish();
      return;
    }
    let last = performance.now();
    const tick = (at: number): void => {
      const dt = Math.max(0, Math.min(0.064, (at - last) / 1000));
      last = at;
      const target = open ? 0 : travel();
      const next = springStep(now.current, target, dt, shape);
      if (open ? atRest(next, target) : next.x >= target - 1) {
        finish();
        return;
      }
      place(next);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }

  const close = (): void => {
    if (!leaving.current) moveTo(false);
  };

  useLayoutEffect(() => {
    place({ x: travel(), v: 0 });
    moveTo(true);
    return stop;
  }, []);

  // Focus goes to the title, and back to where the person was when the sheet is gone,
  // unless it has moved on meanwhile (another sheet opened from this one). Escape closes.
  useEffect(() => {
    const returnTo = document.activeElement;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const active = document.activeElement;
      const free = active === null || active === document.body || root.current?.contains(active) === true;
      if (free && returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    box.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [pageKey]);

  const hold = {
    onPointerDown: (e: TargetedPointerEvent<HTMLElement>): void => {
      swallowClick.current = false;
      if (drag.current !== null || !e.isPrimary || e.button !== 0 || wide()) return;
      const byHeader = e.target instanceof Element && e.target.closest('.lv-help__top') !== null;
      if (!byHeader && !moving.current) return;
      // Caught where it is, also in mid-air.
      stop();
      drag.current = { id: e.pointerId, from: e.clientY, startX: now.current.x, moved: false, samples: [{ x: e.clientY, at: e.timeStamp }] };
    },
    onPointerMove: (e: TargetedPointerEvent<HTMLElement>): void => {
      const d = drag.current;
      if (d?.id !== e.pointerId) return;
      d.samples = [...d.samples.slice(-7), { x: e.clientY, at: e.timeStamp }];
      if (!d.moved) {
        if (Math.abs(e.clientY - d.from) < SLOP) return;
        d.moved = true;
        // From here on, so the sheet does not jump by the distance it took to be sure.
        d.from = e.clientY;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      const x = d.startX + e.clientY - d.from;
      place({ x: x < 0 ? rubberBand(x, travel()) : x, v: 0 });
    },
    onPointerUp: (e: TargetedPointerEvent<HTMLElement>): void => {
      release(e, true);
    },
    onPointerCancel: (e: TargetedPointerEvent<HTMLElement>): void => {
      release(e, false);
    },
    onClickCapture: (e: TargetedMouseEvent<HTMLElement>): void => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };

  function release(e: PointerEvent, deliberate: boolean): void {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    drag.current = null;
    swallowClick.current = d.moved;
    const v = d.moved && deliberate ? velocityOf(d.samples, e.timeStamp) : 0;
    now.current = { x: now.current.x, v };
    // Decided by where the sheet is heading, not by where the finger left it.
    const open = !deliberate || project(now.current) < travel() / 2;
    moveTo(open, open && Math.abs(v) > FLICK ? FLICKED : SETTLE);
  }

  return (
    <div class={['lv-help', className ?? ''].filter(Boolean).join(' ')} ref={root} role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div class="lv-help__scrim" ref={scrim} onClick={closeBeside === true ? close : undefined} />
      <div class="lv-help__box" ref={box} {...hold}>
        <header class="lv-help__top">
          <span class="lv-help__grab" aria-hidden="true" />
          {start}
          <h2 class="lv-help__title" id={titleId} tabIndex={-1}>
            {title}
          </h2>
          <button type="button" class="lv-help__icon" aria-label={t('help.close')} onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        {children(close)}
      </div>
    </div>
  );
}
