'use strict';
// The last 30 days as numbers, in total and per project (settings.history). Pure: dates come in as arguments, nothing here reads the clock or the disk.
// Kept per day: counts, lengths and the project key (its folder path in lowercase, as for muting and pinning). Never a chat name.
// Today is in here too, so there is nothing to move over at midnight.
const { dayKey } = require('./celebrate');
const { WAIT_CAP_MS, WORK_CAP_MS } = require('./daily');

const DAYS = 30;
const MAX_PROJECTS = 30; // a day; anything beyond goes to '' ("Other")
const MAX_KEY = 300;
const MAX_COUNT = 99_999;
const MAX_MS = 1000 * 3_600_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const count = (v) => (Number.isInteger(v) ? Math.max(0, Math.min(MAX_COUNT, v)) : 0);
const ms = (v) => (Number.isFinite(v) ? Math.max(0, Math.min(MAX_MS, Math.floor(v))) : 0);
const numbers = (o) => ({ finished: count(o.finished), waits: count(o.waits), waitMs: ms(o.waitMs), workMs: ms(o.workMs) });
const plus = (a, b) => numbers({ finished: a.finished + b.finished, waits: a.waits + b.waits, waitMs: a.waitMs + b.waitMs, workMs: a.workMs + b.workMs });
const ZERO = { finished: 0, waits: 0, waitMs: 0, workMs: 0 };

/** Whatever was read from the settings file, as a valid list of days, oldest first. */
function sanitize(input) {
  const days = new Map();
  for (const d of Array.isArray(input) ? input : []) {
    if (!d || typeof d.day !== 'string' || !DAY.test(d.day)) continue;
    const projects = new Map();
    for (const p of Array.isArray(d.projects) ? d.projects : []) {
      if (p && typeof p.key === 'string' && p.key.length <= MAX_KEY && projects.size <= MAX_PROJECTS) projects.set(p.key, { key: p.key, ...numbers(p) });
    }
    days.set(d.day, { day: d.day, ...numbers(d), longestMs: ms(d.longestMs), projects: [...projects.values()] });
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-DAYS);
}

/** The last `n` calendar days up to `date`, oldest first, as day keys. */
function lastDays(date, n = DAYS) {
  return Array.from({ length: n }, (_, i) => dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - (n - 1 - i))));
}

/** The history without the days that are older than the last 30. */
function prune(history, date) {
  const oldest = lastDays(date)[0];
  return history.filter((d) => d.day >= oldest);
}

/** Adds one event on the day of `date`: {project, finished: 1} or {project, waitMs} or {project, workMs}. Same limits as the day's numbers (daily.js). */
function add(history, event, date) {
  const e = { ...ZERO };
  if (event.finished > 0) e.finished = count(event.finished);
  if (event.waitMs >= 0 && event.waitMs <= WAIT_CAP_MS) {
    e.waits = 1;
    e.waitMs = ms(event.waitMs);
  }
  if (event.workMs > 0) e.workMs = ms(Math.min(event.workMs, WORK_CAP_MS));
  if (!e.finished && !e.waits && !e.workMs) return history;
  const day = dayKey(date);
  const list = prune(history, date);
  const d = list.find((x) => x.day === day) || { day, ...ZERO, longestMs: 0, projects: [] };
  let key = typeof event.project === 'string' && event.project.length <= MAX_KEY ? event.project : '';
  if (key && !d.projects.some((p) => p.key === key) && d.projects.filter((p) => p.key).length >= MAX_PROJECTS) key = '';
  const p = d.projects.find((x) => x.key === key) || { key, ...ZERO };
  const next = { day, ...plus(d, e), longestMs: Math.max(d.longestMs, e.waitMs), projects: [...d.projects.filter((x) => x.key !== key), { key, ...plus(p, e) }] };
  return [...list.filter((x) => x.day !== day), next].sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** The first history of someone who updates: the day's numbers they already had. */
function seed(streak, daily) {
  const day = (daily && daily.day) || (streak && streak.day) || '';
  if (!DAY.test(day)) return [];
  const finished = streak && streak.day === day ? streak.count : 0;
  const d = daily && daily.day === day ? daily : ZERO;
  if (!finished && !d.waits && !d.workMs) return [];
  return sanitize([{ day, finished, waits: d.waits, waitMs: d.waitMs, workMs: d.workMs, longestMs: d.longestMs, projects: [] }]);
}

/** What the settings window shows: 30 days without gaps, and the projects of those days with the most work first. */
function report(history, date) {
  const days = lastDays(date);
  const byDay = new Map(history.map((d) => [d.day, d]));
  const projects = new Map();
  for (const day of days) {
    for (const p of (byDay.get(day) || { projects: [] }).projects) projects.set(p.key, plus(projects.get(p.key) || ZERO, p));
  }
  return {
    days: days.map((day) => {
      const d = byDay.get(day) || { ...ZERO, longestMs: 0 };
      return { day, finished: d.finished, waits: d.waits, waitMs: d.waitMs, longestMs: d.longestMs, workMs: d.workMs };
    }),
    projects: [...projects].map(([key, n]) => ({ key, label: key.split('/').filter(Boolean).pop() || 'Other', ...n }))
      .sort((a, b) => b.workMs - a.workMs || b.finished - a.finished || (a.key < b.key ? -1 : 1)),
  };
}

module.exports = { DAYS, MAX_PROJECTS, sanitize, lastDays, prune, add, seed, report };
