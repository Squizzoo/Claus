'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readRegistry, newestPerSession, sameStart } = require('../src/registry');
const { createPidCheck } = require('../src/pid-check');

function dirWith(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claus-reg-'));
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof body === 'string' ? body : JSON.stringify(body));
  return dir;
}

const file = (pid, extra = {}) => ({ pid, sessionId: `s-${pid}`, cwd: 'C:\\x\\proj', kind: 'interactive', status: 'idle', statusUpdatedAt: 10, ...extra });

test('readRegistry keeps procStart as a string and hands the entry to alive()', () => {
  const dir = dirWith({
    '100.json': file(100, { procStart: '134413559685089790', updatedAt: 20, startedAt: 5 }),
    '200.json': file(200, { procStart: 134413559685089790 }), // a number in the file: rounded already, still a digit string
    '300.json': file(300, { kind: 'background' }),
    '300.abc.key': 'secret',
    '400.json': '{ not json',
  });
  const seen = [];
  const out = readRegistry(dir, { alive: (pid, e) => (seen.push([pid, e.sessionId]), true) });
  assert.deepEqual(out.map((e) => e.pid).sort(), [100, 200]);
  const a = out.find((e) => e.pid === 100);
  assert.equal(a.procStart, '134413559685089790');
  assert.equal(a.updatedAt, 20);
  assert.equal(a.startedAt, 5);
  assert.match(out.find((e) => e.pid === 200).procStart, /^\d+$/);
  assert.ok(seen.some(([pid, id]) => pid === 100 && id === 's-100'));
});

test('readRegistry: a waiting chat says why as a fixed word, never the text', () => {
  const dir = dirWith({
    '1.json': file(1, { status: 'waiting', waitingFor: 'input needed' }),
    '2.json': file(2, { status: 'waiting', waitingFor: 'dialog open' }),
    '3.json': file(3, { status: 'waiting', waitingFor: 'answer: something a dialog says' }),
    '4.json': file(4, { status: 'busy', waitingFor: 'input needed' }),
  });
  const by = Object.fromEntries(readRegistry(dir, { alive: () => true }).map((e) => [e.pid, e.waitingFor]));
  assert.deepEqual(by, { 1: 'input', 2: 'dialog', 3: 'other', 4: '' });
});

test('newestPerSession: one entry per chat, the newest status wins', () => {
  const old = { sessionId: 'a', pid: 1, status: 'busy', statusUpdatedAt: 100 };
  const fresh = { sessionId: 'a', pid: 2, status: 'idle', statusUpdatedAt: 200 };
  const other = { sessionId: 'b', pid: 3, statusUpdatedAt: 50 };
  assert.deepEqual(newestPerSession([fresh, old, other]).map((e) => e.pid), [2, 3]);
  assert.deepEqual(newestPerSession([old, fresh, other]).map((e) => e.pid), [2, 3]);
  // same status time: the one updated last, then started last
  const t1 = { sessionId: 'c', pid: 4, statusUpdatedAt: 5, updatedAt: 9 };
  const t2 = { sessionId: 'c', pid: 5, statusUpdatedAt: 5, updatedAt: 7, startedAt: 99 };
  assert.deepEqual(newestPerSession([t2, t1]).map((e) => e.pid), [4]);
});

test('sameStart compares exact file times as strings, with one second of slack', () => {
  assert.equal(sameStart('134413559685089790', '134413559685089790'), true);
  assert.equal(sameStart('134413559685089790', '134413559685089791'), true); // Number() would not even see this difference
  assert.equal(sameStart('134413559685089790', '134413559695089791'), false); // just over a second later
  assert.equal(sameStart('134413559685089790', '134413558913796783'), false);
  for (const bad of ['', 'none', null, undefined, '12a']) assert.equal(sameStart('134413559685089790', bad), false, String(bad));
});

test('pid check: an entry whose pid now belongs to another process is dropped, unknown ones are kept', async () => {
  let t = 0;
  let changes = 0;
  const answers = new Map([[10, '134413559685089790'], [20, '134413500000000000'], [30, '']]);
  let asked = [];
  const check = createPidCheck({ ask: async (pids) => (asked = pids, answers), onChange: () => changes++, now: () => t, recheckMs: 1000 });
  const mine = { pid: 10, procStart: '134413559685089790' };
  const reused = { pid: 20, procStart: '134413559685089790' };
  const unreadable = { pid: 30, procStart: '134413559685089790' };
  const old = { pid: 40 }; // no procStart: cannot be checked
  const wsl = { pid: 20, procStart: '5', pidDomain: 'wsl:Ubuntu' };
  const all = [mine, reused, unreadable, old, wsl];
  assert.ok(all.every(check.keep), 'nothing is dropped before the helper answered');
  await check.refresh(all);
  assert.deepEqual(asked.sort(), [10, 20, 30]);
  assert.equal(changes, 1);
  assert.deepEqual(all.filter(check.keep), [mine, unreadable, old, wsl]);
  assert.equal(check.refresh(all), null, 'nothing is due yet');
  t = 1500;
  await check.refresh(all);
  assert.deepEqual(asked.sort(), [10, 30], 'known good pairs are checked again, a different process is not');
  await check.refresh([mine]);
  assert.equal(check.size(), 1, 'pairs that left the registry are forgotten');
});

test('pid check: a failing helper keeps everything', async () => {
  const check = createPidCheck({ ask: async () => null });
  const e = { pid: 10, procStart: '1' };
  await check.refresh([e]);
  assert.equal(check.keep(e), true);
  const throwing = createPidCheck({ ask: async () => { throw new Error('x'); } });
  await throwing.refresh([e]);
  assert.equal(throwing.keep(e), true);
});

test('readRegistry only keeps a procStart that can be a Windows file time', () => {
  const dir = dirWith({
    '1.json': file(1, { procStart: '1796882370529' }), // epoch ms: another unit, not checkable
    '2.json': file(2, { procStart: '99999999999999999999' }),
    '3.json': file(3, { procStartFt: '134413559685089790', procStart: '12345' }),
  });
  const by = Object.fromEntries(readRegistry(dir, { alive: () => true }).map((e) => [e.pid, e.procStart]));
  assert.deepEqual(by, { 1: '', 2: '', 3: '134413559685089790' });
});
