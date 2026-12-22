'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const H = require('../src/history');
const { SessionStore } = require('../src/state');
const { chart } = require('../src/renderer/stats');

const day = (d, h = 12) => new Date(2026, 2, d, h);
const MIN = 60_000;

test('days older than 30 go away without a new event', () => {
  const h = [...H.add([], { project: 'c:/a', finished: 1 }, day(1)), ...H.add([], { project: 'c:/b', finished: 1 }, day(2))];
  assert.deepEqual(H.prune(h, day(31)).map((d) => d.day), ['2026-03-02']);
  assert.deepEqual(H.prune(h, new Date(2026, 5, 1)), []);
});

test('events add up per day and per project', () => {
  let h = [];
  h = H.add(h, { project: 'c:/a', finished: 1 }, day(5));
  h = H.add(h, { project: 'c:/a', waitMs: 2 * MIN }, day(5));
  h = H.add(h, { project: 'c:/b', workMs: 9 * MIN }, day(5));
  h = H.add(h, { project: 'c:/a', finished: 1 }, day(6, 0));
  assert.deepEqual(h.map((d) => [d.day, d.finished, d.waits, d.waitMs, d.workMs]), [['2026-03-05', 1, 1, 2 * MIN, 9 * MIN], ['2026-03-06', 1, 0, 0, 0]]);
  const r = H.report(h, day(6));
  assert.equal(r.days.length, 30);
  assert.equal(r.days.at(-1).day, '2026-03-06');
  assert.deepEqual(r.projects.map((p) => [p.label, p.finished]), [['b', 0], ['a', 2]]);
});

test('an abandoned wait is skipped, like in the numbers of today', () => {
  const h = [];
  assert.equal(H.add(h, { project: '', waitMs: 5 * 60 * MIN }, day(5)), h);
  assert.equal(H.add(h, {}, day(5)), h);
});

test('days older than 30 are dropped, and gaps show as empty days', () => {
  let h = H.add([], { project: '', finished: 1 }, new Date(2026, 0, 1));
  h = H.add(h, { project: '', finished: 1 }, new Date(2026, 1, 10));
  assert.deepEqual(h.map((d) => d.day), ['2026-02-10']);
  assert.equal(H.report(h, new Date(2026, 1, 12)).days.filter((d) => d.finished).length, 1);
  assert.equal(H.report(h, new Date(2026, 5, 1)).days.filter((d) => d.finished).length, 0);
});

test('at most 30 projects a day; the rest is counted under Other', () => {
  let h = [];
  for (let i = 0; i < 40; i++) h = H.add(h, { project: `c:/p${i}`, finished: 1 }, day(5));
  assert.equal(h[0].projects.length, 31);
  assert.equal(h[0].projects.find((p) => p.key === '').finished, 10);
  assert.equal(h[0].finished, 40);
  assert.deepEqual(H.sanitize(JSON.parse(JSON.stringify(h))), H.sanitize(h), 'survives the settings file');
  assert.equal(H.sanitize(h)[0].projects.length, 31);
});

test('a damaged file gives a valid history', () => {
  assert.deepEqual(H.sanitize('x'), []);
  assert.deepEqual(H.sanitize([null, { day: '../x' }, { day: '2026-03-05', finished: -4, waitMs: 'a', projects: [{ key: 5 }, { key: '__proto__', finished: 2 }] }]), [
    { day: '2026-03-05', finished: 0, waits: 0, waitMs: 0, workMs: 0, longestMs: 0, projects: [{ key: '__proto__', finished: 2, waits: 0, waitMs: 0, workMs: 0 }] },
  ]);
});

test('an update starts with the numbers of the day it already had', () => {
  const h = H.seed({ day: '2026-03-05', count: 4 }, { day: '2026-03-05', waits: 1, waitMs: 5, longestMs: 5, workMs: 9 });
  assert.equal(h[0].finished, 4);
  assert.equal(h[0].workMs, 9);
  assert.equal(H.seed({ day: '2026-03-06', count: 4 }, { day: '2026-03-05', waits: 1, waitMs: 5, longestMs: 5, workMs: 9 })[0].finished, 0);
  assert.deepEqual(H.seed({ day: '', count: 0 }, { day: '' }), []);
});

test('the store says which project a finish, a wait and work belong to', () => {
  let t = 1_000_000;
  const st = new SessionStore({ now: () => t });
  const hook = (e, extra = {}) => { t += 1000; st.applyHook({ session_id: 'a', cwd: 'C:\\Dev\\Shop\\', hook_event_name: e, ...extra }); };
  hook('UserPromptSubmit');
  hook('PermissionRequest', { tool_name: 'Bash' });
  hook('PostToolUse', { tool_name: 'Bash' });
  hook('Stop');
  assert.deepEqual(st.takeTimes(), { waits: [{ ms: 1000, project: 'c:/dev/shop' }], work: [{ ms: 2000, project: 'c:/dev/shop' }] });
  assert.equal(st.takeFinished()[0].project, 'c:/dev/shop');
});

test('the chart: one measure, a round top, a date under every seventh bar', () => {
  const days = H.lastDays(day(30)).map((d, i) => ({ day: d, finished: i === 29 ? 7 : 0, waitMs: 0, workMs: i === 28 ? 90 * MIN : 0 }));
  const c = chart(days, 'finished');
  assert.deepEqual(c.ticks.map((x) => x.text), ['10', '5', '0']);
  assert.equal(c.bars[29].percent, 70);
  assert.deepEqual(c.bars.filter((b) => b.showDate).map((b) => b.date).at(-1), '30 Mar');
  assert.equal(c.bars.filter((b) => b.showDate).length, 5);
  const w = chart(days, 'work');
  assert.deepEqual(w.ticks.map((x) => x.text), ['2h', '1h', '0']);
  assert.equal(w.bars[28].text, '1h 30m');
  assert.equal(chart(days, 'wait').empty, true);
});
