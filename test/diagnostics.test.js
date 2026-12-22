'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createEvents, report } = require('../src/diagnostics');

const facts = (extra) => ({
  version: '1.2.3', packaged: true, portable: false, electron: '33', windows: '10.0', claude: '6.1', displays: 2, jump: { status: 'ok', failures: 0 },
  hooks: { exists: true, installed: 9, total: 9, file: 'C:\\Users\\Secret\\settings.json', error: "open 'C:\\Users\\Secret'" },
  sessions: [], notify: { toast: 'away', snoozeUntil: 123456789, toastKinds: { done: true } }, system: { wsl: false }, place: { snap: 'off' }, events: [], ...extra,
});

test('hooks and registry changes are events; an unchanged registry is not', () => {
  const e = createEvents();
  e.hook({ session_id: 'aaa', hook_event_name: 'Notification', notification_type: 'permission_prompt' }, 'approval', 1);
  e.registry([{ sessionId: 'aaa', status: 'busy' }], 2);
  e.registry([{ sessionId: 'aaa', status: 'busy' }], 3);
  e.registry([{ sessionId: 'aaa', status: 'waiting', waitingFor: 'input' }], 4);
  e.registry([], 5);
  assert.deepEqual(e.list().map((x) => x.text), ['hook Notification (permission_prompt) -> approval', 'registry new -> busy', 'registry busy -> waiting (input)', 'registry -> closed']);
});

test('only the last 50 are kept', () => {
  const e = createEvents();
  for (let i = 0; i < 80; i++) e.hook({ session_id: 'a', hook_event_name: i % 2 ? 'Stop' : 'UserPromptSubmit' }, 'done', i);
  assert.equal(e.list().length, 50);
  assert.equal(e.list()[0].at, 30);
});

test('two registry files for one chat are not a change on every read', () => {
  const e = createEvents();
  const files = [{ sessionId: 'a', status: 'busy', statusUpdatedAt: 5 }, { sessionId: 'a', status: 'idle', statusUpdatedAt: 2 }];
  for (let i = 0; i < 9; i++) e.registry(i % 2 ? files : [...files].reverse(), i);
  assert.deepEqual(e.list().map((x) => x.text), ['registry new -> busy']);
});

test('busy chats do not push out the rare events: repeats are counted', () => {
  const e = createEvents();
  e.registry([{ sessionId: 'w', status: 'waiting', waitingFor: 'input' }], 1);
  for (let i = 0; i < 80; i++) e.hook({ session_id: i % 2 ? 'a' : 'b', hook_event_name: 'PostToolUse' }, 'working', 2 + i);
  const text = report(facts({ events: e.list() }));
  assert.match(text, /registry new -> waiting \(input\)/);
  assert.match(text, /hook PostToolUse -> working \(x40\)/);
  assert.equal(e.list().length, 3);
});

test('nothing private gets in', () => {
  const e = createEvents();
  e.hook({ session_id: 'sess-secret-1', hook_event_name: 'C:\\Users\\Secret', tool_name: 'SecretTool', cwd: 'C:\\Secret', notification_type: 'Secret words here' }, 'working', 1);
  e.registry([{ sessionId: 'sess-secret-2', status: 'my secret status', name: 'Secret chat', cwd: 'C:\\Secret' }], 2);
  const text = report(facts({ events: e.list(), sessions: [{ id: 'sess-secret-1', name: 'Secret chat', folder: 'Secret', project: 'c:/secret', state: 'done', jumpable: true, usage: { input: 1 } }] }));
  assert.doesNotMatch(text, /secret/i);
  assert.match(text, /chat 1: hook \? \(\?\) -> working/);
  assert.match(text, /chat 2: registry new -> \?/);
  assert.match(text, /Chats: 1 \(1 done\)/);
  assert.match(text, /9 of 9 installed/);
  assert.doesNotMatch(text, /123456789/);
});
