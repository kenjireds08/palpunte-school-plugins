#!/usr/bin/env node
/**
 * project-flow の「節目」を決定論的に担保する Hook（PostToolUse / Write）。
 *
 * 背景（lesson-test4 dry-run 2026-05-24 で確立）:
 *   project-flow SKILL.md に「DESIGN.md 後は停止」「次は DESIGN.md を提案」等を
 *   文章で書いても、フェーズ進行が駆動しないと Claude は守らず突っ走る。
 *   そこで「ファイル生成」という決定論的イベントを検知し、Claude に
 *   「次はこう問いかけて、ユーザー入力を待て」を inject して節目を強制する。
 *
 * 方針（ちーけん 2026-05-24 確定）:
 *   - 節目では AskUserQuestion（選択式）を出さない。
 *     選択式だとコピペシートの長文プロンプトを貼れない / 実案件で使えない。
 *   - 代わりに「次は◯◯です。どうしますか？」と自由入力で問いかけて待たせる。
 *   - 「コピペシートから貼り付けて」等の内輪向け指示文は inject しない。
 *
 * 検知対象（matcher は Write のみ。Edit/MultiEdit の手直しでは発火させない）:
 *   - DESIGN.md          → モック着手前に必ず停止し、構成を問いかけて待つ
 *   - *spec-light*.md    → モックの前に DESIGN.md を先に作るよう誘導（+ 連番チェック）
 *   - *estimate*.md      → HTML 御見積書→PDF 化を問いかけて待つ（実案件はインフラ実費）
 *     （estimate_for_client.html は清書後なので対象外＝.md のみ）
 *   - docs/plans/*.md    → Codex レビュー後に「判断用 HTML 要約」を作らせる（v1.25.0〜）
 *     v1.33.0〜: 小さな計画（40 行未満・重い言葉なし・触るファイル 3 未満、または「規模: 小さな作業」の印）は
 *     判断用 HTML を求めず Codex の点検だけ。進み具合の記録・同じファイルの上書き（tool_response.type=update）は対象外
 *
 * inject 方式: 終了 0 + stdout に {"decision":"block","reason":"..."}（PostToolUse 公式サポート）。
 *   reason が Claude にフィードバックされ、次の行動を促す（ツールは実行済みなので
 *   ファイルは書かれたまま。エラー表示にはならない）。
 */

const fs = require('fs');
const path = require('path');

// 計画の行数の上限（v1.33.0〜）。これ未満で重い言葉が無ければ「軽い道」（判断用 HTML を求めない）。
// 根拠: 練習で作った本物のタスク計画 41 本（archive を含む）は最小 44 行・中央 約 80 行だったため、
// 上限を 44 未満の 40 に置き、本物のタスク計画は 1 本も軽い道に入らない保守的な値にした。
const LIGHT_MAX_LINES = 40;
// 「規模: 小さな作業」の印があるときに軽い道を認める行数の上限（印だけで長い計画を素通りさせない）
const MARKED_MAX_LINES = 80;
// 触るファイル（.md 以外）がこの数以上なら、印があっても通常の流れ
const MAX_LIGHT_FILES = 3;

// 重い言葉（データ・ログイン・お金・本番・消す・送る）。1 つでもあれば通常の流れ
const HEAVY_RE = new RegExp(
  [
    '(?:^|[^A-Za-z0-9])(?:D1|DB|R2|KV|SQL|RLS)(?![A-Za-z0-9])',
    'データベース|マイグレーション|migration',
    '認証|ログイン|login|パスワード|セッション',
    'お金|料金|決済|支払|課金|請求',
    '本番|production|(?:^|[^A-Za-z0-9])prod(?![A-Za-z0-9])',
    '削除|消す|消し|delete|drop',
    '送信|メール|mail',
  ].join('|'),
  'i'
);
const SMALL_MARK_RE = /規模\s*[:：]\s*小さな作業/;
const FILE_TOKEN_RE = /[\w./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|html|css|scss|sql|json|jsonc|toml|ya?ml|py|sh|vue|svelte)\b/gi;

// Codex の点検の案内（v1.33.0〜: 別タブ・別ターミナルに貼る旧方式から、Claude の中から頼む形へ）
const CODEX_STEP =
  'Claude の中から Codex の公式プラグインで計画を点検してもらう（別のタブやターミナルに貼る依頼文は作らない）。' +
  '指摘を直して点検をもう一度、を最大3往復まで。3往復で残った指摘は、直さずにユーザーに見せて区切る' +
  // v1.34.0〜: 4回目の例外（2026-12-01 の決め）。この文が計画に写されても軽い道の判定に当たらないよう、
  // 打ち消しの言葉（しない）を同じ行に入れている（stripNegated で外れる）
  '（パスワード・鍵・お金に関わる計画だけ、4回目を1回頼んでよい。ほかの計画では4回目はしない）';
const SMALL_MARK_NOTE =
  '次からの計画について: 1〜2ファイル・数十行の小さな作業で、データ・ログイン・お金・本番・削除・送信に触れない計画なら、' +
  '計画の先頭に「規模: 小さな作業」と1行書く（判断用 HTML を求めない軽い案内になる）。' +
  'データの形を変える・3ファイル以上を触る計画は、印を付けても通常の流れになる。';

// 進み具合の記録（計画ではない）か。見本づくりの進み具合などを plans に置いても発火させない
// 名前が「-plan.md」で終わる計画（例: T-12-progress-dashboard-plan.md）は、言葉を含んでも計画として扱う
function isProgressRecord(base) {
  if (/mockup-plan/i.test(base)) return true;
  if (/-plan\.md$/i.test(base)) return false;
  return /(progress|worklog|handoff|進捗|進み具合)/i.test(base);
}

// 軽い道に入れてよい小さな計画か。中身が読めないときは通常の流れ（安全側）
// 重い言葉を探す前に、「触らない」と書いた所を外す（1.33 の試験で、
// 「データ・ログイン・本番・削除には触れない」と書いた小さな計画が重い計画と判定されたため）
// (1) 見出しが「触らない／やらない／対象外」の節は、次の見出しまで丸ごと外す
// (2) 打ち消しの言葉（触れない・触らない・使わない・変えない・しない・対象外）を含む行を外す
const NEG_HEADING_RE = /^#{1,6}\s*.*(触らない|触れない|やらない|しない|対象外|non-goals?)/i;
const NEG_LINE_RE = /(触れない|触らない|使わない|変えない|しない|対象外)/;
function stripNegated(content) {
  const out = [];
  let skipping = false;
  for (const line of content.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) skipping = NEG_HEADING_RE.test(line);
    if (skipping || NEG_LINE_RE.test(line)) continue;
    out.push(line);
  }
  return out.join('\n');
}

function isLightPlan(content) {
  if (typeof content !== 'string' || content.trim() === '') return false;
  if (HEAVY_RE.test(stripNegated(content))) return false;
  const files = new Set((content.match(FILE_TOKEN_RE) || []).map((t) => t.toLowerCase()));
  if (files.size >= MAX_LIGHT_FILES) return false;
  const lines = content.replace(/\n+$/, '').split(/\r?\n/).length;
  if (lines < LIGHT_MAX_LINES) return true;
  return SMALL_MARK_RE.test(content) && lines < MARKED_MAX_LINES;
}

// 同じ名前の清書（<名前>_for_client.html）がもう同じフォルダにあるか
function hasClientCopy(filePath) {
  try {
    const clientPath = path.join(
      path.dirname(filePath),
      path.basename(filePath).replace(/\.md$/i, '') + '_for_client.html'
    );
    return fs.existsSync(clientPath);
  } catch (_e) {
    return false;
  }
}

module.exports = { isLightPlan, isProgressRecord, hasClientCopy, LIGHT_MAX_LINES, CODEX_STEP };

if (require.main === module) {
let d = '';
process.stdin.on('data', (c) => (d += c));
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(d);

    // Write 以外（Edit / MultiEdit の手直し等）は素通り
    if (input.tool_name !== 'Write') {
      process.exit(0);
    }

    const p = input.tool_input?.file_path || '';
    const base = p.split(/[\\/]/).pop() || '';
    const dirs = p.split(/[\\/]/).slice(0, -1);

    let reason = null;

    // ① DESIGN.md → モック着手前の停止ガード（#18/#23・最重要）
    if (/^DESIGN\.md$/i.test(base)) {
      reason =
        '🛑 DESIGN.md ができました。ここで必ず一旦停止してください。' +
        '続けてモックアップを作ってはいけません（DESIGN.md → モックの無言連続実行は禁止）。\n' +
        'ユーザーに「DESIGN.md が完成しました。次はこれをもとにモックアップを作成します。' +
        'どんな構成にしますか？（どの画面を・どんなフローで作るか教えてください）」と問いかけ、' +
        'ユーザーがモック作成の指示を送ってくるまで待ってください。AskUserQuestion（選択式）は使わず、自由入力で待つこと。';
    }
    // ② spec-light → モックの前に DESIGN.md を先に作る（#15）+ 連番チェック（#16）
    else if (/spec-light/i.test(base) && /\.md$/i.test(base)) {
      reason =
        '要件の軽量仕様（spec-light）ができました。モックアップを作る前に、' +
        '必ずデザインの設計図（DESIGN.md）を先に作ります。\n' +
        'ユーザーに「モックアップの前に、まずデザインの設計図（DESIGN.md）を作りましょう。' +
        'awesome デザインカタログから、今回のアプリに合うデザイン案を3つ出しましょうか？」と問いかけ、' +
        '返答を待ってください。いきなりモックアップに進まないこと。';
      // 連番チェック（#16・先頭が NNN_ でなければリネームを促す）
      if (!/^\d{3}_/.test(base)) {
        reason +=
          '\n⚠️ このファイル名（' + base + '）は連番が付いていません。' +
          'docs/ の空き番号（例 004_）を先頭に付けてリネームしてください（連番なしはソート順が崩れるため禁止）。';
      }
    }
    // ③ estimate.md → HTML 御見積書→PDF 化を問いかけ（#21）+ 実案件インフラ実費（#19）
    else if (
      /estimate/i.test(base) &&
      /\.md$/i.test(base) &&
      !/_for_client\./i.test(base) &&
      !hasClientCopy(p)
    ) {
      reason =
        '見積もりドラフトができました。\n' +
        'ユーザーに「クライアントに渡せるよう、HTML 御見積書として清書して、' +
        'ブラウザで PDF として保存できるようにしますか？」と問いかけ、返答を待ってください。\n' +
        '実案件（production 運用）の場合は、ランニングコストを3層【① 初期費用 / ② 月額インフラ実費 / ③ 月額保守】で明示し、' +
        '月額インフラ実費は案件の公開先の方で書くこと（「無料枠スタート可」だけだと誤解を与える）:\n' +
        '- 3期生の道（Cloudflare）: 無料枠で始められる／Workers Paid 月 $5\n' +
        '- 2期生の道（Vercel・Supabase のアーカイブ）: Supabase Pro $25 + Vercel Pro $20 ≈ 月 $45\n' +
        '公開先はプロジェクトの CLAUDE.md の「公開先:」の1行で確かめる。無ければユーザーに聞く。';
    }
    // ④ docs/plans/*.md → Codex レビュー後に「判断用 HTML 要約」を作る（v1.25.0〜）
    //    背景: 実装プランの .md は分量も専門用語も多く、非エンジニアは読み切れずに
    //    「読めないから承認する」が起きる。技術的妥当性は Codex が見るので、
    //    人間は「これは求めているものか / いつやるか」だけを判断できればよい。
    //    → 同じ内容を 1 画面の HTML に要約させ、判断の入口をそちらに移す。
    else if (
      /\.md$/i.test(base) &&
      dirs.includes('plans') &&
      !dirs.includes('archive') &&
      !/^(README|CLAUDE|AGENTS)\.md$/i.test(base) &&
      !isProgressRecord(base) && // 進み具合の記録（計画ではない）は対象外（v1.33.0〜）
      input.tool_response?.type !== 'update' // 同じファイルの2回目以降の Write は対象外（v1.33.0〜）
    ) {
      const root = process.env.CLAUDE_PLUGIN_ROOT || '';
      const content = input.tool_input?.content;
      if (isLightPlan(content)) {
        // 軽い道（v1.33.0〜）: 判断用 HTML は求めず、Codex の点検だけ
        reason =
          '小さな計画（' + base + '）ができました。この大きさなら判断用 HTML は作らなくてよいです。\n' +
          '1. ' + CODEX_STEP + '\n' +
          '2. 点検が終わったら、計画の要点を2〜3行でユーザーに伝え、返事をもらってから実装に入る\n\n' +
          SMALL_MARK_NOTE;
      } else {
        reason =
          '実装プラン（' + base + '）ができました。このあとの順番を必ず守ってください。\n' +
          '1. ' + CODEX_STEP + '\n' +
          '2. Codex の点検が済んだら、**実装に入る前に**同じ内容の「判断用 HTML 要約」を\n' +
          '   同じフォルダに <同じファイル名>.html として作る\n' +
          '3. ブラウザで開いて見せ、ユーザーの判断を待つ（ここで初めて実装に入ってよい）\n\n' +
          '判断用 HTML のルール:\n' +
          '- 1 画面で読み終わる分量にする。プランの .md をそのまま HTML にしない\n' +
          '- 専門用語・ファイル名・ライブラリ名を書かない。画面や機能の言葉で書く\n' +
          '- 中身は「全体像の図／決めてほしいこと（最大3つ）／何が変わるか／触る範囲／リスクと戻し方」\n' +
          '- **図を必ず1つ入れる**。登場人物・モノを箱で置き、矢印に動詞のラベルを振った線画にする\n' +
          '  図はインライン SVG で描く（mermaid・外部読み込みは file:// で開くと描画されないため不可）\n' +
          '  描き方の基準は eli5 スキルの「図のスタイル」「絵記号の語彙」に揃える\n' +
          '- 「承認しますか？」ではなく「①②③のどれにしますか？」の形にする\n' +
          '- ダークモード対応は付けない（説明資料はライト固定）\n' +
          (root
            ? '- ひな形が ' + root + '/references/plan-summary-template.html にあります。\n' +
              '  必ず読んでから作ってください（CSS はそのまま使い、{{ }} だけ差し替える）\n'
            : '') +
          '\n技術的な詳細は .md 側に残したままでよく、HTML から落として構いません。' +
          '技術的な妥当性は Codex が担当し、ユーザーは「これは自分が求めているものか」を判断する担当です。\n\n' +
          SMALL_MARK_NOTE;
      }
    }

    if (reason) {
      process.stdout.write(JSON.stringify({ decision: 'block', reason: reason }));
    }
    process.exit(0);
  } catch (_e) {
    // JSON パース失敗等は素通り（他の Hook に副作用を出さない）
    process.exit(0);
  }
});
}
