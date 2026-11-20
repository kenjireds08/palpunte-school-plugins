/**
 * Torisetsu の準備チェック。道具がそろっているかを表で出すだけで、何も入れない
 * （入れ方は「次にすること」の列に 1 行で出す）。
 *
 *   node <torisetsu>/scripts/check.mjs [--studio <作業フォルダの絶対パス>]
 *   （作業フォルダの既定は、開いているフォルダの下の torisetsu/。道具の置き場は lib の toolsDir）
 *
 * 出すもの:
 *   1. 表の前に「torisetsu の場所: <絶対パス>」（このファイルの 1 つ上のフォルダ。SKILL.md の <torisetsu> の実体）
 *   2. 4 列（道具／OK・NG／版／次にすること）× 6 行（Node・playwright・chromium・ffmpeg・声のアプリ・スキルの版）
 *   3. 表の後に「このあと Claude が使う道具:」の 1 行と、その下に 6 つの道具（explore・shoot・build・narrate・
 *      record・mux）を 1 行ずつ「node <絶対パス>」で。scripts/ にまだ無い道具は「準備中: <名前>」
 *      （受講生が打つものではない。依頼文・SKILL はこの見出しの下の行から道具の場所を読む）
 * 終了コード: NG が 1 つでもあれば 1（「準備中」は NG に数えない）。それ以外は 0。
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import {
  CONST,
  EXIT,
  NPM_INSTALL_LINE,
  TOOL_NAMES,
  TorisetsuError,
  WORK_DIR_NAME,
  chromiumInstallLine,
  ensureStudioDirs,
  isLegacyStudio,
  ffmpegPath,
  launchBrowser,
  main,
  parseArgs,
  quotePath,
  skillVersion,
  studioDir,
  studioPaths,
  toolsDir,
  voiceEngine,
} from "./lib.mjs";

/** このファイルのあるフォルダ（scripts/）と、その 1 つ上（<torisetsu>）。ホームフォルダからは組み立てない */
const HERE = fileURLToPath(new URL(".", import.meta.url));
const SCRIPTS = path.resolve(HERE);
const TORISETSU = path.dirname(SCRIPTS);
/** 表の後に印字する、このあと Claude が使う道具（lib の TOOL_NAMES の順。check 自身は除く） */
const NEXT_TOOLS = TOOL_NAMES.filter((n) => n !== "check");
const VOICE_TIMEOUT_MS = 5000;

/** @param {unknown} e */
const firstLine = (e) => (e instanceof Error ? e.message : String(e)).split("\n")[0];

/** @param {string} v @returns {number[]} */
const parseVersion = (v) => String(v).replace(/^v/, "").split(".").map((x) => Number.parseInt(x, 10) || 0);

/** a >= b（[major, minor, patch]） */
function versionGte(a, b) {
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}

/**
 * 声のエンジンは台本の video.voice.engine で選ぶ。台本が無い・読めない・engine が変なときは既定（VOICEVOX）
 * @param {string} studio
 */
function engineForStudio(studio) {
  const file = studioPaths(studio).scenario;
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    return voiceEngine(raw);
  } catch {
    return voiceEngine();
  }
}

/**
 * @typedef {{ tool: string, ok: boolean, version: string, next: string }} Row
 */

/** @returns {Row} */
function checkNode() {
  const v = process.versions.node;
  const ok = versionGte(parseVersion(v), [...CONST.nodeMin]);
  return {
    tool: "Node",
    ok,
    version: v,
    next: ok ? "—" : `Node ${CONST.nodeMin.join(".")} 以上を https://nodejs.org/ja から入れてください`,
  };
}

/** @param {string} studio @returns {Row} */
function checkPlaywrightPackage(studio) {
  let pkgFile;
  try {
    pkgFile = createRequire(path.join(toolsDir(studio), "package.json")).resolve("playwright/package.json");
  } catch {
    return { tool: "playwright", ok: false, version: "無し", next: NPM_INSTALL_LINE(toolsDir(studio)) };
  }
  let version = "不明";
  try {
    version = String(JSON.parse(fs.readFileSync(pkgFile, "utf8")).version ?? "不明");
  } catch {
    // 版が読めなければ「不明」のまま NG にする
  }
  const ok = version === CONST.playwrightVersion;
  return { tool: "playwright", ok, version, next: ok ? "—" : NPM_INSTALL_LINE(toolsDir(studio)) };
}

/** @param {string} studio @param {boolean} pwOk @returns {Promise<Row>} */
async function checkChromium(studio, pwOk) {
  if (!pwOk) return { tool: "chromium", ok: false, version: "—", next: "先に playwright を入れてください（上の行）" };
  try {
    const { browser } = await launchBrowser(studio);
    const version = String(browser.version());
    await browser.close();
    return { tool: "chromium", ok: true, version, next: "—" };
  } catch (e) {
    const next = e instanceof TorisetsuError && e.hint ? e.hint : chromiumInstallLine(studio);
    return { tool: "chromium", ok: false, version: "起動できません", next };
  }
}

/** @param {string} studio @returns {Row} */
function checkFfmpeg(studio) {
  let bin;
  try {
    bin = ffmpegPath(studio);
  } catch (e) {
    return { tool: "ffmpeg", ok: false, version: "無し", next: e instanceof TorisetsuError && e.hint ? e.hint : NPM_INSTALL_LINE(toolsDir(studio, "ffmpeg-static")) };
  }
  try {
    const out = execFileSync(bin, ["-version"], { encoding: "utf8", timeout: 20000, shell: false, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const m = /ffmpeg version (\S+)/.exec(out);
    return { tool: "ffmpeg", ok: true, version: m ? m[1] : "不明", next: "—" };
  } catch (e) {
    return {
      tool: "ffmpeg",
      ok: false,
      version: "動きません",
      next: `ffmpeg-static が動きません（${firstLine(e)}）。警告の画面が出たら外さずに講師へ伝えてください`,
    };
  }
}

/** @param {string} studio @returns {Promise<Row>} */
async function checkVoice(studio) {
  const engine = engineForStudio(studio);
  const tool = engine.engineName;
  try {
    const res = await fetch(`${engine.baseUrl}/version`, { signal: AbortSignal.timeout(VOICE_TIMEOUT_MS) });
    if (!res.ok) return { tool, ok: false, version: `応答 ${res.status}`, next: engine.startHint };
    const text = (await res.text()).trim().replace(/^"|"$/g, "");
    return { tool, ok: true, version: text || "不明", next: "—" };
  } catch {
    return { tool, ok: false, version: "応答なし", next: engine.startHint };
  }
}

/** @returns {Row} */
function checkSkillVersion() {
  const v = skillVersion();
  return v
    ? { tool: "スキルの版", ok: true, version: v, next: "—" }
    : { tool: "スキルの版", ok: false, version: "無し", next: `${path.join(TORISETSU, "VERSION")} がありません。スキルの zip を入れ直してください` };
}

/** 表の 1 行（| で区切る。中身の | は全角にする） */
const cell = (s) => String(s).replace(/\|/g, "｜").replace(/\r?\n/g, " ");

main(async () => {
  const { opts } = parseArgs(process.argv.slice(2));
  const studio = studioDir(opts);

  console.log(`torisetsu の場所: ${TORISETSU}`);
  // 0.3.0: 作業フォルダは、開いているフォルダの下の torisetsu/（無ければ作る）。0.2.x の guide-studio を開いているときはそのフォルダ
  const hadStudio = fs.existsSync(studio);
  ensureStudioDirs(studio);
  const legacy = isLegacyStudio(studio) && path.basename(studio) !== WORK_DIR_NAME;
  console.log(`作業フォルダ: ${studio}${hadStudio ? "" : "（作りました）"}（scenario.json・state・work・output・single をここに置く${legacy ? "。前の版の作業フォルダをそのまま使っています" : ""}）`);
  const tools = toolsDir(studio);
  console.log(`道具の置き場: ${tools}（playwright と ffmpeg-static。案件ごとには入れない${fs.existsSync(path.join(tools, "package.json")) ? "" : `。まだ無いので、入れる前に ${path.join(tools, "package.json")} を作る`}）`);
  console.log("");

  const node = checkNode();
  const pw = checkPlaywrightPackage(studio);
  const chromium = await checkChromium(studio, pw.ok);
  const ffmpeg = checkFfmpeg(studio);
  const voice = await checkVoice(studio);
  const skill = checkSkillVersion();
  const rows = [node, pw, chromium, ffmpeg, voice, skill];

  console.log("| 道具 | OK・NG | 版 | 次にすること |");
  console.log("|---|---|---|---|");
  for (const r of rows) console.log(`| ${cell(r.tool)} | ${r.ok ? "OK" : "NG"} | ${cell(r.version)} | ${cell(r.next)} |`);
  console.log("");

  console.log("このあと Claude が使う道具:");
  for (const name of NEXT_TOOLS) {
    const file = path.join(SCRIPTS, `${name}.mjs`);
    console.log(fs.existsSync(file) ? `node ${quotePath(file)}` : `準備中: ${name}`);
  }

  const ng = rows.filter((r) => !r.ok).length;
  console.log("");
  console.log(ng ? `NG が ${ng} つあります。表の「次にすること」を済ませてから、もう一度この点検を打ってください。` : "すべて OK です。");
  return ng ? EXIT.USAGE : EXIT.OK;
});
