'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseState, parseForeground, parseStarts, isDesktopPath, ENGINE_PATHS } = require('../src/claude-running');
const { unpacked, helperScript } = require('../src/paths');

test('isDesktopPath: Claude Desktop wherever it is installed, never a Claude Code engine', () => {
  for (const p of [
    'C:\\Program Files\\WindowsApps\\Claude_6.28899.6.0_x64__pzs8sxrjxfjjc\\app\\Claude.exe', // Microsoft Store
    'C:\\Users\\me\\AppData\\Local\\AnthropicClaude\\app-0.14.10\\claude.exe', // the classic installer
    'D:\\Apps\\Claude\\Claude.exe', // somewhere else
  ]) assert.equal(isDesktopPath(p), true, p);
  for (const p of [
    'C:\\Users\\me\\AppData\\Local\\Claude-Data\\claude_pzs8sxrjxfjjc\\claude-code\\2.1.330\\9424831ad51c\\claude.exe', // engine bundled with Desktop
    'C:\\Users\\me\\.local\\bin\\claude.exe', // native Claude Code install
    'C:\\Users\\me\\.local\\share\\claude\\versions\\2.1.0\\claude.exe',
    'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe',
    'C:\\Users\\me\\AppData\\Roaming\\npm\\claude.exe',
    'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Packages\\Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe\\claude.exe',
    'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links\\claude.exe',
    'C:\\Users\\me\\scoop\\shims\\claude.exe',
    'C:\\Program Files\\WindowsApps\\Claude_6\\app\\Claude-helper.exe', // not claude.exe at all
    '', null, undefined,
  ]) assert.equal(isDesktopPath(p), false, String(p));
});

test('every PowerShell helper that looks for Claude Desktop uses the same engine list', () => {
  const root = path.join(__dirname, '..');
  const want = `$EnginePaths = @(${ENGINE_PATHS.map((p) => `'${p}'`).join(', ')})`;
  for (const f of ['src/claude-running.ps1', 'src/chat-watch.ps1', 'src/focus-claude.ps1', 'src/open-chat.ps1', 'scripts/watch-claude.ps1']) {
    const text = fs.readFileSync(path.join(root, f), 'utf8');
    assert.ok(text.includes(want), `${f} has the engine list`);
    assert.ok(text.includes('function Test-ClaudeDesktop'), `${f} has Test-ClaudeDesktop`);
    assert.ok(!text.includes('WindowsApps\\Claude_*'), `${f} no longer looks only for the Store install`);
  }
});

test('parseState: running with a version, not running, or no answer', () => {
  assert.deepEqual(parseState('claude=C:\\Program Files\\WindowsApps\\Claude_6.28899.6.0_x64__abc\\app\\Claude.exe'), { running: true, version: '6.28899.6.0' });
  assert.deepEqual(parseState('claude=C:\\somewhere\\else\\Claude.exe'), { running: true, version: '' });
  assert.deepEqual(parseState('claude=none'), { running: false, version: '' });
  for (const bad of ['', null, undefined, 'unknown', 'fg=1,2,3,4', 'claude=']) assert.equal(parseState(bad), null, String(bad));
});

test('parseForeground: a rectangle in screen pixels', () => {
  assert.deepEqual(parseForeground('fg=100,50,1100,850'), { x: 100, y: 50, width: 1000, height: 800 });
  assert.deepEqual(parseForeground('fg=-1920,0,0,1080'), { x: -1920, y: 0, width: 1920, height: 1080 }); // a monitor left of the primary one
  for (const bad of ['', null, 'fg=none', 'fg=1,2,3', 'fg=5,5,5,9', 'fg=a,b,c,d', 'claude=none']) assert.equal(parseForeground(bad), null, String(bad));
});

test('unpacked points at the asar.unpacked copy and leaves a dev path alone', () => {
  assert.equal(unpacked('C:\\App\\resources\\app.asar\\src\\x.ps1'), 'C:\\App\\resources\\app.asar.unpacked\\src\\x.ps1');
  assert.equal(unpacked('/opt/app/resources/app.asar/src/x.ps1'), '/opt/app/resources/app.asar.unpacked/src/x.ps1');
  assert.equal(unpacked('C:\\Users\\me\\claude-pet\\src\\x.ps1'), 'C:\\Users\\me\\claude-pet\\src\\x.ps1');
  assert.equal(unpacked('C:\\app.asar.unpacked\\src\\x.ps1'), 'C:\\app.asar.unpacked\\src\\x.ps1'); // already unpacked
  assert.ok(helperScript('claude-running.ps1').endsWith('claude-running.ps1'));
});

test('parseStarts: start time per pid, none for a process that is gone, null for no answer', () => {
  const m = parseStarts('p=12372:134413559685089790,1:none,junk,5:');
  assert.equal(m.get(12372), '134413559685089790'); // kept as a string: the number is above 2^53
  assert.equal(m.get(1), '');
  assert.equal(m.size, 2);
  assert.equal(parseStarts('p=').size, 0);
  for (const bad of ['', null, 'unknown', 'claude=none']) assert.equal(parseStarts(bad), null, String(bad));
});
