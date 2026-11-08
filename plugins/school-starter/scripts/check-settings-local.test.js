#!/usr/bin/env node
/**
 * Hook 回帰テスト: check-settings-local.js
 *
 * 実行: `npm run test:hooks` または `node --test plugins/school-starter/scripts/check-settings-local.test.js`
 * 前提: Node 18+（node:test 利用）・git
 *
 * 一時フォルダに本物の git リポジトリを作り、次の場合を確かめる:
 *   - git でないフォルダ / 追跡なし・直書きなし → 何も言わない
 *   - 追跡されている → 追跡を外す提案
 *   - 追跡なし・直書きあり → ルールを消す提案（件数と種類だけ）
 *   - 追跡あり・直書きあり → キーの作り直しも提案
 *   - どの場合も値そのものは出力しない
 */

const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');

const HOOK_PATH = path.join(__dirname, 'check-settings-local.js');
const SECRET = 'Fake9Pass';
const TOKEN = 'sbp' + '_' + 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0';

// 受講生のグローバル設定・除外リスト（~/.config/git/ignore）に左右されないようにする
const ISOLATED_ENV = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, XDG_CONFIG_HOME: fs.mkdtempSync(path.join(os.tmpdir(), 'xdg-')) };

function mkdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'check-settings-local-'));
}

function gitInit(dir) {
  const g = (...a) =>
    execFileSync('git', a, { cwd: dir, stdio: 'ignore', env: ISOLATED_ENV });
  g('init', '-q');
  g('config', 'user.email', 'test@example.com');
  g('config', 'user.name', 'test');
  return g;
}

function writeSettings(dir, allow) {
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.claude', 'settings.local.json'),
    JSON.stringify({ permissions: { allow } }, null, 2)
  );
}

function run(cwd, source = 'startup') {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ source, cwd }),
    encoding: 'utf8',
    env: ISOLATED_ENV,
  });
  assert.strictEqual(r.status, 0, 'SessionStart は必ず exit 0');
  if (!r.stdout) return null;
  return JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
}

const CLEAN = ['Bash(npm run dev)', 'Bash(PGPASSWORD="$PGPASSWORD" psql:*)'];
const DIRTY = [
  'Bash(npm run dev)',
  `Bash(PGPASSWORD="${SECRET}" psql -h db.example.com:*)`,
  `Bash(curl -H "Authorization: Bearer ${TOKEN}" https://api.supabase.com:*)`,
];

test('git でないフォルダ・ファイル無し → 何も言わない', () => {
  assert.strictEqual(run(mkdir()), null);
});

test('git でないフォルダでも直書きがあれば知らせる', () => {
  const dir = mkdir();
  writeSettings(dir, DIRTY);
  const ctx = run(dir);
  assert.ok(ctx);
  assert.match(ctx, /2 件/);
  assert.doesNotMatch(ctx, /gitignore/, 'リポジトリが無いので .gitignore の話はしない');
});

test('env 欄だけに値がある → ルールではないので数えない', () => {
  const dir = mkdir();
  gitInit(dir);
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, '.claude', 'settings.local.json'),
    JSON.stringify({ env: { SUPABASE_ACCESS_TOKEN: TOKEN }, permissions: { allow: CLEAN } })
  );
  assert.strictEqual(run(dir), null);
});

test('追跡なし・直書きなし → 何も言わない', () => {
  const dir = mkdir();
  gitInit(dir);
  writeSettings(dir, CLEAN);
  assert.strictEqual(run(dir), null);
});

test('追跡されている → 追跡を外す提案', () => {
  const dir = mkdir();
  const g = gitInit(dir);
  writeSettings(dir, CLEAN);
  g('add', '-f', '.claude/settings.local.json'); // 以前に追跡済みになった状態を再現
  g('commit', '-q', '-m', 'init');
  const ctx = run(dir);
  assert.ok(ctx);
  assert.match(ctx, /git rm --cached \.claude\/settings\.local\.json/);
  assert.match(ctx, /\.gitignore/);
  assert.doesNotMatch(ctx, /作り直す/, '直書きが無いならキーの作り直しは提案しない');
});

test('追跡なし・直書きあり → 件数と種類だけ伝える', () => {
  const dir = mkdir();
  gitInit(dir);
  writeSettings(dir, DIRTY);
  const ctx = run(dir);
  assert.ok(ctx);
  assert.match(ctx, /2 件/);
  assert.match(ctx, /PGPASSWORD/);
  assert.match(ctx, /Authorization/);
  assert.doesNotMatch(ctx, /git rm --cached/);
  assert.match(ctx, /\.gitignore では除外されていません/, 'リポジトリの除外リストに無いことを伝える');
});

test('追跡あり・直書きあり → キーの作り直しも提案', () => {
  const dir = mkdir();
  const g = gitInit(dir);
  writeSettings(dir, DIRTY);
  g('add', '-f', '.claude/settings.local.json'); // 以前に追跡済みになった状態を再現
  g('commit', '-q', '-m', 'init');
  const ctx = run(dir);
  assert.ok(ctx);
  assert.match(ctx, /git rm --cached/);
  assert.match(ctx, /作り直す/);
});

test('サブフォルダから起動しても、リポジトリの一番上のファイルを見る', () => {
  const dir = mkdir();
  gitInit(dir);
  writeSettings(dir, DIRTY);
  const sub = path.join(dir, 'app', 'src');
  fs.mkdirSync(sub, { recursive: true });
  const ctx = run(sub);
  assert.ok(ctx);
  assert.match(ctx, /2 件/);
});

test('値そのものは出力しない', () => {
  const dir = mkdir();
  const g = gitInit(dir);
  writeSettings(dir, DIRTY);
  g('add', '-f', '.claude/settings.local.json'); // 以前に追跡済みになった状態を再現
  g('commit', '-q', '-m', 'init');
  const ctx = run(dir);
  assert.ok(!ctx.includes(SECRET));
  assert.ok(!ctx.includes(TOKEN));
  assert.ok(!ctx.includes('db.example.com'), 'ルールの文字列そのものも出さない');
});

test('壊れた JSON でも落ちない', () => {
  const dir = mkdir();
  gitInit(dir);
  fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude', 'settings.local.json'), '{ broken');
  assert.strictEqual(run(dir), null);
});

test('startup 以外では何もしない', () => {
  const dir = mkdir();
  gitInit(dir);
  writeSettings(dir, DIRTY);
  assert.strictEqual(run(dir, 'resume'), null);
});

test('不正な入力は素通し', () => {
  const r = spawnSync(process.execPath, [HOOK_PATH], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(r.stdout, '');
});
