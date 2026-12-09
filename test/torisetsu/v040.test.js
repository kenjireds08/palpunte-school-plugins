#!/usr/bin/env node
/**
 * 0.4.0 前半（T1・T2）のテスト: 無音と読み込み中の写真を直した件。
 *   A 待ちの直し: requestTracker が status の届いた時刻（respondedAt）を控え、fetch・xhr は status から BODY_GRACE_MS（1000ms）
 *     たてば本文が終わっていなくても終わった扱い。書き込みの done も status で判定。上限に当たったら終わっていない要求を注意で出す
 *     （あるアプリは画面ごとにログインの確かめを送って返事の本文を読まず、Chromium が requestfinished を出さないので、押すたびに
 *     上限の 10 秒まで待っていた）
 *   B 読み込み中を撮らない: goto のあとも waitScreenQuiet で待つ（since は goto の直前）。shoot は枠を測る前に、見えている
 *     読み込み中の印（短い文字の「読み込み中」など・aria-busy・role="progressbar"・台本の app.loadingText）が消えるのを 5 秒まで待ち、
 *     残れば撮らずに止める（終了コード 3）。app.ignoreLoading: true で外せる。record は止めずに注意だけ
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040.test.js
 *   TORISETSU_PW_ROOT が無いとブラウザを使うテストは skip。ソースと文書の検査は常に動く。
 *   相手は 127.0.0.1 に立てたこのファイルのページだけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { LIB_URL, PW_SKIP, SKILL, SCRIPTS, tmpDir, studioWithPw, exampleScenario, writeScenario, run } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const voice = { character: 'テスト太郎', style: 'ノーマル' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const page = (title, body, script = '') =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title>
<style>html,body{margin:0;background:#fff;font-size:16px}#box{position:absolute;left:0;top:200px;width:200px;height:100px}</style></head>
<body><h1>${title}</h1>${body}<script>${script}</script></body></html>`;

// 押すと要求を出す画面（①〜④・上限）。out に結果を描く
const PAGES = {
  // ① 本文を読まない fetch（ログインの確かめと同じ形）を出して、すぐ描く
  '/unread': page('本文を読まない', '<button id="b">読む</button><p id="out">まだ</p>', `b.onclick=()=>{fetch('/api/unread',{cache:'no-store'});out.textContent='押しました';};`),
  // ② status が 1.5 秒遅れ、本文を 800ms かけて受けてから描く
  '/slowbody': page('本文が遅い', '<button id="b">読む</button><p id="out">まだ</p>', `b.onclick=()=>{fetch('/api/slow-body',{cache:'no-store'}).then((r)=>r.text()).then((t)=>{out.textContent='届いた '+t.length;});};`),
  // ③ status のあと本文を読まず、800ms 後に別の描画をする
  '/statusonly': page('状態だけ', '<button id="b">読む</button><p id="out">まだ</p>', `b.onclick=()=>{fetch('/api/unread',{cache:'no-store'}).then(()=>setTimeout(()=>{out.textContent='あとで描いた';},800));};`),
  // ④ 本文を読まない POST（書き込み）
  '/post': page('送る', '<button id="b">試す</button><p id="out">まだ</p>', `b.onclick=()=>{fetch('/api/post-unread',{method:'POST',body:'x'});out.textContent='出しました';};`),
  // 上限: 返事が来ない要求（クエリに合鍵の形の値）
  '/hang': page('返事が来ない', '<button id="b">読む</button><p id="out">まだ</p>', `b.onclick=()=>{fetch('/api/hang?token=SECRET123',{cache:'no-store'});out.textContent='待っています';};`),
  // goto のあとに、データを取りに行くあいだ「読み込み中…」を出し、届いたら緑の箱と一覧に置き換える（goto だけのカット）
  '/late': page(
    'スタッフ一覧',
    '<div id="list"><p>読み込み中…</p></div>',
    `fetch('/api/data',{cache:'no-store'}).then((r)=>r.json()).then((d)=>{list.innerHTML='<ul>'+d.names.map((n)=>'<li>'+n+'</li>').join('')+'</ul><div id="box" style="background:#00a000"></div>';});`,
  ),
  // いつも出ている「読み込み中」（行き止まりの確かめ）
  '/always': page('いつもの表示', '<p>一覧</p><span class="note">読み込み中</span><p id="end">下の文</p>'),
  // 台本の app.loadingText の言葉だけが出ている
  '/custom': page('独自の言葉', '<p>一覧</p><div>データを取得しています</div><p id="end">下の文</p>'),
  // 止めない印: display:none・visibility:hidden・画面の外・長い文の中の「読み込み中」
  '/quiet-signs': page(
    '止めない印',
    '<p style="display:none">読み込み中</p><p style="visibility:hidden">Loading</p><p style="position:absolute;top:3000px">読み込み中</p>' +
      '<p>予約の一覧を読み込み中に別の画面へ移ると、もう一度はじめから読み込みますので、そのままお待ちください。</p><p id="end">下の文</p>',
  ),
  '/busy': page('aria-busy', '<section aria-busy="true"><p>一覧</p></section><p id="end">下の文</p>'),
  '/progress': page('progressbar', '<div role="progressbar" style="width:100px;height:8px;background:#ccc"></div><p id="end">下の文</p>'),
};

function startApp() {
  const counts = { slowBody: 0, post: 0 };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (PAGES[u.pathname]) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(PAGES[u.pathname]);
    }
    if (u.pathname === '/api/unread') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end('{"ok":true}');
    }
    if (u.pathname === '/api/post-unread') {
      counts.post++;
      req.resume();
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end('{"ok":true}');
    }
    if (u.pathname === '/api/slow-body') {
      counts.slowBody++;
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        res.flushHeaders(); // status を本文より先に出す
        let n = 0;
        const t = setInterval(() => {
          n++;
          res.write('x'.repeat(100));
          if (n >= 4) {
            clearInterval(t);
            res.end();
          }
        }, 200);
      }, 1500);
      return;
    }
    if (u.pathname === '/api/data') {
      setTimeout(() => {
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ names: ['山田', '佐藤'] }));
      }, 300);
      return;
    }
    if (u.pathname === '/api/hang') return; // 返事をしない
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ url: `http://127.0.0.1:${port}/`, counts, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

let app;
let m;
let browser;
test.before(async () => {
  if (skip) return;
  app = await startApp();
  m = await import(LIB_URL);
  ({ browser } = await m.launchBrowser(studioWithPw('v040-launch')));
});
test.after(async () => {
  if (browser) await browser.close();
  if (app) await app.close();
});

/** ログインしない役 viewer の台本（mutate で手を入れる） */
function scenarioFor(pathname, mutate) {
  const s = exampleScenario(app.url);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: pathname }] } };
  s.forbid = { buttons: ['削除'], paths: ['/settings'] };
  s.hide = [];
  s.cuts = [{ slug: '01-v040', role: 'viewer', title: '画面', steps: [{ do: 'goto', path: pathname }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-v040'] }] };
  delete s.video;
  delete s.videos;
  if (mutate) mutate(s);
  return s;
}
function studioFor(prefix, pathname, mutate) {
  const studio = studioWithPw(prefix);
  writeScenario(studio, scenarioFor(pathname, mutate));
  return studio;
}

/** 架空アプリの画面を開き、押して待つ（lib の runSteps。afterClick の settled を返す） */
async function pressAndWait(lib, pathname, opts = {}) {
  const studio = studioFor(`v040-${pathname.slice(1)}`, pathname);
  const scenario = lib.loadScenario(studio);
  const r = await lib.openRole('viewer', { browser, scenario, studio, fresh: true });
  try {
    const seen = { settled: null, timeouts: [] };
    await lib.runSteps(r.page, [{ do: 'goto', path: pathname }], { scenario, studio, vars: {}, where: 'w' });
    const t0 = Date.now();
    await lib.runSteps(r.page, [{ do: 'click', target: { role: 'button' } }], {
      scenario,
      studio,
      vars: {},
      where: 'cuts[t].steps',
      ...(opts.settle ? { settleAfterClick: opts.settle } : {}),
      hooks: { afterClick: ({ settled }) => (seen.settled = settled), onQuietTimeout: ({ settled }) => seen.timeouts.push(settled) },
    });
    const ms = Date.now() - t0;
    const out = await r.page.locator('#out').innerText();
    return { ...seen, ms, out };
  } finally {
    await r.context.close();
  }
}

// ---------------------------------------------------------------- A: 待ちの直し（T1）

test('A①: 本文を読まない fetch を出す画面で、押してから 2 秒以内に戻る（上限 10 秒まで待たない）', { skip }, async () => {
  const x = await pressAndWait(m, '/unread');
  assert.strictEqual(x.settled.timedOut, false, JSON.stringify(x.settled));
  assert.ok(x.settled.ms < 2000, `待ちが ${x.settled.ms}ms（2 秒以内のはず）`);
  assert.ok(x.ms < 2500, `押してから戻るまで ${x.ms}ms`);
  assert.strictEqual(x.out, '押しました');
  assert.deepStrictEqual(x.timeouts, []);
});

test('A②: status が 1.5 秒遅れ、本文を 800ms かけて受けて描く画面で、描いた文字が出たあとに戻る', { skip }, async () => {
  const x = await pressAndWait(m, '/slowbody');
  assert.match(x.out, /^届いた 400$/, `戻ったとき画面は「${x.out}」（描く前に戻っています）`);
  assert.strictEqual(x.settled.timedOut, false);
  // 対照の変異版と同じ待ち方（quietMs 250）でも、本物は描いたあとに戻る
  const y = await pressAndWait(m, '/slowbody', { settle: { minMs: 300, quietMs: 250, maxMs: 10000 } });
  assert.match(y.out, /^届いた 400$/, `quietMs 250 のとき戻った画面は「${y.out}」`);
});

test('A③: status のあと本文を読まず 800ms 後に描く画面でも、描いたあとに戻る（猶予 1000ms 以内の描画は待てる）・上限まで待たない', { skip }, async () => {
  const x = await pressAndWait(m, '/statusonly');
  assert.strictEqual(x.out, 'あとで描いた', `戻ったとき画面は「${x.out}」（描く前に戻っています）`);
  assert.strictEqual(x.settled.timedOut, false, '上限まで待っています');
  assert.ok(x.settled.ms < 4000, `待ちが ${x.settled.ms}ms`);
});

test('A④: 本文を読まない POST で「返事を待ちきれませんでした」と誤って出さない（done は status で判定）', { skip }, async () => {
  const before = app.counts.post;
  const x = await pressAndWait(m, '/post');
  assert.strictEqual(app.counts.post, before + 1);
  assert.strictEqual(x.settled.timedOut, false);
  assert.strictEqual(x.settled.writes.length, 1);
  assert.strictEqual(x.settled.writes[0].done, true);
  assert.strictEqual(x.settled.writes[0].status, 200);
  const line = m.confirmLine('06-x', '試す', x.settled);
  assert.doesNotMatch(line, /待ちきれませんでした/);
  assert.match(line, /アプリが受け付けました/);
});

test('A 上限: 返事が来ない要求で上限に当たると onQuietTimeout に終わっていない要求（種類・パスだけ・秒）が渡り、注意の文にクエリが出ない', { skip }, async () => {
  const x = await pressAndWait(m, '/hang', { settle: { minMs: 0, quietMs: 250, maxMs: 1500 } });
  assert.strictEqual(x.settled.timedOut, true);
  assert.strictEqual(x.timeouts.length, 1);
  const p = x.settled.pending.find((r) => r.path === '/api/hang');
  assert.ok(p, JSON.stringify(x.settled.pending));
  assert.strictEqual(p.type, 'fetch');
  assert.ok(p.sec >= 1 && p.sec < 5, String(p.sec));
  const text = m.quietTimeoutText(x.settled);
  assert.match(text, /終わっていない通信: fetch \/api\/hang（\d+\.\d 秒）/);
  assert.match(text, /目で確かめてください/);
  assert.doesNotMatch(text, /SECRET123|token/);
});

test('A quietTimeoutText: 上限に当たっていない・終わっていない要求が無いときは null。4 件目からは「ほか N 件」', async () => {
  const lib = await import(LIB_URL);
  assert.strictEqual(lib.BODY_GRACE_MS, 1000);
  assert.strictEqual(lib.quietTimeoutText({ ms: 900, timedOut: false, pending: [] }), null);
  assert.strictEqual(lib.quietTimeoutText({ ms: 10000, timedOut: true, pending: [] }), null);
  const four = [1, 2, 3, 4].map((i) => ({ type: 'fetch', path: `/a${i}`, sec: 10.04 }));
  const t = lib.quietTimeoutText({ ms: 10012, timedOut: true, pending: four });
  assert.match(t, /^画面が 10 秒たっても落ち着かないので/);
  assert.match(t, /fetch \/a1（10\.0 秒）・fetch \/a2（10\.0 秒）・fetch \/a3（10\.0 秒） ほか 1 件/);
  assert.doesNotMatch(t, /\/a4/);
});

/** スキルを一時フォルダへ写し、BODY_GRACE_MS を 0 にした変異版の lib を読む（②が猶予を本当に見ていることの確かめ） */
async function noGraceLib() {
  const dir = path.join(tmpDir('v040-mutant'), 'torisetsu');
  fs.cpSync(SKILL, dir, { recursive: true });
  const f = path.join(dir, 'scripts', 'lib.mjs');
  const src = fs.readFileSync(f, 'utf8');
  assert.strictEqual(src.split('export const BODY_GRACE_MS = 1000;').length, 2, 'BODY_GRACE_MS の定義がちょうど 1 か所あるはず');
  fs.writeFileSync(f, src.replace('export const BODY_GRACE_MS = 1000;', 'export const BODY_GRACE_MS = 0;'));
  return import(pathToFileURL(f).href);
}

test('A② 対照: 猶予を 0 にした変異版では、本文を受け終わる前（描く前）に戻る（②が猶予を見分けていること）', { skip }, async () => {
  const mutant = await noGraceLib();
  // quietMs を 250 にして、猶予 0 なら status＋約 0.25 秒で戻る（描くのは status＋0.8 秒。並列の負荷でも差が出るように）
  const x = await pressAndWait(mutant, '/slowbody', { settle: { minMs: 300, quietMs: 250, maxMs: 10000 } });
  assert.strictEqual(x.out, 'まだ', `変異版でも描いたあとに戻りました（${x.out}）`);
});

// ---------------------------------------------------------------- B: 読み込み中を撮らない（T2）

test('B runSteps: goto だけで、load のあとデータを取りに行く画面も、読み込み中が消えて一覧が出てから戻る', { skip }, async () => {
  const studio = studioFor('v040-late', '/late');
  const scenario = m.loadScenario(studio);
  const r = await m.openRole('viewer', { browser, scenario, studio, fresh: true });
  try {
    await m.runSteps(r.page, [{ do: 'goto', path: '/late' }], { scenario, studio, vars: {}, where: 'w' });
    const text = await r.page.evaluate(() => document.body.innerText);
    assert.doesNotMatch(text, /読み込み中/);
    assert.match(text, /山田/);
  } finally {
    await r.context.close();
  }
});

test('B loadingSigns: 見えている短い「読み込み中」・aria-busy・role=progressbar・台本の loadingText を拾い、隠れたもの・画面の外・長い文の中は拾わない・ignoreLoading で外す', { skip }, async () => {
  const studio = studioFor('v040-signs', '/always');
  const scenario = m.loadScenario(studio);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const p = await ctx.newPage();
    const at = async (pathname, sc = scenario) => {
      await p.goto(new URL(pathname, app.url).href);
      return m.loadingSigns(p, sc);
    };
    assert.deepStrictEqual(await at('/always'), ['「読み込み中」']);
    assert.deepStrictEqual(await at('/quiet-signs'), []);
    assert.deepStrictEqual(await at('/busy'), ['aria-busy="true" の <section>']);
    assert.deepStrictEqual(await at('/progress'), ['進み具合の棒（role="progressbar" の <div>）']);
    assert.deepStrictEqual(await at('/custom'), [], '台本に書いていない言葉は拾わない');
    assert.deepStrictEqual(await at('/custom', { ...scenario, app: { ...scenario.app, loadingText: ['データを取得しています'] } }), ['「データを取得しています」']);
    assert.deepStrictEqual(await at('/always', { ...scenario, app: { ...scenario.app, ignoreLoading: true } }), []);
    const lw = await m.waitLoadingGone(p, scenario, { maxMs: 300 });
    assert.deepStrictEqual(lw.left, ['「読み込み中」']);
    assert.ok(lw.ms >= 300 && lw.ms < 2000, String(lw.ms));
  } finally {
    await ctx.close();
  }
});

/** 画像の点の色（[r, g, b]） */
async function pixel(file, x, y) {
  const ctx = await browser.newContext();
  try {
    const p = await ctx.newPage();
    const url = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
    return await p.evaluate(
      async ({ url, x, y }) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        return Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3));
      },
      { url, x, y },
    );
  } finally {
    await ctx.close();
  }
}
const shoot = (studio) => runAsync('shoot.mjs', ['--studio', studio], { timeout: 180000 });
const shotFile = (studio) => path.join(studio, 'output', '01-v040.png');

test('B shoot: goto だけのカットで、データが届いて描かれた画面を撮る（緑の箱が写る・読み込み中の文字は写らない）', { skip }, async () => {
  const studio = studioFor('v040-shoot-late', '/late');
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const s = JSON.parse(fs.readFileSync(path.join(studio, 'scenario.json'), 'utf8'));
  const scale = s.viewports?.desktop?.scale ?? m.loadScenario(studio).viewports.desktop.scale ?? 1;
  const c = await pixel(shotFile(studio), Math.round(100 * scale), Math.round(250 * scale));
  assert.ok(Math.abs(c[0] - 0) <= 24 && Math.abs(c[1] - 160) <= 24 && Math.abs(c[2] - 0) <= 24, `箱の位置の色が ${c}（緑のはず。読み込み中のまま撮っています）`);
  assert.doesNotMatch(r.out, /読み込み中/);
});

test('B shoot: いつも出ている「読み込み中」は 5 秒待っても消えないので、撮らずに終了コード 3・何が起きたかと逃げ道（ignoreLoading）を出す・画像なし', { skip }, async () => {
  const studio = studioFor('v040-shoot-always', '/always');
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /cuts\[01-v040\]: 画面に読み込み中の表示（「読み込み中」）が 5 秒たっても残っているので、撮らずに止めました/);
  assert.match(r.stderr, /少し待ってから、同じ依頼をもう一度送ってください/);
  assert.match(r.stderr, /"ignoreLoading": true/);
  assert.strictEqual(fs.existsSync(shotFile(studio)), false, '画像を出しています');
});

test('B shoot: 台本の app.ignoreLoading: true なら、いつも出ている「読み込み中」があっても撮る（終了コード 0）', { skip }, async () => {
  const studio = studioFor('v040-shoot-ignore', '/always', (s) => (s.app.ignoreLoading = true));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.existsSync(shotFile(studio)));
});

test('B shoot: 台本の app.loadingText の言葉が残っていれば止める（終了コード 3）／止めない印だけの画面は撮る（終了コード 0）', { skip }, async () => {
  const a = studioFor('v040-shoot-custom', '/custom', (s) => (s.app.loadingText = ['データを取得しています']));
  const ra = await shoot(a);
  assert.strictEqual(ra.status, 3, ra.out);
  assert.match(ra.stderr, /読み込み中の表示（「データを取得しています」）/);
  const b = studioFor('v040-shoot-quiet', '/quiet-signs');
  const rb = await shoot(b);
  assert.strictEqual(rb.status, 0, rb.out);
});

test('B record: 読み込み中が写っている手順は「注意:」の 1 行だけで止めない（終了コード 0・録画がある）', { skip }, async () => {
  const studio = studioFor('v040-rec', '/always');
  const s = JSON.parse(fs.readFileSync(path.join(studio, 'scenario.json'), 'utf8'));
  const SAY1 = '画面を開きます。';
  const SAY2 = '下の文を見ます。';
  s.videos = [
    { id: 'ld', chapter: 1, title: '読み込み中の画面', role: 'viewer', maxSec: 30, voice, steps: [{ say: SAY1, do: 'goto', path: '/always' }, { say: SAY2, do: 'point', target: { text: '下の文' } }] },
  ];
  writeScenario(studio, s);
  const v = run('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(v.status, 0, v.out);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(
    path.join(work, 'ld.narration.json'),
    JSON.stringify({
      voice: { engine: 'voicevox', ...voice, styleId: 101 },
      lines: [
        { index: 0, say: SAY1, sec: 1.2, wav: 'work/tts/ld/01.wav' },
        { index: 1, say: SAY2, sec: 1.2, wav: 'work/tts/ld/02.wav' },
      ],
      totalSec: 2.4,
    }),
  );
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({}));
  const r = await runAsync(path.join(SCRIPTS, 'record.mjs'), ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /注意: video(s\[\w+\])?\.steps\[0\]: 画面に読み込み中の表示（「読み込み中」）が写っています。録画は止めずに続けました/);
  assert.strictEqual(r.stdout.split('画面に読み込み中の表示').length - 1, 1, '同じ印の注意は 1 回だけ（手順 1 の point でも同じ表示が写っている）');
  assert.ok(fs.statSync(path.join(work, 'ld.webm')).size > 1000, '録画がある');
});

// ---------------------------------------------------------------- 台本の検証・ソース・文書（ブラウザなし）

test('validate: app.loadingText（30 文字以内の文字の配列・5 つまで）と app.ignoreLoading（真偽）を受け付け、形の違いは NG', async () => {
  const lib = await import(LIB_URL);
  const base = exampleScenario('http://127.0.0.1:3000/');
  const ok = { ...base, app: { ...base.app, loadingText: ['データを取得しています'], ignoreLoading: false } };
  assert.deepStrictEqual(lib.validateScenario(ok), lib.validateScenario(base));
  const msgs = (app) => JSON.stringify(lib.validateScenario({ ...base, app: { ...base.app, ...app } }));
  assert.match(msgs({ loadingText: 'データ' }), /loadingText/);
  assert.match(msgs({ loadingText: [''] }), /loadingText/);
  assert.match(msgs({ loadingText: ['あ'.repeat(31)] }), /30 文字以内/);
  assert.match(msgs({ loadingText: ['a', 'b', 'c', 'd', 'e', 'f'] }), /5 つまで/);
  assert.match(msgs({ ignoreLoading: 'yes' }), /ignoreLoading/);
});

test('ソース: goto は追跡を goto の前に張って since を取り、goto のあとに waitScreenQuiet を通す・shoot は枠を測る前に waitLoadingGone', () => {
  const lib = fs.readFileSync(path.join(SCRIPTS, 'lib.mjs'), 'utf8');
  assert.match(lib, /case "goto": \{[\s\S]{0,400}requestTracker\(page\);\n\s*const since = Date\.now\(\);\n\s*await page\.goto\(u\.href, \{ waitUntil: "load" \}\);\n\s*if \(ctx\.settleAfterClick !== false\) \{\n\s*const settled = await waitScreenQuiet\(page, \{ since,/);
  const shootSrc = fs.readFileSync(path.join(SCRIPTS, 'shoot.mjs'), 'utf8');
  const iWait = shootSrc.indexOf('await waitLoadingGone(r.page, scenario)');
  const iMeasure = shootSrc.indexOf('await measureMarks(r.page, cut');
  assert.ok(iWait > 0 && iMeasure > iWait, '読み込み中の待ちは枠を測る前');
});

test('scenario.md: app.loadingText・app.ignoreLoading・BODY_GRACE_MS（猶予より遅い描画は保証の外）・goto のあとの待ちが書いてある', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  for (const w of ['loadingText', 'ignoreLoading', 'BODY_GRACE_MS', 'loadingSigns', 'waitLoadingGone', 'quietTimeoutText', 'onQuietTimeout']) assert.ok(doc.includes(w), w);
  assert.match(doc, /保証の外/);
  assert.match(doc, /`goto` のあとも道具が待つ/);
  assert.match(doc, /`goto` のあとも `waitScreenQuiet` で待つ/);
});
