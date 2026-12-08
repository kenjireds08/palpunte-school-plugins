#!/usr/bin/env node
/**
 * Stop Hook: 最後の返事が英語主体なら、1回だけ「日本語で言い直して」と差し戻す（v1.33.0〜）
 *
 * 背景:
 *   長い作業のあと、Claude の最後の報告が英語になることがある。受講生は英語の報告を読めず、
 *   何が終わったのか分からないまま次へ進んでしまう。settings の "language": "japanese" は
 *   Claude への指示であって強制ではない（公式）ので、最後の返事だけをこの Hook で補う。
 *   途中経過や質問画面の英語はここでは拾えない（そこは language の指示と、
 *   受講生が「日本語で」と一言伝えることで受ける）。
 *
 * 公式仕様（https://code.claude.com/docs/en/hooks の Stop input / Stop decision control）:
 *   - 入力に last_assistant_message（最後の返事の本文）と stop_hook_active が入る
 *   - stop_hook_active が true のときは、すでに Stop hook の差し戻しで続いている最中
 *     → ここで何もしないことで「差し戻しは1回だけ」になり、ループしない
 *   - stdout に {"decision":"block","reason":"..."} を返すと、reason が Claude に渡って続きを書かせる
 *
 * 数えないもの（誤爆の対策）:
 *   - コードブロック（``` で囲んだ枠）・インラインのコード（`...`）
 *   - URL・ファイルのパス
 *   - 引用（> で始まる行。Codex の英語の指摘を貼った部分など）
 *   - 短い返事（英単語が MIN_WORDS 未満。「Done.」など）
 *
 * Windows でも動くよう Node だけで書き、hooks.json では exec 形式（command: node / args）で起動する。
 * 失敗したら何もしない（作業を止めない）。
 */

// 英単語がこの数より少ない返事は判定しない（「Done.」「OK, pushed.」などの短い返事）
const MIN_WORDS = 12;
// 日本語の文字数が「英単語の数 × この倍率」より少なければ英語主体とみなす（1.33 の試験で、英語の命令と拒否文を多く写した日本語の表を誤って差し戻したため 2 → 0.3。本物の英語の返事は日本語がほぼ 0 なので拾える）
// （日本語の文の中に英語の固有名詞が数個まざる程度では英語主体にならない）
const JA_PER_WORD = 0.3;

const JA_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff66-\uff9f]/g;
const EN_WORD_RE = /[A-Za-z][A-Za-z'’-]*/g;

// 数えない部分を取り除いた本文を返す
function stripIgnored(text) {
  return String(text)
    .replace(/```[\s\S]*?(```|$)/g, ' ') // コードブロック（閉じ忘れは末尾まで）
    .replace(/`[^`\n]*`/g, ' ') // インラインのコード
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line)) // 引用の行
    .join('\n')
    .replace(/\bhttps?:\/\/\S+/gi, ' ') // URL
    .replace(/(?:~|\.{1,2})?(?:[\w.-]*[\\/])+[\w.-]+/g, ' '); // パス（a/b/c・C:\x\y・./x）
}

// 英語主体の返事か
function isMostlyEnglish(text) {
  if (typeof text !== 'string' || text.trim() === '') return false;
  const body = stripIgnored(text);
  const words = (body.match(EN_WORD_RE) || []).length;
  if (words < MIN_WORDS) return false;
  const ja = (body.match(JA_CHAR_RE) || []).length;
  return ja < words * JA_PER_WORD;
}

const REASON =
  '【school-starter】最後の返事が英語になっていました。同じ内容を日本語で言い直してください' +
  '（コード・コマンド・ファイル名・サービスの名前は英語のままでかまいません）。' +
  'ユーザーが英語での返事を頼んでいた場合は、言い直さずにそのまま終えてください。';

// 入力（Stop hook の JSON）から、差し戻すかどうかを決める。差し戻すなら出力の JSON を返す
function decide(input) {
  if (!input || typeof input !== 'object') return null;
  if (input.stop_hook_active === true) return null; // 差し戻しは1回だけ（ループ防止）
  if (!isMostlyEnglish(input.last_assistant_message)) return null;
  return { decision: 'block', reason: REASON };
}

module.exports = { isMostlyEnglish, stripIgnored, decide, MIN_WORDS };

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', (c) => (raw += c));
  process.stdin.on('end', () => {
    try {
      const out = decide(JSON.parse(raw || '{}'));
      if (out) process.stdout.write(JSON.stringify(out));
    } catch (_e) {
      // 壊れた入力は素通り（作業を止めない）
    }
    process.exit(0);
  });
}
