'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HOTKEYS, VISIT_MS, createRound } = require('../src/hotkey');
const system = require('../src/system');

const row = (id, state, since, extra = {}) => ({ id, state, since, muted: false, remindAt: 0, jumpable: true, ...extra });

test('approvals first, then questions, then finished chats, the longest waiting first; pressing again moves on', () => {
  const r = createRound();
  const rows = [row('d', 'done', 1), row('q', 'question', 2), row('a2', 'approval', 9), row('a1', 'approval', 5), row('w', 'working', 0)];
  assert.deepEqual([1, 2, 3, 4, 5].map((t) => r.next(rows, t)), ['a1', 'a2', 'q', 'd', 'a1']);
});

test('after a pause the round starts at the top again', () => {
  const r = createRound();
  const rows = [row('a', 'approval', 1), row('b', 'approval', 2)];
  r.next(rows, 0);
  assert.equal(r.next(rows, VISIT_MS + 1), 'a');
});

test('a chat that asked something new counts as new', () => {
  const r = createRound();
  r.next([row('a', 'approval', 1), row('b', 'done', 2)], 0);
  assert.equal(r.next([row('a', 'approval', 50), row('b', 'done', 2)], 60), 'a');
});

test('muted chats, chats put aside and chats that cannot be opened are skipped', () => {
  const rows = [row('m', 'approval', 1, { muted: true }), row('l', 'approval', 2, { remindAt: 9 }), row('n', 'approval', 3, { jumpable: false })];
  assert.equal(createRound().next(rows, 0), null);
});

test('off by default, only the offered shortcuts, and none that is AltGr plus a letter', () => {
  assert.equal(system.DEFAULTS.hotkey, 'off');
  assert.equal(system.sanitize({ hotkey: 'Control+Shift+F9' }).hotkey, 'Control+Shift+F9');
  assert.equal(system.sanitize({ hotkey: 'Control+C' }).hotkey, 'off');
  assert.equal(system.merge({ ...system.DEFAULTS, hotkey: 'Control+Alt+F9' }, { login: true, hotkey: undefined }).hotkey, 'Control+Alt+F9');
  for (const h of HOTKEYS) assert.doesNotMatch(h.id, /Alt\+[A-Z]$/);
});
