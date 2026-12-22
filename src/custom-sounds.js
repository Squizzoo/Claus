'use strict';
// Your own sound files, one per kind of alert. A chosen file is checked and copied into the pet's own folder (<userData>/sounds/<kind>.<ext>), so it
// keeps working when the original moves. settings.sounds keeps {kind: {ext, name}}; the name is only shown in the settings window.
// The pet page decodes the bytes it gets over IPC; nothing is ever loaded by URL.
const fs = require('fs');
const path = require('path');
const { KINDS } = require('./renderer/sounds');

const MAX_BYTES = 1024 * 1024;
const EXTENSIONS = ['wav', 'mp3', 'ogg'];

/** What a file really is, by its first bytes: 'wav', 'mp3', 'ogg' or null. The extension is not trusted. */
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  const ascii = (from, to) => buf.toString('latin1', from, to);
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE') return 'wav';
  if (ascii(0, 4) === 'OggS') return 'ogg';
  if (ascii(0, 3) === 'ID3') return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xe6) === 0xe2) return 'mp3'; // an MPEG audio layer III frame
  return null;
}

function sanitize(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const kind of KINDS) {
    const v = Object.prototype.hasOwnProperty.call(src, kind) ? src[kind] : null;
    if (v && EXTENSIONS.includes(v.ext)) out[kind] = { ext: v.ext, name: typeof v.name === 'string' ? v.name.slice(0, 80) : '' };
  }
  return out;
}

const fileOf = (dir, kind, ext) => path.join(dir, `${kind}.${ext}`);

/** Removes the copies this module made for one kind. */
function remove(dir, kind) {
  if (!KINDS.includes(kind)) return;
  for (const ext of EXTENSIONS) fs.rmSync(fileOf(dir, kind, ext), { force: true });
}

/** Checks and copies a chosen file. Returns {ext, name}, or {error} with a sentence for the settings window. */
function install(dir, kind, source) {
  if (!KINDS.includes(kind)) return { error: 'Unknown kind of sound.' };
  try {
    const st = fs.statSync(source);
    if (!st.isFile()) return { error: 'That is not a file.' };
    if (st.size > MAX_BYTES) return { error: 'That file is larger than 1 MB. Pick a shorter sound.' };
    const buf = fs.readFileSync(source);
    const ext = sniff(buf);
    if (!ext) return { error: 'That is not a WAV, MP3 or OGG file.' };
    fs.mkdirSync(dir, { recursive: true });
    remove(dir, kind);
    fs.writeFileSync(fileOf(dir, kind, ext), buf);
    return { ext, name: path.basename(source).slice(0, 80) };
  } catch {
    return { error: 'The file could not be read or copied.' };
  }
}

/** The bytes to play for one kind, or null (nothing chosen, or the copy is gone or damaged: the pack's own sound plays). */
function read(dir, kind, sounds) {
  const s = sanitize(sounds)[kind];
  if (!s) return null;
  try {
    const file = fileOf(dir, kind, s.ext);
    if (fs.statSync(file).size > MAX_BYTES) return null;
    const buf = fs.readFileSync(file);
    return sniff(buf) ? buf : null;
  } catch {
    return null;
  }
}

module.exports = { MAX_BYTES, EXTENSIONS, sniff, sanitize, install, remove, read };
