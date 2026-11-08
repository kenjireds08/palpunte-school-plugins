#!/usr/bin/env node
/**
 * Hook 回帰テスト: guard-inline-secrets.js
 *
 * 実行: `npm run test:hooks` または `node --test plugins/school-starter/scripts/guard-inline-secrets.test.js`
 * 前提: Node 18+（node:test 利用）
 *
 * 目的:
 *   - コマンドへの秘密の値の直書きを止める（正例）
 *   - $VAR 参照・ドキュメントの穴埋め・手元の DB・普段の開発コマンドを止めない（負例）
 *   - 止めた理由文に値そのものが出ないこと
 *   - 書き直し先として案内するコマンドが guard-env-access に止められないこと（行き止まり防止）
 *
 * 偽のキーは、公開リポジトリの秘密スキャンに引っかからないよう文字列を連結して作る。
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const assert = require('node:assert');
const { findInlineSecrets } = require('./guard-inline-secrets.js');
const envGuard = require('./guard-env-access.js');

const HOOK_PATH = path.join(__dirname, 'guard-inline-secrets.js');

function run(command) {
  return spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ tool_input: { command } }),
    encoding: 'utf8',
  });
}

// 偽のキー（形だけ本物に似せる・連結で組み立てる）
const F = 'FAKE0TEST1fake2test3FAKE4test5';
const FAKE = {
  anthropic: 'sk-' + 'ant-' + F,
  openai: 'sk-' + 'proj-' + F,
  sbSecret: 'sb_' + 'secret_' + F,
  sbp: 'sbp' + '_' + 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0',
  ghp: 'ghp' + '_' + F + 'ABCDEF',
  ghPat: 'github' + '_pat_' + F + '_' + F,
  google: 'AI' + 'za' + 'FAKE0TEST1fake2test3FAKE4test5abcde',
  resend: 're' + '_' + 'Ab12Cd34' + '_' + 'FAKE0TEST1fake2test3',
  notion: 'ntn' + '_' + F + F,
  jwt: 'ey' + 'JGQUtFMTIzNDU2Nzg5.' + 'ey' + 'JURVNUMTIzNDU2Nzg5.' + 'RkFLRVNJRzEyMzQ1Njc4OQ',
};

// 止めるべき
const BLOCK_CASES = [
  ['PGPASSWORD=Fake9Pass psql -h db.example.supabase.co -U postgres', 'PGPASSWORD 直書き'],
  ['PGPASSWORD="Fake9Pass" psql -h db.example.com', 'PGPASSWORD 引用符つき'],
  ["PGPASSWORD='Fake9Pass' pg_dump -h db.example.com", 'PGPASSWORD 単引用符'],
  ['MYSQL_PWD=Fake9Pass mysql -h db.example.com', 'MYSQL_PWD'],
  ['psql "postgresql://postgres:Fake9Pass@db.abcd.supabase.co:5432/postgres"', '接続 URL のパスワード'],
  ['psql postgres://postgres.abcd:Fake9Pass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres', 'pooler の URL'],
  ['curl -H "Authorization: Bearer ' + FAKE.sbp + '" https://api.supabase.com/v1/projects', 'Bearer 直書き'],
  ['curl -H "Authorization: Bearer Fake9Token1234567890abc" https://api.example.com', 'Bearer 英数字'],
  ['curl https://api.anthropic.com/v1/messages -H "x-api-key: ' + FAKE.anthropic + '"', 'Anthropic キー'],
  ['OPENAI_API_KEY=' + FAKE.openai + ' node app.js', 'OpenAI キー'],
  ['SUPABASE_SECRET_KEY=' + FAKE.sbSecret + ' npm run seed', 'Supabase secret キー'],
  ['SUPABASE_ACCESS_TOKEN=' + FAKE.sbp + ' supabase link', 'Supabase PAT'],
  ['git clone https://' + FAKE.ghp + '@github.com/me/repo.git', 'GitHub トークン'],
  ['GH_TOKEN=' + FAKE.ghPat + ' gh pr list', 'GitHub fine-grained トークン'],
  ['curl "https://maps.googleapis.com/maps/api/geocode/json?key=' + FAKE.google + '"', 'Google キー'],
  ['RESEND_API_KEY=' + FAKE.resend + ' node send.js', 'Resend キー'],
  ['NOTION_API_KEY=' + FAKE.notion + ' python3 notion.py', 'Notion トークン'],
  ['curl -H "apikey: ' + FAKE.jwt + '" https://abcd.supabase.co/rest/v1/items', 'JWT（anon キーでも止める）'],
  ['echo "SUPABASE_SERVICE_ROLE_KEY=' + FAKE.jwt + '" >> .env.local', '.env への書き込みでも値が出るので止める'],
  ['npm run build && PGPASSWORD=Fake9Pass psql -h db.example.com', 'チェーンの後半'],
];

// 通すべき
const PASS_CASES = [
  ['PGPASSWORD="$PGPASSWORD" psql -h db.example.com', '$VAR 参照'],
  ['PGPASSWORD=$PGPASSWORD psql -h db.example.com', '$VAR 引用符なし'],
  ['PGPASSWORD=${DB_PASSWORD} psql -h db.example.com', '${VAR} 参照'],
  ['PGPASSWORD=$(security find-generic-password -s db -w) psql -h db.example.com', 'コマンド置換'],
  ['PGPASSWORD= psql -h localhost', '空'],
  ['psql "$DATABASE_URL"', 'URL を変数で渡す'],
  ['psql "postgresql://postgres:$DB_PASSWORD@db.abcd.supabase.co:5432/postgres"', 'URL のパスワードだけ変数'],
  ['psql "postgresql://postgres:[YOUR-PASSWORD]@db.abcd.supabase.co:5432/postgres"', 'Supabase ドキュメントの穴埋め'],
  ['psql "postgresql://postgres:<password>@db.example.com/postgres"', '<password> の穴埋め'],
  ['psql postgresql://postgres:postgres@127.0.0.1:54322/postgres', '手元の Supabase（supabase start）'],
  ['psql postgres://postgres:postgres@localhost:5432/app', 'localhost'],
  ['curl -H "Authorization: Bearer $TOKEN" https://api.example.com', 'Bearer $VAR'],
  ['curl -H "Authorization: Bearer ${SUPABASE_ACCESS_TOKEN}" https://api.supabase.com', 'Bearer ${VAR}'],
  ['curl -H "Authorization: Bearer <token>" https://api.example.com', 'Bearer の穴埋め'],
  ['curl -H "Authorization: Bearer YOUR_API_TOKEN_HERE" https://api.example.com', '大文字の変数名っぽい穴埋め'],
  ['echo "OPENAI_API_KEY=sk-proj-xxxxxxxxxxxxxxxxxxxxxxxx" > .env.example', 'x で埋めたダミー'],
  ['echo "ANTHROPIC_API_KEY=sk-ant-..." >> README.md', '... のダミー'],
  ['npm run dev', '普段の開発'],
  ['git commit -m "PGPASSWORD を環境変数で渡すように修正"', '説明文に名前が出るだけ'],
  ['grep -rn "sk-ant-" lib app', 'プレフィックスだけの検索'],
  ['node --env-file=.env.local scripts/seed.ts', '書き直し先（ファイルから読ませる）'],
  ['git checkout -b re_design_header_component_v2', 're_ で始まるが数字の位置が違うブランチ名'],
  ['supabase db push', 'Supabase CLI'],
];

for (const [cmd, label] of BLOCK_CASES) {
  test(`BLOCK: ${label}`, () => {
    assert.ok(findInlineSecrets(cmd).length > 0, `検出されるべき: ${label}`);
    assert.strictEqual(run(cmd).status, 2, `exit 2 になるべき: ${label}`);
  });
}

for (const [cmd, label] of PASS_CASES) {
  test(`PASS: ${label}`, () => {
    assert.deepStrictEqual(findInlineSecrets(cmd), [], `検出されないべき: ${label}`);
    assert.strictEqual(run(cmd).status, 0, `exit 0 になるべき: ${label}`);
  });
}

test('理由文に値そのものが出ない', () => {
  const cmds = [
    'PGPASSWORD=Fake9Pass psql -h db.example.com',
    'curl -H "Authorization: Bearer ' + FAKE.sbp + '" https://api.supabase.com',
    'OPENAI_API_KEY=' + FAKE.openai + ' node app.js',
    'curl -H "apikey: ' + FAKE.jwt + '" https://abcd.supabase.co',
  ];
  for (const cmd of cmds) {
    const r = run(cmd);
    assert.strictEqual(r.status, 2);
    for (const secret of ['Fake9Pass', FAKE.sbp, FAKE.openai, FAKE.jwt, F]) {
      assert.ok(!r.stderr.includes(secret), '理由文に値が含まれている');
    }
    assert.ok(!r.stdout.includes('Fake9Pass') && !r.stdout.includes(F), '止めたときは stdout に何も流さない');
    assert.match(r.stderr, /環境変数/);
    assert.match(r.stderr, /settings\.local\.json/);
  }
});

test('書き直し先として案内するコマンドは guard-env-access に止められない（行き止まりにしない）', () => {
  const suggestions = [
    'node --env-file=.env.local scripts/xxx.ts',
    'PGPASSWORD="$PGPASSWORD" psql -h db.example.com',
    'psql "$DATABASE_URL"',
    'curl -H "Authorization: Bearer $API_TOKEN" https://api.example.com',
  ];
  for (const s of suggestions) {
    assert.strictEqual(envGuard.detect(s), false, `guard-env-access に止められる: ${s}`);
    assert.deepStrictEqual(findInlineSecrets(s), [], `自分自身に止められる: ${s}`);
  }
});

test('不正な入力は素通し', () => {
  const r = spawnSync(process.execPath, [HOOK_PATH], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(r.status, 0);
});

test('command が無い入力は素通し', () => {
  const r = spawnSync(process.execPath, [HOOK_PATH], {
    input: JSON.stringify({ tool_input: {} }),
    encoding: 'utf8',
  });
  assert.strictEqual(r.status, 0);
});
