'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { tossVector, tossTarget, addSample, DEFAULTS } = require('../src/placement');

const run = (vx, vy, ms = 100, step = 10) => {
  let s = [];
  for (let t = 0; t <= ms; t += step) s = addSample(s, { x: vx * t, y: vy * t, t });
  return s;
};
const area = { x: 0, y: 0, width: 1920, height: 1040 };

test('a quick flick glides on in its direction, a slow drag does not', () => {
  assert.equal(tossVector(run(0.4, 0)), null);
  const v = tossVector(run(3, -1));
  assert.ok(v.dx > 0 && v.dy < 0);
  assert.ok(Math.abs(v.dx / v.dy + 3) < 0.01);
});

test('holding still before letting go is no toss', () => {
  let s = run(3, 0);
  s = addSample(s, { x: 300, y: 0, t: 300 });
  assert.equal(tossVector(s), null);
  assert.equal(tossVector([]), null);
  assert.equal(tossVector([{ x: 0, y: 0, t: 0 }]), null);
});

test('the pet stays inside the work area', () => {
  const to = tossTarget({ x: 1700, y: 20 }, { dx: 900, dy: -400 }, [area], area, 150);
  assert.deepEqual(to, { pos: { x: 1770, y: 0 }, area });
});

test('a toss onto another monitor lands there; one into nowhere stays on its own', () => {
  const second = { x: 1920, y: 0, width: 1280, height: 1000 };
  assert.deepEqual(tossTarget({ x: 1700, y: 300 }, { dx: 500, dy: 0 }, [area, second], area, 150), { pos: { x: 2200, y: 300 }, area: second });
  assert.equal(tossTarget({ x: 100, y: 300 }, { dx: -500, dy: 0 }, [area, second], area, 150).pos.x, 0);
});

test('on by default', () => assert.equal(DEFAULTS.toss, true));
