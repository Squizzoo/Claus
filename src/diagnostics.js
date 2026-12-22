'use strict';
// "Copy diagnostics": a short text to paste into a bug report. Pure: main.js hands in the facts, this decides what may be in it.
// Never in here: chat names, session ids, folders, tool names, file paths, error texts (they can hold a path). Chats are called "chat 1", "chat 2".

const { newestPerSession } = require('./registry');

const MAX_EVENTS = 50;
const WORD = /^[A-Za-z][A-Za-z_-]{0,39}$/;
const word = (v) => (typeof v === 'string' && WORD.test(v) ? v : '?');

/** The last events, kept in memory only: which hook came in for which chat, and what the registry said about it. */
function createEvents({ max = MAX_EVENTS } = {}) {
  const events = []; // {at, id, text, n}: n times in a row for that chat, the last time at `at`
  const known = new Map(); // id -> what the registry said last
  const add = (at, id, text) => {
    // A busy chat sends the same hook for every tool: that is one line with a count, or it would push the rare events out.
    const last = events.findLastIndex((e) => e.id === id);
    const n = last >= 0 && events[last].text === text ? events.splice(last, 1)[0].n + 1 : 1;
    events.push({ at, id, text, n });
    if (events.length > max) events.shift();
  };
  return {
    /** A hook, and the state the chat has after it. */
    hook(p, state, at) {
      add(at, String(p.session_id), `hook ${word(p.hook_event_name)}${p.notification_type ? ` (${word(p.notification_type)})` : ''}${p.sub ? ' from a subagent' : ''} -> ${state ? word(state) : 'gone'}`);
    },
    /** The registry as it is read every two seconds: only a change of status is an event. */
    registry(entries, at) {
      const seen = new Set();
      for (const e of newestPerSession(entries)) { // two files for one chat would look like a change on every read
        const id = String(e.sessionId);
        const now = `${e.status ? word(e.status) : 'none'}${e.waitingFor ? ` (${word(e.waitingFor)})` : ''}`;
        seen.add(id);
        if (known.get(id) !== now) add(at, id, `registry ${known.get(id) || 'new'} -> ${now}`);
        known.set(id, now);
      }
      for (const id of [...known.keys()]) {
        if (seen.has(id)) continue;
        known.delete(id);
        add(at, id, 'registry -> closed');
      }
    },
    list: () => events.slice(),
  };
}

const two = (n) => String(n).padStart(2, '0');
const clock = (ms) => {
  const d = new Date(ms);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
};
const flat = (o) => Object.entries(o || {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => `${k}=${v}`).join(' ');

/**
 * facts: {version, packaged, portable, electron, windows, claude, jump: {status, failures}, hooks: {exists, installed, total}, sessions, notify, system, place, displays, events}.
 * `sessions` are snapshot rows; only their state and flags are counted.
 */
function report(f) {
  const count = (test) => f.sessions.filter(test).length;
  const states = {};
  for (const s of f.sessions) states[s.state] = (states[s.state] || 0) + 1;
  const numbers = new Map();
  const nameOf = (id) => {
    if (!numbers.has(id)) numbers.set(id, `chat ${numbers.size + 1}`);
    return numbers.get(id);
  };
  const { snoozeUntil: _s, ...notify } = f.notify || {};
  return [
    `Claus ${f.version}${f.portable ? ' (portable)' : f.packaged ? '' : ' (from source)'}, Electron ${f.electron}, Windows ${f.windows}, screens: ${f.displays}`,
    `Claude Desktop ${f.claude || 'version not known'}, opening chats: ${f.jump.status}, misses in a row: ${f.jump.failures}`,
    `Hooks: ${f.hooks.exists ? `${f.hooks.installed} of ${f.hooks.total} installed` : 'settings file missing or unreadable'}`,
    `Chats: ${f.sessions.length}${f.sessions.length ? ` (${Object.entries(states).map(([k, n]) => `${n} ${k}`).join(', ')})` : ''}, muted: ${count((s) => s.muted)}, put aside: ${count((s) => s.remindAt)}, not in Claude Desktop: ${count((s) => !s.jumpable || s.terminal)}`,
    `Notifications: ${flat(notify)}`,
    `System: ${flat(f.system)}`,
    `Window: ${flat(f.place)}`,
    '',
    `Last ${f.events.length} events:`,
    ...f.events.map((e) => `${clock(e.at)} ${nameOf(e.id)}: ${e.text}${e.n > 1 ? ` (x${e.n})` : ''}`),
  ].join('\n');
}

module.exports = { MAX_EVENTS, createEvents, report };
