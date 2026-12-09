#!/usr/bin/env node
/**
 * record.mjs のテスト（T-S3 の契約: カーテン・hide の computed visibility・矩形渡し・カーソル・sec 超過・別会員）。
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/record.test.js
 *   Playwright を使うテストは TORISETSU_PW_ROOT が無いと skip。相手は 127.0.0.1 に立てたこのファイルの中のページだけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, PW_ROOT, PW_SKIP, tmpDir, studioWithPw, writeScenario, readJson, exampleScenario } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const SAY0 = 'ログインの画面です。';
const page = (title, body, head = '') => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title>${head}</head><body style="margin:0;font:16px sans-serif"><main>${body}</main></body></html>`;

/**
 * 録画のテスト用のページ
 * /login → 「ログインする」で /p2（会員が 1 人割り当たる）
 * /p2 … 同じ class のボタン「左」「右」。2 秒後に a[href^="/x/"]（インラインで visibility: visible・中に span）が足される
 * /mypage … 会員名（「会員 001」）と合鍵リンク
 * /head-rewrite … 読み込み直後に <head> を innerHTML で書き換える
 */
function startRecApp() {
  const state = { names: [], logins: 0 };
  const sessions = new Map();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const sid = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    const send = (html) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    };
    if (u.pathname === '/login' && req.method === 'POST') {
      state.logins++;
      const name = state.names.shift() ?? `会員 ${String(state.logins).padStart(3, '0')}`;
      const id = crypto.randomBytes(8).toString('hex');
      sessions.set(id, name);
      res.writeHead(303, { location: '/p2', 'set-cookie': `sid=${id}; Path=/` });
      return res.end();
    }
    if (u.pathname === '/login') return send(page('ログイン', '<h1 style="padding:40px">ログイン</h1><form method="post" action="/login" style="padding:40px"><button style="padding:12px 24px">ログインする</button></form>'));
    if (u.pathname === '/p2') {
      return send(
        page(
          '2 ページ目',
          '<h1 style="padding:20px">2 ページ目</h1><div style="padding:20px"><button class="dup" style="margin-left:30px;padding:10px 20px">左</button><button class="dup" style="margin-left:300px;padding:10px 20px">右</button></div>' +
            '<footer id="f" style="padding:20px"></footer><script>setTimeout(()=>{const a=document.createElement("a");a.href="/x/secret-key";a.style.visibility="visible";a.innerHTML="<span>合鍵</span>";document.getElementById("f").appendChild(a);},2000)</script>',
        ),
      );
    }
    if (u.pathname === '/covered') {
      // 下に固定のメニュー（高さ 80px）。ボタンはその下に半分隠れる位置にある
      return send(
        page(
          '隠れるボタン',
          '<div style="height:500px;padding:20px">上の余白</div><button style="margin-left:200px;height:50px;padding:0 20px">下のボタン</button><div style="height:800px"></div>' +
            '<nav style="position:fixed;left:0;right:0;bottom:0;height:80px;background:#222;color:#fff">メニュー</nav>',
        ),
      );
    }
    // 予約完了のような画面（日付の行が下の固定のメニューに隠れる位置にある）
    if (u.pathname === '/done') {
      return send(
        page(
          '完了',
          '<h1 style="padding:20px;height:420px">完了しました</h1><dl style="padding:20px"><dt>日時</dt><dd>10月14日（水） 10:00〜</dd><dt id="code">予約番号</dt><dd>AB-123</dd></dl><div style="height:600px"></div>' +
            '<nav style="position:fixed;left:0;right:0;bottom:0;height:80px;background:#222;color:#fff">メニュー</nav>',
        ),
      );
    }
    if (u.pathname === '/mypage') return send(page('マイページ', `<p>${sessions.get(sid) ?? '未ログイン'} さん</p><a href="/x/secret-key">合鍵</a>`));
    // 押すと次のページの返事が 1.2 秒遅れる（押したあとを待たないので、画面の切り替わりの最中に hide を確かめることになる）
    if (u.pathname === '/slow-from') return send(page('遅い移動', '<h1 style="padding:40px">遅い移動</h1><a href="/slow" style="padding:40px">次へ</a>'));
    if (u.pathname === '/slow') {
      return setTimeout(() => send(page('遅いページ', '<h1 style="padding:40px">遅いページ</h1><a href="/x/secret-key" style="visibility:visible">合鍵</a>')), 1200);
    }
    // 0.2.2: 確定のボタン。POST の返事が 1 秒遅れ、返事が来てから画面（URL と見出し）を完了に変える
    if (u.pathname === '/rec-reserve' && req.method === 'POST') {
      return setTimeout(() => {
        state.reserved = (state.reserved || 0) + 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      }, 1000);
    }
    if (u.pathname === '/rec-reserve') {
      return send(
        page(
          '確認',
          '<h1 style="padding:40px">予約の確認</h1><button id="ok" style="margin:40px;padding:12px 24px">この内容で予約する</button>' +
            '<script>document.getElementById("ok").addEventListener("click",async()=>{await fetch("/rec-reserve",{method:"POST",body:"ok=1"});history.pushState({},"","/rec-reserve/done");document.querySelector("h1").textContent="予約が完了しました"})</script>',
        ),
      );
    }
    if (u.pathname === '/head-rewrite') return send(page('書き換え', '<h1>書き換え</h1><script>document.head.innerHTML="<title>x</title>";window.__rewritten=true</script>'));
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ url: `http://127.0.0.1:${port}/`, state, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

let app;
test.before(async () => {
  if (skip) return;
  app = await startRecApp();
});
test.after(async () => {
  if (app) await app.close();
});

/** 3 ステップの台本（ログイン → 右を押す）と原稿 */
function setupStudio({ sleep1 = 1.5, sleep2 = 3.0, say0 = SAY0, narrationSay = SAY0, baseline = '会員 999', steps = null, maxSec = undefined, allowConfirm = undefined } = {}) {
  const studio = studioWithPw('record');
  const s = exampleScenario(app.url);
  s.roles.customer.login = [
    { do: 'goto', path: '/login' },
    { do: 'click', target: { role: 'button', name: 'ログインする' } },
    { do: 'waitFor', path: '/p2' },
  ];
  s.roles.customer.nameRead = [
    { do: 'goto', path: '/mypage' },
    { do: 'read', target: { css: 'main' }, var: 'customerName', pattern: '(会員\\s*\\d+)' },
  ];
  delete s.roles.staff;
  s.hide = [{ hrefStartsWith: '/x/' }];
  s.forbid = { buttons: ['削除'], paths: ['/settings'] };
  s.cuts = [{ slug: '01-a', role: 'customer', title: 'a', steps: [{ do: 'goto', path: '/p2' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-a'] }] };
  s.video = {
    slug: 'rec',
    role: 'customer',
    fresh: true,
    voice: { character: 'テスト太郎', style: 'ノーマル' },
    steps: steps ?? [
      { say: say0, do: 'goto', path: '/login' },
      { sleep: sleep1, do: 'click', target: { role: 'button', name: 'ログインする' } },
      { sleep: sleep2, do: 'click', target: { role: 'button', name: '右' } },
    ],
  };
  if (maxSec !== undefined) s.video.maxSec = maxSec;
  if (allowConfirm) s.app.allowConfirm = allowConfirm;
  writeScenario(studio, s);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(
    path.join(work, 'narration.json'),
    JSON.stringify({ voice: { engine: 'voicevox', character: 'テスト太郎', style: 'ノーマル', styleId: 101 }, lines: [{ index: 0, say: narrationSay, sec: 1.5, wav: 'work/tts/01.wav' }], totalSec: 1.5 + sleep1 + sleep2 }),
  );
  if (baseline !== null) {
    fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
    fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({ customerName: baseline, baselineCustomerName: baseline }));
  }
  return studio;
}

/** スキル一式を一時フォルダに写し、ファイルの一部を書き換えた「変異版」を作る */
function mutantSkill(file, from, to) {
  const dir = path.join(tmpDir('mutant'), 'torisetsu');
  fs.cpSync(SKILL, dir, { recursive: true });
  const f = path.join(dir, 'scripts', file);
  const src = fs.readFileSync(f, 'utf8');
  assert.strictEqual(src.split(from).length, 2, `${file} に「${from}」がちょうど 1 か所あるはず`);
  fs.writeFileSync(f, src.replace(from, to));
  return path.join(dir, 'scripts', 'record.mjs');
}

const noVideo = (studio) => {
  const work = path.join(studio, 'work');
  const left = fs.readdirSync(work, { recursive: true }).filter((f) => String(f).endsWith('.webm'));
  assert.deepStrictEqual(left, [], '.webm が残っています');
  assert.ok(!fs.existsSync(path.join(work, 'rec.timing.json')));
};

test('3 ステップを録る: webm・timing.json（firstPaintSec・各ステップの開始秒・hideChecks・memberName）・カーソル・矩形', { skip }, async () => {
  const studio = setupStudio();
  const sessionFile = path.join(studio, 'state', 'session.json');
  // 録画中に session.json を書き換えても、比べる相手（baselineCustomerName）は録画の始まりの値のまま
  const tamper = setTimeout(() => fs.writeFileSync(sessionFile, JSON.stringify({ customerName: '書き換えた名前' })), 2500);
  const r = await runAsync('record.mjs', ['--studio', studio]);
  clearTimeout(tamper);
  assert.strictEqual(r.status, 0, r.out);
  // 0.2.2: 動画の中のログインのボタン（POST）は確定に数えない
  assert.match(r.stdout, /^確定はこの回では押していません（データは作っていません）$/m);
  assert.doesNotMatch(r.stdout, /確定を押しました/);
  const work = path.join(studio, 'work');
  assert.ok(fs.statSync(path.join(work, 'rec.webm')).size > 1000);
  const t = readJson(path.join(work, 'rec.timing.json'));
  assert.ok(t.firstPaintSec > 0, 'firstPaintSec');
  const span = t.lastStepEndSec - t.firstPaintSec;
  assert.ok(Math.abs(span - 6.0) < 0.35, `撮る長さ ${span} が sec の合計 6.0 と合いません`);
  assert.deepStrictEqual(t.steps.map((s) => s.index), [0, 1, 2]);
  assert.ok(Math.abs(t.steps[0].startSec - t.firstPaintSec) < 0.01);
  assert.ok(Math.abs(t.steps[1].startSec - (t.firstPaintSec + 1.5)) < 0.05);
  assert.ok(Math.abs(t.steps[2].startSec - (t.firstPaintSec + 3.0)) < 0.05);
  // ページが移ったあと（2 ページ目）もカーソルは 1 つ
  assert.strictEqual(t.steps[2].cursor, 1);
  assert.strictEqual(t.steps[1].cursor, 1);
  // hide: 遅れて（2 秒後に）足されたリンクも隠れている
  assert.ok(t.hideChecks.length >= 6);
  assert.ok(t.hideChecks.every((h) => h.hidden === h.matched), JSON.stringify(t.hideChecks));
  assert.ok(t.hideChecks.some((h) => h.step === 2 && h.matched >= 1), '遅れて出たリンクを検査していません');
  // 別会員: 録画の会員と、録画の始まりに固定した比べる相手
  assert.match(t.memberName, /^会員 \d{3}$/);
  assert.strictEqual(t.baselineCustomerName, '会員 999');
  assert.strictEqual(t.sameMember, false);
  assert.doesNotMatch(r.out, /同じ会員/);
  // 矩形渡し: 名前で指定した「右」の矩形の中にカーソルの先端がある（同じ class の「左」ではない）
  const a = t.actions.find((x) => x.step === 2);
  assert.ok(a && a.tip, JSON.stringify(t.actions));
  const inBox = (p, b) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
  assert.ok(inBox(a.tip, a.box), `先端 ${JSON.stringify(a.tip)} が矩形 ${JSON.stringify(a.box)} の外`);
  // 押すときも矢印の先は右下の角（真ん中に置くと文字を隠す）
  assert.ok(a.tip.x >= a.box.x + a.box.width - 6 && a.tip.y >= a.box.y + a.box.height - 6, `押すときの先端が右下にない ${JSON.stringify(a)}`);
  const pw = createRequire(path.join(PW_ROOT, 'package.json'))('playwright');
  const browser = await pw.chromium.launch();
  try {
    const p = await browser.newPage({ viewport: { width: 1024, height: 576 } });
    await p.goto(new URL('/p2', app.url).href);
    const left = await p.getByRole('button', { name: '左' }).boundingBox();
    const right = await p.getByRole('button', { name: '右' }).boundingBox();
    assert.ok(!inBox(a.tip, left), 'カーソルが「左」に行っています');
    assert.ok(Math.abs(a.box.x - right.x) < 1 && Math.abs(a.box.y - right.y) < 1, `矩形 ${JSON.stringify(a.box)} が「右」${JSON.stringify(right)} と違う`);
  } finally {
    await browser.close();
  }
  // 秘密（合鍵の href）を記録に書かない
  assert.doesNotMatch(fs.readFileSync(path.join(work, 'rec.timing.json'), 'utf8'), /secret-key/);
  assert.doesNotMatch(r.out, /secret-key/);
  // 一時の録画フォルダは残さない
  assert.deepStrictEqual(fs.readdirSync(work).filter((f) => f.startsWith('.rec-')), []);
});

test('別会員の警告: 録画の会員が撮影の会員と同じなら警告行（終了コード 0）', { skip }, async () => {
  const studio = setupStudio({ baseline: '会員 777' });
  app.state.names.push('会員 777');
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /同じ会員が割り当たりました（プールが一周）/);
  assert.strictEqual(readJson(path.join(studio, 'work', 'rec.timing.json')).sameMember, true);
});

test('カーテン: <head> を innerHTML で書き換えても 100ms 後に板がある。外すと消え、同じタブの次のページでは張らない', { skip }, async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'record.mjs')).href);
  const pw = createRequire(path.join(PW_ROOT, 'package.json'))('playwright');
  const browser = await pw.chromium.launch();
  try {
    const ctx = await browser.newContext();
    await ctx.addInitScript(m.curtainScript.fn, m.curtainScript.arg);
    const p = await ctx.newPage();
    await p.goto(new URL('/head-rewrite', app.url).href);
    assert.strictEqual(await p.evaluate(() => window.__rewritten), true);
    await p.waitForTimeout(100);
    assert.strictEqual(await m.curtainIsUp(p), true, '書き換えのあとに板がありません');
    const color = await p.evaluate(() => getComputedStyle(document.documentElement, '::before').backgroundColor);
    assert.strictEqual(color, 'rgb(127, 127, 127)');
    await p.evaluate(() => window.__tsCurtainRelease());
    assert.strictEqual(await m.curtainIsUp(p), false);
    await p.goto(new URL('/p2', app.url).href);
    assert.strictEqual(await m.curtainIsUp(p), false, '外したあとの次のページで板が出ています');
    await ctx.close();
  } finally {
    await browser.close();
  }
});

test('固定のメニューに隠れたボタン: 先に画面の中央へ出してから矩形を測る（押すときのスクロールでカーソルが置き去りにならない）', { skip }, async () => {
  const studio = setupStudio({ steps: [{ say: SAY0, do: 'goto', path: '/covered' }, { sleep: 2.5, do: 'click', target: { role: 'button', name: '下のボタン' } }] });
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 0, r.out);
  const a = readJson(path.join(studio, 'work', 'rec.timing.json')).actions.find((x) => x.step === 1);
  assert.ok(a.box.y + a.box.height <= 576 - 80, `ボタンがメニューの下のまま測られています: ${JSON.stringify(a.box)}`);
  assert.ok(a.tip.y >= a.box.y && a.tip.y <= a.box.y + a.box.height, JSON.stringify(a));
});

test('scrollTo（動画）: 固定のメニューに隠れた欄を画面の中へ出し、カーソルだけ動かす（枠・波紋なし）。最後に「録画の結果」の 1 行（日付・会員・選んだ候補）', { skip }, async () => {
  const studio = setupStudio({
    steps: [
      { say: SAY0, do: 'goto', path: '/login' },
      { sleep: 1.5, do: 'click', target: { role: 'button', name: 'ログインする' } },
      { sleep: 2, do: 'clickFirst', target: { role: 'button' }, nameMatches: '^(左|右)$', var: 'pick' },
      { sleep: 1.5, do: 'goto', path: '/done' },
      { sleep: 2.5, do: 'scrollTo', target: { text: '予約番号' } },
    ],
  });
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 0, r.out);
  const t = readJson(path.join(studio, 'work', 'rec.timing.json'));
  const a = t.actions.find((x) => x.step === 4);
  assert.ok(a && a.point === true, JSON.stringify(t.actions));
  assert.ok(a.box.y >= 0 && a.box.y + a.box.height <= t.viewport.height - 80, `予約番号の欄がメニューの下のままです: ${JSON.stringify(a.box)}`);
  assert.ok(a.tip.y >= a.box.y && a.tip.y <= a.box.y + a.box.height, JSON.stringify(a));
  // 矢印の先は対象の右下の角（文字の真ん中を隠さない）
  assert.ok(a.tip.x >= a.box.x + a.box.width - 6 && a.tip.x <= a.box.x + a.box.width + 1, JSON.stringify(a));
  assert.ok(a.tip.y >= a.box.y + a.box.height - 6, JSON.stringify(a));
  // 押す手順（clickFirst）だけが枠と波紋つき。scrollTo の手順は point
  assert.ok(t.actions.filter((x) => x.point).every((x) => x.step === 4));
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('録画の結果: '));
  assert.strictEqual(lines.length, 1, r.stdout);
  assert.match(lines[0], /^録画の結果: 最後の画面の日付 \d{4}-10-14（画面の「10月14日」）・会員 会員 \d{3}・選んだ候補 pick＝左$/);
  assert.match(t.lastScreenDate, /^\d{4}-10-14$/);
  assert.deepStrictEqual(t.picked, [{ var: 'pick', value: '左' }]);
  // 合鍵（hrefFrom の値）や予約番号の値は結果の行に出さない
  assert.doesNotMatch(lines[0], /secret-key|AB-123/);
});

test('centerIfHidden: 見えている対象は動かさない・はみ出し／重なりのときだけ中央へ・画面より高い対象は動かさない', { skip }, async () => {
  const { centerIfHidden } = await import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);
  const pw = createRequire(path.join(PW_ROOT, 'package.json'))('playwright');
  const browser = await pw.chromium.launch();
  try {
    const p = await browser.newPage({ viewport: { width: 1024, height: 576 } });
    await p.goto(new URL('/done', app.url).href);
    const h1 = p.getByRole('heading', { name: '完了しました' });
    assert.strictEqual(await centerIfHidden(h1), false);
    assert.strictEqual(await p.evaluate(() => window.scrollY), 0);
    const code = p.getByText('予約番号', { exact: true });
    assert.strictEqual(await centerIfHidden(code), true, '隠れている欄を出していません');
    const b = await code.boundingBox();
    assert.ok(b.y + b.height <= 576 - 80, JSON.stringify(b));
    assert.strictEqual(await centerIfHidden(code), false, '出したあとにまた動かしています');
    await p.setContent('<div id="tall" style="height:2000px;background:#ccc"></div>');
    assert.strictEqual(await centerIfHidden(p.locator('#tall')), false);
  } finally {
    await browser.close();
  }
});

test('firstDateIn・resultLine: 最後の画面の最初の日付を YYYY-MM-DD に・無ければ「なし」・候補は var＝名前', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'record.mjs')).href);
  const now = new Date('2026-10-11T03:00:00Z');
  assert.deepStrictEqual(m.firstDateIn('ご予約が完了しました\n日時\t10月15日（木） 10:00〜\n12月1日', now), { ymd: '2026-10-15', text: '10月15日' });
  assert.deepStrictEqual(m.firstDateIn('日時 １月３日', now), { ymd: '2027-01-03', text: '1月3日' });
  assert.strictEqual(m.firstDateIn('日付の無い画面', now), null);
  assert.strictEqual(
    m.resultLine({ lastScreenDate: '2026-10-15', lastScreenDateText: '10月15日', memberName: 'デモ会員018', picked: [{ var: 'pickedDay', value: '15' }, { var: 'pickedTime', value: '10:00' }] }),
    '録画の結果: 最後の画面の日付 2026-10-15（画面の「10月15日」）・会員 デモ会員018・選んだ候補 pickedDay＝15・pickedTime＝10:00',
  );
  assert.strictEqual(m.resultLine({ lastScreenDate: null, lastScreenDateText: null, memberName: null, picked: [] }), '録画の結果: 最後の画面の日付 なし（日付が出ていません）・会員 読めませんでした');
});

test('カーテンが無い（init script を無効化した変異版）→ 終了コード 3・.webm が残らない', { skip }, async () => {
  const studio = setupStudio();
  const rec = mutantSkill('record.mjs', 'initScripts: [curtainScript, cursorScript]', 'initScripts: [cursorScript]');
  const r = await runAsync(rec, ['--studio', studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /カーテンが張られていません/);
  noVideo(studio);
});

test('hide の !important を外した変異版 → インラインの visibility: visible に負けて終了コード 3・.webm が残らない', { skip }, async () => {
  const studio = setupStudio();
  const rec = mutantSkill('lib.mjs', '{ visibility: hidden !important; }', '{ visibility: hidden; }');
  const r = await runAsync(rec, ['--studio', studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /写さない要素（hide）が \d+ 件見えています/);
  noVideo(studio);
});

test('操作が sec を超える → 止めずにその手順を伸ばして続ける（伸ばした秒を 1 行・timing.json の stretchSec・後ろの手順もずれる）', { skip }, async () => {
  const studio = setupStudio({ sleep1: 0.3 });
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 0, r.out);
  const line = r.stdout.split('\n').filter((l) => l.includes('video.steps[1]: 操作が'));
  assert.strictEqual(line.length, 1, r.stdout);
  assert.match(line[0], /0\.3 秒を \d+\.\d 秒に伸ばしました（\+\d+\.\d 秒。sleep の手順の後ろに無音を足して声を合わせます）/);
  assert.match(r.stdout, /手順の伸び: 合計 \+\d+\.\d 秒（台本どおりなら 4\.8 秒・上限 45 秒）/);
  const t = readJson(path.join(studio, 'work', 'rec.timing.json'));
  const s1 = t.steps[1];
  assert.strictEqual(s1.plannedSec, 0.3);
  assert.ok(s1.stretchSec > 0 && Math.abs(s1.sec - (0.3 + s1.stretchSec)) < 0.001, JSON.stringify(s1));
  assert.ok(s1.sec * 1000 >= s1.busySec * 1000, '伸ばした長さが操作の時間より短い');
  assert.strictEqual(t.steps[0].stretchSec, 0);
  assert.strictEqual(t.stretchSec, t.steps.reduce((a, x) => Number((a + x.stretchSec).toFixed(1)), 0));
  // 後ろの手順は伸びたぶん遅れて始まり、撮る長さは台本の合計＋伸びた秒
  assert.ok(Math.abs(t.steps[2].startSec - (t.steps[1].startSec + s1.sec)) < 0.05, JSON.stringify(t.steps));
  const span = t.lastStepEndSec - t.firstPaintSec;
  assert.ok(Math.abs(span - (4.8 + t.stretchSec)) < 0.35, `撮る長さ ${span}`);
  assert.ok(fs.statSync(path.join(studio, 'work', 'rec.webm')).size > 1000);
});

test('伸ばした結果が video.maxSec を超える → 終了コード 3・.webm が残らない', { skip }, async () => {
  const studio = setupStudio({ sleep1: 0.3, maxSec: 5 });
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /video\.steps\[1\] まで操作の時間で合計 \d+\.\d 秒伸びて、動画の長さが \d+\.\d 秒になり、上限 5 秒を超えます/);
  assert.match(r.stderr, /押す前の見せ方 約 0\.8 秒/);
  assert.doesNotMatch(r.stderr, /原稿を長く/);
  // 0.4.0 C-1: 手順を減らさせず、maxSec を上げるか章で分けさせる（旧=「sleep の秒を減らすか手順の数を減らし」）
  assert.match(r.stderr, /説明の手順は削らずに、maxSec を \d+ 秒ほどに上げるか（冒頭のタイトルの画面と合わせて 1 本 150 秒まで）、章ごとに動画を分けてから/);
  assert.doesNotMatch(r.stderr, /手順の数を減らし/);
  noVideo(studio);
});

test('stepLengthSec: sec に収まれば sec のまま・はみ出したら「操作＋見せ時間」を 0.1 秒に切り上げ（sec より短くしない）', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'record.mjs')).href);
  assert.strictEqual(m.stepLengthSec(1.5, 0), 1.5);
  assert.strictEqual(m.stepLengthSec(1.5, 1500), 1.5);
  assert.strictEqual(m.STRETCH_TAIL_MS, 400);
  assert.strictEqual(m.stepLengthSec(1.5, 1501), 2);
  assert.strictEqual(m.stepLengthSec(1.5, 3800), 4.2);
  assert.strictEqual(m.stepLengthSec(1.5, 3801), 4.3);
});

test('narration.json の say が台本と違う → 終了コード 5 で narrate.mjs を出す。無い → 終了コード 2', { skip }, async () => {
  const studio = setupStudio({ narrationSay: '違う文です。' });
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 5, r.out);
  assert.match(r.stderr, /video\.steps\[0\] の文が台本と違います/);
  assert.ok(r.stderr.includes(path.join(SCRIPTS, 'narrate.mjs')), r.stderr);
  fs.rmSync(path.join(studio, 'work', 'narration.json'));
  const r2 = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r2.status, 2, r2.out);
  assert.match(r2.stderr, /narrate\.mjs/);
});

test('やり直しの手順: retryOnText の clickFirst は前の回に押した名前を候補から外す', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'record.mjs')).href);
  const steps = [{ say: 'a', do: 'goto', path: '/' }, { sleep: 1, do: 'clickFirst', target: { role: 'button' }, nameMatches: '^\\d{1,2}$', retryOnText: 'まで' }, { sleep: 1, do: 'click', target: { role: 'button', name: 'x' } }];
  const first = m.stepsForAttempt(steps, new Map());
  assert.strictEqual(first[1].var, 'tsPick1');
  assert.strictEqual(first[1].nameMatches, '^\\d{1,2}$');
  assert.strictEqual(first[2], steps[2]);
  const next = m.stepsForAttempt(steps, new Map([[1, ['15', '1.5']]]));
  const re = new RegExp(next[1].nameMatches);
  assert.deepStrictEqual(['15', '16', '1', '150', '1.5'].map((n) => re.test(n)), [false, true, true, false, false]);
});

test('ソース: 矩形渡し（document.querySelector( が 0 件）・context を自分で作らない・アニメーションを止めない・波紋は白', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'record.mjs'), 'utf8');
  assert.doesNotMatch(src, /document\.querySelector\(/);
  assert.doesNotMatch(src, /browser\.newContext\(|chromium\.launch\(/);
  assert.doesNotMatch(src, /stabilize|freezeAnimations|getAnimations/);
  assert.match(src, /CONST\.rippleColor/);
  assert.doesNotMatch(src, /#[0-9a-fA-F]{6}\s*;?\s*\/\*\s*ripple/);
});

test('画面の切り替わりの最中の hide 検査: 押したあとを待たず（noWaitAfter）、返事の遅い次のページへ移る途中でも止まらずに隠れていることを確かめる', { skip }, async () => {
  // 押した直後の hide 検査（page.evaluate）は、次のページの返事（1.2 秒後）で前のページの中身が消えて
  // 「Execution context was destroyed」を受ける。測り直して続けられることを見る（測り直さないと終了コード 3）
  const studio = setupStudio({
    steps: [
      { say: SAY0, do: 'goto', path: '/slow-from' },
      { sleep: 3.0, do: 'click', target: { role: 'link', name: '次へ' } },
    ],
  });
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 0, r.out);
  const t = readJson(path.join(studio, 'work', 'rec.timing.json'));
  // 移った先の合鍵リンクも検査して、隠れていた
  assert.ok(t.hideChecks.some((h) => h.step === 1 && h.phase === 'end' && h.matched >= 1), JSON.stringify(t.hideChecks));
  assert.ok(t.hideChecks.every((h) => h.hidden === h.matched), JSON.stringify(t.hideChecks));
});

test('evaluateAcrossNav: 切り替わりのエラーだけ測り直す・ほかのエラーは投げる・測れなければ終了コード 3（隠れていたことにしない）', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'record.mjs')).href);
  const { TorisetsuError } = await import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);
  const fakePage = (errors, value) => {
    const calls = { evaluate: 0, load: 0 };
    return {
      calls,
      evaluate: async () => {
        calls.evaluate++;
        const e = errors.shift();
        if (e) throw new Error(e);
        return value;
      },
      waitForLoadState: async () => {
        calls.load++;
      },
    };
  };
  const race = 'page.evaluate: Execution context was destroyed, most likely because of a navigation';
  const p1 = fakePage([race, race], { matched: 1, hidden: 1 });
  assert.deepStrictEqual(await m.hideCheck(p1, 'a[href^="/x/"]'), { matched: 1, hidden: 1 });
  assert.strictEqual(p1.calls.evaluate, 3);
  assert.strictEqual(p1.calls.load, 2);
  const p2 = fakePage(['page.evaluate: TypeError: x is not a function'], null);
  await assert.rejects(m.hideCheck(p2, 'a'), /x is not a function/);
  assert.strictEqual(p2.calls.evaluate, 1);
  const p3 = fakePage(Array(10).fill(race), { matched: 0, hidden: 0 });
  await assert.rejects(m.evaluateAcrossNav(p3, () => 0, null, { tries: 3, waitMs: 1 }), (e) => e instanceof TorisetsuError && e.code === 3 && /画面の切り替わりが終わらず/.test(e.message));
  assert.strictEqual(p3.calls.evaluate, 3);
  assert.strictEqual(m.isNavigationRace(new Error('Cannot find context with specified id')), true);
  assert.strictEqual(m.isNavigationRace(new Error('Target page, context or browser has been closed')), false);
});

test('ソース: 録画の手順は押したあとを待たない（noWaitAfter）・ページの中を測るのは evaluateAcrossNav 経由', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'record.mjs'), 'utf8');
  assert.doesNotMatch(src, /noWaitAfter: true/); // 2026-10-11: 時間が縮まず waitFor(path) の誤判定の危険だけ増えるため外した
  // page.evaluate を直接呼ぶのは evaluateAcrossNav の中と、失敗しても 0 を返す cursorCount だけ
  const direct = src.split('\n').filter((l) => /page\.evaluate\(/.test(l));
  assert.strictEqual(direct.length, 2, direct.join('\n'));
  assert.ok(direct.some((l) => /return await page\.evaluate\(fn, arg\)/.test(l)));
  assert.ok(direct.some((l) => /\.catch\(\(\) => 0\)/.test(l)));
});

test('0.2.2 動画でも確定まで見せる: 返事が 1 秒遅れる確定を押すと、返事と画面の移動を待ち（予約は 1 件）・「確定を押しました」の行を出す・手順は伸びない', { skip }, async () => {
  const studio = setupStudio({
    steps: [
      { say: SAY0, do: 'goto', path: '/rec-reserve' },
      { sleep: 3.5, do: 'click', target: { role: 'button', name: 'この内容で予約する' } },
      { sleep: 1.0, do: 'waitFor', target: { role: 'heading', name: '予約が完了しました' } },
    ],
    allowConfirm: ['この内容で予約する'],
  });
  const before = app.state.reserved || 0;
  const r = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual((app.state.reserved || 0) - before, 1, '予約は 1 件だけ');
  assert.match(r.stdout, /^ {2}確定を押しました: video\.steps\[1\] の「この内容で予約する」（アプリが受け付けました。データが 1 件できています）$/m);
  // 最後にもう一度（shoot と同じ書き方で、報告に写す行）
  assert.match(r.stdout, /^確定を押しました: video\.steps\[1\] の「この内容で予約する」（アプリが受け付けました。データが 1 件できています）$/m);
  const t = readJson(path.join(studio, 'work', 'rec.timing.json'));
  const s1 = t.steps.find((s) => s.index === 1);
  // 押す前の見せ方（約 0.8 秒）＋返事（1 秒）＋静かになるまで（0.25 秒）が 3.5 秒に収まる
  assert.ok(s1.busySec >= 1.0, `返事を待っていません（操作 ${s1.busySec} 秒）`);
  assert.strictEqual(s1.stretchSec, 0, JSON.stringify(s1));
});

test('0.2.2 ソース: 録画は読み込み直しの保険を使わない・確定のあとは録り直さない', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'record.mjs'), 'utf8');
  assert.match(src, /reloadOnWait: false/);
  assert.match(src, /settleAfterClick: RECORD_SETTLE/);
  assert.match(src, /if \(confirms\.length\) \{\n\s+fail\(/);
});

// ---------------------------------------------------------------- 0.3.7 B: 確定の記録（v037.test.js の契約 B。ブラウザを使う分はここ）

test('0.3.7 B 動画: 1 回目は確定を押して記録する → 2 回目は押す前に止まる（予約は増えない・.webm はそのまま・次は mux）', { skip }, async () => {
  const studio = setupStudio({
    steps: [
      { say: SAY0, do: 'goto', path: '/rec-reserve' },
      { sleep: 3.5, do: 'click', target: { role: 'button', name: 'この内容で予約する' } },
      { sleep: 1.0, do: 'waitFor', target: { role: 'heading', name: '予約が完了しました' } },
    ],
    allowConfirm: ['この内容で予約する'],
  });
  const before = app.state.reserved || 0;
  const r1 = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.strictEqual((app.state.reserved || 0) - before, 1);
  const rec = readJson(path.join(studio, 'work', 'confirmed', 'record-rec.json'));
  assert.deepStrictEqual(rec.presses.map((x) => x.button), ['この内容で予約する']);
  assert.strictEqual(rec.role, 'customer');
  const webm = fs.readFileSync(path.join(studio, 'work', 'rec.webm'));
  const r2 = await runAsync('record.mjs', ['--studio', studio]);
  assert.strictEqual(r2.status, 3, r2.out);
  assert.strictEqual((app.state.reserved || 0) - before, 1, '2 回目は押していない');
  assert.match(r2.stderr, /^video\.steps: 前の回で「この内容で予約する」を押してデータを作っています/m);
  assert.match(r2.stderr, /次にすること: \(a\) 前の回の動画をそのまま使うなら.+次は node ".+mux\.mjs" --studio "/);
  assert.ok(fs.readFileSync(path.join(studio, 'work', 'rec.webm')).equals(webm), '録画を消した・録り直した');
});
