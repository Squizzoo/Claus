'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isAway, createAway, describe, AWAY } = require('../src/away');
const notify = require('../src/notify');

const row = (id, state, extra = {}) => ({ id, state, muted: false, remindAt: 0, ...extra });

test('away means idle past the limit or a locked screen, and never while the setting is off', () => {
  assert.equal(isAway({ limitMin: 0, idleSec: 99_999, locked: true }), false);
  assert.equal(isAway({ limitMin: 5, idleSec: 299, locked: false }), false);
  assert.equal(isAway({ limitMin: 5, idleSec: 300, locked: false }), true);
  assert.equal(isAway({ limitMin: 5, idleSec: 0, locked: true }), true);
  assert.equal(isAway({ limitMin: 5, idleSec: NaN, locked: false }), false);
});

test('update reports leaving and coming back once each; switching the setting off counts as back', () => {
  const a = createAway();
  assert.equal(a.update({ limitMin: 5, idleSec: 10 }), null);
  assert.equal(a.update({ limitMin: 5, idleSec: 400 }), 'left');
  assert.equal(a.update({ limitMin: 5, idleSec: 401 }), null);
  assert.equal(a.isAway(), true);
  assert.equal(a.update({ limitMin: 0, idleSec: 500 }), 'back');
  assert.equal(a.isAway(), false);
});

test('the summary counts only what was kept back and still needs you', () => {
  const a = createAway();
  a.hold(['a', 'b', 'c', 'd', 'e', 'a']);
  const rows = [row('a', 'done'), row('b', 'question'), row('c', 'idle'), row('d', 'done', { muted: true }), row('e', 'done', { remindAt: 5 }), row('z', 'approval')];
  assert.deepEqual(a.takeReturn(rows), { text: 'While you were away: 1 question, 1 finished', states: ['done', 'question'] });
  assert.equal(a.takeReturn(rows), null, 'said once');
});

test('the line in the list shrinks as chats are dealt with, and goes once it was read', () => {
  const a = createAway();
  a.hold(['a', 'b']);
  a.takeReturn([row('a', 'done'), row('b', 'done')]);
  assert.equal(a.note([row('a', 'done'), row('b', 'done')]), 'While you were away: 2 finished');
  assert.equal(a.note([row('a', 'idle'), row('b', 'done')]), 'While you were away: 1 finished');
  assert.equal(a.note([row('a', 'idle')]), '');
  a.clearNote();
  assert.equal(a.note([row('b', 'done')]), '');
});

test('nothing kept back: no summary', () => {
  assert.equal(createAway().takeReturn([row('a', 'done')]), null);
  assert.equal(describe([row('a', 'approval'), row('b', 'approval')]), 'While you were away: 2 approvals');
});

test('away and all done are off by default and only take known values', () => {
  assert.equal(notify.DEFAULTS.awayMin, 0);
  assert.equal(notify.DEFAULTS.allDone, 'off');
  assert.equal(notify.sanitize({ awayMin: 10, allDone: 'last' }).awayMin, 10);
  assert.equal(notify.sanitize({ awayMin: 7 }).awayMin, 0);
  assert.equal(notify.sanitize({ allDone: true }).allDone, 'off');
  assert.ok(AWAY.every((x) => notify.choices().awayMin.includes(x.min)));
});
