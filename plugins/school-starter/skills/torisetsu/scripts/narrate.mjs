#!/usr/bin/env node
/**
 * 動画の原稿（台本の video.steps[].say）を、声のアプリ（VOICEVOX か AivisSpeech）で読み上げて wav にする。
 *
 *   node <torisetsu>/scripts/narrate.mjs [--studio <作業フォルダ>] [--only <動画の id>]
 *   node <torisetsu>/scripts/narrate.mjs --list-voices [--studio <作業フォルダ>]   … 使えるキャラ名／スタイル名の一覧
 *
 * 声は台本の video.voice（character＋style）を、起動中の声のアプリの /speakers から**完全一致**で引く。
 * 見つからなければ一覧を出して終了コード 1（ほかの声に置き換えない）。エンジンの場所・名前は lib の ENGINES だけを見る。
 *
 * 章ごとの動画（台本の videos。0.2.4）は 1 本ずつ作る（--only <id> でその 1 本だけ）。声は動画ごとの voice。
 * 作業ファイルの名前は lib の videoFiles（videos のときは work/<id>.narration.json・work/<id>.credit.json・work/tts/<id>/NN.wav）。
 *
 * 書き出すもの（作業フォルダの work/。video 1 本のとき）:
 *   tts/NN.wav      … 1 文ずつの声（24kHz・モノラル・16bit。NN は文の通し番号 01 から）
 *   <slug>.wav      … 動画の長さどおりの声（文は「長さ＋0.6 秒を 0.1 秒切り上げ」まで無音で埋め、sleep の手順は無音）
 *   narration.json  … { voice, lines: [{ index, say, sec, wav }], totalSec }（record・mux が読む）
 *   credit.json     … { credit: "VOICEVOX:<キャラ名>" }（build がフッターに、mux が動画の最後に入れる）
 *
 * 読み上げの表記: 手順に sayReading（読み上げ用の別表記）があればそれを声のアプリに送る。
 * 無ければ say に「よく読み違える語の置き換え表」（READING_FIXES）を当てて送り、置き換えたら 1 行出す。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  CONST,
  EXIT,
  TorisetsuError,
  fail,
  main,
  parseArgs,
  studioDir,
  ensureStudioDirs,
  loadScenario,
  voiceEngine,
  creditFor,
  videoTimeline,
  ffmpegPath,
  selectVideos,
  videoFiles,
} from "./lib.mjs";

/** よく読み違える語 → 読み（左から順に当てる。長い語を先に置く） */
export const READING_FIXES = Object.freeze([
  ["一番上", "いちばんうえ"],
  ["一番下", "いちばんした"],
  ["右上", "みぎうえ"],
  ["左上", "ひだりうえ"],
  ["右下", "みぎした"],
  ["左下", "ひだりした"],
  ["押下", "おうか"],
  // 0.4.0 H: 美容室・予約の画面でよく読み違える語（「施術」を「しじつ」、「行を押す」を「くだりをおす」と読んだ）。
  // 「行」1 文字は置き換えない（旅行・銀行・行います・実行を壊す）。漢字が前に付かない「行を押す・クリック・タップ・選ぶ」と「各行」だけ
  ["施術", "せじゅつ"],
  ["予約枠", "よやくわく"],
  ["各行", "かくぎょう"],
  [/(?<![㐀-鿿々])行を(?=押|クリック|タップ|選)/gu, "ぎょうを"],
]);

/**
 * 声のアプリに送る文と、当てた置き換え。台本の app.readings（0.4.0 H）の語を先に当て、そのあと置き換え表を当てる
 * @param {{ say: string, sayReading?: string }} step
 * @param {Record<string, string>} [extra] 台本の app.readings（語 → 読み）
 * @returns {{ text: string, how: "reading" | "fixed" | "as-is", fixes: [string, string][] }}
 */
export function readingFor(step, extra) {
  if (typeof step.sayReading === "string" && step.sayReading.trim() !== "") return { text: step.sayReading, how: "reading", fixes: [] };
  let text = step.say;
  /** @type {[string, string][]} */
  const fixes = [];
  const own = extra && typeof extra === "object" ? Object.entries(extra).filter(([k, v]) => typeof k === "string" && k && typeof v === "string" && v) : [];
  own.sort((a, b) => b[0].length - a[0].length);
  for (const [from, to] of [...own, ...READING_FIXES]) {
    if (from instanceof RegExp) {
      const hit = text.match(from);
      if (hit) {
        text = text.replace(from, to);
        fixes.push([hit[0], to]);
      }
    } else if (text.includes(from)) {
      text = text.split(from).join(to);
      fixes.push([from, to]);
    }
  }
  return { text, how: fixes.length ? "fixed" : "as-is", fixes };
}

/** 0.1 秒単位で切り上げ（浮動小数の誤差で 1 つ上に上がらないよう 6 桁で丸めてから） */
export function ceilToTenth(sec) {
  return Math.ceil(Number((sec * 10).toFixed(6))) / 10;
}

// ---------------------------------------------------------------- wav（RIFF）の読み書き

/**
 * RIFF の wav を読む（fmt と data のチャンクを探す。並び順・余分なチャンクがあってもよい）
 * @param {Buffer} buf
 * @returns {{ format: number, channels: number, sampleRate: number, bits: number, data: Buffer }}
 */
export function parseWav(buf) {
  if (buf.length < 12 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("wav（RIFF）ではありません");
  }
  let off = 12;
  let fmt = null;
  let data = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString("ascii", off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === "fmt ") {
      fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    } else if (id === "data") {
      data = buf.subarray(body, Math.min(buf.length, body + size));
    }
    off = body + size + (size % 2);
  }
  if (!fmt || !data) throw new Error("wav に fmt か data がありません");
  return { ...fmt, data };
}

/**
 * s16le の PCM を wav にする
 * @param {Buffer} pcm
 * @param {number} sampleRate
 * @param {number} channels
 */
export function buildWav(pcm, sampleRate = CONST.ttsSampleRate, channels = 1) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0, "ascii");
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write("WAVE", 8, "ascii");
  h.write("fmt ", 12, "ascii");
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36, "ascii");
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** 24kHz・モノラル・16bit の PCM の秒数 */
const pcmSec = (pcm) => pcm.length / (CONST.ttsSampleRate * 2);
const isTarget = (w) => w.format === 1 && w.channels === 1 && w.sampleRate === CONST.ttsSampleRate && w.bits === 16;

/**
 * 声のアプリが返した wav を 24kHz・モノラル・16bit の PCM にそろえる。
 * 形が合っていれば Node だけで済ませ、違うときだけ ffmpeg-static で変換する
 * @param {Buffer} raw
 * @param {string} studio
 * @param {string} tmpFile 変換に使う一時ファイル（work/ の中）
 */
function toTargetPcm(raw, studio, tmpFile) {
  const w = parseWav(raw);
  if (isTarget(w)) return w.data;
  const ff = ffmpegPath(studio);
  fs.writeFileSync(tmpFile, raw);
  try {
    const out = execFileSync(ff, ["-v", "error", "-i", tmpFile, "-f", "s16le", "-ar", String(CONST.ttsSampleRate), "-ac", "1", "-"], { maxBuffer: 512 * 1024 * 1024 });
    return Buffer.from(out);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

// ---------------------------------------------------------------- 声のアプリ

/**
 * @param {ReturnType<typeof voiceEngine>} engine
 * @param {string} p
 * @param {RequestInit & { timeoutMs?: number }} [init]
 */
async function call(engine, p, init = {}) {
  const { timeoutMs = 30000, ...rest } = init;
  let res;
  try {
    res = await fetch(`${engine.baseUrl}${p}`, { ...rest, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    fail(EXIT.TOOL, `${engine.engineName} に繋がりません（${engine.baseUrl}）: ${e instanceof Error ? e.message : String(e)}`, engine.startHint);
  }
  if (!res.ok) fail(EXIT.FAIL, `${engine.engineName} の ${p.split("?")[0]} が失敗しました（HTTP ${res.status}）`, `${engine.engineName} を再起動してから、同じ依頼文をもう一度送ってください`);
  return res;
}

/** 喋るスタイル（歌のスタイルは除く） */
const talkStyles = (sp) => (Array.isArray(sp?.styles) ? sp.styles.filter((s) => s && (s.type === undefined || s.type === "talk")) : []);

/**
 * 「キャラ名／スタイル名」の一覧（1 行 1 キャラ）
 * @param {any[]} speakers
 */
export function voiceList(speakers) {
  return speakers
    .filter((sp) => talkStyles(sp).length)
    .map((sp) => `  ${sp.name}／${talkStyles(sp).map((s) => s.name).join("・")}`);
}

/**
 * キャラ名＋スタイル名の完全一致で style id を引く。無ければ一覧つきで終了コード 1
 * @param {any[]} speakers
 * @param {{ character: string, style: string }} voice
 * @param {string} engineName
 */
export function pickVoice(speakers, voice, engineName) {
  const sp = speakers.find((s) => s?.name === voice.character);
  const list = voiceList(speakers);
  const tail = `\n${engineName} で使える声（キャラ名／スタイル名）:\n${list.join("\n")}`;
  if (!sp) {
    fail(EXIT.USAGE, `台本の声「${voice.character}」が ${engineName} にありません（ほかの声には置き換えません）${tail}`, "台本の video.voice.character を上の一覧のキャラ名どおりに直してください");
  }
  const st = talkStyles(sp).find((s) => s.name === voice.style);
  if (!st) {
    fail(
      EXIT.USAGE,
      `「${voice.character}」にスタイル「${voice.style}」がありません（ほかのスタイルには置き換えません）。${voice.character} のスタイル: ${talkStyles(sp).map((s) => s.name).join("・")}${tail}`,
      "台本の video.voice.style を上の一覧のスタイル名どおりに直してください",
    );
  }
  return { speaker: sp, styleId: st.id };
}

/**
 * キャラの利用規約の URL（speaker_info の policy の最初の URL。無ければエンジンの既定の URL）
 * @param {ReturnType<typeof voiceEngine>} engine
 * @param {any} speaker
 */
async function policyUrlOf(engine, speaker) {
  try {
    const res = await fetch(`${engine.baseUrl}/speaker_info?speaker_uuid=${encodeURIComponent(speaker.speaker_uuid ?? "")}`, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const info = await res.json();
      const m = /https?:\/\/[^\s)\]>"'」』、。]+/.exec(String(info?.policy ?? ""));
      if (m) return m[0];
    }
  } catch {
    // 規約の文が取れなくても合成は進める（既定の URL を案内する）
  }
  return engine.policyUrl;
}

// ---------------------------------------------------------------- 本体

/** @param {string[]} argv */
export async function narrate(argv) {
  const { opts } = parseArgs(argv);
  const studio = studioDir(opts);
  const scenario = loadScenario(studio);
  if (!scenario.videos.length) fail(EXIT.USAGE, "台本に video がありません（動画を作らない台本です）", "動画を作るときは台本に video を書いてください（references/scenario.md の 9 章）");
  const videos = selectVideos(scenario, opts.only);
  ensureStudioDirs(studio);

  if (opts["list-voices"]) {
    const engine = voiceEngine({ video: videos[0] });
    await call(engine, "/version", { timeoutMs: 5000 });
    const speakers = await (await call(engine, "/speakers")).json();
    if (!Array.isArray(speakers)) fail(EXIT.FAIL, `${engine.engineName} の /speakers の形が想定と違います`);
    console.log(`${engine.engineName} で使える声（キャラ名／スタイル名）:`);
    for (const l of voiceList(speakers)) console.log(l);
    return EXIT.OK;
  }

  const multi = scenario.videoMode === "multi";
  // 0.4.0 H: --check-readings は声を作らず、声のアプリの読み（audio_query の kana）を文ごとに出すだけ（ファイルは書かない）
  if (opts["check-readings"]) {
    for (const video of videos) {
      if (multi) console.log(`--- 動画 ${video.slug}（${video.title}・章 ${video.chapter}）`);
      await checkReadings(scenario, video);
    }
    console.log('読み間違いがあれば、台本の app.readings に { "語": "よみ" } を足して、もう一度 --check-readings で確かめてから声を作ります（references/scenario.md の 9 章）');
    return EXIT.OK;
  }
  for (const video of videos) {
    if (multi) console.log(`--- 動画 ${video.slug}（${video.title}・章 ${video.chapter}）`);
    await narrateOne(scenario, video, studio);
  }
  if (multi && videos.length > 1) console.log(`声を作った動画: ${videos.map((v) => v.slug).join("・")}（${videos.length} 本）`);
  return EXIT.OK;
}

/**
 * 動画 1 本の文ごとの読み（声のアプリが返す kana）を出す。声は作らない
 * @param {any} scenario @param {any} video
 */
async function checkReadings(scenario, video) {
  const engine = voiceEngine({ ...scenario, video });
  await call(engine, "/version", { timeoutMs: 5000 });
  const speakers = await (await call(engine, "/speakers")).json();
  if (!Array.isArray(speakers)) fail(EXIT.FAIL, `${engine.engineName} の /speakers の形が想定と違います`);
  const { styleId } = pickVoice(speakers, video.voice, engine.engineName);
  let n = 0;
  for (const st of video.steps) {
    if (typeof st.say !== "string") continue;
    n++;
    const r = readingFor(st, scenario.app?.readings);
    const q = await (await call(engine, `/audio_query?speaker=${encodeURIComponent(styleId)}&text=${encodeURIComponent(r.text)}`, { method: "POST" })).json();
    const kana = typeof q?.kana === "string" ? q.kana : "（読みが返りませんでした）";
    console.log(`${n} 文目: ${st.say}`);
    console.log(`  読み: ${kana}${r.how === "as-is" ? "" : `（置き換えた文: ${r.text}）`}`);
  }
}

/**
 * 動画 1 本の声を作る
 * @param {any} scenario loadScenario の戻り値
 * @param {any} video scenario.videos の 1 本
 * @param {string} studio
 */
async function narrateOne(scenario, video, studio) {
  const view = { ...scenario, video };
  const engine = voiceEngine(view);
  const f = videoFiles(studio, scenario, video);
  const where = f.where;
  const ttsDir = f.tts;
  const files = { wav: f.wav, narration: f.narration, credit: f.credit };

  await call(engine, "/version", { timeoutMs: 5000 });
  const speakers = await (await call(engine, "/speakers")).json();
  if (!Array.isArray(speakers)) fail(EXIT.FAIL, `${engine.engineName} の /speakers の形が想定と違います`);

  const { speaker, styleId } = pickVoice(speakers, video.voice, engine.engineName);
  // 古い成果物を残さない（途中で止まったときに前の声の原稿が使われないように）
  for (const x of Object.values(files)) fs.rmSync(x, { force: true });
  console.log(`声: ${engine.engineName}／${video.voice.character}／${video.voice.style}`);
  console.log(`${video.voice.character} の利用規約: ${await policyUrlOf(engine, speaker)}`);

  fs.mkdirSync(ttsDir, { recursive: true });
  for (const x of fs.readdirSync(ttsDir)) if (/^\d{2}\.wav$/.test(x) || x.endsWith(".part.wav")) fs.rmSync(path.join(ttsDir, x), { force: true });

  /** @type {{ index: number, say: string, sec: number, wav: string, audioSec: number, reading?: string }[]} */
  const lines = [];
  /** @type {Map<number, Buffer>} */
  const pcmByIndex = new Map();
  let n = 0;
  for (let index = 0; index < video.steps.length; index++) {
    const st = video.steps[index];
    if (typeof st.say !== "string") continue;
    n++;
    const nn = String(n).padStart(2, "0");
    const r = readingFor(st, scenario.app?.readings);
    if (r.how === "reading") console.log(`${n} 文目: 読み上げ用の表記を使います（${r.text}）`);
    for (const [from, to] of r.fixes) console.log(`${n} 文目: 読みを置き換えました ${from} → ${to}`);
    const q = await (await call(engine, `/audio_query?speaker=${encodeURIComponent(styleId)}&text=${encodeURIComponent(r.text)}`, { method: "POST" })).json();
    q.outputSamplingRate = CONST.ttsSampleRate;
    q.outputStereo = false;
    const res = await call(engine, `/synthesis?speaker=${encodeURIComponent(styleId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(q),
      timeoutMs: 120000,
    });
    const raw = Buffer.from(await res.arrayBuffer());
    let pcm;
    try {
      pcm = toTargetPcm(raw, studio, path.join(ttsDir, `${nn}.part.wav`));
    } catch (e) {
      if (e instanceof TorisetsuError) throw e;
      fail(EXIT.FAIL, `${n} 文目の声を読めません: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (pcm.length === 0) fail(EXIT.FAIL, `${n} 文目の声が空でした（${engine.engineName} が音を返しませんでした）`);
    const rel = `${f.ttsRel}/${nn}.wav`;
    const tmp = path.join(ttsDir, `${nn}.part.wav`);
    fs.writeFileSync(tmp, buildWav(pcm));
    fs.renameSync(tmp, path.join(ttsDir, `${nn}.wav`));
    const audioSec = pcmSec(pcm);
    const sec = ceilToTenth(audioSec + CONST.sayPadSec);
    lines.push({ index, say: st.say, sec, wav: rel, audioSec: Number(audioSec.toFixed(3)), ...(r.how === "as-is" ? {} : { reading: r.text }) });
    pcmByIndex.set(index, pcm);
    console.log(`  ${nn}.wav ${audioSec.toFixed(2)} 秒 → この文の場面 ${sec.toFixed(1)} 秒`);
  }
  if (!lines.length) fail(EXIT.USAGE, "動画の手順に say（原稿）が 1 つもありません");

  // 動画の長さどおりに並べる（say は sec まで無音で埋め、sleep は無音）
  const timeline = videoTimeline(view, { lines });
  const chunks = [];
  let totalSec = 0;
  for (const t of timeline) {
    if (t.sec === null || !(t.sec > 0)) fail(EXIT.USAGE, `${where}[${t.index}] の長さが決まりません`);
    const bytes = Math.round(t.sec * CONST.ttsSampleRate) * 2;
    const pcm = pcmByIndex.get(t.index) ?? Buffer.alloc(0);
    chunks.push(pcm.subarray(0, Math.min(pcm.length, bytes)));
    if (bytes > pcm.length) chunks.push(Buffer.alloc(bytes - pcm.length));
    totalSec += t.sec;
  }
  totalSec = Number(totalSec.toFixed(3));
  if (totalSec > video.maxSec) {
    fail(EXIT.USAGE, `動画の長さが ${totalSec.toFixed(1)} 秒になり、上限 ${video.maxSec} 秒を超えます`, `説明は削らずに、${scenario.videoMode === "multi" ? `videos[${video.slug}].maxSec` : "video.maxSec"} を ${Math.ceil(totalSec)} 秒以上に上げてください（冒頭のタイトルの画面と合わせて 1 本 ${CONST.maxVideoSecCap} 秒・全部で ${CONST.maxVideosTotalSec} 秒まで）。それでも収まらなければ、章ごとに動画を分けます（references/scenario.md の 9 章）。長すぎる sleep があれば 1.0 秒に減らしてください`);
  }
  fs.writeFileSync(files.wav, buildWav(Buffer.concat(chunks)));

  const voice = { engine: engine.id, character: video.voice.character, style: video.voice.style, styleId };
  fs.writeFileSync(files.narration, JSON.stringify({ voice, lines, totalSec }, null, 2) + "\n");
  const credit = creditFor(engine, video.voice.character);
  fs.writeFileSync(files.credit, JSON.stringify({ credit }, null, 2) + "\n");

  console.log(`できました: work/${video.slug}.wav（${totalSec.toFixed(1)} 秒・${lines.length} 文）・${f.names.narration}・${f.names.credit}`);
  console.log(`クレジット: ${credit}`);
}

function isDirectRun() {
  try {
    if (!process.argv[1]) return false;
    const norm = (f) => {
      let r = path.resolve(f);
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

if (isDirectRun()) main(() => narrate(process.argv.slice(2)));
