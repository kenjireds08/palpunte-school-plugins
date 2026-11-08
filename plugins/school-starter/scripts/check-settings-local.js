#!/usr/bin/env node
/**
 * SessionStart Hook (matcher: startup): `.claude/settings.local.json` の点検。
 *
 * 背景（2026-11-08）:
 *   確認画面で「Yes, and don't ask again」を選ぶと、承認したコマンドが文字列のまま
 *   `.claude/settings.local.json` に保存される。Claude Code はこのファイルを
 *   「グローバルの除外リスト」に足すだけなので、次の場合は GitHub に上がってしまう:
 *     - 以前に一度 git に追加して、追跡済みになっている
 *     - 別の PC・別の環境で作ったリポジトリ（除外リストが無い）
 *   そこに値の直書きがあると、値ごと公開される。
 *   出典: https://apiiro.com/blog/coding-agents-leaking-secrets-github-dont-ask-again
 *
 * やること:
 *   1. リポジトリの一番上（git rev-parse --show-toplevel）と cwd の
 *      `.claude/settings.local.json` を見る
 *   2. git に追跡されているか / 中に秘密の値の直書きがあるか を調べる
 *   3. どちらかに当てはまれば、Claude 向けの追加文脈で「穏やかに提案して」と伝える
 *
 * 値は絶対に出力しない（件数と種類だけ）。検知＝コードの仕事、説明＝Claude の仕事。
 * 失敗（git が無い・JSON が壊れている等）はすべて黙って素通しし、起動を止めない。
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { findInlineSecrets } = require('./guard-inline-secrets.js');

const REL = path.join('.claude', 'settings.local.json');

function git(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch (_e) {
    return null;
  }
}

// JSON の中の文字列を全部集める
function collectStrings(node, out) {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) node.forEach((n) => collectStrings(n, out));
  else if (node && typeof node === 'object') Object.values(node).forEach((n) => collectStrings(n, out));
  return out;
}

/**
 * settings.local.json の permissions（allow / ask / deny の各ルール）から、
 * 秘密の値の直書きを数える（値は返さない）。
 * `env` 欄は Claude Code が正式に用意している置き場所なので数えない
 * （追跡されていれば、追跡を外す提案のほうで守る）。
 * @returns {{ count: number, kinds: string[] }}
 */
function scanSettingsText(text) {
  let strings;
  try {
    const parsed = JSON.parse(text);
    strings = collectStrings(parsed && parsed.permissions, []);
  } catch (_e) {
    strings = [text]; // 壊れた JSON は、そのままの文字列で見る
  }
  let count = 0;
  const kinds = new Set();
  for (const s of strings) {
    const found = findInlineSecrets(s);
    if (found.length > 0) {
      count += 1;
      found.forEach((k) => kinds.add(k));
    }
  }
  return { count, kinds: [...kinds] };
}

/**
 * 点検の本体。テストから直接呼べるよう export する。
 * @returns {Array<{ file: string, isGit: boolean, tracked: boolean, ignored: boolean, count: number, kinds: string[] }>}
 */
function inspect(cwd) {
  const top = git(['rev-parse', '--show-toplevel'], cwd);
  const dirs = [...new Set([top, cwd].filter(Boolean).map((d) => path.resolve(d)))];
  const results = [];

  for (const dir of dirs) {
    const file = path.join(dir, REL);
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (_e) {
      continue; // ファイルが無い → 何もしない
    }

    let tracked = false;
    let ignored = false;
    if (top) {
      // Windows の \ は git の pathspec では特別な意味を持つので / にそろえる
      const rel = path.relative(top, file).split(path.sep).join('/');
      tracked = git(['ls-files', '--error-unmatch', '--', rel], top) !== null;
      ignored = git(['check-ignore', '-q', '--', rel], top) !== null;
    }

    const { count, kinds } = scanSettingsText(text);
    if (tracked || count > 0) {
      results.push({ file: path.relative(top || dir, file) || REL, isGit: Boolean(top), tracked, ignored, count, kinds });
    }
  }
  return results;
}

function buildContext(results) {
  const lines = results.map((r) => {
    const parts = [];
    if (r.tracked) parts.push('git に追跡されています（コミットすると GitHub に上がります）');
    if (r.count > 0) parts.push(`秘密の値が直接書かれたルールが ${r.count} 件（種類: ${r.kinds.join('、')}）`);
    if (r.isGit && !r.tracked && r.count > 0 && !r.ignored) parts.push('このリポジトリの .gitignore では除外されていません');
    return `  - ${r.file}: ${parts.join(' / ')}`;
  });

  const anyTracked = results.some((r) => r.tracked);
  const anySecret = results.some((r) => r.count > 0);
  const both = results.some((r) => r.tracked && r.count > 0);

  const steps = [];
  if (anyTracked) {
    steps.push(
      '追跡を外す: `git rm --cached .claude/settings.local.json` を実行し、リポジトリの `.gitignore` に ' +
        '`.claude/settings.local.json` の1行を足してコミットする（手元のファイルは消えません）'
    );
  }
  if (anySecret) {
    steps.push(
      '直書きのルールを消す: ユーザーに `.claude/settings.local.json` を開いてもらい、該当するルール' +
        '（`PGPASSWORD=` や `Bearer`、キーの文字列が入った行）を削除してもらう。' +
        'あなたが編集する場合は、必ずユーザーの了承を得てから行う'
    );
  }
  if (anySecret && !anyTracked && results.some((r) => r.isGit && !r.ignored)) {
    steps.push('念のため、リポジトリの `.gitignore` にも `.claude/settings.local.json` を足す');
  }
  if (both) {
    steps.push(
      'GitHub に push 済みなら、履歴に値が残っているので、該当するキー・パスワードを作り直す（再発行する）' +
        'ことも合わせて提案する'
    );
  }

  return (
    '【school-starter】`.claude/settings.local.json` の点検結果\n\n' +
    lines.join('\n') +
    '\n\n' +
    'このファイルには、確認画面で「Yes, and don\'t ask again」を選んだコマンドがそのまま保存されます。' +
    'Claude Code は自動で除外リストに入れますが、追跡済みのファイルや別の PC で作ったリポジトリでは守られません。\n\n' +
    '会話の区切りがよいところで、ユーザーに穏やかに次を提案してください（不安を煽らない・急がせない）:\n' +
    steps.map((s, i) => `${i + 1}. ${s}`).join('\n') +
    '\n\n' +
    'YOU MUST: ファイルの中身を cat / Read で表示しない・ルールの文字列や値をチャットに書き出さない。' +
    '伝えるのは「件数と種類」だけにする。\n' +
    '今後は値をコマンドに直接書かず、環境変数（`$VAR`）で渡す（school-starter の見張りが直書きを止めます）。'
  );
}

module.exports = { inspect, scanSettingsText, buildContext };

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', (chunk) => (raw += chunk));
  process.stdin.on('end', () => {
    let input;
    try {
      input = JSON.parse(raw || '{}');
    } catch (_e) {
      process.exit(0);
    }
    if (String(input.source || '') !== 'startup') process.exit(0);

    let results = [];
    try {
      results = inspect(input.cwd || process.cwd());
    } catch (_e) {
      process.exit(0);
    }
    if (results.length === 0) process.exit(0);

    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: buildContext(results),
        },
      })
    );
    process.exit(0);
  });
}
