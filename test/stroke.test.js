'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createStroke, HOLD_MS, MIN_SWEEP } = require('../src/renderer/stroke');

/** Moves the cursor through the given x positions, `step` ms apart, starting at t0. Returns [petting after each move, last time]. */
function run(s, xs, step = 30, t0 = 1000) {
  let t = t0;
  const out = [];
  for (const x of xs) {
    out.push(s.move(x, t));
    t += step;
  }
  return [out, t - step];
}
const sweep = (from, to, n = 4) => Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);

test('a cursor that rests on the pet never pets it', () => {
  const s = createStroke();
  const [out] = run(s, Array(60).fill(75), 50);
  assert.ok(out.every((p) => !p));
});

test('a slow drift or one swipe across the pet is not petting', () => {
  const s = createStroke();
  assert.ok(run(s, sweep(30, 120, 40))[0].every((p) => !p));
  const s2 = createStroke();
  assert.ok(run(s2, [...sweep(40, 110), ...sweep(110, 40)])[0].every((p) => !p)); // there and back is one turn
});

test('left-right-left-right over the body is petting, and it fades out after the last turn', () => {
  const s = createStroke();
  const [out, t] = run(s, [60, ...sweep(60, 95), ...sweep(95, 60), ...sweep(60, 95), ...sweep(95, 60)]);
  assert.equal(out.at(-1), true);
  assert.equal(out.filter(Boolean).length, 3); // from the third turn on
  const lastTurn = s.until() - HOLD_MS;
  assert.ok(lastTurn <= t);
  assert.equal(s.petting(lastTurn + HOLD_MS - 1), true);
  assert.equal(s.petting(lastTurn + HOLD_MS), false);
});

test('tiny jitters are not sweeps', () => {
  const s = createStroke();
  const jitter = Array.from({ length: 40 }, (_, i) => 75 + (i % 2 ? MIN_SWEEP - 3 : 0));
  assert.ok(run(s, jitter, 20)[0].every((p) => !p));
});

test('turns spread over too much time do not add up, and leaving the body loses the stroke', () => {
  const slow = createStroke();
  assert.ok(run(slow, [60, ...sweep(60, 95), ...sweep(95, 60), ...sweep(60, 95), ...sweep(95, 60)], 200)[0].every((p) => !p));
  const s = createStroke();
  run(s, [60, ...sweep(60, 95), ...sweep(95, 60)]);
  s.leave();
  const [out] = run(s, [...sweep(60, 95), ...sweep(95, 60)], 30, 2000);
  assert.ok(out.every((p) => !p));
});

test('a stroke that keeps going keeps the purr going', () => {
  const s = createStroke();
  const back = [...sweep(60, 95), ...sweep(95, 60)];
  const [out, t] = run(s, [60, ...back, ...back, ...back, ...back]);
  assert.equal(out.at(-1), true);
  assert.ok(s.until() > t);
  assert.equal(s.move(NaN, t), true); // garbage changes nothing
});
