'use strict';
// The global shortcut that jumps to the chat that needs you most. Pure: the choices, and which chat is next; main.js registers it and jumps.

// No Ctrl+Alt+letter: on a Polish (and many another) keyboard that is AltGr, so it would swallow a letter people type.
const HOTKEYS = [
  { id: 'off', label: 'Off' },
  { id: 'Control+Shift+F9', label: 'Ctrl+Shift+F9' },
  { id: 'Control+Alt+F9', label: 'Ctrl+Alt+F9' },
  { id: 'Control+Shift+F12', label: 'Ctrl+Shift+F12' },
];
const VISIT_MS = 60_000; // pressing again within this time moves on; after it the round starts over
const URGENCY = ['approval', 'question', 'done'];

/** Picks the chats one after the other: approvals, then questions, then finished ones, the longest waiting first. */
function createRound() {
  const visited = new Map(); // id -> {since, at}: opened by the shortcut a moment ago and still waiting
  return {
    /** The id of the next chat to open, or null when nothing that can be opened needs you. */
    next(rows, now) {
      const pool = rows
        .filter((r) => URGENCY.includes(r.state) && !r.muted && !r.remindAt && r.jumpable)
        .sort((a, b) => URGENCY.indexOf(a.state) - URGENCY.indexOf(b.state) || a.since - b.since);
      if (!pool.length) return null;
      const seen = (r) => {
        const v = visited.get(r.id);
        return Boolean(v) && v.since === r.since && now - v.at < VISIT_MS;
      };
      let pick = pool.find((r) => !seen(r));
      if (!pick) {
        visited.clear(); // every one had its turn: start again
        pick = pool[0];
      }
      visited.set(pick.id, { since: pick.since, at: now });
      return pick.id;
    },
  };
}

module.exports = { HOTKEYS, VISIT_MS, createRound };
