#!/usr/bin/env node
/**
 * PreToolUse Hook (Bash / Read): .env 系シークレットファイルを「読み取る」コマンドと Read をブロック
 *
 *   - 2026-11-20 追加: Cloudflare Workers の手元の秘密の値 `.dev.vars`（`.dev.vars.<環境名>` も）を .env と同じに守る。
 *     `.dev.vars.example` などのダミーは `.env.example` と同じく許可。
 *   - 2026-11-20 追加: matcher `Read` からも呼ぶ。tool_input.file_path の最後の名前が秘密のファイルなら止める
 *     （.env も同じに止める。setup で配る permissions.deny の Read(./.env*) は setup 前と .dev.vars を守れないため）。
 *     Grep ツールや inline スクリプト（node -e 等）経由の読み取りはこの Hook では見ない（下の方針どおり deny と sandbox に委ねる）。
 *
 * 背景:
 *   - permissions.deny の Read(./.env*) / Bash(* .env*) は .env 直読みを止めるが、
 *     (a) /school-starter:setup を実行する前（install 直後の中間状態）は deny が未配布
 *     (b) deny は ~/.claude/settings.json 依存で、設定が外れると無防備
 *   - この Hook はプラグイン同梱なので setup 未実行でも効き、deny と独立した層を足す。
 *   - sandbox（OS レベル防御）は Windows 受講生に WSL2 を強いるため任意。その代替として
 *     「明白に .env を読むコマンド」をコマンド文字列段階で止める軽量ガード。
 *
 * 設計方針（誤検知を避ける）:
 *   - 「読み取り/表示する動詞 + 実 .env ファイル」の共起のみブロックする。
 *   - `npm run dev` / `next dev` 等は .env をコマンドラインに出さないので素通り（正規の読み込みは妨げない）。
 *   - `.env.example` / `.env.sample` / `.env.template` / `.env.dist` はダミー値なので許可。
 *   - 書き込み（echo >> .env）/ コピー（cp .env.example .env.local）/ 一覧（ls .env*）は対象外。
 *     値の漏洩に直結する「中身を読む」操作だけに絞る。
 *   - inline スクリプト（python -c / node -e 等）は読み取りと書き込み（writeFileSync('.env.local')）を
 *     コマンド文字列から判別しにくく、正規の .env 生成まで誤爆するため、2026-06-14 は対象外にした（Codex レビュー P2）。
 *     2026-12-08（v1.33.0）: 読み取りとはっきり分かる形（node -p・node -e の readFileSync・python -c の open/read_text）
 *     と、コピー元が秘密のファイルの cp だけを足した（detectInlineOrCopy）。書き込みと見本からのコピーは今までどおり通す。
 *
 * 仕様:
 *   - stdin に PreToolUse の JSON が来る。tool_input.command を検査。
 *   - 該当時は exit 2（blocking・公式仕様）。exit 1 は non-blocking なので使わない。
 *   - JSON パースエラー時は素通し（Hook 自身のバグで作業を止めない）。
 *
 * 参考: https://code.claude.com/docs/en/hooks
 */

// 警告音（check-chained-commands.js と同方針・非同期 detached で exit をブロックしない）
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
    // 音の再生失敗は無視（ブロック動作は継続）
  }
}

// 守る秘密のファイルは 2 種類（2026-11-20 に .dev.vars を追加）:
//   - .env 系（Next.js など）: .env / .env.local / .env.production …
//   - .dev.vars 系（Cloudflare Workers の手元の秘密の値）: .dev.vars / .dev.vars.staging …
// どちらも続きが .example / .sample / .template / .dist / .defaults の 1 つだけならダミー値なので許可する
// （.env.example と同じ扱い。.env.local.example のように間に挟まるものは今までどおり秘密とみなす）。
const DUMMY_REST = /^\.(example|sample|template|dist|defaults?)$/i;
const SECRET_TOKEN_RE = /\.(?:dev\.vars|env)(?:\.[A-Za-z0-9_.-]+)?/gi;
// 読み取りの形の正規表現で使う「秘密のファイル名」の部分（.envrc・.environment は \b で外れる）
const SECRET_FILE = String.raw`\.(?:env|dev\.vars)\b`;

// ".dev.vars.x" / ".env.x" を「種類」と「続き（.x）」に分ける
function restOf(token) {
  return /^\.dev\.vars/i.test(token) ? token.slice('.dev.vars'.length) : token.slice('.env'.length);
}

// コマンド中に「ダミーでない実 .env / .dev.vars ファイル」への参照があるか
function hasSecretEnvRef(cmd) {
  const tokens = cmd.match(SECRET_TOKEN_RE) || [];
  return tokens.some((t) => !DUMMY_REST.test(restOf(t)));
}

// Read ツールで開くファイルが秘密のファイルか（パスの最後の名前で見る。Windows の \ 区切りにも対応）
function isSecretFilePath(filePath) {
  if (typeof filePath !== 'string' || filePath === '') return false;
  const name = filePath.split(/[\\/]/).pop();
  if (!/^(\.env|\.dev\.vars)(\..+)?$/i.test(name)) return false; // .envrc・.environment・app.env などは対象外
  return !DUMMY_REST.test(restOf(name));
}

// 「.env / .dev.vars の中身を読む/表示する」明白なパターン
const READ_PATTERNS = [
  // 表示・ダンプ系コマンド + 秘密のファイル（cat .env / less .env.local / base64 .env / cat .dev.vars ...）
  new RegExp(String.raw`\b(cat|head|tail|tac|nl|less|more|xxd|od|strings|hexdump|base64|bat|view|vi|vim|nano|emacs|cut|paste|column|fold|rev)\s+[^|;&]*` + SECRET_FILE, 'i'),
  // 検索系 + 秘密のファイル（grep KEY .env / awk ... .env / sed ... .dev.vars）
  new RegExp(String.raw`\b(grep|egrep|fgrep|rg|ag|ack|awk|sed)\s+[^|;&]*` + SECRET_FILE, 'i'),
  // シェルへの読み込み（source .env / . ./.env.local / source .dev.vars）
  new RegExp(String.raw`(^|[;&|]|\s)(source|\.)\s+[^\s;&|]*` + SECRET_FILE, 'i'),
  // 入力リダイレクト（cmd < .env / cmd < .dev.vars）
  new RegExp(String.raw`<\s*[^\s;&|]*` + SECRET_FILE, 'i'),
];

// .gitignore への除外確認 / git の追跡状況確認は「.env の中身を読む」のではなく
// 「.env が除外・未追跡か確認する」正規のセキュリティ操作なので許可する。
// 第4回ハンズオンで「.gitignore に .env* があるか」「git に .env が乗っていないか」の
// 確認（grep '\.env' .gitignore / git ls-files | grep .env 等）を多用するため必須の除外
// （誤爆防止・本番前チェックで発見・2026-06-15）。
const IGNORE_CHECK_CONTEXT =
  /(\.gitignore|git\s+check-ignore|git\s+ls-files|git\s+status|git\s+diff|git\s+log)/i;

// --- inline スクリプト・cp で中身を読む形（2026-12-08 追加・v1.33.0） ---
// 練習で、cat 系を止めても python3 -c / node -p / cp で .env・.dev.vars が読める穴が見つかった。
// 正規の書き込み（node -e "...writeFileSync('.env.local')"）や見本からのコピー（cp .env.example .env.local）は
// 今までどおり通すため、「読む」とはっきり分かる形だけに絞る:
//   - node -p / --print: 結果をそのまま画面に出す。秘密のファイルに触れていれば読み取り
//   - node -e / --eval: readFileSync / readFile / createReadStream / loadEnvFile で読むとき
//   - python -c: open('<秘密>')（モード無し・'r'・'rb'・encoding だけ指定など、書き込みの 'w' 'a' 'x' 以外）・read_text・dotenv で読むとき（'w' 'a' での書き込みは通す）
//   - cp: コピー元が秘密のファイル（コピー先は自由に開けてしまう）
const NODE_PRINT_RE = /\bnode(?:\.exe)?\s+(?:[^|;&]*\s)?(?:-p|--print)\b/i;
const NODE_EVAL_READ_RE =
  /\bnode(?:\.exe)?\s+(?:[^|;&]*\s)?(?:-e|--eval)\b[^|;&]*\b(?:readFileSync|readFile|createReadStream|loadEnvFile)\b/i;
const PY_INLINE_RE = /\bpython[0-9.]*(?:\.exe)?\s+(?:-\w+\s+)*-c\b/i;
const PY_READ_RE = new RegExp(
  String.raw`open\(\s*['"][^'"]*` + SECRET_FILE + String.raw`[^'"]*['"](?!\s*,\s*(?:mode\s*=\s*)?['"][wax])|read_text|read_bytes|dotenv_values|load_dotenv`,
  'i'
);
// cp の後ろの「オプションでない最初の引数」＝コピー元
const CP_SOURCE_RE = /(?:^|[;&|(]\s*|\s)cp\s+(?:-[^\s]+\s+)*(['"]?)([^\s'"]+)\1/gi;

function detectInlineOrCopy(cmd) {
  if (PY_INLINE_RE.test(cmd) && PY_READ_RE.test(cmd)) return true;
  if (NODE_PRINT_RE.test(cmd) || NODE_EVAL_READ_RE.test(cmd)) return true;
  for (const m of cmd.matchAll(CP_SOURCE_RE)) {
    if (isSecretFilePath(m[2])) return true;
  }
  return false;
}

function detect(cmd) {
  if (IGNORE_CHECK_CONTEXT.test(cmd)) return false; // 除外・追跡の確認は許可
  if (!hasSecretEnvRef(cmd)) return false; // .env.example だけ等は許可
  return READ_PATTERNS.some((p) => p.test(cmd)) || detectInlineOrCopy(cmd);
}

// 環境変数の値を丸ごと画面に出すコマンド（2026-11-08 追加）
// 存在確認のつもりで値を出してしまう事故を止める。狙いを絞り、普段のコマンドは通す:
//   - `ps -ef` / `ps aux`（環境変数は出ない）は通す。止めるのは BSD 形式の e（`ps e` / `ps eww` / `ps auxe`）と `-E`
//   - `env FOO=bar cmd`（変数を付けて実行）は通す。止めるのは引数なしの `env`（一覧表示）だけ
//   - `pgrep -f 名前` は通す。止めるのは l を含む `pgrep -fl` / `pgrep -lf`
const ENV_DUMP_PATTERNS = [
  /(^|[;&|(]\s*|\s)printenv\b/,
  /(^|[;&|(]\s*)env\s*($|[|;&)>])/,
  /\bpgrep\s+(?:-\w+\s+)*-\w*l/,
  /\bps\s+(?:[^\s\-|;&]*e[^\s|;&]*|(?:[^\s|;&]+\s+)*-\w*E)(\s|$|[|;&])/,
];

function detectEnvDump(cmd) {
  return ENV_DUMP_PATTERNS.some((p) => p.test(cmd));
}

// テストから直接呼べるよう export（Hook 実行時は module.parent が無い）
module.exports = { detect, hasSecretEnvRef, detectEnvDump, isSecretFilePath, detectInlineOrCopy };

if (require.main === module) {
  let data = '';
  process.stdin.on('data', (c) => (data += c));
  process.stdin.on('end', () => {
    try {
      const input = JSON.parse(data);
      // Read ツール（matcher: Read）: 開こうとしているファイルの名前で見る
      const filePath = input.tool_input?.file_path;
      if (isSecretFilePath(filePath)) {
        console.error(
          '[Hook] BLOCKED: 秘密の値のファイル（.env / .env.local / .dev.vars など）を Read で開こうとしました。' +
            '中身は API キーや合言葉を含むため開きません。' +
            'ファイルがあるかだけを確かめる（ls -a で名前を見る）か、.gitignore に入っているかを確かめてください。' +
            '見本の値を見たいときは .env.example / .dev.vars.example を開いてください。'
        );
        playAlertSound();
        process.exit(2); // blocking
      }
      const cmd = input.tool_input?.command || '';
      if (detect(cmd)) {
        console.error(
          '[Hook] BLOCKED: .env 系シークレットファイルを読み取るコマンドを検出しました。' +
            '.env / .env.local / .dev.vars 等の中身は API キー・認証情報を含むため読み取りを拒否します。' +
            'python3 -c / node -p / cp で中身を取り出す形も同じに止めます。' +
            '値の確認が必要なら「ファイルが存在するか」だけを確認する（中身は開かない）か、' +
            '公開先の秘密の置き場（Cloudflare の Secrets／Vercel の Sensitive な環境変数）で管理してください。'
        );
        playAlertSound();
        process.exit(2); // blocking
      }
      if (detectEnvDump(cmd)) {
        console.error(
          '[Hook] BLOCKED: 環境変数の値を丸ごと画面に出すコマンドを検出しました' +
            '（printenv / 引数なしの env / pgrep -fl / ps e など）。' +
            '出た値は会話の記録に残り、キーの作り直しが必要になります。\n' +
            '書き直し方: 設定されているかだけを確かめるなら [ -n "${VAR+x}" ] && echo "設定あり" || echo "未設定" 、' +
            'プログラムが動いているかを見るなら pgrep -f 名前（l を付けない）や ps -ef を使ってください。'
        );
        playAlertSound();
        process.exit(2); // blocking
      }
      process.stdout.write(data);
      process.exit(0);
    } catch (e) {
      // パースエラー等は素通し（過剰防御を避ける）
      console.error(`[Hook] guard-env-access parse error: ${e.message}`);
      process.stdout.write(data);
      process.exit(0);
    }
  });
}
