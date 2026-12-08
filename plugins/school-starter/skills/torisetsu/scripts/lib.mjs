/**
 * Torisetsu の共通処理（作業フォルダ・Playwright と ffmpeg-static の解決・台本の読み込みと検証・
 * 対象の解決・役ごとのブラウザの開き方・押さないものの照合・文字の差し込み・定数）。
 *
 * 受講生の Node 20.6 以上でそのまま動かすため、型の無い .mjs で書く（型は JSDoc に残す）。
 * 自分の場所は fileURLToPath(import.meta.url) で求める（フォルダ名だけを返す import.meta のプロパティは
 * Node 20.11 未満に無いため使わない）。
 * 公開関数・定数の一覧と引数は references/scenario.md の付録に凍結してある。変えるときはそちらも直す。
 *
 * 直接起動すると台本の検証だけを行う:
 *   node <torisetsu>/scripts/lib.mjs validate [--studio <作業フォルダ>] [--scenario <file>]
 */
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

// ---------------------------------------------------------------- 場所・定数

/** この道具一式（*.mjs）が置かれているフォルダ */
export const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
/** スキルのフォルダ（SKILL.md のある場所。SKILL.md の <torisetsu> の実体） */
export const SKILL_DIR = path.dirname(SCRIPTS_DIR);
/** lib を除く道具の名前（check.mjs が印字・SKILL.md が呼ぶ） */
export const TOOL_NAMES = ["check", "explore", "shoot", "build", "narrate", "record", "mux"];

/** 終了コード（manual-capture と同じ並び。6 は無い） */
export const EXIT = Object.freeze({ OK: 0, USAGE: 1, LOGIN: 2, FAIL: 3, TOOL: 4, STALE: 5 });

/** 見た目・時間・容量の決まり（道具はここだけを見る） */
export const CONST = Object.freeze({
  markColor: "#E5484D",
  markWidth: 4,
  markRadius: 8,
  markOffset: 4,
  badgeSize: 28,
  cursorMoveMs: 600,
  rippleMs: 800,
  rippleColor: "#ffffff",
  durationToleranceSec: 2.5,
  defaultTimeoutMs: 45000,
  navTimeoutMs: 60000,
  pollMs: 200,
  stateMaxAgeHours: 24,
  maxVideoSec: 45,
  maxVideoSecCap: 150,
  maxVideosTotalSec: 300,
  titleCardSec: 2.5,
  titleCardFadeSec: 0.4,
  maxCutsPerRole: 15,
  sayPadSec: 0.6,
  ttsSampleRate: 24000,
  crf: 28,
  crfRetry: 32,
  maxMp4Bytes: 10 * 1024 * 1024,
  singleMaxBytes: 10 * 1024 * 1024,
  retryOnTextMax: 2,
  loginRetryWaitMs: 30000,
  settleMaxMs: 5000,
  exploreMaxPages: 24,
  exploreDepth: 3,
  exploreBudgetSec: 120,
  exploreAriaMaxBytes: 8192,
  nodeMin: Object.freeze([20, 6, 0]),
  playwrightVersion: "1.61.1",
});

/**
 * 動画の冒頭のタイトルの画面の秒（0.3.6。titleCard が false なら 0。書かなければ出す）。mux が動画の頭に足し、
 * 長さの上限（validate の maxSec・合計、narrate・record の maxSec）にはこの秒も含める
 * @param {any} video
 */
export function titleSecOf(video) {
  return video !== null && typeof video === "object" && video.titleCard === false ? 0 : CONST.titleCardSec;
}

/** output/ に置いてよい拡張子（公開してよいものだけ） */
export const OUTPUT_EXTS = Object.freeze([".html", ".css", ".png", ".jpg", ".mp4"]);
/** hide の <style> に付ける属性（record のカーテン外しはこの <style> の存在を確かめる） */
export const HIDE_ATTR = "data-ts-hide";
/** shoot が足す注釈要素に付ける属性（撮ったあと 0 件に戻す） */
export const MARK_ATTR = "data-ts-mark";

/**
 * コマンドの中のパスを二重引用符で囲む（0.3.7。ユーザー名に空白がある PC（C:\Users\Taro Yamada など）でも、
 * PowerShell・cmd・bash・zsh のどれでもそのまま打てる形）。「次にすること」などに出すコマンドのパスは全部これを通す
 * @param {string} p
 */
export function quotePath(p) {
  return `"${String(p)}"`;
}

/** @param {string} studio */
export function NPM_INSTALL_LINE(studio) {
  return `npm install --prefix ${quotePath(studio)} --save-dev --save-exact playwright@${CONST.playwrightVersion} ffmpeg-static`;
}

/** chromium を入れるコマンド（0.3.7。道具の置き場の playwright の cli.js。パスは引用符つき） @param {string} studio */
export function chromiumInstallLine(studio) {
  return `node ${quotePath(path.join(toolsDir(studio), "node_modules", "playwright", "cli.js"))} install chromium`;
}

/** スキルの版（VERSION の 1 行目。無ければ null） */
export function skillVersion() {
  try {
    return fs.readFileSync(path.join(SKILL_DIR, "VERSION"), "utf8").trim().split(/\r?\n/)[0] || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- 声のエンジン（ここ 1 か所だけ）

/**
 * 声のエンジン。どちらも VOICEVOX 互換の HTTP（/version /speakers /audio_query /synthesis）。
 * 話者 ID は持たない（narrate が /speakers からキャラ名＋スタイル名の完全一致で引く）。
 * @typedef {{ id: string, engineName: string, host: string, port: number, creditPrefix: string, startHint: string, policyUrl: string }} Engine
 * @type {Readonly<Record<string, Engine>>}
 */
export const ENGINES = Object.freeze({
  voicevox: Object.freeze({
    id: "voicevox",
    engineName: "VOICEVOX",
    host: "127.0.0.1",
    port: 50021,
    creditPrefix: "VOICEVOX",
    startHint: "VOICEVOX のアプリを起動してから、同じ依頼文をもう一度送ってください",
    policyUrl: "https://voicevox.hiroshiba.jp/",
  }),
  aivisspeech: Object.freeze({
    id: "aivisspeech",
    engineName: "AivisSpeech",
    host: "127.0.0.1",
    port: 10101,
    creditPrefix: "AivisSpeech",
    startHint: "AivisSpeech のアプリを起動してから、同じ依頼文をもう一度送ってください",
    policyUrl: "https://aivis-project.com/",
  }),
});
export const DEFAULT_ENGINE = "voicevox";

/**
 * 使う声のエンジン。台本（または video.voice）の engine で選ぶ。無ければ DEFAULT_ENGINE。
 * 環境変数 TORISETSU_VOICE_BASE_URL があれば baseUrl だけ置き換える（テストの偽サーバ用）。
 * @param {any} [scenarioOrVoice]
 * @returns {Engine & { baseUrl: string }}
 */
export function voiceEngine(scenarioOrVoice) {
  const voice = scenarioOrVoice?.video?.voice ?? scenarioOrVoice?.voice ?? scenarioOrVoice;
  const id = typeof voice?.engine === "string" ? voice.engine : DEFAULT_ENGINE;
  const e = ENGINES[id];
  if (!e) fail(EXIT.USAGE, `声のエンジン「${id}」は使えません（使えるのは ${Object.keys(ENGINES).join("・")}）`);
  const override = process.env.TORISETSU_VOICE_BASE_URL;
  const baseUrl = override ? override.replace(/\/+$/, "") : `http://${e.host}:${e.port}`;
  return { ...e, baseUrl };
}

/**
 * 動画・HTML に入れるクレジットの文（例 "VOICEVOX:ずんだもん"）
 * @param {Engine} engine
 * @param {string} character
 */
export function creditFor(engine, character) {
  return `${engine.creditPrefix}:${character}`;
}

// ---------------------------------------------------------------- エラーと入口

export class TorisetsuError extends Error {
  /**
   * @param {number} code
   * @param {string} message
   * @param {string} [hint]
   */
  constructor(code, message, hint) {
    super(message);
    this.name = "TorisetsuError";
    this.code = code;
    this.hint = hint;
    /** forbid に当たって止まったとき true（ログインのやり直しをしない） */
    this.forbid = false;
  }
}

/**
 * @param {number} code
 * @param {string} message
 * @param {string} [hint]
 * @returns {never}
 */
export function fail(code, message, hint) {
  throw new TorisetsuError(code, message, hint);
}

/**
 * 道具の入口。TorisetsuError は message と「次にすること」を出してその終了コードで終わる。
 * それ以外の例外は終了コード 3。
 * @param {() => Promise<number | void>} fn
 */
export function main(fn) {
  Promise.resolve()
    .then(fn)
    .then(
      (code) => process.exit(typeof code === "number" ? code : EXIT.OK),
      (e) => {
        if (e instanceof TorisetsuError) {
          console.error(e.message);
          if (e.hint) console.error(`次にすること: ${e.hint}`);
          process.exit(e.code);
        }
        console.error(`想定外のエラーで止まりました: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
        process.exit(EXIT.FAIL);
      },
    );
}

/**
 * 引数を `--key value` / `--key=value` / `--flag` の形で読む
 * @param {string[]} argv
 * @returns {{ opts: Record<string, string | true>, rest: string[] }}
 */
export function parseArgs(argv) {
  /** @type {Record<string, string | true>} */
  const opts = {};
  /** @type {string[]} */
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) opts[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) opts[a.slice(2)] = argv[++i];
      else opts[a.slice(2)] = true;
    } else {
      rest.push(a);
    }
  }
  return { opts, rest };
}

// ---------------------------------------------------------------- 作業フォルダ

/** 作業フォルダの名前（0.3.0。Claude Code で開いている案件のフォルダの下に作る） */
export const WORK_DIR_NAME = "torisetsu";

/**
 * 0.2.x の作業フォルダ（guide-studio）の形か: 直下に scenario.json と state/ か work/ がある
 * @param {string} dir
 */
export function isLegacyStudio(dir) {
  return fs.existsSync(path.join(dir, "scenario.json")) && (fs.existsSync(path.join(dir, "state")) || fs.existsSync(path.join(dir, "work")));
}

/**
 * 作業フォルダ（0.3.0）。--studio があればその絶対パス。無ければ、いま開いているフォルダ（道具を打った場所）の下の
 * torisetsu/。ただし、開いているフォルダが 0.2.x の作業フォルダ（guide-studio の形。直下に scenario.json がある）で、
 * その下に torisetsu/ がまだ無いときは、そのフォルダをそのまま使う（前の版で作った台本と画像を続けて使えるように）。
 * 開いているフォルダがホームフォルダかルートのときは作らずに止める（案件のフォルダを開いてもらう）
 * @param {{ studio?: string | true }} [opts]
 * @param {string} [cwd]
 */
export function studioDir(opts = {}, cwd = process.cwd()) {
  if (typeof opts.studio === "string" && opts.studio) return path.resolve(opts.studio);
  const here = path.resolve(cwd);
  const sub = path.join(here, WORK_DIR_NAME);
  if (fs.existsSync(sub)) return sub;
  if (isLegacyStudio(here)) return here;
  if (here === path.resolve(os.homedir()) || here === path.parse(here).root) {
    fail(EXIT.USAGE, `いま開いているフォルダ（${here}）はホームフォルダかルートです。ここには作業フォルダを作りません`, "Claude Code で案件のフォルダ（ガイドを作るアプリのフォルダや、そのための新しいフォルダ）を開いてから、同じ依頼文をもう一度送ってください");
  }
  return sub;
}

/** 道具（playwright・ffmpeg-static）の既定の置き場（0.3.0。案件ごとに入れ直さない共通の場所。0.2.x の guide-studio と同じ） */
export function defaultToolsDir() {
  return path.join(os.homedir(), "claude-code-projects", "guide-studio");
}

/**
 * 道具（npm のパッケージ）を読む場所。作業フォルダの直下に node_modules/<name> があればそこ（0.2.x の guide-studio・テスト）、
 * 無ければ環境変数 TORISETSU_TOOLS（講師・テスト用）、それも無ければ既定の置き場（defaultToolsDir）。
 * 案件のフォルダの node_modules（そのアプリが使う別の版の playwright など）は見ない
 * @param {string} studio
 * @param {string} [name] パッケージの名前（既定 playwright）
 */
export function toolsDir(studio, name = "playwright") {
  if (studio && fs.existsSync(path.join(path.resolve(studio), "node_modules", name, "package.json"))) return path.resolve(studio);
  const env = process.env.TORISETSU_TOOLS;
  if (typeof env === "string" && env.trim()) return path.resolve(env.trim());
  return defaultToolsDir();
}

/** @param {string} studio */
export function studioPaths(studio) {
  const root = path.resolve(studio);
  return {
    root,
    scenario: path.join(root, "scenario.json"),
    state: path.join(root, "state"),
    work: path.join(root, "work"),
    output: path.join(root, "output"),
    single: path.join(root, "single"),
    session: path.join(root, "state", "session.json"),
  };
}

/** 作業フォルダの .gitignore（0.3.0。案件のリポジトリに、ログイン状態・作業中のファイルを入れないため） */
export const STUDIO_GITIGNORE = "# Torisetsu の作業フォルダ。ログイン済みの状態（state）と作業中のファイルはコミットしない\nstate/\nwork/\nsingle/\n";

/** state（0o700）・work・output・single と .gitignore（無いときだけ）を作る */
export function ensureStudioDirs(studio) {
  const p = studioPaths(studio);
  fs.mkdirSync(p.state, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(p.state, 0o700);
  } catch {
    // Windows では権限を変えられない（SKILL.md に「共有 PC では使わない」と書く）
  }
  for (const d of [p.work, p.output, p.single]) fs.mkdirSync(d, { recursive: true });
  const gi = path.join(p.root, ".gitignore");
  if (!fs.existsSync(gi)) fs.writeFileSync(gi, STUDIO_GITIGNORE, "utf8");
  return p;
}

/**
 * 秘密の JSON（ログイン状態・session.json）を 0o600 で書く。既にあるファイルも 0o600 に直す
 * （writeFileSync の mode は新しく作るときしか効かないため）
 * @param {string} file
 * @param {unknown} obj
 */
export function writeSecretJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows では無視される
  }
}

/** @param {string} studio @returns {Record<string, any>} */
export function readSession(studio) {
  const f = studioPaths(studio).session;
  if (!fs.existsSync(f)) return {};
  try {
    const v = JSON.parse(fs.readFileSync(f, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    fail(EXIT.USAGE, `state/session.json を JSON として読めません: ${f}`, "このファイルを消してから、もう一度撮ってください");
  }
}

/**
 * state/session.json に変数をマージして書く（0o600）。
 * baselineCustomerName（撮影したときの会員名＝別会員の比較元）は patch に明示したときだけ書き換わる。
 * @param {string} studio
 * @param {Record<string, unknown>} patch
 */
export function writeSession(studio, patch) {
  const cur = readSession(studio);
  const next = { ...cur, ...patch };
  if (!Object.prototype.hasOwnProperty.call(patch, "baselineCustomerName") && "baselineCustomerName" in cur) {
    next.baselineCustomerName = cur.baselineCustomerName;
  }
  writeSecretJson(studioPaths(studio).session, next);
  return next;
}

/** @param {string} dir @returns {string[]} */
function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p) : [p];
  });
}

/** ログイン状態のファイルから、漏れてはいけない値（cookie・localStorage・sessionStorage の値）を集める */
function stateSecretValues(stateDir) {
  /** @type {string[]} */
  const out = [];
  for (const f of listFiles(stateDir)) {
    if (!f.endsWith(".json") || path.basename(f) === "session.json") continue;
    try {
      const j = JSON.parse(fs.readFileSync(f, "utf8"));
      const st = j?.storageState ?? j;
      for (const c of st?.cookies ?? []) if (typeof c?.value === "string") out.push(c.value);
      for (const o of st?.origins ?? []) for (const kv of [...(o?.localStorage ?? []), ...(o?.sessionStorage ?? [])]) if (typeof kv?.value === "string") out.push(kv.value);
    } catch {
      // 読めない状態ファイルは値を集めない（名前と中身の一致は別に見る）
    }
  }
  return out.filter((v) => v.length >= 8);
}

/**
 * output/ を公開してよいかを調べる（build が公開前に呼ぶ）。
 * 問題: 置いてよい拡張子以外・state/ のファイルと同じ名前・同じ中身・ログイン状態の値を含む .html/.css
 * @param {string} studio
 * @returns {{ ok: boolean, problems: { file: string, reason: string }[] }}
 */
export function checkOutputPublic(studio) {
  const p = studioPaths(studio);
  /** @type {{ file: string, reason: string }[]} */
  const problems = [];
  const stateFiles = listFiles(p.state);
  const stateNames = new Set(stateFiles.map((f) => path.basename(f).toLowerCase()));
  const stateBodies = stateFiles.map((f) => {
    try {
      return fs.readFileSync(f);
    } catch {
      return null;
    }
  });
  const secrets = stateSecretValues(p.state);
  for (const f of listFiles(p.output)) {
    const rel = path.relative(p.output, f).split(path.sep).join("/");
    const ext = path.extname(f).toLowerCase();
    if (!OUTPUT_EXTS.includes(ext)) problems.push({ file: rel, reason: `置いてよいのは ${OUTPUT_EXTS.join(" ")} だけです` });
    if (stateNames.has(path.basename(f).toLowerCase())) problems.push({ file: rel, reason: "state/ のファイルと同じ名前です" });
    const body = fs.readFileSync(f);
    if (stateBodies.some((b) => b && b.length > 0 && b.equals(body))) problems.push({ file: rel, reason: "state/ のファイルと同じ中身です" });
    if (ext === ".html" || ext === ".css") {
      const text = body.toString("utf8");
      if (secrets.some((s) => text.includes(s))) problems.push({ file: rel, reason: "ログイン状態の値が入っています" });
    }
  }
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------- 依存の解決

/** @param {string} studio @param {string} name */
function requireFromStudio(studio, name) {
  return createRequire(path.join(toolsDir(studio, name), "package.json")).resolve(name);
}

/**
 * Playwright を道具の置き場（toolsDir）の node_modules から読む（スキルのフォルダには入れない。入れ直すと消えるため）
 * @param {string} studio
 * @returns {Promise<any>}
 */
export async function loadPlaywright(studio) {
  let entry;
  try {
    entry = requireFromStudio(studio, "playwright");
  } catch {
    fail(EXIT.TOOL, `道具の置き場に Playwright が入っていません: ${toolsDir(studio)}`, NPM_INSTALL_LINE(toolsDir(studio)));
  }
  const mod = await import(pathToFileURL(entry).href);
  return mod.default ?? mod;
}

/**
 * chromium を画面なしで起動する
 * @param {string} studio
 * @returns {Promise<{ pw: any, browser: any }>}
 */
export async function launchBrowser(studio) {
  const pw = await loadPlaywright(studio);
  try {
    const browser = await pw.chromium.launch({ headless: true });
    return { pw, browser };
  } catch (e) {
    fail(
      EXIT.TOOL,
      `chromium を起動できません: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`,
      chromiumInstallLine(studio),
    );
  }
}

/**
 * ffmpeg-static の実行ファイルの絶対パス（PATH には通さず、このパスを execFileSync で呼ぶ）
 * @param {string} studio
 */
export function ffmpegPath(studio) {
  let p;
  try {
    p = createRequire(path.join(toolsDir(studio, "ffmpeg-static"), "package.json"))("ffmpeg-static");
  } catch {
    fail(EXIT.TOOL, `道具の置き場に ffmpeg-static が入っていません: ${toolsDir(studio, "ffmpeg-static")}`, NPM_INSTALL_LINE(toolsDir(studio, "ffmpeg-static")));
  }
  if (typeof p !== "string" || !fs.existsSync(p)) {
    fail(EXIT.TOOL, "ffmpeg-static の実行ファイルが見つかりません（入れ直しが必要です）", NPM_INSTALL_LINE(toolsDir(studio, "ffmpeg-static")));
  }
  return p;
}

// ---------------------------------------------------------------- 日付と差し込み

const DAY_MS = 24 * 60 * 60 * 1000;
const JST_MS = 9 * 60 * 60 * 1000;

/** @param {Date | number | undefined} now */
function nowMs(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === "number") return now;
  return Date.now();
}

/**
 * 日本時間の今日（プロセスの TZ に左右されない）
 * @param {Date | number} [now]
 * @returns {{ y: number, m: number, d: number }}
 */
export function todayJst(now) {
  const t = new Date(nowMs(now) + JST_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** @param {{ y: number, m: number, d: number }} base @param {number} n */
function addDays(base, n) {
  const t = new Date(Date.UTC(base.y, base.m - 1, base.d) + n * DAY_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

/** @param {{ y: number, m: number, d: number }} v */
function ymd(v) {
  return `${v.y}-${String(v.m).padStart(2, "0")}-${String(v.d).padStart(2, "0")}`;
}

const TOKEN_RE = /\{\{([^{}]*)\}\}/g;
const VAR_TOKEN = /^var\.([A-Za-z][A-Za-z0-9_]*)$/;
const TODAY_TOKEN = /^today(?:\+(\d{1,2}))?:(D|YMD)$/;

/**
 * 差し込みの書き方を確かめる（検証用）。誤りなら理由、正しければ null
 * @param {string} token {{ と }} の中身
 */
function tokenProblem(token) {
  const t = token.trim();
  if (VAR_TOKEN.test(t) || TODAY_TOKEN.test(t)) return null;
  if (/^var\.[A-Za-z0-9_]+\s*[+-]/.test(t)) return `{{${token}}}: 変数の日付計算は使えません（v0.1）。today+N の N を変えてください`;
  if (/^today\s*-/.test(t)) return `{{${token}}}: 過去の日付は使えません（today+N だけ）`;
  return `{{${token}}}: 使える差し込みは {{var.名前}}・{{today:YMD}}・{{today+N:D}}・{{today+N:YMD}} だけです`;
}

/**
 * 文字の差し込み。{{var.x}} は vars の値をそのまま、{{today+N:D|YMD}} は日本時間の日付。
 * @param {string} text
 * @param {Record<string, unknown>} [vars]
 * @param {Date | number} [now]
 * @returns {string}
 */
export function interpolate(text, vars = {}, now) {
  if (typeof text !== "string") return text;
  return text.replace(TOKEN_RE, (_all, inner) => {
    const t = String(inner).trim();
    const problem = tokenProblem(t);
    if (problem) fail(EXIT.USAGE, problem);
    const v = VAR_TOKEN.exec(t);
    if (v) {
      const val = vars[v[1]];
      if (val === undefined || val === null || val === "") {
        fail(EXIT.LOGIN, `変数 ${v[1]} がまだありません（この値を読む手順が先に要ります）`, "先にこの値を read する画面を shoot.mjs で撮ってください");
      }
      return String(val);
    }
    const m = /** @type {RegExpExecArray} */ (TODAY_TOKEN.exec(t));
    const n = m[1] ? Number(m[1]) : 0;
    const base = todayJst(now);
    const day = addDays(base, n);
    if (m[2] === "YMD") return ymd(day);
    if (day.m !== base.m) {
      fail(EXIT.USAGE, `{{${t}}}: 今日から ${n} 日後（${ymd(day)}）は来月なので、カレンダーの月送りが要ります（v0.1 では選べません）`, "N を小さくするか、月が変わってから撮ってください");
    }
    return String(day.d);
  });
}

/**
 * 「10月16日」「10/16」「2026-10-16」を YYYY-MM-DD に。年が無いときは今日から見て次に来るその日
 * @param {string} text
 * @param {Date | number} [now]
 * @returns {string | null}
 */
export function toYmd(text, now) {
  const s = String(text).normalize("NFKC");
  let m = /(\d{4})\s*[-/年.]\s*(\d{1,2})\s*[-/月.]\s*(\d{1,2})/.exec(s);
  if (m) return ymd({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) });
  m = /(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(s) ?? /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(s);
  if (!m) return null;
  const mo = Number(m[1]);
  const d = Number(m[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const t = todayJst(now);
  const y = mo < t.m || (mo === t.m && d < t.d) ? t.y + 1 : t.y;
  return ymd({ y, m: mo, d });
}

// ---------------------------------------------------------------- 照合（forbid・hide）

/** 空白（全角・半角）と括弧類を除く。全角英数・全角括弧は NFKC で半角にしてから比べる */
export function normalizeForMatch(s) {
  return String(s ?? "")
    .normalize("NFKC")
    .replace(/[\s　()[\]{}<>「」『』【】〈〉《》〔〕［］｛｝＜＞]/g, "");
}

/** URL か path から pathname だけを取り出す（クエリ・# は落とす。読めなければそのまま） @param {string} p */
export function pathnameOf(p) {
  try {
    return new URL(p, "http://x.invalid").pathname;
  } catch {
    return String(p);
  }
}

/**
 * リンク（a[href]）の名前で見る壊す語（0.3.0 に explore に置いた一覧。0.3.4 で lib に移し、explore の辿らないリンクと、
 * shoot・record・validate の押さないリンクで共有する）。開いただけでログインが切れる・退会・削除の手続きが始まる言葉だけ。
 * 「承認」「編集」などはリンクなら画面を移るだけなので入れない
 */
export const LINK_FORBID_NAME_WORDS = Object.freeze(["ログアウト", "サインアウト", "退会", "解約", "削除", "delete", "remove", "destroy", "withdraw", "unsubscribe", "logout", "log-out", "logoff", "signout", "sign-out", "sign out", "log out"]);

/**
 * リンクの名前が壊す語（LINK_FORBID_NAME_WORDS）に当たるか（当たった語。当たらなければ ""）。空白と括弧を除き小文字で部分一致
 * @param {string} name
 */
export function linkNameForbiddenWord(name) {
  const n = normalizeForMatch(name).toLowerCase();
  for (const w of LINK_FORBID_NAME_WORDS) if (n.includes(normalizeForMatch(w).toLowerCase())) return w;
  return "";
}

/** 押さないリンクの理由の文（0.3.4） @param {string} word @param {string} name */
const linkForbidReason = (word, name) => `押さないリンクの語「${word}」に当たります（押そうとしたリンク:「${name}」）`;

/**
 * 押さないボタン・開かないページに当たるか
 * @param {any} scenario
 * @param {{ kind: "click", name: string } | { kind: "goto", path: string } | { kind: "act", path: string }} action
 *   act … 見るだけのページ（forbid.viewOnly）で押す・入れるをしようとしたか（path はいまの画面）
 * @returns {{ blocked: boolean, reason: string }}
 */
export function forbidCheck(scenario, action) {
  const fb = scenario?.forbid ?? {};
  if (action.kind === "act") {
    const p = pathnameOf(action.path);
    for (const f of fb.viewOnly ?? []) {
      if (typeof f === "string" && f && p.startsWith(f)) return { blocked: true, reason: `見るだけのページ「${f}」では押さない・入れない決まりです（${p}）` };
    }
  } else if (action.kind === "click") {
    const name = normalizeForMatch(action.name);
    for (const w of fb.buttons ?? []) {
      const nw = normalizeForMatch(w);
      if (nw && name.includes(nw)) return { blocked: true, reason: `押さないボタン「${w}」に当たります（押そうとした要素:「${action.name}」）` };
    }
  } else if (action.kind === "goto") {
    const p = pathnameOf(action.path);
    for (const f of fb.paths ?? []) {
      if (typeof f === "string" && f && p.startsWith(f)) return { blocked: true, reason: `開かないページ「${f}」に当たります（${p}）` };
    }
  }
  return { blocked: false, reason: "" };
}

// ---------------------------------------------------------------- 押してよいボタン（0.3.0。app.allowConfirm）

/**
 * 押すとデータを書き換えるボタンの語（門）。名前にこれが入ったボタンは、台本の app.allowConfirm に名前が完全一致で無いと、
 * 押す前に止める（shoot・record・explore の --press 以外のすべての押す手順。ログインの手順と、実 DOM で a[href] のリンクは除く）。
 * 日本語は部分一致（空白・括弧を除いて比べる）、英語（小文字の語）は単語の区切りで比べる（add は address に当たらない）
 */
export const CONFIRM_GATE_WORDS = Object.freeze([
  "確定", "予約する", "申込", "申し込", "購入", "注文", "支払", "決済", "送信", "登録", "送る", "保存", "追加", "更新", "変更", "作成",
  "削除", "申請", "打刻", "出勤", "退勤", "承認", "却下", "差戻", "差し戻", "提出", "退会", "解約", "解除", "取消", "取り消", "キャンセル", "インポート", "発行",
  "submit", "confirm", "order", "purchase", "pay", "checkout", "buy", "save", "update", "add", "create", "delete", "remove", "send", "register", "sign up", "apply", "approve", "reject", "cancel", "book", "reserve", "import",
]);
/** app.allowConfirm に書いても押さない語（購入・決済・退会・削除など。依頼文に押してよいとあっても押さない） */
export const NEVER_ALLOW_WORDS = Object.freeze(["購入", "決済", "支払", "注文", "退会", "解約", "削除", "purchase", "pay", "checkout", "buy", "order", "delete"]);
/** app.allowConfirm に書ける数 */
export const ALLOW_CONFIRM_MAX = 3;

/** 英語の語（小文字・空白は 0 個以上の空白）を単語の区切りで探す正規表現 @param {string} w */
const enWordRe = (w) => new RegExp(`(^|[^a-z])${w.split(" ").join("\\s*")}([^a-z]|$)`);

/**
 * 語の一覧のどれかが名前に入っているか（入っていた語。無ければ ""）
 * @param {string} name @param {readonly string[]} words
 */
function wordIn(name, words) {
  const ja = normalizeForMatch(name);
  const en = String(name ?? "").normalize("NFKC").toLowerCase();
  for (const w of words) {
    if (/^[a-z ]+$/.test(w)) {
      if (enWordRe(w).test(en)) return w;
    } else if (ja.includes(normalizeForMatch(w))) return w;
  }
  return "";
}

/**
 * ボタンの名前が門の語に当たるか（当たった語。当たらなければ ""）。ログインのボタンの名前（isLoginButtonName）は当たらない
 * @param {string} name
 */
export function gateWord(name) {
  if (!isStr(name) || isLoginButtonName(name)) return "";
  return wordIn(name, CONFIRM_GATE_WORDS);
}

/** allowConfirm に書いても押さない語に当たるか（当たった語。当たらなければ ""） @param {string} name */
export function neverAllowWord(name) {
  return wordIn(name, NEVER_ALLOW_WORDS);
}

/** 門で止めたときの文（validate の NG と、shoot・record が押す前に止めたときの 1 行） @param {string} name @param {string} word */
export function gateMessage(name, word) {
  return `「${name}」はデータを書き換えるボタンの名前（「${word}」を含む）で、app.allowConfirm に無いので押しません。押さずに marks（枠）か point で「ここを押すと…できます」と説明してください（作った本人が依頼文で押してよいと言ったボタンだけ、app.allowConfirm に「${name}」を足せます）`;
}

/**
 * 台本の roles の login の中で押すボタンの名前（そろえた形）。デモのログインのボタン（例「従業員 山田太郎」）は、名前に
 * 「ログイン」が無くてもログインのボタンとして扱う（門・押したあとの書き込みの見張りに当てない。動画の手順の中のログインも同じ）
 * @param {any} sc
 * @returns {Set<string>}
 */
export function loginButtonNames(sc) {
  /** @type {Set<string>} */
  const out = new Set();
  const roles = sc?.roles;
  if (!roles || typeof roles !== "object") return out;
  for (const [k, r] of Object.entries(roles)) {
    if (k === "_note" || !r || !Array.isArray(r.login)) continue;
    for (const st of r.login) {
      const n = st && (st.do === "click" || st.do === "clickFirst") && st.target && typeof st.target.name === "string" ? st.target.name : "";
      if (n && !/\{\{/.test(n)) out.add(normalizeForMatch(n));
    }
  }
  return out;
}

/** 押したのがログインのボタンか（名前に「ログイン」が入る・台本の login に書いたボタン） @param {any} scenario @param {string} name */
export function isLoginPress(scenario, name) {
  return isLoginButtonName(name) || loginButtonNames(scenario).has(normalizeForMatch(name));
}

/**
 * 押す・押さないの 3 択（0.3.1。台本の app.press）: none 押さない（枠と説明だけ）／main 中心の流れだけ押す（テスト用のデータを撮影と動画で 1 件ずつ作る。
 * 書かなければこれ）／all テスト環境なので保存・追加などの操作も押して、切り替わった画面まで見せる
 */
export const PRESS_MODES = Object.freeze(["none", "main", "all"]);

/** 台本の押す・押さない（app.press。書いていなければ main） @param {any} scenario @returns {"none" | "main" | "all"} */
export function pressModeOf(scenario) {
  const v = scenario?.app?.press;
  return PRESS_MODES.includes(v) ? v : "main";
}

/** 押してよいボタンの名前（app.allowConfirm と、依頼文で名指しされた app.allowNamed。0.3.1） @param {any} scenario @returns {string[]} */
export function allowedButtonNames(scenario) {
  const pick = (v) => (Array.isArray(v) ? v.filter((a) => typeof a === "string" && a.trim() !== "") : []);
  return [...pick(scenario?.app?.allowConfirm), ...pick(scenario?.app?.allowNamed)];
}

/** 名前が app.allowConfirm（か app.allowNamed）に完全一致で入っているか（空白・括弧・全角半角はそろえて比べる） @param {any} scenario @param {string} name */
export function isAllowedConfirm(scenario, name) {
  const n = normalizeForMatch(name);
  return n !== "" && allowedButtonNames(scenario).some((a) => normalizeForMatch(a) === n);
}

/** @param {string} v */
function cssString(v) {
  return `"${String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * hide のセレクタ（hrefStartsWith は a[href^="…"] に展開）
 * @param {any[]} [hideList]
 */
export function hideSelector(hideList = []) {
  return (hideList ?? [])
    .map((h) => (typeof h?.css === "string" ? h.css.trim() : typeof h?.hrefStartsWith === "string" ? `a[href^=${cssString(h.hrefStartsWith)}]` : ""))
    .filter(Boolean)
    .join(", ");
}

/**
 * どのアプリでも、台本に書かなくても写さないもの（0.3.1）: ログインの合鍵になりうるリンク。/auth/ の下（ログイン・会員登録・
 * パスワードを忘れたときの画面へのリンクは除く）と、URL に token= などの鍵の値を持つリンク。撮影（shoot）と録画（record）で隠す。
 * 探索（explore）では隠さない（台本の hrefFrom に使うリンクの名前を、探索の links から写せるように）。
 * hrefFrom は隠れたリンクの href も読める（attached で待つ）
 */
const AUTH_PAGE_WORDS = ["login", "log-in", "signin", "sign-in", "signup", "sign-up", "register", "forgot", "reset-password"];
export const DEFAULT_HIDE = Object.freeze([
  Object.freeze({ css: `a[href*="/auth/"]${AUTH_PAGE_WORDS.map((w) => `:not([href*="/auth/${w}"])`).join("")}`, _note: "既定: /auth/ の下のリンク（ログイン・登録の画面へのリンクは除く）" }),
  Object.freeze({ css: 'a[href*="token="], a[href*="access_token"], a[href*="magic"]', _note: "既定: 鍵の値を URL に持つリンク" }),
]);

/**
 * 撮影・録画で隠すもの: 既定（DEFAULT_HIDE）＋台本の hide（0.3.1）
 * @param {any} scenario
 * @returns {any[]}
 */
export function effectiveHide(scenario) {
  return [...DEFAULT_HIDE, ...(Array.isArray(scenario?.hide) ? scenario.hide : [])];
}

/**
 * hide の CSS（document-start で入れる。空なら ""）
 * @param {any[]} [hideList]
 */
export function toHideCss(hideList = []) {
  const sel = hideSelector(hideList);
  return sel ? `${sel} { visibility: hidden !important; }` : "";
}

/**
 * ページの中で動く: hide の <style> を document-start で入れ、消されたら入れ直す
 * @param {{ css: string, attr: string }} arg
 */
export function hideInitScript(arg) {
  const put = () => {
    const root = document.documentElement;
    if (!root) return;
    if (root.querySelector(`style[${arg.attr}]`)) return;
    const s = document.createElement("style");
    s.setAttribute(arg.attr, "");
    s.textContent = arg.css;
    (document.head || root).appendChild(s);
  };
  put();
  new MutationObserver(put).observe(document, { childList: true, subtree: true });
}

/**
 * hide の <style> が実際に効いているか（0.3.9）。<style> があるだけでは足りない（CSP の style-src に止められると、
 * 要素はあっても sheet が無く、何も隠れない）。sheet と規則が入っていること・当たる要素が全部（中身も）見えなくなっていることを見る
 * @param {any} page
 * @param {any} scenario
 * @returns {Promise<{ present: boolean, applied: boolean, matched: number, hidden: number }>}
 */
export async function hideState(page, scenario) {
  const selector = hideSelector(effectiveHide(scenario));
  if (!selector) return { present: true, applied: true, matched: 0, hidden: 0 };
  return page.evaluate(
    ({ attr, selector }) => {
      const styles = Array.from(document.querySelectorAll(`style[${attr}]`));
      const applied = styles.some((s) => {
        const sheet = /** @type {HTMLStyleElement} */ (s).sheet;
        return !!sheet && sheet.cssRules.length > 0;
      });
      const els = Array.from(document.querySelectorAll(selector));
      let hidden = 0;
      for (const el of els) {
        const all = [el, ...Array.from(el.querySelectorAll("*"))];
        if (all.every((x) => getComputedStyle(x).visibility === "hidden")) hidden++;
      }
      return { present: styles.length > 0, applied, matched: els.length, hidden };
    },
    { attr: HIDE_ATTR, selector },
  );
}

// ---------------------------------------------------------------- 台本の検証

export const VERBS = Object.freeze(["goto", "click", "clickFirst", "fill", "waitText", "waitFor", "scrollTo", "point", "read", "hrefFrom", "sleep"]);
export const ROLES_ARIA = Object.freeze([
  "button", "link", "textbox", "heading", "row", "cell", "tab", "checkbox", "radio", "combobox", "option", "listitem", "img", "dialog", "region", "navigation", "main",
  // 0.3.0: 探索が「ボタンではない操作」（controls）として出す役割と、よくある入れ物
  "switch", "listbox", "menuitem", "menuitemcheckbox", "menuitemradio", "menu", "menubar", "tablist", "tabpanel", "radiogroup", "searchbox", "spinbutton", "slider", "treeitem",
  "table", "list", "grid", "gridcell", "columnheader", "rowheader", "group", "form", "article", "alert", "alertdialog", "status", "banner", "contentinfo", "complementary", "progressbar",
]);
const TARGET_KINDS = ["role", "text", "placeholder", "label", "css"];
const VERB_ARGS = {
  goto: ["path"],
  click: ["target"],
  clickFirst: ["target", "enabled", "nameMatches", "nameGte", "retryOnText", "var"],
  fill: ["target", "value"],
  waitText: ["text"],
  waitFor: ["target", "path"],
  scrollTo: ["target"],
  point: ["target"],
  read: ["target", "var", "pattern", "format"],
  hrefFrom: ["role", "path", "target"],
  sleep: ["sec"],
};
export const DEFAULT_VIEWPORTS = Object.freeze({
  mobile: Object.freeze({ width: 390, height: 844, scale: 2 }),
  desktop: Object.freeze({ width: 1280, height: 800, scale: 1 }),
  video: Object.freeze({ width: 1024, height: 576, scale: 1 }),
});

/** 作業フォルダに置く、その案件だけの練習用ホストの一覧のファイル名（0.3.0） */
export const STUDIO_HOSTS_FILE = "practice-hosts.json";

/**
 * 練習用ホストの許可リスト。スキルの references/practice-hosts.json に、作業フォルダの practice-hosts.json（0.3.0。
 * 依頼主に「このURLはテスト・デモ用ですか」と聞いて、そうだと答えたときだけ足す）を合わせたもの
 * @param {string} [studio] 作業フォルダ（無ければスキルの一覧だけ）
 */
export function practiceHosts(studio) {
  const f = path.join(SKILL_DIR, "references", "practice-hosts.json");
  /** @type {string[]} */
  let hosts;
  try {
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    if (!Array.isArray(j?.hosts)) throw new Error("hosts がありません");
    hosts = j.hosts.filter((h) => typeof h === "string").map((h) => h.toLowerCase());
  } catch (e) {
    fail(EXIT.TOOL, `練習用ホストの一覧が読めません: ${f}（${e instanceof Error ? e.message : String(e)}）`, "スキルを入れ直してください");
  }
  if (!studio) return hosts;
  const sf = path.join(path.resolve(studio), STUDIO_HOSTS_FILE);
  if (!fs.existsSync(sf)) return hosts;
  try {
    const j = JSON.parse(fs.readFileSync(sf, "utf8"));
    if (!Array.isArray(j?.hosts) || !j.hosts.every((h) => typeof h === "string" && /^[a-z0-9.-]+$/i.test(h))) throw new Error("hosts はホスト名（英数字・.・-）の文字列の配列にしてください");
    return [...new Set([...hosts, ...j.hosts.map((h) => h.toLowerCase())])];
  } catch (e) {
    fail(EXIT.USAGE, `作業フォルダの練習用ホストの一覧が読めません: ${sf}（${e instanceof Error ? e.message : String(e)}）`, `{ "hosts": ["ホスト名"], "_note": "依頼主の答え" } の形に直してください`);
  }
}

/** 一覧に無いホストのときの「次にすること」（explore・validate が出す。Claude は依頼主に聞いてから足す） @param {string} studio */
export function practiceHostHint(studio) {
  return `依頼主（作った本人）に「このURLはテスト・デモ用ですか」と聞き、そうだと答えたときだけ ${path.join(path.resolve(studio), STUDIO_HOSTS_FILE)} の hosts にホスト名を足してください（_note にその答えを書く。本番の実データのアプリには使わない）`;
}

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.trim() !== "";
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const VAR_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
/** guide.contact を { … } で書くときのキー（どれも任意・空でない文字） */
export const CONTACT_KEYS = Object.freeze(["lead", "name", "email", "phone", "url", "note"]);
const TEXT_ITEM_KEYS = ["title", "body"];

/**
 * guide.chapters[].cuts の要素が「文だけの項目」（{ title, body }・画像なし）か。slug（文字）なら false
 * @param {unknown} item
 */
export function isTextItem(item) {
  return isObj(item);
}

/**
 * 台本の誤りを全部集める（空なら OK）
 * @param {any} sc
 * @param {{ hosts?: string[] }} [opts] hosts は練習用ホストの一覧（既定はスキルの一覧。loadScenario は作業フォルダの一覧も足して渡す）
 * @returns {{ where: string, key: string, message: string }[]}
 */
export function validateScenario(sc, opts = {}) {
  /** @type {{ where: string, key: string, message: string }[]} */
  const errs = [];
  const err = (where, key, message) => errs.push({ where, key, message });
  const keysOnly = (obj, where, allowed) => {
    for (const k of Object.keys(obj)) if (k !== "_note" && !allowed.includes(k)) err(where, k, "知らないキーです");
  };
  if (!isObj(sc)) {
    err("(台本)", "(全体)", "台本は { … } の形の JSON にしてください");
    return errs;
  }
  keysOnly(sc, "(台本)", ["app", "viewports", "roles", "hide", "forbid", "cuts", "video", "videos", "guide"]);

  // 差し込みの書き方（_note 以外の全文字列）
  const checkTokens = (s, where, key) => {
    for (const m of s.matchAll(TOKEN_RE)) {
      const p = tokenProblem(m[1]);
      if (p) err(where, key, p);
    }
  };
  /** @param {any} obj @param {string} where */
  const scanTokens = (obj, where) => {
    for (const [k, x] of Object.entries(obj)) {
      if (k === "_note") continue;
      if (typeof x === "string") checkTokens(x, where, k);
      else if (Array.isArray(x))
        x.forEach((el, i) => {
          if (typeof el === "string") checkTokens(el, where, `${k}[${i}]`);
          else if (isObj(el)) scanTokens(el, `${where}.${k}[${i}]`);
        });
      else if (isObj(x)) scanTokens(x, `${where}.${k}`);
    }
  };

  // app
  const app = sc.app;
  if (!isObj(app)) err("app", "app", "app がありません（name・baseUrl・practice）");
  else {
    keysOnly(app, "app", ["name", "baseUrl", "practice", "allowConfirm", "press", "allowNamed"]);
    if (!isStr(app.name)) err("app", "name", "アプリの名前（店名）を書いてください");
    // press（0.3.1）: 最初の質問の「押す・押さない」の答え。none 押さない／main 中心の流れだけ押す（既定）／all テスト環境なので保存・追加なども押す
    if (app.press !== undefined && !PRESS_MODES.includes(app.press)) err("app", "press", `${PRESS_MODES.map((m) => `"${m}"`).join("・")} のどれかにしてください（none 押さない／main 中心の流れだけ押す／all テスト環境なので保存・追加なども押す）`);
    const pressMode = pressModeOf(sc);
    const fbButtons = isObj(sc.forbid) && Array.isArray(sc.forbid.buttons) ? sc.forbid.buttons.filter(isStr) : [];
    const overlapForbid = (name) => {
      const n = normalizeForMatch(name);
      return fbButtons.find((w) => {
        const nw = normalizeForMatch(w);
        return nw && (n.includes(nw) || nw.includes(n));
      });
    };
    // allowNamed（0.3.1）: 依頼文がボタンの名前をそのまま書いて「押してよい」と言ったボタン。削除・退会・解約・決済・購入の語を含んでも押せる
    const named = Array.isArray(app.allowNamed) ? app.allowNamed.filter(isStr) : [];
    if (app.allowNamed !== undefined) {
      if (!Array.isArray(app.allowNamed) || !app.allowNamed.every(isStr)) err("app", "allowNamed", "依頼文で名指しされたボタンの名前（文字）の配列にしてください（無ければキーごと書かない）");
      else
        app.allowNamed.forEach((name, i) => {
          const hit = overlapForbid(name);
          if (hit) err("app", `allowNamed[${i}]`, `「${name}」は forbid.buttons の「${hit}」と重なります（押さないボタンと押してよいボタンの名前が重ならないようにしてください）`);
        });
    }
    // allowConfirm（0.3.0）: 作った本人が依頼文で「押してよい」と言った、データを書き換えるボタンの名前（完全一致）
    if (app.allowConfirm !== undefined) {
      const ac = app.allowConfirm;
      if (!Array.isArray(ac) || !ac.every(isStr)) err("app", "allowConfirm", "押してよいボタンの名前（文字）の配列にしてください（無ければ [] か、キーごと書かない）");
      else {
        ac.forEach((name, i) => {
          const never = neverAllowWord(name);
          if (never && !named.some((x) => normalizeForMatch(x) === normalizeForMatch(name))) {
            err("app", `allowConfirm[${i}]`, `「${name}」は「${never}」を含むので押せません（購入・決済・退会・解約・削除などは、依頼文がこのボタンの名前をそのまま書いて押してよいと言ったときだけ、app.allowNamed に書けます。ほかは枠か point で説明してください）`);
          }
          const hit = overlapForbid(name);
          if (hit) err("app", `allowConfirm[${i}]`, `「${name}」は forbid.buttons の「${hit}」と重なります（押さないボタンと押してよいボタンの名前が重ならないようにしてください）`);
        });
      }
    }
    if (pressMode === "none" && allowedButtonNames(sc).length > 0) err("app", "press", `press が "none"（押さない）なのに、押してよいボタン（allowConfirm・allowNamed）が書いてあります。押さないなら [] にしてください`);
    // 0.3.1: press が all（テスト環境なので保存・追加なども押す）なら、台本に書いた数まで（上限なし）
    if (pressMode !== "all" && allowedButtonNames(sc).length > ALLOW_CONFIRM_MAX) err("app", "allowConfirm", `押してよいボタン（allowConfirm と allowNamed）は ${ALLOW_CONFIRM_MAX} つまでです（いま ${allowedButtonNames(sc).length} つ。依頼主が「テスト環境なので保存・追加なども押してよい」と答えたときだけ、app.press を "all" にすると数の上限が無くなります）`);
    let url = null;
    try {
      url = new URL(app.baseUrl);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("http(s) ではない");
    } catch {
      err("app", "baseUrl", "https://… の形の URL を書いてください");
      url = null;
    }
    if (app.practice !== true) err("app", "practice", "practice: true（練習用・デモ・自分のテスト環境の宣言）が無いので、1 つも実行しません");
    if (url) {
      const hosts = Array.isArray(opts.hosts) ? opts.hosts : practiceHosts();
      if (!hosts.includes(url.hostname.toLowerCase())) err("app", "baseUrl", `ホスト ${url.hostname} は練習用の一覧（references/practice-hosts.json と作業フォルダの practice-hosts.json）にありません。依頼主に「このURLはテスト・デモ用ですか」と聞き、そうだと答えたときだけ作業フォルダの practice-hosts.json に足します`);
    }
  }

  // viewports
  const vps = { ...DEFAULT_VIEWPORTS };
  if (sc.viewports !== undefined) {
    if (!isObj(sc.viewports)) err("viewports", "viewports", "{ 名前: { width, height, scale } } の形にしてください");
    else
      for (const [name, v] of Object.entries(sc.viewports)) {
        if (name === "_note") continue;
        const w = `viewports.${name}`;
        if (!isObj(v)) {
          err(w, name, "{ width, height, scale } の形にしてください");
          continue;
        }
        keysOnly(v, w, ["width", "height", "scale"]);
        for (const k of ["width", "height"]) if (!Number.isInteger(v[k]) || v[k] < 200 || v[k] > 4000) err(w, k, "200〜4000 の整数にしてください");
        if (v.scale !== undefined && ![1, 2, 3].includes(v.scale)) err(w, "scale", "1・2・3 のどれかにしてください");
        vps[name] = v;
      }
  }

  // forbid
  const fb = sc.forbid;
  if (fb !== undefined) {
    if (!isObj(fb)) err("forbid", "forbid", "{ buttons: [...], paths: [...] } の形にしてください");
    else {
      keysOnly(fb, "forbid", ["buttons", "paths", "viewOnly"]);
      if (fb.viewOnly !== undefined && (!Array.isArray(fb.viewOnly) || !fb.viewOnly.every((p) => isStr(p) && p.startsWith("/")))) err("forbid", "viewOnly", "/ で始まる文字列の配列にしてください（開いて見るだけで、押さない・入れないページ）");
      if (fb.buttons !== undefined && (!Array.isArray(fb.buttons) || !fb.buttons.every(isStr))) err("forbid", "buttons", "文字列の配列にしてください");
      if (fb.paths !== undefined && (!Array.isArray(fb.paths) || !fb.paths.every((p) => isStr(p) && p.startsWith("/")))) err("forbid", "paths", "/ で始まる文字列の配列にしてください");
    }
  }
  const forbidSafe = {
    forbid: isObj(fb)
      ? {
          buttons: Array.isArray(fb.buttons) ? fb.buttons.filter(isStr) : [],
          paths: Array.isArray(fb.paths) ? fb.paths.filter(isStr) : [],
          viewOnly: Array.isArray(fb.viewOnly) ? fb.viewOnly.filter(isStr) : [],
        }
      : {},
  };
  // 押してよいボタン（allowConfirm）とログインのボタン（roles の login に書いた名前）。門（gateWord）の検証に使う
  const acList = isObj(app) ? allowedButtonNames(sc) : [];
  const loginNames = loginButtonNames(sc);
  /**
   * 押す手順（click・clickFirst）の門（0.3.0）: 名前がデータを書き換えるボタンの語に当たり、allowConfirm に無ければ、
   * role が button のときは NG（それ以外の role は scenarioWarnings が「注意:」を出す。静かには DOM が分からないため）
   * @param {any} st @param {string} where
   */
  const gateCheck = (st, where) => {
    const t = st?.target;
    if (!isObj(t) || !isStr(t.name) || /\{\{/.test(t.name)) return;
    if (isLoginButtonName(t.name) || loginNames.has(normalizeForMatch(t.name))) return;
    if (acList.some((a) => normalizeForMatch(a) === normalizeForMatch(t.name))) {
      if (t.exact === false) err(where, "target.exact", `押してよいボタン「${t.name}」（app.allowConfirm）は名前の完全一致で押します。"exact": false を消してください`);
      return;
    }
    const w = gateWord(t.name);
    if (w && t.role === "button") err(where, "target", gateMessage(t.name, w));
  };
  /**
   * 見るだけのページ（forbid.viewOnly）で押す・入れる手順が無いか。いま居るはずのページを goto・waitFor(path) から追う
   * @param {any[]} steps @param {string} w
   */
  const checkViewOnly = (steps, w) => {
    let at = null;
    steps.forEach((st, j) => {
      if (!isObj(st)) return;
      if (["click", "clickFirst", "fill"].includes(st.do) && at !== null) {
        const r = forbidCheck(forbidSafe, { kind: "act", path: at });
        if (r.blocked) err(`${w}[${j}]`, "do", r.reason);
      }
      if (st.do === "goto" && isStr(st.path)) at = /\{\{/.test(st.path) ? null : st.path;
      else if (st.do === "waitFor" && isStr(st.path)) at = st.path;
      else if (st.do === "click" || st.do === "clickFirst") at = null; // 押したあとはどこへ移るか分からない（実行中は道具が止める）
    });
  };

  // hide
  if (sc.hide !== undefined) {
    if (!Array.isArray(sc.hide)) err("hide", "hide", "[ { css } か { hrefStartsWith } , … ] の配列にしてください");
    else
      sc.hide.forEach((h, i) => {
        const w = `hide[${i}]`;
        if (!isObj(h)) return err(w, "hide", "{ css } か { hrefStartsWith } にしてください");
        const kinds = Object.keys(h).filter((k) => k !== "_note");
        for (const k of kinds) if (k !== "css" && k !== "hrefStartsWith") err(w, k, "hide に書けるのは css か hrefStartsWith だけです（role・text はページが出る前に CSS で隠せないため使えません）");
        const good = kinds.filter((k) => k === "css" || k === "hrefStartsWith");
        if (good.length > 1 || kinds.length === 0) err(w, good.length ? good.join("・") : "css", "css か hrefStartsWith のどちらか 1 つを書いてください");
        if (h.css !== undefined && (!isStr(h.css) || /[{}]|<\//.test(h.css))) err(w, "css", "セレクタだけを書いてください（{ } は使えません）");
        if (h.hrefStartsWith !== undefined && (!isStr(h.hrefStartsWith) || /[\r\n]/.test(h.hrefStartsWith))) err(w, "hrefStartsWith", "リンクの href の書き出し（例 /auth/demo/pair）を書いてください");
      });
  }

  // roles
  const roleNames = isObj(sc.roles) ? Object.keys(sc.roles).filter((k) => k !== "_note") : [];
  if (!isObj(sc.roles) || roleNames.length === 0) err("roles", "roles", "役（例 customer）を 1 つ以上書いてください");

  const checkTarget = (t, where, key, { forClick = false } = {}) => {
    if (!isObj(t)) return err(where, key, "対象の指定が空です（{ role, name } などを書いてください）");
    const kinds = TARGET_KINDS.filter((k) => k in t);
    for (const k of Object.keys(t)) if (k !== "_note" && !TARGET_KINDS.includes(k) && !["name", "exact", "first", "hasText"].includes(k)) err(where, `${key}.${k}`, "知らないキーです");
    if ("hasText" in t && !isStr(t.hasText)) err(where, `${key}.hasText`, "中に含む文字（例 {{var.reservationCode}}）を空でない文字で書いてください");
    if (kinds.length === 0) return err(where, key, "対象の指定が空です（role・text・placeholder・label・css のどれか 1 つ）");
    if (kinds.length > 1) err(where, key, `対象の書き方は 1 つだけにしてください（${kinds.join("・")}）`);
    for (const k of kinds) if (!isStr(t[k])) err(where, `${key}.${k}`, "対象の指定が空です");
    if ("role" in t && isStr(t.role) && !ROLES_ARIA.includes(t.role)) err(where, `${key}.role`, `role は ${ROLES_ARIA.join(" ")} のどれかです`);
    if ("name" in t && (!("role" in t) || !isStr(t.name))) err(where, `${key}.name`, "name は role と一緒に、空でない文字で書いてください");
    if ("exact" in t && typeof t.exact !== "boolean") err(where, `${key}.exact`, "true か false");
    if ("first" in t && typeof t.first !== "boolean") err(where, `${key}.first`, "true か false");
    // 0.3.4: role が link の対象（押すと画面を移るだけ）には forbid.buttons を当てない（実行時も実 DOM の a[href] には当てない）。
    // 「承認」を書いた台本で、メニューのリンク「承認管理」を押す手順が止まっていた。button などは今のまま部分一致で止める
    // リンクでも、名前に壊す語（ログアウト・削除など。LINK_FORBID_NAME_WORDS）が入っていれば止める
    if (forClick && t.role === "link" && isStr(t.name)) {
      const w = linkNameForbiddenWord(t.name);
      if (w) err(where, `${key}`, linkForbidReason(w, t.name));
    }
    if (forClick && t.role !== "link") {
      const label = t.name ?? t.text ?? t.label;
      if (typeof label === "string") {
        const r = forbidCheck(forbidSafe, { kind: "click", name: label });
        if (r.blocked) err(where, `${key}`, r.reason);
      }
    }
  };

  /**
   * @param {any} st
   * @param {string} where
   * @param {"cut" | "login" | "nameRead" | "video"} kind
   * @param {string} [selfRole]
   */
  const checkStep = (st, where, kind, selfRole) => {
    if (!isObj(st)) return err(where, "(手順)", "手順は { \"do\": …, … } の形にしてください");
    const isVideo = kind === "video";
    if (isVideo) {
      const hasSay = "say" in st;
      const hasSleep = "sleep" in st || st.do === "sleep";
      if (!hasSay && !hasSleep) err(where, "say", "動画の手順には say（原稿 1 文）か sleep（秒）のどちらかが要ります");
      if (hasSay && hasSleep) err(where, "say", "say と sleep は同じ手順に書けません");
      if (hasSay && !isStr(st.say)) err(where, "say", "原稿の文を書いてください");
      if ("sayReading" in st && (!hasSay || !isStr(st.say) || !isStr(st.sayReading))) err(where, "sayReading", "sayReading（読み上げ用の別表記）は、空でない say がある手順にだけ、空でない文字で書けます");
      if ("sleep" in st && (typeof st.sleep !== "number" || !(st.sleep > 0) || st.sleep > 30)) err(where, "sleep", "0 より大きく 30 以下の秒にしてください");
    }
    if (!("do" in st)) {
      if (!isVideo) err(where, "do", "do（動詞）がありません");
      for (const k of Object.keys(st)) if (k !== "_note" && !(isVideo && (k === "say" || k === "sleep" || k === "sayReading"))) err(where, k, "知らないキーです");
      return;
    }
    if (!VERBS.includes(st.do)) {
      err(where, "do", `知らない動詞「${st.do}」です（使えるのは ${VERBS.join(" ")}）`);
      return;
    }
    const allowed = ["do", ...VERB_ARGS[st.do], ...(isVideo ? ["say", "sleep", "sayReading"] : [])];
    keysOnly(st, where, allowed);
    switch (st.do) {
      case "goto":
        if (!isStr(st.path) || !st.path.startsWith("/")) err(where, "path", "/ で始まるパスを書いてください");
        else if (!/\{\{/.test(st.path)) {
          const r = forbidCheck(forbidSafe, { kind: "goto", path: st.path });
          if (r.blocked) err(where, "path", r.reason);
        }
        break;
      case "click":
        checkTarget(st.target, where, "target", { forClick: true });
        if (kind !== "login") gateCheck(st, where);
        break;
      case "clickFirst":
        checkTarget(st.target, where, "target", { forClick: true });
        if (kind !== "login") gateCheck(st, where);
        if ("enabled" in st && typeof st.enabled !== "boolean") err(where, "enabled", "true か false");
        if ("nameMatches" in st) {
          try {
            if (!isStr(st.nameMatches)) throw new Error();
            new RegExp(st.nameMatches);
          } catch {
            err(where, "nameMatches", "正規表現として読めません");
          }
        }
        if ("nameGte" in st && !(typeof st.nameGte === "number" || isStr(st.nameGte))) err(where, "nameGte", "数か、{{today+N:D}} のような文字にしてください");
        if ("retryOnText" in st && !isStr(st.retryOnText)) err(where, "retryOnText", "画面に出る文を書いてください");
        if ("var" in st && (!isStr(st.var) || !VAR_RE.test(st.var))) err(where, "var", "押した要素の名前を入れる変数の名前（英数字）を書いてください");
        break;
      case "fill":
        checkTarget(st.target, where, "target");
        if (typeof st.value !== "string") err(where, "value", "入れる文字を書いてください");
        break;
      case "waitText":
        if (!isStr(st.text)) err(where, "text", "待つ文字を書いてください");
        break;
      case "waitFor":
        if (("target" in st) === ("path" in st)) err(where, "target", "target か path のどちらか 1 つを書いてください");
        else if ("target" in st) checkTarget(st.target, where, "target");
        else if (!isStr(st.path) || !st.path.startsWith("/")) err(where, "path", "/ で始まるパスを書いてください");
        break;
      case "scrollTo":
        checkTarget(st.target, where, "target");
        break;
      case "point":
        // 指すだけ（押さない）。押さないボタン（forbid.buttons）を指してもよく、見るだけのページ（viewOnly）でも使える
        checkTarget(st.target, where, "target");
        break;
      case "read":
        checkTarget(st.target, where, "target");
        if (!isStr(st.var) || !VAR_RE.test(st.var)) err(where, "var", "変数の名前（英数字・例 customerName）を書いてください");
        if ("pattern" in st) {
          try {
            if (!isStr(st.pattern)) throw new Error();
            const groups = new RegExp(`${st.pattern}|`).exec("").length - 1;
            if (groups < 1) err(where, "pattern", "取り出す部分を ( ) で 1 つ囲んでください");
          } catch {
            err(where, "pattern", "正規表現として読めません");
          }
        }
        if ("format" in st && st.format !== "ymd") err(where, "format", "使えるのは \"ymd\" だけです");
        break;
      case "hrefFrom":
        if (kind !== "login") err(where, "do", "hrefFrom は roles の login の中でだけ使えます");
        if (!isStr(st.role) || !roleNames.includes(st.role)) err(where, "role", "roles にある役の名前を書いてください");
        else if (st.role === selfRole) err(where, "role", "自分と別の役を書いてください");
        else {
          const other = sc.roles[st.role];
          if (Array.isArray(other?.login) && other.login.some((s) => s?.do === "hrefFrom")) err(where, "role", `役 ${st.role} のログインも hrefFrom を使っているので、たどれません`);
        }
        if (!isStr(st.path) || !st.path.startsWith("/")) err(where, "path", "リンクのあるページのパス（/ で始まる）を書いてください");
        checkTarget(st.target, where, "target");
        break;
      case "sleep":
        if (!isVideo) err(where, "do", "sleep は video.steps の中でだけ使えます");
        if (typeof st.sec !== "number" || !(st.sec > 0) || st.sec > 30) err(where, "sec", "0 より大きく 30 以下の秒にしてください");
        break;
    }
  };

  for (const rn of roleNames) {
    const r = sc.roles[rn];
    const w = `roles.${rn}`;
    if (!isObj(r)) {
      err(w, rn, "{ viewport, login, nameRead } の形にしてください");
      continue;
    }
    keysOnly(r, w, ["viewport", "login", "nameRead", "state"]);
    if (!isStr(r.viewport) || !(r.viewport in vps)) err(w, "viewport", `viewports にある名前（${Object.keys(vps).join("・")}）を書いてください`);
    if (!Array.isArray(r.login) || r.login.length === 0) err(w, "login", "ログインの手順を 1 つ以上書いてください");
    else {
      if (!["goto", "hrefFrom"].includes(r.login[0]?.do)) err(`${w}.login[0]`, "do", "ログインの最初の手順は goto か hrefFrom にしてください");
      r.login.forEach((st, i) => checkStep(st, `${w}.login[${i}]`, "login", rn));
    }
    if (r.nameRead !== undefined) {
      if (!Array.isArray(r.nameRead) || r.nameRead.length === 0) err(w, "nameRead", "表示名を読む手順の配列にしてください");
      else r.nameRead.forEach((st, i) => checkStep(st, `${w}.nameRead[${i}]`, "nameRead", rn));
    }
    if (r.state !== undefined && typeof r.state !== "boolean") err(w, "state", "true か false");
  }

  // cuts
  const slugs = new Set();
  if (!Array.isArray(sc.cuts) || sc.cuts.length === 0) err("cuts", "cuts", "撮る画面を 1 つ以上書いてください");
  else
    sc.cuts.forEach((c, i) => {
      const id = isObj(c) && isStr(c.slug) ? c.slug : String(i);
      const w = `cuts[${id}]`;
      if (!isObj(c)) return err(w, "(カット)", "{ slug, role, title, steps } の形にしてください");
      keysOnly(c, w, ["slug", "role", "title", "steps", "marks", "caption"]);
      if (!isStr(c.slug) || !SLUG_RE.test(c.slug)) err(w, "slug", "英小文字・数字・- で書いてください（例 01-date）");
      else if (slugs.has(c.slug)) err(w, "slug", "同じ slug が 2 つあります");
      else slugs.add(c.slug);
      if (!isStr(c.role) || !roleNames.includes(c.role)) err(w, "role", "roles にある役の名前を書いてください");
      if (!isStr(c.title)) err(w, "title", "画面の名前を書いてください");
      if (!Array.isArray(c.steps) || c.steps.length === 0) err(w, "steps", "手順を 1 つ以上書いてください");
      else {
        if (c.steps[0]?.do !== "goto") err(`${w}.steps[0]`, "do", "カットの最初の手順は goto にしてください（前のカットに頼らないため）");
        c.steps.forEach((st, j) => checkStep(st, `${w}.steps[${j}]`, "cut", c.role));
        checkViewOnly(c.steps, `${w}.steps`);
      }
      if (c.marks !== undefined) {
        if (!Array.isArray(c.marks)) err(w, "marks", "枠の配列にしてください");
        else
          c.marks.forEach((mk, j) => {
            const mw = `${w}.marks[${j}]`;
            if (!isObj(mk)) return err(mw, "(枠)", "{ n, target, label } の形にしてください");
            keysOnly(mk, mw, ["n", "target", "label"]);
            checkTarget(mk.target, mw, "target");
            if (!isStr(mk.label)) err(mw, "label", "その場所の説明（1〜2 文）を書いてください");
            if (c.marks.length === 1) {
              if ("n" in mk) err(mw, "n", "枠が 1 つのときは番号を付けません（n を消してください）");
            } else if (mk.n !== j + 1) err(mw, "n", `枠が 2 つ以上のときは 1 からの連番にしてください（ここは ${j + 1}）`);
          });
      }
      if (c.caption !== undefined && typeof c.caption !== "string") err(w, "caption", "文字にしてください");
    });
  // 0.3.6: 1 役のカットは CONST.maxCutsPerRole（15）まで（メニューを一通り入れても、ガイドと 1 ファイル版が大きくなりすぎないように）
  if (Array.isArray(sc.cuts)) {
    /** @type {Map<string, string[]>} */
    const perRole = new Map();
    for (const c of sc.cuts) if (isObj(c) && isStr(c.role)) perRole.set(c.role, [...(perRole.get(c.role) ?? []), isStr(c.slug) ? c.slug : "?"]);
    for (const [r, list] of perRole) {
      if (list.length > CONST.maxCutsPerRole) {
        err(`cuts[${list[CONST.maxCutsPerRole]}]`, "role", `役 ${r} のカットが ${list.length} 枚あります。1 役 ${CONST.maxCutsPerRole} カットまでです。入らないメニューのカットを消して、報告の「入れなかったメニュー」にその名前を書いてください`);
      }
    }
  }
  // 押してよいボタン（allowConfirm）を押すカットは台本に 1 つだけ（0.3.0。--only で撮り直さない 1 枚にまとめる）。
  // 0.3.1: press が all（テスト環境なので保存・追加なども押す）なら、押すカットはいくつでもよい
  if (acList.length && Array.isArray(sc.cuts) && pressModeOf(sc) !== "all") {
    const pressing = sc.cuts.filter((c) => isObj(c) && Array.isArray(c.steps) && c.steps.some((st) => isObj(st) && (st.do === "click" || st.do === "clickFirst") && isObj(st.target) && isStr(st.target.name) && acList.some((a) => normalizeForMatch(a) === normalizeForMatch(st.target.name))));
    if (pressing.length >= 2) {
      err(`cuts[${isStr(pressing[1].slug) ? pressing[1].slug : "?"}]`, "steps", `押してよいボタン（app.allowConfirm）を押すカットが ${pressing.length} つあります（${pressing.map((c) => c.slug).join("・")}）。押すカットは 1 つにして、ほかのカットは押したあとの画面を goto で開いてください`);
    }
  }

  // video（1 本）と videos（章ごと。0.2.4）
  /**
   * 動画 1 本の中身。multi のときは videos[] の要素（id・chapter・title を持ち、slug は書かない）
   * @param {any} v @param {string} w @param {boolean} multi
   */
  const checkVideo = (v, w, multi) => {
    if (!isObj(v)) return err(w, multi ? "(動画)" : "video", multi ? "{ id, chapter, title, role, voice, steps } の形にしてください" : "{ slug, role, voice, steps } の形にしてください");
    keysOnly(v, w, multi ? ["id", "chapter", "title", "role", "fresh", "voice", "viewport", "maxSec", "titleCard", "steps"] : ["slug", "role", "fresh", "voice", "viewport", "maxSec", "titleCard", "steps"]);
    if (multi) {
      if (!isStr(v.id) || !SLUG_RE.test(v.id)) err(w, "id", "英小文字・数字・- で書いてください（例 customer）。output/<id>.mp4 の名前になります");
      if (!isStr(v.title)) err(w, "title", "動画の題名を書いてください（例 お客さんの予約の流れ）");
    } else if (!isStr(v.slug) || !SLUG_RE.test(v.slug)) err(w, "slug", "英小文字・数字・- で書いてください（例 reserve）");
    if (!isStr(v.role) || !roleNames.includes(v.role)) err(w, "role", "roles にある役の名前を書いてください");
    if ("fresh" in v && typeof v.fresh !== "boolean") err(w, "fresh", "true か false");
    if ("viewport" in v && (!isStr(v.viewport) || !(v.viewport in vps))) err(w, "viewport", "viewports にある名前を書いてください");
    if ("titleCard" in v && typeof v.titleCard !== "boolean") err(w, "titleCard", "true か false（false で冒頭のタイトルの画面を出さない。書かなければ出す）");
    // 0.3.6: 1 本の長さは冒頭のタイトルの画面と合わせて CONST.maxVideoSecCap（150 秒）まで（旧=maxSec 120 秒まで）
    const capSec = Number((CONST.maxVideoSecCap - titleSecOf(v)).toFixed(1));
    if ("maxSec" in v && (typeof v.maxSec !== "number" || v.maxSec <= 0 || v.maxSec > capSec)) {
      err(w, "maxSec", `0 より大きく ${capSec} 以下の秒にしてください（冒頭のタイトルの画面と合わせて 1 本 ${CONST.maxVideoSecCap} 秒まで）`);
    }
    if (!isObj(v.voice)) err(w, "voice", "voice: { character: キャラ名, style: スタイル名 } を書いてください（声は使う人が選びます）");
    else {
      keysOnly(v.voice, `${w}.voice`, ["character", "style", "engine"]);
      if (!isStr(v.voice.character)) err(`${w}.voice`, "character", "キャラ名が空です");
      if (!isStr(v.voice.style)) err(`${w}.voice`, "style", "スタイル名が空です");
      if ("engine" in v.voice && !(v.voice.engine in ENGINES)) err(`${w}.voice`, "engine", `${Object.keys(ENGINES).join(" か ")} を書いてください`);
    }
    if (!Array.isArray(v.steps) || v.steps.length === 0) err(w, "steps", "動画の手順を 1 つ以上書いてください");
    else {
      if (v.steps[0]?.do !== "goto") err(`${w}.steps[0]`, "do", "動画の最初の手順は goto を含めてください");
      v.steps.forEach((st, j) => checkStep(st, `${w}.steps[${j}]`, "video", v.role));
      checkVideoViewOnly(v.steps, `${w}.steps`, multi ? (isStr(v.id) ? v.id : w) : isStr(v.slug) ? v.slug : w);
    }
  };
  /**
   * 0.3.2: 動画で見るだけのページ（forbid.viewOnly）を開いたら、その後に操作（click・clickFirst・fill・goto）を置かない。
   * 見るだけのページに入ったと分かるのは、そのページへの goto と、押した先を待つ waitFor(path) が当たったとき。
   * 指す（point）・寄せる（scrollTo）・待つ・話す・sleep はよい。1 本につき最初の 1 か所だけを NG にする
   * @param {any[]} steps @param {string} w @param {string} id
   */
  const checkVideoViewOnly = (steps, w, id) => {
    /** @type {string | null} いま居る見るだけのページ（入っていなければ null） */
    let inView = null;
    for (let j = 0; j < steps.length; j++) {
      const st = steps[j];
      if (!isObj(st)) continue;
      if (inView !== null && ["click", "clickFirst", "fill", "goto"].includes(st.do)) {
        err(`${w}[${j}]`, "do", `動画 ${id}: 見るだけのページ ${inView} の後に操作があります。見るだけのページは動画の最後に置くか、その前で動画を分けてください`);
        return;
      }
      const p = (st.do === "goto" || st.do === "waitFor") && isStr(st.path) && !/\{\{/.test(st.path) ? st.path : null;
      if (p !== null && forbidCheck(forbidSafe, { kind: "act", path: p }).blocked) inView = p;
    }
  };
  if (sc.video !== undefined && sc.videos !== undefined) err("(台本)", "videos", "video（1 本）と videos（章ごと）は一緒に書けません。どちらか 1 つにしてください");
  if (sc.video !== undefined) checkVideo(sc.video, "video", false);
  if (sc.videos !== undefined) {
    if (!Array.isArray(sc.videos) || sc.videos.length === 0) err("videos", "videos", "章ごとの動画の配列（1 本以上）にしてください");
    else {
      const ids = new Set();
      const chapterOf = new Map();
      const nChapters = isObj(sc.guide) && Array.isArray(sc.guide.chapters) ? sc.guide.chapters.length : null;
      let total = 0;
      sc.videos.forEach((v, i) => {
        const w = `videos[${isObj(v) && isStr(v.id) ? v.id : i}]`;
        checkVideo(v, w, true);
        if (!isObj(v)) return;
        if (isStr(v.id)) {
          if (ids.has(v.id)) err(w, "id", "同じ id が 2 つあります");
          ids.add(v.id);
        }
        if (!Number.isInteger(v.chapter) || v.chapter < 1 || (nChapters !== null && v.chapter > nChapters)) {
          err(w, "chapter", `埋め込む章の番号（1 から${nChapters !== null ? ` ${nChapters} まで` : ""}の整数。guide.chapters の何番目か）を書いてください`);
        } else if (chapterOf.has(v.chapter)) err(w, "chapter", `章 ${v.chapter} にはもう動画（${chapterOf.get(v.chapter)}）があります。動画は 1 つの章に 1 本です`);
        else chapterOf.set(v.chapter, isStr(v.id) ? v.id : String(i));
        total += (typeof v.maxSec === "number" && v.maxSec > 0 ? v.maxSec : CONST.maxVideoSec) + titleSecOf(v);
      });
      total = Number(total.toFixed(1));
      if (total > CONST.maxVideosTotalSec) {
        err("videos", "maxSec", `動画の長さの上限（maxSec。省略は ${CONST.maxVideoSec} 秒）と冒頭のタイトルの画面（1 本 ${CONST.titleCardSec} 秒）の合計が ${total} 秒で、${CONST.maxVideosTotalSec} 秒を超えます。1 本ずつの maxSec を短く書いてください`);
      }
    }
  }

  // guide
  const g = sc.guide;
  if (!isObj(g)) err("guide", "guide", "guide（title・chapters）を書いてください");
  else {
    keysOnly(g, "guide", ["title", "about", "lead", "chapters", "contact", "closing", "issuedOn"]);
    if (!isStr(g.title)) err("guide", "title", "ガイドの題名を書いてください");
    if (g.about !== undefined && !(isStr(g.about) || (Array.isArray(g.about) && g.about.length > 0 && g.about.every(isStr)))) err("guide", "about", "紹介文を文字か、文字の配列（空でない）にしてください");
    if (g.lead !== undefined && !(typeof g.lead === "string" || (Array.isArray(g.lead) && g.lead.every((x) => typeof x === "string")))) err("guide", "lead", "文字か、文字の配列にしてください");
    if (g.contact !== undefined) {
      if (isObj(g.contact)) {
        // 連絡先は説明文・台本に書かれたものだけ。無いものは書かない（0.3.2: 中身が無ければ build はお問い合わせの節を出さない）
        keysOnly(g.contact, "guide.contact", CONTACT_KEYS);
        for (const k of CONTACT_KEYS) if (k in g.contact && !isStr(g.contact[k])) err("guide.contact", k, "空でない文字にしてください（無いものはキーごと消す）");
      } else if (typeof g.contact !== "string") err("guide", "contact", "文字か、{ lead, name, email, phone, url, note } の形にしてください");
    }
    if (g.closing !== undefined && !isStr(g.closing)) err("guide", "closing", "締めの文を空でない文字にしてください（省略すると決まりの文になります）");
    if (g.issuedOn !== undefined && !(typeof g.issuedOn === "string" && (/^\d{4}-\d{2}-\d{2}$/.test(g.issuedOn) || /^\{\{today(\+\d{1,2})?:YMD\}\}$/.test(g.issuedOn)))) err("guide", "issuedOn", "YYYY-MM-DD か {{today:YMD}} にしてください");
    if (!Array.isArray(g.chapters) || g.chapters.length === 0) err("guide", "chapters", "章を 1 つ以上書いてください");
    else
      g.chapters.forEach((ch, i) => {
        const w = `guide.chapters[${i}]`;
        if (!isObj(ch)) return err(w, "(章)", "{ title, cuts } の形にしてください");
        keysOnly(ch, w, ["title", "lead", "cuts"]);
        if (!isStr(ch.title)) err(w, "title", "章の題名を書いてください");
        if (ch.lead !== undefined && typeof ch.lead !== "string") err(w, "lead", "文字にしてください");
        if (!Array.isArray(ch.cuts) || ch.cuts.length === 0) err(w, "cuts", "章に入れるカットの slug を 1 つ以上書いてください");
        else
          ch.cuts.forEach((s, j) => {
            if (isObj(s)) {
              // 文だけの項目（画面の外: メールなど。画像は無い）
              const tw = `${w}.cuts[${j}]`;
              keysOnly(s, tw, TEXT_ITEM_KEYS);
              if (!isStr(s.title)) err(tw, "title", "文だけの項目の題名を書いてください");
              if (!isStr(s.body)) err(tw, "body", "文だけの項目の本文を書いてください（画面の外で起きること。画面の文言か説明文に根拠があることだけ）");
            } else if (!slugs.has(s)) err(w, "cuts", `カット「${s}」が cuts にありません`);
          });
      });
  }

  // 差し込みの書き方（全体）
  if (isObj(sc.roles)) scanTokens(sc.roles, "roles");
  if (Array.isArray(sc.cuts)) sc.cuts.forEach((c, i) => isObj(c) && scanTokens(c, `cuts[${isStr(c.slug) ? c.slug : i}]`));
  if (isObj(sc.video)) scanTokens(sc.video, "video");
  if (Array.isArray(sc.videos)) sc.videos.forEach((v, i) => isObj(v) && scanTokens(v, `videos[${isStr(v.id) ? v.id : i}]`));
  if (isObj(sc.guide)) scanTokens(sc.guide, "guide");
  return errs;
}

/**
 * 台本の「NG ではないが、題名と違う画面を撮りやすい」書き方を集める（警告。検証は通す）。誤りの無い台本だけに使う
 * - 押す手順（click・clickFirst）の後に、待つ手順（waitFor・waitText）も枠（marks）も無いカット
 *   （押したあと画面が変わる前に撮り、押す前の画面が写りやすい）
 * - 前のカットと同じ goto で始まり、枠（marks）が 0 のカット（前のカットと同じ画面が写りやすい）
 * - （0.2.3）探索で同じ名前が 2 つ以上見えていたリンク・ボタン（opts.exploreDups）を click の対象にしていて、
 *   first も hasText も無い手順（shoot・record は押す対象が 2 件以上だと止まる）
 * @param {any} sc
 * @param {{ exploreDups?: { kind: "link" | "button", name: string, count: number, where: string }[] }} [opts]
 * @returns {{ where: string, message: string }[]}
 */
export function scenarioWarnings(sc, opts = {}) {
  /** @type {{ where: string, message: string }[]} */
  const out = [];
  if (!isObj(sc) || !Array.isArray(sc.cuts)) return out;
  const dups = Array.isArray(opts.exploreDups) ? opts.exploreDups : [];
  const controls = Array.isArray(opts.exploreControls) ? opts.exploreControls : [];
  const loginNames = loginButtonNames(sc);
  /**
   * （0.3.0）role が button・link・選ぶだけの要素（PICK_ROLES）以外（text・label・css など）で、名前がデータを書き換えるボタンの語に当たり、
   * allowConfirm に無い押す手順。画面でリンク（a[href]）なら道具は押す。リンクでなければ押す前に止まる
   * @param {any[]} steps @param {string} w @param {string} key
   */
  const gateWarn = (steps, w, key) => {
    if (!Array.isArray(steps)) return;
    steps.forEach((st, j) => {
      if (!isObj(st) || (st.do !== "click" && st.do !== "clickFirst") || !isObj(st.target)) return;
      const t = st.target;
      const name = [t.name, t.text, t.label].find(isStr);
      if (!name || /\{\{/.test(name) || t.role === "button" || t.role === "link" || PICK_ROLES.includes(t.role) || loginNames.has(normalizeForMatch(name)) || isAllowedConfirm(sc, name)) return;
      const word = gateWord(name);
      if (!word) return;
      out.push({ where: `${w}.${key}[${j}]`, message: `「${name}」はデータを書き換えるボタンの語（「${word}」）を含みます。画面でリンク（a[href]）なら押せますが、ボタンなら押す前に止まります。画面を移るだけのリンクでなければ、押さずに point か枠で説明してください` });
    });
  };
  /**
   * （0.3.0）探索で「ボタンではない操作」（controls。combobox・tab・radio・checkbox・switch など）だった名前を role: button で指す対象。
   * shoot・record は role のとおりに探すので、見つからずに時間切れになる
   * @param {any} t @param {string} where
   */
  const roleWarn = (t, where) => {
    if (!isObj(t) || t.role !== "button" || !isStr(t.name) || !controls.length) return;
    const hit = controls.find((c) => c.name === t.name && !c.alsoButton);
    if (hit) out.push({ where, message: `探索では「${t.name}」はボタンではなく ${hit.role} でした（${hit.where}）。shoot・record は role のとおりに探すので、"role": "${hit.role}" に直してください` });
  };
  /** @param {any[]} steps @param {string} w @param {string} key */
  const roleWarnSteps = (steps, w, key) => {
    if (Array.isArray(steps)) steps.forEach((st, j) => isObj(st) && roleWarn(st.target, `${w}.${key}[${j}]`));
  };
  /** @param {any[]} steps @param {string} w @param {string} key */
  const dupClicks = (steps, w, key) => {
    if (!dups.length || !Array.isArray(steps)) return;
    steps.forEach((st, j) => {
      if (!isObj(st) || st.do !== "click" || !isObj(st.target)) return;
      const t = st.target;
      if (t.first === true || t.hasText !== undefined || !isStr(t.name)) return;
      const kind = t.role === "link" ? "link" : t.role === "button" ? "button" : null;
      if (!kind) return;
      const hit = dups.find((d) => d.kind === kind && d.name === t.name);
      if (!hit) return;
      out.push({
        where: `${w}.${key}[${j}]`,
        message: `探索で ${hit.where} に${kind === "link" ? "リンク" : "ボタン"}「${t.name}」が ${hit.count} つ見えていました。押す対象が 2 つ以上あると shoot・record は止まります。先頭のものでよければ対象に "first": true を付けてください（別のものを押すなら hasText で絞る）`,
      });
    });
  };
  if (isObj(sc.roles)) {
    for (const [name, r] of Object.entries(sc.roles)) if (name !== "_note" && isObj(r)) dupClicks(r.login, `roles.${name}`, "login");
  }
  let prevGoto = null;
  sc.cuts.forEach((c, i) => {
    if (!isObj(c) || !Array.isArray(c.steps)) return;
    const w = `cuts[${isStr(c.slug) ? c.slug : i}]`;
    const noMarks = !Array.isArray(c.marks) || c.marks.length === 0;
    let lastPress = -1;
    c.steps.forEach((st, j) => {
      if (isObj(st) && (st.do === "click" || st.do === "clickFirst")) lastPress = j;
    });
    if (lastPress >= 0 && noMarks) {
      const waited = c.steps.slice(lastPress + 1).some((st) => isObj(st) && (st.do === "waitFor" || st.do === "waitText"));
      if (!waited) {
        out.push({
          where: `${w}.steps[${lastPress}]`,
          message: "押したあとに待つ手順（waitFor か waitText）も枠（marks）もありません。画面が変わる前に撮り、題名と違う画面が写ることがあります。探索の --press で押した先の画面を見て、その見出しかボタンを waitFor で待つか、枠を付けてください",
        });
      }
    }
    const first = c.steps[0];
    const gotoPath = isObj(first) && first.do === "goto" && isStr(first.path) ? first.path : null;
    if (gotoPath !== null && gotoPath === prevGoto && noMarks) {
      out.push({ where: `${w}.steps[0]`, message: `前のカットと同じ ${gotoPath} を開き、枠（marks）がありません。前のカットと同じ画面が写ることがあります。違う画面なら、その画面の見出しかボタンを waitFor で待つか、枠を付けてください` });
    }
    prevGoto = gotoPath;
    dupClicks(c.steps, w, "steps");
  });
  // 台本に書いたほうだけを見る（loadScenario が互換で足した video・videos は数えない形なので、ここでは飛ばす）
  const written = (k) => Object.prototype.propertyIsEnumerable.call(sc, k);
  if (written("video") && isObj(sc.video)) dupClicks(sc.video.steps, "video", "steps");
  if (written("videos") && Array.isArray(sc.videos)) sc.videos.forEach((v, i) => isObj(v) && dupClicks(v.steps, `videos[${isStr(v.id) ? v.id : i}]`, "steps"));
  // 0.3.0: リンクかもしれない押す手順の門・探索の role と違う対象
  sc.cuts.forEach((c, i) => {
    if (!isObj(c)) return;
    const w = `cuts[${isStr(c.slug) ? c.slug : i}]`;
    gateWarn(c.steps, w, "steps");
    roleWarnSteps(c.steps, w, "steps");
    if (Array.isArray(c.marks)) c.marks.forEach((mk, j) => isObj(mk) && roleWarn(mk.target, `${w}.marks[${j}]`));
  });
  // 0.3.1: そのカットの画面（最後の goto の画面）の探索の事実（links・buttons・controls）に無い名前を、枠か最初の押す手順で指している。
  // 枠なら shoot は外して撮る（止めない）・押す手順なら止まる。あわせて、入力欄と書き換えのボタンがある画面を見るだけのカットに
  // forbid.viewOnly を勧める（開くと設定やメモを書き換えられる画面）
  const screens = Array.isArray(opts.exploreScreens) ? opts.exploreScreens : [];
  if (screens.length) {
    // 0.3.3: ほかのカットや動画がそのページで押す・入れる（一覧の行・リンク・タブなど）なら viewOnly を勧めない
    // （足すと、そのカット・動画が止まる。書き換えのボタンは allowConfirm の門がもともと止める）
    const acted = actedPaths(sc, screens);
    sc.cuts.forEach((c, i) => {
      if (!isObj(c) || !Array.isArray(c.steps)) return;
      const w = `cuts[${isStr(c.slug) ? c.slug : i}]`;
      let g = -1;
      c.steps.forEach((st, j) => {
        if (isObj(st) && st.do === "goto" && isStr(st.path)) g = j;
      });
      if (g < 0 || /\{\{/.test(c.steps[g].path)) return;
      const gotoPath = c.steps[g].path;
      const recs = screensFor(screens, c.role, gotoPath);
      if (!recs.length) return;
      const after = c.steps.slice(g + 1);
      const k = after.findIndex((st) => isObj(st) && (st.do === "click" || st.do === "clickFirst"));
      const factWarn = (t, where, kind) => {
        const miss = missingInScreen(recs, t);
        if (!miss) return;
        const what = kind === "mark" ? ["shoot はこの枠を外して撮ります（止まりません）。", "書き直すか、枠を消してください"] : ["shoot・record はこの手順で止まります。", "書き直してください"];
        out.push({
          where,
          message: `探索の ${miss.where} の ${miss.list} に ${describeTarget(t)}がありません${miss.alt ? `（探索では${miss.alt}でした）` : ""}。${what[0]}探索の links・buttons・controls に出た名前と role で${what[1]}（今いる画面のメニューの項目は、リンクではなく文字になっていることがあります）`,
        });
      };
      if (k >= 0) {
        const st = after[k];
        if (st.do === "click") factWarn(st.target, `${w}.steps[${g + 1 + k}]`, "click");
      } else if (Array.isArray(c.marks)) c.marks.forEach((mk, j) => isObj(mk) && factWarn(mk.target, `${w}.marks[${j}]`, "mark"));
      // 見るだけのカット（押す・入れる手順が無い）で、入力欄と書き換えのボタンがある画面なら viewOnly を勧める
      const acts = c.steps.some((st) => isObj(st) && (st.do === "click" || st.do === "clickFirst" || st.do === "fill"));
      const p0 = pathnameOf(gotoPath);
      const vo = isObj(sc.forbid) && Array.isArray(sc.forbid.viewOnly) ? sc.forbid.viewOnly.filter(isStr) : [];
      if (acts || vo.some((f) => p0.startsWith(f))) return;
      const editable = recs.find((r) => r.fields > 0 && r.buttons.some((b) => gateWord(b) && !isLoginButtonName(b)));
      const prefix = editable ? viewOnlyPrefix(editable.path) : "";
      if (editable && !acted.some((a) => pathnameOf(a).startsWith(prefix) || samePagePath(editable.path, a))) {
        const writeBtn = editable.buttons.find((b) => gateWord(b) && !isLoginButtonName(b));
        out.push({
          where: `${w}.steps[${g}]`,
          message: `探索では ${editable.path} に入力欄とボタン「${writeBtn}」があります（開くと設定やメモを書き換えられる画面）。見るだけのカットなので、forbid.viewOnly に「${viewOnlyPrefix(editable.path)}」を足してください（道具がこの画面で押す・入れるを止めます）`,
        });
      }
    });
  }
  /** @type {[any, string][]} */
  const vids = [];
  if (written("video") && isObj(sc.video)) vids.push([sc.video, "video"]);
  if (written("videos") && Array.isArray(sc.videos)) sc.videos.forEach((v, i) => vids.push([v, `videos[${isObj(v) && isStr(v.id) ? v.id : i}]`]));
  for (const [v, w] of vids) {
    if (!isObj(v)) continue;
    gateWarn(v.steps, w, "steps");
    roleWarnSteps(v.steps, w, "steps");
  }
  return out;
}

/**
 * 探索の結果（work/explore/<役>/summary.json の pages[].controls・press.stages[].controls）から、ボタンではない操作
 * （combobox・tab・radio・checkbox・switch など）の名前と role を集める（0.3.0。lib.mjs validate が scenarioWarnings に渡す）。
 * 同じ名前がボタンとしても見えていたものは alsoButton: true（role: button で指してよい）
 * @param {string} studio
 * @returns {{ name: string, role: string, where: string, alsoButton: boolean }[]}
 */
export function exploreControls(studio) {
  /** @type {{ name: string, role: string, where: string, alsoButton: boolean }[]} */
  const out = [];
  /** @type {Set<string>} */
  const buttons = new Set();
  const dir = path.join(studioPaths(studio).work, "explore");
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const d of names) {
    let sum;
    try {
      sum = JSON.parse(fs.readFileSync(path.join(dir, d, "summary.json"), "utf8"));
    } catch {
      continue;
    }
    const recs = [...(Array.isArray(sum?.pages) ? sum.pages : []), ...(Array.isArray(sum?.press?.stages) ? sum.press.stages : [])];
    for (const rec of recs) {
      if (!isObj(rec)) continue;
      for (const b of Array.isArray(rec.buttons) ? rec.buttons : []) if (isObj(b) && isStr(b.name)) buttons.add(b.name);
      for (const c of Array.isArray(rec.controls) ? rec.controls : []) {
        if (!isObj(c) || !isStr(c.name) || !isStr(c.role)) continue;
        if (!out.some((o) => o.name === c.name && o.role === c.role)) out.push({ name: c.name, role: c.role, where: `${d} の ${isStr(rec.path) ? rec.path : "（画面）"}`, alsoButton: false });
      }
    }
  }
  for (const o of out) o.alsoButton = buttons.has(o.name);
  return out;
}

/**
 * 探索の結果（<作業フォルダ>/work/explore/<役>/summary.json の pages[] と press.stages[]）から、
 * 同じ名前が 2 つ以上見えていたリンク・ボタンを集める（0.2.3。lib.mjs validate が scenarioWarnings に渡す）。
 * 探索をしていない・読めないファイルは飛ばす（空の配列）
 * @param {string} studio
 * @returns {{ kind: "link" | "button", name: string, count: number, where: string }[]}
 */
export function exploreDups(studio) {
  /** @type {{ kind: "link" | "button", name: string, count: number, where: string }[]} */
  const out = [];
  const dir = path.join(studioPaths(studio).work, "explore");
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const d of names) {
    let sum;
    try {
      sum = JSON.parse(fs.readFileSync(path.join(dir, d, "summary.json"), "utf8"));
    } catch {
      continue;
    }
    const recs = [...(Array.isArray(sum?.pages) ? sum.pages : []), ...(Array.isArray(sum?.press?.stages) ? sum.press.stages : [])];
    for (const rec of recs) {
      if (!isObj(rec)) continue;
      const where = `${d} の ${isStr(rec.path) ? rec.path : "（画面）"}`;
      for (const [kind, list] of [["link", rec.links], ["button", rec.buttons]]) {
        if (!Array.isArray(list)) continue;
        for (const x of list) {
          if (!isObj(x) || !isStr(x.name) || !(typeof x.count === "number" && x.count >= 2)) continue;
          const had = out.find((o) => o.kind === kind && o.name === x.name);
          if (had) had.count = Math.max(had.count, x.count);
          else out.push({ kind: /** @type {"link" | "button"} */ (kind), name: x.name, count: x.count, where });
        }
      }
    }
  }
  return out;
}

/**
 * 探索の結果（work/explore/<フォルダ>/summary.json の pages[]）の画面ごとの事実（0.3.1。lib.mjs validate が scenarioWarnings に渡す）。
 * 押したあとの段（press.stages）は、同じ path の別の画面なので入れない
 * @param {string} studio
 * @returns {{ dir: string, path: string, links: string[], buttons: string[], controls: { role: string, name: string }[], headings: string[], fields: number }[]}
 */
export function exploreScreens(studio) {
  /** @type {{ dir: string, path: string, links: string[], buttons: string[], controls: { role: string, name: string }[], headings: string[], fields: number }[]} */
  const out = [];
  const dir = path.join(studioPaths(studio).work, "explore");
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return out;
  }
  const strs = (list, key) => (Array.isArray(list) ? list.map((x) => (key ? (isObj(x) ? x[key] : undefined) : x)).filter((v) => typeof v === "string") : []);
  for (const d of names) {
    let sum;
    try {
      sum = JSON.parse(fs.readFileSync(path.join(dir, d, "summary.json"), "utf8"));
    } catch {
      continue;
    }
    for (const rec of Array.isArray(sum?.pages) ? sum.pages : []) {
      if (!isObj(rec) || !isStr(rec.path)) continue;
      out.push({
        dir: d,
        path: rec.path,
        links: strs(rec.links, "name"),
        buttons: strs(rec.buttons, "name"),
        controls: (Array.isArray(rec.controls) ? rec.controls : []).filter((c) => isObj(c) && typeof c.role === "string" && typeof c.name === "string").map((c) => ({ role: c.role, name: c.name })),
        headings: strs(rec.headings),
        fields: Array.isArray(rec.fields) ? rec.fields.length : 0,
      });
    }
  }
  return out;
}

/**
 * 探索の結果（work/explore/<役>/summary.json の menus）の、役ごとのメニュー（0.3.6。lib.mjs validate が menuWarnings に渡す）。
 * menus の無い summary.json（0.3.5 までの探索・--press の結果）は飛ばす
 * @param {string} studio
 * @returns {{ dir: string, menus: { name: string, path: string, opened: boolean }[], cutOff: string[] }[]}
 */
export function exploreMenus(studio) {
  /** @type {{ dir: string, menus: { name: string, path: string, opened: boolean }[], cutOff: string[] }[]} */
  const out = [];
  const dir = path.join(studioPaths(studio).work, "explore");
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return out;
  }
  for (const d of names) {
    let sum;
    try {
      sum = JSON.parse(fs.readFileSync(path.join(dir, d, "summary.json"), "utf8"));
    } catch {
      continue;
    }
    if (!isObj(sum) || !Array.isArray(sum.menus)) continue;
    const menus = sum.menus.filter((m) => isObj(m) && isStr(m.name) && isStr(m.path)).map((m) => ({ name: m.name, path: m.path, opened: m.opened !== false }));
    out.push({ dir: d, menus, cutOff: Array.isArray(sum.cutOff) ? sum.cutOff.filter(isStr) : [] });
  }
  return out;
}

/**
 * メニューを一通りガイドに入れているかの警告（0.3.6。NG ではない。lib.mjs validate が「注意:」で出す）。
 * 探索のフォルダの名前が台本の役の名前と同じとき、その役のメニュー（壊す語・forbid.paths・forbid.buttons に当たるものを除く）のうち、
 * その役のカットのどの goto の画面にも当たらないものを 1 行にまとめる。1 役のカットの上限（CONST.maxCutsPerRole）を超える分は、
 * 「入れなかったメニュー」に名前を書くよう添える。依頼文で範囲が決まっている（「〇〇だけ」）ときは直さなくてよい
 * @param {any} sc
 * @param {{ dir: string, menus: { name: string, path: string, opened: boolean }[], cutOff: string[] }[]} explored exploreMenus の戻り値
 * @returns {{ where: string, message: string }[]}
 */
export function menuWarnings(sc, explored) {
  /** @type {{ where: string, message: string }[]} */
  const out = [];
  if (!isObj(sc) || !isObj(sc.roles) || !Array.isArray(sc.cuts)) return out;
  const fb = { forbid: { buttons: sc.forbid?.buttons ?? [], paths: sc.forbid?.paths ?? [], viewOnly: [] } };
  for (const ex of explored) {
    if (!(ex.dir in sc.roles) || ex.dir === "_note") continue;
    const role = ex.dir;
    const cuts = sc.cuts.filter((c) => isObj(c) && c.role === role && Array.isArray(c.steps));
    // 画面がガイドにあるかは、どの役のカットでも見る（管理側のメニューにお客さん側の画面へのリンクがあるときなど、同じ画面を 2 度入れない）
    const shown = sc.cuts.filter((c) => isObj(c) && Array.isArray(c.steps)).flatMap((c) => c.steps.filter((st) => isObj(st) && st.do === "goto" && isStr(st.path) && !/\{\{/.test(st.path)).map((st) => st.path));
    const wanted = ex.menus.filter((m) => !linkNameForbiddenWord(m.name) && !forbidCheck(fb, { kind: "goto", path: m.path }).blocked && !forbidCheck(fb, { kind: "click", name: m.name }).blocked);
    const missing = wanted.filter((m) => !shown.some((p) => samePagePath(m.path, p)));
    if (!missing.length) continue;
    const room = Math.max(0, CONST.maxCutsPerRole - cuts.length);
    const fit = missing.slice(0, room);
    const over = missing.slice(room);
    const names = (list) => list.map((m) => `${m.name} ${m.path}${m.opened ? "" : "（探索で開いていない）"}`).join("・");
    let message = `役 ${role} の探索のメニュー ${wanted.length} 件のうち ${missing.length} 件がガイドにありません（${names(missing)}）。`;
    message += fit.length
      ? `章の後ろに「そのほかのメニュー」として 1 画面 1 カットで足してください（${fit.map((m) => m.name).join("・")}）。`
      : "";
    if (over.length) message += `1 役 ${CONST.maxCutsPerRole} カットまでなので、${over.map((m) => m.name).join("・")} は足さずに、報告の「入れなかったメニュー」に名前を書いてください。`;
    message += "依頼文で説明の範囲が決まっている（「〇〇だけ」など）ときは、そのままでかまいません";
    if (ex.cutOff.length) message += `（探索は途中で打ち切っています: ${ex.cutOff.join("・")}。メニューが全部見つかっていないかもしれません）`;
    out.push({ where: `cuts（役 ${role}）`, message });
  }
  return out;
}

/**
 * 探索の path（長いランダムな区間は :id）と台本の goto の path が同じ画面か（0.3.1）。:id の区間は何にでも合う。末尾の / はそろえる
 * @param {string} explored @param {string} wanted
 */
export function samePagePath(explored, wanted) {
  const segs = (p) => pathnameOf(p).replace(/\/+$/, "").split("/");
  const a = segs(explored);
  const b = segs(wanted);
  return a.length === b.length && a.every((x, i) => x === ":id" || x === b[i]);
}

/**
 * カットと動画が押す・入れる（click・clickFirst・fill）ときに居るページの path（0.3.3。viewOnly を勧めるかの判断に使う）。
 * 居るページは goto・waitFor(path) から追う（checkViewOnly と同じ）。押したあとは移った先が分からないので null にするが、
 * 押したのが名前のあるリンクで、探索の画面のうちその名前を見出しに持つ path が 1 つだけなら、その path に移ったとみなす
 * （メニューのリンク「X」→ 見出しが「X」の画面。分からなければ数えない）
 * @param {any} sc @param {{ path: string, headings: string[] }[]} screens
 * @returns {string[]}
 */
function actedPaths(sc, screens) {
  /** @type {string[]} */
  const out = [];
  /** @type {any[][]} */
  const lists = [];
  if (Array.isArray(sc.cuts)) for (const c of sc.cuts) if (isObj(c) && Array.isArray(c.steps)) lists.push(c.steps);
  const vids = [...(Array.isArray(sc.videos) ? sc.videos : []), ...(isObj(sc.video) && !(Array.isArray(sc.videos) && sc.videos.includes(sc.video)) ? [sc.video] : [])];
  for (const v of vids) if (isObj(v) && Array.isArray(v.steps)) lists.push(v.steps);
  for (const steps of lists) {
    /** @type {string | null} */
    let at = null;
    for (const st of steps) {
      if (!isObj(st)) continue;
      if (["click", "clickFirst", "fill"].includes(st.do) && at !== null) out.push(at);
      if (st.do === "goto" && isStr(st.path)) at = /\{\{/.test(st.path) ? null : st.path;
      else if (st.do === "waitFor" && isStr(st.path)) at = /\{\{/.test(st.path) ? null : st.path;
      else if (st.do === "click" || st.do === "clickFirst") {
        const t = st.target;
        const name = isObj(t) && t.role === "link" && isStr(t.name) && !/\{\{/.test(t.name) ? normalizeForMatch(t.name) : null;
        const to = name ? [...new Set(screens.filter((r) => r.headings.some((h) => normalizeForMatch(h) === name)).map((r) => r.path))] : [];
        at = to.length === 1 ? to[0] : null;
      }
    }
  }
  return out;
}

/** その役のカットの画面に当たる探索の記録（役の名前のフォルダを先に。無ければほかの役のフォルダ） */
function screensFor(screens, role, gotoPath) {
  const hit = screens.filter((r) => samePagePath(r.path, gotoPath));
  const own = hit.filter((r) => r.dir === role || r.dir.startsWith(`${role}-press-`));
  return own.length ? own : hit;
}

/**
 * 対象が探索の事実に無いか（0.3.1）。見るのは role が link・button・controls の role で、名前のある対象だけ（差し込み・hasText は見ない）。
 * 無ければ { where, list, alt }（alt はほかの種類に同じ名前があったときの種類）、あれば・見ない対象なら null
 */
function missingInScreen(recs, t) {
  if (!isObj(t) || !isStr(t.role) || !isStr(t.name) || /\{\{/.test(t.name) || t.hasText !== undefined) return null;
  const kinds = { link: "links", button: "buttons" };
  const isControl = CONTROL_FACT_ROLES.includes(t.role);
  if (!kinds[t.role] && !isControl) return null;
  const want = normalizeForMatch(t.name);
  const eq = (n) => (t.exact === false ? normalizeForMatch(n).includes(want) : normalizeForMatch(n) === want);
  const namesOf = (r, role) => (role === "link" ? r.links : role === "button" ? r.buttons : r.controls.filter((c) => c.role === role).map((c) => c.name));
  if (recs.some((r) => namesOf(r, t.role).some(eq))) return null;
  let alt = "";
  for (const r of recs) {
    if (r.links.some(eq)) alt = "link";
    else if (r.buttons.some(eq)) alt = "button";
    else {
      const c = r.controls.find((x) => eq(x.name));
      if (c) alt = c.role;
      else if (r.headings.some(eq)) alt = "見出し（heading）";
    }
    if (alt) break;
  }
  if (alt === t.role) alt = "";
  // button で指した名前が探索で controls だったときは、roleWarn が role の直し方を出す（同じ所に 2 行出さない）
  if (t.role === "button" && CONTROL_FACT_ROLES.includes(alt)) return null;
  return { where: `${recs[0].dir} の ${recs[0].path}`, list: isControl ? "controls" : kinds[t.role], alt };
}

/** 探索の controls に出る role（explore の CONTROL_ROLES と同じ。0.3.1） */
const CONTROL_FACT_ROLES = Object.freeze(["combobox", "listbox", "checkbox", "switch", "radio", "tab", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "slider", "spinbutton", "searchbox", "treeitem"]);

/** 探索の path から forbid.viewOnly に書く前方一致の形（:id の区間からあとを落とし、/ で終える。0.3.1） @param {string} p */
export function viewOnlyPrefix(p) {
  const i = p.indexOf(":id");
  return i >= 0 ? p.slice(0, i) : p;
}

/** @param {{ where: string, key: string, message: string }[]} errors */
export function formatErrors(errors) {
  return errors.map((e) => `${e.where} キー ${e.key}: ${e.message}`).join("\n");
}

/**
 * 台本を読み、検証し、既定を補った形で返す。誤りがあれば終了コード 1（全部の行を出す）
 * @param {string} fileOrStudio scenario.json か、それを置いた作業フォルダ
 */
export function loadScenario(fileOrStudio) {
  let file = path.resolve(fileOrStudio);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = studioPaths(file).scenario;
  if (!fs.existsSync(file)) fail(EXIT.USAGE, `台本が見つかりません: ${file}`, "作業フォルダの直下に scenario.json を書いてください（書き方は references/scenario.md）");
  let sc;
  try {
    sc = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    fail(EXIT.USAGE, `台本を JSON として読めません: ${file}\n${e instanceof Error ? e.message : String(e)}`, "かっこ・カンマ・引用符の閉じ忘れを直してください");
  }
  const errors = validateScenario(sc, { hosts: practiceHosts(path.dirname(file)) });
  if (errors.length) fail(EXIT.USAGE, `台本に ${errors.length} か所の誤りがあります（1 つも実行していません）: ${file}\n${formatErrors(errors)}`, "上の行の場所とキーを直してから、もう一度実行してください");
  const out = structuredClone(sc);
  out.viewports = { ...structuredClone(DEFAULT_VIEWPORTS), ...(sc.viewports ?? {}) };
  delete out.viewports._note;
  for (const v of Object.values(out.viewports)) if (v.scale === undefined) v.scale = 1;
  out.hide = sc.hide ?? [];
  out.forbid = { buttons: sc.forbid?.buttons ?? [], paths: sc.forbid?.paths ?? [], viewOnly: sc.forbid?.viewOnly ?? [] };
  /** @param {any} src @param {any} v */
  const videoDefaults = (src, v) => {
    v.fresh = src.fresh ?? true;
    v.viewport = src.viewport ?? "video";
    v.maxSec = src.maxSec ?? CONST.maxVideoSec;
    v.titleCard = src.titleCard !== false;
  };
  // 動画の正本は out.videos（0.2.4）。video（1 本）は videos の 1 本目として扱い、videos（章ごと）の 1 本目は互換で out.video にも置く。
  // 足した側（single の videos・multi の video）は数えない形（enumerable: false）で置き、台本の形は変えない
  /** @type {"single" | "multi" | null} */
  let videoMode = null;
  if (out.video) {
    videoDefaults(sc.video, out.video);
    videoMode = "single";
    Object.defineProperty(out, "videos", { value: [out.video], enumerable: false, writable: true });
  } else if (Array.isArray(out.videos)) {
    out.videos.forEach((v, i) => {
      videoDefaults(sc.videos[i], v);
      v.slug = v.id;
    });
    videoMode = "multi";
    Object.defineProperty(out, "video", { value: out.videos[0], enumerable: false, writable: true });
  } else Object.defineProperty(out, "videos", { value: [], enumerable: false, writable: true });
  Object.defineProperty(out, "videoMode", { value: videoMode, enumerable: false });
  Object.defineProperty(out, "_file", { value: file, enumerable: false });
  return out;
}

/**
 * 道具（narrate・record・mux）が作る動画を選ぶ（0.2.4）。only（--only <id>）が無ければ全部、あればその 1 本。
 * 台本に動画が無ければ空の配列（呼び出し側が「video がありません」で止める）。知らない id は終了コード 1
 * @param {any} scenario loadScenario の戻り値
 * @param {string | true | undefined} only
 * @returns {any[]}
 */
export function selectVideos(scenario, only) {
  const all = Array.isArray(scenario?.videos) ? scenario.videos : [];
  if (only === undefined || !all.length) return all;
  const ids = all.map((v) => v.slug).join("・");
  if (typeof only !== "string" || !only) fail(EXIT.USAGE, `--only には動画の id を 1 つ書いてください（この台本の動画: ${ids}）`);
  const hit = all.find((v) => v.slug === only);
  if (!hit) fail(EXIT.USAGE, `--only の「${only}」は台本の動画にありません（この台本の動画: ${ids}）`, "videos[].id（1 本の video なら video.slug）を書いてください");
  return [hit];
}

/**
 * 動画 1 本の作業ファイルの場所（0.2.4）。video（1 本）の台本は 0.2.3 までと同じ名前（work/narration.json・work/credit.json・
 * work/tts/NN.wav）。videos（章ごと）の台本は動画ごとに分ける（work/<id>.narration.json・work/<id>.credit.json・work/tts/<id>/NN.wav）。
 * <slug>.wav・<slug>.webm・<slug>.timing.json・output/<slug>.mp4・output/<slug>.poster.jpg はどちらも同じ形
 * @param {string} studio
 * @param {any} scenario loadScenario の戻り値
 * @param {any} video scenario.videos の 1 本
 */
export function videoFiles(studio, scenario, video) {
  const p = studioPaths(studio);
  const slug = video.slug;
  const multi = scenario?.videoMode === "multi";
  const pre = multi ? `${slug}.` : "";
  return {
    narration: path.join(p.work, `${pre}narration.json`),
    credit: path.join(p.work, `${pre}credit.json`),
    tts: multi ? path.join(p.work, "tts", slug) : path.join(p.work, "tts"),
    ttsRel: multi ? `work/tts/${slug}` : "work/tts",
    wav: path.join(p.work, `${slug}.wav`),
    webm: path.join(p.work, `${slug}.webm`),
    timing: path.join(p.work, `${slug}.timing.json`),
    first: path.join(p.work, `${slug}.first.jpg`),
    mp4: path.join(p.output, `${slug}.mp4`),
    poster: path.join(p.output, `${slug}.poster.jpg`),
    /** 使う人に見せる名前（work/ からの書き方） */
    names: { narration: `work/${pre}narration.json`, credit: `work/${pre}credit.json` },
    /** 手順の場所の書き出し（video.steps か videos[<id>].steps） */
    where: multi ? `videos[${slug}].steps` : "video.steps",
  };
}

/**
 * 章ごとの動画（videos）の警告（0.2.4。NG ではない。lib.mjs validate が「注意:」で出す）。
 * 押してよいボタン（app.allowConfirm）を click・clickFirst で押す動画が 2 本以上あれば 1 件（app.press が main のとき。作るデータは動画全体で 1 件＝撮影の 1 件と合わせて最大 2 件にする決まり）。
 * 動画の最初の画面が、その章の 1 枚目のカットの最初の goto と違えば 1 件（0.3.0→0.3.2。章を持つ videos だけ。
 * 役のログインの最初の画面から始めてよいのは、ログインの後に着く画面が章の 1 枚目と同じときだけ）
 * @param {any} sc
 * @returns {{ where: string, message: string }[]}
 */
export function videoWarnings(sc) {
  /** @type {{ where: string, message: string }[]} */
  const out = [];
  if (!isObj(sc) || !Array.isArray(sc.videos)) return out;
  /** @type {{ id: string, name: string }[]} */
  const hits = [];
  sc.videos.forEach((v, i) => {
    if (!isObj(v) || !Array.isArray(v.steps)) return;
    const id = isStr(v.id) ? v.id : String(i);
    for (const st of v.steps) {
      if (!isObj(st) || (st.do !== "click" && st.do !== "clickFirst") || !isObj(st.target)) continue;
      const name = [st.target.name, st.target.text, st.target.label, st.target.hasText].find(isStr);
      // 0.3.0: 数えるのは、押してよいボタン（app.allowConfirm）を押す動画（旧=確定らしい語の一覧に当たるボタン）
      if (!name || !isAllowedConfirm(sc, name)) continue;
      hits.push({ id, name });
      break;
    }
  });
  if (hits.length >= 2 && pressModeOf(sc) !== "all") {
    out.push({
      where: "videos",
      message: `押してよいボタン（app.allowConfirm）を押す動画が ${hits.length} 本あります（${hits.map((h) => `${h.id}「${h.name}」`).join("・")}）。中心の流れだけ押す（app.press が main）ときは、作るデータは動画全体で 1 件（撮影の 1 件と合わせて最大 2 件）にする決まりです。押すのは 1 本だけにして、ほかの動画では押さずに point で指してください`,
    });
  }
  // 0.3.0→0.3.2: 動画は、その章の 1 枚目のカットの最初の goto と同じ画面から始める。
  // 0.3.2: 旧=役のログインの最初の画面から始まれば、章の 1 枚目と違っても注意しなかった（予行で、章の画像はトップから、
  // 動画はログインの画面から始まった）。いまは、ログインの最初の画面から始めてよいのは、ログインの後に着く画面
  //（役の login の最後の waitFor の path）が章の 1 枚目と同じとき（章がログインの後の画面から始まるとき）だけ。
  const chapters = isObj(sc.guide) && Array.isArray(sc.guide.chapters) ? sc.guide.chapters : [];
  const firstGoto = (steps) => (Array.isArray(steps) ? steps.find((st) => isObj(st) && st.do === "goto" && isStr(st.path)) : undefined)?.path ?? null;
  // 見るのは章を持つ videos だけ（1 本の video は章を持たない。0.3.0 と同じ。読み込んだ台本では video も videos[0] に入るが chapter が無い）
  for (const [i, v] of sc.videos.entries()) {
    const chapter = isObj(v) ? v.chapter : null;
    const where = `videos[${isObj(v) && isStr(v.id) ? v.id : i}].steps`;
    if (!isObj(v) || !Number.isInteger(chapter)) continue;
    const start = firstGoto(v.steps);
    const ch = chapters[chapter - 1];
    if (!start || /\{\{/.test(start) || !isObj(ch) || !Array.isArray(ch.cuts)) continue;
    const firstSlug = ch.cuts.find((s) => typeof s === "string");
    const cut = Array.isArray(sc.cuts) ? sc.cuts.find((c) => isObj(c) && c.slug === firstSlug) : undefined;
    const cutStart = cut ? firstGoto(cut.steps) : null;
    if (cutStart === null || /\{\{/.test(cutStart) || start === cutStart) continue;
    const role = isObj(sc.roles) ? sc.roles[v.role] : null;
    const login = isObj(role) && Array.isArray(role.login) ? role.login.filter(isObj) : [];
    // ほかの役のリンクから入る役（hrefFrom）は、動画の中でログインを見せられないので見ない
    if (login[0]?.do === "hrefFrom") continue;
    const loginStart = login[0]?.do === "goto" && isStr(login[0].path) ? login[0].path : null;
    const landing = [...login].reverse().find((st) => st.do === "waitFor" && isStr(st.path))?.path ?? null;
    if (start === loginStart && landing === cutStart) continue;
    const afterLogin = landing !== null && landing === cutStart && loginStart !== null;
    out.push({
      where,
      message:
        `動画の最初の画面 ${start} が、章 ${chapter} の 1 枚目のカットの最初の画面（${cutStart}）と違います。動画はその章の 1 枚目と同じ画面（${cutStart}）から始めてください` +
        (afterLogin
          ? `（その画面はログインの後に着く画面なので、役 ${v.role} のログインの最初の画面 ${loginStart} から始めて、ログインを見せてもかまいません）`
          : "（ログインの要る役でも、その画面から始めて、ログインの操作も動画の手順に入れる）"),
    });
  }
  // 0.3.3: 押した（click・clickFirst）あと、押して出てくる中身を示す手順（point・waitFor・waitText）が来る前に声（say）が続く。
  // record が画面に入れるのはその対象だけなので、対象が無いと、押した中身が画面の外のまま話すことがある
  // （一覧の下の行を押すと、上に出た詳細が写らないまま、その中身について話した）。
  // 押した手順の次から、対象の無い手順（sleep・話すだけ）を見ていく: その手順に声があれば注意。次の操作（goto・fill・scrollTo・
  // click・clickFirst）に来たら、その操作の声はその操作の説明なので数えない。ただし押した手順に声があり、操作までのあいだに
  // 対象の無い手順を挟んでいれば（押した中身を見せたまま話している）注意。デモのログインのボタンは見ない
  const loginNames = loginButtonNames(sc);
  /** @type {[any, string, string][]} */
  const vids = Object.prototype.propertyIsEnumerable.call(sc, "videos") || !isObj(sc.video)
    ? sc.videos.map((v, i) => [v, `videos[${isObj(v) && isStr(v.id) ? v.id : i}]`, isObj(v) && isStr(v.id) ? v.id : String(i)])
    : [[sc.video, "video", isStr(sc.video.slug) ? sc.video.slug : "video"]];
  for (const [v, w, id] of vids) {
    if (!isObj(v) || !Array.isArray(v.steps)) continue;
    v.steps.forEach((st, n) => {
      if (!isObj(st) || (st.do !== "click" && st.do !== "clickFirst")) return;
      const t = isObj(st.target) ? st.target : {};
      const name = [t.name, t.text, t.label].find(isStr);
      if (name && (isLoginButtonName(name) || loginNames.has(normalizeForMatch(name)))) return;
      const warn = () => out.push({ where: `${w}.steps[${n}]`, message: `動画 ${id} の steps[${n}] の click の後に、押して出てくる中身を point か waitFor で示してください` });
      const ownSay = isStr(st.say);
      let dwell = false;
      for (let j = n + 1; j < v.steps.length; j++) {
        const nx = v.steps[j];
        if (!isObj(nx)) continue;
        if (nx.do === "point" || nx.do === "waitText" || nx.do === "waitFor") return;
        if (["goto", "fill", "scrollTo", "click", "clickFirst"].includes(nx.do)) {
          if (ownSay && dwell) warn();
          return;
        }
        if (isStr(nx.say)) return warn();
        dwell = true;
      }
      if (ownSay && dwell) warn();
    });
  }
  // 0.3.5→0.3.6: 声の無い手順（say の無い goto・click・point・sleep など）が 2 つ以上続く。1 つずつは 1〜2 秒でも、続くと
  // 声の無い間が 3 秒を超える（0.3.4 の予行: 声の無い point が 2 つで 5.9 秒・0.3.5 の予行: 声の無い goto → 声の無い point で 3.9 秒）。
  // 0.3.5 は point が続くときだけ見ていた。数えないのは、最初の手順（無言の goto で始める決まり）と、待つだけの waitFor・waitText
  //（数えないが、続きは切らない）
  for (const [v, w, id] of vids) {
    if (!isObj(v) || !Array.isArray(v.steps)) continue;
    /** @type {number[]} */
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const kinds = run.map((k) => (isObj(v.steps[k]) && isStr(v.steps[k].do) ? v.steps[k].do : "sleep")).join("・");
        out.push({
          where: `${w}.steps[${run[0]}]`,
          message: `動画 ${id} の steps[${run[0]}]〜steps[${run[run.length - 1]}] は声の無い手順が ${run.length} つ続きます（${kinds}）。続くと声の無い間が 3 秒を超えます。続く手順の説明を 1 つの say にまとめるか、片方に say を付けてください（声の無い手順が 2 つ続かないように）`,
        });
      }
      run = [];
    };
    v.steps.forEach((st, n) => {
      if (!isObj(st) || isStr(st.say)) return flush();
      if (n === 0 || st.do === "waitFor" || st.do === "waitText") return;
      run.push(n);
    });
    flush();
  }
  return out;
}

/**
 * 動画の手順ごとの長さ（say は narration.json の sec・sleep は秒）
 * narration は { lines: [{ index, say, sec }] }（index は video.steps の番号）
 * @param {any} scenario
 * @param {{ lines?: { index: number, say: string, sec: number }[] }} [narration]
 * @returns {{ index: number, say: string | null, sec: number | null }[]}
 */
export function videoTimeline(scenario, narration) {
  const lines = narration?.lines ?? [];
  return (scenario?.video?.steps ?? []).map((st, index) => {
    if (typeof st.say === "string") {
      const l = lines.find((x) => x.index === index);
      return { index, say: st.say, sec: l && typeof l.sec === "number" ? l.sec : null };
    }
    const sec = typeof st.sleep === "number" ? st.sleep : st.do === "sleep" ? st.sec : null;
    return { index, say: null, sec };
  });
}

// ---------------------------------------------------------------- ブラウザ（対象の解決・待ち・手順）

/** @param {any} target */
export function describeTarget(target) {
  if (!isObj(target)) return "(対象なし)";
  if (target.hasText !== undefined) {
    const { hasText, ...rest } = target;
    return `${describeTarget(rest)}（「${hasText}」を含む）`;
  }
  if ("role" in target) return target.name ? `${target.role}「${target.name}」` : `${target.role}（名前の指定なし）`;
  if ("text" in target) return `文字「${target.text}」`;
  if ("placeholder" in target) return `入力欄「${target.placeholder}」`;
  if ("label" in target) return `ラベル「${target.label}」`;
  if ("css" in target) return `CSS ${target.css}`;
  return "(対象なし)";
}

/**
 * 対象 → Locator（待たない）。名前と文字は既定で完全一致（exact: false で部分一致）
 * @param {any} page
 * @param {any} target
 * @param {Record<string, unknown>} [vars]
 * @param {Date | number} [now]
 */
export function resolveTarget(page, target, vars = {}, now, opts = {}) {
  if (!isObj(target)) fail(EXIT.USAGE, "対象の指定が空です");
  const exact = target.exact !== false;
  const s = (v) => interpolate(String(v), vars, now);
  let loc;
  if ("role" in target) {
    const o = target.name !== undefined ? { name: s(target.name), exact } : {};
    loc = page.getByRole(target.role, opts.includeHidden ? { ...o, includeHidden: true } : o);
  } else if ("text" in target) loc = page.getByText(s(target.text), { exact });
  else if ("placeholder" in target) loc = page.getByPlaceholder(s(target.placeholder), { exact });
  else if ("label" in target) loc = page.getByLabel(s(target.label), { exact });
  else if ("css" in target) loc = page.locator(target.css);
  else fail(EXIT.USAGE, `対象の書き方が違います: ${JSON.stringify(target)}`);
  // hasText: その文字を中に含む要素だけに絞る（部分一致。例 予約番号を含む一覧の項目）
  return target.hasText !== undefined ? loc.filter({ hasText: s(target.hasText) }) : loc;
}

class RetrySignal extends Error {
  constructor() {
    super("retryOnText");
    this.name = "RetrySignal";
  }
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** @param {any} page @param {string | undefined} text */
async function textVisible(page, text) {
  if (!text) return false;
  try {
    return await page.getByText(text, { exact: false }).first().isVisible();
  } catch {
    return false;
  }
}

/**
 * 見えている 1 件を待って返す。0 件のまま時間切れ・2 件以上なら終了コード 3。
 * attached: true なら見えていなくてよい（hide で隠したリンクの href を取るとき）
 * onMany（0.2.3）: 渡すと、2 件以上のまま落ち着いたときに止めず、見えている最初の 1 件（並び順の先頭）を返し、
 * その前に onMany(件数) を呼ぶ（枠を付けるだけの marks 用。押す手順には渡さない＝押す対象は推測しない）
 * @param {any} page
 * @param {any} target
 * 0 件のまま時間切れの誤りには notFound: true が付く。messageMs・messageNote は誤りの文に出す秒と注記（読み込み直しの保険用）
 * @param {{ vars?: Record<string, unknown>, timeoutMs?: number, where?: string, watchText?: string, attached?: boolean, now?: Date | number, messageMs?: number, messageNote?: string, onMany?: (count: number) => void }} [opts]
 */
export async function waitVisibleOne(page, target, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? CONST.defaultTimeoutMs;
  const where = opts.where ? `${opts.where}: ` : "";
  const loc = resolveTarget(page, target, opts.vars, opts.now, { includeHidden: !!opts.attached });
  const deadline = Date.now() + timeoutMs;
  let manySeen = 0;
  for (;;) {
    if (await textVisible(page, opts.watchText)) throw new RetrySignal();
    let picked = [];
    try {
      const n = await loc.count();
      const all = [];
      for (let i = 0; i < Math.min(n, 50); i++) all.push(loc.nth(i));
      if (opts.attached) picked = all;
      else for (const l of all) if (await l.isVisible().catch(() => false)) picked.push(l);
    } catch {
      picked = [];
    }
    if (picked.length === 1 || (picked.length > 1 && target.first === true)) return picked[0];
    if (picked.length > 1) {
      manySeen++;
      if (manySeen >= 3 && typeof opts.onMany === "function") {
        opts.onMany(picked.length);
        return picked[0];
      }
      if (manySeen >= 3) fail(EXIT.FAIL, `${where}${describeTarget(target)} が ${picked.length} 件あり、どれか決められません`, "台本の対象をもっと絞るか、先頭でよければ \"first\": true を書いてください");
    } else manySeen = 0;
    if (Date.now() >= deadline) {
      // notFound: 0 件のまま時間切れ（2 件以上の誤りとは分ける。runSteps の読み込み直しの保険はこれだけを拾う）
      const e = new TorisetsuError(
        EXIT.FAIL,
        `${where}${describeTarget(target)} が ${Math.round((opts.messageMs ?? timeoutMs) / 1000)} 秒待っても見つかりません（${opts.messageNote ? `${opts.messageNote}・` : ""}画面: ${safePath(page)}）`,
        "台本の文言が画面と同じか確かめてください。混んでいるときは、少し待ってからもう一度",
      );
      e.notFound = true;
      throw e;
    }
    await sleepMs(CONST.pollMs);
  }
}

/** @param {any} page */
function safePath(page) {
  try {
    return new URL(page.url()).pathname;
  } catch {
    return "(不明)";
  }
}

/**
 * 名前の空白・改行を 1 つの空白にまとめる（0.3.4。探索の事実の名前と同じ形。shoot・record・explore の押す手順の名前はすべてこれを通す）。
 * 中が 2 行のリンク（「〇〇 様」の下に「予約済み」）の名前は innerText では改行を挟むので、nameMatches の「.」が改行に当たらず外れていた
 * @param {unknown} s
 */
export function collapseSpace(s) {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

/** @param {any} locator */
async function elementName(locator) {
  return collapseSpace(
    await locator.evaluate((e) => e.getAttribute("aria-label") || (e instanceof HTMLElement ? e.innerText : e.textContent) || e.getAttribute("value") || "").catch(() => ""),
  );
}

/**
 * 押す要素が実 DOM で a[href] の中にあれば、そのリンクの行き先（絶対 URL）。無ければ null（0.3.4。押すと画面を移るだけのリンク。
 * forbid.buttons は当てず、代わりに行き先を forbid.paths で確かめる）
 * @param {any} locator
 * @returns {Promise<string | null>}
 */
async function linkHrefOf(locator) {
  if (!locator || typeof locator.evaluate !== "function") return null;
  return locator
    .evaluate((e) => {
      const a = e.closest("a[href]");
      return a ? String(a.href) : null;
    })
    .catch(() => null);
}

/**
 * 押す要素が「画面を移るだけ・選ぶだけ」のものか（0.3.0。門を当てない）: 実 DOM で a[href] の中にある、
 * または role が tab・radio・option・combobox・treeitem・menuitemradio（選ぶだけ。書き込みは押したあとの見張りが見る）
 * @param {any} locator
 */
/** 選ぶだけの要素の role（押してもデータは書き換わらない。門を当てない。0.3.0） */
const PICK_ROLES = Object.freeze(["tab", "radio", "option", "combobox", "treeitem", "menuitemradio"]);

async function isNavOrPickElement(locator) {
  if (!locator || typeof locator.evaluate !== "function") return false;
  return locator
    .evaluate((e) => {
      if (e.closest("a[href]")) return true;
      const tag = e.tagName.toLowerCase();
      if (tag === "option" || tag === "select" || (tag === "input" && String(e.getAttribute("type") || "").toLowerCase() === "radio")) return true;
      const r = String(e.getAttribute("role") || "").trim().split(/\s+/)[0].toLowerCase();
      return PICK_ROLES.includes(r);
    })
    .catch(() => false);
}

/**
 * 押す前の確かめ: 押さないボタン（forbid.buttons）→ 門（0.3.0。データを書き換えるボタンの語に当たり app.allowConfirm に無い）。
 * 門は、ログインの手順（ctx.inLogin）・ログインのボタン・押してよいボタン・実 DOM のリンク（a[href]）と選ぶだけの要素には当てない
 * @param {any} scenario @param {string} name @param {string} where
 * @param {{ ctx?: any, locator?: any }} [opts]
 */
async function assertClickAllowed(scenario, name, where, opts = {}) {
  // 0.3.4: 実 DOM で a[href] の中の要素（画面を移るだけのリンク）には forbid.buttons を当てない（validate の role link と同じ）。
  // 代わりに、リンクの行き先が開かないページ（forbid.paths）なら押す前に止める
  const href = await linkHrefOf(opts.locator);
  if (href !== null) {
    let p = null;
    try {
      p = new URL(href).pathname;
    } catch {
      p = null;
    }
    if (p !== null) assertPathAllowed(scenario, p, where);
    // リンクでも、名前に壊す語（ログアウト・削除など）が入っていれば押す前に止める（validate と同じ）
    const w = linkNameForbiddenWord(name);
    if (w) {
      const e = new TorisetsuError(EXIT.FAIL, `${where}: ${linkForbidReason(w, name)}。押す前に止めました`, "台本のこの手順を消すか、押す対象を変えてください");
      e.forbid = true;
      throw e;
    }
  }
  const r = href !== null ? { blocked: false, reason: "" } : forbidCheck(scenario, { kind: "click", name });
  if (r.blocked) {
    const e = new TorisetsuError(EXIT.FAIL, `${where}: ${r.reason}。押す前に止めました`, "台本のこの手順を消すか、押す対象を変えてください");
    e.forbid = true;
    throw e;
  }
  if (opts.ctx?.inLogin) return;
  const word = gateWord(name);
  if (!word || isLoginPress(scenario, name) || isAllowedConfirm(scenario, name)) return;
  if (await isNavOrPickElement(opts.locator)) return;
  const e = new TorisetsuError(EXIT.FAIL, `${where}: ${gateMessage(name, word)}。押す前に止めました`, "台本のこの手順を、押さない形（marks の枠か point）に直してください");
  e.forbid = true;
  throw e;
}

/** 見るだけのページ（forbid.viewOnly）で押す・入れる前に止める @param {any} scenario @param {any} page @param {string} where */
function assertActAllowed(scenario, page, where) {
  const r = forbidCheck(scenario, { kind: "act", path: safePath(page) });
  if (r.blocked) {
    const e = new TorisetsuError(EXIT.FAIL, `${where}: ${r.reason}。押す前に止めました`, "台本のこの手順を消してください（そのページは開いて撮るだけにします）");
    e.forbid = true;
    throw e;
  }
}

/** @param {any} scenario @param {string} p @param {string} where */
export function assertPathAllowed(scenario, p, where) {
  const r = forbidCheck(scenario, { kind: "goto", path: p });
  if (r.blocked) {
    const e = new TorisetsuError(EXIT.FAIL, `${where}: ${r.reason}。止めました`, "台本の goto・押す対象を見直してください");
    e.forbid = true;
    throw e;
  }
}

/**
 * baseUrl と同じ場所（オリジン）の URL だけを許す。外なら終了コード 3（台本の無い explore も使う）
 * @param {string} baseUrl
 * @param {string} href 絶対 URL か、baseUrl からの相対
 * @param {string} where
 * @returns {URL}
 */
export function sameOriginHref(baseUrl, href, where) {
  const base = new URL(baseUrl);
  const u = new URL(href, base);
  if (u.origin !== base.origin) fail(EXIT.FAIL, `${where}: アプリの外（${u.origin}）へは行きません`);
  return u;
}

/** baseUrl と同じ場所の URL だけを許す */
function sameOriginUrl(scenario, href, where) {
  return sameOriginHref(scenario.app.baseUrl, href, where);
}

/** @param {any} locator */
async function boxOf(locator) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  return await locator.boundingBox();
}

/**
 * clickFirst の候補（条件に合うもの）を見つかるまで待つ。skip 件目（0 から）を返す
 * @returns {Promise<any>}
 */
async function waitCandidate(page, st, ctx, skip, where, watchText) {
  const vars = ctx.vars;
  const loc = resolveTarget(page, st.target, vars, ctx.now);
  const re = st.nameMatches ? new RegExp(st.nameMatches) : null;
  const gte = st.nameGte !== undefined ? Number(interpolate(String(st.nameGte), vars, ctx.now)) : null;
  const deadline = Date.now() + (ctx.timeoutMs ?? CONST.defaultTimeoutMs);
  for (;;) {
    if (await textVisible(page, watchText)) throw new RetrySignal();
    const ok = [];
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < Math.min(n, 200); i++) {
      const l = loc.nth(i);
      if (!(await l.isVisible().catch(() => false))) continue;
      if (st.enabled === true && !(await l.isEnabled().catch(() => false))) continue;
      const name = await elementName(l);
      if (re && !re.test(name)) continue;
      if (gte !== null) {
        const num = /\d+/.exec(name.normalize("NFKC"));
        if (!num || Number(num[0]) < gte) continue;
      }
      ok.push({ l, name });
    }
    if (ok.length > skip) return ok[skip];
    if (Date.now() >= deadline) {
      fail(EXIT.FAIL, `${where}: 条件に合う ${describeTarget(st.target)} が${skip ? ` ${skip + 1} 件目まで` : ""}見つかりません（画面: ${safePath(page)}）`, "条件（enabled・nameMatches・nameGte）が画面と合っているか確かめてください");
    }
    await sleepMs(CONST.pollMs);
  }
}

// ---------------------------------------------------------------- 押したあとの待ち（0.2.2）

/**
 * click・clickFirst で押したあと、画面が落ち着くまで待つ既定（shoot・record・ログインの手順。explore の --press は
 * 最低 1200・静か 800 を渡す）。minMs を短くしているのは、要求も画面の移動も出さない押す操作（日・コース・時間を選ぶ）が
 * 毎回 minMs＋quietMs を払うため（台本によっては 15 回ほど）。書き込み（GET 以外）の応答と、そのあとの画面の移動は
 * minMs と関係なく待つ（要求が出ている間・最後の要求の出入りから quietMs たつまでは戻らない）。上限 maxMs で、達しても止めずに戻る
 */
export const AFTER_CLICK_SETTLE = Object.freeze({ minMs: 300, quietMs: 500, maxMs: 10000 });

/** 書き込みに数えない要求の種類（ビーコン・つなぎっぱなしの接続） */
const NOT_WRITE_TYPES = new Set(["ping", "beacon", "websocket", "eventsource"]);
/** 出ている途中でも待たない要求の種類（つなぎっぱなし・動画や音声の読み込み） */
const LONG_LIVED_TYPES = new Set(["websocket", "eventsource", "media"]);
/** 書き込みに数えない計測・エラー報告の送り先（押したあとに勝手に出るもの。アプリのデータは変えない） */
const TELEMETRY_HOSTS = [/(^|\.)sentry\.io$/, /(^|\.)google-analytics\.com$/, /(^|\.)analytics\.google\.com$/, /(^|\.)googletagmanager\.com$/, /(^|\.)doubleclick\.net$/, /(^|\.)clarity\.ms$/, /(^|\.)posthog\.com$/, /(^|\.)vercel-insights\.com$/];
const TELEMETRY_PATHS = [/^\/_vercel\//, /^\/cdn-cgi\//];

/**
 * 押したあとに出た要求が「書き込み」（予約・送信などアプリのデータを変えるもの）か。
 * GET・HEAD・OPTIONS ではなく、ビーコン・つなぎっぱなしの接続ではなく、計測の送り先（Vercel の計測・Sentry・Google Analytics など）でもないもの。
 * 送り先は同じオリジンに限らない（画面から直接 Supabase などへ書くアプリもあるため）
 * @param {{ method: string, resourceType?: string, url: string }} r
 */
export function isWriteRequest(r) {
  const method = String(r.method || "").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return false;
  if (NOT_WRITE_TYPES.has(String(r.resourceType || ""))) return false;
  let u;
  try {
    u = new URL(r.url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  if (TELEMETRY_HOSTS.some((re) => re.test(u.hostname))) return false;
  if (TELEMETRY_PATHS.some((re) => re.test(u.pathname))) return false;
  return true;
}

/** @type {WeakMap<any, { log: any[], byReq: Map<any, any> }>} */
const trackers = new WeakMap();

/**
 * ページの要求を記録する（ページごとに 1 回だけ張る。押す前に呼ぶ）
 * @param {any} page
 */
function requestTracker(page) {
  let t = trackers.get(page);
  if (t) return t;
  const tr = { log: /** @type {any[]} */ ([]), byReq: new Map() };
  page.on("request", (req) => {
    let method = "";
    let resourceType = "";
    let url = "";
    try {
      method = req.method();
      resourceType = req.resourceType();
      url = req.url();
    } catch {
      // 読めなければ空のまま（書き込みに数えない）
    }
    const rec = { method, resourceType, url, startedAt: Date.now(), endedAt: null, status: null, failed: false };
    tr.byReq.set(req, rec);
    tr.log.push(rec);
    if (tr.log.length > 400) tr.log.splice(0, tr.log.length - 400);
  });
  page.on("response", (res) => {
    try {
      const rec = tr.byReq.get(res.request());
      if (rec) rec.status = res.status();
    } catch {
      // 応答が読めなくても待ちは続ける
    }
  });
  const done = (failed) => (req) => {
    const rec = tr.byReq.get(req);
    if (!rec) return;
    tr.byReq.delete(req);
    rec.endedAt = Date.now();
    rec.failed = failed;
  };
  page.on("requestfinished", done(false));
  page.on("requestfailed", done(true));
  trackers.set(page, tr);
  return tr;
}

/**
 * 押したあと、画面が落ち着くまで待つ（click・clickFirst のあとに runSteps が呼ぶ。explore の --press も同じものを使う）。
 * waitForLoadState("networkidle") は、読み込みが一度終わった画面ではすぐ戻るので使わない。
 * 戻る条件: 押してから minMs 以上たつ・押してから出た要求（つなぎっぱなしの接続を除く）が全部終わっている・
 * 画面（URL・題名・文字・読み込みの完了）と要求の出入りが quietMs のあいだ止まっている。上限 maxMs で、達しても止めずに戻る（timedOut: true）。
 * 書き込み（isWriteRequest）の応答が返るまでと、そのあとの画面の移動（URL の変化・次の画面の読み込み）も、この条件で待つ
 * @param {any} page
 * @param {{ since?: number, minMs?: number, quietMs?: number, maxMs?: number }} [opts] since は押す直前の時刻（ms）
 * @returns {Promise<{ ms: number, timedOut: boolean, writes: { method: string, host: string, path: string, status: number | null, done: boolean, failed: boolean }[] }>}
 */
export async function waitScreenQuiet(page, opts = {}) {
  const since = opts.since ?? Date.now();
  const minMs = opts.minMs ?? AFTER_CLICK_SETTLE.minMs;
  const quietMs = opts.quietMs ?? AFTER_CLICK_SETTLE.quietMs;
  const maxMs = opts.maxMs ?? AFTER_CLICK_SETTLE.maxMs;
  const tr = requestTracker(page);
  let last = null;
  let lastChange = Date.now();
  let timedOut = true;
  while (Date.now() - since < maxMs) {
    const sig = await page
      .evaluate(() => (document.readyState === "complete" ? `${location.href}|${document.title}|${document.body ? document.body.innerText : ""}` : null))
      .catch(() => null);
    const now = Date.now();
    const mine = tr.log.filter((r) => r.startedAt >= since);
    const busy = mine.some((r) => r.endedAt === null && !LONG_LIVED_TYPES.has(r.resourceType));
    const netAt = mine.reduce((a, r) => Math.max(a, r.endedAt ?? r.startedAt), 0);
    if (sig === null || sig !== last) {
      last = sig;
      lastChange = now;
    } else if (!busy && now - since >= minMs && now - Math.max(lastChange, netAt) >= quietMs) {
      timedOut = false;
      break;
    }
    await sleepMs(100);
  }
  const writes = tr.log
    .filter((r) => r.startedAt >= since && isWriteRequest(r))
    .map((r) => {
      let host = "";
      let p = "";
      try {
        const u = new URL(r.url);
        host = u.host;
        p = u.pathname; // クエリは出さない（合鍵などが入ることがある）
      } catch {
        // 読めなければ空
      }
      return { method: r.method, host, path: p, status: r.status, done: r.endedAt !== null, failed: r.failed };
    });
  return { ms: Date.now() - since, timedOut, writes };
}

/**
 * ログインのボタンの名前か（「ログイン」「login」「sign in」が入っているもの。空白・全角半角はそろえて比べる）。
 * explore の --login-button で押してよい名前の判定（explore からも export）と、確定の判定でログインを外すのに使う
 * @param {string} name
 */
export function isLoginButtonName(name) {
  const n = normalizeForMatch(name).toLowerCase();
  return n.includes("ログイン") || n.includes("login") || n.includes("signin");
}

/**
 * 押したのが中心の流れの確定か: 押して待つあいだに書き込み（isWriteRequest）が出て、ログインのボタンではないもの
 * （デモのログインも POST を出すので外す。録画は動画の手順の中でログインする）
 * @param {string} name 押したボタンの名前
 * @param {{ writes: any[] }} settled waitScreenQuiet の戻り値
 */
export function isConfirmPress(name, settled, scenario) {
  return settled.writes.length > 0 && !(scenario ? isLoginPress(scenario, name) : isLoginButtonName(name));
}

/**
 * 押したあとの待ちで書き込みが出たときの 1 行（shoot・record が出す。「確定を押しました」）
 * @param {string} where どこで押したか（例「06-reserved」）
 * @param {string} name 押したボタンの名前
 * @param {{ writes: { status: number | null, done: boolean, failed: boolean }[] }} settled waitScreenQuiet の戻り値
 * @param {number} [maxMs]
 */
export function confirmLine(where, name, settled, maxMs = AFTER_CLICK_SETTLE.maxMs) {
  const head = `確定を押しました: ${where} の「${name}」`;
  const ws = settled.writes;
  if (ws.some((w) => !w.done)) return `${head}（アプリの返事を ${Math.round(maxMs / 1000)} 秒待ちきれませんでした。データができたかは、画面で確かめてください）`;
  const bad = ws.find((w) => w.failed || w.status === null || w.status >= 400);
  if (bad) return `${head}（アプリの返事がエラー（${bad.failed || bad.status === null ? "応答なし" : bad.status}）でした。データはできていないかもしれません）`;
  return `${head}（アプリが受け付けました。データが 1 件できています）`;
}

/** 読み込み直しの保険: goto の直後の waitFor・waitText が見つからないまま、この時間（と待ちの上限の 1/3 の短いほう）たったら 1 回読み込み直す */
export const RELOAD_AFTER_MS = 15000;

/**
 * 手順を順に実行する。read の値は ctx.vars に入れて返す（session.json に書くかは呼び出し側）
 * - click・clickFirst のあとは waitScreenQuiet で画面が落ち着くまで待つ（ctx.settleAfterClick で待ち方を変える。false で待たない）。
 *   待ったあとに hooks.afterClick（押したボタンの名前と、待ちの結果＝書き込みの要求の一覧）を呼ぶ。
 *   0.3.7: 押す前の確かめ（forbid・門）を通ったあと、押す直前に hooks.beforeClick（押すボタンの名前）を呼ぶ（throw すれば押さない。
 *   shoot・record が前の回の確定の記録と照らす）
 * - goto の直後の waitFor（target）・waitText が見つからないまま RELOAD_AFTER_MS（と待ちの上限の 1/3 の短いほう）たったら、
 *   その goto の URL を 1 回だけ開き直して（GET）待ち直す。ctx.reloadOnWait: false で行わない（record は動画の途中で画面が消えるので行わない）
 * - 0.3.3: ctx.revealAfterClick が真（record だけ）なら、押した手順のあと最初の waitFor（target）・waitText の対象が画面の外のとき、
 *   画面に入れる（revealTarget）。撮影（shoot）は画像を全部撮り直して測るので渡さない
 * @param {any} page
 * @param {any[]} steps
 * @param {{ scenario: any, studio?: string, role?: string, vars?: Record<string, unknown>, where?: string, now?: Date | number,
 *   timeoutMs?: number, inLogin?: boolean, browser?: any, noWaitAfter?: boolean, revealAfterClick?: boolean,
 *   settleAfterClick?: false | { minMs?: number, quietMs?: number, maxMs?: number }, reloadOnWait?: boolean,
 *   hooks?: { onRetry?: (info: { index: number, attempt: number }) => Promise<void> | void, beforeAction?: (info: { step: any, index: number, locator: any, box: any }) => Promise<void> | void, afterScroll?: (info: { step: any, index: number, locator: any, visible?: boolean, why?: string | null }) => Promise<void> | void, afterStep?: (info: { step: any, index: number }) => Promise<void> | void,
 *     afterClick?: (info: { step: any, index: number, name: string, settled: { ms: number, timedOut: boolean, writes: any[] } }) => Promise<void> | void,
 *     beforeClick?: (info: { step: any, index: number, name: string }) => Promise<void> | void } }} ctx
 * @returns {Promise<Record<string, unknown>>}
 */
export async function runSteps(page, steps, ctx) {
  const sc = ctx.scenario;
  ctx.vars = ctx.vars ?? {};
  const base = ctx.where ?? "steps";
  /** @type {Record<number, number>} */
  const skips = {};
  let i = 0;
  /** @type {{ index: number, text: string } | null} */
  let watch = null;
  /** 直前の手順が goto なら、その URL（読み込み直しの保険が使う。それ以外は null） */
  let prevGoto = null;
  /** 0.3.3: 押した（click・clickFirst）あと、まだ対象のある手順に来ていないか（その間は sleep・話すだけ・waitFor(path) だけ） */
  let afterPress = false;
  while (i < steps.length) {
    const st = steps[i];
    const where = `${base}[${i}]`;
    try {
      const fromGoto = prevGoto;
      prevGoto = null;
      const fromClick = afterPress;
      if (st.do && st.do !== "sleep" && !(st.do === "waitFor" && !st.target)) afterPress = false;
      if (st.do) {
        const r = await runOne(page, st, i, where, ctx, skips[i] ?? 0, watch?.text, fromGoto, fromClick);
        if (st.do === "goto" && typeof r === "string") prevGoto = r;
      }
      if (st.do === "click" || st.do === "clickFirst") afterPress = true;
      if (st.do === "clickFirst" && st.retryOnText) watch = { index: i, text: interpolate(st.retryOnText, ctx.vars, ctx.now) };
      if (watch && watch.index !== i && (await textVisible(page, watch.text))) throw new RetrySignal();
      assertPathAllowed(sc, safePath(page), where);
      if (ctx.hooks?.afterStep) await ctx.hooks.afterStep({ step: st, index: i });
      i++;
    } catch (e) {
      if (!(e instanceof RetrySignal) || !watch) throw e;
      const k = watch.index;
      skips[k] = (skips[k] ?? 0) + 1;
      if (skips[k] > CONST.retryOnTextMax) fail(EXIT.FAIL, `${base}[${k}]: 「${watch.text}」が ${CONST.retryOnTextMax + 1} 回続けて出たので止めました`, "別の日・別の候補になるよう台本を見直してください");
      if (ctx.hooks?.onRetry) await ctx.hooks.onRetry({ index: k, attempt: skips[k] });
      // 0.3.0: 書き込みのあとは並びをやり直さない（やり直すと、同じ操作がもう 1 回行われる）
      if (ctx._confirmed) {
        fail(EXIT.FAIL, `${base}[${k}]: 書き込みのあとに「${watch.text}」が出ました。やり直すと同じ操作がもう 1 回行われるので、ここで止めました`, "書き込みのボタンを押すより前で、その言葉が出ない候補を選ぶように台本を直してください");
      }
      watch = null;
      prevGoto = null;
      afterPress = false;
      i = 0;
    }
  }
  return ctx.vars;
}

/**
 * 対象が画面からはみ出している、または中央に別の要素（固定のメニューなど）が重なっていたら、画面の縦の中央へスクロールする
 * @param {any} locator
 * @returns {Promise<boolean>} スクロールしたか
 */
export async function centerIfHidden(locator) {
  return locator
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const inView = r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (r.height > window.innerHeight) return false;
      if (inView && hit && (el === hit || el.contains(hit))) return false;
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      return true;
    })
    .catch(() => false);
}

/** scrollTo で対象の上に空ける余白（CSS px。0.3.1） */
export const SCROLL_TOP_MARGIN = 16;

/**
 * scrollTo（0.3.1）: 対象を画面の上に寄せる（見出しへ移ったとき、見出しから下の節が写るように。旧=中央寄せで、上半分に前の節が写った）。
 * 上に固定・sticky の帯（ヘッダーなど）が重なるときは、その帯の下まで戻す。ページの一番下でそれ以上進めないときは、進める所まで
 * @param {any} locator
 * @returns {Promise<boolean>} 動かせたか
 */
export async function alignTop(locator, margin = SCROLL_TOP_MARGIN) {
  return locator
    .evaluate((el, m) => {
      el.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" });
      const r = el.getBoundingClientRect();
      let cover = 0;
      for (const x of [r.left + 2, r.left + r.width / 2, r.right - 2]) {
        const hit = document.elementFromPoint(Math.min(Math.max(x, 0), window.innerWidth - 1), Math.max(r.top, 0) + 1);
        if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
        for (let a = hit; a && a !== document.body; a = a.parentElement) {
          const pos = getComputedStyle(a).position;
          if (pos === "fixed" || pos === "sticky") {
            cover = Math.max(cover, a.getBoundingClientRect().bottom - r.top);
            break;
          }
        }
      }
      window.scrollBy({ top: -(Math.max(0, cover) + m), left: 0, behavior: "instant" });
      return true;
    }, margin)
    .catch(() => false);
}

/**
 * 押した先の中身を画面に入れる（0.3.3。record だけ: ctx.revealAfterClick）。一覧の下のほうの行を押すと画面は下に寄ったままで、
 * 上に出る詳細の欄が画面の外のまま写った（画像は正しかった）。もう画面に入っていて重なりも無ければ動かさない。
 * 見出し（role heading）は上に寄せる（alignTop。固定の帯の下まで戻す）。ほかは画面の縦の中央へ（centerIfHidden）
 * @param {any} locator @param {any} target
 * @returns {Promise<boolean>} 動かしたか
 */
export async function revealTarget(locator, target) {
  const visible = await locator
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const inView = r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return inView && !!hit && (el === hit || el.contains(hit));
    })
    .catch(() => true);
  if (visible) return false;
  if (isObj(target) && target.role === "heading") return alignTop(locator);
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await centerIfHidden(locator);
  return true;
}

// ---------------------------------------------------------------- 本当に見えているか（0.3.5）

/**
 * 見えているとみなす、対象の見える部分の割合（0.3.5）。画面の中にある部分のうち、祖先の overflow（hidden・auto・scroll・clip）の
 * 見える範囲に入っている割合。これより小さければ「切れて見えない」（予行: 高さの決まったカードの中で、表の見出しが下の境目で
 * 切れているのに、その空白に枠が付いた）
 */
export const VISIBLE_RATIO_MIN = 0.8;
/** 固定の帯の分だけずらすときに、帯と対象のあいだに空ける余白（CSS px） */
export const BAND_MARGIN = 12;

/**
 * 対象が本当に見えているか（0.3.5。shoot の marks・record の point が枠を付ける前に確かめる）。
 * (1) 祖先の overflow の見える範囲と対象の矩形の重なり（画面の中の部分に対する割合）が VISIBLE_RATIO_MIN 以上か
 * (2) 見える部分の中央と 4 点（縦横 25%・75%）で elementFromPoint が対象自身かその子孫（か祖先）か。中央を含む 4 点以上が
 *     当たれば見えている。当たらない点の上に固定・sticky の帯があれば、その帯の高さ（上の帯は下端・下の帯は画面の下からの高さ）を返す
 * 位置が absolute の要素は、位置の基準の祖先まで、static の祖先の overflow では切られない。fixed の要素はそこから上の祖先では切られない
 * @param {any} locator
 * @returns {Promise<{ visible: boolean, reason: null | "clipped" | "covered" | "offscreen", ratio: number, scrollable: boolean, coverTop: number, coverBottom: number, other: boolean }>}
 */
export async function probeVisible(locator) {
  return locator
    .evaluate((el, min) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = (l, t, r, b) => ({ l, t, r, b });
      const inter = (a, b) => rect(Math.max(a.l, b.l), Math.max(a.t, b.t), Math.min(a.r, b.r), Math.min(a.b, b.b));
      const area = (x) => Math.max(0, x.r - x.l) * Math.max(0, x.b - x.t);
      const r = el.getBoundingClientRect();
      const base = inter(rect(r.left, r.top, r.right, r.bottom), rect(0, 0, vw, vh));
      const out = { visible: false, reason: "offscreen", ratio: 0, scrollable: false, coverTop: 0, coverBottom: 0, other: false };
      if (area(base) <= 0) return out;
      let vis = base;
      const own = getComputedStyle(el).position;
      let skipStatic = own === "absolute";
      if (own !== "fixed") {
        for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
          const cs = getComputedStyle(a);
          const positioned = cs.position !== "static" || cs.transform !== "none";
          if (skipStatic && !positioned) continue;
          skipStatic = cs.position === "absolute";
          const ox = cs.overflowX;
          const oy = cs.overflowY;
          if (ox !== "visible" || oy !== "visible") {
            const ar = a.getBoundingClientRect();
            const l = ar.left + a.clientLeft;
            const t = ar.top + a.clientTop;
            const clip = rect(ox !== "visible" ? l : -Infinity, oy !== "visible" ? t : -Infinity, ox !== "visible" ? l + a.clientWidth : Infinity, oy !== "visible" ? t + a.clientHeight : Infinity);
            const next = inter(vis, clip);
            if (area(next) < area(vis) - 0.5) {
              const canScroll = /auto|scroll|overlay/.test(`${ox} ${oy}`) && (a.scrollHeight > a.clientHeight + 1 || a.scrollWidth > a.clientWidth + 1);
              if (canScroll) out.scrollable = true;
            }
            vis = next;
          }
          if (cs.position === "fixed") break;
        }
      }
      out.ratio = Number((area(vis) / area(base)).toFixed(3));
      if (out.ratio < min) {
        out.reason = "clipped";
        return out;
      }
      const w = vis.r - vis.l;
      const h = vis.b - vis.t;
      const pts = [
        [vis.l + w / 2, vis.t + h / 2],
        [vis.l + w * 0.25, vis.t + h * 0.25],
        [vis.l + w * 0.75, vis.t + h * 0.25],
        [vis.l + w * 0.25, vis.t + h * 0.75],
        [vis.l + w * 0.75, vis.t + h * 0.75],
      ];
      let ok = 0;
      let centerOk = false;
      const isOwn = (x) => x === el || el.contains(x) || x.contains(el);
      // 透明な層（行全体をリンクにする覆い・opacity 0 の要素。背景も画像も自分の文字も無い）は見た目を隠さないので、一時的に
      // pointer-events: none にして下の要素を取り直す（6 層まで）。調べ終えたら元に戻す
      /** @type {[Element, string, string][]} */
      const peeled = [];
      const clear = (x) => {
        if (!(x instanceof HTMLElement) || /^(IMG|CANVAS|VIDEO|IFRAME|INPUT|TEXTAREA|SELECT|BUTTON|OBJECT|EMBED)$/.test(x.tagName)) return false;
        const cs = getComputedStyle(x);
        if (Number(cs.opacity) === 0) return true;
        if (cs.backgroundImage !== "none") return false;
        const m = /rgba?\(([^)]*)\)/.exec(cs.backgroundColor);
        const parts = m ? m[1].split(/[\s,/]+/).filter(Boolean) : [];
        const alpha = cs.backgroundColor === "transparent" ? 0 : parts.length >= 4 ? (parts[3].endsWith("%") ? parseFloat(parts[3]) / 100 : Number(parts[3])) : 1;
        if (alpha !== 0) return false;
        return !Array.from(x.childNodes).some((n) => n.nodeType === 3 && String(n.textContent).trim() !== "");
      };
      const hitAt = (x, y) => {
        let hit = document.elementFromPoint(x, y);
        for (let k = 0; k < 6 && hit && !isOwn(hit) && clear(hit); k++) {
          peeled.push([hit, hit.style.getPropertyValue("pointer-events"), hit.style.getPropertyPriority("pointer-events")]);
          hit.style.setProperty("pointer-events", "none", "important");
          hit = document.elementFromPoint(x, y);
        }
        return hit;
      };
      try {
        pts.forEach(([x, y], k) => {
          const hit = hitAt(Math.min(Math.max(x, 0), vw - 1), Math.min(Math.max(y, 0), vh - 1));
          if (hit && isOwn(hit)) {
            ok++;
            if (k === 0) centerOk = true;
            return;
          }
          let band = null;
          for (let a = hit; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
            const pos = getComputedStyle(a).position;
            if (pos === "fixed" || pos === "sticky") {
              band = a.getBoundingClientRect();
              break;
            }
          }
          if (!band) {
            out.other = true;
            return;
          }
          if (band.top <= r.top + r.height / 2) out.coverTop = Math.max(out.coverTop, Math.min(vh, band.bottom));
          else out.coverBottom = Math.max(out.coverBottom, Math.min(vh, vh - band.top));
        });
      } finally {
        for (const [x, v, pr] of peeled.reverse()) {
          if (v) x.style.setProperty("pointer-events", v, pr);
          else x.style.removeProperty("pointer-events");
        }
      }
      out.visible = centerOk && ok >= 4;
      out.reason = out.visible ? null : "covered";
      return out;
    }, VISIBLE_RATIO_MIN)
    .catch(() => ({ visible: false, reason: "offscreen", ratio: 0, scrollable: false, coverTop: 0, coverBottom: 0, other: false }));
}

/**
 * 見えない理由の文（0.3.5。「注意:」の行のかっこの中）
 * @param {{ reason: string | null, coverTop?: number, coverBottom?: number }} p
 */
export function invisibleReasonText(p) {
  if (p.reason === "clipped") return "高さや幅の決まった枠の中で切れています";
  if (p.reason === "covered") return (p.coverTop ?? 0) > 0 || (p.coverBottom ?? 0) > 0 ? "上か下に固定された帯（ヘッダーなど）に隠れています" : "ほかの要素が重なっています";
  return "画面の中に出せません";
}

/**
 * 祖先のスクロールできる枠（overflow が auto・scroll）の中で、対象が枠の見える範囲の中央へ来るよう、その枠の中だけを動かす（0.3.5。
 * ページ全体は動かさない。ほかの枠の位置を変えないため）。overflow が hidden の枠は使う人が動かせないので動かさない
 * @param {any} locator
 * @returns {Promise<boolean>} 動かしたか
 */
export async function scrollInnerToShow(locator) {
  return locator
    .evaluate((el) => {
      let moved = false;
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        const sy = /auto|scroll|overlay/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 1;
        const sx = /auto|scroll|overlay/.test(cs.overflowX) && a.scrollWidth > a.clientWidth + 1;
        if (!sy && !sx) continue;
        const r = el.getBoundingClientRect();
        const ar = a.getBoundingClientRect();
        const t = ar.top + a.clientTop;
        const l = ar.left + a.clientLeft;
        const inside = r.top >= t && r.bottom <= t + a.clientHeight && r.left >= l && r.right <= l + a.clientWidth;
        if (inside) continue;
        const beforeTop = a.scrollTop;
        const beforeLeft = a.scrollLeft;
        if (sy) a.scrollTop += r.top + r.height / 2 - (t + a.clientHeight / 2);
        if (sx) a.scrollLeft += r.left + r.width / 2 - (l + a.clientWidth / 2);
        if (a.scrollTop !== beforeTop || a.scrollLeft !== beforeLeft) moved = true;
      }
      return moved;
    })
    .catch(() => false);
}

/**
 * 対象を縦に dy（CSS px）動かす（0.3.5）。対象をのせて縦にスクロールできる一番近い祖先（アプリの中身の枠）があればそれを、
 * 無ければページを動かす。固定の帯の分だけずらすときに使う
 * @param {any} locator @param {number} dy 正なら下へスクロール（対象は画面の上へ動く）
 * @returns {Promise<boolean>} 動いたか
 */
export async function scrollNearestBy(locator, dy) {
  return locator
    .evaluate((el, d) => {
      for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
        const cs = getComputedStyle(a);
        if (/auto|scroll|overlay/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 1) {
          const before = a.scrollTop;
          a.scrollTop += d;
          if (a.scrollTop !== before) return true;
        }
      }
      const before = window.scrollY;
      window.scrollBy({ top: d, left: 0, behavior: "instant" });
      return window.scrollY !== before;
    }, dy)
    .catch(() => false);
}

/**
 * 縦の範囲 top〜bottom（画面の座標）を、上の帯（下端が coverTop）と下の帯（画面の下から coverBottom）のあいだに入れるための
 * スクロールの量（0.3.5。正なら下へスクロール）。入りきらなければ上を優先する（見出しの頭が帯に隠れないように）
 * @param {number} top @param {number} bottom @param {number} coverTop @param {number} coverBottom @param {number} vh
 */
export function bandShift(top, bottom, coverTop, coverBottom, vh) {
  const lo = coverTop > 0 ? coverTop + BAND_MARGIN : 0;
  const hi = coverBottom > 0 ? vh - coverBottom - BAND_MARGIN : vh;
  if (top < lo) return Math.round(top - lo);
  if (bottom > hi) return Math.round(Math.min(bottom - hi, top - lo));
  return 0;
}

/**
 * 1 つの対象を見える状態にする（0.3.5。point が枠を出す前）。見えていればそのまま。切れていれば祖先のスクロールできる枠の中を
 * 動かし、固定・sticky の帯に覆われていれば帯の高さ分ずらす。直したら確かめ直す（1 回ずつ）
 * @param {any} locator
 * @returns {Promise<Awaited<ReturnType<typeof probeVisible>>>}
 */
export async function ensureVisible(locator) {
  let p = await probeVisible(locator);
  if (p.visible) return p;
  if (p.scrollable && (await scrollInnerToShow(locator))) {
    p = await probeVisible(locator);
    if (p.visible) return p;
  }
  if (p.reason === "covered" && (p.coverTop > 0 || p.coverBottom > 0)) {
    const box = await locator.boundingBox().catch(() => null);
    const vh = await locator.evaluate(() => window.innerHeight).catch(() => 0);
    if (box && vh) {
      const dy = bandShift(box.y, box.y + box.height, p.coverTop, p.coverBottom, vh);
      if (dy !== 0 && (await scrollNearestBy(locator, dy))) p = await probeVisible(locator);
    }
  }
  return p;
}

/** 手順 1 つ。fromClick は、押した手順のあと（sleep・waitFor(path) を挟んでよい）初めての対象のある手順か（0.3.3） */
async function runOne(page, st, index, where, ctx, skip, watchText, fromGoto = null, fromClick = false) {
  const sc = ctx.scenario;
  const vars = ctx.vars;
  const opt = { vars, timeoutMs: ctx.timeoutMs, where, watchText, now: ctx.now };
  const hook = async (locator) => {
    if (ctx.hooks?.beforeAction) await ctx.hooks.beforeAction({ step: st, index, locator, box: await boxOf(locator) });
  };
  // 押したあと、画面が落ち着くまで待つ（書き込みの応答と、そのあとの画面の移動まで）。since は押す直前の時刻
  // 0.3.0: 書き込み（GET 以外の要求）が出たら ctx._confirmed を立てる（このあとの並びのやり直しをしない）。
  // ctx.enforceWrites（shoot・record だけが渡す）なら、押してよいボタン（app.allowConfirm）でもログインのボタンでもないのに
  // 書き込みが出たときに、hooks.afterClick（「確定を押しました」の行）を出してから止める（押してしまった 1 件は取り消せない）
  const afterClick = async (since, name) => {
    if (ctx.settleAfterClick === false) return;
    const settled = await waitScreenQuiet(page, { since, ...(ctx.settleAfterClick ?? {}) });
    const wrote = settled.writes.length > 0 && !ctx.inLogin && !isLoginPress(sc, name);
    if (wrote) ctx._confirmed = true;
    if (ctx.hooks?.afterClick) await ctx.hooks.afterClick({ step: st, index, name, settled });
    if (wrote && ctx.enforceWrites === true && !isAllowedConfirm(sc, name)) {
      const w0 = settled.writes[0];
      fail(
        EXIT.FAIL,
        `${where}: 宣言の無いボタン「${name}」を押したあとに書き込みの要求（${w0.method} ${w0.path}）が出たので、ここで止めました。データが 1 件できているかもしれません`,
        `台本のこの手順を押さない形（marks の枠か point）に直してください（作った本人が依頼文で押してよいと言ったボタンだけ、app.allowConfirm に「${name}」を足せます）`,
      );
    }
  };
  // goto の直後の waitFor（target）・waitText: 見つからないまま時間がたったら、その goto の URL を 1 回だけ開き直す（GET。押し直さない）
  const waitAfterGoto = async (target) => {
    const total = ctx.timeoutMs ?? CONST.defaultTimeoutMs;
    if (!fromGoto || ctx.reloadOnWait === false) return waitVisibleOne(page, target, opt);
    const first = Math.min(RELOAD_AFTER_MS, Math.floor(total / 3));
    try {
      return await waitVisibleOne(page, target, { ...opt, timeoutMs: first });
    } catch (e) {
      if (!(e instanceof TorisetsuError) || !e.notFound) throw e;
    }
    const u = sameOriginUrl(sc, fromGoto, where);
    assertPathAllowed(sc, u.pathname, where);
    await page.goto(u.href, { waitUntil: "load" });
    return waitVisibleOne(page, target, { ...opt, timeoutMs: Math.max(1000, total - first), messageMs: total, messageNote: `途中で ${u.pathname} を 1 回読み込み直しました` });
  };
  switch (st.do) {
    case "goto": {
      const u = sameOriginUrl(sc, interpolate(st.path, vars, ctx.now), where);
      assertPathAllowed(sc, u.pathname, where);
      await page.goto(u.href, { waitUntil: "load" });
      return u.href;
    }
    case "click": {
      const l = await waitVisibleOne(page, st.target, opt);
      assertActAllowed(sc, page, where);
      const name0 = await elementName(l);
      await assertClickAllowed(sc, name0, where, { ctx, locator: l });
      if (ctx.hooks?.beforeClick) await ctx.hooks.beforeClick({ step: st, index, name: name0 });
      await hook(l);
      // ctx.noWaitAfter: true のときは、押したあとの画面の移り変わりを待たない（次の waitFor で待つ。録画で手順の時間を
      // 押したあとの待ちで食わないため）。既定は待つ: 待たないと waitFor(path) が移る前の URL（例 /staff/pair は /staff で
      // 始まる）に当たって先へ進み、ログイン前の状態を保存してしまう（T-S2 で実測）。また録画の hide 検査（page.evaluate）が
      // 画面の移り変わりの最中に走ると「Execution context was destroyed」で止まるので、使う側がそれに耐えてから有効にする
      const name = await elementName(l);
      requestTracker(page);
      const since = Date.now();
      await l.click(ctx.noWaitAfter === true ? { noWaitAfter: true } : {});
      // 押したあとの待ち（0.2.2）: 書き込み（予約の確定など）の応答が返り、画面が移り終わるまで待つ。待たずに次の goto へ進むと、
      // 保存が終わる前の空の一覧が描かれる（確定のボタン → 履歴の画面で実測）
      await afterClick(since, name);
      return;
    }
    case "clickFirst": {
      const { l, name } = await waitCandidate(page, st, ctx, skip, where, watchText);
      assertActAllowed(sc, page, where);
      await assertClickAllowed(sc, name, where, { ctx, locator: l });
      if (ctx.hooks?.beforeClick) await ctx.hooks.beforeClick({ step: st, index, name });
      await hook(l);
      requestTracker(page);
      const since = Date.now();
      await l.click();
      if (st.var) vars[st.var] = name;
      await afterClick(since, name);
      return;
    }
    case "fill": {
      const l = await waitVisibleOne(page, st.target, opt);
      assertActAllowed(sc, page, where);
      await hook(l);
      await l.fill(interpolate(st.value, vars, ctx.now));
      return;
    }
    case "waitText": {
      const target = { text: st.text, exact: false, first: true };
      const l = await waitAfterGoto(target);
      if (fromClick && ctx.revealAfterClick === true && l) await revealTarget(l, target);
      return;
    }
    case "waitFor": {
      if (st.target) {
        const l = await waitAfterGoto(st.target);
        if (fromClick && ctx.revealAfterClick === true && l) await revealTarget(l, st.target);
        return;
      }
      const want = interpolate(st.path, vars, ctx.now);
      const deadline = Date.now() + (ctx.timeoutMs ?? CONST.defaultTimeoutMs);
      for (;;) {
        if (await textVisible(page, watchText)) throw new RetrySignal();
        assertPathAllowed(sc, safePath(page), where);
        if (safePath(page).startsWith(want)) return;
        if (Date.now() >= deadline) fail(EXIT.FAIL, `${where}: ${Math.round((ctx.timeoutMs ?? CONST.defaultTimeoutMs) / 1000)} 秒待っても ${want} に移りません（いまの画面: ${safePath(page)}）`, "前の手順で押すボタンが合っているか確かめてください");
        await sleepMs(CONST.pollMs);
      }
    }
    case "scrollTo":
    case "point": {
      // point（0.2.4）は scrollTo と同じく押さない。録画では、カーソルを対象へ動かして赤い枠を出す（波紋は出さない）
      const l = await waitVisibleOne(page, st.target, opt);
      if (st.do === "scrollTo") {
        // 0.3.1: scrollTo は対象を画面の上に寄せる（見出しへ移ると、その節が画面の上から写る）
        await alignTop(l);
      } else {
        await l.scrollIntoViewIfNeeded();
        // 画面の端からはみ出している・下に固定のメニューなどが重なっている（見えているはずの位置で隠れている）ときは、
        // 画面の縦の中央へ出す。もう見えていればそれ以上動かさない
        await centerIfHidden(l);
      }
      // 0.3.5: point は、対象が本当に見えているか（祖先の overflow で切れていない・固定の帯に覆われていない）を確かめ、
      // 見えていなければ中のスクロールの枠を動かす・帯の分ずらす。それでも見えなければ visible: false を渡す（record は枠を出さない）
      const seen = st.do === "point" ? await ensureVisible(l) : null;
      if (ctx.hooks?.afterScroll) {
        await ctx.hooks.afterScroll({ step: st, index, locator: l, visible: seen ? seen.visible : true, why: seen && !seen.visible ? invisibleReasonText(seen) : null });
      }
      return;
    }
    case "read": {
      const l = await waitVisibleOne(page, st.target, opt);
      let text = String(await l.innerText()).trim();
      if (st.pattern) {
        const m = new RegExp(st.pattern).exec(text);
        if (!m || m[1] === undefined) fail(EXIT.FAIL, `${where}: ${describeTarget(st.target)} の文字が pattern に合いません（${st.var} を読めません）`, "pattern を画面の文字に合わせてください");
        text = m[1].trim();
      }
      if (st.format === "ymd") {
        const v = toYmd(text, ctx.now);
        if (!v) fail(EXIT.FAIL, `${where}: 「${text}」を日付として読めません（${st.var}）`, "日付だけが入るように pattern を直してください");
        text = v;
      }
      vars[st.var] = text;
      return;
    }
    case "hrefFrom": {
      if (!ctx.inLogin) fail(EXIT.USAGE, `${where}: hrefFrom は login の中でだけ使えます`);
      if (!ctx.browser || !ctx.studio) fail(EXIT.USAGE, `${where}: hrefFrom にはブラウザと作業フォルダが要ります（openRole から呼んでください）`);
      const src = await openRole(st.role, { browser: ctx.browser, scenario: sc, studio: ctx.studio, now: ctx.now, loginRetryWaitMs: ctx.loginRetryWaitMs });
      let href;
      try {
        const u0 = sameOriginUrl(sc, interpolate(st.path, src.vars, ctx.now), where);
        assertPathAllowed(sc, u0.pathname, where);
        await src.page.goto(u0.href, { waitUntil: "load" });
        const l = await waitVisibleOne(src.page, st.target, { ...opt, vars: src.vars, attached: true });
        href = await l.getAttribute("href");
      } finally {
        await src.context.close().catch(() => {});
      }
      // href の値は秘密（合鍵など）。ログ・ファイル・メッセージに出さない
      if (!href) fail(EXIT.LOGIN, `${where}: ${describeTarget(st.target)} に href がありません`);
      const u = sameOriginUrl(sc, href, where);
      assertPathAllowed(sc, u.pathname, where);
      await page.goto(u.href, { waitUntil: "load" });
      return;
    }
    case "sleep":
      await page.waitForTimeout(st.sec * 1000);
      return;
    default:
      fail(EXIT.USAGE, `${where}: 知らない動詞 ${st.do}`);
  }
}

/**
 * 枠を付ける場所の矩形（全部スクロールしたあとで測り直す）
 * @param {any} page
 * @param {any[]} marks
 * @param {Record<string, unknown>} [vars]
 * 枠は押さないので、同じ名前の要素が 2 件以上見えていても止めず、見えている最初の 1 件に付ける（0.2.3）。
 * そのとき opts.onMany(j, 件数) を呼ぶ（shoot が「注意:」の行にする）
 * 0.3.1: opts.onMissing を渡すと、対象が見つからない枠（0 件のまま時間切れ・位置が取れない）で止めず、その枠を外して
 * onMissing(j, 誤り) を呼ぶ（枠は押さないので、外して撮る。shoot が「注意:」の行にする）。opts.skip の番号の枠は探さない
 * （1 回目に見つからなかった枠を、測り直しで待ち直さない）。2 件目からの枠は、待ちの上限を MARK_LATER_TIMEOUT_MS に縮める
 * （画面はもう出ているので、見つからない枠ごとに長く待たない）。戻り値の j は台本の marks の番号。番号の丸は、残った枠が
 * 1 つなら付けない（台本の n はそのまま。build も同じ数え方で説明を並べる）
 * @param {{ where?: string, timeoutMs?: number, now?: Date | number, onMany?: (index: number, count: number) => void,
 *   onMissing?: (index: number, error: TorisetsuError) => void, skip?: Set<number> }} [opts]
 * @returns {Promise<{ j: number, n: number | null, label: string, box: { x: number, y: number, width: number, height: number } }[]>}
 */
export async function markBoxes(page, marks = [], vars = {}, opts = {}) {
  const tolerant = typeof opts.onMissing === "function";
  const base = opts.timeoutMs ?? CONST.defaultTimeoutMs;
  /** @type {{ j: number, l: any }[]} */
  const locs = [];
  let tried = 0;
  for (let j = 0; j < marks.length; j++) {
    if (opts.skip?.has(j)) continue;
    const onMany = (count) => {
      if (typeof opts.onMany === "function") opts.onMany(j, count);
    };
    const timeoutMs = tolerant && tried > 0 ? Math.min(base, MARK_LATER_TIMEOUT_MS) : base;
    tried++;
    try {
      const l = await waitVisibleOne(page, marks[j].target, { vars, timeoutMs, where: `${opts.where ?? "marks"}[${j}]`, now: opts.now, onMany });
      await l.scrollIntoViewIfNeeded().catch(() => {});
      locs.push({ j, l });
    } catch (e) {
      if (!(tolerant && e instanceof TorisetsuError && e.notFound)) throw e;
      opts.onMissing(j, e);
    }
  }
  const found = [];
  for (const { j, l } of locs) {
    const box = await l.boundingBox();
    if (!box) {
      const e = new TorisetsuError(EXIT.FAIL, `${opts.where ?? "marks"}[${j}]: ${describeTarget(marks[j].target)} の位置が取れません`);
      if (!tolerant) throw e;
      opts.onMissing(j, e);
      continue;
    }
    found.push({ j, box, l });
  }
  const single = found.length === 1;
  // l（Locator）は shoot が見えているかを確かめるのに使う（0.3.5。記録の JSON には書かない）
  return found.map(({ j, box, l }) => ({ j, n: single ? null : marks[j].n, label: interpolate(marks[j].label, vars, opts.now), box, l }));
}

/** 枠の 2 件目からの待ちの上限（0.3.1。markBoxes の onMissing を渡したとき。ミリ秒） */
export const MARK_LATER_TIMEOUT_MS = 10000;

/** 外した枠の記録を置く work/ の下のフォルダ（0.3.1。shoot が書き、build が読む。公開しない） */
export const MARKS_DIR = "marks";

/**
 * 外した枠の記録を書く（0.3.1。shoot がカットを撮るたびに上書きする。外した枠が無いカットも書く:
 * --only で撮り直して枠が戻ったとき、前の記録が残らないように）
 * @param {string} studio @param {string} slug @param {number[]} dropped 台本の marks の番号（0 から）
 */
export function writeMarksRecord(studio, slug, dropped) {
  const dir = path.join(studioPaths(studio).work, MARKS_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${slug}.json`), JSON.stringify({ slug, dropped: [...dropped].sort((a, b) => a - b) }, null, 2) + "\n");
}

/**
 * 外した枠の記録を読む（0.3.1。build が使う）。記録の無いカット・読めない記録は外した枠なし
 * @param {string} studio @param {string} slug
 * @returns {Set<number>} 台本の marks の番号（0 から）
 */
export function readMarksRecord(studio, slug) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(studioPaths(studio).work, MARKS_DIR, `${slug}.json`), "utf8"));
    return new Set(Array.isArray(j?.dropped) ? j.dropped.filter((n) => Number.isInteger(n) && n >= 0) : []);
  } catch {
    return new Set();
  }
}

// ---------------------------------------------------------------- 確定を押した記録（0.3.7）

/**
 * 確定を押した記録を置く work/ の下のフォルダ（0.3.7。shoot・record が書き、次の回の shoot・record が読む。公開しない）。
 * 止まったあと依頼文を送り直すと、道具は最初から打ち直されることがある。前の回で押した確定（書き込みが出たボタン）を
 * もう一度押すと、同じデータ（予約など）がもう 1 件できる。それを押す前に止めるための記録。
 * ファイルは 1 カット（1 動画）に 1 つ: work/confirmed/<道具>-<slug>.json。消すのは使う人（作られたデータを消したあと）
 */
export const CONFIRMED_DIR = "confirmed";

/** @param {string} studio @param {"shoot" | "record"} tool @param {string} slug */
export function confirmRecordFile(studio, tool, slug) {
  return path.join(studioPaths(studio).work, CONFIRMED_DIR, `${tool}-${String(slug).replace(/[^A-Za-z0-9_-]/g, "_")}.json`);
}

/**
 * 確定を押した記録を読む（0.3.7）。無ければ null。読めない記録は、押したかどうか分からないので止める（終了コード 3）
 * @param {string} studio @param {"shoot" | "record"} tool @param {string} slug
 * @returns {{ tool: string, slug: string, role: string, presses: { button: string, at: string, line: string }[] } | null}
 */
export function readConfirmRecord(studio, tool, slug) {
  const file = confirmRecordFile(studio, tool, slug);
  if (!fs.existsSync(file)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!isObj(j) || !Array.isArray(j.presses) || !j.presses.every((x) => isObj(x) && isStr(x.button))) throw new Error("形が違います");
    return { tool: String(j.tool ?? tool), slug: String(j.slug ?? slug), role: String(j.role ?? ""), presses: j.presses.map((x) => ({ button: x.button, at: String(x.at ?? ""), line: String(x.line ?? "") })) };
  } catch (e) {
    fail(
      EXIT.FAIL,
      `確定を押した記録（${file}）が読めません（${e instanceof Error ? e.message.split("\n")[0] : String(e)}）。前の回にデータを作ったかが分からないので、押す前に止めました`,
      `アプリで前の回に作られたデータ（予約など）が残っていれば消してから、Finder／エクスプローラーで ${quotePath(file)} を削除して、同じ依頼文をもう一度送ってください`,
    );
  }
}

/**
 * 確定を押した記録に 1 件足す（0.3.7。押して書き込みが出た直後に、その場で書く。止まった回こそ記録が要るため）
 * @param {string} studio @param {"shoot" | "record"} tool
 * @param {{ slug: string, role: string, button: string, line: string, at?: Date }} press
 */
export function addConfirmRecord(studio, tool, press) {
  const file = confirmRecordFile(studio, tool, press.slug);
  let prev = null;
  try {
    prev = readConfirmRecord(studio, tool, press.slug);
  } catch {
    prev = null; // 読めない記録は書き直す（今の回で押した 1 件は確かにある）
  }
  const presses = [...(prev?.presses ?? []), { button: press.button, at: (press.at ?? new Date()).toISOString(), line: press.line }];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ tool, slug: press.slug, role: press.role, presses }, null, 2) + "\n");
  return file;
}

/**
 * 記録の中に、この名前のボタンを押した 1 件があるか（空白・括弧・全角半角はそろえて比べる）
 * @param {ReturnType<typeof readConfirmRecord>} record @param {string} name
 */
export function recordedPress(record, name) {
  if (!record) return null;
  const n = normalizeForMatch(name);
  return n === "" ? null : record.presses.find((x) => normalizeForMatch(x.button) === n) ?? null;
}

/**
 * 手順の並びに、記録のあるボタンを押す手順（click・clickFirst）があるか（ブラウザを開く前の確かめ。0.3.7）。
 * 対象の name・text・hasText が記録のボタンの名前と同じか、clickFirst の nameMatches に当たれば、押す手順とみなす。
 * 名前の無い対象（css など）はここでは分からないので、押す直前の確かめ（runSteps の hooks.beforeClick）に任せる
 * @param {any[]} steps @param {ReturnType<typeof readConfirmRecord>} record
 */
export function stepsPressRecorded(steps, record) {
  if (!record || !Array.isArray(steps)) return null;
  for (const st of steps) {
    if (!isObj(st) || (st.do !== "click" && st.do !== "clickFirst") || !isObj(st.target)) continue;
    for (const k of ["name", "text", "hasText"]) {
      if (isStr(st.target[k])) {
        const hit = recordedPress(record, st.target[k]);
        if (hit) return hit;
      }
    }
    if (st.do === "clickFirst" && isStr(st.nameMatches)) {
      let re = null;
      try {
        re = new RegExp(st.nameMatches);
      } catch {
        re = null;
      }
      const hit = re ? record.presses.find((x) => re.test(x.button)) : null;
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * 前の回の確定をもう一度押す前に止めるときの原因の 1 行（0.3.7。shoot・record が出す）
 * @param {string} where @param {{ button: string, at: string }} press
 */
export function confirmAgainMessage(where, press) {
  const t = Date.parse(press.at);
  const when = Number.isFinite(t) ? `（${new Date(t).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", hour12: false })} に押しました）` : "";
  return `${where}: 前の回で「${press.button}」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました${when}`;
}

/**
 * 画面が落ち着くのを待つ（Web フォント・読み込み済みの画像の decode・描画 2 コマ）。撮影・録画の直前に呼ぶ。
 * 遅延読み込みでまだ読まれていない画像（loading="lazy" かつ complete でない）は待たない
 * （decode() が画面に入るまで終わらず、永久に止まるため）。待ち全体にも上限（既定 CONST.settleMaxMs）を付け、
 * 上限に達したら止めずに戻る（戻り値 timedOut: true）。
 * @param {any} page
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{ timedOut: boolean, ms: number }>}
 */
export async function settle(page, opts = {}) {
  const cap = opts.timeoutMs ?? CONST.settleMaxMs;
  const t0 = Date.now();
  const work = page
    .evaluate(async (inner) => {
      const limit = (p) => Promise.race([p, new Promise((r) => setTimeout(r, inner))]);
      await limit(document.fonts ? document.fonts.ready : Promise.resolve());
      const imgs = Array.from(document.images).filter((img) => !(img.loading === "lazy" && !img.complete));
      await limit(Promise.all(imgs.map((img) => (img.decode ? img.decode().catch(() => {}) : Promise.resolve()))));
      await limit(new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))));
      return true;
    }, cap)
    .then(() => false)
    .catch(() => false);
  /** @type {any} */
  let timerId;
  const timer = new Promise((r) => {
    timerId = setTimeout(() => r(true), cap + 500);
  });
  const timedOut = await Promise.race([work, timer]);
  clearTimeout(timerId);
  return { timedOut: timedOut || Date.now() - t0 >= cap, ms: Date.now() - t0 };
}

// ---------------------------------------------------------------- 役ごとにブラウザを開く

/** @param {string} file @param {number} now */
function readFreshState(file, now) {
  if (!fs.existsSync(file)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    const t = Date.parse(j?.savedAt);
    if (!Number.isFinite(t) || !isObj(j?.storageState)) return null;
    if (now - t > CONST.stateMaxAgeHours * 60 * 60 * 1000 || t - now > 5 * 60 * 1000) return null;
    return j.storageState;
  } catch {
    return null;
  }
}

/**
 * 役を持たない素の context（explore 用）。state を読まない・書かない・login しない・session.json に触らない。
 * hide・route・routeWebSocket は呼び出し側が、ページを開く前に張る。context を作るのは lib だけ（openRole とここ）
 * @param {any} browser
 * @param {{ width: number, height: number, scale?: number }} vp
 * @param {{ serviceWorkers?: "allow" | "block", timeoutMs?: number }} [opts] serviceWorkers の既定は "block"
 * @returns {Promise<any>}
 */
export async function newPlainContext(browser, vp, opts = {}) {
  if (!vp || typeof vp.width !== "number" || typeof vp.height !== "number") fail(EXIT.TOOL, "画面の大きさ（width・height）が渡されていません");
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.scale ?? 1,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    serviceWorkers: opts.serviceWorkers ?? "block",
    // 0.3.9: ページのセキュリティ設定（CSP の style-src 'self' など）があっても、hide の <style> とカーテンが入るように。
    // 外すのはこの撮影用ブラウザの中だけ（アプリの守りは変わらない）。本当の守りは「練習・デモ用だけ」の決まりと許可ホスト
    bypassCSP: true,
  });
  context.setDefaultTimeout(opts.timeoutMs ?? CONST.defaultTimeoutMs);
  context.setDefaultNavigationTimeout(CONST.navTimeoutMs);
  return context;
}

/**
 * 役のブラウザを開く。context を作るのは lib だけ（ここと newPlainContext。shoot・record・explore は自分で作らない）。
 * fresh: false … 24 時間以内の state/<役>.json があれば読む。無ければ login → nameRead → 0o600 で保存 → session.json へ
 * fresh: true  … state を読まない・login も nameRead もしない・session.json に書かない（動画の手順がログインを撮る）
 * @param {string} roleName
 * @param {{ browser: any, scenario: any, studio: string, fresh?: boolean, recordVideo?: any, viewport?: string,
 *   initScripts?: (string | { fn: Function, arg?: unknown })[], now?: Date | number, loginRetryWaitMs?: number, timeoutMs?: number }} opts
 * @returns {Promise<{ context: any, page: any, vars: Record<string, unknown>, how: "state" | "login" | "none" }>}
 */
export async function openRole(roleName, opts) {
  const { browser, scenario, studio, fresh = false } = opts;
  const role = scenario?.roles?.[roleName];
  if (!role) fail(EXIT.USAGE, `役「${roleName}」が台本の roles にありません`);
  const vpName = opts.viewport ?? role.viewport;
  const vp = scenario.viewports?.[vpName] ?? DEFAULT_VIEWPORTS[vpName];
  if (!vp) fail(EXIT.USAGE, `画面の大きさ「${vpName}」が viewports にありません`);
  const paths = ensureStudioDirs(studio);
  const stateFile = path.join(paths.state, `${roleName}.json`);
  const now = nowMs(opts.now);
  const useState = !fresh && role.state !== false;
  const storageState = useState ? readFreshState(stateFile, now) : null;

  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.scale ?? 1,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    bypassCSP: true, // 0.3.9: newPlainContext と同じ（CSP があっても hide とカーテンが入るように）
    ...(storageState ? { storageState } : {}),
    ...(opts.recordVideo ? { recordVideo: opts.recordVideo } : {}),
  });
  try {
    context.setDefaultTimeout(opts.timeoutMs ?? CONST.defaultTimeoutMs);
    context.setDefaultNavigationTimeout(CONST.navTimeoutMs);
    await context.addInitScript(hideInitScript, { css: toHideCss(effectiveHide(scenario)), attr: HIDE_ATTR });
    for (const s of opts.initScripts ?? []) {
      if (typeof s === "string") await context.addInitScript(s);
      else await context.addInitScript(s.fn, s.arg);
    }
    const page = await context.newPage();
    const vars = { ...readSession(studio) };
    const stepCtx = {
      scenario,
      studio,
      role: roleName,
      vars,
      now: opts.now,
      inLogin: true,
      browser,
      timeoutMs: opts.timeoutMs,
      loginRetryWaitMs: opts.loginRetryWaitMs,
    };
    if (fresh) return { context, page, vars, how: "none" };

    const readName = async () => {
      if (!role.nameRead) return {};
      const before = { ...vars };
      await runSteps(page, role.nameRead, { ...stepCtx, inLogin: false, where: `roles.${roleName}.nameRead` });
      /** @type {Record<string, unknown>} */
      const patch = {};
      for (const [k, v] of Object.entries(vars)) if (before[k] !== v) patch[k] = v;
      if (typeof patch.customerName === "string") patch.baselineCustomerName = patch.customerName;
      return patch;
    };

    if (storageState) {
      if (role.nameRead && !vars.customerName) {
        const patch = await readName();
        if (Object.keys(patch).length) writeSession(studio, patch);
      }
      return { context, page, vars, how: "state" };
    }

    // ログイン（混んでいて失敗したときだけ、待って 1 回やり直す。押さないものに当たったときはやり直さない）
    const where = `roles.${roleName}.login`;
    try {
      await runSteps(page, role.login, { ...stepCtx, where });
    } catch (e) {
      if (!(e instanceof TorisetsuError) || e.forbid || e.code !== EXIT.FAIL) throw e;
      await sleepMs(opts.loginRetryWaitMs ?? CONST.loginRetryWaitMs);
      try {
        await runSteps(page, role.login, { ...stepCtx, where });
      } catch (e2) {
        if (e2 instanceof TorisetsuError && !e2.forbid && e2.code === EXIT.FAIL) {
          fail(EXIT.LOGIN, `役「${roleName}」でログインできません（2 回試しました）: ${e2.message}`, e2.hint ?? "少し待ってから、同じ依頼をもう一度送ってください");
        }
        throw e2;
      }
    }
    const patch = await readName();
    if (role.state !== false) writeSecretJson(stateFile, { savedAt: new Date(now).toISOString(), storageState: await context.storageState() });
    if (Object.keys(patch).length) writeSession(studio, patch);
    return { context, page, vars, how: "login" };
  } catch (e) {
    await context.close().catch(() => {});
    throw e;
  }
}

// ---------------------------------------------------------------- 直接起動（台本の検証だけ）

function isDirectRun() {
  try {
    if (!process.argv[1]) return false;
    const norm = (p) => {
      let r = path.resolve(p);
      try {
        r = fs.realpathSync.native(r);
      } catch {
        // 実体が読めなければそのまま比べる
      }
      return process.platform === "win32" ? r.toLowerCase() : r;
    };
    return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  main(async () => {
    const { opts, rest } = parseArgs(process.argv.slice(2));
    if (rest[0] !== "validate") fail(EXIT.USAGE, "使い方: node <torisetsu>/scripts/lib.mjs validate [--studio <作業フォルダ>] [--scenario <台本>]");
    const file = typeof opts.scenario === "string" ? path.resolve(opts.scenario) : studioPaths(studioDir(opts)).scenario;
    const sc = loadScenario(file);
    const vids = sc.videoMode === "multi" ? `${sc.videos.length} 本（${sc.videos.map((v) => `章 ${v.chapter} に ${v.slug}`).join("・")}）` : sc.video ? "あり" : "なし";
    console.log(`台本 OK: ${file}（カット ${sc.cuts.length} 枚・動画 ${vids}・役 ${Object.keys(sc.roles).filter((k) => k !== "_note").join("・")}）`);
    // 警告（NG ではない。終了コードは 0 のまま）
    // 台本の隣の work/explore/ に探索の結果があれば、同じ名前が 2 つ以上の対象を押す手順も警告する（0.2.3）
    const ac = allowedButtonNames(sc);
    const modeText = { none: "none（押さない）", main: "main（中心の流れだけ押す）", all: "all（テスト環境なので保存・追加なども押す）" }[pressModeOf(sc)];
    console.log(`押してよいボタン（app.allowConfirm）: ${ac.length ? ac.map((n) => `「${n}」`).join("・") : "なし（データを書き換えるボタンは 1 つも押しません）"}・押す・押さない: ${modeText}`);
    const studioOfFile = path.dirname(file);
    const warns = [...scenarioWarnings(sc, { exploreDups: exploreDups(studioOfFile), exploreControls: exploreControls(studioOfFile), exploreScreens: exploreScreens(studioOfFile) }), ...videoWarnings(sc), ...menuWarnings(sc, exploreMenus(studioOfFile))];
    for (const wn of warns) console.log(`注意: ${wn.where}: ${wn.message}`);
    if (warns.length) console.log(`注意 ${warns.length} 件（台本は通っています。直すかどうかは上の行を読んで決めてください）`);
    return EXIT.OK;
  });
}
