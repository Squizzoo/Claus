'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/rewards');
const PetArt = require('../src/renderer/pets');
const look = require('../src/look');

const run = (...dates) => dates.reduce((r, d) => R.bump(r, new Date(2026, 2, d, 12)), R.EMPTY); // 2 March 2026 is a Monday

test('days in a row count once each; a missed working day starts again', () => {
  assert.equal(run(2, 2, 3, 4).run, 3);
  assert.deepEqual(run(2, 3, 5), { lastDay: '2026-03-05', run: 1, best: 2 });
});

test('a weekend off does not break the run, working in it counts', () => {
  assert.equal(run(5, 6, 9).run, 3, 'Friday to Monday');
  assert.equal(run(6, 7, 9).run, 3, 'Saturday, then Monday');
  assert.equal(run(6, 10).run, 1, 'Monday was missed');
  assert.equal(run(5, 9).run, 1, 'Friday was missed');
});

test('the shown run is over once a working day was missed, the unlock stays', () => {
  const r = run(2, 3, 4);
  assert.equal(R.currentRun(r, new Date(2026, 2, 5)), 3, 'today can still come');
  assert.equal(R.currentRun(r, new Date(2026, 2, 6)), 0);
  assert.equal(R.describe(r, new Date(2026, 2, 6)).locked.halo, undefined);
  assert.ok(R.describe(r, new Date(2026, 2, 6)).locked.gold);
});

test('a clock that goes back changes nothing', () => assert.deepEqual(R.bump(run(4), new Date(2026, 2, 2)), run(4)));

test('a locked value is refused and keeps what was there; old choices are never locked', () => {
  const base = { ...look.DEFAULTS, accessory: 'bow', skin: 'blue' };
  assert.equal(R.enforce({ ...base, accessory: 'halo' }, R.EMPTY, base).accessory, 'bow');
  assert.equal(R.enforce({ ...base, skin: 'gold' }, R.EMPTY, { ...base, skin: 'gold' }).skin, 'default');
  assert.equal(R.enforce({ ...base, accessory: 'halo' }, { ...R.EMPTY, best: 3 }, base).accessory, 'halo');
  for (const id of ['bow', 'hat', 'crown', 'party']) assert.equal(R.enforce({ ...base, accessory: id }, R.EMPTY, base).accessory, id);
});

test('every reward exists in the art', () => {
  for (const w of R.REWARDS) assert.ok((w.slot === 'skin' ? PetArt.SKINS : PetArt.ACCESSORIES)[w.id], w.id);
});

test('damaged settings', () => {
  assert.deepEqual(R.sanitize({ lastDay: 'x', run: 9, best: 5 }), { lastDay: '', run: 0, best: 5 });
  assert.deepEqual(R.sanitize(null), R.EMPTY);
});

test('hats of the season: only without an accessory, only in season, never a choice', () => {
  const on = look.DEFAULTS;
  assert.equal(look.seasonalAccessory(on, new Date(2026, 11, 1)), 'santa');
  assert.equal(look.seasonalAccessory(on, new Date(2026, 9, 19)), '');
  assert.equal(look.seasonalAccessory(on, new Date(2026, 9, 20)), 'pumpkin');
  assert.equal(look.seasonalAccessory(on, new Date(2027, 0, 1)), '');
  assert.equal(look.seasonalAccessory({ ...on, accessory: 'bow' }, new Date(2026, 11, 24)), '');
  assert.equal(look.seasonalAccessory({ ...on, seasonal: false }, new Date(2026, 11, 24)), '');
  assert.equal(look.sanitize({ accessory: 'santa' }).accessory, 'none');
  for (const id of PetArt.ORDER) for (const s of Object.keys(PetArt.SEASONAL)) assert.match(PetArt.buildPet(id, 'default', s).markup, /class="accessory"/);
});
