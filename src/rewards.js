'use strict';
// Rewards for days in a row with a finished chat (settings.rewards). A weekend without one does not break the run, and what was unlocked once stays unlocked.
// Pure: dates come in as arguments. (settings.streak is something else: the number of chats finished today.)
const { dayKey } = require('./celebrate');

const REWARDS = [
  { days: 3, slot: 'accessory', id: 'halo', label: 'Halo' },
  { days: 7, slot: 'accessory', id: 'headphones', label: 'Headphones' },
  { days: 14, slot: 'skin', id: 'gold', label: 'Gold' },
];
const EMPTY = { lastDay: '', run: 0, best: 0 };
const MAX_DAYS = 36_500;

function sanitize(input) {
  const src = input && typeof input === 'object' ? input : {};
  const n = (v) => (Number.isInteger(v) ? Math.max(0, Math.min(MAX_DAYS, v)) : 0);
  if (typeof src.lastDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(src.lastDay)) return { ...EMPTY, best: n(src.best) };
  return { lastDay: src.lastDay, run: n(src.run), best: Math.max(n(src.best), n(src.run)) };
}

/** Is there no working day without a finished chat between `lastDay` and `date`? */
function unbroken(lastDay, date) {
  const [y, m, d] = lastDay.split('-').map(Number);
  const today = dayKey(date);
  for (let i = 1; i <= 3; i++) { // at most a Saturday and a Sunday in between
    const day = new Date(y, m - 1, d + i);
    if (dayKey(day) === today) return true;
    if (day.getDay() !== 0 && day.getDay() !== 6) return false;
  }
  return false;
}

/** A chat finished on the day of `date`. */
function bump(rewards, date) {
  const r = sanitize(rewards);
  const day = dayKey(date);
  if (r.lastDay && day <= r.lastDay) return r; // counted already (or the clock went back)
  const run = r.lastDay && unbroken(r.lastDay, date) ? r.run + 1 : 1;
  return { lastDay: day, run, best: Math.max(r.best, run) };
}

/** The run as of `date`: 0 once a working day was missed. */
function currentRun(rewards, date) {
  const r = sanitize(rewards);
  return r.lastDay && (r.lastDay >= dayKey(date) || unbroken(r.lastDay, date)) ? r.run : 0;
}

const locked = (rewards) => REWARDS.filter((w) => w.days > rewards.best);

/** The look without anything that is still locked: such a value falls back to what `base` has. */
function enforce(look, rewards, base) {
  const out = { ...look };
  for (const w of locked(rewards)) if (out[w.slot] === w.id) out[w.slot] = base[w.slot] === w.id ? (w.slot === 'skin' ? 'default' : 'none') : base[w.slot];
  return out;
}

/** What the settings window shows. */
function describe(rewards, date) {
  const r = sanitize(rewards);
  const next = locked(r)[0];
  const run = currentRun(r, date);
  const days = (n) => `${n} day${n === 1 ? '' : 's'}`;
  return {
    locked: Object.fromEntries(locked(r).map((w) => [w.id, `${w.label}: unlocks after ${w.days} days in a row with a finished chat`])),
    text: `${days(run)} in a row with a finished chat${next ? `. ${next.label} unlocks at ${next.days}.` : '. Everything is unlocked.'} Weekends may be skipped.`,
  };
}

module.exports = { REWARDS, EMPTY, sanitize, bump, currentRun, enforce, describe };
