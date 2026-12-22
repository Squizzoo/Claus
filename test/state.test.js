'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SessionStore, nextState, projectKey } = require('../src/state');

const SID = 'aaaaaaaa-1111-2222-3333-444444444444';
const hook = (hook_event_name, extra = {}) => ({ session_id: SID, cwd: 'C:\\x\\proj', hook_event_name, ...extra });

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t, advance: (ms) => { c.t += ms; } };
  return c;
}

/** The lengths alone; the project they belong to has its own test (history.test.js). */
const lengths = (st) => {
  const t = st.takeTimes();
  return { waits: t.waits.map((x) => x.ms), work: t.work.map((x) => x.ms) };
};

test('nextState maps the hook events', () => {
  assert.equal(nextState({ hook_event_name: 'UserPromptSubmit' }, 'done'), 'working');
  assert.equal(nextState({ hook_event_name: 'Stop' }, 'working'), 'done');
  assert.equal(nextState({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' }, 'working'), 'approval');
  assert.equal(nextState({ hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion' }, 'working'), 'question');
  assert.equal(nextState({ hook_event_name: 'PreToolUse', tool_name: 'AskUserQuestion' }, 'working'), 'question');
  assert.equal(nextState({ hook_event_name: 'PostToolUse', tool_name: 'Bash' }, 'approval'), 'working');
  assert.equal(nextState({ hook_event_name: 'SessionEnd' }, 'done'), 'removed');
  assert.equal(nextState({ hook_event_name: 'Whatever' }, 'done'), null);
});

test('idle_prompt never downgrades a question or approval', () => {
  const n = (cur) => nextState({ hook_event_name: 'Notification', notification_type: 'idle_prompt' }, cur);
  assert.equal(n('question'), null);
  assert.equal(n('approval'), null);
  assert.equal(n('working'), 'done');
});

test('a full turn: prompt, permission, answer, stop', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  assert.ok(st.applyHook(hook('UserPromptSubmit')));
  assert.equal(st.snapshot().mood, 'working');
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  assert.equal(st.snapshot().mood, 'approval');
  assert.equal(st.snapshot().attention, 1);
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  assert.equal(st.snapshot().mood, 'working');
  st.applyHook(hook('Stop'));
  assert.equal(st.snapshot().mood, 'done');
  assert.deepEqual(st.takeAlerts().map((a) => a.state), ['approval', 'done']);
  assert.deepEqual(st.takeAlerts(), []);
});

test('mood is the most urgent state across sessions', () => {
  const st = new SessionStore();
  st.applyHook({ ...hook('Stop'), session_id: 's1' });
  st.applyHook({ ...hook('PreToolUse', { tool_name: 'AskUserQuestion' }), session_id: 's2' });
  st.applyHook({ ...hook('UserPromptSubmit'), session_id: 's3' });
  const snap = st.snapshot();
  assert.equal(snap.mood, 'question');
  assert.equal(snap.attention, 2);
  assert.deepEqual(snap.sessions.map((s) => s.id), ['s2', 's1', 's3']);
});

test('rejects bad session ids', () => {
  const st = new SessionStore();
  assert.equal(st.applyHook({ session_id: '../../etc', hook_event_name: 'Stop' }), false);
  assert.equal(st.applyHook({ hook_event_name: 'Stop' }), false);
  assert.equal(st.snapshot().sessions.length, 0);
});

test('registry supplies names and host ids; dead sessions are dropped', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.syncRegistry([{ sessionId: SID, name: 'My chat', cwd: 'C:\\x\\proj', status: 'idle', hostSessionId: 'local_abc-123' }]);
  let snap = st.snapshot();
  assert.equal(snap.sessions[0].name, 'My chat');
  assert.equal(snap.sessions[0].jumpable, true);
  assert.equal(st.hostIdOf(SID), 'local_abc-123');
  st.syncRegistry([]);
  assert.equal(st.snapshot().sessions.length, 0);
});

test('registry busy starts "working"; a stale "working" goes idle', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const entry = { sessionId: SID, name: 'x', status: 'busy', statusUpdatedAt: c.now() };
  st.syncRegistry([entry]);
  assert.equal(st.snapshot().mood, 'working');
  c.advance(60_000);
  st.syncRegistry([{ ...entry, status: 'idle', statusUpdatedAt: c.now() }]);
  assert.equal(st.snapshot().mood, 'idle');
});

test('an approval is cleared by the registry only once the chat runs again', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle' }]);
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  c.advance(5_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: 0 }]);
  assert.equal(st.snapshot().mood, 'approval');
  c.advance(5_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'busy', statusUpdatedAt: c.now() }]);
  assert.equal(st.snapshot().mood, 'working');
});

test('a chat waiting on you too long makes the pet angry, once', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now, impatientMs: 60_000 });
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  st.takeAlerts();
  c.advance(59_000);
  assert.equal(st.tickOverdue(), false);
  assert.equal(st.snapshot().overdue, false);
  c.advance(2_000);
  assert.equal(st.tickOverdue(), true);
  assert.equal(st.snapshot().overdue, true);
  assert.equal(st.snapshot().sessions[0].overdue, true);
  assert.deepEqual(st.takeAlerts(), [{ id: SID, state: 'overdue' }]);
  assert.equal(st.tickOverdue(), false); // no repeat chime
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' })); // you answered
  assert.equal(st.snapshot().overdue, false);
});

test('a chat that keeps waiting chimes again every interval, with its own state', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now, impatientMs: 0 });
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  st.takeAlerts();
  const MIN = 60_000;
  c.advance(4 * MIN);
  assert.equal(st.tickReminders(5 * MIN), false);
  c.advance(MIN);
  assert.equal(st.tickReminders(5 * MIN), true);
  assert.deepEqual(st.takeAlerts(), [{ id: SID, state: 'approval', reminder: true }]);
  c.advance(4 * MIN);
  assert.equal(st.tickReminders(5 * MIN), false); // counts from the last reminder
  c.advance(MIN);
  assert.equal(st.tickReminders(5 * MIN), true);
  st.takeAlerts();
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' })); // you answered
  c.advance(10 * MIN);
  assert.equal(st.tickReminders(5 * MIN), false);
});

test('reminders skip muted chats, finished chats and an interval of 0', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  st.takeAlerts();
  c.advance(60 * 60_000);
  assert.equal(st.tickReminders(0), false);
  st.setMuted({ ids: [SID] });
  assert.equal(st.tickReminders(60_000), false);
  st.setMuted({});
  assert.equal(st.tickReminders(60_000), true);
  st.takeAlerts();
  st.applyHook(hook('Stop'));
  st.takeAlerts();
  c.advance(60 * 60_000);
  assert.equal(st.tickReminders(60_000), false); // finished chats are not repeated
});

test('only questions and approvals can go overdue; 0 means never', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now, impatientMs: 1000 });
  st.applyHook(hook('Stop'));
  c.advance(10_000);
  assert.equal(st.tickOverdue(), false);
  assert.equal(st.snapshot().overdue, false);

  const calm = new SessionStore({ now: c.now, impatientMs: 0 });
  calm.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  c.advance(999_999);
  assert.equal(calm.tickOverdue(), false);
  assert.equal(calm.snapshot().overdue, false);
});

test('snapshot counts each kind of notification', () => {
  const st = new SessionStore();
  st.applyHook({ ...hook('Stop'), session_id: 'a' });
  st.applyHook({ ...hook('Stop'), session_id: 'b' });
  st.applyHook({ ...hook('PreToolUse', { tool_name: 'AskUserQuestion' }), session_id: 'c' });
  st.applyHook({ ...hook('PermissionRequest', { tool_name: 'Bash' }), session_id: 'd' });
  st.applyHook({ ...hook('UserPromptSubmit'), session_id: 'e' });
  assert.deepEqual(st.snapshot().types, { approval: 1, question: 1, done: 2 });
});

const at = (id, cwd, event, extra) => ({ session_id: id, cwd, hook_event_name: event, ...extra });

test('projectKey is one key for case, slash style and trailing slash', () => {
  assert.equal(projectKey('C:\\Xampp\\htdocs\\Site\\'), 'c:/xampp/htdocs/site');
  assert.equal(projectKey('c:/xampp/htdocs/site'), 'c:/xampp/htdocs/site');
  assert.equal(projectKey(''), '');
  assert.equal(projectKey(undefined), '');
});

test('muted chats and projects never alert, count as waiting or move the pet', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now, impatientMs: 1000 });
  st.setMuted({ ids: ['a'], projects: ['C:\\Sites\\Loud'] });
  st.applyHook(at('a', 'C:\\x\\one', 'PermissionRequest', { tool_name: 'Bash' }));
  st.applyHook(at('b', 'c:/sites/loud/', 'Stop'));
  st.applyHook(at('c', 'C:\\x\\three', 'UserPromptSubmit'));
  assert.deepEqual(st.takeAlerts(), []);
  c.advance(5000);
  assert.equal(st.tickOverdue(), false);
  const snap = st.snapshot();
  assert.equal(snap.sessions.length, 3); // still listed
  assert.deepEqual(snap.sessions.filter((s) => s.muted).map((s) => s.id).sort(), ['a', 'b']);
  assert.equal(snap.attention, 0);
  assert.deepEqual(snap.types, { approval: 0, question: 0, done: 0 });
  assert.equal(snap.overdue, false);
  assert.equal(snap.mood, 'working');
  // un-muting makes the chat count again
  st.setMuted({});
  assert.equal(st.snapshot().mood, 'approval');
});

test('x on a row: finished goes idle, idle is hidden, a busy chat is untouched', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(at('done', 'C:\\x\\a', 'Stop'));
  st.applyHook(at('idle', 'C:\\x\\b', 'SessionStart'));
  st.applyHook(at('busy', 'C:\\x\\c', 'UserPromptSubmit'));
  assert.equal(st.dismissRow('busy'), false);
  assert.equal(st.dismissRow('done'), true);
  assert.equal(st.snapshot().sessions.find((s) => s.id === 'done').state, 'idle');
  assert.equal(st.dismissRow('idle'), true);
  const snap = st.snapshot();
  assert.deepEqual(snap.sessions.map((s) => s.id).sort(), ['busy', 'done']);
  assert.equal(snap.hiddenCount, 1);
  // doing anything brings a hidden chat back
  st.applyHook(at('idle', 'C:\\x\\b', 'UserPromptSubmit'));
  assert.equal(st.snapshot().hiddenCount, 0);
  assert.equal(st.snapshot().sessions.length, 3);
});

test('jumping to a chat never hides it and leaves no undo', () => {
  const st = new SessionStore();
  st.applyHook(at('i', 'C:\\x\\a', 'SessionStart'));
  assert.equal(st.dismiss('i'), false);
  assert.equal(st.snapshot().sessions.length, 1);
  assert.equal(st.snapshot().undoable, false);
  st.applyHook(at('d', 'C:\\x\\b', 'Stop'));
  assert.equal(st.dismiss('d'), true);
  assert.equal(st.snapshot().undoable, false);
});

test('bulk clears work on a whole kind and undo restores the batch', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(at('d1', 'C:\\x\\a', 'Stop'));
  c.advance(1000);
  st.applyHook(at('d2', 'C:\\x\\a', 'Stop'));
  st.applyHook(at('i1', 'C:\\x\\b', 'SessionStart'));
  st.applyHook(at('w', 'C:\\x\\c', 'UserPromptSubmit'));
  assert.deepEqual(st.snapshot().counts, { done: 2, idle: 1 });
  const since = st.snapshot().sessions.find((s) => s.id === 'd1').since;

  assert.equal(st.dismissAllDone(), true);
  let snap = st.snapshot();
  assert.deepEqual(snap.counts, { done: 0, idle: 3 });
  assert.equal(snap.undoable, true);
  assert.equal(snap.undoCount, 2);
  assert.equal(st.undo(), true);
  snap = st.snapshot();
  assert.deepEqual(snap.counts, { done: 2, idle: 1 });
  assert.equal(snap.sessions.find((s) => s.id === 'd1').since, since); // waiting time is kept
  assert.equal(snap.undoable, false);

  assert.equal(st.dismissAllIdle(), true);
  assert.equal(st.snapshot().hiddenCount, 1);
  assert.equal(st.undo(), true);
  assert.equal(st.snapshot().hiddenCount, 0);
  assert.equal(st.dismissAllIdle(), true);
  assert.equal(st.unhideAll(), true);
  assert.equal(st.snapshot().hiddenCount, 0);
});

test('undo expires, skips chats that changed and raises no alerts', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now, undoMs: 10_000 });
  st.applyHook(at('d1', 'C:\\x\\a', 'Stop'));
  st.applyHook(at('d2', 'C:\\x\\b', 'Stop'));
  st.takeAlerts();
  st.dismissAllDone();
  st.applyHook(at('d1', 'C:\\x\\a', 'UserPromptSubmit')); // d1 is busy again
  st.takeAlerts();
  assert.equal(st.undo(), true);
  assert.deepEqual(st.takeAlerts(), []);
  const snap = st.snapshot();
  assert.equal(snap.sessions.find((s) => s.id === 'd1').state, 'working');
  assert.equal(snap.sessions.find((s) => s.id === 'd2').state, 'done');

  st.dismissAllDone();
  c.advance(10_001);
  assert.equal(st.snapshot().undoable, false);
  assert.equal(st.undo(), false);
  assert.equal(st.snapshot().sessions.find((s) => s.id === 'd2').state, 'idle');
});

test('dismiss only clears "done"', () => {
  const st = new SessionStore();
  st.applyHook(hook('Stop'));
  assert.equal(st.dismiss(SID), true);
  assert.equal(st.snapshot().mood, 'idle');
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  assert.equal(st.dismiss(SID), false);
  assert.equal(st.snapshot().mood, 'approval');
});

// ---------- opening a finished chat in Claude Desktop ----------
const HOST = 'local_9a404a4d-21a9-4128-90f6-40efc8338b0b';
const registryEntry = (sessionId, hostSessionId, extra = {}) => ({ sessionId, name: sessionId, cwd: 'C:\\x\\proj', status: 'idle', hostSessionId, ...extra });
function finishedDesktopChat() {
  const st = new SessionStore();
  st.syncRegistry([registryEntry('s1', HOST), registryEntry('s2', 'local_other-chat-0000')]);
  st.applyHook({ ...hook('Stop'), session_id: 's1' });
  st.applyHook({ ...hook('Stop'), session_id: 's2' });
  return st;
}

test('a finished chat that stays open in Claude counts as seen', () => {
  const st = finishedDesktopChat();
  assert.ok(st.hasOpenableDone());
  assert.equal(st.markViewing(HOST), false); // one glance is not enough
  assert.equal(st.markViewing(HOST), true);
  const byId = Object.fromEntries(st.snapshot().sessions.map((s) => [s.id, s.state]));
  assert.deepEqual(byId, { s1: 'idle', s2: 'done' }); // only the open chat is cleared
  assert.equal(st.snapshot().hiddenCount, 0); // like jumping: cleared, never hidden, no undo
  assert.equal(st.snapshot().undoable, false);
});

test('switching chats or leaving Claude restarts the viewing count', () => {
  const st = finishedDesktopChat();
  st.markViewing(HOST);
  st.markViewing(null); // Claude is no longer in front
  assert.equal(st.markViewing(HOST), false);
  st.markViewing('local_other-chat-0000');
  assert.equal(st.markViewing(HOST), false);
  assert.equal(st.markViewing(HOST), true);
});

test('opening a chat does not answer a question or approval', () => {
  const st = new SessionStore();
  st.syncRegistry([registryEntry('s1', HOST)]);
  st.applyHook({ ...hook('PermissionRequest', { tool_name: 'Bash' }), session_id: 's1' });
  st.markViewing(HOST);
  assert.equal(st.markViewing(HOST), false);
  assert.equal(st.snapshot().sessions[0].state, 'approval');
});

test('chats without a Desktop id are never matched or watched for', () => {
  const st = new SessionStore();
  st.applyHook({ ...hook('Stop'), session_id: 's1' }); // e.g. a VS Code chat: no hostSessionId
  assert.equal(st.hasOpenableDone(), false);
  st.markViewing(HOST);
  assert.equal(st.markViewing(HOST), false);
  assert.equal(st.snapshot().sessions[0].state, 'done');
});

test('a chat that finishes while it is already open is cleared on the next report', () => {
  const st = new SessionStore();
  st.syncRegistry([registryEntry('s1', HOST, { status: 'busy' })]);
  st.markViewing(HOST);
  st.markViewing(HOST);
  st.applyHook({ ...hook('Stop'), session_id: 's1' });
  assert.equal(st.snapshot().sessions[0].state, 'done');
  assert.ok(st.markViewing(HOST));
  assert.equal(st.snapshot().sessions[0].state, 'idle');
});

test('takeFinished lists each chat that finishes once, with whether it was muted', () => {
  const clk = clock();
  const st = new SessionStore({ now: clk.now });
  st.setMuted({ ids: ['s2'] });
  const stop = (id) => st.applyHook({ ...hook('Stop'), session_id: id });
  const start = (id) => st.applyHook({ ...hook('UserPromptSubmit'), session_id: id });
  start('s1');
  stop('s1');
  clk.advance(1000);
  start('s2');
  stop('s2');
  const done = st.takeFinished();
  assert.deepEqual(done.map((d) => [d.id, d.muted]), [['s1', false], ['s2', true]]);
  assert.ok(done[1].at > done[0].at);
  assert.deepEqual(st.takeFinished(), [], 'taken once');
  stop('s1'); // already done: not another finish
  assert.deepEqual(st.takeFinished(), []);
});

test('clearing, undoing and opening a finished chat are not finishes', () => {
  const st = new SessionStore();
  st.applyHook({ ...hook('Stop'), session_id: 's1' });
  st.takeFinished();
  st.dismissRow('s1');
  st.undo();
  st.markViewing(null);
  assert.deepEqual(st.takeFinished(), []);
});

test('a turn is timed from the prompt, across approvals, and ends with the turn', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  const start = c.t;
  c.advance(60_000);
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  c.advance(30_000);
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  assert.equal(st.snapshot().sessions[0].turnStart, start); // the approval did not restart it
  c.advance(10_000);
  st.applyHook(hook('Stop'));
  assert.equal(st.snapshot().sessions[0].turnStart, 0);
  c.advance(5_000);
  st.applyHook(hook('UserPromptSubmit'));
  assert.equal(st.snapshot().sessions[0].turnStart, c.t); // a new turn starts fresh
});

test('lastActive follows hooks and the registry, and a hook that changes nothing is reported as activity', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  assert.equal(st.applyHook(hook('UserPromptSubmit')), true);
  assert.equal(st.takeActivity(), false);
  c.advance(4_000);
  assert.equal(st.applyHook(hook('PostToolUse', { tool_name: 'Read' })), true); // still working, but now reading instead of thinking
  st.takeActivity();
  c.advance(1_000);
  assert.equal(st.applyHook(hook('PostToolUse', { tool_name: 'Grep' })), false); // still working, still reading
  assert.equal(st.snapshot().sessions[0].lastActive, c.t);
  assert.equal(st.takeActivity(), true);
  assert.equal(st.takeActivity(), false); // reported once
  c.advance(4_000);
  st.syncRegistry([{ sessionId: SID, cwd: 'C:\\x\\proj', status: 'busy', statusUpdatedAt: c.t }]);
  assert.equal(st.takeActivity(), true);
  assert.equal(st.snapshot().sessions[0].lastActive, c.t);
  st.syncRegistry([{ sessionId: SID, cwd: 'C:\\x\\proj', status: 'busy', statusUpdatedAt: c.t }]);
  assert.equal(st.takeActivity(), false); // the same timestamp again is not activity
});

test('token totals ride along in the snapshot and only report real changes', () => {
  const st = new SessionStore();
  st.applyHook(hook('UserPromptSubmit'));
  assert.equal(st.snapshot().sessions[0].tokens, null);
  const u = { input: 4, output: 10, cacheWrite: 6, cacheRead: 900 };
  assert.equal(st.setUsage(SID, u), true);
  assert.equal(st.setUsage(SID, { ...u }), false);
  assert.equal(st.snapshot().sessions[0].tokens, 20);
  assert.deepEqual(st.snapshot().sessions[0].usage, u);
  assert.equal(st.setUsage('unknown-chat', u), false);
  assert.deepEqual([...st.ids()], [SID]);
});

test('waits on you and work are timed for the daily summary', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  c.advance(60_000); // working
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  c.advance(30_000); // waiting on you
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  c.advance(10_000); // working again
  st.applyHook(hook('Stop'));
  assert.deepEqual(lengths(st), { waits: [30_000], work: [70_000] });
  assert.deepEqual(st.takeTimes(), { waits: [], work: [] }); // taken once
});

test('a wait that never ends in a resume is not recorded, and muted chats never count as waiting', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  c.advance(60 * 60_000);
  st.applyHook(hook('Stop')); // the question was cancelled and the chat finished
  const ended = lengths(st);
  assert.deepEqual(ended.waits, []);
  assert.deepEqual(ended.work, [0]); // the abandoned hour is not counted as work either

  st.setMuted({ ids: [SID] });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  c.advance(20_000);
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  assert.deepEqual(st.takeTimes().waits, []); // muted: not counted as waiting
  c.advance(5_000);
  st.applyHook(hook('Stop'));
  assert.deepEqual(lengths(st).work, [5_000]); // but the wait is still taken off the work
});

test('dismissing a finished chat does not count as work', () => {
  const st = new SessionStore();
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('Stop'));
  st.takeTimes();
  st.dismissRow(SID);
  assert.deepEqual(st.takeTimes(), { waits: [], work: [] });
});

test('a chat outside Claude Desktop can be focused through its process; Desktop chats are opened, WSL ones are not focusable', () => {
  const st = new SessionStore();
  const A = 'aaaaaaaa-0000-0000-0000-000000000001';
  const B = 'bbbbbbbb-0000-0000-0000-000000000002';
  const C = 'cccccccc-0000-0000-0000-000000000003';
  const D = 'dddddddd-0000-0000-0000-000000000004';
  st.syncRegistry([
    { sessionId: A, name: 'terminal', cwd: 'C:\\term', status: 'idle', pid: 4321, pidDomain: 'win32:laptop', entrypoint: 'cli' },
    { sessionId: B, name: 'desktop', cwd: 'C:\\desk', status: 'idle', pid: 99, pidDomain: 'win32:laptop', hostSessionId: 'local_abc-123' },
    { sessionId: C, name: 'wsl', cwd: '/home/x', status: 'idle', pid: 55, pidDomain: 'wsl:Ubuntu' },
    { sessionId: D, name: 'no pid', cwd: 'C:\\nopid', status: 'idle' },
  ]);
  const by = Object.fromEntries(st.snapshot().sessions.map((s) => [s.name, s]));
  assert.deepEqual([by.terminal.jumpable, by.terminal.terminal], [true, true]);
  assert.deepEqual([by.desktop.jumpable, by.desktop.terminal], [true, false]);
  assert.deepEqual([by.wsl.jumpable, by.wsl.terminal], [false, false]);
  assert.deepEqual([by['no pid'].jumpable, by['no pid'].terminal], [false, false]);
  assert.deepEqual(st.infoOf(A), { sessionId: A, cwd: 'C:\\term', hostSessionId: null, pid: 4321, focusable: true, entrypoint: 'cli', chat: false, state: 'idle', remindAt: 0 });
  assert.equal(st.infoOf('nope'), null);
});

test('a question that turns into an approval is one wait', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  c.advance(20_000);
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  c.advance(10_000);
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  assert.deepEqual(lengths(st).waits, [30_000]);
});

// ---- interrupted chats (Esc fires no Stop) ----
test('an interrupted turn drops to idle a few seconds after the registry shows idle, not 30 s', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  assert.equal(st.snapshot().mood, 'working');
  c.advance(10_000);
  const idleAt = c.now(); // the user pressed Esc here
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
  assert.equal(st.snapshot().mood, 'working', 'the grace has not passed yet');
  c.advance(3_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
  assert.equal(st.snapshot().mood, 'working', 'still inside the grace');
  c.advance(1_500);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
  assert.equal(st.snapshot().mood, 'idle');
});

test('an interrupted turn is neither finished nor an alert', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  st.takeAlerts();
  c.advance(8_000);
  const idleAt = c.now();
  c.advance(5_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
  assert.equal(st.snapshot().mood, 'idle');
  assert.equal(st.takeFinished().length, 0);
  assert.equal(st.takeAlerts().length, 0);
});

test('a normal Stop wins over the registry going idle at the same moment', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  c.advance(10_000);
  const idleAt = c.now();
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]); // the registry is a hair faster than the hook
  c.advance(300);
  st.applyHook(hook('Stop'));
  assert.equal(st.snapshot().mood, 'done');
  c.advance(10_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
  assert.equal(st.snapshot().mood, 'done', 'a finished chat stays finished');
});

test('an idle registry entry from before the prompt does not cancel a new turn', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const idleAt = c.now() - 60_000; // the previous turn ended a minute ago
  st.applyHook(hook('UserPromptSubmit'));
  c.advance(6_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]); // the registry has not flipped to busy yet
  assert.equal(st.snapshot().mood, 'working');
});

test('a pending question or approval is not cleared by an idle registry', () => {
  for (const [event, extra] of [['PermissionRequest', { tool_name: 'Bash' }], ['PreToolUse', { tool_name: 'AskUserQuestion' }]]) {
    const c = clock();
    const st = new SessionStore({ now: c.now });
    st.applyHook(hook('UserPromptSubmit'));
    c.advance(2_000);
    st.applyHook(hook(event, extra));
    const mood = st.snapshot().mood;
    c.advance(1_000);
    const idleAt = c.now();
    c.advance(20_000);
    st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
    assert.equal(st.snapshot().mood, mood);
  }
});

test('an interrupted turn counts its work up to the moment it went idle, not up to when the pet noticed', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  c.advance(10_000);
  const idleAt = c.now();
  c.advance(6_000);
  st.syncRegistry([{ sessionId: SID, name: 'x', status: 'idle', statusUpdatedAt: idleAt }]);
  assert.equal(st.snapshot().mood, 'idle');
  assert.deepEqual(lengths(st).work, [10_000]);
});

test('activityOf gives a coarse category and never the tool name', () => {
  const { activityOf, ACTIVITIES } = require('../src/state');
  assert.equal(activityOf('Edit'), 'type');
  assert.equal(activityOf('Grep'), 'read');
  assert.equal(activityOf('WebSearch'), 'web');
  assert.equal(activityOf('Bash'), 'run');
  assert.equal(activityOf('Agent'), 'think');
  for (const odd of ['mcp__x__secret_tool', 'constructor', '__proto__', '', undefined, null, 42]) assert.equal(activityOf(odd), 'work', String(odd));
  for (const name of ['Edit', 'Read', 'Bash', 'mcp__x__y']) assert.ok(ACTIVITIES.includes(activityOf(name)));
});

test('the snapshot says what the busy chats are doing', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const A = 'aaaaaaaa-1111-2222-3333-444444444444';
  const B = 'bbbbbbbb-1111-2222-3333-444444444444';
  const h = (id, name, extra) => ({ session_id: id, cwd: 'C:\\x\\proj' + id[0], hook_event_name: name, ...extra });
  assert.deepEqual([st.snapshot().doing, st.snapshot().busy], ['', 0]);
  st.applyHook(h(A, 'UserPromptSubmit'));
  assert.equal(st.snapshot().doing, 'think'); // a prompt: Claude is thinking
  c.advance(1000);
  assert.ok(st.applyHook(h(A, 'PreToolUse', { tool_name: 'Edit' })), 'a new activity is a change');
  assert.equal(st.snapshot().doing, 'type');
  assert.equal(st.applyHook(h(A, 'PostToolUse', { tool_name: 'Edit' })), false);
  assert.equal(st.snapshot().doing, 'type'); // the result coming back keeps it
  c.advance(1000);
  st.applyHook(h(B, 'PreToolUse', { tool_name: 'Read' }));
  const s = st.snapshot();
  assert.deepEqual([s.doing, s.busy], ['read', 2]); // the newest hook decides, both chats count
  assert.ok(s.workingSince > 0 && s.workingSince <= c.now());
  st.applyHook(h(B, 'Stop'));
  assert.deepEqual([st.snapshot().doing, st.snapshot().mood], ['', 'done']); // a chat that needs you is not "doing" anything
});

test('muted chats do not count as busy', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('PreToolUse', { tool_name: 'Bash' }));
  assert.equal(st.snapshot().busy, 1);
  st.setMuted({ ids: [SID] });
  const s = st.snapshot();
  assert.deepEqual([s.busy, s.doing, s.mood], [0, '', 'idle']);
});

test('a tool you approved keeps its activity when it starts running', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  assert.equal(st.snapshot().doing, ''); // waiting on you: not "doing" anything
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' })); // you answered
  assert.equal(st.snapshot().doing, 'run');
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  assert.equal(st.snapshot().doing, 'run');
});

test('a real chat shows what it does through PostToolUse, the only tool hook installed for every tool', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  assert.equal(st.snapshot().doing, 'think');
  const seen = [];
  for (const tool of ['Read', 'Edit', 'Bash', 'WebSearch', 'Agent', 'mcp__x__y']) {
    c.advance(500);
    st.applyHook(hook('PostToolUse', { tool_name: tool }));
    seen.push(st.snapshot().doing);
  }
  assert.deepEqual(seen, ['read', 'type', 'run', 'web', 'think', 'work']);
  st.applyHook(hook('Stop'));
  assert.equal(st.snapshot().doing, '');
});

test('answering a question does not change what the chat was doing', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('PostToolUse', { tool_name: 'Edit' }));
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  assert.equal(st.snapshot().mood, 'question');
  st.applyHook(hook('PostToolUse', { tool_name: 'AskUserQuestion' })); // you answered
  assert.deepEqual([st.snapshot().mood, st.snapshot().doing], ['working', 'type']);
});

test('an approval that already ran never brings its activity back after a later question', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' })); // approved and ran
  st.applyHook(hook('Stop'));
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' })); // a new turn that opens with a question
  st.applyHook(hook('PostToolUse', { tool_name: 'AskUserQuestion' }));
  assert.deepEqual([st.snapshot().mood, st.snapshot().doing], ['working', '']);
});

test('nestedContext: a parent knows whether its started chats still run and when its own last turn began', () => {
  const c = clock();
  const s = new SessionStore({ now: c.now });
  const P = 'bbbbbbbb-1111-2222-3333-444444444444';
  const C = 'cccccccc-1111-2222-3333-444444444444';
  const HC = 'local_cccccccc-1111-2222-3333-444444444444';
  s.syncRegistry([{ sessionId: P, hostSessionId: 'local_bbbbbbbb-1111-2222-3333-444444444444', cwd: 'C:/x', name: 'p' }, { sessionId: C, hostSessionId: HC, cwd: 'C:/x', name: 'c' }]);
  s.setChildren(P, new Set([HC]));
  s.applyHook({ session_id: C, hook_event_name: 'UserPromptSubmit' });
  s.applyHook({ session_id: P, hook_event_name: 'UserPromptSubmit' });
  c.advance(5000);
  s.applyHook({ session_id: P, hook_event_name: 'Stop' });
  let ctx = s.nestedContext(P);
  assert.equal(ctx.childrenBusy, true);
  assert.equal(ctx.turnStartAt, c.t - 5000);
  s.applyHook({ session_id: C, hook_event_name: 'Stop' });
  ctx = s.nestedContext(P);
  assert.equal(ctx.childrenBusy, false);
  assert.equal(ctx.lastChildDoneAt, c.t);
  assert.equal(s.nestedContext(C).turnStartAt, c.t - 5000);
});

test('syncRegistry: two files for one chat count once, the newest status wins', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const base = { sessionId: SID, cwd: 'C:\\x\\proj' };
  const stale = { ...base, pid: 1, status: 'busy', statusUpdatedAt: c.t - 60_000 };
  const fresh = { ...base, pid: 2, status: 'idle', statusUpdatedAt: c.t - 50_000 };
  st.syncRegistry([fresh, stale]);
  assert.equal(st.snapshot().sessions.length, 1);
  assert.equal(st.sessions.get(SID).state, 'idle', 'the old busy file does not make the chat work');
  assert.equal(st.sessions.get(SID).pid, 2);
  st.syncRegistry([stale, fresh]);
  assert.equal(st.sessions.get(SID).pid, 2, 'order in the folder does not matter');
});

test('a turn that ends with a question for you is a question, and seeing the chat clears it', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const wrap = (asks) => hook('PostToolUse', { tool_name: 'mcp__ccd_turn__wrap_up', ...(asks ? { asks: true } : {}) });
  st.applyHook(hook('UserPromptSubmit'));
  c.advance(5000);
  st.applyHook(wrap(true));
  st.applyHook(hook('Stop'));
  const s = st.sessions.get(SID);
  assert.equal(s.state, 'question');
  assert.equal(s.lastTurnMs, 5000, 'it still ends the turn');
  assert.equal(s.turnStart, 0);
  st.syncRegistry([{ sessionId: SID, hostSessionId: 'local_x', status: 'idle', statusUpdatedAt: c.t }]);
  assert.equal(s.state, 'question', 'an idle registry does not clear it');
  st.markViewing('local_x');
  st.markViewing('local_x');
  assert.equal(s.state, 'idle', 'seen counts like a finished chat');

  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(wrap(true));
  st.applyHook(hook('Stop'));
  assert.equal(st.dismiss(SID), true, 'jumping to it clears it too');
  assert.equal(s.state, 'idle');

  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(wrap(false));
  st.applyHook(hook('Stop'));
  assert.equal(s.state, 'done', 'a summary without a question is just done');

  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(wrap(true));
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  st.applyHook(hook('Stop'));
  assert.equal(s.state, 'done', 'a question followed by more work does not count');

  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(wrap(true));
  st.applyHook(hook('StopFailure'));
  assert.equal(s.state, 'done');
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('Stop'));
  assert.equal(s.state, 'done', 'an old ask never sticks to a later turn');
});

test('an AskUserQuestion question is not cleared by seeing the chat', () => {
  const st = new SessionStore({ now: clock().now });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  st.syncRegistry([{ sessionId: SID, hostSessionId: 'local_x', status: 'busy', statusUpdatedAt: 1 }]);
  st.markViewing('local_x');
  st.markViewing('local_x');
  assert.equal(st.sessions.get(SID).state, 'question');
  assert.equal(st.dismiss(SID), false);
});

test('registry "waiting": a wait that fires no hook still shows, and ends with the wait', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const reg = (status, waitingFor = '') => st.syncRegistry([{ sessionId: SID, status, waitingFor, statusUpdatedAt: c.t }]);
  st.applyHook(hook('UserPromptSubmit'));
  const s = st.sessions.get(SID);
  c.advance(2000);
  reg('waiting', 'dialog');
  assert.equal(s.state, 'working', 'a dialog the user opened is no reason to call them');
  c.advance(2000);
  reg('waiting', 'input');
  assert.equal(s.state, 'question');
  c.advance(5000);
  reg('busy');
  assert.equal(s.state, 'working', 'answered: the chat runs again');

  c.advance(2000);
  reg('waiting', 'sandbox');
  assert.equal(s.state, 'approval');
  c.advance(5000);
  reg('idle');
  assert.equal(s.state, 'idle', 'cancelled: the wait the registry reported is over');
});

test('registry "waiting" never replaces or clears what a hook said', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  const reg = (status, waitingFor = '') => st.syncRegistry([{ sessionId: SID, status, waitingFor, statusUpdatedAt: c.t }]);
  st.applyHook(hook('UserPromptSubmit'));
  c.advance(1000);
  st.applyHook(hook('PermissionRequest', { tool_name: 'Bash' }));
  const s = st.sessions.get(SID);
  c.advance(1000);
  reg('waiting', 'input');
  assert.equal(s.state, 'approval');
  c.advance(5000);
  reg('idle');
  assert.equal(s.state, 'approval', 'a hook approval is not cleared by an idle registry');
  // an old wait (written before the chat's current state) is ignored
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash' }));
  st.syncRegistry([{ sessionId: SID, status: 'waiting', waitingFor: 'input', statusUpdatedAt: c.t - 10_000 }]);
  assert.equal(s.state, 'working');
});

test('a turn-end question alerts once but never nags, and the x clears it (undoable)', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now, impatientMs: 60_000 });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PostToolUse', { tool_name: 'mcp__ccd_turn__wrap_up', asks: true }));
  st.applyHook(hook('Stop'));
  const s = st.sessions.get(SID);
  assert.equal(s.state, 'question');
  assert.ok(st.alerts.some((a) => a.id === SID && a.state === 'question'), 'one question alert');
  c.advance(10 * 60_000);
  assert.equal(st.tickOverdue(), false, 'never angry');
  assert.equal(st.tickReminders(60_000), false, 'never repeats');
  assert.equal(st.snapshot().sessions[0].overdue, false);
  assert.equal(st.snapshot().sessions[0].turnEndAsk, true);
  assert.equal(st.dismissRow(SID), true);
  assert.equal(s.state, 'idle');
  assert.equal(st.undo(), true);
  assert.equal(s.state, 'question');
  assert.equal(s.turnEndAsk, true, 'undo gives back the same kind of question');
  st.times.waits.length = 0;
  st.applyHook(hook('UserPromptSubmit'));
  assert.deepEqual(st.times.waits, [], 'no wait in the day numbers');
});

test('review fixes: a turn-end question is tagged for the nested filter, counts as finished, and ignores subagent tools', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.applyHook(hook('UserPromptSubmit'));
  st.applyHook(hook('PostToolUse', { tool_name: 'mcp__ccd_turn__wrap_up', asks: true }));
  st.applyHook(hook('PostToolUse', { tool_name: 'Bash', sub: true })); // a background subagent finishing a tool in between
  st.alerts.length = 0;
  st.applyHook(hook('Stop'));
  assert.equal(st.sessions.get(SID).state, 'question');
  assert.deepEqual(st.alerts, [{ id: SID, state: 'question', turnEnd: true }]);
  assert.equal(st.takeFinished().length, 1, 'counts toward finished-today and the celebration');
  // a question that does not end the turn is not tagged
  st.applyHook(hook('UserPromptSubmit'));
  st.alerts.length = 0;
  st.applyHook(hook('PreToolUse', { tool_name: 'AskUserQuestion' }));
  assert.deepEqual(st.alerts, [{ id: SID, state: 'question' }]);
});

test('review fixes: a registry wait answered quickly ends at once, and one seen first while waiting shows', () => {
  const c = clock();
  const st = new SessionStore({ now: c.now });
  st.syncRegistry([{ sessionId: SID, status: 'waiting', waitingFor: 'input', statusUpdatedAt: c.t - 30_000 }]);
  const s = st.sessions.get(SID);
  assert.equal(s.state, 'question', 'already waiting before the pet looked');
  c.advance(300); // the answer comes a moment after the pet noticed
  st.syncRegistry([{ sessionId: SID, status: 'busy', statusUpdatedAt: c.t }]);
  assert.equal(s.state, 'working');
});
