'use strict';
// "One alert when the last chat finishes": while other chats still work, a chat that finishes stays quiet; when the last one is done and it stays
// quiet for a moment, one alert goes out for all of them. Pure: main.js says who works and what time it is.
const { RELAY_WINDOW_MS } = require('./notify');

const SETTLE_MS = 20_000; // longer than RELAY_WINDOW_MS: a parent chat that is woken by its finished chat starts working again within that time
if (SETTLE_MS <= RELAY_WINDOW_MS) throw new Error('all-done must wait longer than a woken parent needs');

function createAllDone({ settleMs = SETTLE_MS } = {}) {
  let batch = new Set(); // chats that finished quietly
  let quietSince = 0;
  return {
    /**
     * Takes the finished alerts that have to wait out of `alerts` and returns the rest. A chat that finishes while nothing else works and
     * nothing is being held back is simply the only one: it alerts as usual.
     */
    filter(alerts, { working }) {
      const isDone = (a) => a.state === 'done' && !a.later;
      const several = new Set(alerts.filter(isDone).map((a) => a.id)).size > 1;
      if (!working && !batch.size && !several) return alerts;
      return alerts.filter((a) => {
        if (!isDone(a)) return true;
        batch.add(a.id);
        quietSince = 0;
        return false;
      });
    },
    /**
     * Call every second. Returns null, or what to say now: {all: true, ids, count} for a group, {all: false, ids} for a chat that turned out to be
     * the only one (the others were stopped). `ids` are the chats you have not looked at yet.
     */
    tick({ now, working, waiting, enabled, isDone }) {
      if (!batch.size) return null;
      if (enabled && (working || waiting)) {
        quietSince = 0;
        return null;
      }
      if (!quietSince) quietSince = now;
      if (enabled && now - quietSince < settleMs) return null;
      const count = batch.size;
      const ids = [...batch].filter(isDone);
      batch = new Set();
      quietSince = 0;
      if (!ids.length) return null;
      return { all: enabled && count > 1, ids, count };
    },
  };
}

module.exports = { SETTLE_MS, createAllDone };
