#!/usr/bin/env node
/**
 * 0.3.5 のテスト: 見えていない対象に枠を付けない（静止画の marks・動画の point）・point の枠を見せる時間で声の無い間を伸ばしすぎない・
 * 声の無い point が続く台本に検証が「注意:」を出す・版 0.3.5。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v035.test.js
 *   TORISETSU_PW_ROOT が無いと shoot・record のテストは skip。検証と文書の検査は常に動く。相手は 127.0.0.1 に立てたこのファイルのページだけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { PW_SKIP, SKILL, tmpDir, studioWithPw, exampleScenario, writeScenario, readJson, run } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const record = () => import(pathToFileURL(path.join(SKILL, 'scripts', 'record.mjs')).href);
const voice = { character: 'テスト太郎', style: 'ノーマル' };

// ---------------------------------------------------------------- 見本の画面（127.0.0.1）

/** point の枠の見張り: .ts-frame.ts-point が画面の中に濃く（opacity 0.9 以上）出ていた時間を、出た順に /seen へ送る（0.3.4 のテストと同じ） */
const FRAME_WATCH = `<script>
(() => {
  const ms = [];
  let last = performance.now();
  let sent = '';
  const tick = () => {
    const now = performance.now();
    const dt = now - last;
    last = now;
    document.querySelectorAll('.ts-frame.ts-point').forEach((f) => {
      if (!f.dataset.tsN) f.dataset.tsN = String(ms.push(0));
      const r = f.getBoundingClientRect();
      const inView = r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      if (inView && Number(getComputedStyle(f).opacity) >= 0.9) ms[Number(f.dataset.tsN) - 1] += dt;
    });
    const q = ms.map((v) => Math.round(v)).join(',');
    if (q !== sent) {
      sent = q;
      fetch('/seen?ms=' + q).catch(() => {});
    }
  };
  setInterval(tick, 40);
})();
</script>`;

const TABLE = (pad) => `<table style="border-collapse:collapse;margin-top:${pad}px"><thead><tr>
<th style="height:36px;padding:0 12px">社員番号</th><th style="height:36px;padding:0 12px">総労働時間</th><th style="height:36px;padding:0 12px">残業時間</th>
</tr></thead><tbody><tr><td>A001</td><td>160</td><td>12</td></tr><tr><td>A002</td><td>152</td><td>4</td></tr></tbody></table>`;

const PAGES = {
  // 高さの決まったカードの中で、表の見出しの行が下の境目で半分ほど切れている（overflow: clip。使う人も Playwright のスクロールも中を動かせない。
  // overflow: hidden だと Playwright の scrollIntoViewIfNeeded がカードの中を動かして見出しを出してしまう。予行のカードは動かなかった）
  '/card': `<h1 style="margin:0 0 20px">集計の画面</h1>
<section style="height:150px;overflow:clip;border:1px solid #ccc;padding:0 12px">
<h2 style="margin:0;height:135px;line-height:135px">月次の集計</h2>${TABLE(0)}</section>
<p>カードの下の文</p>${FRAME_WATCH}`,
  // 同じ形で、カードが中だけスクロールできる（overflow: auto）。見出しの行はカードの見える範囲の外（下）にある
  '/cardscroll': `<h1 style="margin:0 0 20px">集計の画面</h1>
<section id="box" style="height:150px;overflow:auto;border:1px solid #ccc;padding:0 12px">
<h2 style="margin:0;height:400px">月次の集計</h2>${TABLE(0)}<div style="height:200px"></div></section>
<p>カードの下の文</p>`,
  // 上に固定のヘッダー（高さ 60px）。長いページの途中にボタン、すぐ下に説明の文、その下に表。説明の文へ scrollTo すると
  // （文はヘッダーの下に出る）、すぐ上のボタンは画面の中のままヘッダーの下に隠れる
  '/header': `<header style="position:fixed;top:0;left:0;right:0;height:60px;background:#fff;border-bottom:1px solid #ccc;z-index:10;display:flex;align-items:center;padding:0 16px">2026年10月12日のヘッダー</header>
<div style="height:900px"></div>
<button type="button" style="display:block;width:280px;height:40px;margin:0">記録詳細</button>
<p style="margin:20px 0 0">プレビューの説明</p>
<div style="height:100px"></div>
${TABLE(0)}
<div style="height:1200px"></div>`,
  // 行全体をリンクにする透明な覆い（a の position: absolute; inset: 0）の下の見出し（見た目は隠れていない）・白い覆いの下の見出し（隠れている）
  '/overlay': `<h1>お知らせ</h1>
<div style="position:relative;border:1px solid #ccc;padding:12px"><h3>題名のカード</h3><p>説明</p><a href="/x" aria-label="開く" style="position:absolute;inset:0"></a></div>
<div style="position:relative;margin-top:20px;padding:12px"><h3>白い覆いの下</h3><div style="position:absolute;inset:0;background:#fff"></div></div>`,
  // ページの一番上の見出しに、固定のヘッダーが重なっている（スクロールしても出てこない）
  '/covered': `<header style="position:fixed;top:0;left:0;right:0;height:70px;background:#fff;border-bottom:1px solid #ccc;z-index:10">上の帯</header>
<h2 style="margin:0;padding:8px 0;height:40px">今月の予定</h2>
<p style="margin-top:80px">本文</p>
<div style="height:600px"></div>
<button type="button" style="width:120px;height:40px">保存の説明</button>
<div style="height:800px"></div>${FRAME_WATCH}`,
  // 0.3.4 のテストと同じ形の休日の設定の画面（上に小さい曜日のボタン、ずっと下に日付のボタン）
  '/holidays': `<h1>休日の設定</h1>
<section><button type="button" style="width:88px;height:42px">日</button> <button type="button" style="width:88px;height:42px">月</button></section>
<div style="height:1400px"></div>
<section><button type="button" style="width:90px;height:90px">15</button></section>
<div style="height:600px"></div>${FRAME_WATCH}`,
};

function startApp() {
  const log = [];
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/favicon.ico') {
      res.writeHead(404);
      return res.end();
    }
    log.push(`${req.method} ${u.pathname}${u.search}`);
    if (u.pathname === '/seen') {
      res.writeHead(204);
      return res.end();
    }
    const body = PAGES[u.pathname];
    if (body === undefined) {
      res.writeHead(404);
      return res.end();
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>見本</title><style>body{margin:0;padding:16px;font:16px sans-serif}</style></head><body>${body}</body></html>`);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ url: `http://127.0.0.1:${port}/`, log, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

let app;
test.before(async () => {
  if (skip) return;
  app = await startApp();
});
test.after(async () => {
  if (app) await app.close();
});

/** 役 viewer（ログインしない）・カット 1 枚の台本 */
function cutScenario(baseUrl, start, marks, more = []) {
  const s = exampleScenario(baseUrl);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: start }] } };
  s.forbid = { buttons: ['削除'] };
  s.cuts = [{ slug: '01-cut', role: 'viewer', title: 'カット', steps: [{ do: 'goto', path: start }, ...more], marks }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-cut'] }] };
  delete s.video;
  delete s.videos;
  return s;
}
const shoot = (studio) => runAsync('shoot.mjs', ['--studio', studio], { timeout: 180000 });
const marksJson = (studio) => readJson(path.join(studio, 'work', 'shoot-tmp', '01-cut.marks.json'));

// ---------------------------------------------------------------- A: 見えていない対象に枠を付けない（静止画）

test('A shoot: 高さの決まったカード（overflow: clip）の中で切れている表の見出しには枠を付けず、外して「見えないので外しました」・外した枠に数える', { skip }, async () => {
  const studio = studioWithPw('v035-a-card');
  writeScenario(studio, cutScenario(app.url, '/card', [
    { n: 1, target: { role: 'heading', name: '集計の画面' }, label: '画面の名前です。' },
    { n: 2, target: { role: 'columnheader', name: '総労働時間' }, label: '従業員ごとの労働時間が並びます。' },
  ]));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const notes = r.stdout.split('\n').filter((l) => l.startsWith('注意: 01-cut の枠 2（columnheader「総労働時間」）が見えないので外しました'));
  assert.strictEqual(notes.length, 1, r.stdout);
  assert.match(r.stdout, /^外した枠: 1 件（01-cut の枠 2（columnheader「総労働時間」））$/m);
  assert.match(r.stdout, /撮りました: output\/01-cut\.png（カット・枠 1・外した枠 1）/);
  const mj = marksJson(studio);
  assert.deepStrictEqual(mj.dropped, [1]);
  assert.strictEqual(mj.marks.length, 1);
  assert.strictEqual(mj.marks[0].n, null, '残った枠が 1 つなら番号の丸は付けない');
  assert.deepStrictEqual(readJson(path.join(studio, 'work', 'marks', '01-cut.json')).dropped, [1]);
  // build はその枠の説明を載せない（0.3.1 の外した枠と同じ扱い）
  const b = run('build.mjs', ['--studio', studio]);
  assert.strictEqual(b.status, 0, b.out);
  const html = fs.readFileSync(path.join(studio, 'output', 'index.html'), 'utf8');
  assert.ok(html.includes('画面の名前です。'));
  assert.ok(!html.includes('従業員ごとの労働時間が並びます。'), '外した枠の説明が HTML に残っている');
});

test('A shoot: 中だけスクロールできるカード（overflow: auto）の中の表の見出しは、カードの中を動かして見える所で枠を付ける（外さない）', { skip }, async () => {
  const studio = studioWithPw('v035-a-cardscroll');
  writeScenario(studio, cutScenario(app.url, '/cardscroll', [
    { n: 1, target: { role: 'heading', name: '集計の画面' }, label: '画面の名前です。' },
    { n: 2, target: { role: 'columnheader', name: '総労働時間' }, label: '従業員ごとの労働時間が並びます。' },
  ]));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /^外した枠: なし$/m);
  assert.doesNotMatch(r.stdout, /見えないので外しました/);
  const mj = marksJson(studio);
  assert.strictEqual(mj.marks.length, 2);
  // カードの見える範囲: 見出し h1（16px の余白＋約 37px＋下 20px）の下から高さ 150px。枠の対象はその中に入っている
  const th = mj.marks.find((m) => m.n === 2).box;
  const h1 = mj.marks.find((m) => m.n === 1).box;
  const cardTop = h1.y + h1.height + 20;
  assert.ok(th.y >= cardTop - 1 && th.y + th.height <= cardTop + 152, `カードの見える範囲（${cardTop}〜${cardTop + 152}）の外: ${JSON.stringify(th)}`);
});

test('A shoot: 固定ヘッダー（高さ 60px）の下に入った対象は、帯の分だけずらして見える所で枠を付ける（枠がヘッダーの文字を囲まない）', { skip }, async () => {
  const studio = studioWithPw('v035-a-header');
  writeScenario(studio, cutScenario(app.url, '/header', [
    { n: 1, target: { role: 'button', name: '記録詳細' }, label: '日ごとの記録を表示します。' },
    { n: 2, target: { role: 'columnheader', name: '総労働時間' }, label: '従業員ごとの労働時間が並びます。' },
  ], [{ do: 'scrollTo', target: { text: 'プレビューの説明' } }]));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /^外した枠: なし$/m);
  const mj = marksJson(studio);
  assert.strictEqual(mj.marks.length, 2);
  for (const m of mj.marks) {
    assert.ok(m.box.y >= 60, `枠 ${m.n} が固定ヘッダー（0〜60px）にかかっている: ${JSON.stringify(m.box)}`);
    assert.ok(m.box.y + m.box.height <= mj.viewport.height, `枠 ${m.n} が画面の下からはみ出している: ${JSON.stringify(m.box)}`);
  }
});

test('A shoot: スクロールしても固定の帯の下から出てこない対象（ページの一番上）は外して「見えないので外しました」', { skip }, async () => {
  const studio = studioWithPw('v035-a-covered');
  writeScenario(studio, cutScenario(app.url, '/covered', [
    { n: 1, target: { role: 'heading', name: '今月の予定' }, label: '今月の予定の見出しです。' },
    { n: 2, target: { text: '本文' }, label: '本文です。' },
  ]));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(r.stdout.split('\n').some((l) => l.startsWith('注意: 01-cut の枠 1（heading「今月の予定」）が見えないので外しました')), r.stdout);
  assert.match(r.stdout, /^外した枠: 1 件（01-cut の枠 1（heading「今月の予定」））$/m);
  assert.deepStrictEqual(marksJson(studio).dropped, [0]);
});

test('A shoot: 透明な覆い（行全体のリンク）の下の見出しは見えているので外さない・白い覆いの下の見出しは外す', { skip }, async () => {
  const studio = studioWithPw('v035-a-overlay');
  writeScenario(studio, cutScenario(app.url, '/overlay', [
    { n: 1, target: { role: 'heading', name: '題名のカード' }, label: 'カードの題名です。' },
    { n: 2, target: { role: 'heading', name: '白い覆いの下' }, label: '隠れた見出しです。' },
    { n: 3, target: { role: 'link', name: '開く' }, label: 'カードを押すと開きます。' },
  ]));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /^外した枠: 1 件（01-cut の枠 2（heading「白い覆いの下」））$/m);
  assert.ok(r.stdout.split('\n').some((l) => l.startsWith('注意: 01-cut の枠 2（heading「白い覆いの下」）が見えないので外しました（ほかの要素が重なっています）')), r.stdout);
  const mj = marksJson(studio);
  assert.deepStrictEqual(mj.marks.map((m) => m.n), [1, 3]);
});

// ---------------------------------------------------------------- A: 見えていない対象に枠を付けない（動画の point）

/** 動画 1 本の台本と、声の原稿（偽物の長さ）を置く。lines は [手順の番号, 文, 秒] */
function videoStudio(prefix, start, steps, lines) {
  const studio = studioWithPw(prefix);
  const s = exampleScenario(app.url);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: start }] } };
  s.forbid = { buttons: ['削除'], viewOnly: [start] };
  s.cuts = [{ slug: '01-v', role: 'viewer', title: '画面', steps: [{ do: 'goto', path: start }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-v'] }] };
  delete s.video;
  s.videos = [{ id: 'v', chapter: 1, title: '画面', role: 'viewer', maxSec: 40, voice, steps }];
  writeScenario(studio, s);
  const v = run('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(v.status, 0, v.out);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'v.narration.json'), JSON.stringify({
    voice: { engine: 'voicevox', ...voice, styleId: 101 },
    lines: lines.map(([index, say, sec], k) => ({ index, say, sec, audioSec: sec - 0.6, wav: `work/tts/v/${String(k + 1).padStart(2, '0')}.wav` })),
    totalSec: 20,
  }));
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({}));
  return { studio, v };
}
const seenFrames = () => {
  const seen = app.log.filter((l) => l.startsWith('GET /seen?ms='));
  return seen.length ? seen[seen.length - 1].slice('GET /seen?ms='.length).split(',').filter(Boolean).map(Number) : [];
};

test('A record: 高さの決まったカードの中で切れている表の見出しを point しても赤い枠を出さず、「注意:」を出して先へ進む（止めない）', { skip }, async () => {
  const SAY1 = 'ここに従業員ごとの労働時間が並びます。';
  const SAY2 = 'カードの下にも説明があります。';
  const { studio } = videoStudio('v035-a-rec-card', '/card', [
    { sleep: 0.3, do: 'goto', path: '/card' },
    { say: SAY1, do: 'point', target: { role: 'columnheader', name: '総労働時間' } },
    { say: SAY2, do: 'point', target: { text: 'カードの下の文' } },
  ], [[1, SAY1, 3], [2, SAY2, 3]]);
  app.log.length = 0;
  const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(r.stdout.split('\n').some((l) => l.startsWith('注意: videos[v].steps[1]: columnheader「総労働時間」が見えないので、赤い枠を出しませんでした')), r.stdout);
  const ms = seenFrames();
  assert.strictEqual(ms.length, 1, `赤い枠は見える 2 つ目の point の 1 つだけ: ${ms}`);
  const t = readJson(path.join(studio, 'work', 'v.timing.json'));
  assert.ok(!t.actions.some((a) => a.step === 1 && a.kind === 'point'), `見えない対象に枠の記録がある: ${JSON.stringify(t.actions)}`);
  assert.ok(t.actions.some((a) => a.step === 2 && a.kind === 'point'), JSON.stringify(t.actions));
});

test('A record: 固定の帯の下から出てこない見出しを point しても赤い枠を出さず「注意:」・見える対象の枠は出す', { skip }, async () => {
  const SAY1 = '上に今月の予定の見出しがあります。';
  const SAY2 = 'ここを押すと保存できます。';
  const { studio } = videoStudio('v035-a-rec-covered', '/covered', [
    { sleep: 0.3, do: 'goto', path: '/covered' },
    { say: SAY1, do: 'point', target: { role: 'heading', name: '今月の予定' } },
    { say: SAY2, do: 'point', target: { role: 'button', name: '保存の説明' } },
  ], [[1, SAY1, 3], [2, SAY2, 3]]);
  app.log.length = 0;
  const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(r.stdout.split('\n').some((l) => l.startsWith('注意: videos[v].steps[1]: heading「今月の予定」が見えないので、赤い枠を出しませんでした')), r.stdout);
  const ms = seenFrames();
  assert.strictEqual(ms.length, 1, `赤い枠は保存の説明の 1 つだけ: ${ms}`);
  assert.ok(ms[0] >= 1000, `見える対象の枠の時間が短い: ${ms}`);
});

// ---------------------------------------------------------------- B: 声の無い間（point の枠を見せる時間）

test('B stepLengthSec: 3 つ目の引数で見せ時間（tail）を変えられる・省略は今までどおり 0.4 秒', async () => {
  const m = await record();
  assert.strictEqual(m.stepLengthSec(1, 2160), 2.6, '省略は今まで（0.4 秒の見せ時間）');
  assert.strictEqual(m.stepLengthSec(1, 2160, 0), 2.2, '見せ時間なしは操作の時間を 0.1 秒に切り上げるだけ');
  assert.strictEqual(m.stepLengthSec(5, 2160, 0), 5, '収まれば台本のまま');
});

test('B pointStepSec: 枠を見せる時間で伸ばすときは見せ時間を足さない（枠そのものが見せ時間）・操作だけで伸びるときは今までどおり', async () => {
  const m = await record();
  // 予行（0.3.4）の形: 1 秒の point で、カーソルを動かし終えて枠を出すまで 0.81 秒 → 0.81 + 1.35 秒
  const held = m.pointHoldBusyMs(0, 810, 810);
  assert.strictEqual(m.pointStepSec(1, held, true), 2.2, `0.3.4 は ${m.stepLengthSec(1, held)} 秒`);
  assert.ok(m.pointStepSec(1, held, true) * 1000 - 810 >= 1000 + 160, '枠を出してから手順の終わりまで、濃く見える 1 秒（出始めの 0.16 秒を含めて）を残す');
  assert.strictEqual(m.pointStepSec(1, 3000, false), m.stepLengthSec(1, 3000), '操作だけで伸びるときは今までどおり');
  assert.strictEqual(m.pointStepSec(5, held, true), 5, '長い手順（声の手順）は伸ばさない');
});

test('B 無音の見込み: 声の手順のあとに 1 秒の point が 1 つ（予行の gym 管理の形）なら、声の無い間は 3 秒を超えない（0.3.4 は 3.26 秒）', async () => {
  const m = await record();
  // 予行の timing.json から: 声 4.04 秒の手順（台本 4.7 秒）→ 1 秒の point（枠を出すまで 0.81 秒）→ 声の手順
  const stepLog = [
    { index: 0, sec: 4.7 },
    { index: 1, sec: m.pointStepSec(1, m.pointHoldBusyMs(0, 810, 810), true) },
    { index: 2, sec: 4.6 },
  ];
  const lines = [{ index: 0, sec: 4.7, audioSec: 4.043 }, { index: 2, sec: 4.6, audioSec: 3.979 }];
  const gap = m.silentGaps(stepLog, lines)[0];
  assert.ok(gap.sec <= m.SILENT_GAP_WARN_SEC, `声の無い間 ${gap.sec} 秒`);
  const old = m.silentGaps([stepLog[0], { index: 1, sec: m.stepLengthSec(1, m.pointHoldBusyMs(0, 810, 810)) }, stepLog[2]], lines)[0];
  assert.ok(gap.sec < old.sec, `0.3.4（${old.sec} 秒）より短い: ${gap.sec} 秒`);
});

test('B record: 1 秒の point の枠は 1 秒以上見えたまま、その手順は 2.2 秒以下（0.3.4 は 2.6 秒）', { skip }, async () => {
  const SAY = '日付を押すと、その日は休みになります。';
  const { studio } = videoStudio('v035-b-hold', '/holidays', [
    { sleep: 0.3, do: 'goto', path: '/holidays' },
    { sleep: 1, do: 'point', target: { role: 'button', name: '日' } },
    { say: SAY, do: 'point', target: { role: 'button', name: '15' } },
  ], [[2, SAY, 3]]);
  app.log.length = 0;
  const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  const ms = seenFrames();
  assert.strictEqual(ms.length, 2, `point の枠は 2 つ: ${ms}`);
  for (const [i, v] of ms.entries()) assert.ok(v >= 1000, `${i + 1} つ目の枠が画面の中に濃く出ていた時間が短い: ${v} ms（全部 ${ms}）`);
  const t = readJson(path.join(studio, 'work', 'v.timing.json'));
  const st1 = t.steps.find((s) => s.index === 1);
  assert.ok(st1.sec <= 2.2, `1 秒の point の手順が ${st1.sec} 秒`);
  assert.match(r.stdout, /videos\[v\]\.steps\[1\]: 操作と赤い枠を見せる時間で .* 秒かかるので、1\.0 秒を .* 秒に伸ばしました/);
});

// ---------------------------------------------------------------- B: 声の無い point が続く台本の注意（検証）

function pointVideoScenario(steps) {
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/holidays' }] } };
  s.forbid = { buttons: ['削除'], viewOnly: ['/holidays'] };
  s.cuts = [{ slug: '01-v', role: 'viewer', title: '画面', steps: [{ do: 'goto', path: '/holidays' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-v'] }] };
  delete s.video;
  s.videos = [{ id: 'hol', chapter: 1, title: '画面', role: 'viewer', maxSec: 40, voice, steps }];
  return s;
}

test('B validate: 声の無い point が 2 つ続くと「注意:」（1 つの say にまとめる）・終了コードは 0', () => {
  const dir = tmpDir('v035-b-warn');
  writeScenario(dir, pointVideoScenario([
    { sleep: 0.3, do: 'goto', path: '/holidays' },
    { say: '休日の設定の画面です。', do: 'point', target: { role: 'heading', name: '休日の設定' } },
    { sleep: 1, do: 'point', target: { role: 'button', name: '日' } },
    { sleep: 1, do: 'point', target: { role: 'button', name: '15' } },
  ]));
  const v = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(v.status, 0, v.out);
  // 0.3.6: 「声の無い point」の注意は「声の無い手順（goto・click・point・sleep など）」に広げた（文も変えた。v036.test.js の F）
  const lines = v.out.split('\n').filter((l) => l.includes('声の無い手順が'));
  assert.strictEqual(lines.length, 1, v.out);
  assert.match(lines[0], /^注意: videos\[hol\]\.steps\[2\]: 動画 hol の steps\[2\]〜steps\[3\] は声の無い手順が 2 つ続きます（point・point）。.*1 つの say にまとめるか、片方に say を付けて/);
});

test('B validate: 声の無い point が 1 つずつ（間に声の手順）なら注意しない', () => {
  const dir = tmpDir('v035-b-nowarn');
  writeScenario(dir, pointVideoScenario([
    { sleep: 0.3, do: 'goto', path: '/holidays' },
    { sleep: 1, do: 'point', target: { role: 'button', name: '日' } },
    { say: '日付を押すと休みになります。', do: 'point', target: { role: 'button', name: '15' } },
    { sleep: 1, do: 'point', target: { role: 'button', name: '月' } },
  ]));
  const v = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(v.status, 0, v.out);
  assert.doesNotMatch(v.out, /声の無い手順が/);
});

// ---------------------------------------------------------------- C: 版と文書

// 0.4.0 で版を上げた（旧=VERSION 0.3.9・「0.3.9 より前なら」）。その前に 0.3.9 で版を上げた（旧=VERSION 0.3.8・「0.3.8 より前なら」）。その前に 0.3.8 で版を上げた（旧=VERSION 0.3.7・「0.3.7 より前なら」。その前=0.3.6・0.3.5）。0.4.0 の版の検査は v040-pick-date.test.js
test('C 版: VERSION は 0.4.0・SKILL.md の版の確認も 0.4.0（「0.4.0 より前なら」。0.4.0 で上げた）・180 行以下', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.4 より前なら/);
  assert.ok(skill.split('\n').length <= 180, `${skill.split('\n').length} 行`);
  assert.match(skill, /見えないので外しました/, 'SKILL.md: shoot の「見えないので外しました」も撮り直さず外した枠に書く');
});

test('C scenario.md: marks・point は見えていない対象に枠を付けない（0.3.5）・point の枠の時間・声の無い point の注意', () => {
  const md = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  assert.match(md, /見えないので外しました/);
  assert.match(md, /見えないので、赤い枠を出しませんでした/);
  assert.match(md, /声の無い手順（say の無い goto・click・point・sleep など）が 2 つ以上続く/); // 0.3.6: 旧=「声の無い point が 2 つ以上続く」
  assert.doesNotMatch(md, /約 1\.4 秒は次の手順へ進まない。`sleep` の短い手順はその分だけ伸びる/);
});
