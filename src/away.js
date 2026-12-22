'use strict';
// "While you were away": nobody is at the computer, so alerts are kept instead of played, and one summary goes out when you are back.
// Pure (no Electron, no clock): main.js says how long the computer has been idle and whether the screen is locked.

const AWAY = [
  { min: 0, label: 'Off' },
  { min: 5, label: 'After 5 minutes' },
  { min: 10, label: 'After 10 minutes' },
  { min: 15, label: 'After 15 minutes' },
];

/** Nobody is there: no mouse or keyboard for the chosen time, or the screen is locked. Never while the setting is off. */
function isAway({ limitMin, idleSec, locked }) {
  if (!(limitMin > 0)) return false;
  return Boolean(locked) || (Number.isFinite(idleSec) && idleSec >= limitMin * 60);
}

const WORDS = { done: ['finished', 'finished'], question: ['question', 'questions'], approval: ['approval', 'approvals'] };
const ORDER = ['approval', 'question', 'done'];
const stillNeedsYou = (r) => ORDER.includes(r.state) && !r.muted && !r.remindAt;

/** "While you were away: 1 approval, 2 finished", or '' when nothing is left. */
function describe(rows) {
  const parts = ORDER.map((k) => [k, rows.filter((r) => r.state === k).length]).filter(([, n]) => n > 0);
  return parts.length ? `While you were away: ${parts.map(([k, n]) => `${n} ${WORDS[k][n === 1 ? 0 : 1]}`).join(', ')}` : '';
}

function createAway() {
  let away = false;
  let held = new Set(); // chats with an alert that was kept back
  let noted = new Set(); // the chats of the last summary, shown in the list until it was looked at
  const pick = (ids, rows) => rows.filter((r) => ids.has(r.id) && stillNeedsYou(r));
  return {
    isAway: () => away,
    /** Returns 'left' or 'back' at the moment that changes, else null. */
    update(now) {
      const next = isAway(now);
      if (next === away) return null;
      away = next;
      return away ? 'left' : 'back';
    },
    hold(ids) {
      for (const id of ids) held.add(id);
    },
    /** Call once when back, with the rows of the snapshot: what still needs you out of everything kept back, as {text, states}, or null. */
    takeReturn(rows) {
      const left = pick(held, rows);
      held = new Set();
      if (!left.length) return null;
      for (const r of left) noted.add(r.id);
      return { text: describe(left), states: [...new Set(left.map((r) => r.state))] };
    },
    /** The line for the list header; it shrinks as you deal with the chats. */
    note(rows) {
      return noted.size ? describe(pick(noted, rows)) : '';
    },
    /** The list was open and is closed again: the line has been read. */
    clearNote() {
      noted = new Set();
    },
  };
}

module.exports = { AWAY, isAway, describe, createAway };
