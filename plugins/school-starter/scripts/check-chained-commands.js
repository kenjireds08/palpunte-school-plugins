#!/usr/bin/env node
/**
 * PreToolUse Hook (Bash): サブコマンド連結が多いコマンドをブロック
 *
 * 仕様:
 *   - stdin に PreToolUse の JSON が来る
 *   - tool_input.command を取り出す
 *   - && / || / ; の連結が THRESHOLD_SEP 個以上ならブロック（exit 2）
 *     - ファイルに書き込む文章（引用符つきの印のヒアドキュメントの本文）は数えない
 *       （CSS や JS を書くだけで止まる誤検知があったため）
 *     - それ以外は、引用符の中も含めて全部の文字で数える
 *   - curl/wget を pipe to sh/bash する危険パターンもブロック
 *   - exit 2 は公式仕様で blocking（exit 1 は non-blocking なので使用禁止）
 *
 * 参考: https://code.claude.com/docs/en/hooks
 */

const THRESHOLD_SEP = 10;

// Hook が危険パターンを検出したときに鳴らす警告音（Stop Hook の通常完了音と区別するため）
// 非同期・detached で鳴らして exit をブロックしない
function playAlertSound() {
  try {
    const { spawn } = require('child_process');
    const cmd =
      'afplay /System/Library/Sounds/Basso.aiff 2>/dev/null || ' +
      'powershell.exe -c "[console]::beep(400,500)" 2>/dev/null || ' +
      'paplay /usr/share/sounds/freedesktop/stereo/dialog-warning.oga 2>/dev/null || ' +
      'pw-play /usr/share/sounds/freedesktop/stereo/dialog-warning.oga 2>/dev/null || ' +
      'printf "\\a\\a\\a"';
    const child = spawn('sh', ['-c', cmd], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    // 音の再生に失敗しても Hook のブロック動作は継続する
  }
}

// 危険な即ブロック対象パターン（連結数に関係なくブロック）
const DANGER_PATTERNS = [
  /curl\s+[^\s|]+\s*\|\s*(sh|bash|zsh)\b/i,       // curl ... | sh
  /wget\s+[^\s|]+\s*\|\s*(sh|bash|zsh)\b/i,       // wget ... | sh
  /\|\s*(sh|bash|zsh)\s*$/i,                       // ... | sh (行末)
  /\bbase64\s+(-d|--decode)\b.*\|\s*(sh|bash)/i,   // base64 -d | sh
  /\beval\s*\$\(\s*(curl|wget|fetch)\b/i,          // eval $(curl/wget/fetch ...)
  /\beval\s+.*base64\s+(-d|--decode)\b/i,          // eval ... base64 -d ...（難読化経由）
  />\s*\/dev\/tcp\//i,                             // > /dev/tcp/ (TCP書き込み)
  />\s*\/dev\/udp\//i,                             // > /dev/udp/ (UDP書き込み)
  /\bxxd\s+-r\b.*\|\s*(sh|bash|zsh)/i,             // xxd -r | sh（16進復号経由）
  /\bpython3?\s+-c\s+.*(exec|eval)\s*\(/i,         // python -c 'exec(...)' / 'eval(...)'
  /\bperl\s+-e\s+.*(system|exec|eval)\s*\(/i,      // perl -e 'system(...)' / 'exec(...)' / 'eval(...)'
  /\bnode\s+-e\s+.*(require\s*\(\s*['"]child_process|exec\s*\()/i, // node -e 'require("child_process")...'
  /\bprintf\s+.*\|\s*(sh|bash|zsh)/i,              // printf ... | sh (base64 回避の亜種)

  // 秘密ファイル exfiltration 複合パターン（v1.15.1）
  // 鍵・env・認証情報を読み取り → パイプで外部送信系コマンドへ、の流れを検出
  // 連結カウントでは捕まらない短い攻撃（例: cat ~/.ssh/id_rsa | base64 | curl ...）を塞ぐ
  /\b(cat|head|tail|less|more|tac|xxd|base64|strings)\s+[^|;&]*(~\/\.ssh|~\/\.aws|~\/\.gnupg|~\/\.azure|~\/\.kube|~\/\.docker|~\/\.supabase|~\/\.config\/gcloud|~\/\.config\/gh|~\/\.git-credentials|~\/\.netrc|~\/\.npmrc|~\/\.pgpass|~\/\.my\.cnf|~\/\.zsh_history|~\/\.bash_history|~\/\.python_history|~\/\.node_repl_history|id_rsa|id_ed25519|id_ecdsa|\.pem|\.p12|\.pfx|\.env|credentials|service-account|serviceAccountKey|firebase-adminsdk|access-token|\.gnupg|Keychains)[^|;&]*\|[^|;&]*\b(curl|wget|nc\b|ncat|socat|http|https-proxy|fetch|upload)/i,

  // 秘密ファイル → base64/xxd で変換 → さらにパイプ（難読化して外部送信する亜種）
  /\b(base64|xxd|openssl\s+enc|openssl\s+base64|gzip|zstd|bzip2)\s+[^|;&]*(~\/\.ssh|~\/\.aws|~\/\.gnupg|id_rsa|id_ed25519|\.pem|\.key|\.env|credentials|access-token|service-account|serviceAccountKey)[^|;&]*\|/i,

  // 痕跡消去パターン（history -c と HISTFILE 無効化の組み合わせ・順序問わず）
  /\bhistory\s+-c\b.*\b(unset\s+HISTFILE|export\s+HISTFILE=)/i,
  /\b(unset\s+HISTFILE|export\s+HISTFILE=\/dev\/null|HISTFILE=\/dev\/null)\b.*\bhistory\s+-c\b/i,

  // rm -rf の事故防止（deny リストが素通った場合の最終防衛・ホームや root を一括削除する亜種）
  /\brm\s+(-rf|-fr|-r\s+-f|-f\s+-r)\s+\$HOME(\s|$|\/)/i,
  /\brm\s+(-rf|-fr)\s+\/\s*$/,
];

// 数えなくてよいのは「ファイルやプログラムに渡すだけの文章」だと、はっきり分かる物だけ。
// 次の形のヒアドキュメントの本文を除く:  cat > a.css <<'EOF' … EOF ／ node - <<'JS' … JS
// 引用符の付いた印（<<'EOF'）の本文は、シェルが中身を実行しない。
// 1か所でも読み切れない書き方があれば何も除かず、今までどおり全部の文字で数える（迷ったら止める）。
const BODY_READERS = /^[ \t]*(?:cat|tee|node|python3?)(?=[ \t]|$)/;
// 文章を命令として実行できる物。本文の外にこれがあれば、本文も数える
const RUNS_TEXT =
  /(?:^|[^\w.-])(?:(?:ba|z|da|k|a|c|tc|fi)?sh|eval|source|exec|trap|alias|function|ssh|su|osascript|pwsh|powershell|cmd)(?![\w-])|(?:^|[\n;&|({]|(?:^|\s)(?:then|do|else|!|time|command|builtin|\w+=\S*)[ \t])[ \t]*\.[ \t]|\$\{?0|SHELL|ZSH_NAME|(?:^|[\s;&|/])(?:make|env[ \t]+-\S*S)(?=\s)|\([ \t]*\)/i;

function countRaw(text) {
  return (text.match(/&&|\|\||;/g) || []).length;
}

// 引用符が1行の中で閉じていて、読み違える書き方が無い行か
function isPlain(line) {
  if (/\$['"$[]|\(\(|\[\[|\w\[|=~|[@!?*+=]\(/.test(line)) return false;
  const rest = line.replace(/'[^']*'|"(?:[^"`\\$]|\$\w|\$\{\w+\})*"/g, ' ').replace(/\$\{\w+\}/g, ' ');
  return !/['"`\\\r]|\$\{/.test(rest);
}

// 本文を除いた残りを返す。読み切れないときは null
function stripBodies(cmd) {
  const lines = cmd.split('\n');
  const outside = [];
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].includes('<<')) last--;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    outside.push(line);
    // 最後の << より後ろは、読み違えても本文に見せかけられない。1行まるごとのコメントも同じ
    if (i > last || /^[ \t]*#/.test(line)) continue;
    const at = line.indexOf('<<');
    if (at === -1) {
      if (!isPlain(line)) return null;
      continue;
    }
    const before = line.slice(0, at);
    const m = /^<<(-?)[ \t]?(?:'(\w+)'|"(\w+)")(?=[ \t;&>]|$)/.exec(line.slice(at));
    if (!m) return null;
    const after = line.slice(at + m[0].length);
    if (!isPlain(before) || !isPlain(after)) return null;
    // 印のある行には、かっこ・コメント・別の << や < を許さない（| sh や | $0 は RUNS_TEXT で見る）
    if (/[#(){}<]/.test(before + after)) return null;
    // 本文を受け取るのが、文章を読むだけの命令か（引用符の中の ; や >| を区切りと間違えない）
    const reader = before
      .replace(/'[^']*'|"[^"]*"/g, 'Q')
      .replace(/&?>>?[|&]?/g, '>')
      .split(/[;&|]/)
      .pop();
    if (!BODY_READERS.test(reader)) return null;
    const word = m[2] || m[3];
    let end = i + 1;
    while (end < lines.length && (m[1] ? lines[end].replace(/^\t+/, '') : lines[end]) !== word) end++;
    if (end >= lines.length) return null;
    i = end;
  }
  return outside.join('\n');
}

function countChain(cmd) {
  if (!cmd.includes('<<')) return countRaw(cmd);
  const outside = stripBodies(cmd);
  return outside === null || RUNS_TEXT.test(outside) ? countRaw(cmd) : countRaw(outside);
}

let data = '';
process.stdin.on('data', (c) => (data += c));
process.stdin.on('end', () => {
  try {
    const input = JSON.parse(data);
    const cmd = input.tool_input?.command || '';

    // 危険パターン即ブロック
    for (const pattern of DANGER_PATTERNS) {
      if (pattern.test(cmd)) {
        console.error(
          `[Hook] BLOCKED: 危険なコマンドパターンを検出しました (${pattern}). ` +
            `curl/wget を直接シェルにパイプする実行は拒否します。`
        );
        playAlertSound();
        process.exit(2); // blocking
      }
    }

    // サブコマンド連結数カウント
    const seps = countChain(cmd);
    if (seps >= THRESHOLD_SEP) {
      console.error(
        `[Hook] BLOCKED: サブコマンド連結が多すぎます（${seps}個）。` +
          `プロンプトインジェクション対策のためブロックしました。` +
          `1つずつに分けて実行してください。長い文章やプログラムは Write でファイルに書いてください。`
      );
      playAlertSound();
      process.exit(2); // blocking
    }

    // OK: そのまま通す
    process.stdout.write(data);
    process.exit(0);
  } catch (e) {
    // JSON パースエラー等: Hook 自身のバグで実行を妨げないよう通過させる
    console.error(`[Hook] check-chained-commands parse error: ${e.message}`);
    process.stdout.write(data);
    process.exit(0);
  }
});
