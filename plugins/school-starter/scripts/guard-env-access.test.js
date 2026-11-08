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
const { detect, detectEnvDump } = require('./guard-env-access.js');

const HOOK_PATH = path.join(__dirname, 'guard-env-access.js');

function runExit(command) {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
  });
  return r.status;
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
  // inline スクリプトは読み書き判別不可のため対象外（Codex P2・deny/sandbox に委ねる）
  ['node -e "require(\'fs\').writeFileSync(\'.env.local\',\'KEY=x\')"', '書き込み inline は通す'],
  ['python -c "open(\'.env\').read()"', '読み取り inline も guard 対象外（deny に委ねる）'],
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
