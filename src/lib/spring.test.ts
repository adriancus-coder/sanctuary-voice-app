import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atRest, project, rubberBand, springStep, velocityOf, type Motion, type SpringShape } from './spring.ts';

function run(from: Motion, target: number, shape: SpringShape, seconds: number, dt = 1 / 60): Motion[] {
  const path = [from];
  for (let s = 0; s < seconds; s += dt) path.push(springStep(path[path.length - 1] ?? from, target, dt, shape));
  return path;
}

void test('LISTENER-FEEL: a fully damped spring arrives without passing its target', () => {
  const path = run({ x: 400, v: 0 }, 0, { damping: 1, response: 0.35 }, 1);
  assert.ok(path.every((m) => m.x >= 0));
  assert.ok(atRest(path[path.length - 1] ?? { x: 1e3, v: 0 }, 0));
});

void test('LISTENER-FEEL: a lighter spring passes its target a little, then rests on it', () => {
  const path = run({ x: 400, v: 0 }, 0, { damping: 0.8, response: 0.35 }, 1.5);
  const furthest = Math.min(...path.map((m) => m.x));
  assert.ok(furthest < 0 && furthest > -20, String(furthest));
  assert.ok(atRest(path[path.length - 1] ?? { x: 1e3, v: 0 }, 0));
});

void test('LISTENER-FEEL: one long frame lands where many short ones do', () => {
  for (const damping of [1, 0.8]) {
    const shape = { damping, response: 0.3 };
    const once = springStep({ x: 200, v: 900 }, 0, 0.1, shape);
    let many: Motion = { x: 200, v: 900 };
    for (let i = 0; i < 100; i++) many = springStep(many, 0, 0.001, shape);
    assert.ok(Math.abs(once.x - many.x) < 1e-6 && Math.abs(once.v - many.v) < 1e-6);
  }
});

void test('LISTENER-FEEL: the spring leaves with the speed it was given', () => {
  const next = springStep({ x: 100, v: 1200 }, 400, 0.001, { damping: 1, response: 0.3 });
  assert.ok(Math.abs((next.x - 100) / 0.001 - 1200) < 60);
});

void test('LISTENER-FEEL: a flick is judged by where it is heading, not where it was let go', () => {
  assert.equal(project({ x: 40, v: 0 }), 40);
  assert.ok(project({ x: 40, v: 2000 }) > 200);
  assert.ok(project({ x: 300, v: -2000 }) < 150);
});

void test('LISTENER-FEEL: an edge gives way less and less', () => {
  const near = rubberBand(20, 500);
  const far = rubberBand(200, 500);
  assert.ok(near < 20 && far < 200 && far / 200 < near / 20);
  assert.equal(rubberBand(-20, 500), -near);
});

void test('LISTENER-FEEL: a finger held still before letting go has no velocity', () => {
  assert.equal(velocityOf([{ x: 0, at: 0 }, { x: 100, at: 50 }], 400), 0);
  assert.equal(velocityOf([{ x: 0, at: 0 }, { x: 100, at: 50 }], 50), 2000);
});
