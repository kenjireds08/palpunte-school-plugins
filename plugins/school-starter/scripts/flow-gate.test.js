#!/usr/bin/env node
/**
 * flow-gate.js の回帰テスト（node:test）。
 *
 * 目的: 節目検知の対象/非対象が意図どおりかを固定する。
 *   誤爆（関係ないファイルで停止させる）も、見逃し（節目で止まらない）も
 *   受講生の体験を直接壊すため、両方をテストで押さえる。
 *
 * 実行: npm run test:hooks
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const HOOK = path.join(__dirname, 'flow-gate.js');

function run(filePath, toolName = 'Write') {
  const payload = JSON.stringify({ tool_name: toolName, tool_input: { file_path: filePath } });
  const out = execFileSync('node', [HOOK], {
    input: payload,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: '/PLUGIN_ROOT' },
  });
  return out.trim() ? JSON.parse(out) : null;
}

// --- 発火すべきケース -------------------------------------------------

test('HIT: DESIGN.md はモック着手前に停止させる', () => {
  const r = run('/proj/DESIGN.md');
  assert.strictEqual(r.decision, 'block');
  assert.match(r.reason, /モックアップ/);
});

test('HIT: spec-light はDESIGN.mdへ誘導する', () => {
  const r = run('/proj/docs/003_spec-light.md');
  assert.match(r.reason, /DESIGN\.md/);
});

test('HIT: 連番なしの spec-light はリネームも促す', () => {
  const r = run('/proj/docs/spec-light.md');
  assert.match(r.reason, /連番/);
});

test('HIT: estimate.md は HTML 御見積書を提案する', () => {
  const r = run('/proj/docs/005_estimate.md');
  assert.match(r.reason, /御見積書/);
});

test('HIT: docs/plans/*.md は判断用HTMLを作らせる', () => {
  const r = run('/proj/docs/plans/T-02-supabase-plan.md');
  assert.strictEqual(r.decision, 'block');
  assert.match(r.reason, /判断用 HTML/);
  assert.match(r.reason, /Codex/);
  // ひな形の絶対パスを CLAUDE_PLUGIN_ROOT から組み立てて案内している
  assert.match(r.reason, /\/PLUGIN_ROOT\/references\/plan-summary-template\.html/);
});

// --- 発火してはいけないケース -----------------------------------------

test('SKIP: plans/archive 配下は完了済みなので発火しない', () => {
  assert.strictEqual(run('/proj/docs/plans/archive/T-01-plan.md'), null);
});

test('SKIP: 判断用HTML自身では発火しない（無限ループ防止）', () => {
  assert.strictEqual(run('/proj/docs/plans/T-02-plan.html'), null);
});

test('SKIP: plans 配下の README/CLAUDE は対象外', () => {
  assert.strictEqual(run('/proj/docs/plans/README.md'), null);
});

test('SKIP: 通常のドキュメントでは発火しない', () => {
  assert.strictEqual(run('/proj/docs/000_PROJECT_STATUS.md'), null);
});

test('SKIP: estimate_for_client は清書後なので対象外', () => {
  assert.strictEqual(run('/proj/docs/006_estimate_for_client.html'), null);
});

test('SKIP: Edit（手直し）では発火しない', () => {
  assert.strictEqual(run('/proj/DESIGN.md', 'Edit'), null);
});

test('SKIP: 壊れた入力でも落ちない', () => {
  const out = execFileSync('node', [HOOK], { input: 'not json', encoding: 'utf8' });
  assert.strictEqual(out.trim(), '');
});

// --- v1.33.0: 見積もりの実費を2本立て・計画の軽い道 ----------------------

const fs = require('node:fs');
const os = require('node:os');

// content・tool_response も渡せる版（PostToolUse / Write と同じ形）
function runWith(filePath, content, toolResponse) {
  const payload = { tool_name: 'Write', tool_input: { file_path: filePath } };
  if (content !== undefined) payload.tool_input.content = content;
  if (toolResponse !== undefined) payload.tool_response = toolResponse;
  const out = execFileSync('node', [HOOK], {
    input: JSON.stringify(payload),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PLUGIN_ROOT: '/PLUGIN_ROOT' },
  });
  return out.trim() ? JSON.parse(out) : null;
}

const lines = (n, text = 'ボタンの文字を直す') => Array.from({ length: n }, (_, i) => `${i + 1}. ${text}`).join('\n');

test('HIT: 見積もりの実費は Cloudflare と Vercel・Supabase の両方を書き、公開先の方で書かせる', () => {
  const r = run('/proj/docs/005_estimate.md');
  assert.match(r.reason, /Cloudflare/);
  assert.match(r.reason, /Workers Paid 月 \$5/);
  assert.match(r.reason, /Supabase Pro \$25 \+ Vercel Pro \$20/);
  assert.match(r.reason, /公開先:/);
});

test('SKIP: 同じ名前の清書（_for_client.html）がもうあれば見積もりの案内を出さない', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-gate-'));
  try {
    fs.writeFileSync(path.join(dir, '005_estimate_for_client.html'), '<p>清書</p>');
    assert.strictEqual(run(path.join(dir, '005_estimate.md')), null);
    // 清書が無い別の見積もりでは今までどおり出す
    assert.match(run(path.join(dir, '006_estimate.md')).reason, /御見積書/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HIT: plans の案内は Claude の中から Codex・最大3往復で、別タブの依頼文は案内しない', () => {
  const r = run('/proj/docs/plans/T-02-plan.md');
  assert.match(r.reason, /Claude の中から Codex の公式プラグイン/);
  assert.match(r.reason, /最大3往復/);
  assert.doesNotMatch(r.reason, /依頼文をコピペ用に案内/);
  assert.match(r.reason, /規模: 小さな作業/); // 小さな作業の印の付け方も Hook の文で伝える
});

test('LIGHT: 上限未満の行数で重い言葉が無い計画は、判断用 HTML を求めず Codex の点検だけ', () => {
  const r = runWith('/proj/docs/plans/fix-button.md', lines(10));
  assert.strictEqual(r.decision, 'block');
  assert.match(r.reason, /小さな計画/);
  assert.match(r.reason, /Codex/);
  assert.match(r.reason, /判断用 HTML は作らなくてよい/);
  assert.doesNotMatch(r.reason, /plan-summary-template/);
});

test('HEAVY: 行数が少なくても重い言葉（D1・本番・削除・送信・認証・お金・DB）があれば通常の流れ', () => {
  for (const word of ['D1 の表を足す', '本番に出す', '予約を削除する', 'メールを送信する', '認証を直す', 'お金の計算', 'DB を変える']) {
    const r = runWith('/proj/docs/plans/small.md', lines(5) + '\n' + word);
    assert.match(r.reason, /plan-summary-template/, `通常の流れになるべき: ${word}`);
  }
});

test('HEAVY: 行数が上限以上なら通常の流れ（印が無いとき）', () => {
  const r = runWith('/proj/docs/plans/T-05-plan.md', lines(40));
  assert.match(r.reason, /判断用 HTML 要約/);
});

test('LIGHT: 「規模: 小さな作業」の印があれば上限以上でも軽い道（ただし長すぎる計画は通常）', () => {
  assert.match(runWith('/proj/docs/plans/a.md', '規模: 小さな作業\n' + lines(50)).reason, /小さな計画/);
  assert.match(runWith('/proj/docs/plans/b.md', '規模: 小さな作業\n' + lines(90)).reason, /判断用 HTML 要約/);
});

test('HEAVY: 印があっても重い言葉・3ファイル以上なら通常の流れ', () => {
  const heavy = runWith('/proj/docs/plans/c.md', '規模: 小さな作業\nマイグレーションを1本足す');
  assert.match(heavy.reason, /判断用 HTML 要約/);
  const many = runWith('/proj/docs/plans/d.md', '規模: 小さな作業\nsrc/a.ts と src/b.ts と public/index.html を直す');
  assert.match(many.reason, /判断用 HTML 要約/);
});

test('HEAVY: 中身が渡らないときは安全側（通常の流れ）', () => {
  assert.match(runWith('/proj/docs/plans/e.md').reason, /判断用 HTML 要約/);
});

test('SKIP: 進み具合の記録（progress・mockup-plan など）は計画ではないので発火しない', () => {
  assert.strictEqual(runWith('/proj/docs/plans/mockup-plan.md', lines(100)), null);
  assert.strictEqual(runWith('/proj/docs/plans/T-03-progress.md', lines(100)), null);
});

test('計画の名前に progress を含んでも「-plan.md」で終わるなら計画として扱う（Codex 点検 1.33）', () => {
  assert.match(runWith('/proj/docs/plans/T-12-progress-dashboard-plan.md', lines(100)).reason, /判断用 HTML 要約/);
});

test('SKIP: 同じファイルの2回目以降の Write（tool_response.type が update）は発火しない', () => {
  assert.strictEqual(runWith('/proj/docs/plans/T-02-plan.md', lines(100), { type: 'update' }), null);
  // 新規（create）や、tool_response が無いときは今までどおり発火する
  assert.match(runWith('/proj/docs/plans/T-02-plan.md', lines(100), { type: 'create' }).reason, /判断用 HTML 要約/);
});

test('「触らないもの」に重い言葉を並べた小さな計画は軽い道に入る（1.33 の試験で見つかった形）', () => {
  const { isLightPlan } = require('./flow-gate.js');
  const plan = [
    '規模: 小さな作業', '', '# T-01 試験のページを作る', '', '## やること',
    '- `index.html` を1枚作り、見出しに「試験のページ」と書く', '', '## 触るファイル',
    '- `index.html`（新しく作る・1ファイルだけ）', '', '## 触らないもの',
    '- データ・ログイン・お金・本番・削除・送信には触れない', '', '## 確かめ方',
    '- 見出しが「試験のページ」になっていること',
  ].join('\n');
  assert.strictEqual(isLightPlan(plan), true);
  // 打ち消しの無い所に重い言葉があれば、今までどおり通常の流れ
  assert.strictEqual(isLightPlan(plan + '\n\n## 追加\n- ログインの画面も直す'), false);
});

// --- v1.34.0: Codex の点検の4回目の例外（パスワード・鍵・お金だけ） ---

test('HIT: plans の案内に4回目の例外（パスワード・鍵・お金だけ・1回）が入っている', () => {
  const r = run('/proj/docs/plans/T-02-plan.md');
  assert.match(r.reason, /最大3往復/);
  assert.match(r.reason, /パスワード・鍵・お金に関わる計画だけ、4回目を1回頼んでよい/);
});

test('Codex の点検の文を小さな計画に写しても、軽い道の判定に当たらない', () => {
  const { isLightPlan, CODEX_STEP } = require('./flow-gate.js');
  const plan = [
    '規模: 小さな作業', '', '# T-01 ボタンの文字を直す', '', '## やること',
    '- `index.html` のボタンの文字を「送る」から「保存」に変える', '', '## 点検',
    '- ' + CODEX_STEP,
  ].join('\n');
  assert.match(CODEX_STEP, /お金/); // 写した行に重い言葉があることを前提にしている
  assert.strictEqual(isLightPlan(plan), true);
});
