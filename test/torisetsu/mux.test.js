#!/usr/bin/env node
/**
 * mux.mjs のテスト（T-S3 の契約: -ss / -t・先頭コマの単色検査・長さの検査・クレジット・CRF の作り直し・poster・loudnorm）。
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/mux.test.js
 *   録画（webm）は ffmpeg の lavfi で作る（灰色の板 1 秒＝カーテン → 動かない色の帯）。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, PW_ROOT, PW_SKIP, tmpDir, studioWithPw, writeScenario, readJson, exampleScenario } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');
const { makeWav } = require('./fixtures/fake-voicevox.js');

const skip = PW_SKIP;
const W = 640;
const H = 360;
const SAY = 'テストの文です。';
let FF = '';

function ff(args) {
  const r = spawnSync(FF, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout, stderr: String(r.stderr || '') };
}
const durOf = (f) => {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(ff(['-hide_banner', '-i', f]).stderr);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

/**
 * @param {{ curtainSec?: number, bodySec?: number, tailSec?: number, firstPaintSec?: number, wavSec?: number, credit?: boolean, stretchSec?: number }} o
 */
function setup(o = {}) {
  const curtainSec = o.curtainSec ?? 1;
  const bodySec = o.bodySec ?? 6;
  const tailSec = o.tailSec ?? 0;
  const studio = studioWithPw('mux');
  const s = exampleScenario('http://127.0.0.1:3000/');
  // 0.3.6: 冒頭のタイトルの画面は既定で出る。このファイルは本編（録画と声）の検査なので、タイトルは出さない（titleCard: true の検査は v036.test.js）
  s.video = { slug: 'rec', role: 'customer', fresh: true, titleCard: o.titleCard ?? false, voice: { character: 'テスト太郎', style: 'ノーマル' }, steps: [{ say: SAY, do: 'goto', path: '/login' }] };
  writeScenario(studio, s);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  // 録画: カーテン（灰色）→ 本体（色の帯）→ 撮る範囲の外（会員名の読み取りのぶん）
  const total = curtainSec + bodySec + tailSec;
  const r = ff([
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=0x7f7f7f:s=${W}x${H}:r=25:d=${curtainSec}`,
    '-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=25:d=${bodySec + tailSec}`,
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]',
    '-c:v', 'libvpx', '-b:v', '1M', '-t', String(total), path.join(work, 'rec.webm'),
  ]);
  assert.strictEqual(r.status, 0, r.stderr);
  // 声: 長さ wavSec（既定は本体と同じ）の小さな音（-25dB 前後）
  const wavSec = o.wavSec ?? bodySec;
  const text = 'あ'.repeat(Math.max(1, Math.round((wavSec - 0.2) / 0.09)));
  const w = makeWav(text);
  fs.writeFileSync(path.join(work, 'rec.wav'), w.buf);
  fs.writeFileSync(path.join(work, 'narration.json'), JSON.stringify({ voice: { engine: 'voicevox', character: 'テスト太郎', style: 'ノーマル', styleId: 101 }, lines: [{ index: 0, say: SAY, sec: bodySec, wav: 'work/tts/01.wav' }], totalSec: bodySec }));
  if (o.credit !== false) fs.writeFileSync(path.join(work, 'credit.json'), JSON.stringify({ credit: 'VOICEVOX:テスト太郎' }));
  const firstPaintSec = o.firstPaintSec ?? curtainSec + 0.1;
  // stretchSec: 録画で伸びた秒（手順 0 を伸ばした記録にする）。webm はそのぶん長く撮れている前提（tailSec で足す）
  const stretchSec = o.stretchSec ?? 0;
  const steps = stretchSec > 0 ? [{ index: 0, startSec: firstPaintSec, plannedSec: bodySec, sec: bodySec + stretchSec, stretchSec, busySec: bodySec + stretchSec - 0.4 }] : [];
  fs.writeFileSync(path.join(work, 'rec.timing.json'), JSON.stringify({ slug: 'rec', viewport: { width: W, height: H }, firstPaintSec, lastStepEndSec: firstPaintSec + bodySec + stretchSec - 0.1, steps, hideChecks: [] }));
  return { studio, work, mp4: path.join(studio, 'output', 'rec.mp4'), poster: path.join(studio, 'output', 'rec.poster.jpg'), wavDur: w.sec };
}

/** 区間 [from, from+len) の声の一番大きいところ（dB） */
function maxVolume(file, from, len) {
  const r = ff(['-hide_banner', '-nostats', '-ss', String(from), '-t', String(len), '-i', file, '-af', 'volumedetect', '-vn', '-f', 'null', '-']);
  const m = /max_volume:\s*(-?\d+(?:\.\d+)?|-inf) dB/.exec(r.stderr);
  if (!m) return null;
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
}

/** 動画の t 秒のコマの右下（クレジットの場所）を灰色で取り出す */
function cornerAt(mp4, t) {
  const r = ff(['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', `crop=320:70:${W - 320}:${H - 70},scale=80:18`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
}
const meanAbsDiff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

function loudnessI(file) {
  const r = ff(['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-']);
  const m = [...r.stderr.matchAll(/I:\s+(-?\d+(?:\.\d+)?) LUFS/g)].pop();
  return m ? Number(m[1]) : null;
}

test.before(() => {
  if (skip) return;
  FF = createRequire(path.join(PW_ROOT, 'package.json'))('ffmpeg-static');
});

let baseDur = null;

test('-ss で頭（カーテン）を切り -t で末尾を切る: h264/yuv420p/aac・偶数・+faststart・先頭コマが単色でない・poster・声は loudnorm', { skip }, async () => {
  const c = setup();
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  const info = ff(['-hide_banner', '-i', c.mp4]).stderr;
  assert.match(info, /Video: h264[^\n]*yuv420p[^\n]*640x360/);
  assert.match(info, /Audio: aac/);
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'mux.mjs')).href);
  const atoms = m.topAtoms(c.mp4);
  assert.ok(atoms.indexOf('moov') < atoms.indexOf('mdat'), atoms.join(','));
  baseDur = durOf(c.mp4);
  assert.ok(Math.abs(baseDur - 5.9) < 0.15, `長さ ${baseDur}（-t は lastStepEndSec − firstPaintSec = 5.9）`);
  // 先頭のコマ（カーテンが切れている）
  const v = m.frameVariance(FF, path.join(c.work, 'rec.first.jpg'));
  assert.ok(v > m.FLAT_VARIANCE * 10, `先頭のコマの分散 ${v}`);
  // poster は最後の場面（単色でない）
  assert.ok(fs.existsSync(c.poster));
  assert.ok(m.frameVariance(FF, c.poster) > m.FLAT_VARIANCE);
  assert.match(r.stdout, /poster: output\/rec\.poster\.jpg/);
  // 声の大きさ: 素の wav は小さく、mp4 は -16 LUFS 前後
  const iWav = loudnessI(path.join(c.work, 'rec.wav'));
  const iMp4 = loudnessI(c.mp4);
  assert.ok(iWav !== null && iWav < -20, `素の wav ${iWav}`);
  assert.ok(iMp4 !== null && Math.abs(iMp4 + 16) < 1.5, `mp4 の声 ${iMp4} LUFS が -16 前後でない`);
  // output/ には公開してよい形だけ
  assert.deepStrictEqual(fs.readdirSync(path.join(c.studio, 'output')).sort(), ['rec.mp4', 'rec.poster.jpg']);
  assert.deepStrictEqual(fs.readdirSync(c.work).filter((f) => f.startsWith('.')), [], '一時ファイルが残っています');
});

test('末尾に 3 秒の読み取りを足しても mp4 の長さが変わらない（-t）', { skip }, async () => {
  const c = setup({ tailSec: 3 });
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  const d = durOf(c.mp4);
  assert.ok(baseDur !== null && Math.abs(d - baseDur) < 0.05, `${d} / ${baseDur}`);
});

test('最後の 2 秒にクレジット（右下）が入る。その前には無い', { skip }, async () => {
  const c = setup();
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /クレジット: 最後の 2 秒に「VOICEVOX:テスト太郎」/);
  const d = durOf(c.mp4);
  const before1 = cornerAt(c.mp4, d - 3.2);
  const before2 = cornerAt(c.mp4, d - 2.6);
  const during = cornerAt(c.mp4, d - 1.0);
  assert.ok(meanAbsDiff(before1, before2) < 3, '動かない帯なのにクレジット前のコマが違う');
  assert.ok(meanAbsDiff(before2, during) > 10, `クレジットが入っていません（差 ${meanAbsDiff(before2, during)}）`);
});

test('firstPaintSec を 0 にした変異版（カーテンが残る）→ 先頭コマが単色で終了コード 3・mp4 を残さない', { skip }, async () => {
  const c = setup({ firstPaintSec: 0 });
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /先頭のコマが単色です/);
  assert.ok(!fs.existsSync(c.mp4));
  assert.ok(!fs.existsSync(c.poster));
});

test('長さが wav と 2.5 秒より大きくずれる → 終了コード 3・mp4 を残さない', { skip }, async () => {
  const c = setup({ wavSec: 10 });
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /秒ずれています/);
  assert.ok(!fs.existsSync(c.mp4));
});

test('録画で手順が 3 秒伸びた → 声の後ろに 3 秒の無音を足して合わせる（長さの検査が通る・声は頭に合ったまま・元の wav は変えない）', { skip }, async () => {
  const c = setup({ stretchSec: 3, tailSec: 3.5 });
  const wavBefore = fs.readFileSync(path.join(c.work, 'rec.wav'));
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /声の位置合わせ: 録画で伸びた手順 video\.steps\[0\] \+3\.0 秒 の声の後ろに無音を足しました（声 9\.00 秒）/);
  const d = durOf(c.mp4);
  assert.ok(Math.abs(d - 8.9) < 0.15, `長さ ${d}（lastStepEndSec − firstPaintSec = 8.9）`);
  // 声は頭から鳴り（伸ばす前の位置のまま）、伸ばした 3 秒は無音
  const head = maxVolume(c.mp4, 0.3, 4);
  const tail = maxVolume(c.mp4, 6.3, 2.4);
  assert.ok(head !== null && head > -30, `頭の声 ${head} dB`);
  assert.ok(tail !== null && tail < -50, `伸ばした区間 ${tail} dB が無音でない`);
  assert.ok(fs.readFileSync(path.join(c.work, 'rec.wav')).equals(wavBefore), '元の wav を書き換えています');
  assert.deepStrictEqual(fs.readdirSync(c.work).filter((f) => f.startsWith('.')), [], '一時ファイルが残っています');
});

test('伸びた記録の長さが narration.json と合わない → 終了コード 3 で record.mjs を出す・mp4 を残さない', { skip }, async () => {
  const c = setup({ stretchSec: 3, tailSec: 3.5 });
  const tf = path.join(c.work, 'rec.timing.json');
  const t = readJson(tf);
  t.steps[0].plannedSec = 5;
  fs.writeFileSync(tf, JSON.stringify(t));
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /video\.steps\[0\] の長さが声の原稿（narration\.json）と合いません/);
  assert.match(r.stderr, /record\.mjs/);
  assert.ok(!fs.existsSync(c.mp4));
});

test('stretchPcm: 手順の区切りの後ろに伸ばした秒の無音を足す（区切りは narrate と同じ Math.round(sec × rate)）', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'mux.mjs')).href);
  const rate = 10;
  // 1 秒＝10 サンプル（2 バイト）。手順 0 は 1.0 秒・手順 1 は 0.5 秒
  const pcm = Buffer.alloc(30);
  for (let i = 0; i < 15; i++) pcm.writeInt16LE(i + 1, i * 2);
  const out = m.stretchPcm(pcm, { sampleRate: rate, channels: 1 }, [{ sec: 1.0, stretchSec: 0.3 }, { sec: 0.5, stretchSec: 0 }]);
  const v = [];
  for (let i = 0; i < out.length / 2; i++) v.push(out.readInt16LE(i * 2));
  assert.deepStrictEqual(v, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 0, 0, 0, 11, 12, 13, 14, 15]);
  // 伸びが無ければそのまま
  assert.ok(m.stretchPcm(pcm, { sampleRate: rate, channels: 1 }, [{ sec: 1.0, stretchSec: 0 }, { sec: 0.5, stretchSec: 0 }]).equals(pcm));
});

test('--max-bytes 1000 → CRF 32 で 1 回だけ作り直す（終了コード 0）', { skip }, async () => {
  const c = setup();
  const r = await runAsync('mux.mjs', ['--studio', c.studio, '--max-bytes', '1000']);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual(r.stdout.split('\n').filter((l) => l.includes('CRF 32 で 1 回だけ作り直します')).length, 1, r.stdout);
  assert.match(r.stdout, /CRF 32・/);
  assert.match(r.stdout, /1 ファイル版には入りません/);
});

test('poster: 最後の場面が単色なら作らず「無し」（終了コード 0）', { skip }, async () => {
  const c = setup();
  // 本体を「最初の 1 秒だけ帯・あとは単色」にした録画に差し替える
  const r0 = ff([
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=0x7f7f7f:s=${W}x${H}:r=25:d=1`,
    '-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=25:d=1`,
    '-f', 'lavfi', '-i', `color=c=0x204060:s=${W}x${H}:r=25:d=5`,
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libvpx', '-b:v', '1M', path.join(c.work, 'rec.webm'),
  ]);
  assert.strictEqual(r0.status, 0, r0.stderr);
  // クレジットの直前（最後の場面）は単色。クレジットの部分は使わない
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /poster: 無し/);
  assert.ok(!fs.existsSync(c.poster));
  assert.ok(fs.existsSync(c.mp4));
});

test('credit.json が無い → 終了コード 2 で narrate.mjs を出す・timing が無い → 終了コード 2 で record.mjs', { skip }, async () => {
  const c = setup({ credit: false });
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.stderr, /narrate\.mjs/);
  fs.writeFileSync(path.join(c.work, 'credit.json'), JSON.stringify({ credit: 'VOICEVOX:テスト太郎' }));
  fs.rmSync(path.join(c.work, 'rec.timing.json'));
  const r2 = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r2.status, 2, r2.out);
  assert.match(r2.stderr, /record\.mjs/);
});

/** スキル一式を一時フォルダに写し、mux.mjs の一部を書き換えた「変異版」を作る */
function mutantMux(from, to) {
  const dir = path.join(tmpDir('mutant-mux'), 'torisetsu');
  fs.cpSync(SKILL, dir, { recursive: true });
  const f = path.join(dir, 'scripts', 'mux.mjs');
  const src = fs.readFileSync(f, 'utf8');
  assert.strictEqual(src.split(from).length, 2, `mux.mjs に「${from}」がちょうど 1 か所あるはず`);
  fs.writeFileSync(f, src.replace(from, to));
  return f;
}
const NEW_PAGE = 'const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 });';
const THROW = 'throw new Error("page.screenshot: 試しの失敗\\nCall log:\\n  - taking page screenshot");';

test('クレジットの画像: 1 回目に Playwright が例外を投げても、新しいブラウザで 1 回だけやり直して mp4 ができる（先頭の 1 行を出す）', { skip }, async () => {
  const c = setup();
  const mux = mutantMux(NEW_PAGE, `${NEW_PAGE} if (!globalThis.__tsOnce) { globalThis.__tsOnce = true; ${THROW} }`);
  const r = await runAsync(mux, ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  const lines = r.stdout.split('\n').filter((l) => l.includes('クレジットの文字の画像を作れなかった'));
  assert.deepStrictEqual(lines, ['注意: クレジットの文字の画像を作れなかったので、もう一度作ります（1 回目のエラー: page.screenshot: 試しの失敗）']);
  assert.doesNotMatch(r.out, /Call log/);
  assert.ok(fs.existsSync(c.mp4));
  assert.deepStrictEqual(fs.readdirSync(c.work).filter((f) => f.startsWith('.')), [], '一時ファイルが残っています');
});

test('クレジットの画像: 2 回とも失敗 → 先頭の 1 行と mux.mjs のコマンドを出して終了コード 3・mp4 を残さない', { skip }, async () => {
  const c = setup();
  const mux = mutantMux(NEW_PAGE, `${NEW_PAGE} ${THROW}`);
  const r = await runAsync(mux, ['--studio', c.studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /^クレジットの文字の画像を作れませんでした（2 回とも失敗）: page\.screenshot: 試しの失敗$/m);
  assert.match(r.stderr, /次にすること: もう一度合わせてください: node ".*mux\.mjs" --studio "/);
  assert.doesNotMatch(r.out, /想定外のエラー|Call log/);
  assert.strictEqual(r.stdout.split('\n').filter((l) => l.includes('もう一度作ります')).length, 1, r.stdout);
  assert.ok(!fs.existsSync(c.mp4));
  assert.deepStrictEqual(fs.readdirSync(c.work).filter((f) => f.startsWith('.')), [], '一時ファイルが残っています');
});

test('renderCreditWithRetry: 道具の決まった失敗（TorisetsuError）はやり直さない・成功すれば回数を返す・firstLine は空行を飛ばす', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'mux.mjs')).href);
  const { TorisetsuError } = await import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);
  let calls = 0;
  await assert.rejects(
    m.renderCreditWithRetry(async () => {
      calls++;
      throw new TorisetsuError(4, 'ブラウザがありません');
    }, { hint: 'h', log: () => {} }),
    (e) => e instanceof TorisetsuError && e.code === 4,
  );
  assert.strictEqual(calls, 1);
  let n = 0;
  const logs = [];
  let cleaned = 0;
  const at = await m.renderCreditWithRetry(async () => {
    if (++n === 1) throw new Error('\n  一時的な失敗\n詳しい記録');
  }, { hint: 'h', log: (l) => logs.push(l), cleanup: () => cleaned++ });
  assert.strictEqual(at, 2);
  assert.strictEqual(cleaned, 1);
  assert.deepStrictEqual(logs, ['注意: クレジットの文字の画像を作れなかったので、もう一度作ります（1 回目のエラー: 一時的な失敗）']);
  assert.strictEqual(await m.renderCreditWithRetry(async () => {}, { hint: 'h' }), 1);
});

test('ソース: ffprobe を使わない・長さは ffmpeg -i の Duration 行', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'mux.mjs'), 'utf8');
  assert.doesNotMatch(src, /ffprobe/);
  assert.match(src, /Duration:/);
  assert.match(src, /\+faststart/);
  assert.match(src, /loudnorm=I=-16:TP=-1\.5/);
});

// ---------------------------------------------------------------- 0.3.6 E: 冒頭のタイトルの画面（v036.test.js の契約 E）

/** t 秒のコマを 64×36 の灰色で */
const grayAt = (mp4, t) => {
  const r = ff(['-v', 'error', '-ss', String(t), '-i', mp4, '-frames:v', '1', '-vf', 'scale=64:36', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
  assert.strictEqual(r.status, 0, r.stderr);
  return r.stdout;
};
const mean = (b) => b.reduce((s, v) => s + v, 0) / b.length;
const variance = (b) => {
  const m = mean(b);
  return b.reduce((s, v) => s + (v - m) ** 2, 0) / b.length;
};

/** mux.test.js と同じ形の録画（灰色のカーテン 1 秒 → 色の帯 6 秒）と声（6 秒） */
function setupMux(titleCard) {
  const studio = studioWithPw('v036-mux');
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.video = { slug: 'rec', role: 'customer', fresh: true, voice: { character: 'テスト太郎', style: 'ノーマル' }, steps: [{ say: SAY, do: 'goto', path: '/login' }] };
  if (titleCard !== undefined) s.video.titleCard = titleCard;
  writeScenario(studio, s);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  const r = ff([
    '-y', '-v', 'error',
    '-f', 'lavfi', '-i', `color=c=0x7f7f7f:s=${W}x${H}:r=25:d=1`,
    '-f', 'lavfi', '-i', `smptebars=s=${W}x${H}:r=25:d=6`,
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]',
    '-c:v', 'libvpx', '-b:v', '1M', '-t', '7', path.join(work, 'rec.webm'),
  ]);
  assert.strictEqual(r.status, 0, r.stderr);
  const w = makeWav('あ'.repeat(64));
  fs.writeFileSync(path.join(work, 'rec.wav'), w.buf);
  fs.writeFileSync(path.join(work, 'narration.json'), JSON.stringify({ voice: { engine: 'voicevox', character: 'テスト太郎', style: 'ノーマル', styleId: 101 }, lines: [{ index: 0, say: SAY, sec: 6, wav: 'work/tts/01.wav' }], totalSec: 6 }));
  fs.writeFileSync(path.join(work, 'credit.json'), JSON.stringify({ credit: 'VOICEVOX:テスト太郎' }));
  fs.writeFileSync(path.join(work, 'rec.timing.json'), JSON.stringify({ slug: 'rec', viewport: { width: W, height: H }, firstPaintSec: 1.1, lastStepEndSec: 7.0, steps: [], hideChecks: [] }));
  return { studio, work, mp4: path.join(studio, 'output', 'rec.mp4'), poster: path.join(studio, 'output', 'rec.poster.jpg'), guideTitle: s.guide.title, wavSec: w.sec };
}

test('0.3.6 E mux: 先頭 2.5 秒はタイトルの画面（白地に文字）・その後に本編・声はタイトルの後から・長さは本編＋2.5 秒・poster は本編の 1 コマ', { skip }, async () => {
  const c = setupMux(undefined);
  const r = await runAsync('mux.mjs', ['--studio', c.studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, new RegExp(`タイトルの画面: 最初の 2\\.5 秒に「${c.guideTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}」`));
  const d = durOf(c.mp4);
  assert.ok(Math.abs(d - (5.9 + 2.5)) < 0.15, `長さ ${d}（本編 5.9 ＋ タイトル 2.5）`);
  // 先頭のフレームを切り出す: 0.2 秒・1.2 秒はタイトル（ほぼ白・文字があるので単色ではない）・同じ画面のまま
  const t0 = grayAt(c.mp4, 0.2);
  const t1 = grayAt(c.mp4, 1.2);
  assert.ok(mean(t0) > 220, `タイトルの画面は白地（平均 ${mean(t0)}）`);
  assert.ok(variance(t0) > 4, `タイトルの画面に文字がある（分散 ${variance(t0)}）`);
  assert.ok(mean(t0.map((v, i) => Math.abs(v - t1[i]))) < 2, 'タイトルの間は画面が変わらない');
  // 2.5 秒の後は本編（色の帯。タイトルとはっきり違う）
  const body = grayAt(c.mp4, 3.0);
  assert.ok(mean(body.map((v, i) => Math.abs(v - t0[i]))) > 30, '2.5 秒の後は本編の画面');
  assert.ok(mean(body) < 200, `本編は白地ではない（平均 ${mean(body)}）`);
  // 声: タイトルの間（0〜2.3 秒）は無音・その後は声がある
  const silent = maxVolume(c.mp4, 0, 2.3);
  assert.ok(silent === -Infinity || silent < -60, `タイトルの間の音 ${silent} dB`);
  const voiced = maxVolume(c.mp4, 2.7, 3);
  assert.ok(voiced !== null && voiced > -40, `タイトルの後の声 ${voiced} dB`);
  // poster はタイトルではなく本編（白地でない）
  const pv = ff(['-v', 'error', '-i', c.poster, '-vf', 'scale=64:36', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']).stdout;
  assert.ok(mean(pv) < 200, `poster は本編の 1 コマ（平均 ${mean(pv)}）`);
  // 形はそろっている（h264・yuv420p・幅と高さ・aac）・一時ファイルを残さない
  const info = ff(['-hide_banner', '-i', c.mp4]).stderr;
  assert.match(info, /Video: h264[^\n]*yuv420p[^\n]*640x360/);
  assert.match(info, /25 fps/);
  assert.match(info, /Audio: aac/);
  assert.deepStrictEqual(fs.readdirSync(c.work).filter((f) => f.startsWith('.')), [], '一時ファイルが残っています');
});

test('0.3.6 E mux: "titleCard": false ならタイトルの画面を付けない（先頭から本編・長さは本編だけ）', { skip }, async () => {
  const c = setupMux(false);
  const r = await runAsync('mux.mjs', ['--studio', c.studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /タイトルの画面: なし（titleCard: false）/);
  const d = durOf(c.mp4);
  assert.ok(Math.abs(d - 5.9) < 0.15, `長さ ${d}`);
  assert.ok(mean(grayAt(c.mp4, 0.2)) < 200, '先頭から本編');
});

// ---------------------------------------------------------------- 0.3.8: 声がタイトルの間から始まらない（v038.test.js の契約。mux で mp4 を作る分はここ）
// この Mac の ffmpeg-static は 6.0 で、0.3.7 の adelay でもすき間が出ない。すき間が出る版（6.1 以降）で graph を確かめるのは v038.test.js の Homebrew の検査
const { MAX_GAP_SEC, audioGaps } = require('./fixtures/audio-gaps.js');

test('0.3.8 mux: タイトルあり → mp4 の音の時刻にすき間が無い（隣との差 0.05 秒以下）・鳴り始めは 2.5 秒前後（ffmpeg-static で測る）', { skip }, async () => {
  const c = setupMux(undefined);
  const r = await runAsync('mux.mjs', ['--studio', c.studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  const a = audioGaps(FF, c.mp4);
  assert.ok(a.maxGap <= MAX_GAP_SEC, `音の時刻に ${a.maxGap.toFixed(3)} 秒のすき間（${a.gapAt} 秒のあと）`);
  assert.ok(a.pts[0] < 0.05, `音の最初の時刻 ${a.pts[0]}`);
  assert.ok(a.silenceStarts.length >= 1 && a.silenceStarts[0] < 0.05, `頭が無音ではない（silence_start ${a.silenceStarts.join(',')}）`);
  assert.ok(a.silenceEnds.length >= 1 && Math.abs(a.silenceEnds[0] - 2.5) < 0.15, `鳴り始め ${a.silenceEnds.join(',')}（タイトル 2.5 秒）`);
});

test('0.3.8 mux: "titleCard": false → 音は前と同じく頭から（最初の時刻 0・頭に無音が無い・すき間が無い）', { skip }, async () => {
  const c = setupMux(false);
  const r = await runAsync('mux.mjs', ['--studio', c.studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  const a = audioGaps(FF, c.mp4);
  assert.ok(a.maxGap <= MAX_GAP_SEC, `音の時刻に ${a.maxGap.toFixed(3)} 秒のすき間`);
  assert.ok(a.pts[0] < 0.05, `音の最初の時刻 ${a.pts[0]}`);
  assert.ok(!a.silenceStarts.some((s) => s < 0.3), `頭に無音がある（silence_start ${a.silenceStarts.join(',')}）`);
  const head = maxVolume(c.mp4, 0, 0.3);
  assert.ok(head !== null && head > -40, `頭の 0.3 秒の声 ${head} dB`);
});
