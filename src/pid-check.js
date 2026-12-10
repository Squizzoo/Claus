'use strict';
// Tells a chat's own Claude Code process from a later process that got the same pid. A registry file in ~/.claude/sessions can outlive its
// process (a crash, a killed terminal), and Windows hands pids out again, so "a process with this pid exists" is not enough.
// Each file records when its process started (`procStart`); the helper reports when the process with that pid started; they must match.
//
// The registry poll is synchronous and runs every 2 s, so this never waits: keep() answers from what is known, and refresh() asks the
// helper in the background about pairs it has not seen (or has not checked for a while). Whatever cannot be checked is kept, as before.
const { sameStart } = require('./registry');

const RECHECK_MS = 30_000;

/**
 * `ask(pids)` resolves with Map(pid -> start time string, '' when unreadable) or null (helper failed). `onChange()` runs when a verdict
 * changes, so the caller can read the registry again at once.
 */
function createPidCheck({ ask, onChange = () => {}, now = Date.now, recheckMs = RECHECK_MS } = {}) {
  const verdicts = new Map(); // `${pid}:${procStart}` -> { same, at }
  let asking = false;

  const checkable = (e) => Boolean(e && Number.isInteger(e.pid) && e.pid > 0 && e.procStart && !String(e.pidDomain || '').startsWith('wsl:'));
  const keyOf = (e) => `${e.pid}:${e.procStart}`;

  /** Keep this registry entry? False only when the pid is known to belong to another process now. */
  function keep(e) {
    if (!checkable(e)) return true;
    const v = verdicts.get(keyOf(e));
    return !v || v.same;
  }

  /** Forget pairs that are gone and ask about new or due ones. Returns the promise of the ask (for tests), or null when nothing was asked. */
  function refresh(entries) {
    const list = (entries || []).filter(checkable);
    const live = new Set(list.map(keyOf));
    for (const k of verdicts.keys()) if (!live.has(k)) verdicts.delete(k);
    if (asking) return null;
    const t = now();
    const due = list.filter((e) => {
      const v = verdicts.get(keyOf(e));
      return !v || (v.same && t - v.at >= recheckMs); // a different process stays different: no need to ask again
    });
    if (!due.length) return null;
    asking = true;
    return Promise.resolve()
      .then(() => ask([...new Set(due.map((e) => e.pid))]))
      .then((starts) => {
        if (!starts) return;
        let changed = false;
        for (const e of due) {
          if (!starts.has(e.pid)) continue;
          const actual = starts.get(e.pid);
          const same = actual === '' ? true : sameStart(e.procStart, actual); // unreadable (another user's process, access denied): keep
          const before = verdicts.get(keyOf(e));
          if (!before || before.same !== same) changed = true;
          verdicts.set(keyOf(e), { same, at: now() });
        }
        if (changed) onChange();
      })
      .catch(() => {})
      .finally(() => {
        asking = false;
      });
  }

  return { keep, refresh, size: () => verdicts.size };
}

module.exports = { createPidCheck, RECHECK_MS };
