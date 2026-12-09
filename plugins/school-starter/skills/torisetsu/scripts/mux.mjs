#!/usr/bin/env node
/**
 * 録画（work/<slug>.webm）と声（work/<slug>.wav）を合わせて output/<slug>.mp4 にする。record.mjs のあとに使う。
 *
 *   node <torisetsu>/scripts/mux.mjs [--studio <作業フォルダ>] [--crf <数>] [--max-bytes <バイト>] [--only <動画の id>]
 *
 * 章ごとの動画（台本の videos。0.2.4）は 1 本ずつ output/<id>.mp4 と poster にする（--only <id> でその 1 本だけ）。
 * クレジットは動画ごとの credit（work/<id>.credit.json）
 *
 * すること:
 *   - timing.json の firstPaintSec から（-ss。カーテンの区間を切る）、lastStepEndSec − firstPaintSec の長さだけ（-t。
 *     録画のあとの会員名の読み取りを切る）を使う
 *   - 録画で伸びた手順（timing.json の steps[].stretchSec。操作が手順の秒に収まらなかった）があれば、
 *     声（work/<slug>.wav）のその手順の区切りの後ろに同じ秒の無音を足してから重ねる（声は手順の始めに合ったまま。
 *     元の wav は書き換えず、work/ の一時ファイルに作る）
 *   - 声は loudnorm（I=-16・TP=-1.5）で大きさをそろえる（素の声のアプリは小さめ）
 *   - 最後の 2 秒に、クレジット（work/credit.json の文字そのまま）を画面の右下に重ねる
 *     （文字は Playwright の chromium で透明な画像に描いて重ねる。ffmpeg の drawtext は日本語のフォントの場所が
 *      OS ごとに違い、Windows のパスの書き方でも崩れるため使わない）
 *   - 0.3.6: 頭に約 2.5 秒のタイトルの画面（動画の title を大きく・下に小さくガイドの名前。Playwright で描いた PNG。
 *     最後の 0.4 秒で背景の色へ消える）をつなぐ。声はタイトルの秒だけ後ろへずらす（タイトルの間は無音）。
 *     台本の titleCard が false なら付けない。長さの検査は「声＋タイトル」と比べ、カーテンの検査はタイトルの直後の本編の 1 コマで行う
 *   - h264・yuv420p・CRF 28・+faststart・aac。幅と高さは偶数
 *   - 検査: mp4 の長さ（ffmpeg -i の Duration 行）と wav の差が 2.5 秒以内・先頭のコマが単色でない（カーテンが切れている）。
 *     外れたら mp4 を残さず終了コード 3
 *   - 10MB 以上なら CRF 32 で 1 回だけ作り直す（--crf を書いたときはその値で 1 回だけ）
 *   - poster（output/<slug>.poster.jpg）は最後の場面の 1 コマ（クレジットが出る直前）。単色なら作らず「無し」
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  CONST,
  EXIT,
  SCRIPTS_DIR,
  TorisetsuError,
  fail,
  videoTimeline,
  main,
  parseArgs,
  studioDir,
  ensureStudioDirs,
  loadScenario,
  ffmpegPath,
  launchBrowser,
  selectVideos,
  titleSecOf,
  videoFiles,
  quotePath,
} from "./lib.mjs";
import { parseWav, buildWav } from "./narrate.mjs";
import { assertNarrationFresh } from "./record.mjs";

/** クレジットを出す長さ（秒） */
export const CREDIT_SEC = 2;
/** 単色とみなす分散（輝度 0〜255 の分散。これ未満なら単色） */
export const FLAT_VARIANCE = 4;
export const LOUDNORM = "loudnorm=I=-16:TP=-1.5:LRA=11";

/**
 * ffmpeg を呼ぶ（PATH は使わず ffmpeg-static の絶対パス）
 * @param {string} ff
 * @param {string[]} args
 */
function ffmpeg(ff, args, opts = {}) {
  const r = spawnSync(ff, args, { maxBuffer: 256 * 1024 * 1024, ...opts });
  return { status: r.status, stdout: r.stdout, stderr: String(r.stderr ?? "") };
}

/**
 * ffmpeg -i の「Duration: 00:00:12.34」を秒で返す（長さを調べる別の道具は Apple Silicon で動かないので使わない）。読めなければ null
 * @param {string} ff
 * @param {string} file
 */
export function durationOf(ff, file) {
  const r = ffmpeg(ff, ["-hide_banner", "-i", file]);
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(r.stderr);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** ffmpeg -i の出力（ストリームの説明） */
export function streamInfo(ff, file) {
  return ffmpeg(ff, ["-hide_banner", "-i", file]).stderr;
}

/**
 * 画像（または動画の 1 コマ）を 64×36 の灰色に縮めて、輝度の分散を返す
 * @param {string} ff
 * @param {string} file
 */
export function frameVariance(ff, file) {
  const r = ffmpeg(ff, ["-v", "error", "-i", file, "-vf", "scale=64:36", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
  if (r.status !== 0 || !r.stdout || r.stdout.length === 0) return null;
  const buf = r.stdout;
  let sum = 0;
  for (const v of buf) sum += v;
  const mean = sum / buf.length;
  let sq = 0;
  for (const v of buf) sq += (v - mean) ** 2;
  return sq / buf.length;
}

/**
 * mp4 の最上位の箱の並び（+faststart なら moov が mdat より前）
 * @param {string} file
 */
export function topAtoms(file) {
  const fd = fs.openSync(file, "r");
  const out = [];
  try {
    const size = fs.fstatSync(fd).size;
    let off = 0;
    const h = Buffer.alloc(16);
    while (off + 8 <= size && out.length < 64) {
      fs.readSync(fd, h, 0, 16, off);
      let len = h.readUInt32BE(0);
      const type = h.toString("latin1", 4, 8);
      if (len === 1) len = Number(h.readBigUInt64BE(8));
      else if (len === 0) len = size - off;
      if (len < 8) break;
      out.push(type);
      off += len;
    }
  } finally {
    fs.closeSync(fd);
  }
  return out;
}

/**
 * クレジットの文字を、動画と同じ大きさの透明な PNG に描く（右下）
 * @param {string} studio
 * @param {string} credit
 * @param {{ width: number, height: number }} size
 * @param {string} pngFile
 */
async function renderCreditPng(studio, credit, size, pngFile) {
  const { browser } = await launchBrowser(studio);
  try {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });
    await page.setContent(
      '<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>' +
        "html,body{margin:0;background:transparent;width:100%;height:100%}" +
        "#c{position:fixed;right:20px;bottom:18px;padding:8px 16px;border-radius:8px;background:rgba(20,20,20,.72);color:#fff;" +
        'font:600 22px/1.3 "Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans JP",sans-serif;letter-spacing:.02em}' +
        '</style></head><body><div id="c"></div></body></html>',
    );
    await page.evaluate((t) => {
      const c = document.getElementById("c");
      if (c) c.textContent = t;
    }, credit);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: pngFile, omitBackground: true });
    await page.close();
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * 動画の冒頭のタイトルの画面（0.3.6）を、動画と同じ大きさの PNG に描く（文字だけ。真ん中に題名を大きく・その下に小さく副題）。
 * 文字は Playwright の chromium でシステムの日本語フォントを使って描く（ffmpeg の drawtext は使わない。クレジットと同じ理由）
 * @param {string} studio
 * @param {{ title: string, sub: string }} text
 * @param {{ width: number, height: number }} size
 * @param {string} pngFile
 */
async function renderTitlePng(studio, text, size, pngFile) {
  const { browser } = await launchBrowser(studio);
  try {
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1, colorScheme: "light" });
    const big = Math.round(Math.max(28, Math.min(64, size.width / 18)));
    const small = Math.round(Math.max(16, big * 0.42));
    await page.setContent(
      '<!doctype html><html lang="ja"><head><meta charset="utf-8"><style>' +
        `html,body{margin:0;width:100%;height:100%;background:${TITLE_BG}}` +
        "body{display:flex;flex-direction:column;align-items:center;justify-content:center;box-sizing:border-box;padding:0 8%;text-align:center;" +
        'font-family:"Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","Noto Sans JP",sans-serif}' +
        `#t{font-weight:700;font-size:${big}px;line-height:1.35;color:#1f2328;letter-spacing:.02em}` +
        `#s{margin-top:${Math.round(big * 0.6)}px;font-weight:500;font-size:${small}px;line-height:1.4;color:#59636e}` +
        '</style></head><body><div id="t"></div><div id="s"></div></body></html>',
    );
    await page.evaluate((x) => {
      const t = document.getElementById("t");
      const s = document.getElementById("s");
      if (t) t.textContent = x.title;
      if (s) {
        if (x.sub) s.textContent = x.sub;
        else s.remove();
      }
    }, text);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: pngFile });
    await page.close();
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * 音の graph（入力 2 が声）。声は loudnorm のあと、タイトルの秒（0 なら付けない）の無音を前につなぐ。
 * 0.3.8: adelay は使わない。ffmpeg 6.1 以降（Windows の ffmpeg-static など）は loudnorm のあとの adelay が無音を足さずに
 * 時刻だけを飛ばし、再生では声がタイトルの間から始まる。無音（aevalsrc）を前に concat でつなぎ、どの版でも同じにする。
 * 0.3.8: loudnorm のあとの時刻は、声の 3 秒ごろで約 0.04 秒飛ぶ（どの版でも。サンプルは欠けていない）。
 * asetpts で時刻をサンプルの数から付け直し、すき間を無くす（ブラウザがすき間を詰めて再生するのと同じ並び）
 * @param {number} titleSec
 */
export function audioGraph(titleSec) {
  const voice = `[2:a]${LOUDNORM},aresample=48000,asetpts=N/SR/TB`;
  return titleSec > 0
    ? `aevalsrc=0:c=mono:s=48000:d=${titleSec.toFixed(3)},aformat=sample_fmts=fltp:channel_layouts=mono[as];` +
        `${voice},aformat=sample_fmts=fltp:channel_layouts=mono[ab];[as][ab]concat=n=2:v=0:a=1[a]`
    : `${voice}[a]`;
}

/** タイトルの画面の背景（フェードもこの色へ消える） */
export const TITLE_BG = "#ffffff";

/**
 * タイトルの画面の文字（0.3.6）。章ごとの動画は「動画の title」と、下に小さく「ガイドの名前」。1 本の video は「ガイドの名前」と、下に小さくアプリの名前
 * @param {any} scenario loadScenario の戻り値 @param {any} video
 * @returns {{ title: string, sub: string }}
 */
export function titleCardText(scenario, video) {
  const guideTitle = typeof scenario?.guide?.title === "string" ? scenario.guide.title.trim() : "";
  const appName = typeof scenario?.app?.name === "string" ? scenario.app.name.trim() : "";
  if (scenario?.videoMode === "multi" && typeof video?.title === "string" && video.title.trim()) {
    return { title: video.title.trim(), sub: guideTitle && guideTitle !== video.title.trim() ? guideTitle : "" };
  }
  const title = guideTitle || appName;
  return { title, sub: appName && appName !== title ? appName : "" };
}

/**
 * 録画で伸びた手順に合わせて、声の PCM の区切り（narrate が手順ごとに sec ちょうどで並べたもの）の後ろに無音を足す
 * @param {Buffer} pcm s16le の PCM
 * @param {{ sampleRate: number, channels: number }} fmt
 * @param {{ sec: number, stretchSec: number }[]} steps 手順ごとの台本の長さと伸ばした秒（並びは台本の順）
 * @returns {Buffer}
 */
export function stretchPcm(pcm, fmt, steps) {
  const block = fmt.channels * 2;
  const out = [];
  let off = 0;
  for (const st of steps) {
    const len = Math.round(st.sec * fmt.sampleRate) * block;
    out.push(pcm.subarray(off, Math.min(pcm.length, off + len)));
    if (off + len > pcm.length) out.push(Buffer.alloc(off + len - Math.max(off, pcm.length)));
    off += len;
    if (st.stretchSec > 0) out.push(Buffer.alloc(Math.round(st.stretchSec * fmt.sampleRate) * block));
  }
  if (off < pcm.length) out.push(pcm.subarray(off));
  return Buffer.concat(out);
}

/**
 * timing.json の steps から伸ばした手順を取り出す。伸びが無ければ null（声はそのまま使う）
 * 台本（narration.json の長さ）と手順の数・長さが合わなければ録画し直し
 * @param {any} timing
 * @param {{ index: number, sec: number | null }[]} timeline
 * @param {string} recordLine
 * @param {string} [where] 手順の場所の書き出し（video.steps か videos[<id>].steps）
 */
export function stretchPlan(timing, timeline, recordLine, where = "video.steps") {
  const steps = Array.isArray(timing?.steps) ? timing.steps : [];
  if (!steps.some((s) => typeof s?.stretchSec === "number" && s.stretchSec > 0)) return null;
  if (steps.length !== timeline.length) fail(EXIT.FAIL, `録画の記録の手順の数（${steps.length}）が台本（${timeline.length}）と違います`, `録画し直してください: ${recordLine}`);
  return timeline.map((t, i) => {
    const s = steps[i];
    const planned = typeof s?.plannedSec === "number" ? s.plannedSec : null;
    if (s?.index !== t.index || planned === null || t.sec === null || Math.abs(planned - t.sec) > 0.001) {
      fail(EXIT.FAIL, `録画の記録の ${where}[${t.index}] の長さが声の原稿（narration.json）と合いません`, `録画し直してください: ${recordLine}`);
    }
    const stretchSec = typeof s.stretchSec === "number" && s.stretchSec > 0 ? s.stretchSec : 0;
    return { index: t.index, sec: t.sec, stretchSec };
  });
}

// ---------------------------------------------------------------- 0.4.0 G: 声も動きも無い間を詰める

/**
 * 間を詰める決まり。切るのは「声が無い」かつ「映像が止まっている」の重なりのうち、keepSec を超えた分だけ。
 * 声の前後 voiceMarginSec は残す。区間の端は 25 fps のコマ境界（frameSec）に丸める
 */
export const TRIM = Object.freeze({ keepSec: 1.5, voiceMarginSec: 0.5, frameSec: 0.04, freezeNoise: 0.003, freezeMinSec: 0.5, warnRatio: 0.15, syncTolSec: 0.04 });

/**
 * 声の無い区間（できあがった mp4 の時刻）。声と声のあいだだけを返す（タイトルの画面・最初の声の前・最後の声のあと＝クレジットは含めない）。
 * 声の手順の声は手順の始めから audioSec の長さ（narrate の並べ方・mux の stretchPcm と同じ）。前後 voiceMarginSec は残す
 * @param {{ index: number, sec: number, stretchSec: number }[]} steps 台本の順の全部の手順（伸ばした秒つき）
 * @param {{ index: number, sec: number, audioSec?: number }[]} lines narration.json の lines
 * @param {number} titleSec 冒頭のタイトルの画面の秒
 * @returns {{ start: number, end: number }[]}
 */
export function silentWindows(steps, lines, titleSec) {
  const byIndex = new Map(lines.map((l) => [l.index, l]));
  const voices = [];
  let t = titleSec;
  for (const st of steps) {
    const l = byIndex.get(st.index);
    if (l) {
      const audio = typeof l.audioSec === "number" ? l.audioSec : Math.max(0, l.sec - CONST.sayPadSec);
      voices.push({ start: t, end: t + audio });
    }
    t += st.sec + (st.stretchSec > 0 ? st.stretchSec : 0);
  }
  const out = [];
  for (let i = 0; i + 1 < voices.length; i++) {
    const start = voices[i].end + TRIM.voiceMarginSec;
    const end = voices[i + 1].start - TRIM.voiceMarginSec;
    if (end - start > TRIM.keepSec) out.push({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) });
  }
  return out;
}

/**
 * ffmpeg の freezedetect のログから、止まっている区間を返す（-ss で切り出した区間の中の時刻に windowStart を足す）。
 * 終わりの無い区間（切り出しの最後まで止まっている）は windowStart + windowDur で閉じる
 * @param {string} stderr @param {number} windowStart @param {number} windowDur
 * @returns {{ start: number, end: number }[]}
 */
export function parseFreezes(stderr, windowStart, windowDur) {
  const out = [];
  let open = null;
  for (const m of String(stderr).matchAll(/lavfi\.freezedetect\.freeze_(start|end):\s*(-?\d+(?:\.\d+)?)/g)) {
    const v = Math.min(windowDur, Math.max(0, Number(m[2])));
    if (m[1] === "start") open = v;
    else if (open !== null) {
      out.push({ start: windowStart + open, end: windowStart + v });
      open = null;
    }
  }
  if (open !== null) out.push({ start: windowStart + open, end: windowStart + windowDur });
  return out.filter((f) => f.end > f.start);
}

/**
 * 切る区間。声の無い区間と止まっている区間の重なりが keepSec を超えたら、重なりの前後に keepSec / 2 ずつ残して真ん中を切る。
 * 端はコマ境界に内側へ丸める（切る長さが 1 コマに満たなければ切らない）
 * @param {{ start: number, end: number }[]} windows @param {{ start: number, end: number }[]} freezes
 * @returns {{ start: number, end: number }[]}
 */
export function cutRanges(windows, freezes) {
  const f = TRIM.frameSec;
  const out = [];
  for (const w of windows) {
    for (const z of freezes) {
      const a = Math.max(w.start, z.start);
      const b = Math.min(w.end, z.end);
      if (b - a <= TRIM.keepSec) continue;
      const start = Math.ceil(Number(((a + TRIM.keepSec / 2) / f).toFixed(6))) * f;
      const end = Math.floor(Number(((b - TRIM.keepSec / 2) / f).toFixed(6))) * f;
      if (end - start >= f - 1e-9) out.push({ start: Number(start.toFixed(2)), end: Number(end.toFixed(2)) });
    }
  }
  out.sort((x, y) => x.start - y.start);
  const merged = [];
  for (const c of out) {
    const last = merged[merged.length - 1];
    if (last && c.start <= last.end) last.end = Math.max(last.end, c.end);
    else merged.push({ ...c });
  }
  return merged;
}

/**
 * 残す区間（切る区間の補集合）
 * @param {{ start: number, end: number }[]} cuts @param {number} total
 */
export function keepSegments(cuts, total) {
  const out = [];
  let t = 0;
  for (const c of cuts) {
    if (c.start > t) out.push({ start: t, end: c.start });
    t = c.end;
  }
  if (total > t) out.push({ start: t, end: total });
  return out;
}

/**
 * 残す区間だけを映像と声の両方からつなぐ graph（入力のラベル vin・ain → 出力 [v]・[a]）
 * @param {{ start: number, end: number }[]} keeps @param {string} vin @param {string} ain
 */
export function cutGraph(keeps, vin, ain) {
  const n = keeps.length;
  const vs = keeps.map((_, i) => `[vk${i}]`).join("");
  const as = keeps.map((_, i) => `[ak${i}]`).join("");
  let g = `[${vin}]split=${n}${vs};[${ain}]asplit=${n}${as};`;
  keeps.forEach((k, i) => {
    const end = Number.isFinite(k.end) ? `:end=${k.end.toFixed(3)}` : "";
    g += `[vk${i}]trim=start=${k.start.toFixed(3)}${end},setpts=PTS-STARTPTS[vc${i}];[ak${i}]atrim=start=${k.start.toFixed(3)}${end},asetpts=PTS-STARTPTS[ac${i}];`;
  });
  g += keeps.map((_, i) => `[vc${i}][ac${i}]`).join("") + `concat=n=${n}:v=1:a=1[v][a]`;
  return g;
}

/**
 * 切ったあとの時刻へ移す（その時刻より前に切った秒を引く）。切った区間の中の時刻は null
 * @param {number} t @param {{ start: number, end: number }[]} cuts
 */
export function mapAfterCuts(t, cuts) {
  let shift = 0;
  for (const c of cuts) {
    if (t >= c.end) shift += c.end - c.start;
    else if (t > c.start) return null;
  }
  return t - shift;
}

/**
 * 声の始まり（silencedetect の silence_end）。最初から鳴っていれば 0 を先頭に入れる
 * @param {string} ff @param {string} file
 */
export function voiceOnsets(ff, file) {
  const r = ffmpeg(ff, ["-hide_banner", "-i", file, "-vn", "-af", "silencedetect=n=-40dB:d=0.3", "-f", "null", "-"]);
  const ends = [...r.stderr.matchAll(/silence_end:\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  const firstStart = /silence_start:\s*(-?\d+(?:\.\d+)?)/.exec(r.stderr);
  if (!firstStart || Number(firstStart[1]) > 0.05) ends.unshift(0);
  return ends;
}

/**
 * 映像だけ・声だけの長さ（デコードして読み流した最後の time=。-c copy は B フレームの並びで映像が 3 コマほど短く出るので使わない）。読めなければ null
 * @param {string} ff @param {string} file @param {"v" | "a"} kind
 */
export function streamSec(ff, file, kind) {
  const r = ffmpeg(ff, ["-hide_banner", "-i", file, "-map", `0:${kind}:0`, "-f", "null", "-"]);
  const all = [...r.stderr.matchAll(/time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/g)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/**
 * 切る前と後の同期の確かめ（機械）。①映像と声の長さが syncTolSec 以内 ②切る前の声の始まりを切った秒だけ前へ移した位置と、
 * 切った後の声の始まりが、数も位置（syncTolSec 以内）も合う
 * @param {{ videoSec: number | null, audioSec: number | null, before: number[], after: number[], cuts: { start: number, end: number }[] }} o
 * @returns {string | null} 合わないときの理由（合えば null）
 */
export function syncProblem(o) {
  if (o.videoSec === null || o.audioSec === null) return "映像か声の長さを読めません";
  if (Math.abs(o.videoSec - o.audioSec) > TRIM.syncTolSec + 1e-9) return `映像 ${o.videoSec.toFixed(2)} 秒と声 ${o.audioSec.toFixed(2)} 秒の長さが合いません`;
  const expected = o.before.map((t) => mapAfterCuts(t, o.cuts));
  if (expected.some((t) => t === null)) return "切った区間の中で声が始まっています";
  if (expected.length !== o.after.length) return `声の始まりの数が切る前（${expected.length}）と後（${o.after.length}）で違います`;
  for (let i = 0; i < expected.length; i++) {
    if (Math.abs(expected[i] - o.after[i]) > TRIM.syncTolSec + 1e-9) return `${i + 1} 文目の声の始まりが ${Math.abs(expected[i] - o.after[i]).toFixed(2)} 秒ずれます`;
  }
  return null;
}

/**
 * できあがった mp4 の、声の無い区間の中だけを freezedetect で調べ、止まっている区間を返す
 * @param {string} ff @param {string} file @param {{ start: number, end: number }[]} windows
 */
export function freezesIn(ff, file, windows) {
  const out = [];
  for (const w of windows) {
    const dur = w.end - w.start;
    const r = ffmpeg(ff, ["-hide_banner", "-ss", w.start.toFixed(3), "-t", dur.toFixed(3), "-i", file, "-an", "-vf", `freezedetect=n=${TRIM.freezeNoise}:d=${TRIM.freezeMinSec}`, "-f", "null", "-"]);
    out.push(...parseFreezes(r.stderr, w.start, dur));
  }
  return out;
}

/** エラーの先頭の 1 行（Playwright の長い呼び出しの記録は出さない） */
export function firstLine(e) {
  const m = e instanceof Error ? e.message : String(e);
  return (m.split("\n").find((l) => l.trim()) ?? m).trim();
}

/**
 * クレジットの画像を作る。ブラウザの思わぬ失敗（スクリーンショットの例外など）は、新しいブラウザで 1 回だけやり直す。
 * 2 回目も失敗したら、エラーの先頭の 1 行を添えて終了コード 3 で止める。道具の決まった失敗（TorisetsuError）はやり直さない
 * @param {() => Promise<void>} render 1 回ぶんの描画（毎回ブラウザを起動し直す）
 * @param {{ hint: string, cleanup?: () => void, log?: (line: string) => void }} o
 */
export async function renderCreditWithRetry(render, o) {
  const log = o.log ?? ((l) => console.log(l));
  const what = o.what ?? "クレジットの文字の画像";
  for (let attempt = 1; ; attempt++) {
    try {
      await render();
      return attempt;
    } catch (e) {
      if (e instanceof TorisetsuError) throw e;
      o.cleanup?.();
      if (attempt >= 2) fail(EXIT.FAIL, `${what}を作れませんでした（2 回とも失敗）: ${firstLine(e)}`, o.hint);
      log(`注意: ${what}を作れなかったので、もう一度作ります（1 回目のエラー: ${firstLine(e)}）`);
    }
  }
}

/** @param {string} f */
function readJsonOr(f, code, message, hint) {
  if (!fs.existsSync(f)) fail(code, message, hint);
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    fail(code, `${path.basename(f)} を読めません`, hint);
  }
}

/** @param {string[]} argv */
export async function mux(argv) {
  const { opts } = parseArgs(argv);
  const studio = studioDir(opts);
  const scenario = loadScenario(studio);
  if (!scenario.videos.length) fail(EXIT.USAGE, "台本に video がありません（動画を作らない台本です）");
  const videos = selectVideos(scenario, opts.only);
  const crfOpt = opts.crf !== undefined ? Number(opts.crf) : null;
  if (crfOpt !== null && !(Number.isInteger(crfOpt) && crfOpt >= 0 && crfOpt <= 51)) fail(EXIT.USAGE, "--crf は 0〜51 の整数です");
  const maxBytes = opts["max-bytes"] !== undefined ? Number(opts["max-bytes"]) : CONST.maxMp4Bytes;
  if (!(maxBytes > 0)) fail(EXIT.USAGE, "--max-bytes は正の数です");
  ensureStudioDirs(studio);
  const multi = scenario.videoMode === "multi";
  for (const video of videos) {
    if (multi) console.log(`--- 動画 ${video.slug}（${video.title}・章 ${video.chapter}）`);
    await muxOne(scenario, video, studio, { crfOpt, maxBytes });
  }
  if (multi && videos.length > 1) console.log(`合わせた動画: ${videos.map((v) => `output/${v.slug}.mp4`).join("・")}（${videos.length} 本）`);
  return EXIT.OK;
}

/**
 * 動画 1 本を合わせる
 * @param {any} scenario @param {any} video @param {string} studio
 * @param {{ crfOpt: number | null, maxBytes: number }} o
 */
async function muxOne(scenario, video, studio, { crfOpt, maxBytes }) {
  const slug = video.slug;
  const view = { ...scenario, video };
  const p = ensureStudioDirs(studio);
  const vf = videoFiles(studio, scenario, video);
  const only = scenario.videoMode === "multi" ? ` --only ${slug}` : "";
  const narrateLine = `node ${quotePath(path.join(SCRIPTS_DIR, "narrate.mjs"))} --studio ${quotePath(studio)}${only}`;
  const recordLine = `node ${quotePath(path.join(SCRIPTS_DIR, "record.mjs"))} --studio ${quotePath(studio)}${only}`;

  const files = {
    webm: vf.webm,
    wav: vf.wav,
    timing: vf.timing,
    narration: vf.narration,
    credit: vf.credit,
    first: vf.first,
    png: path.join(p.work, `.credit-${process.pid}.png`),
    titlePng: path.join(p.work, `.title-${slug}-${process.pid}.png`),
    titleFrame: path.join(p.work, `.title-${slug}-${process.pid}.jpg`),
    aligned: path.join(p.work, `.${slug}-aligned-${process.pid}.wav`),
    tmp: path.join(p.work, `.${slug}-${process.pid}.mp4`),
    precut: path.join(p.work, `.${slug}-precut-${process.pid}.mp4`),
    trim: path.join(p.work, `${slug}.trim.json`),
    mp4: vf.mp4,
    poster: vf.poster,
  };
  // 前の回の成果物を残さない（失敗したときに古い mp4・poster が新しいものに見えないように）
  fs.rmSync(files.mp4, { force: true });
  fs.rmSync(files.poster, { force: true });
  fs.rmSync(files.first, { force: true });
  fs.rmSync(files.trim, { force: true });

  const narration = readJsonOr(files.narration, EXIT.LOGIN, `声の原稿（${vf.names.narration}）がありません`, `先に声を作ってください: ${narrateLine}`);
  assertNarrationFresh(scenario, narration, studio, video);
  if (!fs.existsSync(files.wav)) fail(EXIT.LOGIN, `声（work/${slug}.wav）がありません`, `先に声を作ってください: ${narrateLine}`);
  const creditJson = readJsonOr(files.credit, EXIT.LOGIN, `クレジット（${vf.names.credit}）がありません`, `先に声を作ってください: ${narrateLine}`);
  const credit = typeof creditJson?.credit === "string" ? creditJson.credit.trim() : "";
  if (!credit) fail(EXIT.LOGIN, `${vf.names.credit} に credit がありません`, `声を作り直してください: ${narrateLine}`);
  const timing = readJsonOr(files.timing, EXIT.LOGIN, `録画の記録（work/${slug}.timing.json）がありません`, `先に録画してください: ${recordLine}`);
  if (!fs.existsSync(files.webm)) fail(EXIT.LOGIN, `録画（work/${slug}.webm）がありません`, `先に録画してください: ${recordLine}`);
  const ss = Number(timing.firstPaintSec);
  const end = Number(timing.lastStepEndSec);
  if (!(Number.isFinite(ss) && ss >= 0 && Number.isFinite(end) && end > ss)) fail(EXIT.FAIL, "timing.json の firstPaintSec・lastStepEndSec が読めません", `録画し直してください: ${recordLine}`);
  const dur = Number((end - ss).toFixed(3));

  const ff = ffmpegPath(studio);
  const plan = stretchPlan(timing, videoTimeline(view, narration), recordLine, vf.where);
  let wavSec;
  /** @type {Buffer | null} */
  let alignedWav = null;
  try {
    const w = parseWav(fs.readFileSync(files.wav));
    wavSec = w.data.length / (w.sampleRate * w.channels * (w.bits / 8));
    if (plan) {
      if (w.format !== 1 || w.bits !== 16) throw new Error("16bit の PCM ではありません");
      const pcm = stretchPcm(w.data, w, plan);
      alignedWav = buildWav(pcm, w.sampleRate, w.channels);
      wavSec = pcm.length / (w.sampleRate * w.channels * 2);
    }
  } catch (e) {
    fail(EXIT.FAIL, `work/${slug}.wav を読めません: ${e instanceof Error ? e.message : String(e)}`, `声を作り直してください: ${narrateLine}`);
  }
  const webmSec = durationOf(ff, files.webm);
  if (webmSec !== null && webmSec + CONST.durationToleranceSec < end) {
    fail(EXIT.FAIL, `録画が短すぎます（録画 ${webmSec.toFixed(2)} 秒・必要 ${end.toFixed(2)} 秒）`, `録画し直してください: ${recordLine}`);
  }

  const size = timing.viewport && timing.viewport.width ? { width: timing.viewport.width - (timing.viewport.width % 2), height: timing.viewport.height - (timing.viewport.height % 2) } : { width: 1024, height: 576 };
  const creditAt = Math.max(0, dur - CREDIT_SEC);
  // 0.3.6: 冒頭のタイトルの画面（titleCard が false なら 0 秒）。声はそのあとから（タイトルの間は無音）
  const titleSec = titleSecOf(video);
  const titleText = titleCardText(scenario, video);
  const fadeSec = Math.min(CONST.titleCardFadeSec, titleSec);

  try {
    if (alignedWav) {
      fs.writeFileSync(files.aligned, alignedWav);
      const moved = plan.filter((s) => s.stretchSec > 0);
      console.log(`声の位置合わせ: 録画で伸びた手順 ${moved.map((s) => `${vf.where}[${s.index}] +${s.stretchSec.toFixed(1)} 秒`).join("・")} の声の後ろに無音を足しました（声 ${wavSec.toFixed(2)} 秒）`);
    }
    await renderCreditWithRetry(() => renderCreditPng(studio, credit, size, files.png), {
      hint: `もう一度合わせてください: node ${quotePath(path.join(SCRIPTS_DIR, "mux.mjs"))} --studio ${quotePath(studio)}${only}`,
      cleanup: () => fs.rmSync(files.png, { force: true }),
    });
    if (titleSec > 0) {
      if (!titleText.title) fail(EXIT.USAGE, "タイトルの画面に出す題名がありません（videos[].title か guide.title）", "台本に題名を書くか、その動画に \"titleCard\": false を書いてください");
      await renderCreditWithRetry(() => renderTitlePng(studio, titleText, size, files.titlePng), {
        what: "タイトルの画面の画像",
        hint: `もう一度合わせてください: node ${quotePath(path.join(SCRIPTS_DIR, "mux.mjs"))} --studio ${quotePath(studio)}${only}`,
        cleanup: () => fs.rmSync(files.titlePng, { force: true }),
      });
    }

    const encode = (crf, cuts = []) => {
      const vOut = cuts.length ? "vx" : "v";
      fs.rmSync(files.tmp, { force: true });
      // 本編（録画＋最後のクレジット）。タイトルの画面があれば、同じ大きさ・25 fps・yuv420p にそろえて頭につなぐ（concat）。
      // 声は loudnorm のあと、タイトルの秒の無音を前につなぐ（タイトルの間は無音）
      const body =
        `[0:v]scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2,setsar=1[v0];` +
        `[v0][1:v]overlay=0:0:enable='gte(t,${creditAt.toFixed(3)})',format=yuv420p${titleSec > 0 ? ",fps=25[vb]" : cuts.length ? ",fps=25[vx]" : "[v]"};`;
      const title =
        titleSec > 0
          ? `[3:v]scale=${size.width}:${size.height},setsar=1,fps=25,format=yuv420p,trim=duration=${titleSec.toFixed(3)},` +
            `fade=t=out:st=${(titleSec - fadeSec).toFixed(3)}:d=${fadeSec.toFixed(3)}:color=${TITLE_BG.replace("#", "0x")}[vt];[vt][vb]concat=n=2:v=1:a=0[${vOut}];`
          : "";
      const audio = audioGraph(titleSec);
      const audioOut = cuts.length ? audio.replace(/\[a\]$/, "[ax]") : audio;
      // 0.4.0 G: 切る区間があれば、映像と声の両方から同じ区間を切ってつなぐ（元の録画からエンコードし直す＝画質の劣化は 1 回分）。
      // 最後の区間も終わりを書く（クレジットの画像は -loop 1 で終わりが無く、重ねた映像も -t まで続くため）
      const graph = body + title + audioOut + (cuts.length ? ";" + cutGraph(keepSegments(cuts, dur + titleSec), "vx", "ax") : "");
      const r = ffmpeg(ff, [
        "-y", "-hide_banner", "-loglevel", "error",
        "-ss", ss.toFixed(3), "-i", files.webm,
        "-loop", "1", "-i", files.png,
        "-i", alignedWav ? files.aligned : files.wav,
        ...(titleSec > 0 ? ["-loop", "1", "-framerate", "25", "-t", titleSec.toFixed(3), "-i", files.titlePng] : []),
        "-t", (dur + titleSec).toFixed(3),
        "-filter_complex", graph,
        "-map", "[v]", "-map", "[a]",
        "-r", "25",
        "-c:v", "libx264", "-preset", "medium", "-crf", String(crf), "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "1",
        "-movflags", "+faststart",
        files.tmp,
      ]);
      if (r.status !== 0 || !fs.existsSync(files.tmp)) {
        fail(EXIT.FAIL, `動画の合成に失敗しました:\n${r.stderr.trim().split("\n").slice(-6).join("\n")}`);
      }
      return fs.statSync(files.tmp).size;
    };

    let crf = crfOpt ?? CONST.crf;
    let bytes = encode(crf);
    if (bytes >= maxBytes && crfOpt === null) {
      console.log(`${(bytes / 1048576).toFixed(1)} MB で ${(maxBytes / 1048576).toFixed(1)} MB 以上なので、CRF ${CONST.crfRetry} で 1 回だけ作り直します`);
      crf = CONST.crfRetry;
      bytes = encode(crf);
    }

    // 検査 1: 形（h264・yuv420p・aac・偶数の大きさ・moov が先）
    const info = streamInfo(ff, files.tmp);
    const dim = /Video: h264[^\n]*yuv420p[^\n]*?\b(\d{2,5})x(\d{2,5})\b/.exec(info);
    if (!dim || !/Audio: aac/.test(info)) fail(EXIT.FAIL, "できた動画が h264（yuv420p）＋aac になっていません");
    if (Number(dim[1]) % 2 || Number(dim[2]) % 2) fail(EXIT.FAIL, `動画の幅か高さが奇数です（${dim[1]}x${dim[2]}）`);
    const atoms = topAtoms(files.tmp);
    if (!(atoms.indexOf("moov") >= 0 && atoms.indexOf("moov") < atoms.indexOf("mdat"))) fail(EXIT.FAIL, "動画の目次（moov）が先頭にありません（+faststart が効いていません）");

    // 検査 2: 長さ（wav との差）
    const mp4Sec = durationOf(ff, files.tmp);
    if (mp4Sec === null) fail(EXIT.FAIL, "できた動画の長さを読めません");
    // 0.3.6: タイトルの画面の秒も含めて比べる（声はタイトルの後から始まる）
    const gap = Math.abs(mp4Sec - (wavSec + titleSec));
    if (gap > CONST.durationToleranceSec) {
      fail(EXIT.FAIL, `動画の長さ ${mp4Sec.toFixed(2)} 秒が声の長さ ${wavSec.toFixed(2)} 秒${titleSec > 0 ? `＋タイトルの画面 ${titleSec} 秒` : ""}と ${gap.toFixed(2)} 秒ずれています（許容 ${CONST.durationToleranceSec} 秒）。動画は残していません`, `録画し直してください: ${recordLine}`);
    }

    // 検査 3: 本編の先頭のコマ（タイトルの画面があればその直後）が単色でない（カーテンが残っていない）
    // タイトルの画面は、真ん中のあたりのコマが単色でない（題名の文字が描けている）ことを確かめる
    if (titleSec > 0) {
      const tr = ffmpeg(ff, ["-y", "-v", "error", "-ss", (titleSec / 2).toFixed(3), "-i", files.tmp, "-frames:v", "1", "-q:v", "3", files.titleFrame]);
      const tv = tr.status === 0 && fs.existsSync(files.titleFrame) ? frameVariance(ff, files.titleFrame) : null;
      if (tv === null || tv < FLAT_VARIANCE) fail(EXIT.FAIL, "タイトルの画面に題名の文字が出ていません（単色です）。動画は残していません", `もう一度合わせてください: node ${quotePath(path.join(SCRIPTS_DIR, "mux.mjs"))} --studio ${quotePath(studio)}${only}`);
    }
    const fr = ffmpeg(ff, ["-y", "-v", "error", ...(titleSec > 0 ? ["-ss", (titleSec + 0.04).toFixed(3)] : []), "-i", files.tmp, "-frames:v", "1", "-q:v", "3", files.first]);
    const firstVar = fr.status === 0 && fs.existsSync(files.first) ? frameVariance(ff, files.first) : null;
    if (firstVar === null) fail(EXIT.FAIL, "先頭のコマを書き出せません");
    if (firstVar < FLAT_VARIANCE) {
      fail(EXIT.FAIL, `先頭のコマが単色です（分散 ${firstVar.toFixed(2)}。カーテンが残っています）。動画は残していません`, `録画し直してください: ${recordLine}`);
    }

    // 0.4.0 G: 声も動きも無い間を詰める（声の無い区間 ∩ 映像が止まっている区間が TRIM.keepSec を超えた分）。
    // 上の長さの検査は詰める前に通している（G が A の再発を隠さないよう、録画の数字は詰める前のまま）
    const allSteps = plan ?? videoTimeline(view, narration).map((t) => ({ index: t.index, sec: t.sec ?? 0, stretchSec: 0 }));
    const windows = silentWindows(allSteps, Array.isArray(narration?.lines) ? narration.lines : [], titleSec);
    const cuts = windows.length ? cutRanges(windows, freezesIn(ff, files.tmp, windows)) : [];
    let finalSec = mp4Sec;
    let trimNote = "詰めた間: なし";
    if (cuts.length) {
      const cutSec = Number(cuts.reduce((a, c) => a + (c.end - c.start), 0).toFixed(2));
      const before = voiceOnsets(ff, files.tmp);
      fs.renameSync(files.tmp, files.precut);
      bytes = encode(crf, cuts);
      const after = voiceOnsets(ff, files.tmp);
      const problem = syncProblem({ videoSec: streamSec(ff, files.tmp, "v"), audioSec: streamSec(ff, files.tmp, "a"), before, after, cuts });
      if (problem) {
        // 同期が確かめられないときは、詰めない動画のまま残す（声と映像がずれた動画は出さない）
        fs.rmSync(files.tmp, { force: true });
        fs.renameSync(files.precut, files.tmp);
        bytes = fs.statSync(files.tmp).size;
        trimNote = `注意: 間を詰めると声と映像の同期が確かめられなかったので、詰めずに残しました（${problem}）`;
      } else {
        fs.rmSync(files.precut, { force: true });
        finalSec = durationOf(ff, files.tmp) ?? mp4Sec - cutSec;
        const ratio = cutSec / mp4Sec;
        trimNote = `詰めた間: ${cuts.length} か所・合計 ${cutSec.toFixed(2)} 秒（詰める前の ${cuts.map((c) => `${c.start.toFixed(2)}〜${c.end.toFixed(2)} 秒`).join("・")}。声も動きも無い間を ${TRIM.keepSec} 秒まで）`;
        if (ratio > TRIM.warnRatio) trimNote += `\n注意: 詰めた秒が動画の ${Math.round(ratio * 100)}% あります（声の無い操作が多い台本です。references/scenario.md の 9 章）`;
        fs.writeFileSync(files.trim, JSON.stringify({ cuts, cutSec, beforeSec: Number(mp4Sec.toFixed(2)), afterSec: Number(finalSec.toFixed(2)) }, null, 2) + "\n");
      }
    }
    const cutTotal = finalSec < mp4Sec ? mp4Sec - finalSec : 0;

    fs.renameSync(files.tmp, files.mp4);

    // poster: 最後の場面（クレジットが出る直前）の 1 コマ
    // 0.3.6: タイトルの画面ではなく本編の 1 コマ（タイトルの秒だけ後ろ）
    const at = Math.max(0, titleSec + (creditAt > 0.2 ? creditAt - 0.1 : dur / 2) - cutTotal);
    const pr = ffmpeg(ff, ["-y", "-v", "error", "-ss", at.toFixed(3), "-i", files.mp4, "-frames:v", "1", "-q:v", "3", files.poster]);
    let posterNote = "無し（最後の場面が単色でした）";
    if (pr.status === 0 && fs.existsSync(files.poster)) {
      const v = frameVariance(ff, files.poster);
      if (v !== null && v >= FLAT_VARIANCE) posterNote = `output/${slug}.poster.jpg（${(fs.statSync(files.poster).size / 1024).toFixed(0)} KB）`;
      else fs.rmSync(files.poster, { force: true });
    } else {
      fs.rmSync(files.poster, { force: true });
      posterNote = "無し（書き出せませんでした）";
    }

    console.log(`できました: output/${slug}.mp4`);
    console.log(`  長さ ${mp4Sec.toFixed(2)} 秒（声 ${wavSec.toFixed(2)} 秒・差 ${gap.toFixed(2)} 秒）・大きさ ${(bytes / 1048576).toFixed(2)} MB・CRF ${crf}・${dim[1]}x${dim[2]}`);
    console.log(`  poster: ${posterNote}`);
    console.log(cutTotal > 0 ? `${trimNote}\n  詰めたあとの長さ ${finalSec.toFixed(2)} 秒（上の長さは詰める前）` : trimNote);
    console.log(titleSec > 0 ? `  タイトルの画面: 最初の ${titleSec} 秒に「${titleText.title}」${titleText.sub ? `（下に小さく「${titleText.sub}」）` : ""}・声はそのあとから` : "  タイトルの画面: なし（titleCard: false）");
    console.log(`  クレジット: 最後の ${CREDIT_SEC} 秒に「${credit}」（画面の右下）`);
    console.log(`  声の大きさ: loudnorm（I=-16・TP=-1.5）でそろえました`);
    if (bytes >= maxBytes) console.log(`注意: ${(bytes / 1048576).toFixed(1)} MB で ${(maxBytes / 1048576).toFixed(1)} MB を超えています（1 ファイル版には入りません）`);
    return EXIT.OK;
  } catch (e) {
    fs.rmSync(files.mp4, { force: true });
    fs.rmSync(files.poster, { force: true });
    throw e;
  } finally {
    fs.rmSync(files.tmp, { force: true });
    fs.rmSync(files.precut, { force: true });
    fs.rmSync(files.png, { force: true });
    fs.rmSync(files.titlePng, { force: true });
    fs.rmSync(files.titleFrame, { force: true });
    fs.rmSync(files.aligned, { force: true });
  }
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

if (isDirectRun()) main(() => mux(process.argv.slice(2)));
