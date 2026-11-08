#!/usr/bin/env node
/**
 * Hook 回帰テスト: session-tips.js（ダウンロードフォルダの注意）
 *
 * 実行: `npm run test:hooks` または `node --test plugins/school-starter/scripts/session-tips.test.js`
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');
const { isInDownloads } = require('./session-tips.js');

const HOOK_PATH = path.join(__dirname, 'session-tips.js');

function run(input) {
  const r = spawnSync(process.execPath, [HOOK_PATH], { input: JSON.stringify(input), encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : null;
}

const IN = [
  ['/Users/taro/Downloads', 'Mac'],
  ['/Users/taro/Downloads/my-app', 'Mac の中のフォルダ'],
  ['/home/taro/downloads', 'Linux 小文字'],
  ['C:\\Users\\Taro\\Downloads', 'Windows'],
  ['C:\\Users\\Taro\\OneDrive\\Downloads\\app', 'Windows の OneDrive 配下'],
  ['C:\\Users\\Taro\\OneDrive\\ダウンロード', 'Windows の日本語名'],
  ['/mnt/c/Users/Taro/Downloads', 'WSL'],
];

const OUT = [
  ['/Users/taro/claude-code-projects/my-app', '作業用フォルダ'],
  ['/Users/taro/Desktop', 'デスクトップ'],
  ['/Users/taro/projects/downloads-manager', 'フォルダ名の一部に downloads'],
  ['C:\\Users\\Taro\\Documents\\app', 'Windows のドキュメント'],
  ['', '空'],
];

for (const [dir, label] of IN) {
  test(`ダウンロードと判定: ${label}`, () => assert.strictEqual(isInDownloads(dir), true));
}
for (const [dir, label] of OUT) {
  test(`ダウンロードではない: ${label}`, () => assert.strictEqual(isInDownloads(dir), false));
}

test('ダウンロードで起動すると注意が先頭に出て、今日のリマインダーも残る', () => {
  const ctx = run({ source: 'startup', cwd: '/Users/taro/Downloads' });
  assert.match(ctx, /^【school-starter】ダウンロードフォルダで起動しています/);
  assert.match(ctx, /今日のリマインダー/);
});

test('ふつうのフォルダでは注意を出さない', () => {
  const ctx = run({ source: 'startup', cwd: '/Users/taro/claude-code-projects/app' });
  assert.doesNotMatch(ctx, /ダウンロードフォルダ/);
  assert.match(ctx, /今日のリマインダー/);
});

test('clear でも注意を出す', () => {
  assert.match(run({ source: 'clear', cwd: '/Users/taro/Downloads' }), /ダウンロードフォルダ/);
});

test('resume では何も出さない', () => {
  assert.strictEqual(run({ source: 'resume', cwd: '/Users/taro/Downloads' }), null);
});
