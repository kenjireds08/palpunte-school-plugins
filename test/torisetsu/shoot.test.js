#!/usr/bin/env node
/**
 * shoot.mjs のテスト（T-S2 の契約）。道具は子プロセスで起動し、相手は 127.0.0.1 の架空アプリ（helpers の startTestApp）だけ。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/shoot.test.js
 *   TORISETSU_PW_ROOT が無いと Playwright を使うテストは skip（理由を表示する）。ソースの検査は常に動く。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { LIB_URL, PW_SKIP, SCRIPTS, studioWithPw, startTestApp, exampleScenario, writeScenario, readJson, run, runAsync } = require('./helpers.js');

const skip = PW_SKIP;
const SHOOT = path.join(SCRIPTS, 'shoot.mjs');
let m;
let app;
let browser;

test.before(async () => {
  if (skip) return;
  m = await import(LIB_URL);
  app = await startTestApp();
  ({ browser } = await m.launchBrowser(studioWithPw('shoot-launch')));
});

test.after(async () => {
  if (browser) await browser.close();
  if (app) await app.close();
});

/** 架空アプリに向けたひな形の台本を置いた作業フォルダ */
function setup(prefix, mutate) {
  const studio = studioWithPw(prefix);
  const raw = exampleScenario(app.url);
  if (mutate) mutate(raw);
  writeScenario(studio, raw);
  return studio;
}

const shoot = (studio, args = []) => runAsync('shoot.mjs', ['--studio', studio, ...args], { timeout: 180000 });
const out = (studio, f) => path.join(studio, 'output', f);
const marksOf = (studio, slug) => readJson(path.join(studio, 'work', 'shoot-tmp', `${slug}.marks.json`));
const ONE_CUT = (cut, allowConfirm) => (s) => {
  s.cuts = [cut];
  if (allowConfirm) s.app.allowConfirm = allowConfirm;
  s.guide.chapters = [{ title: '章', cuts: [cut.slug] }];
};

/** 画像の点の色（[r, g, b]）。点は画像のピクセル座標 */
async function pixels(file, points) {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const url = `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;
    return await page.evaluate(
      async ({ url, points }) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        return points.map(([x, y]) => Array.from(g.getImageData(Math.round(x), Math.round(y), 1, 1).data.slice(0, 3)));
      },
      { url, points },
    );
  } finally {
    await ctx.close();
  }
}

const near = (a, b, tol = 24) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const RED = [0xe5, 0x48, 0x4d];
const WHITE = [255, 255, 255];

/** 架空アプリの画面を、台本と同じ画面の大きさで開いて要素の矩形を測る（shoot とは別に、独立して測る） */
async function measure(pathname, vp, targets) {
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.scale });
  try {
    const page = await ctx.newPage();
    await page.goto(new URL(pathname, app.url).href);
    const boxes = [];
    for (const t of targets) boxes.push(await page.getByRole('button', { name: t, exact: true }).boundingBox());
    return boxes;
  } finally {
    await ctx.close();
  }
}

test('枠: ページの一番下に付いた欄は、枠の下の辺を画面の内側に収める（辺が切れない）', { skip }, async () => {
  const studio = setup('shootbottom', ONE_CUT({
    slug: '01-bottom',
    role: 'customer',
    title: '下の欄',
    steps: [{ do: 'goto', path: '/bottom' }, { do: 'scrollTo', target: { css: '#bottom-box' } }],
    marks: [{ target: { css: '#bottom-box' }, label: 'a' }],
  }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const a = marksOf(studio, '01-bottom');
  const [x] = a.marks;
  assert.ok(Math.abs(x.box.y + x.box.height - a.viewport.height) < 1, `欄が画面の下に付いていません: ${JSON.stringify(x.box)}`);
  assert.ok(x.frame.y + x.frame.height <= a.viewport.height + 0.01, `枠の下の辺が画面の外: ${JSON.stringify(x.frame)}`);
  assert.ok(Math.abs(x.frame.y - (x.box.y - 4)) < 0.5, '上の辺は対象の 4px 外側のまま');
  // 画像の一番下の行の真ん中あたりが赤（下の辺が写っている）
  const scale = a.viewport.scale;
  const [px] = await pixels(out(studio, '01-bottom.png'), [[(x.frame.x + x.frame.width / 2) * scale, a.viewport.height * scale - 2]]);
  assert.ok(near(px, RED), `下の辺が写っていません: ${px}`);
});

test('番号の丸: 文字（欄の見出し）に重ならない角に置く（左上に見出しがあれば右上・右上に文字があれば左上）。丸どうしも重ならない', { skip }, async () => {
  const studio = setup('shootbadge', ONE_CUT({
    slug: '01-form',
    role: 'customer',
    title: '登録',
    steps: [{ do: 'goto', path: '/form' }],
    marks: [
      { n: 1, target: { placeholder: 'メール' }, label: 'a' },
      { n: 2, target: { placeholder: 'パスワード' }, label: 'b' },
      { n: 3, target: { role: 'checkbox', name: '同意' }, label: 'c' },
    ],
  }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const a = marksOf(studio, '01-form');
  const [mail, pass, check] = a.marks;
  const cx = (b) => b.x + b.width / 2;
  const right = (f) => f.x + f.width;
  // 入力欄: 見出しは左上にあるので、丸は右上の角（中心が枠の右の辺の上）
  for (const m of [mail, pass]) assert.ok(Math.abs(cx(m.badge) - right(m.frame)) < 1, JSON.stringify(m));
  // チェック: 右上の角は文字に重なるので左上の角
  assert.ok(Math.abs(cx(check.badge) - check.frame.x) < 1, JSON.stringify(check));
  // 丸と見出し・文字の矩形が重ならない（shoot とは別に測る）
  const ctx = await browser.newContext({ viewport: { width: a.viewport.width, height: a.viewport.height }, deviceScaleFactor: a.viewport.scale });
  try {
    const pg = await ctx.newPage();
    await pg.goto(new URL('/form', app.url).href);
    const texts = [];
    for (const t of ['メールアドレス', 'パスワード', '利用規約に同意する長い文がここに続きます']) texts.push(await pg.getByText(t, { exact: true }).boundingBox());
    const overlap = (p, q) => p.x < q.x + q.width && p.x + p.width > q.x && p.y < q.y + q.height && p.y + p.height > q.y;
    for (const m of a.marks) for (const t of texts) assert.ok(!overlap(m.badge, t), `丸 ${m.n} が文字 ${JSON.stringify(t)} に重なっています`);
  } finally {
    await ctx.close();
  }
});

test('3 枚を撮る: 枠は #E5484D 4px・番号は 1 から・枠 1 つは番号なし・撮ったあと注釈が残らない・session.json に read の値', { skip }, async () => {
  const studio = setup('shoot3');
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  for (const s of ['01-list', '02-detail', '03-staff']) assert.ok(fs.statSync(out(studio, `${s}.png`)).size > 1000, s);
  assert.deepStrictEqual(fs.readdirSync(path.join(studio, 'output')).sort(), ['01-list.png', '02-detail.png', '03-staff.png']);

  const a = marksOf(studio, '01-list');
  assert.deepStrictEqual(a.marks.map((x) => x.n), [1, 2]);
  assert.ok(a.marks.every((x) => x.badge && Math.round(x.badge.width) === 28), '番号の丸は 28px');
  assert.strictEqual(a.leftAfter, 0);
  const b = marksOf(studio, '02-detail');
  assert.deepStrictEqual(b.marks.map((x) => x.n), [null]);
  assert.strictEqual(b.marks[0].badge, null, '枠 1 つのときは番号を描かない');
  // 枠は対象から 4px 外側・太さ 4px（画像の左の辺の真ん中が赤、その 8px 外は赤でない）
  const scale = a.viewport.scale;
  for (const [x, file] of [...a.marks.map((v) => [v, out(studio, "01-list.png")]), ...b.marks.map((v) => [v, out(studio, "02-detail.png")])]) {
    const f = x.frame;
    assert.ok(Math.abs(f.x - (x.box.x - 4)) < 0.5 && Math.abs(f.width - (x.box.width + 8)) < 0.5, '対象から 4px 外側');
    // 番号の丸（枠の左上の角に中心・直径 28px・白い縁）に重ならない高さで見る
    const midY = (f.y + Math.max(f.height / 2, 17)) * scale;
    const [onBorder, outside] = await pixels(file, [[(f.x + 2) * scale, midY], [(f.x - 6) * scale, midY]]);
    assert.ok(near(onBorder, RED), `枠の色が #E5484D ではありません: ${onBorder}`);
    assert.ok(!near(outside, RED), '枠の外まで赤い（太さが 4px でない）');
  }
  const session = readJson(path.join(studio, 'state', 'session.json'));
  assert.match(session.customerName, /^利用者 \d{3}$/, 'login 後の nameRead の read');
  assert.strictEqual(session.itemNo, 'BK-0001', 'cuts の read');
  assert.ok(!fs.readFileSync(path.join(studio, 'state', 'session.json'), 'utf8').includes(app.secret), '合鍵の値を書いていない');
});

test('枠の位置は boundingBox 由来: 同じ class のボタン 2 つ（名前が違う）の枠が、それぞれの要素の矩形と一致（差 ≤ 2px）', { skip }, async () => {
  const studio = setup('shootbox', ONE_CUT({
    slug: '01-dup',
    role: 'customer',
    title: '同じ class のボタン',
    steps: [{ do: 'goto', path: '/targets' }],
    marks: [
      { n: 1, target: { role: 'button', name: '左' }, label: '左のボタン' },
      { n: 2, target: { role: 'button', name: '右' }, label: '右のボタン' },
    ],
  }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const rec = marksOf(studio, '01-dup');
  const [left, right] = await measure('/targets', rec.viewport, ['左', '右']);
  assert.ok(Math.abs(right.x - left.x) > 50, '2 つのボタンは離れている（テストの前提）');
  for (const [mk, box] of [[rec.marks[0], left], [rec.marks[1], right]]) {
    assert.ok(Math.abs(mk.frame.x + 4 - box.x) <= 2 && Math.abs(mk.frame.y + 4 - box.y) <= 2, `枠の左上が要素とずれています: ${JSON.stringify({ frame: mk.frame, box })}`);
    // 画像でも確かめる: 要素の左の辺の 2px 外側（枠の線の上）が赤
    const s = rec.viewport.scale;
    const [px] = await pixels(out(studio, '01-dup.png'), [[(box.x - 2) * s, (box.y + box.height / 2) * s]]);
    assert.ok(near(px, RED), `要素の左に枠の線がありません: ${px}`);
  }
});

test('hide の対象は撮影時に visibility: hidden（画像の該当の位置が背景の白）', { skip }, async () => {
  const studio = setup('shoothide', ONE_CUT({
    slug: '01-hide',
    role: 'customer',
    title: '隠すリンク',
    steps: [{ do: 'goto', path: '/hidden-link' }, { do: 'waitText', text: '下の文' }],
  }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  // リンクは x 0〜200・y 40〜100（CSS px）に青で置いてある
  const [px] = await pixels(out(studio, '01-hide.png'), [[100 * 2, 70 * 2]]);
  assert.ok(near(px, WHITE, 8), `隠したはずのリンクが写っています: ${px}`);
  // 比べる相手: hide を外すと青く写る（テストが本当に見分けられること）
  const studio2 = setup('shoothide2', (s) => {
    ONE_CUT({ slug: '01-hide', role: 'customer', title: '隠すリンク', steps: [{ do: 'goto', path: '/hidden-link' }, { do: 'waitText', text: '下の文' }] })(s);
    s.hide = [];
  });
  assert.strictEqual((await shoot(studio2)).status, 0);
  const [px2] = await pixels(out(studio2, '01-hide.png'), [[100 * 2, 70 * 2]]);
  assert.ok(near(px2, [0, 0, 255], 24), `hide が無いのに青くない: ${px2}`);
});

test('ログインしない役（login は goto だけ・state: false）: 別の役がログインしたあとでも、ログイン前の画面を撮れる・状態を保存しない', { skip }, async () => {
  const studio = setup('shootguest', (s) => {
    s.roles = { guest: { viewport: 'mobile', state: false, login: [{ do: 'goto', path: '/login' }] }, ...s.roles };
    // 01-list（customer がログインする）のあとに、guest でログインの要る /items を開く → ログインの画面へ移される
    s.cuts.splice(1, 0, {
      slug: '01b-login',
      role: 'guest',
      title: 'ログインの画面',
      steps: [{ do: 'goto', path: '/items' }, { do: 'waitFor', path: '/login' }],
      marks: [{ target: { role: 'button', name: '利用者としてログイン' }, label: 'ここから入ります。' }],
    });
    s.guide.chapters[0].cuts.splice(1, 0, '01b-login');
  });
  const before = app.counts.login;
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.statSync(out(studio, '01b-login.png')).size > 1000);
  assert.strictEqual(app.counts.login - before, 1, 'ログインしたのは customer の 1 回だけ（guest は押していない）');
  assert.strictEqual(marksOf(studio, '01b-login').marks.length, 1);
  assert.ok(!fs.existsSync(path.join(studio, 'state', 'guest.json')), 'guest の状態を保存していない');
  assert.ok(fs.existsSync(path.join(studio, 'state', 'customer.json')), 'customer の状態は保存する（比べる相手）');
});

test('forbid.buttons の文言は押す前に終了コード 3 で止まり、画像を 1 枚も output/ に出さない（サーバに届かない）', { skip }, async () => {
  const studio = setup('shootforbid', (s) => {
    s.cuts = [
      s.cuts[0],
      { slug: '02-danger', role: 'customer', title: '危ない画面', steps: [{ do: 'goto', path: '/danger' }, { do: 'click', target: { css: 'button.x' } }] },
    ];
    s.guide.chapters = [{ title: '章', cuts: ['01-list', '02-danger'] }];
  });
  const before = app.counts.danger || 0;
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /cuts\[02-danger\]\.steps\[1\]/);
  assert.match(r.stderr, /押さないボタン「削除」/);
  assert.match(r.stderr, /押す前に止めました/);
  assert.strictEqual(app.counts.danger || 0, before, '押してしまいました');
  assert.deepStrictEqual(fs.readdirSync(path.join(studio, 'output')), [], '前のカットの画像も出さない');
});

test('全部のカットを撮るとき（--only なし）は、毎回どの役も新しくログインする・前の回の session.json の値を捨てる', { skip }, async () => {
  const studio = setup('shootfresh');
  const l0 = app.counts.login;
  const s0 = app.counts.staff;
  assert.strictEqual((await shoot(studio)).status, 0);
  const first = readJson(path.join(studio, 'state', 'session.json'));
  assert.ok(fs.existsSync(path.join(studio, 'state', 'customer.json')), '状態は保存する（--only で使う）');
  // 前の回に読んだ値が残っていても、次の全部撮りでは使わない
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({ ...first, oldVar: 'x' }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /どの役も新しくログインしました/);
  assert.strictEqual(app.counts.login - l0, 2, 'customer は 2 回ともログインする');
  assert.strictEqual(app.counts.staff - s0, 2, 'staff も 2 回とも合鍵で入り直す（新しい customer と組）');
  const second = readJson(path.join(studio, 'state', 'session.json'));
  assert.notStrictEqual(second.customerName, first.customerName, '別の会員になる');
  assert.strictEqual(second.baselineCustomerName, second.customerName);
  assert.strictEqual(second.oldVar, undefined, '前の回の値が残っている');
  // 比べる相手: --only は保存した状態を使い、ログインしない
  const l1 = app.counts.login;
  assert.strictEqual((await shoot(studio, ['--only', '01'])).status, 0);
  assert.strictEqual(app.counts.login, l1);
  assert.doesNotMatch((await shoot(studio, ['--only', '02'])).stdout, /新しくログインしました/);
});

test('--only 03 で 1 枚だけ撮り直す・state があればログインしない（login カウンタが増えない）', { skip }, async () => {
  const studio = setup('shootonly');
  assert.strictEqual((await shoot(studio)).status, 0);
  const t1 = fs.statSync(out(studio, '01-list.png')).mtimeMs;
  const t3 = fs.statSync(out(studio, '03-staff.png')).mtimeMs;
  const logins = app.counts.login;
  const staff = app.counts.staff;
  await new Promise((r) => setTimeout(r, 50));
  const r = await shoot(studio, ['--only', '03']);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /撮りました: output\/03-staff\.png/);
  assert.doesNotMatch(r.stdout, /01-list|02-detail/);
  assert.strictEqual(fs.statSync(out(studio, '01-list.png')).mtimeMs, t1, '01 は撮り直さない');
  assert.ok(fs.statSync(out(studio, '03-staff.png')).mtimeMs > t3, '03 は撮り直す');
  assert.strictEqual(app.counts.login, logins, 'state があるのにログインしました');
  assert.strictEqual(app.counts.staff, staff, 'state があるのに合鍵で入り直しました');
  const bad = await shoot(studio, ['--only', '09']);
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /--only 09 に合うカットがありません/);
});

test('保存した状態がサーバ側で切れていたら、ログインし直して撮る（nameRead の役も、nameRead の無い役も）', { skip }, async () => {
  const studio = setup('shootexpire');
  assert.strictEqual((await shoot(studio)).status, 0);
  const st = path.join(studio, 'state');
  // サーバ側のセッションが切れた状態を作る（cookie の値を知らないものに替える。savedAt は新しいまま）
  for (const [role, name] of [['customer', 'sid'], ['staff', 'staff']]) {
    const j = readJson(path.join(st, `${role}.json`));
    j.storageState.cookies = j.storageState.cookies.map((c) => (c.name === name ? { ...c, value: 'expired-value-0000' } : c));
    fs.writeFileSync(path.join(st, `${role}.json`), JSON.stringify(j));
  }
  const old = readJson(path.join(st, 'session.json')).customerName;
  const logins = app.counts.login;
  const staff = app.counts.staff;
  const r = await shoot(studio, ['--only', '01']);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /役「customer」: 保存したログイン状態が切れていたので、ログインし直しました/);
  assert.strictEqual(app.counts.login, logins + 1);
  const now = readJson(path.join(st, 'session.json'));
  assert.notStrictEqual(now.customerName, old, '入り直した会員の名前に替わる');
  assert.strictEqual(now.baselineCustomerName, now.customerName);
  const r3 = await shoot(studio, ['--only', '03']);
  assert.strictEqual(r3.status, 0, r3.out);
  assert.match(r3.stdout, /役「staff」: 保存したログイン状態が切れていたので、ログインし直しました/);
  assert.strictEqual(app.counts.staff, staff + 1);
});

test('保存した状態が切れていて、ログインもできないときは終了コード 2', { skip }, async () => {
  const studio = setup('shootexpire2', (s) => {
    s.roles.customer.login[1] = { do: 'click', target: { role: 'button', name: '利用者としてログイン' } };
    s.roles.customer.login[2] = { do: 'waitFor', path: '/never' };
  });
  const st = path.join(studio, 'state');
  fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'customer.json'), JSON.stringify({ savedAt: new Date().toISOString(), storageState: { cookies: [], origins: [] } }));
  fs.writeFileSync(path.join(st, 'session.json'), JSON.stringify({ customerName: '利用者 999' }));
  const r = await runAsync('shoot.mjs', ['--studio', studio, '--only', '01', '--timeout-ms', '1500'], { timeout: 180000 });
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.stderr, /ログインできません/);
  assert.ok(!fs.existsSync(path.join(st, 'customer.json')), '切れた状態は捨てる');
});

test('押す対象が 0 件のとき終了コード 3・押す対象が 2 件のとき終了コード 3（どのカットのどの対象かを 1 行で）／枠の対象が 0 件なら外して撮る（0.3.1）・2 件なら止めずに「注意:」（0.2.3）', { skip }, async () => {
  const mk = (slug, target) => ONE_CUT({ slug, role: 'customer', title: '対象', steps: [{ do: 'goto', path: '/targets' }], marks: [{ target, label: 'x' }] });
  // 0.3.1: 枠（marks）の対象が見つからないときは止めず、その枠を外して撮る（旧=終了コード 3。予行で、今いる画面のメニューの項目が
  // リンクでなく文字になっていて止まった）。どのカットのどの枠かを「注意:」の 1 行で出す
  const s0 = setup('shoot0', mk('01-zero', { role: 'button', name: '無いボタン' }));
  const r0 = await shoot(s0, ['--timeout-ms', '1500']);
  assert.strictEqual(r0.status, 0, r0.out);
  assert.ok(r0.stdout.split('\n').some((l) => l.startsWith('注意: 01-zero の枠（button「無いボタン」）が見つからないので外しました') && /cuts\[01-zero\]\.marks\[0\]/.test(l)), r0.stdout);
  assert.match(r0.stdout, /^外した枠: 1 件（01-zero の枠（button「無いボタン」））$/m);
  assert.ok(fs.existsSync(out(s0, '01-zero.png')), '枠を外して撮った画像がある');
  assert.deepStrictEqual(marksOf(s0, '01-zero').marks, []);
  assert.deepStrictEqual(readJson(path.join(s0, 'work', 'marks', '01-zero.json')).dropped, [0]);
  // 押す手順（click）の対象が 0 件なら、今までどおり終了コード 3（その手順の場所と対象つき）
  const s1 = setup('shoot0click', ONE_CUT({ slug: '01-zero-click', role: 'customer', title: '対象', steps: [{ do: 'goto', path: '/targets' }, { do: 'click', target: { role: 'button', name: '無いボタン' } }] }));
  const r1 = await shoot(s1, ['--timeout-ms', '1500']);
  assert.strictEqual(r1.status, 3, r1.out);
  assert.ok(r1.stderr.split('\n').some((l) => /cuts\[01-zero-click\]\.steps\[1\]/.test(l) && /button「無いボタン」/.test(l) && /見つかりません/.test(l)), r1.stderr);
  assert.ok(!fs.existsSync(out(s1, '01-zero-click.png')));
  // waitFor の対象が 0 件も、今までどおり終了コード 3
  const s2w = setup('shoot0wait', ONE_CUT({ slug: '01-zero-wait', role: 'customer', title: '対象', steps: [{ do: 'goto', path: '/targets' }, { do: 'waitFor', target: { role: 'heading', name: '無い見出し' } }] }));
  const r2w = await shoot(s2w, ['--timeout-ms', '1500']);
  assert.strictEqual(r2w.status, 3, r2w.out);
  assert.match(r2w.stderr, /cuts\[01-zero-wait\]\.steps\[1\]: heading「無い見出し」/);
  // 0.2.3: 枠（marks）は押さないので、2 件見えていても止めない。見えている最初の 1 つに付けて「注意:」を 1 行
  const s2 = setup('shoot2', mk('01-two', { css: 'button.dup' }));
  const r2 = await shoot(s2, ['--timeout-ms', '5000']);
  assert.strictEqual(r2.status, 0, r2.out);
  const notes = r2.stdout.split('\n').filter((l) => l.startsWith('注意: ') && /cuts\[01-two\]\.marks\[0\]/.test(l) && /CSS button\.dup/.test(l) && /2 件見えている/.test(l));
  assert.strictEqual(notes.length, 1, r2.stdout);
  // 押す手順（click）の対象が 2 件なら、今までどおり終了コード 3（押す対象は推測しない）
  const s3 = setup('shoot3', ONE_CUT({ slug: '01-click-two', role: 'customer', title: '対象', steps: [{ do: 'goto', path: '/targets' }, { do: 'click', target: { css: 'button.dup' } }] }));
  const r3 = await shoot(s3, ['--timeout-ms', '5000']);
  assert.strictEqual(r3.status, 3, r3.out);
  assert.ok(r3.stderr.split('\n').some((l) => /cuts\[01-click-two\]\.steps\[1\]/.test(l) && /CSS button\.dup/.test(l) && /2 件あり/.test(l)), r3.stderr);
  assert.ok(!fs.existsSync(out(s3, '01-click-two.png')));
});

test('0.2.3 同じ名前のリンク 2 つ（本文と下の固定）: 枠は本文の「予約する」に付けて終了コード 0・「注意:」は 1 行だけ', { skip }, async () => {
  const studio = setup('shoot-dup', ONE_CUT({ slug: '01-dup-links', role: 'customer', title: '同じ名前', steps: [{ do: 'goto', path: '/dup-links' }], marks: [{ n: 1, target: { role: 'heading', name: '同じ名前' }, label: 'a' }, { n: 2, target: { role: 'link', name: '予約する' }, label: 'b' }] }));
  const r = await shoot(studio, ['--timeout-ms', '5000']);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.existsSync(out(studio, '01-dup-links.png')));
  const notes = r.stdout.split('\n').filter((l) => l.startsWith('注意: 01-dup-links: 枠 2'));
  assert.strictEqual(notes.length, 1, r.stdout);
  assert.match(notes[0], /link「予約する」 が 2 件見えている/);
  assert.match(notes[0], /見えている最初の 1 つ/);
  // 枠の位置は本文の「予約する」（#in-flow: 上から 80px 下・幅 220px）。下の固定のもの（幅いっぱい・高さ 56px）ではない
  const rec = marksOf(studio, '01-dup-links');
  const b = rec.marks[1].box;
  assert.ok(Math.abs(b.width - 220) <= 2 && Math.abs(b.height - 44) <= 2, JSON.stringify(b));
});

test('read の値: reservationDate（YYYY-MM-DD）と reservationCode を session.json に書く（依頼文版と同じキー名）', { skip }, async () => {
  const studio = setup('shootread', ONE_CUT({
    slug: '01-done',
    role: 'customer',
    title: '完了',
    steps: [
      { do: 'goto', path: '/done?d=16' },
      { do: 'read', target: { css: 'main' }, var: 'reservationCode', pattern: '予約番号:\\s*(R-\\d+)' },
      { do: 'read', target: { css: 'main' }, var: 'reservationDate', pattern: '(\\d{1,2}月\\d{1,2}日)', format: 'ymd' },
    ],
    marks: [{ target: { text: '予約は完了しています', exact: false }, label: '完了' }],
  }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const s = readJson(path.join(studio, 'state', 'session.json'));
  assert.strictEqual(s.reservationCode, 'R-16');
  assert.match(s.reservationDate, /^\d{4}-10-16$/);
  assert.ok(s.customerName && s.baselineCustomerName);
  assert.strictEqual(fs.statSync(path.join(studio, 'state', 'session.json')).mode & 0o777, 0o600);
});

test('shoot.mjs: context を自分で作らない・画像加工のライブラリを使わない・node --check', () => {
  const src = fs.readFileSync(SHOOT, 'utf8');
  assert.ok(!/\.newContext\(/.test(src) && !/chromium\.launch\(/.test(src));
  assert.ok(!/sharp|jimp|canvas['"]|pngjs/.test(src));
  assert.ok(/boundingBox|markBoxes/.test(src));
  assert.ok(/position:\s*"fixed"/.test(src));
  assert.ok(!/fullPage:\s*true/.test(src));
  const { spawnSync } = require('node:child_process');
  assert.strictEqual(spawnSync(process.execPath, ['--check', SHOOT]).status, 0);
});

// ---------------------------------------------------------------- 0.2.2: 押したあとの待ち・確定の行・読み込み直しの保険

const RESERVE_CUT = (extra = []) => ({
  slug: '01-reserved',
  role: 'customer',
  title: '予約したあとの履歴',
  steps: [{ do: 'goto', path: '/slow-reserve' }, { do: 'click', target: { role: 'button', name: 'この内容で予約する' } }, ...extra],
});

test('0.2.2 確定 → goto 履歴: POST の返事が 1 秒遅れても、返事と画面の移動を待ってから履歴を開く（キャンセルが出る・開き直さない）・「確定を押しました」の行（ログインの POST は数えない）', { skip }, async () => {
  const cut = RESERVE_CUT([{ do: 'goto', path: '/slow-history' }, { do: 'waitFor', target: { role: 'button', name: 'キャンセル', exact: false, first: true } }]);
  cut.marks = [{ target: { role: 'button', name: 'キャンセル', exact: false, first: true }, label: 'キャンセル' }];
  const studio = setup('shootconfirm', ONE_CUT(cut, ['この内容で予約する']));
  const h0 = app.counts.slowHistory || 0;
  const r0 = app.counts.slowReserve || 0;
  const r = await shoot(studio, ['--timeout-ms', '4500']);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual((app.counts.slowReserve || 0) - r0, 1, '予約は 1 件だけ');
  // 返事を待ってから開いたので、1 回目に開いた履歴にもうキャンセルが出ている（読み込み直しの保険に頼っていない）
  assert.strictEqual((app.counts.slowHistory || 0) - h0, 1, `履歴を ${(app.counts.slowHistory || 0) - h0} 回開きました`);
  const lines = r.stdout.split('\n').filter((l) => l.startsWith('確定を押しました: '));
  // その場の 1 行と、最後のまとめの 1 行（同じ文）。ログインの POST（/login）では出ない
  assert.strictEqual(lines.length, 2, r.stdout);
  assert.ok(lines.every((l) => l === '確定を押しました: 01-reserved の「この内容で予約する」（アプリが受け付けました。データが 1 件できています）'), r.stdout);
  assert.doesNotMatch(r.stdout, /確定はこの回では押していません/);
  assert.ok(fs.existsSync(out(studio, '01-reserved.png')));
});

test('0.2.2 確定を押さない回は「確定はこの回では押していません」を最後に出す', { skip }, async () => {
  const studio = setup('shootnoconfirm', ONE_CUT({ slug: '01-list', role: 'customer', title: '一覧', steps: [{ do: 'goto', path: '/items' }, { do: 'click', target: { role: 'link', name: 'やさしい料理の本' } }, { do: 'waitFor', path: '/items/' }] }));
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /^確定はこの回では押していません（データは作っていません）$/m);
  assert.doesNotMatch(r.stdout, /確定を押しました/);
});

test('0.2.2 確定を押したあとで止まったとき: メッセージに「確定を押しました」と「打ち直すと、もう 1 件」・--only を勧めない', { skip }, async () => {
  const studio = setup('shootconfirmstop', ONE_CUT(RESERVE_CUT([{ do: 'waitFor', target: { role: 'heading', name: '無い見出し' } }]), ['この内容で予約する']));
  const r = await shoot(studio, ['--timeout-ms', '3000']);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /確定を押しました: 01-reserved の「この内容で予約する」（アプリが受け付けました。データが 1 件できています）/);
  assert.match(r.stderr, /打ち直すと、もう 1 件できます/);
  assert.doesNotMatch(r.stderr, /--only 01-reserved/);
  assert.match(r.stderr, /--only を付けずに全部を撮り直す/);
});

test('0.2.2 確定を押す前に止まったとき: メッセージに「確定はこの回では押していません」', { skip }, async () => {
  const studio = setup('shootconfirmbefore', ONE_CUT({ slug: '01-x', role: 'customer', title: 'x', steps: [{ do: 'goto', path: '/slow-reserve' }, { do: 'click', target: { role: 'button', name: '無いボタン' } }] }));
  const r0 = app.counts.slowReserve || 0;
  const r = await shoot(studio, ['--timeout-ms', '1500']);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /確定はこの回では押していません/);
  assert.strictEqual(app.counts.slowReserve || 0, r0);
});

test('0.2.2 読み込み直しの保険: goto の直後の waitFor が見つからないまま待ちの 1/3 たったら、その URL を 1 回だけ開き直す（GET）', { skip }, async () => {
  // /flaky-list はこのテストで初めて開く（1 回目は空・2 回目からボタンが出る）
  assert.strictEqual(app.counts.flakyList || 0, 0);
  const s1 = setup('shootreload', ONE_CUT({ slug: '01-list', role: 'customer', title: '一覧', steps: [{ do: 'goto', path: '/flaky-list' }, { do: 'waitFor', target: { role: 'button', name: 'キャンセル' } }] }));
  const r1 = await shoot(s1, ['--timeout-ms', '3000']);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.strictEqual(app.counts.flakyList, 2, '1 回だけ開き直す');
  // 開き直しても出ないとき: 2 回開いて、待ちの全体の秒と「1 回読み込み直しました」を出して終了コード 3
  const n0 = app.counts.flakyNever || 0;
  const s2 = setup('shootreload2', ONE_CUT({ slug: '01-never', role: 'customer', title: '一覧', steps: [{ do: 'goto', path: '/flaky-never' }, { do: 'waitFor', target: { role: 'button', name: 'キャンセル' } }] }));
  const r2 = await shoot(s2, ['--timeout-ms', '3000']);
  assert.strictEqual(r2.status, 3, r2.out);
  assert.strictEqual((app.counts.flakyNever || 0) - n0, 2);
  assert.match(r2.stderr, /button「キャンセル」 が 3 秒待っても見つかりません（途中で \/flaky-never を 1 回読み込み直しました・画面: \/flaky-never）/);
  // goto の直後でない waitFor は開き直さない（押したあとの画面などを開き直すと、押す前に戻ることがある）
  const m0 = app.counts.flakyNever || 0;
  const s3 = setup('shootreload3', ONE_CUT({ slug: '01-never', role: 'customer', title: '一覧', steps: [{ do: 'goto', path: '/flaky-never' }, { do: 'waitText', text: 'まだありません' }, { do: 'waitFor', target: { role: 'button', name: 'キャンセル' } }] }));
  const r3 = await shoot(s3, ['--timeout-ms', '3000']);
  assert.strictEqual(r3.status, 3, r3.out);
  assert.strictEqual((app.counts.flakyNever || 0) - m0, 1);
  assert.doesNotMatch(r3.stderr, /読み込み直しました/);
});

test('0.2.2 isWriteRequest・confirmLine: GET・ビーコン・計測の送り先は書き込みに数えない／返事の状態で行を変える', async () => {
  const lib = await import(LIB_URL);
  const w = (method, url, resourceType = 'fetch') => lib.isWriteRequest({ method, url, resourceType });
  assert.strictEqual(w('POST', 'https://app.example/reserve/time'), true);
  assert.strictEqual(w('POST', 'https://xyz.supabase.co/rest/v1/reservations'), true); // 画面から直接書くアプリ
  assert.strictEqual(w('POST', 'https://app.example/login', 'document'), true);
  assert.strictEqual(w('DELETE', 'https://app.example/api/x', 'xhr'), true);
  assert.strictEqual(w('GET', 'https://app.example/reserve/history'), false);
  assert.strictEqual(w('HEAD', 'https://app.example/'), false);
  assert.strictEqual(w('OPTIONS', 'https://app.example/'), false);
  assert.strictEqual(w('POST', 'https://app.example/x', 'ping'), false);
  assert.strictEqual(w('POST', 'https://app.example/_vercel/insights/event'), false);
  assert.strictEqual(w('POST', 'https://o1.ingest.de.sentry.io/api/1/envelope/'), false);
  assert.strictEqual(w('POST', 'https://region1.google-analytics.com/g/collect'), false);
  assert.strictEqual(w('POST', 'not a url'), false);
  const ok = { writes: [{ status: 200, done: true, failed: false }] };
  assert.strictEqual(lib.confirmLine('06-reserved', 'この内容で予約する', ok), '確定を押しました: 06-reserved の「この内容で予約する」（アプリが受け付けました。データが 1 件できています）');
  assert.match(lib.confirmLine('a', 'b', { writes: [{ status: 500, done: true, failed: false }] }), /エラー（500）.*できていないかもしれません/);
  assert.match(lib.confirmLine('a', 'b', { writes: [{ status: null, done: true, failed: true }] }), /エラー（応答なし）/);
  assert.match(lib.confirmLine('a', 'b', { writes: [{ status: null, done: false, failed: false }] }, 10000), /10 秒待ちきれませんでした/);
  assert.deepStrictEqual({ ...lib.AFTER_CLICK_SETTLE }, { minMs: 300, quietMs: 500, maxMs: 10000 });
  // 確定の判定: 書き込みが出て、ログインのボタンではないもの（デモのログインも POST を出す）
  assert.strictEqual(lib.isConfirmPress('この内容で予約する', ok), true);
  assert.strictEqual(lib.isConfirmPress('お客さんとしてデモでログイン', ok), false);
  assert.strictEqual(lib.isConfirmPress('Sign In', ok), false);
  assert.strictEqual(lib.isConfirmPress('この内容で予約する', { writes: [] }), false);
  const ex = await import(require('node:url').pathToFileURL(path.join(SCRIPTS, 'explore.mjs')).href);
  assert.strictEqual(ex.isLoginButtonName, lib.isLoginButtonName, 'explore は lib の判定をそのまま export する');
});

// ---------------------------------------------------------------- 0.3.7 B: 確定の記録（v037.test.js の契約 B。ブラウザを使う分はここ）

test('0.3.7 B 1 回目は確定を押して work/confirmed/ に記録する → 2 回目（全部撮る）は押す前に止まる（予約は増えない・画像とログインの状態はそのまま）', { skip }, async () => {
  const cut = RESERVE_CUT([{ do: 'waitFor', target: { role: 'heading', name: '予約が完了しました' } }]);
  const studio = setup('shootrecord', ONE_CUT(cut, ['この内容で予約する']));
  const r0 = app.counts.slowReserve || 0;
  const r1 = await shoot(studio, ['--timeout-ms', '6000']);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.strictEqual((app.counts.slowReserve || 0) - r0, 1, '1 回目は 1 件');
  const rec = readJson(path.join(studio, 'work', 'confirmed', 'shoot-01-reserved.json'));
  assert.strictEqual(rec.role, 'customer');
  assert.deepStrictEqual(rec.presses.map((x) => x.button), ['この内容で予約する']);
  assert.match(rec.presses[0].line, /^確定を押しました: 01-reserved の「この内容で予約する」/);
  assert.ok(!Number.isNaN(Date.parse(rec.presses[0].at)));
  const png = fs.readFileSync(out(studio, '01-reserved.png'));
  const r2 = await shoot(studio, ['--timeout-ms', '6000']);
  assert.strictEqual(r2.status, 3, r2.out);
  assert.strictEqual((app.counts.slowReserve || 0) - r0, 1, '2 回目は押していない');
  assert.match(r2.stderr, /前の回で「この内容で予約する」を押してデータを作っています/);
  assert.match(r2.stderr, /次にすること: \(a\) 前の回の画像をそのまま使うなら/);
  assert.ok(fs.readFileSync(out(studio, '01-reserved.png')).equals(png), '画像を撮り直した');
  assert.ok(fs.existsSync(path.join(studio, 'state', 'customer.json')), 'ログインの状態を捨てた');
});

test('0.3.7 B 名前の無い対象（css）で押す確定も、記録があれば押す直前に止まる（予約は増えない）・記録が無ければ押せる', { skip }, async () => {
  const cut = { slug: '01-css', role: 'customer', title: '予約', steps: [{ do: 'goto', path: '/slow-reserve' }, { do: 'click', target: { css: '#ok' } }, { do: 'waitFor', target: { role: 'heading', name: '予約が完了しました' } }] };
  const studio = setup('shootrecordcss', ONE_CUT(cut, ['この内容で予約する']));
  const r0 = app.counts.slowReserve || 0;
  const r1 = await shoot(studio, ['--timeout-ms', '6000']);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.strictEqual((app.counts.slowReserve || 0) - r0, 1, '記録が無ければ押せる');
  const r2 = await shoot(studio, ['--timeout-ms', '6000']);
  assert.strictEqual(r2.status, 3, r2.out);
  assert.strictEqual((app.counts.slowReserve || 0) - r0, 1, '押す直前に止まっていない');
  assert.match(r2.stderr, /^cuts\[01-css\]: 前の回で「この内容で予約する」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました（.+ に押しました）$/m);
  assert.match(r2.stderr, /確定はこの回では押していません/);
  assert.doesNotMatch(r2.stderr, /--only を付けずに全部を撮り直す/, '記録で止めたときは全部の撮り直しを勧めない');
});

test('0.3.7 B 確定を押したあとで止まったときの次にすることは、データと記録を消してから全部を撮り直す', { skip }, async () => {
  const studio = setup('shootrecordstop', ONE_CUT(RESERVE_CUT([{ do: 'waitFor', target: { role: 'heading', name: '無い見出し' } }]), ['この内容で予約する']));
  const r = await shoot(studio, ['--timeout-ms', '3000']);
  assert.strictEqual(r.status, 3, r.out);
  assert.ok(fs.existsSync(path.join(studio, 'work', 'confirmed', 'shoot-01-reserved.json')), '止まった回の確定も記録する');
  const hint = r.stderr.split('\n').find((l) => l.startsWith('次にすること: '));
  assert.match(hint, /アプリで作られたデータ（予約など）を消し、Finder／エクスプローラーで記録 ".+shoot-01-reserved\.json" を削除してから、台本を直して node ".+shoot\.mjs"（--only を付けずに全部を撮り直す/);
});
