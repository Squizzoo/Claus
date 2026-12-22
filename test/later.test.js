'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SessionStore } = require('../src/state');
const { rowMenuTemplate } = require('../src/row-menu');
const { effectiveLook, DEFAULTS } = require('../src/look');
const view = require('../src/renderer/view');
const prefs = require('../src/prefs').DEFAULTS;

const MIN = 60_000;
function setup() {
  let t = 1_000_000;
  const st = new SessionStore({ now: () => t, impatientMs: 2 * MIN });
  const hook = (id, event, extra = {}) => st.applyHook({ session_id: id, cwd: 'C:\\p\\demo', hook_event_name: event, ...extra });
  return { st, hook, tick: (ms) => { t += ms; }, now: () => t };
}

test('back at the computer: the next reminder comes a full interval later', () => {
  const { st, hook, tick } = setup();
  hook('a', 'PermissionRequest', { tool_name: 'Bash' });
  tick(20 * MIN);
  st.restartReminders();
  tick(MIN);
  assert.equal(st.tickReminders(2 * MIN), false);
  tick(MIN);
  assert.equal(st.tickReminders(2 * MIN), true);
});

test('a chat put aside counts as nothing until its time comes, then alerts like new', () => {
  const { st, hook, tick, now } = setup();
  hook('a', 'PermissionRequest', { tool_name: 'Bash' });
  st.takeAlerts();
  assert.equal(st.defer('a', 15), true);
  let snap = st.snapshot();
  assert.equal(snap.attention, 0);
  assert.equal(snap.mood, 'idle');
  assert.equal(snap.types.approval, 0);
  assert.equal(snap.sessions[0].remindAt, now() + 15 * MIN);
  tick(14 * MIN);
  assert.equal(st.tickLater(), false);
  assert.equal(st.tickOverdue(), false, 'no anger');
  assert.equal(st.tickReminders(2 * MIN), false, 'no reminders');
  tick(MIN);
  assert.equal(st.tickLater(), true);
  assert.deepEqual(st.takeAlerts(), [{ id: 'a', state: 'approval', later: true }]);
  snap = st.snapshot();
  assert.equal(snap.attention, 1);
  assert.equal(snap.overdue, false, 'the patience starts again');
  tick(2 * MIN);
  assert.equal(st.tickOverdue(), true);
});

test('a snooze holds the alert back until it is over, but the chat counts again', () => {
  const { st, hook, tick } = setup();
  hook('a', 'Stop');
  st.takeAlerts();
  st.defer('a', 15);
  tick(15 * MIN);
  assert.equal(st.tickLater({ hold: true }), true);
  assert.deepEqual(st.takeAlerts(), []);
  assert.equal(st.snapshot().attention, 1);
  assert.equal(st.tickLater({ hold: true }), false);
  st.tickLater();
  assert.equal(st.takeAlerts().length, 1);
});

test('it ends when the chat runs again or is opened from the pet, not by being on screen', () => {
  const { st, hook, tick } = setup();
  hook('a', 'Stop');
  st.sessions.get('a').hostSessionId = 'local_a';
  st.defer('a', 60);
  assert.equal(st.hasOpenableDone(), false);
  st.markViewing('local_a');
  st.markViewing('local_a');
  assert.ok(st.snapshot().sessions[0].remindAt > 0);
  hook('a', 'UserPromptSubmit');
  assert.equal(st.snapshot().sessions[0].remindAt, 0);
  hook('a', 'PermissionRequest', { tool_name: 'Bash' });
  st.defer('a', 60);
  assert.equal(st.dismiss('a'), true);
  assert.equal(st.snapshot().sessions[0].remindAt, 0);
  assert.equal(st.snapshot().sessions[0].state, 'approval', 'opening it does not answer it');
  st.takeAlerts();
  tick(61 * MIN);
  st.tickLater();
  assert.deepEqual(st.takeAlerts(), []);
});

test('only chats that need you and only the offered times; 0 brings it back', () => {
  const { st, hook } = setup();
  hook('a', 'UserPromptSubmit');
  assert.equal(st.defer('a', 15), false);
  assert.equal(st.defer('nope', 15), false);
  hook('a', 'Stop');
  assert.equal(st.defer('a', 7), false);
  assert.equal(st.defer('a', NaN), false);
  assert.equal(st.defer('a', 0), false);
  st.defer('a', 15);
  assert.equal(st.defer('a', 0), true);
  assert.equal(st.snapshot().attention, 1);
});

test('clear finished leaves it alone; the x clears it and undo puts it back aside', () => {
  const { st, hook } = setup();
  hook('a', 'Stop');
  hook('b', 'Stop');
  st.defer('a', 15);
  assert.equal(st.snapshot().counts.done, 1);
  st.dismissAllDone();
  assert.equal(st.sessions.get('a').state, 'done');
  st.dismissRow('a');
  assert.equal(st.sessions.get('a').remindAt, 0);
  st.undo();
  assert.ok(st.sessions.get('a').remindAt > 0);
});

test('a muted chat gives no alert when its time comes', () => {
  const { st, hook, tick } = setup();
  hook('a', 'Stop');
  st.takeAlerts();
  st.defer('a', 15);
  st.setMuted({ ids: ['a'] });
  tick(15 * MIN);
  st.tickLater();
  assert.deepEqual(st.takeAlerts(), []);
});

test('who works and who waits, without muted chats and chats put aside', () => {
  const { st, hook } = setup();
  hook('a', 'UserPromptSubmit');
  hook('b', 'UserPromptSubmit');
  hook('c', 'PermissionRequest', { tool_name: 'Bash' });
  assert.deepEqual(st.activityCounts(), { working: 2, waiting: 1 });
  st.setMuted({ ids: ['b'] });
  st.defer('c', 15);
  assert.deepEqual(st.activityCounts(), { working: 1, waiting: 0 });
});

test('the row menu offers it only for chats that need you', () => {
  const info = { sessionId: 'a', cwd: '', hostSessionId: 'local_a', state: 'done', remindAt: 0 };
  const find = (i) => rowMenuTemplate(i, prefs).find((x) => x.submenu);
  assert.deepEqual(find(info).submenu.map((x) => x.id), ['later:15', 'later:60', 'later:180']);
  assert.equal(find({ ...info, state: 'working' }), undefined);
  const aside = find({ ...info, remindAt: new Date(2026, 1, 1, 14, 30).getTime() });
  assert.equal(aside.label, 'Reminds you at 14:30');
  assert.equal(aside.submenu.at(-1).id, 'later:0');
  assert.ok(rowMenuTemplate({ ...info, chat: true }, prefs).some((x) => x.submenu));
});

test('it does not bring its project pet, and its row sorts with the quiet ones', () => {
  const s = { id: 'a', name: 'a', state: 'approval', since: 5, project: 'c:/p', folder: 'p', remindAt: 99 };
  assert.equal(effectiveLook([s], DEFAULTS, { 'c:/p': { pet: 'dog', skin: 'default' } }).pet, 'cat');
  const other = { ...s, id: 'b', state: 'done', remindAt: 0 };
  const v = view.buildView([s, other], prefs, '');
  assert.deepEqual(v.items.filter((i) => i.type === 'row').map((i) => i.id), ['b', 'a']);
  assert.equal(v.items[0].state, 'done');
  const h = { density: 'comfortable', footer: false, options: false };
  assert.equal(view.wantedHeight(v, { ...h, note: true }, 999) - view.wantedHeight(v, h, 999), view.SIZES.note);
});
