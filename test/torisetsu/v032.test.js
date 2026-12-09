#!/usr/bin/env node
/**
 * 0.3.2 のテスト: 動画で見るだけのページの後に操作を置かない（validate が NG）・動画は章の 1 枚目のカットの最初の goto から
 * 始める（食い違いは「注意:」）・ログインの前の画面から始めて途中でログインする動画を record が録れる・SKILL.md の決まり
 * （台本は Read と Edit だけで直す・道具の出力を切らない・送り直されたら止まった STEP から・報告は道具の行をそのまま）・版 0.3.2。
 * 連絡先が空のときの build は build.test.js（0.3.2 の 2 件）。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v032.test.js
 *   TORISETSU_PW_ROOT が無いと record のテストは skip。検証と文書の検査は常に動く。相手は 127.0.0.1 に立てたこのファイルのページだけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { LIB_URL, PW_SKIP, SKILL, tmpDir, studioWithPw, exampleScenario, writeScenario, readJson, run } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const lib = () => import(LIB_URL);
const BASE = 'http://127.0.0.1:3000/';
const voice = { character: 'テスト太郎', style: 'ノーマル' };

/** 見るだけのページ（/staff/settings）を持つ、章ごとの動画 1 本の台本（ひな形から） */
function viewOnlyScenario(steps) {
  const s = exampleScenario(BASE);
  delete s.video;
  s.forbid = { ...(s.forbid ?? {}), viewOnly: ['/staff/settings'] };
  s.videos = [{ id: 'staff', chapter: 2, title: 'スタッフの画面', role: 'customer', maxSec: 30, voice, steps }];
  return s;
}
const viewOnlyErrs = (errs) => errs.filter((e) => /見るだけのページ/.test(e.message) && /の後に操作があります/.test(e.message));

// ---------------------------------------------------------------- B: 見るだけのページの先へ動画が進む（validate が NG）

test('B 動画: 見るだけのページへ goto した後に click・clickFirst・fill があると NG（「動画 <id>: 見るだけのページ <path> の後に操作があります…」）・1 本に 1 件。1.35: goto で出るのは OK・出たあとの操作も OK・出る前の click は NG', async () => {
  const { validateScenario } = await lib();
  const cases = [
    ['click', { sleep: 1.0, do: 'click', target: { role: 'link', name: '一覧へ戻る' } }],
    ['clickFirst', { sleep: 1.0, do: 'clickFirst', target: { role: 'link' } }],
    ['fill', { sleep: 1.0, do: 'fill', target: { label: 'メモ' }, value: 'a' }],
  ];
  for (const [name, after] of cases) {
    const s = viewOnlyScenario([
      { sleep: 0.3, do: 'goto', path: '/items' },
      { say: '設定の画面を開きます。', do: 'goto', path: '/staff/settings/week' },
      { say: 'ここで曜日を見られます。', do: 'point', target: { role: 'heading', name: '設定' } },
      after,
      { say: 'もう一度押します。', do: 'click', target: { role: 'link', name: '一覧へ戻る' } },
    ]);
    const errs = viewOnlyErrs(validateScenario(s));
    assert.strictEqual(errs.length, 1, `${name}: ${JSON.stringify(errs)}`);
    assert.strictEqual(errs[0].where, 'videos[staff].steps[3]', name);
    assert.strictEqual(
      errs[0].message,
      '動画 staff: 見るだけのページ /staff/settings/week の後に操作があります。見るだけのページの上では押さない・入れない決まりです（リンクも押せません）。別のページへは goto で移ってください（goto で出たあとは操作できます）。このページの上で続けたいときだけ、その前で動画を分けてください',
      name,
    );
  }
  // 1.35 T9（承認済みの決定）: goto は見るだけのページを出たとみなす。出たあとの click は通り、出る前の click は今どおり NG
  const out = viewOnlyScenario([
    { sleep: 0.3, do: 'goto', path: '/items' },
    { say: '設定の画面を開きます。', do: 'goto', path: '/staff/settings/week' },
    { say: 'ここで曜日を見られます。', do: 'point', target: { role: 'heading', name: '設定' } },
    { sleep: 1.0, do: 'goto', path: '/items' },
    { say: '一覧から開きます。', do: 'click', target: { role: 'link', name: '一覧へ戻る' } },
    { say: '別の設定の画面も開きます。', do: 'goto', path: '/staff/settings' },
    { say: 'ここで休みを見られます。', do: 'point', target: { role: 'heading', name: '設定' } },
    { sleep: 1.0, do: 'goto', path: '/items' },
    { say: 'もう一度押します。', do: 'click', target: { role: 'link', name: '一覧へ戻る' } },
  ]);
  assert.deepStrictEqual(viewOnlyErrs(validateScenario(out)), [], '見るだけのページを 2 つ巡り、goto で出たあとに押すのは通る（直す前は goto が NG）');
  const before = viewOnlyScenario([
    { sleep: 0.3, do: 'goto', path: '/staff/settings/week' },
    { say: '一覧へ戻ります。', do: 'click', target: { role: 'link', name: '一覧へ戻る' } },
    { sleep: 1.0, do: 'goto', path: '/items' },
  ]);
  const eb = viewOnlyErrs(validateScenario(before));
  assert.deepStrictEqual(eb.map((e) => e.where), ['videos[staff].steps[1]'], '出る前の click は NG');
});

test('B 動画: 押した先の waitFor(path) が見るだけのページなら、その後の操作も NG・1 本の video でも NG（id は slug）', async () => {
  const { validateScenario } = await lib();
  const s = viewOnlyScenario([
    { sleep: 0.3, do: 'goto', path: '/items' },
    { say: '設定を開きます。', do: 'click', target: { role: 'link', name: '設定' } },
    { say: '設定の画面です。', do: 'waitFor', path: '/staff/settings' },
    { sleep: 1.0, do: 'click', target: { role: 'link', name: '一覧へ戻る' } },
  ]);
  const errs = viewOnlyErrs(validateScenario(s));
  assert.deepStrictEqual(errs.map((e) => [e.where, e.message]), [['videos[staff].steps[3]', '動画 staff: 見るだけのページ /staff/settings の後に操作があります。見るだけのページの上では押さない・入れない決まりです（リンクも押せません）。別のページへは goto で移ってください（goto で出たあとは操作できます）。このページの上で続けたいときだけ、その前で動画を分けてください']]);

  const one = exampleScenario(BASE);
  one.forbid = { ...(one.forbid ?? {}), viewOnly: ['/items/'] };
  // ひな形の 1 本の動画は /items/ の詳細を開いて終わる。その後ろに押す手順を足す
  one.video.steps.push({ sleep: 1.0, do: 'click', target: { role: 'link', name: '本の一覧へ' } });
  const e1 = viewOnlyErrs(validateScenario(one));
  assert.strictEqual(e1.length, 1, JSON.stringify(e1));
  assert.match(e1[0].message, /^動画 reserve: 見るだけのページ \/items\/ の後に操作があります。/);
  assert.match(e1[0].where, /^video\.steps\[\d+\]$/);
});

test('B 動画: 見るだけのページが最後なら通る（その後は point・scrollTo・waitFor・waitText・say・sleep だけ）・見るだけのページの前の操作は見ない', async () => {
  const { validateScenario } = await lib();
  const s = viewOnlyScenario([
    { sleep: 0.3, do: 'goto', path: '/items' },
    { say: '一覧から開きます。', do: 'click', target: { role: 'link', name: 'やさしい料理の本' } },
    { say: '設定の画面を開きます。', do: 'goto', path: '/staff/settings' },
    { say: 'ここで曜日を見られます。', do: 'point', target: { role: 'heading', name: '設定' } },
    { sleep: 1.0, do: 'scrollTo', target: { role: 'heading', name: '臨時の休み' } },
    { say: '保存を押すと変えられます。', do: 'waitText', text: '臨時の休み' },
    { sleep: 1.0 },
  ]);
  assert.deepStrictEqual(viewOnlyErrs(validateScenario(s)), []);
  // viewOnly の無い台本では何も出ない
  const none = viewOnlyScenario([{ sleep: 0.3, do: 'goto', path: '/staff/settings' }, { sleep: 1.0, do: 'goto', path: '/items' }]);
  none.forbid.viewOnly = [];
  assert.deepStrictEqual(viewOnlyErrs(validateScenario(none)), []);
});

test('B lib.mjs validate: 終了コード 1 で、その行（場所・キー・「動画 <id>: 見るだけのページ <path> の後に操作があります…」）を出す', () => {
  const dir = tmpDir('v032-vo');
  writeScenario(
    dir,
    viewOnlyScenario([
      { sleep: 0.3, do: 'goto', path: '/staff/settings' },
      { say: '一覧へ戻ります。', do: 'click', target: { role: 'link', name: '一覧へ戻る' } },
    ]),
  );
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.out, /^videos\[staff\]\.steps\[1\] キー do: 動画 staff: 見るだけのページ \/staff\/settings の後に操作があります。見るだけのページの上では押さない・入れない決まりです（リンクも押せません）。別のページへは goto で移ってください（goto で出たあとは操作できます）。このページの上で続けたいときだけ、その前で動画を分けてください$/m);
});

// ---------------------------------------------------------------- C: 動画は章の 1 枚目のカットの最初の goto から始める（注意）

/** 章 1 がログインの前のトップ（役 guest の / ）から始まる台本 */
function topFirstScenario(videoStart) {
  const s = exampleScenario(BASE);
  delete s.video;
  s.roles.guest = { viewport: 'mobile', state: false, login: [{ do: 'goto', path: '/' }] };
  s.cuts.unshift({ slug: '00-top', role: 'guest', title: 'トップ', steps: [{ do: 'goto', path: '/' }] });
  s.guide.chapters[0].cuts.unshift('00-top');
  s.videos = [
    {
      id: 'customer',
      chapter: 1,
      title: '利用者の流れ',
      role: 'customer',
      maxSec: 30,
      voice,
      steps: [
        { sleep: 0.3, do: 'goto', path: videoStart },
        { say: 'ログインを押します。', do: 'click', target: { role: 'button', name: '利用者としてログイン' } },
      ],
    },
  ];
  return s;
}
const startWarns = (ws) => ws.filter((w) => /動画の最初の画面/.test(w.message));

test('C videoWarnings: 章がログインの前の画面（/）から始まるのに、動画がログインの画面（役の login の最初の画面）から始まると「注意:」（0.3.1 までは出なかった）', async () => {
  const { videoWarnings, validateScenario } = await lib();
  const s = topFirstScenario('/login');
  assert.deepStrictEqual(validateScenario(s), [], '台本は通る（注意だけ）');
  const w = startWarns(videoWarnings(s));
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.strictEqual(w[0].where, 'videos[customer].steps');
  assert.match(w[0].message, /^動画の最初の画面 \/login が、章 1 の 1 枚目のカットの最初の画面（\/）と違います。動画はその章の 1 枚目と同じ画面（\/）から始めてください/);
  assert.match(w[0].message, /ログインの要る役でも、その画面から始めて、ログインの操作も動画の手順に入れる/);
  // 章の 1 枚目と同じ画面から始めれば出ない
  assert.deepStrictEqual(startWarns(videoWarnings(topFirstScenario('/'))), []);
});

test('C videoWarnings: 章の 1 枚目がログインの後に着く画面（login の最後の waitFor）なら、ログインの最初の画面から始めてよい・ほかの画面は注意（ログインから見せてよいと添える）', async () => {
  const { videoWarnings } = await lib();
  const at = (start) => {
    const s = exampleScenario(BASE);
    const v = s.video;
    delete s.video;
    s.videos = [{ id: 'one', chapter: 1, title: '一本', role: v.role, maxSec: 30, voice: v.voice, steps: [{ ...v.steps[0], do: 'goto', path: start }, ...v.steps.slice(1)] }];
    return startWarns(videoWarnings(s));
  };
  // ひな形: customer の login は /login → … → waitFor /items。章 1 の 1 枚目は /items
  assert.deepStrictEqual(at('/login'), [], 'ログインの後に着く画面が章の 1 枚目');
  assert.deepStrictEqual(at('/items'), [], '章の 1 枚目と同じ');
  const w = at('/mypage');
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.match(w[0].message, /動画の最初の画面 \/mypage が、章 1 の 1 枚目のカットの最初の画面（\/items）と違います/);
  assert.match(w[0].message, /ログインの最初の画面 \/login から始めて、ログインを見せてもかまいません/);
  // ログインの後に着く画面が章の 1 枚目と違う役は、ログインの画面から始めると注意
  const s2 = exampleScenario(BASE);
  const v2 = s2.video;
  delete s2.video;
  s2.roles.customer.login[2] = { do: 'waitFor', path: '/mypage' };
  s2.videos = [{ id: 'one', chapter: 1, title: '一本', role: 'customer', maxSec: 30, voice, steps: v2.steps }];
  assert.strictEqual(startWarns(videoWarnings(s2)).length, 1);
});

test('C lib.mjs validate: 食い違いは「注意: videos[<id>].steps: 動画の最初の画面 …」の行で、終了コードは 0（NG にしない）', () => {
  const dir = tmpDir('v032-start');
  writeScenario(dir, topFirstScenario('/login'));
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /^注意: videos\[customer\]\.steps: 動画の最初の画面 \/login が、章 1 の 1 枚目のカットの最初の画面（\/）と違います。/m);
  const ok = tmpDir('v032-start-ok');
  writeScenario(ok, topFirstScenario('/'));
  const r2 = run('lib.mjs', ['validate', '--studio', ok]);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.doesNotMatch(r2.stdout, /動画の最初の画面/);
});

// ---------------------------------------------------------------- C: record がログインの前の画面から始めて途中でログインする動画を録れる

/**
 * / … ログインの前のトップ（「ログイン」のリンク）・/login … 「ログインする」（POST）で /p2・/p2 … ログインの後の画面・/mypage … 会員名
 * 届いた要求を順に控える（ブラウザがどの順に画面を開いたかを、アプリの側から確かめる）
 */
function startTopApp() {
  const log = [];
  const sessions = new Map();
  const page = (title, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body style="margin:0;font:16px sans-serif"><main>${body}</main></body></html>`;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/favicon.ico') {
      res.writeHead(404);
      return res.end();
    }
    log.push(`${req.method} ${u.pathname}`);
    const sid = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '')?.[1];
    const send = (html) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    };
    if (u.pathname === '/') return send(page('トップ', `<h1 style="padding:40px">トップ</h1><p style="padding:0 40px">${sessions.has(sid) ? 'ログイン中' : 'ログインしていません'}</p><a href="/login" style="display:inline-block;margin:40px;padding:12px 24px">ログイン</a>`));
    if (u.pathname === '/login' && req.method === 'POST') {
      const id = crypto.randomBytes(8).toString('hex');
      sessions.set(id, `会員 ${String(sessions.size + 1).padStart(3, '0')}`);
      res.writeHead(303, { location: '/p2', 'set-cookie': `sid=${id}; Path=/` });
      return res.end();
    }
    if (u.pathname === '/login') return send(page('ログイン', '<h1 style="padding:40px">ログイン</h1><form method="post" action="/login" style="padding:40px"><button style="padding:12px 24px">ログインする</button></form>'));
    if (u.pathname === '/p2') return send(page('ログインの後', `<h1 style="padding:40px">ようこそ</h1><p style="padding:0 40px">${sessions.get(sid) ?? '未ログイン'}</p>`));
    if (u.pathname === '/mypage') return send(page('マイページ', `<p>${sessions.get(sid) ?? '未ログイン'} さん</p>`));
    res.writeHead(404);
    res.end();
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
  app = await startTopApp();
});
test.after(async () => {
  if (app) await app.close();
});

test('C record: 章の 1 枚目（ログインの前のトップ）から始め、動画の中でログインの画面へ移ってログインする動画を録れる（終了コード 0・validate の注意なし）', { skip }, async () => {
  const studio = studioWithPw('v032-rec');
  const s = exampleScenario(app.url);
  s.roles = {
    guest: { viewport: 'mobile', state: false, login: [{ do: 'goto', path: '/' }] },
    customer: {
      viewport: 'mobile',
      login: [
        { do: 'goto', path: '/login' },
        { do: 'click', target: { role: 'button', name: 'ログインする' } },
        { do: 'waitFor', path: '/p2' },
      ],
      nameRead: [
        { do: 'goto', path: '/mypage' },
        { do: 'read', target: { css: 'main' }, var: 'customerName', pattern: '(会員\\s*\\d+)' },
      ],
    },
  };
  s.forbid = { buttons: ['削除'], paths: ['/settings'] };
  s.cuts = [
    { slug: '00-top', role: 'guest', title: 'トップ', steps: [{ do: 'goto', path: '/' }] },
    { slug: '01-p2', role: 'customer', title: 'ログインの後', steps: [{ do: 'goto', path: '/p2' }] },
  ];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['00-top', '01-p2'] }] };
  delete s.video;
  const SAY = 'トップの画面から、ログインします。';
  s.videos = [
    {
      id: 'top',
      chapter: 1,
      title: 'ログインの流れ',
      role: 'customer',
      maxSec: 30,
      voice,
      steps: [
        { sleep: 0.3, do: 'goto', path: '/' },
        { say: SAY, do: 'click', target: { role: 'link', name: 'ログイン' } },
        { sleep: 1.0, do: 'click', target: { role: 'button', name: 'ログインする' } },
        { sleep: 1.0, do: 'waitFor', target: { role: 'heading', name: 'ようこそ' } },
      ],
    },
  ];
  writeScenario(studio, s);
  const v = run('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(v.status, 0, v.out);
  assert.doesNotMatch(v.stdout, /動画の最初の画面/);

  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(
    path.join(work, 'top.narration.json'),
    JSON.stringify({ voice: { engine: 'voicevox', ...voice, styleId: 101 }, lines: [{ index: 1, say: SAY, sec: 1.5, wav: 'work/tts/top/01.wav' }], totalSec: 3.8 }),
  );
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({ customerName: '会員 999', baselineCustomerName: '会員 999' }));

  app.log.length = 0;
  const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.statSync(path.join(work, 'top.webm')).size > 1000, '録画がある');
  const t = readJson(path.join(work, 'top.timing.json'));
  assert.deepStrictEqual(t.steps.map((x) => x.index), [0, 1, 2, 3]);
  // 押した 2 つ（リンク「ログイン」とボタン「ログインする」）にカーソルが行っている
  assert.deepStrictEqual(t.actions.filter((a) => !a.point).map((a) => a.step), [1, 2], JSON.stringify(t.actions));
  // アプリの側から見た順: ログインしていないトップ → ログインの画面 → ログイン（POST）→ ログインの後の画面。
  // 録画の前にログインしていない（最初の要求がトップで、その前に POST が無い）
  const order = ['GET /', 'GET /login', 'POST /login', 'GET /p2'].map((k) => app.log.indexOf(k));
  assert.ok(order.every((x) => x >= 0), JSON.stringify(app.log));
  assert.deepStrictEqual([...order].sort((a, b) => a - b), order, JSON.stringify(app.log));
  assert.strictEqual(app.log[0], 'GET /', JSON.stringify(app.log));
  // ログインのボタンは確定に数えない
  assert.match(r.stdout, /^確定はこの回では押していません（データは作っていません）$/m);
});

// ---------------------------------------------------------------- D・E・F: SKILL.md の決まりと版

test('D・E SKILL.md: 台本は Read と Edit（初回は Write）だけで直す・道具の出力を | tail・| head で切らない・送り直されたら止まった STEP から・報告は道具の行をそのまま（180 行以下のまま）', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const gotchas = skill.slice(skill.indexOf('## Gotchas'));
  assert.match(gotchas, /台本（`scenario\.json`）を、コマンドやほかの言語のスクリプト（sed・ヒアドキュメントなど）で書き換える → ✅ Read と Edit（初回は Write）だけで直す/);
  assert.match(gotchas, /道具の出力を `\| tail`・`\| head` で切る → ✅ 切らずにそのまま打つ（切ると終了コードが取れなくなる。道具の出力は短い）/);
  assert.match(gotchas, /「同じ依頼文をもう一度」で送り直されたので、STEP 0 から全部やり直す → ✅ 作業フォルダの成果物/);
  assert.match(gotchas, /止まった STEP から続ける（点検は 1 回打つ。撮影済みで台本の画像の部分を変えていなければ shoot は打ち直さない）/);
  assert.match(gotchas, /報告の「作ったデータ」「外した枠」「声の無い間」を自分の言葉に言い換える → ✅ shoot・record が出した行（`確定を押しました: …`・`外した枠: …`・`声の無い間: …`）をそのまま写す/);
  // 書いた行の形は、道具が実際に出す行の書き出しと同じ
  const shootSrc = fs.readFileSync(path.join(SKILL, 'scripts', 'shoot.mjs'), 'utf8');
  const recordSrc = fs.readFileSync(path.join(SKILL, 'scripts', 'record.mjs'), 'utf8');
  assert.ok(shootSrc.includes('`外した枠: '), 'shoot は「外した枠: 」の行を出す');
  assert.ok(recordSrc.includes('`声の無い間: 最長 '), 'record は「声の無い間: 」の行を出す');
  assert.ok(skill.split('\n').length <= 180, `${skill.split('\n').length} 行`);
});

// 0.4.0 で版を上げた（旧=VERSION 0.3.9・「0.3.9 より前なら」）。その前に 0.3.9 で版を上げた（旧=VERSION 0.3.8・「0.3.8 より前なら」）。その前に 0.3.8 で版を上げた（旧=VERSION 0.3.7・「0.3.7 より前なら」。その前=0.3.6・0.3.5）。0.4.0 の版の検査は v040-pick-date.test.js
test('F 版: VERSION は 0.4.0（0.4.0 で上げた）・SKILL.md の版の確認は 0.3.1 のままではない', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.1 より前なら/);
});

test('scenario.md の 9 章: 見るだけのページの上では操作しない・次へは goto で出る（1.35。旧=動画の最後）・動画は章の 1 枚目のカットの最初の goto から／10 章: 連絡先が空なら節を出さない', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const ch9 = doc.slice(doc.indexOf('## 9.'), doc.indexOf('## 10.'));
  assert.match(ch9, /見るだけのページの上では操作しない・次へは goto で出る/);
  assert.doesNotMatch(ch9, /見るだけのページは動画の最後に置く/);
  assert.match(ch9, /動画 <id>: 見るだけのページ <path> の後に操作があります。見るだけのページの上では押さない・入れない決まりです（リンクも押せません）。別のページへは goto で移ってください（goto で出たあとは操作できます）。このページの上で続けたいときだけ、その前で動画を分けてください/);
  assert.match(ch9, /動画の最初の `goto` は、その章の 1 枚目のカットの最初の `goto` と同じ path にする/);
  assert.doesNotMatch(ch9, /`login` の最初の画面（ふつうはトップ）から始めてログインを見せる/);
  const ch10 = doc.slice(doc.indexOf('## 10.'), doc.indexOf('## 11.'));
  assert.match(ch10, /「お問い合わせ」の節も目次の行も出さない/);
  assert.doesNotMatch(ch10, /「ここに連絡先を書きます」の枠（仮置き）が出る/);
});
