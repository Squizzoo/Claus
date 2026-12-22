'use strict';
// How full a chat's context is: the tokens of its latest message against the context window of the model that wrote it.
// Pure. The counters come from usage.js; only the token count and the model id are used, never any text.

const M = 1_000_000;
const K200 = 200_000;
// Exact model ids (without a date suffix). A model that is not listed shows its tokens but no percentage: a guess would be wrong.
const WINDOWS = {
  'claude-fable-5': M, 'claude-fable-5-1': M, 'claude-fable-5-2': M,
  'claude-mythos-5': M, 'claude-mythos-5-1': M, 'claude-mythos-5-2': M,
  'claude-opus-4-6': M, 'claude-opus-4-7': M, 'claude-opus-4-8': M, 'claude-opus-5': M, 'claude-opus-5-5': M, 'claude-opus-5-6': M,
  'claude-sonnet-4-6': M, 'claude-sonnet-5': M, 'claude-sonnet-5-5': M, 'claude-sonnet-5-6': M,
  'claude-haiku-5-5': M,
  'claude-haiku-4-5': K200,
};
const MODES = [
  { id: 'auto', label: 'By model' },
  { id: '200k', label: '200k tokens' },
  { id: '1m', label: '1M tokens' },
  { id: 'off', label: 'Off' },
];
const HIGH = 80; // percent: from here the bar turns amber

/** The context window of a model in tokens, or 0 when it is not known. */
function windowOf(model) {
  const id = String(model || '').replace(/-\d{8}$/, '').replace(/\[1m\]$/, '');
  return Object.prototype.hasOwnProperty.call(WINDOWS, id) ? WINDOWS[id] : 0;
}

/** What a row shows: {tokens, percent, high}; percent is null when the window is unknown. null = show nothing. */
function gauge(context, mode) {
  if (!context || !(context.tokens > 0) || mode === 'off') return null;
  const size = mode === '200k' ? K200 : mode === '1m' ? M : windowOf(context.model);
  const percent = size ? Math.min(100, Math.round((context.tokens / size) * 100)) : null;
  return { tokens: context.tokens, percent, high: percent !== null && percent > HIGH };
}

module.exports = { WINDOWS, MODES, HIGH, windowOf, gauge };
