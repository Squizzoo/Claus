'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const C = require('../src/custom-sounds');

const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(40)]);
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claus-sounds-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (name, buf) => { fs.writeFileSync(path.join(dir, name), buf); return path.join(dir, name); };
  return { dir: path.join(dir, 'kept'), put };
}

test('the content decides, not the extension', () => {
  assert.equal(C.sniff(wav), 'wav');
  assert.equal(C.sniff(Buffer.from('OggS00000000')), 'ogg');
  assert.equal(C.sniff(Buffer.from('ID3000000000')), 'mp3');
  assert.equal(C.sniff(Buffer.from([0xff, 0xfb, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0])), 'mp3');
  assert.equal(C.sniff(Buffer.from([0xff, 0xf1, 0x90, 0, 0, 0, 0, 0, 0, 0, 0, 0])), null, 'AAC');
  assert.equal(C.sniff(Buffer.from('MZ0000000000')), null);
  assert.equal(C.sniff(Buffer.alloc(3)), null);
});

test('a good file is copied under a fixed name and replaces the one before', (t) => {
  const { dir, put } = temp(t);
  assert.deepEqual(C.install(dir, 'done', put('My sound.mp3', wav)), { ext: 'wav', name: 'My sound.mp3' });
  assert.deepEqual(C.install(dir, 'done', put('b.ogg', Buffer.from('OggS00000000'))), { ext: 'ogg', name: 'b.ogg' });
  assert.deepEqual(fs.readdirSync(dir), ['done.ogg']);
  assert.ok(C.read(dir, 'done', { done: { ext: 'ogg', name: 'b.ogg' } }));
  C.remove(dir, 'done');
  assert.equal(C.read(dir, 'done', { done: { ext: 'ogg', name: 'b.ogg' } }), null);
});

test('a refused file leaves the current one alone', (t) => {
  const { dir, put } = temp(t);
  C.install(dir, 'done', put('a.wav', wav));
  assert.match(C.install(dir, 'done', put('x.wav', Buffer.from('hello hello hello'))).error, /not a WAV/);
  assert.match(C.install(dir, 'done', put('big.wav', Buffer.concat([wav, Buffer.alloc(C.MAX_BYTES)]))).error, /1 MB/);
  assert.match(C.install(dir, 'done', path.join(dir, 'none.wav')).error, /could not be read/);
  assert.ok(C.install(dir, '../evil', put('a.wav', wav)).error);
  assert.deepEqual(fs.readdirSync(dir), ['done.wav']);
});

test('settings: only known kinds and extensions', () => {
  assert.deepEqual(C.sanitize({ done: { ext: 'wav', name: 'a.wav' }, question: { ext: '../../x' }, nope: { ext: 'wav' }, approval: { ext: 'mp3' } }), { done: { ext: 'wav', name: 'a.wav' }, approval: { ext: 'mp3', name: '' } });
  assert.deepEqual(C.sanitize('x'), {});
});
