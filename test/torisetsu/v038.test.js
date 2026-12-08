#!/usr/bin/env node
/**
 * 0.3.8 のテスト: Windows（ffmpeg-static 6.1.1）で作った動画で、声が冒頭のタイトルの画面（2.5 秒）の間から始まった件。
 *   原因: 0.3.7 までの音の graph の adelay が、ffmpeg 6.1 以降では無音を足さず、音のパケットの時刻だけを飛ばしていた
 *   （ブラウザはすき間を詰めて再生するので、声が頭から出る）。0.3.8 は、タイトルの秒の無音（aevalsrc）を concat で前につなぐ（audioGraph）。
 *
 * 実行: node --test test/torisetsu/v038.test.js（ブラウザは使わない）
 *   ffmpeg-static（TORISETSU_PW_ROOT）と、あれば /opt/homebrew/bin/ffmpeg で、mux と同じ音の graph を通して測る。
 *   この Mac の ffmpeg-static は 6.0 で、0.3.7 の graph でもすき間が出ない。すき間が出る版（6.1 以降）で確かめられるのは Homebrew の検査だけ。
 *   mux で mp4 を作る検査（タイトルの画面の画像にブラウザを使う）は、同時に動くテストのファイルを増やさないよう mux.test.js の末尾「0.3.8」に置いた。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, PW_ROOT, PW_SKIP, tmpDir } = require('./helpers.js');
const { makeWav } = require('./fixtures/fake-voicevox.js');
const { MAX_GAP_SEC, audioGaps } = require('./fixtures/audio-gaps.js');

const muxMod = () => import(pathToFileURL(path.join(SCRIPTS, 'mux.mjs')).href);
const HOMEBREW_FF = '/opt/homebrew/bin/ffmpeg';
const HOMEBREW_SKIP = fs.existsSync(HOMEBREW_FF) ? false : `${HOMEBREW_FF} が無いので、ffmpeg 6.1 以降で測る検査は飛ばします（ffmpeg-static の検査は動きます）`;
const TITLE_SEC = 2.5;

/** mux と同じ入力の並び（0: 録画・1: クレジットの画像・2: 声）で、音の graph だけを通して m4a にする。0 と 1 は使わない音の入力で置き換える */
function runAudioGraph(bin, graph, dir) {
  const wav = path.join(dir, 'voice.wav');
  // 24kHz・mono・約 6 秒の音（VOICEVOX と同じ形）。loudnorm の時刻の飛び（声の 3 秒ごろ）を跨ぐよう 3 秒より長くする
  fs.writeFileSync(wav, makeWav('あ'.repeat(64)).buf);
  const out = path.join(dir, 'out.m4a');
  const r = spawnSync(bin, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=0.1',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=0.1',
    '-i', wav,
    '-filter_complex', graph,
    '-map', '[a]',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '1',
    out,
  ], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `${bin}: ${r.stderr}`);
  return audioGaps(bin, out);
}

/** タイトルあり: すき間が無い・鳴り始め（最初の無音の終わり）がタイトルの秒の前後 */
function assertTitleGap(a, label) {
  assert.ok(a.maxGap <= MAX_GAP_SEC, `${label}: 音の時刻に ${a.maxGap.toFixed(3)} 秒のすき間（${a.gapAt} 秒のあと）`);
  assert.ok(a.pts[0] < 0.05, `${label}: 音の最初の時刻 ${a.pts[0]}`);
  assert.ok(a.silenceStarts.length >= 1 && a.silenceStarts[0] < 0.05, `${label}: 頭が無音ではない（silence_start ${a.silenceStarts.join(',')}）`);
  assert.ok(a.silenceEnds.length >= 1 && Math.abs(a.silenceEnds[0] - TITLE_SEC) < 0.15, `${label}: 鳴り始め ${a.silenceEnds.join(',')}（タイトル ${TITLE_SEC} 秒）`);
}

/** タイトルなし: すき間が無い・頭から鳴る（頭に無音が無い） */
function assertNoTitle(a, label) {
  assert.ok(a.maxGap <= MAX_GAP_SEC, `${label}: 音の時刻に ${a.maxGap.toFixed(3)} 秒のすき間`);
  assert.ok(a.pts[0] < 0.05, `${label}: 音の最初の時刻 ${a.pts[0]}`);
  assert.ok(!a.silenceStarts.some((s) => s < 0.3), `${label}: 頭に無音がある（silence_start ${a.silenceStarts.join(',')}）`);
}

// ---------------------------------------------------------------- 音の graph（audioGraph）

test('ソース: mux.mjs に adelay の呼び出し（adelay=）が無い・encode の音は audioGraph(titleSec) で作る', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'mux.mjs'), 'utf8');
  assert.doesNotMatch(src, /adelay=/, 'adelay の filter が残っています'); // 説明の文の「adelay は使わない」は数えない（呼び出しの形だけを見る）
  assert.match(src, /const audio = audioGraph\(titleSec\);/);
  assert.match(src, /export function audioGraph\(titleSec\)/);
});

test('audioGraph: タイトルなし（0 秒）は 0.3.7 の文字列に asetpts を足しただけ・タイトルありは無音（aevalsrc）を concat で前につなぐ', async () => {
  const m = await muxMod();
  // 0.3.7 は '[2:a]' + LOUDNORM + ',aresample=48000[a]'。0.3.8 は loudnorm のあとの時刻の飛びを asetpts で付け直す
  assert.strictEqual(m.audioGraph(0), `[2:a]${m.LOUDNORM},aresample=48000,asetpts=N/SR/TB[a]`);
  const g = m.audioGraph(TITLE_SEC);
  assert.strictEqual(
    g,
    `aevalsrc=0:c=mono:s=48000:d=2.500,aformat=sample_fmts=fltp:channel_layouts=mono[as];` +
      `[2:a]${m.LOUDNORM},aresample=48000,asetpts=N/SR/TB,aformat=sample_fmts=fltp:channel_layouts=mono[ab];[as][ab]concat=n=2:v=0:a=1[a]`,
  );
  assert.doesNotMatch(g, /adelay/);
  assert.match(m.audioGraph(1.2), /d=1\.200,/);
});

test('ffmpeg-static: mux の音の graph（タイトル 2.5 秒）にすき間が無く、鳴り始めは 2.5 秒前後・タイトルなしは頭から鳴る', { skip: PW_SKIP }, async () => {
  const m = await muxMod();
  const bin = createRequire(path.join(PW_ROOT, 'package.json'))('ffmpeg-static');
  assertTitleGap(runAudioGraph(bin, m.audioGraph(TITLE_SEC), tmpDir('v038-static-title')), 'ffmpeg-static');
  assertNoTitle(runAudioGraph(bin, m.audioGraph(0), tmpDir('v038-static-none')), 'ffmpeg-static');
});

test('Homebrew の ffmpeg（6.1 以降・Windows の ffmpeg-static と同じくすき間が出る版）: mux の音の graph にすき間が無い・鳴り始めは 2.5 秒前後', { skip: HOMEBREW_SKIP }, async (t) => {
  const m = await muxMod();
  const version = spawnSync(HOMEBREW_FF, ['-version'], { encoding: 'utf8' }).stdout.split('\n')[0];
  t.diagnostic(version);
  assertTitleGap(runAudioGraph(HOMEBREW_FF, m.audioGraph(TITLE_SEC), tmpDir('v038-brew-title')), version);
  assertNoTitle(runAudioGraph(HOMEBREW_FF, m.audioGraph(0), tmpDir('v038-brew-none')), version);
  // 参考（合否には使わない）: 0.3.7 の graph（adelay）を同じ ffmpeg に通したときのすき間。この検査が空振りでないことの記録
  const old = runAudioGraph(HOMEBREW_FF, `[2:a]${m.LOUDNORM},aresample=48000,adelay=delays=${Math.round(TITLE_SEC * 1000)}:all=1[a]`, tmpDir('v038-brew-old'));
  t.diagnostic(`0.3.7 の graph（adelay）: 一番大きいすき間 ${old.maxGap.toFixed(3)} 秒（${old.gapAt} 秒のあと）・鳴り始め ${old.silenceEnds.join(',') || '無音の区切りなし'}`);
});

// ---------------------------------------------------------------- 版と文書

test('版: VERSION は 0.3.9・SKILL.md の版の確認も 0.3.9（0.3.9 で上げた）・180 行以下・1 行 350 文字以下', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.3.9');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.3\.9 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.[78] より前なら/);
  const lines = skill.split('\n');
  assert.ok(lines.length <= 180, `${lines.length} 行`);
  for (const [i, l] of lines.entries()) assert.ok([...l].length <= 350, `${i + 1} 行目`);
});

test('gotchas.md: Windows で声がタイトルの間から始まる症状（0.3.8 で直した）', () => {
  const gotchas = fs.readFileSync(path.join(SKILL, 'references', 'gotchas.md'), 'utf8');
  assert.ok(gotchas.includes('**Windows で作った動画で、声が冒頭のタイトルの画面の間から始まる（mux・終了コードは 0・0.3.7 まで）**'));
  assert.match(gotchas, /0\.3\.8 で直した/);
});
