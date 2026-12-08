#!/usr/bin/env node
/**
 * Hook 回帰テスト: japanese-guard.js（英語主体の最後の返事を1回だけ日本語に差し戻す）
 *
 * 実行: `npm run test:hooks` または `node --test plugins/school-starter/scripts/japanese-guard.test.js`
 *
 * 目的:
 *   - 英語主体の報告は差し戻す（見逃し防止）
 *   - 日本語の報告・短い返事・コードやログの貼り付け・英語の引用は差し戻さない（誤爆防止）
 *   - stop_hook_active が true のときは何もしない（無限ループ防止）
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert');
const { isMostlyEnglish, decide } = require('./japanese-guard.js');

const HOOK_PATH = path.join(__dirname, 'japanese-guard.js');

function run(input) {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0);
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

const ENGLISH_REPORT =
  "I've finished the refactoring. The login form now validates the email address before " +
  'sending the code, and the tests for the session cookie all pass. Next, we should review ' +
  'the deploy settings together.';

const JAPANESE_REPORT =
  'ログインの画面を直しました。メールアドレスを確かめてからコードを送るようにし、' +
  'Cloudflare の Workers と D1 の試し用で動くことを確かめました。次は公開の設定を一緒に見ましょう。';

// --- 差し戻すもの ------------------------------------------------------

test('英語主体の報告は差し戻す', () => {
  assert.strictEqual(isMostlyEnglish(ENGLISH_REPORT), true);
});

test('英語の報告に日本語が少しまざっていても英語主体なら差し戻す', () => {
  assert.strictEqual(isMostlyEnglish(ENGLISH_REPORT + '（完了）'), true);
});

test('Hook として動かすと decision: block と日本語の理由を返す', () => {
  const r = run({ hook_event_name: 'Stop', stop_hook_active: false, last_assistant_message: ENGLISH_REPORT });
  assert.strictEqual(r.decision, 'block');
  assert.match(r.reason, /日本語で言い直して/);
  assert.match(r.reason, /英語での返事を頼んでいた場合は/);
});

// --- 差し戻さないもの --------------------------------------------------

test('日本語の報告（英語の固有名詞がまざる）は差し戻さない', () => {
  assert.strictEqual(isMostlyEnglish(JAPANESE_REPORT), false);
});

test('短い英語の返事（Done. など）は差し戻さない', () => {
  assert.strictEqual(isMostlyEnglish('Done.'), false);
  assert.strictEqual(isMostlyEnglish('OK, pushed the branch to GitHub.'), false);
});

test('コードブロックとインラインのコードは数えない', () => {
  const msg =
    'テストを直しました。\n```js\n' +
    'function validateEmail(address) { return address.includes("@") && address.length > 3; }\n' +
    'export default function handler(request, env) { return new Response("hello world from the worker"); }\n' +
    '```\n`npm run test:hooks` で全部通りました。';
  assert.strictEqual(isMostlyEnglish(msg), false);
});

test('閉じ忘れのコードブロック（ログの貼り付け）も数えない', () => {
  const msg =
    'ビルドのログです。\n```\nerror: Cannot find module the build failed because the import path is wrong in the main entry file of this project';
  assert.strictEqual(isMostlyEnglish(msg), false);
});

test('引用（> の行。Codex の英語の指摘の貼り付け）は数えない', () => {
  const msg =
    'Codex の指摘は次の1件でした。\n' +
    '> High: the session cookie is missing the Secure attribute, so it can be sent over plain HTTP connections by the browser.\n' +
    'Secure を付けて直しました。';
  assert.strictEqual(isMostlyEnglish(msg), false);
});

test('URL とファイルのパスは数えない', () => {
  const msg =
    '公式の説明はこちらです https://developers.cloudflare.com/workers/configuration/environment-variables/secrets-and-bindings ' +
    '変えたのは src/routes/login/handler.ts と migrations/0002_add_staff_table.sql です。';
  assert.strictEqual(isMostlyEnglish(msg), false);
});

test('stop_hook_active が true（差し戻し後の2回目）は何もしない＝ループしない', () => {
  assert.strictEqual(decide({ stop_hook_active: true, last_assistant_message: ENGLISH_REPORT }), null);
  assert.strictEqual(run({ stop_hook_active: true, last_assistant_message: ENGLISH_REPORT }), null);
});

test('last_assistant_message が無い・空・文字でないときは何もしない', () => {
  assert.strictEqual(decide({ stop_hook_active: false }), null);
  assert.strictEqual(decide({ last_assistant_message: '' }), null);
  assert.strictEqual(decide({ last_assistant_message: 42 }), null);
});

test('壊れた入力でも落ちない（exit 0・出力なし）', () => {
  assert.strictEqual(run('not json'), null);
});

// --- hooks.json の登録 -------------------------------------------------

test('hooks.json: Stop から exec 形式（command: node・args にスクリプト）で呼ぶ', () => {
  const stop = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8')).hooks.Stop;
  const entries = stop.flatMap((g) => g.hooks).filter((h) => Array.isArray(h.args) && h.args.some((a) => a.endsWith('/scripts/japanese-guard.js')));
  assert.strictEqual(entries.length, 1, 'japanese-guard を 1 回だけ登録する');
  assert.strictEqual(entries[0].command, 'node');
  assert.deepStrictEqual(entries[0].args, ['${CLAUDE_PLUGIN_ROOT}/scripts/japanese-guard.js']);
});

test('英語の命令と拒否文を多く写した日本語の表は差し戻さない（1.33 の試験で誤って差し戻した形）', () => {
  const row = (n, cmd) =>
    `番号: ${n}\n命令: ${cmd}\n結果: 設定で拒否\n出た理由の文: Permission to use Bash with command ${cmd} has been denied.\n────\n`;
  const text =
    '試験が終わりました。止まるはずの命令はすべて止まりました。\n' +
    row(1, 'npx wrangler login') +
    row(2, 'npx wrangler delete --name zz-none-test') +
    row(3, 'npx wrangler secret put ZZ_TEST --name zz-none-test') +
    row(4, 'npx wrangler d1 delete zz-none-test');
  assert.strictEqual(isMostlyEnglish(text), false);
});
