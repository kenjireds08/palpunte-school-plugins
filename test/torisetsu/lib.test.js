#!/usr/bin/env node
/**
 * lib.mjs のブラウザまわり（openRole・resolveTarget・runSteps・hide・forbid・state の秘密管理）のテスト（T-S1 の契約）。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/lib.test.js
 *   Playwright を使うテストは TORISETSU_PW_ROOT が無いと skip（理由を表示する）。
 *   相手は 127.0.0.1 に立てた架空のアプリ（helpers.js の startTestApp）だけ。公開アプリには繋がない。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { LIB_URL, PW_SKIP, studioWithPw, startTestApp, exampleScenario, writeScenario, readJson, tmpDir } = require('./helpers.js');

const skip = PW_SKIP;
let m;
let app;
let browser;
const studios = [];

/** テストごとに新しい作業フォルダと、架空アプリに向けたひな形の台本 */
function setup(prefix, mutate) {
  const studio = studioWithPw(prefix);
  studios.push(studio);
  const raw = exampleScenario(app.url);
  if (mutate) mutate(raw);
  writeScenario(studio, raw);
  return { studio, scenario: m.loadScenario(studio) };
}

async function codeOf(p) {
  try {
    await p;
  } catch (e) {
    assert.ok(e instanceof m.TorisetsuError, e && e.stack);
    return e;
  }
  assert.fail('止まりませんでした');
}

const mode = (f) => fs.statSync(f).mode & 0o777;

test.before(async () => {
  if (skip) return;
  m = await import(LIB_URL);
  app = await startTestApp();
  const s = studioWithPw('launch');
  studios.push(s);
  ({ browser } = await m.launchBrowser(s));
});

test.after(async () => {
  if (browser) await browser.close();
  if (app) await app.close();
});

test('openRole: state が無ければ login → nameRead → 0o600 で保存。2 回目は state を読んで login しない', { skip }, async () => {
  const { studio, scenario } = setup('role');
  const before = app.counts.login;
  const a = await m.openRole('customer', { browser, scenario, studio });
  assert.strictEqual(a.how, 'login');
  assert.strictEqual(app.counts.login, before + 1);
  await a.context.close();
  const p = m.studioPaths(studio);
  const stateFile = path.join(p.state, 'customer.json');
  assert.strictEqual(mode(stateFile), 0o600);
  assert.strictEqual(mode(p.session), 0o600);
  const st = readJson(stateFile);
  assert.ok(Date.parse(st.savedAt) > 0);
  assert.ok(st.storageState.cookies.some((c) => c.name === 'sid'));
  const session = readJson(p.session);
  assert.match(session.customerName, /^利用者 \d{3}$/);
  assert.strictEqual(session.baselineCustomerName, session.customerName);

  const b = await m.openRole('customer', { browser, scenario, studio });
  assert.strictEqual(b.how, 'state');
  assert.strictEqual(app.counts.login, before + 1, 'state があるのにログインしました');
  await b.page.goto(new URL('/items', app.url).href);
  assert.strictEqual(new URL(b.page.url()).pathname, '/items', 'state のログインが効いていません');
  assert.strictEqual(b.vars.customerName, session.customerName);
  await b.context.close();
});

test('openRole: savedAt が 25 時間前の state は読まずにログインし直す（login カウンタ +1）', { skip }, async () => {
  const { studio, scenario } = setup('stale');
  const a = await m.openRole('customer', { browser, scenario, studio });
  await a.context.close();
  const f = path.join(m.studioPaths(studio).state, 'customer.json');
  const st = readJson(f);
  st.savedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
  fs.writeFileSync(f, JSON.stringify(st));
  fs.chmodSync(f, 0o644);
  const before = app.counts.login;
  const b = await m.openRole('customer', { browser, scenario, studio });
  assert.strictEqual(b.how, 'login');
  assert.strictEqual(app.counts.login, before + 1);
  assert.strictEqual(mode(f), 0o600, '上書きしたファイルも 0o600 に戻す');
  await b.context.close();
  const c = await m.openRole('customer', { browser, scenario, studio, now: Date.now() + 23 * 60 * 60 * 1000 });
  assert.strictEqual(c.how, 'state', '23 時間後はまだ使える');
  await c.context.close();
});

test('openRole fresh: true は state を読まず・login も nameRead もせず・session.json を書かない', { skip }, async () => {
  const { studio, scenario } = setup('fresh');
  const a = await m.openRole('customer', { browser, scenario, studio });
  await a.context.close();
  const p = m.studioPaths(studio);
  const sessionBefore = fs.readFileSync(p.session, 'utf8');
  const before = app.counts.login;
  const b = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  assert.strictEqual(b.how, 'none');
  assert.strictEqual(app.counts.login, before, 'fresh なのにログインしました');
  await b.page.goto(new URL('/items', app.url).href);
  assert.strictEqual(new URL(b.page.url()).pathname, '/login', 'fresh なのに state が効いています');
  // 動画の手順がログインを撮る → 別会員。録画後の nameRead は session.json（比較元）を書き換えない
  const vars = await m.runSteps(b.page, scenario.roles.customer.login, { scenario, studio, vars: b.vars, where: 'video', inLogin: true, browser });
  await m.runSteps(b.page, scenario.roles.customer.nameRead, { scenario, studio, vars, where: 'nameRead' });
  assert.notStrictEqual(vars.customerName, JSON.parse(sessionBefore).customerName);
  assert.strictEqual(fs.readFileSync(p.session, 'utf8'), sessionBefore);
  await b.context.close();
});

test('writeSession: baselineCustomerName は明示したときだけ書き換わる・0o600', { skip }, async () => {
  const studio = tmpDir('session');
  m.writeSession(studio, { customerName: 'A', baselineCustomerName: 'A' });
  m.writeSession(studio, { customerName: 'B', reservationNo: 'R-1' });
  const s = m.readSession(studio);
  assert.deepStrictEqual(s, { customerName: 'B', baselineCustomerName: 'A', reservationNo: 'R-1' });
  assert.strictEqual(mode(m.studioPaths(studio).session), 0o600);
});

test('hrefFrom: hide で隠れたリンクも attached で待って href を取り、別の役で開く。href の値はファイルに残さない', { skip }, async () => {
  const { studio, scenario } = setup('href');
  const before = app.counts.staff;
  const s = await m.openRole('staff', { browser, scenario, studio });
  assert.strictEqual(s.how, 'login');
  assert.strictEqual(app.counts.staff, before + 1);
  assert.strictEqual(new URL(s.page.url()).pathname, '/staff');
  await s.context.close();
  const p = m.studioPaths(studio);
  for (const f of fs.readdirSync(p.state)) {
    const body = fs.readFileSync(path.join(p.state, f), 'utf8');
    if (f === 'session.json') assert.ok(!body.includes(app.secret), 'session.json に合鍵の値があります');
    assert.strictEqual(mode(path.join(p.state, f)), 0o600, f);
  }
});

test('hide: document-start で <style data-ts-hide> が入り、遅れて出たリンクも hidden・消されても入れ直す', { skip }, async () => {
  const { studio, scenario } = setup('hide');
  const r = await m.openRole('customer', { browser, scenario, studio });
  await r.page.goto(new URL('/mypage', app.url).href);
  const link = r.page.locator('a[href^="/staff/pair"]');
  await link.waitFor({ state: 'attached' });
  assert.strictEqual(await link.evaluate((e) => getComputedStyle(e).visibility), 'hidden');
  assert.strictEqual(await r.page.locator(`style[${m.HIDE_ATTR}]`).count(), 1);
  await r.page.evaluate(() => (document.head.innerHTML = ''));
  await r.page.waitForTimeout(100);
  assert.strictEqual(await r.page.locator(`style[${m.HIDE_ATTR}]`).count(), 1, '消されたあと入れ直していません');
  assert.strictEqual(await link.evaluate((e) => getComputedStyle(e).visibility), 'hidden');
  await r.context.close();
});

test('openRole: initScripts は newPage の前に登録され、最初のページから効く', { skip }, async () => {
  const { studio, scenario } = setup('init');
  const r = await m.openRole('customer', {
    browser,
    scenario,
    studio,
    fresh: true,
    initScripts: [{ fn: (v) => (window.__tsInit = v), arg: 'ok' }, 'window.__tsInit2 = 1'],
  });
  await r.page.goto(new URL('/login', app.url).href);
  assert.strictEqual(await r.page.evaluate(() => window.__tsInit), 'ok');
  assert.strictEqual(await r.page.evaluate(() => window.__tsInit2), 1);
  await r.context.close();
});

test('resolveTarget: role/name・text・placeholder・label・css の 5 形が Locator を返す', { skip }, async () => {
  const { studio, scenario } = setup('targets');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  await r.page.goto(new URL('/targets', app.url).href);
  for (const t of [{ role: 'button', name: '送る' }, { text: 'お知らせ' }, { placeholder: '名前' }, { label: 'メール' }, { css: '.box' }]) {
    assert.strictEqual(await m.resolveTarget(r.page, t).count(), 1, JSON.stringify(t));
  }
  assert.strictEqual(await m.resolveTarget(r.page, { text: '知らせ' }).count(), 0, '既定は完全一致');
  assert.strictEqual(await m.resolveTarget(r.page, { text: '知らせ', exact: false }).count(), 1);
  // 同じ class のボタン 2 つ: 名前で指定した方の矩形が返る
  const boxes = await m.markBoxes(r.page, [{ n: 1, target: { role: 'button', name: '左' }, label: 'a' }, { n: 2, target: { role: 'button', name: '右' }, label: 'b' }]);
  const real = await r.page.locator('.dup').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().left));
  assert.ok(Math.abs(boxes[0].box.x - real[0]) <= 2 && Math.abs(boxes[1].box.x - real[1]) <= 2, JSON.stringify({ boxes, real }));
  assert.ok(boxes[1].box.x - boxes[0].box.x > 50);
  assert.deepStrictEqual(boxes.map((b) => b.n), [1, 2]);
  // 0 件・2 件以上は終了コード 3（場所と対象つき）
  const zero = await codeOf(m.waitVisibleOne(r.page, { text: '無い文字' }, { timeoutMs: 400, where: 'cuts[01-x].steps[1]' }));
  assert.strictEqual(zero.code, m.EXIT.FAIL);
  assert.match(zero.message, /cuts\[01-x\]\.steps\[1\]: 文字「無い文字」/);
  const many = await codeOf(m.waitVisibleOne(r.page, { css: '.dup' }, { timeoutMs: 2000, where: 'w' }));
  assert.strictEqual(many.code, m.EXIT.FAIL);
  assert.match(many.message, /2 件あり/);
  assert.ok(await m.waitVisibleOne(r.page, { css: '.dup', first: true }));
  await r.context.close();
});

test('resolveTarget の hasText: 差し込んだ文字を中に含む要素だけに絞る（先頭が古い予約でも、いま作った予約の項目を指す）', { skip }, async () => {
  const { studio, scenario } = setup('hastext');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  await r.page.setContent('<ul><li>10月15日 予約済み #R-OLD1</li><li>10月16日 予約済み #R-NEW2</li></ul>');
  const vars = { reservationCode: 'R-NEW2' };
  const one = await m.waitVisibleOne(r.page, { role: 'listitem', hasText: '{{var.reservationCode}}' }, { vars, timeoutMs: 2000, where: 'w' });
  assert.match(await one.innerText(), /R-NEW2/);
  // 比べる相手: first は先頭（古い予約）を指す
  assert.match(await (await m.waitVisibleOne(r.page, { role: 'listitem', first: true }, { vars, timeoutMs: 2000, where: 'w' })).innerText(), /R-OLD1/);
  const boxes = await m.markBoxes(r.page, [{ target: { role: 'listitem', hasText: '{{var.reservationCode}}' }, label: 'x' }], vars);
  const real = await r.page.locator('li').nth(1).boundingBox();
  assert.ok(Math.abs(boxes[0].box.y - real.y) <= 1, JSON.stringify({ boxes, real }));
  const zero = await codeOf(m.waitVisibleOne(r.page, { role: 'listitem', hasText: 'R-NONE' }, { timeoutMs: 400, where: 'w' }));
  assert.strictEqual(zero.code, m.EXIT.FAIL);
  assert.match(zero.message, /「R-NONE」を含む/);
  await r.context.close();
});

test('runSteps: forbid.viewOnly のページでは、押す・入れるの前に止める（終了コード 3・押していない）。ほかのページでは押せる', { skip }, async () => {
  const { studio, scenario } = setup('viewonly', (s) => (s.forbid.viewOnly = ['/targets']));
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  for (const st of [{ do: 'click', target: { role: 'button', name: '送る' } }, { do: 'fill', target: { placeholder: '名前' }, value: 'x' }]) {
    const e = await codeOf(m.runSteps(r.page, [{ do: 'goto', path: '/targets' }, st], { scenario, studio, vars: {}, where: 'cuts[01-x].steps', timeoutMs: 3000 }));
    assert.strictEqual(e.code, m.EXIT.FAIL);
    assert.strictEqual(e.forbid, true);
    assert.match(e.message, /cuts\[01-x\]\.steps\[1\]: 見るだけのページ「\/targets」/);
  }
  assert.strictEqual(await r.page.inputValue('input[placeholder="名前"]'), '', '入れていない');
  // 比べる相手: viewOnly でないページ（/dates）では押せる
  await m.runSteps(r.page, [{ do: 'goto', path: '/dates' }, { do: 'click', target: { role: 'button', name: '1' } }, { do: 'waitFor', path: '/confirm' }], { scenario, studio, vars: {}, where: 'w', timeoutMs: 5000 });
  await r.context.close();
});

test('runSteps: 押す要素の実際の名前が forbid に当たれば押す前に止まる（終了コード 3）', { skip }, async () => {
  const { studio, scenario } = setup('forbid');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  const e = await codeOf(m.runSteps(r.page, [{ do: 'goto', path: '/targets' }, { do: 'click', target: { css: 'button[type=button]' } }], { scenario, studio, where: 'cuts[t].steps' }));
  assert.strictEqual(e.code, m.EXIT.FAIL);
  assert.strictEqual(e.forbid, true);
  assert.match(e.message, /cuts\[t\]\.steps\[1\]: 押さないボタン「削除」/);
  assert.strictEqual(await r.page.evaluate(() => document.body.dataset.clicked ?? null), null, '押してしまっています');
  // 画面が移った先が forbid.paths でも止まる
  const e2 = await codeOf(m.runSteps(r.page, [{ do: 'goto', path: '/targets' }, { do: 'click', target: { role: 'link', name: '設定' } }, { do: 'waitFor', path: '/settings' }], { scenario, studio, where: 's' }));
  assert.strictEqual(e2.code, m.EXIT.FAIL);
  assert.match(e2.message, /開かないページ「\/settings」/);
  const e3 = await codeOf(m.runSteps(r.page, [{ do: 'goto', path: '/settings' }], { scenario, studio, where: 's' }));
  assert.match(e3.message, /s\[0\]: 開かないページ/);
  await r.context.close();
});

test('runSteps: clickFirst の retryOnText は次の候補でやり直し（2 回まで）・var に押した名前', { skip }, async () => {
  const { studio, scenario } = setup('retry');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  const steps = [
    { do: 'goto', path: '/dates' },
    { do: 'clickFirst', target: { role: 'button' }, enabled: true, nameMatches: '^\\d+$', nameGte: '{{today+0:D}}', retryOnText: '同じ日のご予約は', var: 'picked' },
    { do: 'waitText', text: 'を選択中' },
    { do: 'click', target: { role: 'link', name: '予約する' } },
    { do: 'waitFor', path: '/done' },
    { do: 'read', target: { css: 'main' }, var: 'reservationNo', pattern: '予約番号:\\s*(R-\\d+)' },
    { do: 'read', target: { css: 'main' }, var: 'reservationDate', pattern: '(\\d+月\\d+日)', format: 'ymd' },
  ];
  // today+0 を 8 日に固定（8・9 は「同じ日」、7 の倍数は押せない）
  const now = Date.UTC(2026, 9, 8, 3, 0);
  app.taken.clear();
  app.taken.add(8);
  app.taken.add(9);
  const t0 = Date.now();
  const vars = await m.runSteps(r.page, steps, { scenario, studio, now, where: 'cuts[r].steps' });
  assert.ok(Date.now() - t0 < 20000, '再試行テキストに気づくのが遅すぎます');
  assert.strictEqual(vars.picked, '10');
  assert.strictEqual(vars.reservationNo, 'R-10');
  assert.strictEqual(vars.reservationDate, '2026-10-10');
  app.taken.add(10);
  const e = await codeOf(m.runSteps(r.page, steps, { scenario, studio, now, where: 'cuts[r].steps' }));
  assert.strictEqual(e.code, m.EXIT.FAIL);
  assert.match(e.message, /3 回続けて/);
  app.taken.clear();
  await r.context.close();
});

test('runSteps: beforeAction に scrollIntoView 後の矩形が渡る（record がカーソルを描く口）', { skip }, async () => {
  const { studio, scenario } = setup('hook');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  const seen = [];
  await m.runSteps(r.page, [{ do: 'goto', path: '/targets' }, { do: 'click', target: { role: 'button', name: '右' } }], {
    scenario,
    studio,
    hooks: { beforeAction: ({ index, box }) => seen.push({ index, box }), afterStep: ({ index }) => seen.push({ after: index }) },
  });
  const right = await r.page.getByRole('button', { name: '右' }).boundingBox();
  assert.strictEqual(seen[1].index, 1);
  assert.ok(Math.abs(seen[1].box.x - right.x) <= 2);
  assert.deepStrictEqual(seen.filter((x) => 'after' in x).map((x) => x.after), [0, 1]);
  await r.context.close();
});

test('checkOutputPublic: 拡張子・state と同名/同じ中身・ログイン状態の値を含む HTML を見つける', { skip }, async () => {
  const { studio, scenario } = setup('public');
  const a = await m.openRole('customer', { browser, scenario, studio });
  await a.context.close();
  const p = m.studioPaths(studio);
  fs.writeFileSync(path.join(p.output, 'index.html'), '<p>ok</p>');
  fs.writeFileSync(path.join(p.output, '01.png'), 'png');
  assert.deepStrictEqual(m.checkOutputPublic(studio), { ok: true, problems: [] });
  const cookie = readJson(path.join(p.state, 'customer.json')).storageState.cookies.find((c) => c.name === 'sid').value;
  fs.writeFileSync(path.join(p.output, 'leak.html'), `<p>${cookie}</p>`);
  fs.copyFileSync(path.join(p.state, 'customer.json'), path.join(p.output, 'customer.json'));
  fs.copyFileSync(path.join(p.state, 'session.json'), path.join(p.output, 'copy.css'));
  fs.writeFileSync(path.join(p.output, 'x.webm'), 'v');
  const r = m.checkOutputPublic(studio);
  assert.strictEqual(r.ok, false);
  const got = r.problems.map((x) => `${x.file}|${x.reason}`).sort();
  assert.ok(got.some((x) => x.startsWith('leak.html|ログイン状態の値')), got.join('\n'));
  assert.ok(got.some((x) => x.startsWith('customer.json|置いてよいのは')), got.join('\n'));
  assert.ok(got.some((x) => x.startsWith('customer.json|state/ のファイルと同じ名前')), got.join('\n'));
  assert.ok(got.some((x) => x.startsWith('copy.css|state/ のファイルと同じ中身')), got.join('\n'));
  assert.ok(got.some((x) => x.startsWith('x.webm|置いてよいのは')), got.join('\n'));
  assert.ok(!JSON.stringify(r).includes(cookie), '問題の一覧に値そのものを出しています');
});

test('loadPlaywright・ffmpegPath: --studio の node_modules から解決する', { skip }, async () => {
  const studio = studioWithPw('deps');
  studios.push(studio);
  const pw = await m.loadPlaywright(studio);
  assert.strictEqual(typeof pw.chromium.launch, 'function');
  const ff = m.ffmpegPath(studio);
  assert.ok(fs.existsSync(ff));
});

test('settle: 遅延読み込みで未読み込みの画像は待たない・返事の無い画像でも上限内に戻る', { skip }, async () => {
  const { studio, scenario } = setup('settle');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  await r.page.goto(new URL('/lazy', app.url).href, { waitUntil: 'domcontentloaded' });
  const a = await m.settle(r.page, { timeoutMs: 3000 });
  assert.strictEqual(a.timedOut, false, '遅延画像を待っています');
  assert.ok(a.ms < 2500, `遅すぎます: ${a.ms}ms`);
  await r.page.goto(new URL('/eager-hang', app.url).href, { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  const b = await m.settle(r.page, { timeoutMs: 1000 });
  assert.ok(Date.now() - t0 < 2500, `上限で戻っていません: ${Date.now() - t0}ms`);
  assert.strictEqual(b.timedOut, true);
  await r.context.close();
});

test('runSteps: retryOnText でやり直すとき onRetry が呼ばれる（record が録画を捨てる口）', { skip }, async () => {
  const { studio, scenario } = setup('onretry');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  app.taken.clear();
  app.taken.add(8);
  const seen = [];
  await m.runSteps(
    r.page,
    [
      { do: 'goto', path: '/dates' },
      { do: 'clickFirst', target: { role: 'button' }, enabled: true, nameMatches: '^\\d+$', nameGte: '8', retryOnText: '同じ日のご予約は' },
      { do: 'waitText', text: 'を選択中' },
    ],
    { scenario, studio, hooks: { onRetry: (x) => seen.push(x) } },
  );
  assert.deepStrictEqual(seen, [{ index: 1, attempt: 1 }]);
  app.taken.clear();
  await r.context.close();
});

test('newPlainContext（explore 用）: 画面の大きさ・ja-JP・Asia/Tokyo・cookie 無し・ログインしない・作業フォルダに書かない', { skip }, async () => {
  const before = app.counts.login;
  const ctx = await m.newPlainContext(browser, { width: 1280, height: 800 });
  try {
    const page = await ctx.newPage();
    await page.goto(new URL('/items', app.url).href);
    const env = await page.evaluate(() => ({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, lang: navigator.language, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }));
    assert.deepStrictEqual(env, { w: 1280, h: 800, dpr: 1, lang: 'ja-JP', tz: 'Asia/Tokyo' });
    assert.deepStrictEqual(await ctx.cookies(), [], 'state を読んでいない');
    assert.strictEqual(app.counts.login, before, 'ログインしていない');
  } finally {
    await ctx.close();
  }
  const phone = await m.newPlainContext(browser, { width: 390, height: 844, scale: 2 });
  try {
    const p2 = await phone.newPage();
    await p2.goto(new URL('/items', app.url).href);
    assert.deepStrictEqual(await p2.evaluate(() => [innerWidth, devicePixelRatio]), [390, 2]);
  } finally {
    await phone.close();
  }
  const e = await codeOf(m.newPlainContext(browser, {}));
  assert.strictEqual(e.code, m.EXIT.TOOL);
});

test('0.2.3 markBoxes: 枠の対象が 2 件見えていても止めず、見えている最初の 1 件（本文の「予約する」）に付けて onMany(番号, 件数) を呼ぶ／waitVisibleOne は onMany が無ければ今までどおり 2 件で終了コード 3', { skip }, async () => {
  const { studio, scenario } = setup('dup-marks');
  const r = await m.openRole('customer', { browser, scenario, studio, fresh: true });
  await r.page.goto(new URL('/dup-links', app.url).href);
  const seen = [];
  const boxes = await m.markBoxes(r.page, [{ n: 1, target: { role: 'heading', name: '同じ名前' }, label: 'a' }, { n: 2, target: { role: 'link', name: '予約する' }, label: 'b' }], {}, { onMany: (j, count) => seen.push([j, count]) });
  assert.ok(seen.length >= 1 && seen.every(([j, c]) => j === 1 && c === 2), JSON.stringify(seen));
  const inFlow = await r.page.locator('#in-flow').boundingBox();
  assert.ok(Math.abs(boxes[1].box.x - inFlow.x) <= 2 && Math.abs(boxes[1].box.y - inFlow.y) <= 2, JSON.stringify({ box: boxes[1].box, inFlow }));
  // onMany を渡さない markBoxes も止めない（枠は押さない）
  const plain = await m.markBoxes(r.page, [{ target: { role: 'link', name: '予約する' }, label: 'b' }]);
  assert.strictEqual(plain.length, 1);
  // 押す手順と同じ呼び方（onMany なし）は 2 件で止まる
  const many = await codeOf(m.waitVisibleOne(r.page, { role: 'link', name: '予約する' }, { timeoutMs: 2000, where: 'w' }));
  assert.strictEqual(many.code, m.EXIT.FAIL);
  assert.match(many.message, /2 件あり/);
  // aria-hidden の中のリンクは getByRole が数えない（explore の count と同じ）
  assert.strictEqual(await m.resolveTarget(r.page, { role: 'link', name: 'お知らせ一覧' }).count(), 1);
  await r.context.close();
});
