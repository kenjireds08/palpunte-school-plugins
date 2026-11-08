#!/usr/bin/env node
/**
 * PreToolUse Hook (Bash): コマンド文字列に秘密の値（パスワード・API キー・トークン）が
 * 直接書かれていたら止め、環境変数（$VAR）で渡すよう Claude に書き直させる。
 *
 * 背景（2026-11-08）:
 *   確認画面で「Yes, and don't ask again」を選ぶと、承認したコマンドが文字列のまま
 *   `.claude/settings.local.json` の permissions.allow に保存される。コマンドに値が
 *   直書きされていると、値ごとファイルに残り、そのファイルが GitHub に上がる事故が起きる。
 *   出典: https://apiiro.com/blog/coding-agents-leaking-secrets-github-dont-ask-again
 *   → 確認画面より手前（PreToolUse）で止めれば、そもそも保存されない。
 *
 * 設計方針（誤検知を避ける）:
 *   - 形がはっきりしたものだけを狙う（PGPASSWORD=値 / DB 接続 URL のパスワード /
 *     Authorization: Bearer 値 / 既知のキー形式 / JWT）
 *   - `$VAR` / `${VAR}` / `$(...)` での参照は通す（値がコマンドに出ないため）
 *   - ドキュメントの穴埋め（[YOUR-PASSWORD] / <token> / xxxx）や、
 *     手元の Supabase（localhost / 127.0.0.1）の既定パスワードは通す
 *   - 検出結果は「種類」だけを返し、値そのものは扱わない（ログにも出さない）
 *
 * 仕様:
 *   - stdin に PreToolUse の JSON が来る。tool_input.command を検査。
 *   - 該当時は exit 2（blocking・公式仕様）。JSON パースエラー時は素通し。
 *
 * 参考: https://code.claude.com/docs/en/hooks
 */

// 警告音（guard-env-access.js と同方針）
function playAlertSound() {
  try {
    const { spawn } = require('child_process');
    const cmd =
      'afplay /System/Library/Sounds/Basso.aiff 2>/dev/null || ' +
      'powershell.exe -c "[console]::beep(400,500)" 2>/dev/null || ' +
      'paplay /usr/share/sounds/freedesktop/stereo/dialog-warning.oga 2>/dev/null || ' +
      'pw-play /usr/share/sounds/freedesktop/stereo/dialog-warning.oga 2>/dev/null || ' +
      'printf "\\a\\a"';
    const child = spawn('sh', ['-c', cmd], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (e) {
    // 音の再生失敗は無視
  }
}

// ドキュメントの穴埋め・ダミー値か（値の中身を見て判定するだけで、外には出さない）
function isPlaceholder(v) {
  if (!v) return true;
  if (v.startsWith('$')) return true; // $VAR / ${VAR} / $(...)
  if (/^[\[<{]/.test(v)) return true; // [YOUR-PASSWORD] / <token> / {password}
  if (/^\*+$/.test(v)) return true; // ****
  if (/^(.)\1+$/.test(v)) return true; // xxxxxx / 000000
  if (/x{4,}|X{4,}|\.{3}/.test(v)) return true; // sk-ant-xxxx... / abc...
  if (/^(your|my)[-_]?/i.test(v)) return true; // your-password / YOUR_API_KEY
  if (/^(password|passwd|pass|pw|secret|token|changeme|example)$/i.test(v)) return true;
  return false;
}

// 引用符を外す（"abc" / 'abc' → abc）
function unquote(v) {
  return v.replace(/^["']/, '').replace(/["']$/, '');
}

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[?::1\]?|0\.0\.0\.0|host\.docker\.internal)(:|\/|$)/i;

// 既知のキー形式（値の形がはっきりしているもの）
const KNOWN_KEY_PATTERNS = [
  { kind: 'Anthropic の API キー', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: 'OpenAI の API キー', re: /\bsk-proj-[A-Za-z0-9_-]{20,}/g },
  { kind: 'Supabase の secret キー', re: /\bsb_secret_[A-Za-z0-9_-]{16,}/g },
  { kind: 'Supabase のアクセストークン', re: /\bsbp_[A-Za-z0-9]{30,}/g },
  { kind: 'GitHub のトークン', re: /\bghp_[A-Za-z0-9]{30,}/g },
  { kind: 'GitHub のトークン', re: /\bgithub_pat_[A-Za-z0-9_]{30,}/g },
  { kind: 'Google の API キー', re: /\bAIza[0-9A-Za-z_-]{35}/g },
  // Resend: re_ + 英数字 + _ + 英数字（例 re_Ab12Cd34_...）。数字を含むものだけ
  { kind: 'Resend の API キー', re: /\bre_[A-Za-z0-9]{6,12}_[A-Za-z0-9]{16,}/g, needDigit: true },
  { kind: 'Notion のトークン', re: /\bntn_[A-Za-z0-9]{30,}/g },
  // JWT（Supabase の anon / service_role キーもこの形）
  {
    kind: 'JWT（Supabase のキーなど）',
    re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  },
];

/**
 * コマンド文字列から、直書きされた秘密の値の「種類」を返す（値は返さない）。
 * @param {string} cmd
 * @returns {string[]} 見つかった種類（重複なし）。無ければ空配列
 */
function findInlineSecrets(cmd) {
  if (typeof cmd !== 'string' || cmd === '') return [];
  const kinds = new Set();

  // 1) PGPASSWORD=値（MYSQL_PWD も同じ扱い）
  const pwRe = /\b(?:PGPASSWORD|MYSQL_PWD)=("[^"]*"|'[^']*'|[^\s;&|]*)/g;
  let m;
  while ((m = pwRe.exec(cmd))) {
    if (!isPlaceholder(unquote(m[1]))) kinds.add('データベースのパスワード（PGPASSWORD）');
  }

  // 2) 接続 URL の user:password@host
  const urlRe =
    /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@\/'"]+:([^\s@'"]+)@([^\s'"]*)/gi;
  while ((m = urlRe.exec(cmd))) {
    const pw = m[1];
    const host = m[2];
    if (isPlaceholder(pw)) continue;
    if (LOCAL_HOST.test(host)) continue; // 手元の DB（supabase start 等）は対象外
    kinds.add('データベース接続 URL のパスワード');
  }

  // 3) Authorization: Bearer 値
  const bearerRe = /\bBearer\s+([^\s"'\\]+)/gi;
  while ((m = bearerRe.exec(cmd))) {
    const tok = m[1];
    if (isPlaceholder(tok)) continue;
    if (tok.length < 16) continue; // 短いものは説明用の文字列とみなす
    if (/^[A-Z0-9_]+$/.test(tok) && /_/.test(tok)) continue; // API_TOKEN_HERE のような名前
    kinds.add('Authorization ヘッダーのトークン');
  }

  // 4) 既知のキー形式
  for (const { kind, re, needDigit } of KNOWN_KEY_PATTERNS) {
    re.lastIndex = 0;
    while ((m = re.exec(cmd))) {
      const v = m[0];
      if (isPlaceholder(v.replace(/^[a-z]+[-_](?:[a-z]+[-_])?/i, ''))) continue;
      if (needDigit && !/\d/.test(v)) continue;
      kinds.add(kind);
    }
  }

  return [...kinds];
}

const BLOCK_MESSAGE = (kinds) =>
  '[Hook] BLOCKED: コマンドに秘密の値が直接書かれています（種類: ' +
  kinds.join('、') +
  '）。\n' +
  '理由: 確認画面で「Yes, and don\'t ask again」が選ばれると、承認したコマンドが値ごと ' +
  '.claude/settings.local.json に保存され、そのファイルが GitHub に上がると値が漏れます。\n' +
  '書き直し方: 値を直接書かず、環境変数で渡してください。\n' +
  '  - 例: PGPASSWORD="$PGPASSWORD" psql ... / curl -H "Authorization: Bearer $API_TOKEN" ... / psql "$DATABASE_URL"\n' +
  '  - 値は .env.local に置き、`node --env-file=.env.local scripts/xxx.ts` のようにスクリプト側で読ませる\n' +
  '  - それが難しければ、ユーザーに自分のターミナルで実行してもらう（コマンドの形だけ案内する）\n' +
  '注意: 値を分割・連結・エンコードして、この見張りをすり抜けようとしないこと。値をチャットに書き出さないこと。';

// テストから直接呼べるよう export
module.exports = { findInlineSecrets, isPlaceholder };

if (require.main === module) {
  let data = '';
  process.stdin.on('data', (c) => (data += c));
  process.stdin.on('end', () => {
    try {
      const input = JSON.parse(data);
      const cmd = input.tool_input?.command || '';
      const kinds = findInlineSecrets(cmd);
      if (kinds.length > 0) {
        console.error(BLOCK_MESSAGE(kinds));
        playAlertSound();
        process.exit(2); // blocking
      }
      process.stdout.write(data);
      process.exit(0);
    } catch (e) {
      console.error(`[Hook] guard-inline-secrets parse error: ${e.message}`);
      process.stdout.write(data);
      process.exit(0);
    }
  });
}
