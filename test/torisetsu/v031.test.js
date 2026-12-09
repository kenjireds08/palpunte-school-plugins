#!/usr/bin/env node
/**
 * 0.3.1 のテスト: 見つからない枠は外して撮る（build も説明を載せない）・探索の事実に無い名前の注意・選択欄の名前（label 由来）・
 * 台本の前の --login-path・押す・押さないの 3 択（app.press・app.allowNamed）・既定で写さない合鍵のリンク・scrollTo の上寄せ・
 * aria の打ち切りの注記・同梱の練習用ホスト。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v031.test.js
 *   TORISETSU_PW_ROOT が無いと Playwright を使うテストは skip。関数の検査は常に動く。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { LIB_URL, PW_SKIP, SKILL, tmpDir, studioWithPw, startTestApp, exampleScenario, writeScenario, readJson, run, runAsync } = require('./helpers.js');

const skip = PW_SKIP;
const lib = () => import(LIB_URL);
const errWhere = (errs) => errs.map((e) => `${e.where}|${e.key}`);
/** ひな形の台本（URL はテストで立てないので localhost のまま） */
const example = () => readJson(path.join(SKILL, 'templates', 'scenario.example.json'));

let app;
test.before(async () => {
  if (skip) return;
  app = await startTestApp();
});
test.after(async () => {
  if (app) await app.close();
});

/** 架空アプリに向けたひな形の台本を置いた作業フォルダ（カットを 1 枚にする） */
function setupCut(prefix, cut, mutate) {
  const studio = studioWithPw(prefix);
  const s = exampleScenario(app.url);
  s.cuts = [cut];
  s.guide.chapters = [{ title: '章', cuts: [cut.slug] }];
  delete s.video;
  if (mutate) mutate(s);
  writeScenario(studio, s);
  return studio;
}
const shoot = (studio, args = []) => runAsync('shoot.mjs', ['--studio', studio, ...args], { timeout: 180000 });
const marksJson = (studio, slug) => readJson(path.join(studio, 'work', 'shoot-tmp', `${slug}.marks.json`));

// ---------------------------------------------------------------- 同梱の練習用ホスト（ブラウザなし）

test('同梱の練習用ホストは localhost と 127.0.0.1 だけ（題材のホストは依頼主が作業フォルダの一覧に足す）', async () => {
  const j = readJson(path.join(SKILL, 'references', 'practice-hosts.json'));
  assert.deepStrictEqual(j.hosts, ['localhost', '127.0.0.1']);
  const { practiceHosts } = await lib();
  const studio = tmpDir('v031-hosts');
  fs.writeFileSync(path.join(studio, 'practice-hosts.json'), JSON.stringify({ _note: '依頼主がテスト用と答えた', hosts: ['demo.example.invalid'] }));
  assert.deepStrictEqual(practiceHosts(studio), ['localhost', '127.0.0.1', 'demo.example.invalid']);
});

// ---------------------------------------------------------------- 押す・押さないの 3 択（ブラウザなし）

test('app.press: none・main・all だけ・none なのに押すボタンがあれば NG・main は押すボタン 3 つまで／all は台本に書いた数まで', async () => {
  const { validateScenario, pressModeOf, PRESS_MODES } = await lib();
  assert.deepStrictEqual([...PRESS_MODES], ['none', 'main', 'all']);
  const s = example();
  assert.strictEqual(pressModeOf(s), 'main', '書いていなければ main');
  assert.deepStrictEqual(validateScenario(s), []);
  const bad = example();
  bad.app.press = 'everything';
  assert.deepStrictEqual(errWhere(validateScenario(bad)), ['app|press']);
  const none = example();
  none.app.press = 'none';
  assert.deepStrictEqual(validateScenario(none), [], '押すボタンが無ければ none は通る');
  none.app.allowConfirm = ['借りる'];
  assert.deepStrictEqual(errWhere(validateScenario(none)), ['app|press']);
  const four = example();
  four.app.allowConfirm = ['保存する', '追加する', '更新する', '送信する'];
  assert.deepStrictEqual(errWhere(validateScenario(four)), ['app|allowConfirm'], 'main は 3 つまで');
  assert.match(validateScenario(four)[0].message, /app\.press を "all" にすると数の上限が無くなります/);
  four.app.press = 'all';
  assert.deepStrictEqual(validateScenario(four), [], 'all は台本に書いた数まで');
});

test('app.press が all なら、押してよいボタンを押すカットが 2 つ以上でも通る・押す動画が 2 本でも注意しない（main は今までどおり）', async () => {
  const { validateScenario, videoWarnings } = await lib();
  const two = example();
  two.app.allowConfirm = ['借りる'];
  two.cuts[1].steps.push({ do: 'click', target: { role: 'button', name: '借りる' } }, { do: 'waitText', text: '借りました' });
  two.cuts.push({ slug: '04-again', role: 'customer', title: 'もう 1 冊', steps: [{ do: 'goto', path: '/items/1' }, { do: 'click', target: { role: 'button', name: '借りる' } }, { do: 'waitText', text: '借りました' }] });
  two.guide.chapters[0].cuts.push('04-again');
  assert.deepStrictEqual(errWhere(validateScenario(two)), ['cuts[04-again]|steps'], 'main は押すカット 1 つだけ');
  two.app.press = 'all';
  assert.deepStrictEqual(validateScenario(two), []);
  // 動画: 押す動画 2 本
  const v = example();
  v.app.allowConfirm = ['借りる'];
  const vid = (id, chapter) => ({ id, chapter, title: id, role: 'customer', maxSec: 30, voice: { character: '四国めたん', style: 'ノーマル' }, steps: [{ sleep: 0.3, do: 'goto', path: '/items/1' }, { say: '借ります。', do: 'click', target: { role: 'button', name: '借りる' } }] });
  delete v.video;
  v.guide.chapters = [{ title: '一', cuts: ['01-list', '02-detail'] }, { title: '二', cuts: ['03-staff'] }];
  v.videos = [vid('a', 1), vid('b', 2)];
  assert.ok(videoWarnings(v).some((w) => /押す動画が 2 本あります/.test(w.message)));
  v.app.press = 'all';
  assert.ok(!videoWarnings(v).some((w) => /押す動画が 2 本あります/.test(w.message)));
});

test('app.allowNamed: 削除・退会などは allowConfirm だけでは押せない・依頼文で名指しされたボタン（allowNamed）なら押せる・forbid.buttons と重ならない', async () => {
  const { validateScenario, isAllowedConfirm } = await lib();
  const s = example();
  s.forbid.buttons = ['新規登録'];
  s.app.allowConfirm = ['この本を削除する'];
  const e1 = validateScenario(s);
  assert.deepStrictEqual(errWhere(e1), ['app|allowConfirm[0]']);
  assert.match(e1[0].message, /app\.allowNamed に書けます/);
  s.app.allowNamed = ['この本を削除する'];
  assert.deepStrictEqual(validateScenario(s), []);
  // allowNamed だけでも押してよいボタンになる（shoot・record の門と、押したあとの見張り）
  const n = example();
  n.forbid.buttons = ['新規登録'];
  n.app.allowNamed = ['退会する'];
  assert.deepStrictEqual(validateScenario(n), []);
  assert.strictEqual(isAllowedConfirm(n, '退会する'), true);
  assert.strictEqual(isAllowedConfirm(n, '退会'), false, '完全一致だけ');
  n.forbid.buttons = ['新規登録', '削除'];
  n.app.allowNamed = ['この本を削除する'];
  assert.deepStrictEqual(errWhere(validateScenario(n)), ['app|allowNamed[0]'], 'forbid.buttons の「削除」と重なる');
  n.app.allowNamed = 'x';
  assert.deepStrictEqual(errWhere(validateScenario(n)), ['app|allowNamed']);
  // 数え方: allowConfirm と allowNamed を合わせて 3 つまで（all なら上限なし）
  const c = example();
  c.forbid.buttons = [];
  c.app.allowConfirm = ['保存する', '追加する'];
  c.app.allowNamed = ['退会する', '解約する'];
  assert.deepStrictEqual(errWhere(validateScenario(c)), ['app|allowConfirm']);
  c.app.press = 'all';
  assert.deepStrictEqual(validateScenario(c), []);
});

// ---------------------------------------------------------------- 既定で写さないもの（ブラウザなし）

test('effectiveHide: どの台本にも合鍵のリンク（/auth/ の下・token=）を隠す既定が付く・台本の hide は後ろに足す・toHideCss は今までどおり', async () => {
  const { effectiveHide, DEFAULT_HIDE, hideSelector, toHideCss } = await lib();
  assert.strictEqual(DEFAULT_HIDE.length, 2);
  const sel = hideSelector(effectiveHide({ hide: [{ hrefStartsWith: '/staff/pair' }] }));
  assert.match(sel, /^a\[href\*="\/auth\/"\]:not\(\[href\*="\/auth\/login"\]\)/);
  assert.match(sel, /a\[href\*="token="\]/);
  assert.match(sel, /a\[href\^="\/staff\/pair"\]$/);
  assert.strictEqual(hideSelector(effectiveHide({})), hideSelector(DEFAULT_HIDE), 'hide が無い台本にも既定は付く');
  assert.strictEqual(hideSelector(effectiveHide({ hide: null })), hideSelector(DEFAULT_HIDE));
  assert.strictEqual(toHideCss([{ hrefStartsWith: '/auth/demo/pair' }]), 'a[href^="/auth/demo/pair"] { visibility: hidden !important; }');
});

// ---------------------------------------------------------------- 探索の事実に無い名前・viewOnly の勧め（ブラウザなし）

/** 作業フォルダに探索の結果（summary.json）を置く */
function withExplore(dir, folder, pages) {
  const d = path.join(dir, 'work', 'explore', folder);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'summary.json'), JSON.stringify({ pages }));
}

test('scenarioWarnings（0.3.1）: その画面の探索の事実に無い名前を枠か最初の押す手順で指すと「注意:」・ある名前・押したあとの枠・差し込みは見ない', async () => {
  const { scenarioWarnings, exploreScreens, samePagePath } = await lib();
  assert.strictEqual(samePagePath('/admin/customers/:id', '/admin/customers/8f3a'), true);
  assert.strictEqual(samePagePath('/admin/customers/', '/admin/customers'), true);
  assert.strictEqual(samePagePath('/admin', '/admin/customers'), false);
  const dir = tmpDir('v031-facts');
  withExplore(dir, 'customer', [
    { path: '/items', links: [{ name: 'やさしい料理の本' }, { name: '本の一覧へ' }], buttons: [{ name: '借りる' }], controls: [{ role: 'combobox', name: '並べ方', value: '新しい順' }], headings: ['本の一覧'], fields: [] },
  ]);
  withExplore(dir, 'guest', [{ path: '/items', links: [{ name: 'ログイン' }], buttons: [], controls: [], headings: [], fields: [] }]);
  const screens = exploreScreens(dir);
  assert.strictEqual(screens.length, 2);
  const s = example();
  s.cuts[0].marks = [
    { n: 1, target: { role: 'link', name: '本の一覧' }, label: 'a' },
    { n: 2, target: { role: 'link', name: 'やさしい料理の本' }, label: 'b' },
    { n: 3, target: { role: 'combobox', name: '新しい順' }, label: 'c' },
    { n: 4, target: { role: 'combobox', name: '並べ方' }, label: 'd' },
    { n: 5, target: { role: 'link', name: '{{var.itemNo}}' }, label: 'e' },
    { n: 6, target: { placeholder: '書名で探す' }, label: 'f' },
  ];
  const w = scenarioWarnings(s, { exploreScreens: screens }).filter((x) => /探索の/.test(x.message) && /がありません/.test(x.message));
  assert.deepStrictEqual(w.map((x) => x.where), ['cuts[01-list].marks[0]', 'cuts[01-list].marks[2]']);
  assert.match(w[0].message, /探索の customer の \/items の links に link「本の一覧」がありません（探索では見出し（heading）でした）/);
  assert.match(w[0].message, /shoot はこの枠を外して撮ります（止まりません）/);
  assert.match(w[0].message, /リンクではなく文字になっていることがあります/);
  assert.match(w[1].message, /controls に combobox「新しい順」がありません/);
  // 押す手順: goto の画面で最初に押すもの（その先の画面は分からないので見ない）
  const c = example();
  c.cuts[1].steps = [{ do: 'goto', path: '/items' }, { do: 'click', target: { role: 'link', name: '無い本' } }, { do: 'click', target: { role: 'button', name: 'もっと無いボタン' } }, { do: 'waitFor', path: '/items/' }];
  const wc = scenarioWarnings(c, { exploreScreens: screens }).filter((x) => /がありません/.test(x.message));
  assert.deepStrictEqual(wc.map((x) => x.where), ['cuts[02-detail].steps[1]']);
  assert.match(wc[0].message, /shoot・record はこの手順で止まります/);
  // 押したあとの枠は見ない（02-detail の枠「借りる」は /items/1 の画面）
  assert.ok(!scenarioWarnings(example(), { exploreScreens: screens }).some((x) => /がありません/.test(x.message)));
  // 探索の結果が無ければ何も出さない
  assert.deepStrictEqual(scenarioWarnings(s, {}).filter((x) => /がありません/.test(x.message)), []);
});

test('scenarioWarnings（0.3.1）: 入力欄と書き換えのボタンがある画面を見るだけのカットに forbid.viewOnly を勧める（入れてあれば・押す・入れるカットは出さない）', async () => {
  const { scenarioWarnings, exploreScreens, viewOnlyPrefix } = await lib();
  assert.strictEqual(viewOnlyPrefix('/admin/customers/:id'), '/admin/customers/');
  assert.strictEqual(viewOnlyPrefix('/admin/holidays'), '/admin/holidays');
  const dir = tmpDir('v031-viewonly');
  withExplore(dir, 'staff', [{ path: '/staff', links: [], buttons: [{ name: 'メモを保存' }], controls: [], headings: ['スタッフ画面'], fields: [{ type: 'textarea' }] }]);
  const screens = exploreScreens(dir);
  const s = example();
  s.cuts[2].steps = [{ do: 'goto', path: '/staff' }];
  s.cuts[2].marks = [{ target: { role: 'heading', name: 'スタッフ画面' }, label: 'a' }];
  const w = scenarioWarnings(s, { exploreScreens: screens }).filter((x) => /viewOnly/.test(x.message));
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.strictEqual(w[0].where, 'cuts[03-staff].steps[0]');
  assert.match(w[0].message, /入力欄とボタン「メモを保存」があります（開くと設定やメモを書き換えられる画面）。見るだけのカットなので、forbid\.viewOnly に「\/staff」を足してください/);
  s.forbid.viewOnly = ['/staff'];
  assert.deepStrictEqual(scenarioWarnings(s, { exploreScreens: screens }).filter((x) => /viewOnly/.test(x.message)), []);
  // fill する（入れる）カットは viewOnly に入れない（入れると fill が止まる）
  assert.deepStrictEqual(scenarioWarnings(example(), { exploreScreens: screens }).filter((x) => /viewOnly/.test(x.message)), []);
});

test('lib.mjs validate: 台本の隣の work/explore/ を読んで「探索の … がありません」を出す（終了コードは 0）', () => {
  const dir = tmpDir('v031-validate');
  const s = example();
  s.cuts[0].marks = [{ target: { role: 'link', name: '顧客リスト' }, label: 'a' }];
  writeScenario(dir, s);
  withExplore(dir, 'customer', [{ path: '/items', links: [{ name: '本の一覧' }], buttons: [], controls: [], headings: ['顧客リスト'], fields: [] }]);
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /^注意: cuts\[01-list\]\.marks\[0\]: 探索の customer の \/items の links に link「顧客リスト」がありません/m);
  assert.match(r.stdout, /押す・押さない: main（中心の流れだけ押す）/);
});

// ---------------------------------------------------------------- shoot: 見つからない枠は外す・build も載せない（Playwright）

test('shoot: 枠 2 つのうち 1 つ（今いる画面のメニューの項目＝リンクではない）が見つからない → 外して撮る（終了コード 0）・build はその枠の説明を載せない・直して --only で撮り直すと戻る', { skip }, async () => {
  const cut = {
    slug: '01-combo',
    role: 'customer',
    title: '休暇の申請',
    steps: [{ do: 'goto', path: '/combo' }],
    marks: [
      { n: 1, target: { role: 'heading', name: '休暇の申請' }, label: '見出しの説明' },
      { n: 2, target: { role: 'link', name: 'いまの画面' }, label: 'メニューの説明' },
    ],
  };
  const studio = setupCut('v031-drop', cut);
  const r = await shoot(studio, ['--timeout-ms', '3000']);
  assert.strictEqual(r.status, 0, r.out);
  const notes = r.stdout.split('\n').filter((l) => l.startsWith('注意: 01-combo の枠 2（link「いまの画面」）が見つからないので外しました'));
  assert.strictEqual(notes.length, 1, r.stdout);
  assert.match(r.stdout, /^外した枠: 1 件（01-combo の枠 2（link「いまの画面」））$/m);
  assert.match(r.stdout, /撮りました: output\/01-combo\.png（休暇の申請・枠 1・外した枠 1）/);
  const mj = marksJson(studio, '01-combo');
  assert.deepStrictEqual(mj.dropped, [1]);
  assert.strictEqual(mj.marks.length, 1);
  assert.strictEqual(mj.marks[0].n, null, '残った枠が 1 つなら番号の丸は付けない');
  assert.strictEqual(mj.marks[0].badge, null);
  const b = run('build.mjs', ['--studio', studio]);
  assert.strictEqual(b.status, 0, b.out);
  assert.match(b.stdout, /注意: 01-combo の枠 2（link「いまの画面」） は撮影で外したので、ガイドの説明にも載せていません/);
  const html = fs.readFileSync(path.join(studio, 'output', 'index.html'), 'utf8');
  assert.ok(html.includes('見出しの説明'));
  assert.ok(!html.includes('メニューの説明'), '外した枠の説明が HTML に残っている');
  assert.match(html, /<ul class="marks marks--plain"><li>見出しの説明<\/li><\/ul>/);
  // 探索の名前に直して --only で撮り直すと、記録は空に戻り、説明も 2 つとも載る
  const s = readJson(path.join(studio, 'scenario.json'));
  s.cuts[0].marks[1].target = { role: 'link', name: '申請' };
  writeScenario(studio, s);
  const r2 = await shoot(studio, ['--only', '01-combo', '--timeout-ms', '3000']);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.match(r2.stdout, /^外した枠: なし$/m);
  assert.deepStrictEqual(readJson(path.join(studio, 'work', 'marks', '01-combo.json')).dropped, []);
  const b2 = run('build.mjs', ['--studio', studio]);
  assert.strictEqual(b2.status, 0, b2.out);
  const html2 = fs.readFileSync(path.join(studio, 'output', 'index.html'), 'utf8');
  assert.ok(html2.includes('見出しの説明') && html2.includes('メニューの説明'));
  assert.doesNotMatch(b2.stdout, /撮影で外した/);
});

test('選択欄の名前（0.3.1）: 探索の controls は label の文字を名前にし、選んでいる値は value に分ける・その名前で shoot の枠が当たる・選んでいる値で書くと外れる', { skip }, async () => {
  const studio = studioWithPw('v031-combo-explore');
  const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/combo', app.url).href, '--depth', '0']);
  assert.strictEqual(r.status, 0, r.out);
  const sum = readJson(path.join(studio, 'work', 'explore', 'guest', 'summary.json'));
  const combos = sum.pages[0].controls.filter((c) => c.role === 'combobox');
  assert.deepStrictEqual(combos.map(({ role, name, value }) => ({ role, name, value })), [
    { role: 'combobox', name: '休暇の種類', value: '年次有給休暇' },
    { role: 'combobox', name: '', value: '特別休暇' },
    { role: 'combobox', name: '表示する月', value: '2025年11月' },
  ]);
  assert.match(r.stdout, /\/combo の combobox「休暇の種類」（選んでいる値「年次有給休暇」。名前ではない）/);
  assert.match(r.stdout, /選んでいる値は名前に書かない/);
  // 探索の名前で書いた枠は当たり、選んでいる値で書いた枠は外れる（Playwright の getByRole と同じ名前）
  const cut = {
    slug: '01-kind',
    role: 'customer',
    title: '休暇の種類',
    steps: [{ do: 'goto', path: '/combo' }],
    marks: [
      { n: 1, target: { role: 'combobox', name: '休暇の種類' }, label: 'a' },
      { n: 2, target: { role: 'combobox', name: '表示する月' }, label: 'b' },
      { n: 3, target: { role: 'combobox', name: '年次有給休暇' }, label: 'c' },
      { n: 4, target: { role: 'combobox', hasText: '特別休暇' }, label: 'd' },
    ],
  };
  const s2 = setupCut('v031-combo-shoot', cut);
  const r2 = await shoot(s2, ['--timeout-ms', '3000']);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.deepStrictEqual(marksJson(s2, '01-kind').dropped, [2]);
  assert.deepStrictEqual(marksJson(s2, '01-kind').marks.map((x) => x.n), [1, 2, 4]);
});

// ---------------------------------------------------------------- scrollTo の上寄せ（Playwright）

test('scrollTo（0.3.1）: 見出しを画面の上に寄せる（上の固定の帯の下・余白 16px）。旧=中央寄せで上半分に前の節が写った', { skip }, async () => {
  const cut = {
    slug: '01-sec',
    role: 'customer',
    title: '節 3',
    steps: [{ do: 'goto', path: '/sections' }, { do: 'scrollTo', target: { role: 'heading', name: '節 3' } }],
    marks: [{ target: { role: 'heading', name: '節 3' }, label: 'a' }],
  };
  const studio = setupCut('v031-scroll', cut, (s) => (s.roles.customer.viewport = 'desktop'));
  const r = await shoot(studio, ['--timeout-ms', '5000']);
  assert.strictEqual(r.status, 0, r.out);
  const [m] = marksJson(studio, '01-sec').marks;
  assert.ok(m.box.y >= 60 && m.box.y <= 60 + 16 + 4, `見出しが上の帯の下に来ていません: y=${m.box.y}`);
  const { alignTop, SCROLL_TOP_MARGIN } = await lib();
  assert.strictEqual(SCROLL_TOP_MARGIN, 16);
  assert.strictEqual(typeof alignTop, 'function');
});

// ---------------------------------------------------------------- 既定で写さない合鍵（Playwright）

test('既定の hide（0.3.1）: 撮影の画面では /auth/ の下と token= のリンクが隠れ、ログインの画面へのリンクとふつうのリンクは見える', { skip }, async () => {
  const m = await lib();
  const studio = studioWithPw('v031-hide');
  writeScenario(studio, exampleScenario(app.url));
  const sc = m.loadScenario(studio);
  const { browser } = await m.launchBrowser(studio);
  try {
    const r = await m.openRole('customer', { browser, scenario: sc, studio, fresh: true });
    await r.page.goto(new URL('/auth-links', app.url).href);
    const vis = await r.page.evaluate(() => Object.fromEntries(['pair', 'tok', 'login', 'plain'].map((id) => [id, getComputedStyle(document.getElementById(id)).visibility])));
    assert.deepStrictEqual(vis, { pair: 'hidden', tok: 'hidden', login: 'visible', plain: 'visible' });
    await r.context.close();
  } finally {
    await browser.close();
  }
});

// ---------------------------------------------------------------- 台本の前の --login-path（Playwright）

test('explore --login-path（台本も --url も無い）: 段階 1 の URL を使って 1 回で通る・段階 1 も無ければ「--url を足して」で終了コード 1', { skip }, async () => {
  const empty = studioWithPw('v031-lp-none');
  const r0 = await runAsync('explore.mjs', ['--studio', empty, '--login-path', '/demo-login', '--login-button', '管理者としてデモでログイン', '--as', 'admin']);
  assert.strictEqual(r0.status, 1, r0.out);
  assert.match(r0.stderr, /台本がまだ無いので/);
  assert.match(r0.stderr, /--url <アプリの URL> を足して/);
  const studio = studioWithPw('v031-lp');
  const r1 = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/about', app.url).href, '--depth', '0']);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.ok(!fs.existsSync(path.join(studio, 'scenario.json')));
  const r2 = await runAsync('explore.mjs', ['--studio', studio, '--login-path', '/demo-login', '--login-button', '管理者としてデモでログイン', '--as', 'admin', '--depth', '0']);
  assert.strictEqual(r2.status, 0, r2.out);
  const sum = readJson(path.join(studio, 'work', 'explore', 'admin', 'summary.json'));
  assert.strictEqual(sum.origin, new URL(app.url).origin);
  assert.deepStrictEqual(sum.loginRequests, [{ method: 'POST', path: '/demo-login' }]);
});

// ---------------------------------------------------------------- aria の打ち切りの注記（Playwright）

test('explore: aria を上限で切ったページは「注意:」で、切れたのは aria だけ・一覧は全部ある・報告の言い方を出す（ページの .json にも ariaNote）', { skip }, async () => {
  const studio = studioWithPw('v031-aria');
  const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/big', app.url).href, '--depth', '0']);
  assert.strictEqual(r.status, 0, r.out);
  const line = r.stdout.split('\n').find((l) => l.startsWith('注意: /big の aria'));
  assert.ok(line, r.stdout);
  assert.match(line, /見出し・リンク・ボタン・ボタンではない操作・入力欄の一覧（headings・links・buttons・controls・fields）は画面の最後まで全部取れています/);
  assert.match(line, /「画面の細かい中身の一部は読み取りの上限で省きました（見出し・リンク・ボタンの一覧は全部取れています）」/);
  const sum = readJson(path.join(studio, 'work', 'explore', 'guest', 'summary.json'));
  assert.strictEqual(sum.pages[0].ariaTruncated, true);
  const pg = readJson(path.join(studio, 'work', 'explore', 'guest', sum.pages[0].file));
  assert.strictEqual(pg.truncated, true);
  assert.match(pg.ariaNote, /全部取れています/);
});

test('文書（0.3.1）: 題材固有の値が SKILL.md・references・templates に無い・選択欄の決まりの 1 文・外した枠と aria の報告・viewOnly は探索から・VERSION（0.3.2）', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const files = [path.join(SKILL, 'SKILL.md'), ...walk(path.join(SKILL, 'references')), ...walk(path.join(SKILL, 'templates'))];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const w of ['personal-gym-reservation', 'FOCUS 60', '/reserve/', 'デモ会員', 'この内容で予約する', '2025年10月', '来店済み']) assert.ok(!src.includes(w), `${path.relative(SKILL, f)} に「${w}」`);
  }
  const skillMd = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const scen = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const rule = '選択欄の枠は、探索の controls に出た名前で書く（選んでいる値で書かない）';
  assert.ok(skillMd.includes(rule), 'SKILL.md に選択欄の決まり');
  assert.ok(scen.includes(rule), 'scenario.md に選択欄の決まり');
  assert.match(skillMd, /外した枠（shoot の最後の `外した枠: …` の行をそのまま）/);
  assert.match(skillMd, /画面の細かい中身の一部は読み取りの上限で省きました（見出し・リンク・ボタンの一覧は全部取れています）/);
  assert.match(skillMd, /`forbid\.viewOnly` は探索の結果から決める/);
  assert.match(skillMd, /台本が無いうちでも打てる/);
  assert.match(skillMd, /デモの人の名前・メールアドレスが並ぶ一覧は、既定では撮ってよい/);
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0'); // 0.4.0 で上げた（旧=0.3.9・その前=0.3.8・その前=0.3.7・その前=0.3.6・その前=0.3.5・その前=0.3.4）
});

test('app.press が main（テスト用のデータを作る）: 撮影で押すカット 1 つ＋動画で押す 1 本（確定 → 完了 → 履歴）は検証も注意も無く通る＝最大 2 件・押す動画 2 本目は注意・文書は「画像と動画で 1 件ずつ」', async () => {
  const { validateScenario, videoWarnings, scenarioWarnings } = await lib();
  const s = example();
  s.app.press = 'main';
  s.app.allowConfirm = ['借りる'];
  s.cuts[1].steps.push({ do: 'click', target: { role: 'button', name: '借りる' } }, { do: 'waitText', text: '借りました' });
  delete s.video;
  s.guide.chapters = [{ title: '一', cuts: ['01-list', '02-detail'] }, { title: '二', cuts: ['03-staff'] }];
  const vid = (id, chapter) => ({ id, chapter, title: id, role: 'customer', maxSec: 30, voice: { character: '四国めたん', style: 'ノーマル' },
    steps: [{ sleep: 0.3, do: 'goto', path: '/items/1' }, { say: 'ここを押すと借りられます。', do: 'click', target: { role: 'button', name: '借りる' } },
      { sleep: 1.0, do: 'waitText', text: '借りました' }, { say: '借りた本は一覧で確かめられます。', do: 'goto', path: '/' }] });
  s.videos = [vid('a', 1)];
  assert.deepStrictEqual(validateScenario(s), []);
  const warn = [...videoWarnings(s), ...scenarioWarnings(s)].map((w) => w.message);
  assert.ok(!warn.some((m) => /押す動画が/.test(m)), warn.join('\n'));
  s.videos.push(vid('b', 2));
  const w2 = videoWarnings(s).find((w) => /押す動画が 2 本あります/.test(w.message));
  assert.ok(w2, '2 本目は注意');
  assert.match(w2.message, /撮影の 1 件と合わせて最大 2 件/);
  // 文書
  const skillMd = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.ok(skillMd.includes('はい・テスト用のデータを作る（中心の流れだけ。画像と動画で 1 件ずつ）'));
  assert.match(skillMd, /動画も 1 本だけ確定まで押し、完了の画面と確かめの画面（履歴など）まで見せる。作るデータは画像 1 件＋動画 1 件の最大 2 件/);
  assert.match(skillMd, /画像の分と動画の分を 1 件ずつ並べる/);
  assert.doesNotMatch(skillMd, /動画では押さず `point`/);
  const scen = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const pat = fs.readFileSync(path.join(SKILL, 'references', 'patterns.md'), 'utf8');
  for (const [n, d] of [['scenario.md', scen], ['patterns.md', pat]]) {
    assert.doesNotMatch(d, /撮影の 1 回だけにして、動画では `point`|撮影で 1 件作るので、動画では押さずに/, n);
    assert.match(d, /最大 2 件/, n);
  }
});
