'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { windowOf, gauge } = require('../src/context');
const { createUsage } = require('../src/usage');

const line = (id, model, input, cacheRead = 0, extra = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { id, model, usage: { input_tokens: input, output_tokens: 50, cache_creation_input_tokens: 10, cache_read_input_tokens: cacheRead } } });

test('the context is what the latest message was given, not a sum', () => {
  const u = createUsage();
  assert.equal(u.context(), null);
  u.ingest([line('a', 'claude-opus-5-6', 5, 1000), line('b', 'claude-opus-5-6', 5, 90_000)].join('\n'));
  assert.deepEqual(u.context(), { tokens: 90_015, model: 'claude-opus-5-6' });
});

test('subagents, synthetic lines and lines without a model do not count', () => {
  const u = createUsage();
  u.ingest([line('a', 'claude-opus-5-6', 100), line('b', 'claude-haiku-5-5', 900, 0, { isSidechain: true }), line('c', '<synthetic>', 700), line('d', undefined, 700)].join('\n'));
  assert.equal(u.context().tokens, 110);
});

test('compacting empties it until the next message', () => {
  const u = createUsage();
  u.ingest(line('a', 'claude-opus-5-6', 100));
  assert.equal(u.ingest(JSON.stringify({ type: 'system', subtype: 'compact_boundary' })), true);
  assert.equal(u.context(), null);
  assert.ok(u.totals(), 'the totals stay');
  u.ingest(line('b', 'claude-opus-5-6', 40));
  assert.equal(u.context().tokens, 50);
});

test('a message that only talks about compact_boundary changes nothing', () => {
  const u = createUsage();
  u.ingest(line('a', 'claude-opus-5-6', 100));
  u.ingest(JSON.stringify({ type: 'user', message: { content: 'what is "compact_boundary"' } }));
  assert.equal(u.context().tokens, 110);
});

test('the window comes from the model; an unknown model has none', () => {
  assert.equal(windowOf('claude-opus-5-6'), 1_000_000);
  assert.equal(windowOf('claude-haiku-4-5-20251001'), 200_000);
  assert.equal(windowOf('some-other-model'), 0);
  assert.equal(windowOf('constructor'), 0);
  assert.equal(windowOf(null), 0);
});

test('percentage only when the window is known, amber above 80, never above 100', () => {
  const c = { tokens: 170_000, model: 'claude-haiku-4-5' };
  assert.deepEqual(gauge(c, 'auto'), { tokens: 170_000, percent: 85, high: true });
  assert.deepEqual(gauge(c, '1m'), { tokens: 170_000, percent: 17, high: false });
  assert.equal(gauge({ tokens: 400_000, model: 'claude-opus-5-6' }, '200k').percent, 100);
  assert.deepEqual(gauge({ tokens: 5000, model: 'x' }, 'auto'), { tokens: 5000, percent: null, high: false });
  assert.equal(gauge(c, 'off'), null);
  assert.equal(gauge(null, 'auto'), null);
});
