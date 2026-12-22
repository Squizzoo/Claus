'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAllDone, SETTLE_MS } = require('../src/all-done');
const { RELAY_WINDOW_MS } = require('../src/notify');

const done = (id) => ({ id, state: 'done' });
const quiet = { working: 0, waiting: 0, enabled: true, isDone: () => true };

test('the wait is longer than a woken parent chat needs', () => assert.ok(SETTLE_MS > RELAY_WINDOW_MS));

test('a chat that is the only one alerts as usual', () => {
  const a = createAllDone();
  assert.deepEqual(a.filter([done('a')], { working: 0 }), [done('a')]);
  assert.equal(a.tick({ now: 1, ...quiet }), null);
});

test('finished chats stay quiet while others work; one alert after the last one settled', () => {
  const a = createAllDone();
  assert.deepEqual(a.filter([done('a')], { working: 1 }), []);
  assert.equal(a.tick({ now: 0, ...quiet, working: 1 }), null);
  assert.deepEqual(a.filter([done('b')], { working: 0 }), []);
  assert.equal(a.tick({ now: 1000, ...quiet }), null);
  assert.equal(a.tick({ now: 1000 + SETTLE_MS - 1, ...quiet }), null);
  assert.deepEqual(a.tick({ now: 1000 + SETTLE_MS, ...quiet }), { all: true, ids: ['a', 'b'], count: 2 });
  assert.equal(a.tick({ now: 99_000, ...quiet }), null, 'said once');
});

test('work or a question in between starts the wait again', () => {
  const a = createAllDone();
  a.filter([done('a'), done('b')], { working: 0 });
  a.tick({ now: 1000, ...quiet });
  assert.equal(a.tick({ now: 15_000, ...quiet, working: 1 }), null);
  assert.equal(a.tick({ now: 22_000, ...quiet }), null);
  assert.equal(a.tick({ now: 23_000, ...quiet, waiting: 1 }), null);
  a.tick({ now: 30_000, ...quiet });
  assert.equal(a.tick({ now: 30_000 + SETTLE_MS, ...quiet }).all, true);
});

test('questions, approvals and reminders you asked for always pass', () => {
  const a = createAllDone();
  const list = [{ id: 'q', state: 'question' }, { id: 'p', state: 'approval' }, { id: 'l', state: 'done', later: true }, done('d')];
  assert.deepEqual(a.filter(list, { working: 3 }).map((x) => x.id), ['q', 'p', 'l']);
});

test('the others were stopped: the held chat gets its ordinary alert', () => {
  const a = createAllDone();
  a.filter([done('a')], { working: 1 });
  a.tick({ now: 1, ...quiet });
  assert.deepEqual(a.tick({ now: 1 + SETTLE_MS, ...quiet }), { all: false, ids: ['a'], count: 1 });
});

test('chats you already looked at are left out; nothing is said when you saw them all', () => {
  const a = createAllDone();
  a.filter([done('a'), done('b')], { working: 1 });
  a.tick({ now: 1, ...quiet });
  assert.deepEqual(a.tick({ now: 1 + SETTLE_MS, ...quiet, isDone: (id) => id === 'b' }).ids, ['b']);
  a.filter([done('a'), done('b')], { working: 1 });
  a.tick({ now: 1, ...quiet });
  assert.equal(a.tick({ now: 1 + SETTLE_MS, ...quiet, isDone: () => false }), null);
});

test('switching it off gives back what was held at once', () => {
  const a = createAllDone();
  a.filter([done('a'), done('b')], { working: 1 });
  assert.deepEqual(a.tick({ now: 5, ...quiet, working: 1, enabled: false }), { all: false, ids: ['a', 'b'], count: 2 });
});
