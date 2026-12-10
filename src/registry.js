'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const DIR = process.env.CLAUDE_PET_SESSIONS_DIR || path.join(os.homedir(), '.claude', 'sessions');

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM'; // exists, but not ours to signal
  }
}

const num = (v) => (Number.isFinite(v) ? v : 0);
// A process start time as Windows writes it (100 ns since 1601). It is above 2^53, so it stays a string: Number() would round it.
// Only a value that can be such a time (years 2000 to 2100) is kept: a start time in any other unit cannot be checked, and checking it
// anyway would drop every chat.
const FILETIME_MIN = 125911584000000000n; // 2000-01-01
const FILETIME_MAX = 157469184000000000n; // 2100-01-01
const startOf = (j) => {
  const v = j.procStartFt ?? j.procStart;
  if ((typeof v !== 'string' && typeof v !== 'number') || !/^\d{1,20}$/.test(String(v))) return '';
  const n = BigInt(String(v));
  return n >= FILETIME_MIN && n <= FILETIME_MAX ? String(v) : '';
};

// Why a chat with status "waiting" waits, as a fixed word. The reason text of Claude Code is never kept as such.
const WAITING = { 'input needed': 'input', 'sandbox request': 'sandbox', 'worker request': 'worker', 'goal proposal': 'goal', 'dialog open': 'dialog' };
const waitingOf = (s) => (typeof s === 'string' ? WAITING[s] || 'other' : '');

/**
 * Reads the live-session registry Claude Code keeps in ~/.claude/sessions/<pid>.json.
 * Only metadata fields are read; the neighbouring *.key files are never touched.
 * `alive(pid, entry)` and `domain` let the WSL reader (src/wsl.js) check pids inside a distro and tag its chats; main.js also uses `alive`
 * to drop a file whose pid now belongs to another process (its start time differs from `procStart`).
 */
function readRegistry(dir = DIR, { alive = pidAlive, domain = '' } = {}) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    let j;
    try {
      j = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    } catch {
      continue; // being rewritten right now; next poll gets it
    }
    if (!j || typeof j !== 'object') continue;
    if (j.kind && j.kind !== 'interactive') continue;
    const entry = {
      sessionId: j.sessionId,
      name: j.name,
      cwd: j.cwd,
      status: j.status,
      waitingFor: j.status === 'waiting' ? waitingOf(j.waitingFor) : '',
      statusUpdatedAt: j.statusUpdatedAt,
      updatedAt: num(j.updatedAt),
      startedAt: num(j.startedAt),
      hostSessionId: j.hostSessionId,
      entrypoint: j.entrypoint,
      pid: j.pid,
      procStart: startOf(j),
      pidDomain: j.pidDomain || domain || undefined, // a WSL chat is never a Windows pid, even when the file does not say
    };
    if (!alive(j.pid, entry)) continue;
    out.push(entry);
  }
  return out;
}

/** One entry per chat: when two files name the same sessionId, the one whose status changed last (then updated, then started last) wins. */
function newestPerSession(entries) {
  const best = new Map();
  const key = (e) => [num(e.statusUpdatedAt), num(e.updatedAt), num(e.startedAt)];
  const newer = (a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] > kb[i];
    return false;
  };
  const rest = [];
  for (const e of entries) {
    if (!e || typeof e.sessionId !== 'string') {
      rest.push(e);
      continue;
    }
    const had = best.get(e.sessionId);
    if (!had || newer(e, had)) best.set(e.sessionId, e);
  }
  return [...best.values(), ...rest];
}

/** Is `actual` (a start time the system reports) the same process start as `recorded` (procStart of the file)? 1 s of slack; strings, never Number(). */
function sameStart(recorded, actual) {
  if (!/^\d{1,20}$/.test(String(recorded)) || !/^\d{1,20}$/.test(String(actual))) return false;
  const d = BigInt(recorded) - BigInt(actual);
  return d >= -10_000_000n && d <= 10_000_000n;
}

module.exports = { readRegistry, newestPerSession, sameStart, pidAlive, DIR };
