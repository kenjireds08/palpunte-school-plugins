#!/usr/bin/env node
/**
 * 0.2.4 章ごとの動画（台本の videos[]）と point（指すだけ）のテスト。
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/videos.test.js
 *   narrate → record → mux → build を通すテストは TORISETSU_PW_ROOT が無いと skip。相手は 127.0.0.1 の架空アプリと偽 VOICEVOX だけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { LIB_URL, PW_SKIP, SCRIPTS, SKILL, tmpDir, studioWithPw, writeScenario, readJson, run, exampleScenario, startTestApp } = require('./helpers.js');
const { startFakeVoicevox } = require('./fixtures/fake-voicevox.js');
const { runAsync } = require('./fixtures/run-async.js');

const lib = () => import(LIB_URL);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const CUTS = ['01-list', '02-detail', '03-staff'];
const VOICE = { character: 'テスト太郎', style: 'ノーマル' };

/** ひな形の台本の video を、章 1・章 2 の 2 本の videos に書き換える */
function twoVideos(baseUrl = 'http://127.0.0.1:3000/', mutate) {
  const s = exampleScenario(baseUrl);
  delete s.video;
  s.videos = [
    {
      id: 'borrow',
      chapter: 1,
      title: '利用者の借りる流れ',
      role: 'customer',
      maxSec: 30,
      voice: VOICE,
      steps: [
        { say: 'ログインの画面です。', do: 'goto', path: '/login' },
        { say: '利用者としてログインします。', do: 'click', target: { role: 'button', name: '利用者としてログイン' } },
        { sleep: 0.8, do: 'waitFor', path: '/items' },
      ],
    },
    {
      id: 'staff',
      chapter: 2,
      title: 'スタッフの画面',
      role: 'customer',
      maxSec: 30,
      voice: { character: 'テスト花子', style: 'ノーマル' },
      steps: [
        { say: 'デモの管理者で入ります。', do: 'goto', path: '/demo-login' },
        { sleep: 0.8, do: 'click', target: { role: 'button', name: '管理者としてデモでログイン' } },
        { say: '消すボタンは押さずに指すだけです。', do: 'goto', path: '/danger' },
        { sleep: 1.0, do: 'point', target: { role: 'button', name: '削除（デモ）' } },
      ],
    },
  ];
  if (mutate) mutate(s);
  return s;
}

const where = (errs) => errs.map((e) => `${e.where}|${e.key}`);

// ---------------------------------------------------------------- 台本の形

test('0.2.4 videos: 2 本（章 1・章 2）は誤り 0。loadScenario は videos が正本・video は 1 本目（互換）・slug は id・videoMode', async () => {
  const { validateScenario, loadScenario } = await lib();
  const s = twoVideos();
  assert.deepStrictEqual(validateScenario(s), []);
  const dir = tmpDir('v024-load');
  writeScenario(dir, s);
  const o = loadScenario(dir);
  assert.strictEqual(o.videoMode, 'multi');
  assert.deepStrictEqual(o.videos.map((v) => [v.slug, v.chapter, v.fresh, v.viewport, v.maxSec]), [['borrow', 1, true, 'video', 30], ['staff', 2, true, 'video', 30]]);
  assert.strictEqual(o.video, o.videos[0], 'out.video = videos[0]');
  assert.ok(!Object.keys(o).includes('video'), '互換の video は数えない形（台本の形を変えない）');
  // 1 本の video の台本: videos は [video]・数えない形・ファイルの形は 0.2.3 と同じ
  const d1 = tmpDir('v024-load1');
  writeScenario(d1, exampleScenario('http://127.0.0.1:3000/'));
  const o1 = loadScenario(d1);
  assert.strictEqual(o1.videoMode, 'single');
  assert.deepStrictEqual(o1.videos, [o1.video]);
  assert.ok(!Object.keys(o1).includes('videos'));
  assert.deepStrictEqual(validateScenario(JSON.parse(JSON.stringify(o1))), [], '読み込んだ台本を JSON にしても video と videos が両方にならない');
});

test('0.2.4 videos の NG: video と両方・空・id の重複・章の範囲外・同じ章に 2 本・1 本 150 秒・合計 300 秒（タイトルの画面を含む。0.3.6）・題名なし・slug を書いた・知らないキー', async () => {
  const { validateScenario } = await lib();
  const cases = [
    [(s) => (s.video = exampleScenario('http://127.0.0.1:3000/').video), '(台本)|videos'],
    [(s) => (s.videos = []), 'videos|videos'],
    [(s) => (s.videos[1].id = 'borrow'), 'videos[borrow]|id'],
    [(s) => (s.videos[1].chapter = 3), 'videos[staff]|chapter'],
    [(s) => (s.videos[1].chapter = 0), 'videos[staff]|chapter'],
    [(s) => (s.videos[1].chapter = '2'), 'videos[staff]|chapter'],
    [(s) => (s.videos[1].chapter = 1), 'videos[staff]|chapter'],
    // 0.3.6: 1 本はタイトルの画面 2.5 秒と合わせて 150 秒まで（maxSec は 147.5 まで。旧=合計 90 秒まで・61＋30＝91 で NG）
    [(s) => (s.videos[0].maxSec = 147.6), 'videos[borrow]|maxSec'],
    [(s) => delete s.videos[0].title, 'videos[borrow]|title'],
    [(s) => (s.videos[0].slug = 'x'), 'videos[borrow]|slug'],
    [(s) => (s.videos[0].id = 'Bad Id'), 'videos[Bad Id]|id'],
    [(s) => delete s.videos[1].voice, 'videos[staff]|voice'],
    [(s) => (s.videos[1].steps[0].do = 'click'), 'videos[staff].steps[0]|do'],
  ];
  for (const [mut, want] of cases) {
    const s = twoVideos();
    mut(s);
    const w = where(validateScenario(s));
    assert.ok(w.includes(want), `${want} が出ない: ${JSON.stringify(w)}`);
  }
  const edge = twoVideos();
  edge.videos[0].maxSec = 147.5;
  assert.deepStrictEqual(validateScenario(edge), [], '1 本 147.5 秒＋タイトル 2.5 秒＝150 秒ちょうどは OK');
  const noTitle = twoVideos();
  noTitle.videos[0].titleCard = false;
  noTitle.videos[0].maxSec = 150;
  assert.deepStrictEqual(validateScenario(noTitle), [], 'titleCard: false なら maxSec 150 秒まで');
  // maxSec を省くと 45 秒で数える。合計はタイトルの画面も入れて 300 秒まで（0.3.6。旧=90 秒）
  const ok = twoVideos();
  for (const v of ok.videos) delete v.maxSec;
  assert.deepStrictEqual(validateScenario(ok), []);
  const three = twoVideos();
  three.guide.chapters.push({ title: '3 章', cuts: ['01-list'] });
  three.videos.push({ ...three.videos[0], id: 'third', chapter: 3 });
  for (const v of three.videos) v.maxSec = 97.5;
  assert.deepStrictEqual(validateScenario(three), [], '3 本 ×（97.5＋2.5）＝300 秒ちょうどは OK');
  three.videos[2].maxSec = 97.6;
  assert.ok(where(validateScenario(three)).includes('videos|maxSec'), '300 秒を超えると NG');
  for (const v of three.videos) v.titleCard = false;
  for (const v of three.videos) v.maxSec = 100;
  assert.deepStrictEqual(validateScenario(three), [], 'タイトルの無い 3 本 × 100 秒＝300 秒ちょうどは OK');
});

test('0.2.4 point: 押さないボタン（forbid.buttons）も、見るだけのページ（viewOnly）でも指せる。click なら NG のまま。語彙表と VERBS に point', async () => {
  const { validateScenario, VERBS } = await lib();
  assert.ok(VERBS.includes('point'));
  const s = twoVideos();
  s.forbid.viewOnly = ['/danger'];
  assert.deepStrictEqual(validateScenario(s), [], 'point は forbid.buttons の「削除」を指しても・viewOnly のページでも OK');
  s.cuts[0].steps.push({ do: 'point', target: { role: 'button', name: '削除' } });
  assert.deepStrictEqual(validateScenario(s), [], 'カットでも使える（scrollTo と同じ）');
  const bad = twoVideos();
  bad.videos[1].steps[3] = { sleep: 1.0, do: 'click', target: { role: 'button', name: '削除（デモ）' } };
  assert.ok(where(validateScenario(bad)).includes('videos[staff].steps[3]|target'), 'click なら押さないボタンで NG');
  const bad2 = twoVideos();
  bad2.videos[1].steps[3].value = 'x';
  assert.ok(where(validateScenario(bad2)).includes('videos[staff].steps[3]|value'), 'point の引数は target だけ');
  const md = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  assert.match(md, /\| `point` \| `target` \|/);
});

test('0.2.4→0.3.0 videoWarnings: 押してよいボタン（app.allowConfirm）を押す動画が 2 本 → 注意 1 件（validate も「注意:」・終了コード 0）。1 本なら 0・ログインは数えない', async () => {
  const { videoWarnings: allWarnings, validateScenario } = await lib();
  // この見本の staff 動画は /demo-login から始まる（動画の最初の画面の注意は別のテストで見る）。ここでは押す数の注意（where: videos）だけを見る
  const videoWarnings = (sc) => allWarnings(sc).filter((x) => x.where === 'videos');
  const s = twoVideos();
  s.app.allowConfirm = ['この内容で予約する', '予約を確定する'];
  assert.deepStrictEqual(videoWarnings(s), [], 'ログインのボタンは確定に数えない');
  s.videos[0].steps.push({ sleep: 1.0, do: 'click', target: { role: 'button', name: 'この内容で予約する' } });
  assert.deepStrictEqual(videoWarnings(s), [], '1 本だけなら注意しない');
  s.videos[1].steps.push({ sleep: 1.0, do: 'click', target: { role: 'button', name: '予約を確定する' } });
  assert.deepStrictEqual(validateScenario(s), []);
  const w = videoWarnings(s);
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.strictEqual(w[0].where, 'videos');
  assert.match(w[0].message, /borrow「この内容で予約する」・staff「予約を確定する」/);
  assert.match(w[0].message, /動画全体で 1 件/);
  const dir = tmpDir('v024-warn');
  writeScenario(dir, s);
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /動画 2 本（章 1 に borrow・章 2 に staff）/);
  assert.match(r.stdout, /^注意: videos: 押してよいボタン（app.allowConfirm）を押す動画が 2 本/m);
});

test('0.2.4 videoFiles・selectVideos: 1 本の video は 0.2.3 と同じ名前・videos は <id>. 始まり・--only は 1 本・知らない id は終了コード 1', async () => {
  const { videoFiles, selectVideos, loadScenario, TorisetsuError } = await lib();
  const d1 = tmpDir('v024-files1');
  writeScenario(d1, exampleScenario('http://127.0.0.1:3000/'));
  const o1 = loadScenario(d1);
  const f1 = videoFiles(d1, o1, o1.video);
  assert.strictEqual(path.relative(d1, f1.narration), path.join('work', 'narration.json'));
  assert.strictEqual(path.relative(d1, f1.credit), path.join('work', 'credit.json'));
  assert.strictEqual(path.relative(d1, f1.tts), path.join('work', 'tts'));
  assert.strictEqual(f1.where, 'video.steps');
  const d2 = tmpDir('v024-files2');
  writeScenario(d2, twoVideos());
  const o2 = loadScenario(d2);
  const f2 = videoFiles(d2, o2, o2.videos[1]);
  assert.strictEqual(path.relative(d2, f2.narration), path.join('work', 'staff.narration.json'));
  assert.strictEqual(path.relative(d2, f2.credit), path.join('work', 'staff.credit.json'));
  assert.strictEqual(path.relative(d2, f2.tts), path.join('work', 'tts', 'staff'));
  assert.strictEqual(path.relative(d2, f2.mp4), path.join('output', 'staff.mp4'));
  assert.strictEqual(f2.where, 'videos[staff].steps');
  assert.deepStrictEqual(selectVideos(o2, undefined).map((v) => v.slug), ['borrow', 'staff']);
  assert.deepStrictEqual(selectVideos(o2, 'staff').map((v) => v.slug), ['staff']);
  assert.throws(() => selectVideos(o2, 'nope'), (e) => e instanceof TorisetsuError && e.code === 1 && /borrow・staff/.test(e.message));
  assert.throws(() => selectVideos(o2, true), (e) => e instanceof TorisetsuError && e.code === 1);
});

test('0.2.4 silentGaps: 声が終わってから次の声まで（声の手順の残り＋間の手順）・最後の声のあとも 1 つ・audioSec が無ければ sec − 0.6', async () => {
  const { silentGaps } = await import(require('node:url').pathToFileURL(path.join(SCRIPTS, 'record.mjs')).href);
  const steps = [
    { index: 0, sec: 3.0 },
    { index: 1, sec: 1.7 },
    { index: 2, sec: 1.5 },
    { index: 3, sec: 2.6 },
  ];
  const lines = [
    { index: 0, sec: 3.0, audioSec: 2.4 },
    { index: 3, sec: 2.6 },
  ];
  assert.deepStrictEqual(silentGaps(steps, lines), [
    { afterStep: 0, sec: 3.8 },
    { afterStep: 3, sec: 0.6 },
  ]);
  assert.deepStrictEqual(silentGaps([{ index: 0, sec: 1 }], []), [], '声が無ければ空');
});

// ---------------------------------------------------------------- 道具（narrate → record → mux → build）

let app;
let fake;
test.before(async () => {
  fake = await startFakeVoicevox();
  if (!PW_SKIP) app = await startTestApp();
});
test.after(async () => {
  if (fake) await fake.close();
  if (app) await app.close();
});
const env = () => ({ TORISETSU_VOICE_BASE_URL: fake.url });

test('0.2.4 narrate: videos は 1 本ずつ <id>.narration.json・<id>.credit.json・tts/<id>/NN.wav（声は動画ごと）・0.2.3 の名前は書かない・--only は 1 本', async () => {
  const dir = tmpDir('v024-narrate');
  writeScenario(dir, twoVideos());
  const r = await runAsync('narrate.mjs', ['--studio', dir], { env: env() });
  assert.strictEqual(r.status, 0, r.out);
  const work = path.join(dir, 'work');
  for (const id of ['borrow', 'staff']) {
    const nar = readJson(path.join(work, `${id}.narration.json`));
    assert.ok(nar.lines.length === 2 && nar.lines.every((l) => l.wav.startsWith(`work/tts/${id}/`)), JSON.stringify(nar.lines));
    for (const l of nar.lines) assert.ok(fs.existsSync(path.join(dir, l.wav)), l.wav);
    assert.ok(fs.existsSync(path.join(work, `${id}.wav`)));
  }
  assert.deepStrictEqual(readJson(path.join(work, 'borrow.credit.json')), { credit: 'VOICEVOX:テスト太郎' });
  assert.deepStrictEqual(readJson(path.join(work, 'staff.credit.json')), { credit: 'VOICEVOX:テスト花子' });
  assert.ok(!fs.existsSync(path.join(work, 'narration.json')), '1 本の動画の名前は書かない');
  assert.ok(!fs.existsSync(path.join(work, 'credit.json')));
  assert.match(r.stdout, /--- 動画 borrow（利用者の借りる流れ・章 1）/);
  assert.match(r.stdout, /声を作った動画: borrow・staff（2 本）/);
  // --only: その 1 本だけ作り直す（もう 1 本のファイルは触らない）
  const before = fs.statSync(path.join(work, 'borrow.narration.json')).mtimeMs;
  fs.rmSync(path.join(work, 'staff.narration.json'));
  const r2 = await runAsync('narrate.mjs', ['--studio', dir, '--only', 'staff'], { env: env() });
  assert.strictEqual(r2.status, 0, r2.out);
  assert.ok(fs.existsSync(path.join(work, 'staff.narration.json')));
  assert.strictEqual(fs.statSync(path.join(work, 'borrow.narration.json')).mtimeMs, before);
  const r3 = await runAsync('narrate.mjs', ['--studio', dir, '--only', 'nope'], { env: env() });
  assert.strictEqual(r3.status, 1, r3.out);
  assert.match(r3.out, /この台本の動画: borrow・staff/);
});

test('0.2.4 narrate → record → mux → build: 2 本をそれぞれ新しいログインで録り、point は押さない（危ないボタンへの POST 0）・章 1 と章 2 の先頭に 1 本ずつ・1 ファイル版は data:・クレジットは 2 つ', { skip: PW_SKIP, timeout: 300000 }, async () => {
  const studio = studioWithPw('v024-e2e');
  writeScenario(studio, twoVideos(app.url));
  fs.mkdirSync(path.join(studio, 'output'), { recursive: true });
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  for (const c of CUTS) fs.writeFileSync(path.join(studio, 'output', `${c}.png`), PNG);
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({ customerName: '利用者 999' }));
  const n = await runAsync('narrate.mjs', ['--studio', studio], { env: env() });
  assert.strictEqual(n.status, 0, n.out);
  const login0 = app.counts.login;
  const demo0 = app.counts.demoLogin;
  const rec = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(rec.status, 0, rec.out);
  assert.strictEqual(app.counts.login - login0, 1, '動画 1 本目で利用者のログイン 1 回');
  assert.strictEqual(app.counts.demoLogin - demo0, 1, '動画 2 本目で管理者のデモログイン 1 回（それぞれ新しいログイン）');
  assert.ok(!app.counts.danger, 'point は押さない（危ないボタンへの POST 0）');
  assert.match(rec.stdout, /録画した動画: borrow・staff（2 本）・確定を押した動画: なし/);
  assert.match(rec.stdout, /声の無い間: 最長 \d+\.\d 秒（videos\[borrow\]\.steps\[\d\] の声のあと）/);
  const work = path.join(studio, 'work');
  const t2 = readJson(path.join(work, 'staff.timing.json'));
  const pt = t2.actions.find((a) => a.step === 3);
  assert.ok(pt && pt.point === true && pt.kind === 'point', JSON.stringify(t2.actions));
  assert.ok(Array.isArray(t2.silentGaps) && t2.silentGaps.length === 2, JSON.stringify(t2.silentGaps));
  assert.ok(fs.existsSync(path.join(work, 'borrow.webm')) && fs.existsSync(path.join(work, 'staff.webm')));

  const m = await runAsync('mux.mjs', ['--studio', studio]);
  assert.strictEqual(m.status, 0, m.out);
  for (const id of ['borrow', 'staff']) assert.ok(fs.statSync(path.join(studio, 'output', `${id}.mp4`)).size > 1000, id);
  assert.match(m.stdout, /合わせた動画: output\/borrow\.mp4・output\/staff\.mp4（2 本）/);

  const b = await runAsync('build.mjs', ['--studio', studio]);
  assert.strictEqual(b.status, 0, b.out);
  assert.match(b.stdout, /動画: 2 本入れました（章 1 の先頭に output\/borrow\.mp4・poster (あり|なし)／章 2 の先頭に output\/staff\.mp4/);
  const html = fs.readFileSync(path.join(studio, 'output', 'index.html'), 'utf8');
  const chapters = [...html.matchAll(/<section class="chapter" id="ch-\d">([\s\S]*?)<\/section>/g)].map((x) => x[1]);
  assert.strictEqual(chapters.length, 2);
  for (const [i, id] of [[0, 'borrow'], [1, 'staff']]) {
    const ch = chapters[i];
    assert.strictEqual((ch.match(/<video/g) || []).length, 1, `章 ${i + 1} に 1 本`);
    assert.match(ch, new RegExp(`src="${id}\\.mp4"`));
    assert.ok(ch.indexOf('<video') < ch.indexOf('<article'), '章の先頭（最初の画像より前）');
  }
  assert.ok(chapters[1].indexOf('chapter-lead') < chapters[1].indexOf('<video'), '章の説明（lead）の後');
  assert.match(chapters[0], /<p>利用者の借りる流れの動画（音声つき・約\d+秒）<\/p>/);
  assert.match(html, /<p class="credit">音声 VOICEVOX:テスト太郎・VOICEVOX:テスト花子<\/p>/);
  const single = fs.readFileSync(path.join(studio, 'single', 'torisetsu.html'), 'utf8');
  assert.strictEqual((single.match(/<video[^>]*src="data:video\/mp4;base64,/g) || []).length, 2);

  // 1 ファイル版をブラウザで開くと、2 本とも読み込める
  const { launchBrowser } = await import(LIB_URL);
  const { browser } = await launchBrowser(studio);
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`file://${path.join(studio, 'single', 'torisetsu.html')}`);
    await page.waitForFunction(() => [...document.querySelectorAll('video')].every((v) => v.readyState >= 1), null, { timeout: 20000 });
    const durs = await page.evaluate(() => [...document.querySelectorAll('video')].map((v) => v.duration));
    assert.strictEqual(durs.length, 2);
    assert.ok(durs.every((d) => d > 1), JSON.stringify(durs));
  } finally {
    await browser.close();
  }

  // --only: 1 本だけ録り直す（もう 1 本の録画は消さない・ログインはその 1 本ぶんだけ）
  const keep = fs.statSync(path.join(work, 'borrow.webm')).mtimeMs;
  const demo1 = app.counts.demoLogin;
  const login1 = app.counts.login;
  const r2 = await runAsync('record.mjs', ['--studio', studio, '--only', 'staff']);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.strictEqual(app.counts.demoLogin - demo1, 1);
  assert.strictEqual(app.counts.login - login1, 0);
  assert.strictEqual(fs.statSync(path.join(work, 'borrow.webm')).mtimeMs, keep);
});

test('0.2.4 build: 前の回の動画の退避は、どの動画の mp4・poster も残す（videos の全部）', () => {
  const dir = tmpDir('v024-stale');
  writeScenario(dir, twoVideos());
  fs.mkdirSync(path.join(dir, 'output'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  for (const c of CUTS) fs.writeFileSync(path.join(dir, 'output', `${c}.png`), PNG);
  fs.writeFileSync(path.join(dir, 'state', 'session.json'), JSON.stringify({ customerName: '利用者 007' }));
  for (const id of ['borrow', 'staff', 'old']) {
    fs.writeFileSync(path.join(dir, 'output', `${id}.mp4`), Buffer.from('not-a-real-mp4'));
    fs.writeFileSync(path.join(dir, 'output', `${id}.poster.jpg`), PNG);
  }
  fs.writeFileSync(path.join(dir, 'work', 'borrow.credit.json'), JSON.stringify({ credit: 'VOICEVOX:テスト太郎' }));
  fs.writeFileSync(path.join(dir, 'work', 'staff.credit.json'), JSON.stringify({ credit: 'VOICEVOX:テスト太郎' }));
  const r = run('build.mjs', ['--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  for (const f of ['borrow.mp4', 'borrow.poster.jpg', 'staff.mp4', 'staff.poster.jpg']) assert.ok(fs.existsSync(path.join(dir, 'output', f)), f);
  assert.ok(!fs.existsSync(path.join(dir, 'output', 'old.mp4')), '台本に無い動画は退避する');
  const html = fs.readFileSync(path.join(dir, 'output', 'index.html'), 'utf8');
  assert.match(html, /<p class="credit">音声 VOICEVOX:テスト太郎<\/p>/, '同じクレジットは 1 つにまとめる');
  // credit が無い動画があれば終了コード 2（その動画の narrate --only を出す）
  fs.rmSync(path.join(dir, 'work', 'staff.credit.json'));
  const r2 = run('build.mjs', ['--studio', dir]);
  assert.strictEqual(r2.status, 2, r2.out);
  assert.match(r2.out, /work\/staff\.credit\.json/);
  assert.match(r2.out, /narrate\.mjs" --only staff/); // 0.3.7: パスは引用符つき
});
