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

// --- v1.33.0: 金曜の TIPS を道に依らない形に・Codex 別タブの廃止・版ずれの知らせ ---

const fs = require('node:fs');
const os = require('node:os');
const { TIPS, compareVersions, versionNotice } = require('./session-tips.js');

test('TIPS: Supabase だけの決め打ちをやめ、Cloudflare（D1）と2期生の道の両方に当たる', () => {
  const friday = TIPS[5];
  assert.doesNotMatch(friday, /^Supabase RLS は全テーブル/);
  assert.match(friday, /本人以外のデータが見えないか/);
  assert.match(friday, /D1/);
  assert.match(friday, /2期生の道の Supabase/);
});

test('TIPS: 「Codex 別タブ」の案内は残っていない（Claude の中から Codex・最大3往復）', () => {
  assert.strictEqual(TIPS.length, 7);
  for (const t of TIPS) assert.doesNotMatch(t, /別タブ/);
  assert.match(TIPS[3], /Claude の中から Codex の公式プラグイン/);
  assert.match(TIPS[3], /最大3往復/);
});

test('compareVersions(): 版の大小', () => {
  assert.ok(compareVersions('1.32.0', '1.33.0') < 0);
  assert.ok(compareVersions('1.9.0', '1.10.0') < 0);
  assert.strictEqual(compareVersions('1.33.0', '1.33.0'), 0);
  assert.ok(compareVersions('1.34.0', '1.33.0') > 0);
  assert.strictEqual(compareVersions('abc', '1.33.0'), null);
});

function withConfigDir(versionText, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-tips-'));
  try {
    if (versionText !== undefined) fs.writeFileSync(path.join(dir, '.school-starter-version'), versionText);
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('versionNotice(): setup の版が古ければ「setup をもう一度」を返す', () => {
  withConfigDir('1.32.0\n', (dir) => {
    const n = versionNotice(dir, '1.33.0');
    assert.match(n, /1\.33\.0 に更新されています/);
    assert.match(n, /1\.32\.0 のまま/);
    assert.match(n, /\/school-starter:setup をもう一度/);
  });
});

test('versionNotice(): 同じ版・新しい版・setup 未実行・読めない版では何も返さない', () => {
  withConfigDir('1.33.0', (dir) => assert.strictEqual(versionNotice(dir, '1.33.0'), null));
  withConfigDir('1.34.0', (dir) => assert.strictEqual(versionNotice(dir, '1.33.0'), null));
  withConfigDir(undefined, (dir) => assert.strictEqual(versionNotice(dir, '1.33.0'), null));
  withConfigDir('いつか', (dir) => assert.strictEqual(versionNotice(dir, '1.33.0'), null));
  withConfigDir('1.32.0', (dir) => assert.strictEqual(versionNotice(dir, null), null));
});

function runWithConfig(input, dir) {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_CONFIG_DIR: dir },
  });
  assert.strictEqual(r.status, 0);
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}

test('Hook: CLAUDE_CONFIG_DIR の版が古ければ起動時に知らせを末尾に足す（先頭は今までどおり）', () => {
  withConfigDir('0.1.0', (dir) => {
    const ctx = runWithConfig({ source: 'startup', cwd: '/Users/taro/Downloads' }, dir);
    assert.match(ctx, /^【school-starter】ダウンロードフォルダで起動しています/);
    assert.match(ctx, /今日のリマインダー[\s\S]*\/school-starter:setup をもう一度/);
  });
});

test('Hook: /clear のときは版ずれの知らせを出さない（起動時だけ）', () => {
  withConfigDir('0.1.0', (dir) => {
    assert.doesNotMatch(runWithConfig({ source: 'clear', cwd: '/Users/taro/app' }, dir), /setup をもう一度/);
  });
});

// --- v1.34.0: 比べる先は「プラグインの版」と SETUP_VERSION の低いほう ---
// 3つ目の引数は渡さない（配っている SETUP_VERSION そのものを確かめる）
const { SETUP_VERSION } = require('./session-tips.js');

test('SETUP_VERSION: setup が要る最後の版は 1.34.0', () => {
  assert.strictEqual(SETUP_VERSION, '1.34.0');
});

test('versionNotice(): プラグイン 1.34.0・保存 1.33.0 → 知らせる', () => {
  withConfigDir('1.33.0', (dir) => {
    const n = versionNotice(dir, '1.34.0');
    assert.match(n, /1\.34\.0 に更新されています/);
    assert.match(n, /1\.33\.0 のまま/);
    assert.match(n, /\/school-starter:setup をもう一度/);
  });
});

test('versionNotice(): プラグイン 1.34.0・保存 1.34.0 → 知らせない', () => {
  withConfigDir('1.34.0', (dir) => assert.strictEqual(versionNotice(dir, '1.34.0'), null));
});

test('versionNotice(): プラグイン 1.35.0・保存 1.34.0 → 知らせない（setup が要らない版は update だけで届く）', () => {
  withConfigDir('1.34.0', (dir) => assert.strictEqual(versionNotice(dir, '1.35.0'), null));
});

test('versionNotice(): プラグイン 1.35.0 でも、保存が SETUP_VERSION より古ければ知らせる', () => {
  withConfigDir('1.33.0', (dir) => assert.match(versionNotice(dir, '1.35.0'), /1\.35\.0 に更新されています[\s\S]*1\.33\.0 のまま/));
});

test('versionNotice(): SETUP_VERSION が読めない形なら知らせない', () => {
  withConfigDir('1.33.0', (dir) => assert.strictEqual(versionNotice(dir, '1.34.0', 'いつか'), null));
});
