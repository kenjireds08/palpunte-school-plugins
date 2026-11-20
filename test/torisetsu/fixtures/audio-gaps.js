/**
 * 0.3.8: 動画（音）の時刻のすき間と、鳴り始めの位置を ffmpeg で測る（v038.test.js と mux.test.js の「0.3.8」で使う）。
 *   ashowinfo: 音の 1 塊ごとの時刻（pts_time）。隣との差が MAX_GAP_SEC を超えたら「すき間」（ブラウザはすき間を詰めて再生する）
 *   silencedetect: 無音の区切り（silence_start・silence_end）。タイトルの画面の間が無音なら、最初の silence_end がタイトルの秒になる
 */
const { spawnSync } = require('node:child_process');

/** 隣の塊との差の上限（48kHz・1024 サンプルの塊は 0.0213 秒） */
const MAX_GAP_SEC = 0.05;

/**
 * @param {string} bin ffmpeg の場所
 * @param {string} file 測るファイル（mp4・m4a）
 * @returns {{ pts: number[], maxGap: number, gapAt: number | null, silenceStarts: number[], silenceEnds: number[] }}
 */
function audioGaps(bin, file, { noise = '-50dB', minSilence = 0.3 } = {}) {
  const r = spawnSync(bin, ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', `ashowinfo,silencedetect=n=${noise}:d=${minSilence}`, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`ffmpeg で音を読めませんでした（${bin}）: ${String(r.stderr).trim().split('\n').slice(-3).join(' / ')}`);
  const nums = (re) => [...r.stderr.matchAll(re)].map((m) => Number(m[1]));
  const pts = nums(/pts_time:(-?\d+(?:\.\d+)?)/g);
  if (pts.length === 0) throw new Error(`ashowinfo の時刻が 1 つも出ませんでした（${file}）`);
  let maxGap = 0;
  let gapAt = null;
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i] - pts[i - 1];
    if (d > maxGap) {
      maxGap = d;
      gapAt = pts[i - 1];
    }
  }
  return { pts, maxGap, gapAt, silenceStarts: nums(/silence_start: (-?\d+(?:\.\d+)?)/g), silenceEnds: nums(/silence_end: (-?\d+(?:\.\d+)?)/g) };
}

module.exports = { MAX_GAP_SEC, audioGaps };
