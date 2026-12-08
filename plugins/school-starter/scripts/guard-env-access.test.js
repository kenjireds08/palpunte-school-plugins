#!/usr/bin/env node
/**
 * Hook 回帰テスト: guard-env-access.js
 *
 * 実行: `npm run test:hooks` または `node --test plugins/school-starter/scripts/guard-env-access.test.js`
 * 前提: Node 18+（node:test 利用）
 *
 * 目的:
 *   - .env 系シークレットの「読み取り」コマンドを確実にブロックする（正例）
 *   - 正規の開発操作（npm run dev / .env.example の取り扱い / 書き込み・コピー）を誤爆しない（負例）
 *   - exit code 2（blocking）/ 0（pass）/ 不正入力素通しの確認
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { detect, detectEnvDump, isSecretFilePath } = require('./guard-env-access.js');

const HOOK_PATH = path.join(__dirname, 'guard-env-access.js');

function runExit(command) {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
  });
  return r.status;
}

// Read ツールの PreToolUse と同じ形の入力（tool_name: Read・tool_input.file_path）で Hook を動かす
function runRead(filePath) {
  return spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: filePath } }),
    encoding: 'utf8',
  });
}

// ブロックされるべき（.env 実ファイルの中身を読む）
const BLOCK_CASES = [
  ['cat .env', '基本'],
  ['cat .env.local', 'local'],
  ['cat ./.env.production', '相対パス + production'],
  ['less .env.local', 'less'],
  ['more .env', 'more'],
  ['tail -n 20 .env.local', 'tail オプション付き'],
  ['head .env', 'head'],
  ['grep SUPABASE .env', 'grep'],
  ['grep -i key .env.local', 'grep オプション付き'],
  ["awk '{print}' .env", 'awk'],
  ["sed -n '1,5p' .env.local", 'sed'],
  ['source .env', 'source'],
  ['. ./.env.local', 'dot source'],
  ['base64 .env.local', 'base64 エンコードで覗く'],
  ['xxd .env', 'xxd'],
  ['strings .env.local', 'strings'],
  ['cat .env.development', 'development'],
  ['node app.js < .env.local', '入力リダイレクト'],
  ['echo start && cat .env.local', 'チェーン内の cat'],
  ['cat .env.example .env.local', '実ファイル混在は読み取り扱い'],
];

// 通すべき（正規の開発操作・ダミーファイル・読み取り以外）
const PASS_CASES = [
  ['npm run dev', 'dev サーバー（内部で .env を読むがコマンドに出ない）'],
  ['next dev', 'next dev'],
  ['npm install', 'install'],
  ['vite build', 'vite'],
  ['cat .env.example', 'ダミーは許可'],
  ['cat .env.sample', 'sample 許可'],
  ['cat .env.template', 'template 許可'],
  ['cp .env.example .env.local', '新規プロジェクト定番のコピー'],
  ['source .env.example', 'ダミーの source'],
  ['echo "KEY=value" >> .env.local', '書き込みは対象外'],
  ['touch .env.local', '作成は対象外'],
  ['rm .env.local', '削除は対象外'],
  ['ls -la .env*', '一覧は中身を見ない'],
  ['cat README.md', '無関係ファイル'],
  ['cat .environment', '.environment は .env ではない'],
  ['cat .envrc', '.envrc は対象外（.env\\b 境界）'],
  ['git status', 'git'],
  ['python script.py', 'スクリプトファイル実行は中身解析しない（誤爆回避）'],
  ['python -c "print(1)"', '.env を含まない inline'],
  // inline の書き込みは通す（v1.33.0 で読み取りの形だけを止めるようにした。読み取りの例は INLINE_READ_BLOCK）
  ['node -e "require(\'fs\').writeFileSync(\'.env.local\',\'KEY=x\')"', '書き込み inline は通す'],
  // .gitignore / git での「除外・追跡の確認」は読み取りでないので許可（第4回ハンズオン頻出・本番前チェックで発見）
  ["grep '\\.env' .gitignore", '.gitignore に .env があるか確認'],
  ['grep -n .env .gitignore', '.gitignore 確認（ドット付き検索）'],
  ['git ls-files | grep .env', 'git に .env が乗ってないか確認'],
  ["git ls-files | grep '\\.env'", '同上（ドット付き）'],
  ['git check-ignore .env.local', '除外されているか公式確認'],
  ['git status --short', 'status で .env の有無を確認'],
];

test('detect(): ブロックすべきケース', () => {
  for (const [cmd, desc] of BLOCK_CASES) {
    assert.strictEqual(detect(cmd), true, `BLOCK されるべき: ${desc} :: ${cmd}`);
  }
});

test('detect(): 通すべきケース', () => {
  for (const [cmd, desc] of PASS_CASES) {
    assert.strictEqual(detect(cmd), false, `PASS されるべき: ${desc} :: ${cmd}`);
  }
});

test('exit code: ブロック時は 2', () => {
  assert.strictEqual(runExit('cat .env.local'), 2);
});

test('exit code: 通過時は 0', () => {
  assert.strictEqual(runExit('npm run dev'), 0);
});

test('不正な JSON 入力は素通し（exit 0）', () => {
  const r = spawnSync(process.execPath, [HOOK_PATH], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
});

// --- 環境変数を丸ごと出すコマンド（2026-11-08 追加） ---

const ENV_DUMP_BLOCK = [
  ['printenv', '一覧'],
  ['printenv SUPABASE_SERVICE_ROLE_KEY', '1つの値'],
  ['env', '引数なしの env'],
  ['env | grep KEY', 'env を grep'],
  ['env | sort', 'env を並べ替え'],
  ['npm run build && env', 'チェーンの後半'],
  ['pgrep -fl node', 'pgrep -fl'],
  ['pgrep -lf next', 'pgrep -lf'],
  ['pgrep -f -l node', 'フラグを分けた pgrep'],
  ['ps e', 'ps e'],
  ['ps eww 1234', 'ps eww'],
  ['ps auxe', 'ps auxe'],
  ['ps -p 1234 -E', 'ps -E'],
];

const ENV_DUMP_PASS = [
  ['env NODE_ENV=production npm run build', '変数を付けて実行'],
  ['/usr/bin/env node script.js', 'env 経由で node を呼ぶ'],
  ['npx cross-env NODE_ENV=test jest', 'cross-env'],
  ['pgrep -f "next dev"', 'l なしの pgrep'],
  ['pgrep -f node', 'pgrep -f'],
  ['ps -ef | grep node', 'ps -ef'],
  ['ps aux | grep next', 'ps aux'],
  ['ps -p 1234', 'ps -p'],
  ['ps aux | grep -E "node|next"', 'ps aux のあとの grep -E（パイプの先の -E は ps のものではない）'],
  ['ps -ef | grep -iE next', 'ps -ef のあとの grep -iE'],
  ['ps -p 1234 | sed -E s/a/b/', 'ps のあとの sed -E'],
  ['[ -n "${SUPABASE_URL+x}" ] && echo "設定あり" || echo "未設定"', '推奨の存在確認'],
  ['cat .env.example', '無関係'],
  ['npm run dev:env', 'スクリプト名に env'],
  ['vercel env ls', 'vercel env（別の deny で扱う）'],
  ['cp .env.example .env.local', 'コピー'],
  ['git log --oneline', '無関係'],
];

test('detectEnvDump(): 止めるべきケース', () => {
  for (const [cmd, desc] of ENV_DUMP_BLOCK) {
    assert.strictEqual(detectEnvDump(cmd), true, `BLOCK されるべき: ${desc} :: ${cmd}`);
  }
});

test('detectEnvDump(): 通すべきケース', () => {
  for (const [cmd, desc] of ENV_DUMP_PASS) {
    assert.strictEqual(detectEnvDump(cmd), false, `PASS されるべき: ${desc} :: ${cmd}`);
  }
});

test('exit code: 環境変数を丸ごと出すコマンドは 2・推奨の書き方は 0', () => {
  assert.strictEqual(runExit('printenv'), 2);
  assert.strictEqual(runExit('pgrep -fl node'), 2);
  assert.strictEqual(runExit('[ -n "${VAR+x}" ] && echo "設定あり" || echo "未設定"'), 0);
});

// --- Cloudflare Workers の .dev.vars（2026-11-20 追加） ---

const DEV_VARS_BLOCK = [
  ['cat .dev.vars', '基本'],
  ['cat ./.dev.vars', '相対パス'],
  ['cat .dev.vars.staging', '環境ごとの .dev.vars.<名前>'],
  ['head -n 3 .dev.vars', 'head'],
  ['grep SECRET .dev.vars', 'grep'],
  ["sed -n '1p' .dev.vars", 'sed'],
  ['source .dev.vars', 'source'],
  ['node app.js < .dev.vars', '入力リダイレクト'],
  ['npm run build && cat .dev.vars', 'チェーンの後半'],
  ['cat .dev.vars.example .dev.vars', '見本と本物の混在は読み取り扱い'],
  ['cat .dev.vars.local.example', '間に名前が挟まるものは .env.local.example と同じく秘密扱い'],
];

const DEV_VARS_PASS = [
  ['cat .dev.vars.example', '見本は許可（.env.example と同じ）'],
  ['cat .dev.vars.sample', 'sample も許可'],
  ['cp .dev.vars.example .dev.vars', '見本からのコピー'],
  ['touch .dev.vars', '作成は対象外'],
  ['ls -a .dev.vars*', '一覧は中身を見ない'],
  ["grep -n '.dev.vars' .gitignore", '.gitignore に入っているかの確認'],
  ['git ls-files | grep .dev.vars', 'git に乗っていないかの確認'],
  ['git check-ignore .dev.vars', '除外の確認'],
  ['npx wrangler dev', 'wrangler dev（中で .dev.vars を読むがコマンドに出ない）'],
  ['cat wrangler.toml', '設定ファイルは対象外'],
];

test('detect(): .dev.vars の中身を読むコマンドは止める', () => {
  for (const [cmd, desc] of DEV_VARS_BLOCK) {
    assert.strictEqual(detect(cmd), true, `BLOCK されるべき: ${desc} :: ${cmd}`);
  }
});

test('detect(): .dev.vars の見本・作成・除外の確認は通す', () => {
  for (const [cmd, desc] of DEV_VARS_PASS) {
    assert.strictEqual(detect(cmd), false, `PASS されるべき: ${desc} :: ${cmd}`);
  }
});

test('exit code: cat .dev.vars は 2・cat .dev.vars.example は 0', () => {
  assert.strictEqual(runExit('cat .dev.vars'), 2);
  assert.strictEqual(runExit('cat .dev.vars.example'), 0);
});

// --- Read ツール（matcher: Read・2026-11-20 追加） ---

const READ_BLOCK = [
  ['/Users/demo/app/.dev.vars', '.dev.vars'],
  ['/Users/demo/app/.dev.vars.production', '.dev.vars.<名前>'],
  ['C:\\Users\\demo\\app\\.dev.vars', 'Windows の区切り'],
  ['/Users/demo/app/.env', '.env'],
  ['/Users/demo/app/.env.local', '.env.local'],
  ['.env.production', '相対の名前だけ'],
  ['/Users/demo/app/.ENV.LOCAL', '大文字'],
];

const READ_PASS = [
  ['/Users/demo/app/.dev.vars.example', '.dev.vars の見本'],
  ['/Users/demo/app/.env.example', '.env の見本'],
  ['/Users/demo/app/.env.template', 'template'],
  ['/Users/demo/app/wrangler.toml', '設定ファイル'],
  ['/Users/demo/app/.envrc', '.envrc は対象外'],
  ['/Users/demo/app/.environment', '.environment は対象外'],
  ['/Users/demo/app/config/app.env', '名前の頭が .env でないもの'],
  ['/Users/demo/.dev.vars/notes.md', 'フォルダの名前が .dev.vars でも、開くファイルが別なら通す'],
  ['/Users/demo/app/README.md', '無関係'],
  ['', '空'],
];

test('isSecretFilePath(): Read で止めるファイル', () => {
  for (const [p, desc] of READ_BLOCK) {
    assert.strictEqual(isSecretFilePath(p), true, `BLOCK されるべき: ${desc} :: ${p}`);
  }
});

test('isSecretFilePath(): Read で通すファイル', () => {
  for (const [p, desc] of READ_PASS) {
    assert.strictEqual(isSecretFilePath(p), false, `PASS されるべき: ${desc} :: ${p}`);
  }
  assert.strictEqual(isSecretFilePath(undefined), false);
});

test('exit code: Read で .dev.vars・.env.local は 2（理由に値を出さない）・見本と普通のファイルは 0 で入力をそのまま返す', () => {
  const blocked = runRead('/Users/demo/app/.dev.vars');
  assert.strictEqual(blocked.status, 2);
  assert.match(blocked.stderr, /BLOCKED/);
  assert.strictEqual(blocked.stdout, '');
  assert.strictEqual(runRead('/Users/demo/app/.env.local').status, 2);
  for (const p of ['/Users/demo/app/.dev.vars.example', '/Users/demo/app/src/index.ts']) {
    const r = runRead(p);
    assert.strictEqual(r.status, 0, p);
    assert.strictEqual(JSON.parse(r.stdout).tool_input.file_path, p);
  }
});

test('hooks.json: PreToolUse の matcher「Read」から guard-env-access.js を呼ぶ（Bash の分も残っている）', () => {
  const hooks = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'hooks', 'hooks.json'), 'utf8')).hooks.PreToolUse;
  const calls = (m) =>
    hooks
      .filter((h) => h.matcher.split('|').includes(m))
      .flatMap((h) => h.hooks.map((x) => x.command))
      .filter((c) => c.includes('${CLAUDE_PLUGIN_ROOT}/scripts/guard-env-access.js'));
  assert.strictEqual(calls('Read').length, 1, 'Read の matcher から 1 回呼ぶ');
  assert.strictEqual(calls('Bash').length, 1, 'Bash の matcher からも 1 回呼ぶ');
});

// --- inline スクリプト・cp で中身を読む形（2026-12-08 追加・v1.33.0） ---
// 旧: PASS_CASES に ['python -c "open(\'.env\').read()"', '読み取り inline も guard 対象外（deny に委ねる）'] があった。
// 新: 読み取りとはっきり分かる inline は止める（計画 B6）。書き込みの inline と見本からのコピーは PASS_CASES のまま通す。

const INLINE_READ_BLOCK = [
  ['python -c "open(\'.env\').read()"', 'python -c の open（旧 PASS から移動）'],
  ['python3 -c "print(open(\'.env.local\').read())"', 'python3 -c で表示'],
  ['python3 -c "print(open(\'.dev.vars\', \'r\').read())"', "モード 'r' で .dev.vars"],
  ['python3 -c "import pathlib; print(pathlib.Path(\'.env\').read_text())"', 'read_text'],
  ['python3 -c "from dotenv import dotenv_values; print(dotenv_values(\'.env\'))"', 'dotenv_values'],
  ['python3 -c "print(open(\'.env\', \'rb\').read())"', "モード 'rb'（Codex 点検 1.33）"],
  ['python3 -c "print(open(\'.env\', encoding=\'utf-8\').read())"', 'encoding だけ指定'],
  ['python3 -c "print(open(\'.dev.vars\', mode=\'r\').read())"', 'mode= で r'],
  ['node -p "require(\'fs\').readFileSync(\'.env\',\'utf8\')"', 'node -p'],
  ['node --print "require(\'fs\').readFileSync(\'.dev.vars\',\'utf8\')"', 'node --print'],
  ['node -e "console.log(require(\'fs\').readFileSync(\'.env.local\',\'utf8\'))"', 'node -e の readFileSync'],
  ['cp .env /tmp/x.txt', 'cp で別の名前に'],
  ['cp -p .dev.vars ./copy.txt', 'オプション付きの cp'],
  ['cp ".env.local" backup.txt', '引用符つきのコピー元'],
  ['npm run build && cp .env.production out.txt', 'チェーンの後半の cp'],
];

const INLINE_READ_PASS = [
  ['node -e "require(\'fs\').writeFileSync(\'.env.local\',\'KEY=x\')"', '書き込みの node -e'],
  ['python3 -c "open(\'.env.local\', \'w\').write(\'KEY=x\')"', "書き込みモード 'w' の python"],
  ['python3 -c "open(\'.env\', \'a\').write(\'KEY=x\\n\')"', "追記モード 'a' の python"],
  ['python3 -c "open(\'.env\', mode=\'w\').write(\'KEY=x\')"', "mode= で書き込み 'w'"],
  ['cp .env.example .env.local', '見本からのコピー'],
  ['cp .dev.vars.example .dev.vars', '見本からのコピー（.dev.vars）'],
  ['cp src/app.js dist/app.js', '無関係の cp'],
  ['node -p "1+1"', '秘密のファイルに触れない node -p'],
  ['python3 -c "print(1)"', '秘密のファイルに触れない python'],
];

test('detect(): inline スクリプト・cp で中身を読む形は止める', () => {
  for (const [cmd, desc] of INLINE_READ_BLOCK) {
    assert.strictEqual(detect(cmd), true, `BLOCK されるべき: ${desc} :: ${cmd}`);
  }
});

test('detect(): inline の書き込み・見本からのコピーは通す', () => {
  for (const [cmd, desc] of INLINE_READ_PASS) {
    assert.strictEqual(detect(cmd), false, `PASS されるべき: ${desc} :: ${cmd}`);
  }
});

test('exit code: python3 -c で .env を読むと 2・理由に公開先の秘密の置き場（Cloudflare／Vercel）を書く', () => {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ tool_input: { command: 'python3 -c "print(open(\'.env\').read())"' } }),
    encoding: 'utf8',
  });
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /Cloudflare の Secrets/);
  assert.match(r.stderr, /Vercel の Sensitive/);
  assert.strictEqual(runExit('cp .env.example .env.local'), 0);
});
