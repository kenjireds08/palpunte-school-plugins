#!/usr/bin/env node
/**
 * explore.mjs のテスト（T-E1 の契約）。道具は子プロセスで起動し、相手は 127.0.0.1 の架空アプリ（helpers の startTestApp）だけ。
 * 「押していない・入れていない・書き込みが届いていない」は、架空アプリ側の数（counts）で確かめる。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 を入れたフォルダ> node --test test/torisetsu/explore.test.js
 *   TORISETSU_PW_ROOT が無いと Playwright を使うテストは skip（理由を表示する）。ソースと関数の検査は常に動く。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { LIB_URL, PW_SKIP, SCRIPTS, tmpDir, studioWithPw, startTestApp, exampleScenario, writeScenario, readJson, run, runAsync } = require('./helpers.js');

const skip = PW_SKIP;
const EXPLORE = path.join(SCRIPTS, 'explore.mjs');
const ex = () => import(pathToFileURL(EXPLORE).href);

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

/** 架空アプリに向けたひな形の台本（カット 1 枚）を置いた作業フォルダ */
function setupRole(app, prefix, mutate) {
  const studio = studioWithPw(prefix);
  const s = exampleScenario(app.url);
  s.cuts = s.cuts.slice(0, 1);
  s.guide.chapters = [{ ...s.guide.chapters[0], cuts: [s.cuts[0].slug] }];
  delete s.video;
  if (mutate) mutate(s);
  writeScenario(studio, s);
  return studio;
}

/** state/ の中身（ファイル名 → 中身）と session.json。無ければ null */
function snapshotState(studio) {
  const dir = path.join(studio, 'state');
  if (!fs.existsSync(dir)) return null;
  return Object.fromEntries(walk(dir).map((f) => [path.relative(dir, f), fs.readFileSync(f, 'utf8')]));
}

function exploreDir(studio, role) {
  return path.join(studio, 'work', 'explore', role);
}

// ---------------------------------------------------------------- 関数（ブラウザなし）

test('normalizePath: 長いランダムな区間（数字を含む 16 文字以上・UUID）だけを :id にする', async () => {
  const m = await ex();
  assert.strictEqual(m.normalizePath('/items/abc123def456ghi7'), '/items/:id');
  assert.strictEqual(m.normalizePath('/r/0f8fad5b-d9cb-469f-a165-70867728950e/edit'), '/r/:id/edit');
  assert.strictEqual(m.normalizePath('/items/1'), '/items/1');
  assert.strictEqual(m.normalizePath('/internationalization'), '/internationalization', '数字の無い長い語はそのまま');
  assert.strictEqual(m.normalizePath('/reserve/date'), '/reserve/date');
  assert.strictEqual(m.normalizePath('/x?k=1'), '/x', 'クエリは落とす');
});

test('forbiddenWord: 破壊の語はリンクの文字と path の両方・「予約する」は禁止語にしない（親の決定）', async () => {
  const m = await ex();
  assert.strictEqual(m.forbiddenWord('予約を削除', '/r/1'), '削除');
  assert.strictEqual(m.forbiddenWord('ログアウト', '/x'), 'ログアウト');
  assert.strictEqual(m.forbiddenWord('出る', '/logout'), 'logout');
  assert.strictEqual(m.forbiddenWord('進む', '/checkout'), '/checkout');
  assert.strictEqual(m.forbiddenWord('予約を取り消す', '/r/%E5%8F%96%E6%B6%88'), '取消', '% のままの path も読む');
  assert.strictEqual(m.forbiddenWord('予約する', '/reserve/date'), '', 'ナビの「予約する」は辿る');
  assert.strictEqual(m.forbiddenWord('予約履歴', '/reserve/history'), '');
  assert.strictEqual(m.forbiddenWord('マイページ', '/mypage'), '');
});

test('classifyLink: クエリ付き・/api/・/auth/・別オリジン・mailto・# ・download・forbid は辿らない', async () => {
  const m = await ex();
  const ctx = { pageUrl: 'http://127.0.0.1:9/a', origin: 'http://127.0.0.1:9' };
  const c = (href, name = 'x', extra = {}) => m.classifyLink({ href, name, ...extra }, ctx);
  assert.deepStrictEqual(c('/login'), { follow: '/login', path: '/login' });
  assert.deepStrictEqual(c('b/abc123def456ghi7#top'), { follow: '/b/abc123def456ghi7', path: '/b/:id' });
  assert.match(c('/login?redirect=/x').skip, /クエリ/);
  assert.match(c('/api/x').skip, /\/api\//);
  assert.match(c('/auth/demo').skip, /\/auth\//);
  assert.match(c('http://example.invalid/x').skip, /アプリの外/);
  assert.match(c('http://localhost:9/x').skip, /アプリの外/, 'ホストが練習用でもオリジンが違えば外');
  assert.match(c('mailto:a@example.invalid').skip, /メール/);
  assert.match(c('javascript:void(0)').skip, /スクリプト/);
  assert.match(c('#main').skip, /ページ内/);
  assert.match(c('/f.csv', 'x', { download: true }).skip, /download/);
  assert.match(c('/danger', '削除').skip, /禁止語/);
  // 0.3.0: リンクは開くだけ（GET）なので、名前に「承認」「編集」「キャンセル」が入っていても辿る（管理画面の「承認管理」など）。
  // 名前で止めるのはログアウト・退会・削除の類だけ。path の禁止語（/logout・cancel など）は今までどおり止める
  assert.deepStrictEqual(c('/admin/approvals', '承認管理'), { follow: '/admin/approvals', path: '/admin/approvals' });
  assert.deepStrictEqual(c('/profile', 'プロフィールを編集'), { follow: '/profile', path: '/profile' });
  assert.deepStrictEqual(c('/reservations', '予約のキャンセル'), { follow: '/reservations', path: '/reservations' });
  assert.match(c('/bye', 'ログアウト').skip, /禁止語/);
  assert.match(c('/account', '退会する').skip, /禁止語/);
  assert.match(c('/r/1/cancel', '戻る').skip, /禁止語/, 'path の cancel は名前に関係なく止める');
  assert.match(c('/logout', 'さようなら').skip, /禁止語/);
  const sc = { forbid: { paths: ['/settings'] } };
  const f = m.classifyLink({ href: '/settings/x', name: '設定' }, { ...ctx, scenario: sc });
  assert.deepStrictEqual(f, { skip: 'forbid（台本の開かないページ）', path: '/settings/x' });
});

test('truncateAria・scrubAria: 8192 バイトで行ごとに切る・/url: の行（合鍵のクエリ）を落とす', async () => {
  const m = await ex();
  const big = Array.from({ length: 600 }, (_, i) => `- listitem: お知らせの行 ${i}`).join('\n');
  const t = m.truncateAria(big);
  assert.strictEqual(t.truncated, true);
  assert.ok(Buffer.byteLength(t.aria, 'utf8') <= 8192);
  assert.ok(t.bytes > 8192);
  assert.deepStrictEqual(m.truncateAria('- heading "a"'), { aria: '- heading "a"', truncated: false, bytes: 13 });
  const s = m.scrubAria('- link "合鍵":\n  - /url: /staff/pair?k=SECRETVALUE\n- link "b":\n  - img "x"');
  assert.ok(!s.includes('SECRETVALUE'));
  assert.ok(!s.includes('/url:'));
  assert.ok(s.includes('- link "合鍵"\n'), '子が無くなった行の : を外す');
  assert.ok(s.includes('- link "b":\n  - img "x"'), '子が残る行はそのまま');
});

test('ソース: 押さない・入れない・ログイン状態を書かない（.click( .fill( openRole( 0 回）・壁の 3 つ・lib の import', () => {
  const src = fs.readFileSync(EXPLORE, 'utf8');
  for (const w of ['.click(', '.fill(', 'openRole(', '.check(', '.selectOption(', '.press(', '.type(', 'writeSecretJson', 'writeSession', 'ensureStudioDirs', 'storageState(']) {
    assert.ok(!src.includes(w), `explore.mjs に ${w}`);
  }
  for (const w of ['routeWebSocket', 'serviceWorkers', 'isNavigationRequest']) assert.ok(src.includes(w), `explore.mjs に ${w} がありません`);
  const imp = /import \{([^}]+)\} from "\.\/lib\.mjs";/.exec(src);
  assert.ok(imp, 'lib からの import がありません');
  const names = imp[1].split(',').map((s) => s.trim()).filter(Boolean);
  for (const n of ['sameOriginHref', 'pathnameOf', 'assertPathAllowed', 'hideInitScript', 'runSteps', 'newPlainContext', 'toHideCss', 'HIDE_ATTR', 'settle', 'practiceHosts', 'loadScenario', 'launchBrowser']) {
    assert.ok(names.includes(n), `lib から ${n} を import していません`);
  }
  assert.match(src, /newPlainContext\(browser, [^)]*serviceWorkers: "block"/, 'serviceWorkers: "block" を明示して context を作る');
});

test('--url のホストが練習用の一覧に無い → 終了コード 1・hint・work/explore/ を作らない（ブラウザなし）', () => {
  const studio = tmpDir('explore-host');
  const r = run('explore.mjs', ['--studio', studio, '--url', 'https://example.invalid/']);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stderr, /ホスト example\.invalid は練習用の一覧（references\/practice-hosts\.json と、作業フォルダの practice-hosts\.json）にありません/);
  assert.match(r.stderr, /次にすること: .*「このURLはテスト・デモ用ですか」と聞き、そうだと答えたときだけ .*practice-hosts\.json の hosts にホスト名を足して/);
  assert.ok(!fs.existsSync(path.join(studio, 'work', 'explore')), 'work/explore/ が作られています');
  assert.ok(!fs.existsSync(path.join(studio, 'work')), 'work/ が作られています');
});

test('使い方の誤り: --url と --role の両方・どちらも無い・--start だけ・--depth が数でない → 終了コード 1（ブラウザなし）', () => {
  const studio = tmpDir('explore-usage');
  for (const args of [[], ['--url', 'http://127.0.0.1:9/', '--role', 'customer'], ['--url', 'http://127.0.0.1:9/', '--start', '/x'], ['--url', 'http://127.0.0.1:9/', '--depth', 'abc'], ['--url', 'http://127.0.0.1:9/?k=1']]) {
    const r = run('explore.mjs', ['--studio', studio, ...args]);
    assert.strictEqual(r.status, 1, `${args.join(' ')}: ${r.out}`);
  }
  assert.ok(!fs.existsSync(path.join(studio, 'work')));
});

// ---------------------------------------------------------------- 架空アプリ（Playwright）

test('対照: 壁の無いブラウザなら、架空アプリの数（WebSocket・開いただけの POST・外へのリダイレクト）は増える', { skip }, async () => {
  const app = await startTestApp();
  const m = await import(LIB_URL);
  const { browser } = await m.launchBrowser(studioWithPw('explore-ctrl'));
  try {
    const ctx = await m.newPlainContext(browser, { width: 800, height: 600 });
    const page = await ctx.newPage();
    await page.goto(app.url);
    await page.goto(new URL('/post-only', app.url).href);
    await page.waitForTimeout(300);
    await page.goto(new URL('/go-out', app.url).href).catch(() => {});
    await page.waitForTimeout(200);
    assert.ok(app.counts.ws >= 1, `ws ${app.counts.ws}`);
    assert.ok(app.counts.postOnly >= 1, `postOnly ${app.counts.postOnly}`);
    assert.ok(app.counts.nonGet >= 1, `nonGet ${app.counts.nonGet}`);
    assert.ok(app.counts.other >= 1, `other ${app.counts.other}`);
  } finally {
    await browser.close();
    await app.close();
  }
});

test('段階 1（--url <testapp>/）: 辿るページ・辿らないリンク・押していない・書き込みが届いていない・残すファイル', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-s1');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', app.url]);
    assert.strictEqual(r.status, 0, r.out);
    const dir = exploreDir(studio, 'guest');
    const sum = readJson(path.join(dir, 'summary.json'));
    const paths = sum.pages.map((p) => p.path);
    for (const p of ['/', '/login', '/register', '/about', '/post-only', '/about/more']) assert.ok(paths.includes(p), `${p} がありません: ${paths}`);
    for (const p of ['/logout', '/danger', '/api/x', '/doc.pdf', '/go-out', '/landed', '/files/list.csv']) assert.ok(!paths.includes(p), `${p} を開いています`);
    const text = fs.readFileSync(path.join(dir, 'summary.json'), 'utf8');
    for (const w of ['http://example.invalid/x', 'mailto:', '/api/x', '/logout', '/danger', 'javascript:']) assert.ok(!text.includes(w), `summary.json に ${w}`);
    // /items/abc123… と /items/zz99… は同じ形（:id）として 1 件
    assert.strictEqual(paths.filter((p) => p === '/items/:id').length, 1, paths.join(' '));
    assert.ok(!paths.some((p) => /abc123def456ghi7|zz99yy88/.test(p)));
    // 辿らなかった（理由つき）
    const all = [...sum.skipped, ...sum.pages.flatMap((p) => p.skipped)];
    const find = (pred) => all.find(pred);
    assert.ok(find((s) => s.path === '/go-out' && /外へ移動/.test(s.reason)), JSON.stringify(all));
    assert.ok(find((s) => s.path === '/doc.pdf' && /html でない/.test(s.reason)), JSON.stringify(all));
    assert.ok(find((s) => s.name === 'ログインして本を見る' && /クエリ付き/.test(s.reason)));
    assert.ok(find((s) => s.name === 'データ' && /\/api\//.test(s.reason)));
    assert.ok(find((s) => s.name === 'ログアウト' && /禁止語/.test(s.reason)));
    assert.ok(find((s) => s.name === 'データを削除する' && /禁止語/.test(s.reason)));
    assert.ok(find((s) => s.name === '外のサイト' && /アプリの外/.test(s.reason)));
    assert.ok(find((s) => s.name === '別の入口' && /アプリの外/.test(s.reason)));
    assert.ok(find((s) => s.name === 'メール'));
    assert.ok(find((s) => s.name === '一覧をダウンロード' && /download/.test(s.reason)));
    for (const s of all) if (/禁止語|クエリ|アプリの外|\/api\/|\/auth\//.test(s.reason)) assert.ok(!('path' in s), `href を出しています: ${JSON.stringify(s)}`);
    // 押していない・入れていない・書き込み・外・WebSocket が届いていない（架空アプリ側で数える）
    assert.strictEqual(app.counts.login, 0, 'login');
    assert.strictEqual(app.counts.danger || 0, 0, 'danger');
    assert.strictEqual(app.counts.logout, 0, 'logout');
    assert.strictEqual(app.counts.postOnly, 0, 'postOnly');
    assert.strictEqual(app.counts.nonGet, 0, 'GET 以外の要求がサーバに届いた');
    assert.strictEqual(app.counts.api, 0, 'api');
    assert.strictEqual(app.counts.other, 0, '別オリジンに要求が届いた');
    assert.strictEqual(app.counts.ws, 0, 'WebSocket がサーバに届いた');
    // /post-only で止めた書き込み要求
    const po = sum.pages.find((p) => p.path === '/post-only');
    assert.ok(po.aborted.length >= 1, JSON.stringify(po));
    assert.deepStrictEqual(po.aborted[0], { method: 'POST', path: '/post-only' });
    assert.match(r.stdout, /止めた書き込み要求 [1-9]/);
    assert.ok(sum.blockedWrites >= 1);
    // 要素の一覧（/register: label・placeholder・押せないボタン）
    const reg = sum.pages.find((p) => p.path === '/register');
    assert.deepStrictEqual(reg.buttons, [{ name: '登録する', disabled: true }]);
    assert.deepStrictEqual(reg.fields.map((f) => f.label || f.placeholder), ['お名前', 'メールアドレス', '生年月日（年）', 'ひとこと']);
    assert.strictEqual(reg.fields[1].placeholder, '例: taro@example.invalid');
    const login = sum.pages.find((p) => p.path === '/login');
    assert.deepStrictEqual(login.buttons.map((b) => b.name), ['利用者としてログイン', '新規登録']);
    const top = sum.pages.find((p) => p.path === '/');
    assert.ok(top.links.some((l) => l.name === 'ログアウト'), 'links には辿らないリンクの名前も出る');
    assert.ok(top.links.every((l) => Object.keys(l).join() === 'name'), 'links は名前だけ');
    // ページごとのファイル: aria ≤ 8192・jpg が件数ぶん・path にクエリ無し・/url: 無し
    const files = walk(dir);
    assert.strictEqual(files.filter((f) => f.endsWith('.desktop.jpg')).length, sum.pages.length);
    assert.strictEqual(files.filter((f) => f.endsWith('.mobile.jpg')).length, sum.pages.length);
    for (const pg of sum.pages) {
      const j = readJson(path.join(dir, pg.file));
      assert.strictEqual(j.path, pg.path);
      assert.ok(Buffer.byteLength(j.aria, 'utf8') <= 8192);
      assert.strictEqual(j.truncated, false);
      assert.ok(!j.aria.includes('/url:'), `${pg.file}: /url:`);
      assert.ok(!pg.path.includes('?'));
      assert.ok(fs.statSync(path.join(dir, pg.shots.desktop)).size > 0);
    }
    assert.ok(readJson(path.join(dir, top.file)).aria.includes('link "ログアウト"'));
    for (const f of files) assert.ok(!fs.readFileSync(f).includes(app.secret), `${f}: 合鍵の値`);
    // 標準出力: ページの一覧・辿らなかった件数・時間・次の 1 行
    assert.match(r.stdout, /ページ \d+ 件/);
    assert.match(r.stdout, /辿らなかったリンク \d+ 件/);
    assert.match(r.stdout, /かかった時間 [\d.]+ 秒/);
    assert.match(r.stdout, /summary\.json を読んで台本を書く/);
    assert.doesNotMatch(r.stdout, /ログインで送った要求/, '段階 1 はログインしない');
    assert.doesNotMatch(r.out, /\?[A-Za-z_]+=/, '出力にクエリ（?…=）が無い');
    assert.doesNotMatch(text, /\?[A-Za-z_]+=/, 'summary.json にクエリ（?…=）が無い');
    // state/ と session.json は作らない
    assert.strictEqual(snapshotState(studio), null);
    assert.ok(!files.some((f) => f.endsWith('.md') || f.endsWith('.txt')));
  } finally {
    await app.close();
  }
});

test('--max-pages 2 → 2 件・打ち切り・終了コード 0／--depth 1 → 2 段目のページが無い', { skip }, async () => {
  const app = await startTestApp();
  try {
    const s1 = studioWithPw('explore-max');
    const r = await runAsync('explore.mjs', ['--studio', s1, '--url', app.url, '--max-pages', '2']);
    assert.strictEqual(r.status, 0, r.out);
    const sum = readJson(path.join(exploreDir(s1, 'guest'), 'summary.json'));
    assert.strictEqual(sum.pages.length, 2);
    assert.match(r.stdout, /打ち切り: 2 ページに達しました/);
    assert.ok(sum.cutOff.length >= 1);
    const s2 = studioWithPw('explore-depth');
    const r2 = await runAsync('explore.mjs', ['--studio', s2, '--url', app.url, '--depth', '1']);
    assert.strictEqual(r2.status, 0, r2.out);
    const sum2 = readJson(path.join(exploreDir(s2, 'guest'), 'summary.json'));
    assert.ok(sum2.pages.every((p) => p.depth <= 1), JSON.stringify(sum2.pages.map((p) => [p.path, p.depth])));
    assert.ok(!sum2.pages.some((p) => p.path === '/about/more'));
    assert.ok(sum2.pages.some((p) => p.path === '/about'));
    assert.match(r2.stdout, /打ち切り: 深さ 1 より先のリンク 1 本/);
  } finally {
    await app.close();
  }
});

test('リンクの無い画面・ARIA が 8KB を超える画面: 終了コード 0・1 ページ・truncated', { skip }, async () => {
  const app = await startTestApp();
  try {
    const s1 = studioWithPw('explore-nolink');
    const r = await runAsync('explore.mjs', ['--studio', s1, '--url', new URL('/settings/x', app.url).href]);
    assert.strictEqual(r.status, 0, r.out);
    const sum = readJson(path.join(exploreDir(s1, 'guest'), 'summary.json'));
    assert.deepStrictEqual(sum.pages.map((p) => p.path), ['/settings/x']);
    assert.deepStrictEqual(sum.cutOff, []);
    assert.match(r.stdout, /ページ 1 件/);
    const s2 = studioWithPw('explore-big');
    const r2 = await runAsync('explore.mjs', ['--studio', s2, '--url', new URL('/big', app.url).href]);
    assert.strictEqual(r2.status, 0, r2.out);
    const d2 = exploreDir(s2, 'guest');
    const j = readJson(path.join(d2, readJson(path.join(d2, 'summary.json')).pages[0].file));
    assert.strictEqual(j.truncated, true);
    assert.ok(j.ariaBytes > 8192, String(j.ariaBytes));
    assert.ok(Buffer.byteLength(j.aria, 'utf8') <= 8192);
    // もう一度動かすと前の結果を消してから書く（古いページが混ざらない）
    const r3 = await runAsync('explore.mjs', ['--studio', s2, '--url', new URL('/settings/x', app.url).href]);
    assert.strictEqual(r3.status, 0, r3.out);
    assert.deepStrictEqual(fs.readdirSync(path.join(d2, 'pages')).sort(), ['01-settings-x.desktop.jpg', '01-settings-x.json', '01-settings-x.mobile.jpg']);
  } finally {
    await app.close();
  }
});

test('最初のページを開けない（html でない）→ 終了コード 3・ページ 0', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-pdf');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/doc.pdf', app.url).href]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.stderr, /最初のページ \/doc\.pdf を開けません（html でない/);
  } finally {
    await app.close();
  }
});

test('段階 2（--role customer）: ログインは 1 回・ログインで送った要求の 1 行・state と session.json は前後で同じ', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-s2');
    // 前の撮影の残り（中身が変わらないことを確かめる）
    fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
    fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{\n  "customerName": "利用者 999"\n}\n');
    fs.writeFileSync(path.join(studio, 'state', 'customer.json'), '{"savedAt":"2000-01-01T00:00:00.000Z","storageState":{"cookies":[],"origins":[]}}\n');
    const before = snapshotState(studio);
    const r = await runAsync('explore.mjs', ['--studio', studio, '--role', 'customer']);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.counts.login, 1, 'ログインは 1 回');
    assert.strictEqual(app.counts.nonGet, 1, 'サーバに届いた GET 以外はログインの POST だけ');
    assert.deepStrictEqual(snapshotState(studio), before, 'state/ が変わりました');
    const lines = r.stdout.split('\n').filter((l) => l.startsWith('ログインで送った要求'));
    assert.deepStrictEqual(lines, ['ログインで送った要求: POST /login']);
    const sum = readJson(path.join(exploreDir(studio, 'customer'), 'summary.json'));
    assert.deepStrictEqual(sum.loginRequests, [{ method: 'POST', path: '/login' }]);
    const paths = sum.pages.map((p) => p.path);
    assert.ok(paths.includes('/items') && paths.includes('/items/1'), paths.join(' '));
    assert.strictEqual(sum.start, '/items', 'ログインのあとに着いた画面から辿る');
    // 押していない（/items/1 の削除ボタン・借りるボタン）
    assert.strictEqual(app.counts.danger || 0, 0);
    for (const f of walk(path.join(studio, 'work'))) assert.ok(!fs.readFileSync(f).includes(app.secret));
  } finally {
    await app.close();
  }
});

test('段階 2: hrefFrom で入る役（staff）は探索できない → 終了コード 1・ブラウザを開かない', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-staff');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--role', 'staff']);
    assert.strictEqual(r.status, 1, r.out);
    assert.match(r.stderr, /この役は探索できません/);
    assert.strictEqual(r.stderr.trim().split('\n').length, 1, '理由は 1 行');
    assert.strictEqual(app.counts.login + app.counts.staff, 0);
    assert.ok(!fs.existsSync(path.join(studio, 'work', 'explore')));
    const r2 = await runAsync('explore.mjs', ['--studio', studio, '--role', 'nobody']);
    assert.strictEqual(r2.status, 1, r2.out);
    assert.match(r2.stderr, /役「nobody」が台本の roles にありません/);
  } finally {
    await app.close();
  }
});

test('段階 2: forbid.paths（/settings）に当たるリンクは skipped（forbid）・--start が forbid なら終了コード 3', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-forbid');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--role', 'customer', '--start', '/targets']);
    assert.strictEqual(r.status, 0, r.out);
    const sum = readJson(path.join(exploreDir(studio, 'customer'), 'summary.json'));
    assert.deepStrictEqual(sum.pages.map((p) => p.path), ['/targets']);
    const sk = sum.pages[0].skipped.find((s) => s.path === '/settings/x');
    assert.ok(sk && /forbid/.test(sk.reason), JSON.stringify(sum.pages[0].skipped));
    // /targets の押さないボタン（削除（デモ）・送る）は押していない・入力欄に入れていない
    assert.strictEqual(app.counts.nonGet, 1, 'ログインの POST だけ');
    const r2 = await runAsync('explore.mjs', ['--studio', studio, '--role', 'customer', '--start', '/settings/x']);
    assert.strictEqual(r2.status, 3, r2.out);
    assert.match(r2.stderr, /開かないページ「\/settings」/);
    assert.strictEqual(app.counts.login, 1, '--start が forbid ならログインもしない');
  } finally {
    await app.close();
  }
});

test('段階 2: --start /mypage の合鍵リンク（?k=）は辿らない・どのファイルにも合鍵の値と ? が無い', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-mypage');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--role', 'customer', '--start', '/mypage']);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.counts.staff, 0);
    const dir = exploreDir(studio, 'customer');
    const sum = readJson(path.join(dir, 'summary.json'));
    assert.deepStrictEqual(sum.pages.map((p) => p.path), ['/mypage']);
    for (const f of walk(dir)) assert.ok(!fs.readFileSync(f).includes(app.secret), `${f}: 合鍵の値`);
    assert.ok(!r.out.includes(app.secret));
    assert.ok(!sum.pages.some((p) => p.path.includes('?')));
  } finally {
    await app.close();
  }
});

test('段階 2: hide を外した台本でも、合鍵リンクは「クエリ付き」で辿らず名前だけ出る', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-nohide', (s) => {
      s.hide = [];
    });
    const r = await runAsync('explore.mjs', ['--studio', studio, '--role', 'customer', '--start', '/mypage']);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.counts.staff, 0);
    const dir = exploreDir(studio, 'customer');
    const sum = readJson(path.join(dir, 'summary.json'));
    const sk = sum.pages[0].skipped.find((s) => s.name === 'スタッフ画面を開くリンク');
    assert.ok(sk && /クエリ付き/.test(sk.reason), JSON.stringify(sum.pages[0]));
    for (const f of walk(dir)) assert.ok(!fs.readFileSync(f).includes(app.secret), `${f}: 合鍵の値`);
    assert.ok(!r.out.includes(app.secret));
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- 段階 2: --login-path / --login-button / --as（台本の役を使わない入り方）

test('isLoginButtonName: 「ログイン」「login」「sign in」が入った名前だけ押せる', async () => {
  const m = await ex();
  for (const n of ['管理者としてデモでログイン', 'お客さんとしてデモでログイン', 'Log in', 'LOGIN', 'Sign In', 'ｓｉｇｎ ｉｎ']) assert.strictEqual(m.isLoginButtonName(n), true, n);
  for (const n of ['休日を保存', '削除（デモ）', 'ログアウト', '登録する', 'Sign up', 'Logout']) assert.strictEqual(m.isLoginButtonName(n), false, n);
});

test('--login-button の名前に「ログイン」が無い・--role と同時・--as が無い・--login-path が path でない → 終了コード 1（ブラウザなし）', () => {
  const studio = tmpDir('explore-press-usage');
  const base = ['--studio', studio, '--url', 'http://127.0.0.1:9/'];
  const cases = [
    [...base, '--login-path', '/demo-login', '--login-button', '休日を保存', '--as', 'admin'],
    [...base, '--login-path', '/demo-login', '--login-button', 'ログアウト', '--as', 'admin'],
    ['--studio', studio, '--role', 'customer', '--login-path', '/demo-login', '--login-button', 'デモでログイン', '--as', 'admin'],
    [...base, '--login-path', '/demo-login', '--login-button', 'デモでログイン'],
    [...base, '--login-path', 'demo-login', '--login-button', 'デモでログイン', '--as', 'admin'],
    [...base, '--login-path', '/demo-login?x=1', '--login-button', 'デモでログイン', '--as', 'admin'],
    [...base, '--login-path', '/demo-login', '--login-button', 'デモでログイン', '--as', '../x'],
  ];
  for (const args of cases) {
    const r = run('explore.mjs', args);
    assert.strictEqual(r.status, 1, `${args.join(' ')}: ${r.out}`);
  }
  const r = run('explore.mjs', cases[0]);
  assert.match(r.stderr, /押せるのは名前に「ログイン」「login」「sign in」が入ったボタンだけです/);
  assert.ok(!fs.existsSync(path.join(studio, 'work')));
});

test('--login-path /demo-login --login-button … --as admin: 押すのは 1 回・ログイン 1 回・ほかの書き込み 0・押さないボタンは押していない', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-press');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', app.url, '--login-path', '/demo-login', '--login-button', '管理者としてデモでログイン', '--as', 'admin']);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.counts.demoLogin, 1, 'デモログインは 1 回');
    assert.strictEqual(app.counts.nonGet, 1, 'サーバに届いた GET 以外はデモログインの POST だけ');
    assert.strictEqual(app.counts.login, 0, '別のログインのボタンは押していない');
    assert.strictEqual(app.counts.danger || 0, 0, '「休日を保存」は押していない');
    assert.strictEqual(app.counts.staff + app.counts.logout + app.counts.postOnly, 0);
    assert.deepStrictEqual(r.stdout.split('\n').filter((l) => l.startsWith('ログインで送った要求')), ['ログインで送った要求: POST /demo-login']);
    assert.match(r.stdout, /押したボタン: \/demo-login の「管理者としてデモでログイン」を 1 回/);
    assert.doesNotMatch(r.stdout, /ログインできていないかもしれません/);
    const sum = readJson(path.join(exploreDir(studio, 'admin'), 'summary.json'));
    assert.strictEqual(sum.role, 'admin');
    assert.strictEqual(sum.stage, 2);
    assert.deepStrictEqual(sum.loginPress, { path: '/demo-login', button: '管理者としてデモでログイン', landed: '/items' });
    assert.deepStrictEqual(sum.loginRequests, [{ method: 'POST', path: '/demo-login' }]);
    assert.strictEqual(sum.start, '/items', '押したあとに着いた画面から辿る');
    const paths = sum.pages.map((p) => p.path);
    assert.ok(paths.includes('/items') && paths.includes('/items/1'), paths.join(' '));
    assert.ok(!paths.includes('/demo-login'), 'ログイン画面は辿っていない（着いた画面から）');
    assert.strictEqual(snapshotState(studio), null, 'state/ を作っていない');
    assert.ok(!fs.existsSync(exploreDir(studio, 'guest')));
  } finally {
    await app.close();
  }
});

test('--login-path（--url なし）: 台本の baseUrl・forbid.paths を使う・state と session.json は前後で同じ・forbid.buttons にあるボタンでも 1 回だけ押せる', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-press-sc', (s) => {
      s.forbid.buttons.push('管理者としてデモでログイン', '休日を保存');
    });
    fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
    fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{\n  "customerName": "利用者 999"\n}\n');
    const before = snapshotState(studio);
    const r = await runAsync('explore.mjs', ['--studio', studio, '--login-path', '/demo-login', '--login-button', '管理者としてデモでログイン', '--as', 'admin', '--start', '/targets']);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.counts.demoLogin, 1);
    assert.strictEqual(app.counts.nonGet, 1);
    assert.deepStrictEqual(snapshotState(studio), before, 'state/ が変わりました');
    const sum = readJson(path.join(exploreDir(studio, 'admin'), 'summary.json'));
    assert.deepStrictEqual(sum.pages.map((p) => p.path), ['/targets']);
    assert.ok(sum.pages[0].skipped.some((s) => s.path === '/settings/x' && /forbid/.test(s.reason)), '台本の forbid.paths は効く');
  } finally {
    await app.close();
  }
});

test('--login-button の名前のボタンが画面に無い → 終了コード 2・何も押していない', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-press-miss');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', app.url, '--login-path', '/demo-login', '--login-button', 'スタッフとしてログイン', '--as', 'admin', '--timeout-ms', '1500']);
    assert.strictEqual(r.status, 2, r.out);
    assert.match(r.stderr, /ボタン「スタッフとしてログイン」でログインできません/);
    assert.strictEqual(app.counts.nonGet, 0);
    assert.strictEqual(app.counts.demoLogin, 0);
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- 0.2.1: --press（同じ URL のまま次の段に進む画面を見る）

test('0.2.1 pressArgs・pressForbiddenWord・PRESS_MAX: --press を書いた順に全部取る・確定/送信/保存/登録/キャンセル/削除と台本の forbid.buttons は押さない', async () => {
  const m = await ex();
  assert.strictEqual(m.PRESS_MAX, 3);
  assert.deepStrictEqual(m.pressArgs(['--role', 'customer', '--press', '14', '--start', '/x', '--press=コース・時間を選ぶ', '--press']), ['14', 'コース・時間を選ぶ', true]);
  assert.deepStrictEqual(m.pressArgs(['--url', 'http://x/']), []);
  for (const n of ['予約を確定する', '送信', '保存する', '会員登録', '予約をキャンセル', '削除（デモ）', '予約する', 'Submit', 'SAVE', 'Confirm', 'Sign Up', '申し込む', '購入する', '設定を変更']) {
    assert.ok(m.pressForbiddenWord(n), `${n} は押さない`);
  }
  for (const n of ['14', 'コース・時間を選ぶ', '次の月', '次へ', '空き状況を見る', '10:00']) assert.strictEqual(m.pressForbiddenWord(n), '', n);
  assert.strictEqual(m.pressForbiddenWord('空き状況を見る', ['空き状況']), '空き状況', '台本の forbid.buttons も見る');
  for (const w of m.FORBID_WORDS) assert.ok(m.PRESS_FORBID_WORDS.includes(w), `PRESS_FORBID_WORDS に ${w}`);
});

test('0.2.1 --press の誤り: 4 回以上・名前が無い・押さない語（確定・save）・台本の forbid.buttons に当たる → 終了コード 1・work/ を作らない（ブラウザなし）', () => {
  const studio = tmpDir('explore-press2-usage');
  const base = ['--studio', studio, '--url', 'http://127.0.0.1:9/wizard'];
  const cases = [
    [[...base, '--press', '14', '--press', '15', '--press', '次へ', '--press', '10:00'], /--press は 3 回までです（いま 4 回）/],
    [[...base, '--press'], /--press に押すボタンの名前を書いてください/],
    [[...base, '--press', '14', '--press', '予約を確定する'], /--press「予約を確定する」は押せません（押さない語「確定」/],
    [[...base, '--press', 'Save changes'], /--press「Save changes」は押せません（押さない語「save」/],
  ];
  for (const [args, re] of cases) {
    const r = run('explore.mjs', args);
    assert.strictEqual(r.status, 1, `${args.join(' ')}: ${r.out}`);
    assert.match(r.stderr, re);
  }
  // 台本の forbid.buttons（--role のとき）: ブラウザを開く前に止まる
  const sc = exampleScenario('http://127.0.0.1:9/');
  sc.forbid.buttons.push('空き状況');
  writeScenario(studio, sc);
  const r = run('explore.mjs', ['--studio', studio, '--role', 'customer', '--start', '/wizard', '--press', '空き状況を見る']);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stderr, /押さない語「空き状況」/);
  assert.ok(!fs.existsSync(path.join(studio, 'work')));
});

test('0.2.1 --url <testapp>/wizard --press 14 --press コース・時間を選ぶ: 同じ path のまま 2 段目を記録・リンクは辿らない・書き込み 0・段階 2 の結果を消さない', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-press2');
    // 前の探索の結果（消えないこと）
    fs.mkdirSync(exploreDir(studio, 'guest'), { recursive: true });
    fs.writeFileSync(path.join(exploreDir(studio, 'guest'), 'summary.json'), '{"keep":true}\n');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/wizard', app.url).href, '--press', '14', '--press', 'コース・時間を選ぶ']);
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(readJson(path.join(exploreDir(studio, 'guest'), 'summary.json')), { keep: true }, '段階の結果が消えました');
    const dir = exploreDir(studio, 'guest-press-wizard');
    const sum = readJson(path.join(dir, 'summary.json'));
    assert.deepStrictEqual(sum.pages.map((p) => p.path), ['/wizard'], 'リンク（/about）は辿らない');
    assert.ok(sum.pages[0].headings.includes('日付を選ぶ'));
    assert.strictEqual(sum.press.from, '/wizard');
    assert.deepStrictEqual(sum.press.buttons, ['14', 'コース・時間を選ぶ']);
    assert.strictEqual(sum.press.stopped, '');
    const st = sum.press.stages;
    assert.strictEqual(st.length, 2);
    assert.deepStrictEqual(st.map((s) => [s.n, s.button, s.pressed, s.path, s.samePath]), [[1, '14', true, '/wizard', true], [2, 'コース・時間を選ぶ', true, '/wizard', true]]);
    assert.ok(st[0].headings.includes('日付を選ぶ') && !st[0].headings.includes('コースと時間'), JSON.stringify(st[0].headings));
    assert.ok(st[0].buttons.some((b) => b.name === 'コース・時間を選ぶ' && b.disabled === false), '日を選ぶと押せるようになる');
    assert.ok(st[1].headings.includes('コースと時間') && !st[1].headings.includes('日付を選ぶ'), JSON.stringify(st[1].headings));
    assert.deepStrictEqual(st[1].fields.map((f) => f.label), ['コース']);
    assert.ok(st[1].buttons.some((b) => b.name === '予約を確定する'), '確定のボタンは名前だけ出る（押していない）');
    for (const s of st) {
      assert.deepStrictEqual(s.aborted, []);
      assert.ok(fs.statSync(path.join(dir, s.shots.desktop)).size > 0);
      assert.ok(fs.statSync(path.join(dir, s.shots.mobile)).size > 0);
      const j = readJson(path.join(dir, s.file));
      assert.strictEqual(j.button, s.button);
      assert.ok(j.aria.includes('heading'), s.file);
    }
    assert.strictEqual(app.counts.nonGet, 0, 'サーバに届いた GET 以外は 0');
    assert.strictEqual(app.counts.wizardSend || 0, 0);
    assert.strictEqual(sum.blockedWrites, 0);
    assert.match(r.stdout, /押した手順 2 \/ 2（\/wizard から/);
    assert.match(r.stdout, /2「コース・時間を選ぶ」を押した → \/wizard（同じ path）・見出し .*「コースと時間」/);
    assert.match(r.stdout, /press\.stages を読んで/);
    assert.doesNotMatch(r.stdout, /打ち切り: 深さ/);
    assert.strictEqual(snapshotState(studio), null);
  } finally {
    await app.close();
  }
});

test('0.2.1 --press: 書き込みの要求を出すボタン → 止めて記録・その先は押さない／押せないボタン（disabled）→ 理由を記録して終了コード 0', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-press2-block');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/wizard', app.url).href, '--press', '14', '--press', '空き状況を見る', '--press', 'コース・時間を選ぶ']);
    assert.strictEqual(r.status, 0, r.out);
    const sum = readJson(path.join(exploreDir(studio, 'guest-press-wizard'), 'summary.json'));
    const st = sum.press.stages;
    assert.strictEqual(st.length, 2, '3 番目は押していない');
    assert.deepStrictEqual(st[1].aborted, [{ method: 'POST', path: '/wizard-send' }]);
    assert.ok(st[1].headings.includes('日付を選ぶ'), '2 段目に進んでいない（3 番目を押していない）');
    assert.match(sum.press.stopped, /2 番目の「空き状況を見る」で書き込みの要求を止めたので、この先は押していません/);
    assert.ok(sum.blockedWrites >= 1);
    assert.strictEqual(app.counts.nonGet, 0, '書き込みはサーバに届いていない');
    assert.strictEqual(app.counts.wizardSend || 0, 0);
    assert.match(r.stdout, /押すのをやめた: 2 番目の「空き状況を見る」で書き込みの要求を止めた/);
    assert.match(r.stdout, /止めた書き込み要求 [1-9]/);
    // 日を選ばずに「コース・時間を選ぶ」（disabled）→ 押せない理由を記録・その先は押さない
    const s2 = studioWithPw('explore-press2-disabled');
    // --timeout-ms を付けない（既定 45 秒）: 押せないボタンの待ちは 10 秒で切る（45 秒待たない）
    const t2 = Date.now();
    const r2 = await runAsync('explore.mjs', ['--studio', s2, '--url', new URL('/wizard', app.url).href, '--press', 'コース・時間を選ぶ', '--press', '14']);
    assert.strictEqual(r2.status, 0, r2.out);
    assert.ok(Date.now() - t2 < 30000, `押せないボタンで ${Date.now() - t2} ms 止まりました`);
    const sum2 = readJson(path.join(exploreDir(s2, 'guest-press-wizard'), 'summary.json'));
    assert.strictEqual(sum2.press.stages.length, 1);
    assert.strictEqual(sum2.press.stages[0].pressed, false);
    assert.match(sum2.press.stages[0].reason, /押せませんでした/);
    assert.match(sum2.press.stopped, /1 番目の「コース・時間を選ぶ」を押せなかったので/);
    assert.match(r2.stdout, /押した手順 0 \/ 2/);
    // 名前が完全一致するボタンが無い（「1」は「14」「15」「10:00」と完全一致しない）→ 押せない
    const s3 = studioWithPw('explore-press2-miss');
    const r3 = await runAsync('explore.mjs', ['--studio', s3, '--url', new URL('/wizard', app.url).href, '--press', '1', '--timeout-ms', '1500']);
    assert.strictEqual(r3.status, 0, r3.out);
    assert.strictEqual(readJson(path.join(exploreDir(s3, 'guest-press-wizard'), 'summary.json')).press.stages[0].pressed, false);
    assert.strictEqual(app.counts.nonGet, 0);
  } finally {
    await app.close();
  }
});

test('0.2.1 --role customer --start /wizard --press: ログインは 1 回（ログインで送った要求だけ通す）・押した先を記録・state は前後で同じ', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = setupRole(app, 'explore-press2-role');
    fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
    fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{\n  "customerName": "利用者 999"\n}\n');
    const before = snapshotState(studio);
    const r = await runAsync('explore.mjs', ['--studio', studio, '--role', 'customer', '--start', '/wizard', '--press', '15', '--press', 'コース・時間を選ぶ']);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.counts.login, 1);
    assert.strictEqual(app.counts.nonGet, 1, 'サーバに届いた GET 以外はログインの POST だけ');
    assert.deepStrictEqual(snapshotState(studio), before, 'state/ が変わりました');
    const sum = readJson(path.join(exploreDir(studio, 'customer-press-wizard'), 'summary.json'));
    assert.strictEqual(sum.stage, 2);
    assert.deepStrictEqual(sum.loginRequests, [{ method: 'POST', path: '/login' }]);
    assert.deepStrictEqual(sum.press.stages.map((s) => s.pressed), [true, true]);
    assert.ok(sum.press.stages[1].headings.includes('コースと時間'));
    assert.ok(!fs.existsSync(exploreDir(studio, 'customer')), '段階 2 のフォルダは作らない（消さない）');
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- 0.2.3: 同じ名前のリンク・ボタンの数

test('0.2.3 nameCounts・groupLinks・groupButtons: 同じ名前を 1 つにまとめ 2 つ以上なら count・aria-hidden は数えない・desktop と mobile の多いほう', async () => {
  const m = await ex();
  const desk = [{ name: '予約する' }, { name: '予約する' }, { name: 'ログイン' }, { name: 'お知らせ', hid: true }, { name: 'お知らせ' }];
  const mob = [{ name: '予約する' }, { name: 'ログイン' }, { name: 'ログイン' }, { name: 'ログイン' }];
  const c = m.nameCounts([desk, mob]);
  assert.strictEqual(c.get('予約する'), 2);
  assert.strictEqual(c.get('ログイン'), 3, 'mobile の幅でだけ増えるもの（下の固定のボタンなど）も数える');
  assert.strictEqual(c.get('お知らせ'), 1, 'aria-hidden の中は数えない（getByRole が見ない）');
  assert.deepStrictEqual(m.groupLinks(desk, c), [{ name: '予約する', count: 2 }, { name: 'ログイン', count: 3 }, { name: 'お知らせ' }]);
  const btns = [{ name: '次へ', disabled: true }, { name: '14', disabled: false }, { name: '次へ', disabled: false }];
  assert.deepStrictEqual(m.groupButtons(btns, m.nameCounts([btns])), [{ name: '次へ', disabled: false, count: 2 }, { name: '14', disabled: false }], '1 つでも押せれば disabled: false');
  const allOff = [{ name: '送る', disabled: true }, { name: '送る', disabled: true }];
  assert.deepStrictEqual(m.groupButtons(allOff, m.nameCounts([allOff])), [{ name: '送る', disabled: true, count: 2 }]);
});

test('0.2.3 --url <testapp>/dup-links: 本文と下の固定の「予約する」を count 2 で出す（summary・pages の json・報告の行）・aria-hidden の中は数えない', { skip }, async () => {
  const app = await startTestApp();
  try {
    const studio = studioWithPw('explore-dup');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/dup-links', app.url).href, '--max-pages', '1']);
    assert.strictEqual(r.status, 0, r.out);
    const dir = exploreDir(studio, 'guest');
    const sum = readJson(path.join(dir, 'summary.json'));
    const pg = sum.pages[0];
    assert.strictEqual(pg.path, '/dup-links');
    assert.deepStrictEqual(pg.links, [{ name: '予約する', count: 2 }, { name: 'お知らせ一覧' }], JSON.stringify(pg.links));
    assert.deepStrictEqual(pg.buttons, [{ name: '次へ', disabled: false, count: 2 }]);
    const file = readJson(path.join(dir, pg.file));
    assert.deepStrictEqual(file.links, pg.links, 'pages の json にも同じ count');
    assert.deepStrictEqual(file.buttons, pg.buttons);
    assert.match(r.stdout, /同じ名前が 2 つ以上見えているもの 2 件/);
    assert.match(r.stdout, /\/dup-links のリンク「予約する」 2 つ/);
    assert.match(r.stdout, /\/dup-links のボタン「次へ」 2 つ/);
    assert.match(r.stdout, /"first": true/);
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- 0.3.6 A: summary.json の menus（127.0.0.1 の見本のアプリ。v036.test.js の契約 A）

const http = require('node:http');

const NAV = '<header><a href="/">ロゴ</a></header><nav><a href="/">ダッシュボード</a> <a href="/list">一覧</a> <a href="/settings">設定</a> <a href="/logout">ログアウト</a></nav>';
const FOOT = '<footer><a href="/terms">利用規約</a> <a href="/privacy">プライバシーポリシー</a></footer>';
const APP_PAGES = {
  '/': `${NAV}<main><h1>ダッシュボード</h1><a href="/detail">お知らせの詳細</a></main>${FOOT}`,
  '/list': `${NAV}<main><h1>一覧</h1></main>${FOOT}`,
  '/settings': `${NAV}<main><h1>設定</h1></main>${FOOT}`,
  '/detail': `${NAV}<main><h1>お知らせの詳細</h1></main>${FOOT}`,
  '/terms': '<main><h1>利用規約</h1><a href="/">戻る</a></main>',
  '/privacy': '<main><h1>プライバシーポリシー</h1><a href="/">戻る</a></main>',
};

function startApp(pages) {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = new URL(req.url, 'http://x').pathname;
      if (!(p in pages)) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('nf');
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>見本</title></head><body>${pages[p]}</body></html>`);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => new Promise((r) => srv.close(r)) }));
  });
}

test('0.3.6 A explore: summary.json に menus（ナビのリンク。ログアウト・フッターの利用規約・本文だけのリンクは入れない）と「メニュー N 件」の行', { skip }, async () => {
  const app = await startApp(APP_PAGES);
  try {
    const studio = studioWithPw('v036-explore');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', app.url], { timeout: 180000 });
    assert.strictEqual(r.status, 0, r.out);
    const sum = readJson(path.join(studio, 'work', 'explore', 'guest', 'summary.json'));
    assert.deepStrictEqual(sum.menus, [
      { name: 'ダッシュボード', path: '/', opened: true }, // header のロゴより nav の中の名前
      { name: '一覧', path: '/list', opened: true },
      { name: '設定', path: '/settings', opened: true },
    ], JSON.stringify(sum.menus));
    assert.match(r.stdout, /^メニュー 3 件（ナビゲーションのリンク。全部をガイドに入れる。.*1 役 15 カットまで）:$/m);
    assert.match(r.stdout, /^ {2}一覧 \/list$/m);
    // ページの事実のファイルの links には、ナビ・フッターの印を書かない（名前と数だけ）
    for (const pg of sum.pages) for (const l of pg.links) assert.deepStrictEqual(Object.keys(l).filter((k) => !['name', 'count', 'role'].includes(k)), [], JSON.stringify(l));
  } finally {
    await app.close();
  }
});
