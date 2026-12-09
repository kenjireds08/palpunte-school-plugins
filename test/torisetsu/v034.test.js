#!/usr/bin/env node
/**
 * 0.3.4 のテスト: リンク（画面を移るだけ）には forbid.buttons を当てない（検証と実行時。行き先は forbid.paths で確かめる）・
 * 押す要素の名前の空白・改行を 1 つの空白にまとめる（nameMatches が探索の事実と同じ形に当たる）・SKILL.md の Gotchas
 * （forbid の語を消して通さない）・point の赤い枠が次の手順の前に見えている時間・締めの文の重なり・版 0.3.4。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v034.test.js
 *   TORISETSU_PW_ROOT が無いと shoot・record のテストは skip。検証と文書の検査は常に動く。相手は 127.0.0.1 に立てたこのファイルのページだけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { LIB_URL, PW_SKIP, SKILL, tmpDir, studioWithPw, exampleScenario, writeScenario, run } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const lib = () => import(LIB_URL);
const voice = { character: 'テスト太郎', style: 'ノーマル' };

// ---------------------------------------------------------------- 見本の画面（127.0.0.1）

const PAGES = {
  // メニューのリンク（名前に「承認」「却下」が入る）・同じ語のボタン・開かないページへのリンク
  '/menu': `<nav><a href="/approvals">承認管理</a> <a href="/rejects">却下一覧</a> <a href="/settings">設定を開く</a> <a href="/bye">ログアウト</a> <a href="/account/remove">アカウントを削除</a></nav>
<main><h1>メニュー</h1><button type="button" id="ok">承認する</button></main>`,
  '/approvals': '<h1>承認の一覧</h1>',
  '/rejects': '<h1>却下の一覧</h1>',
  '/settings': '<h1>設定</h1>',
  '/bye': '<h1>ログアウトしました</h1>',
  '/account/remove': '<h1>アカウントの削除</h1>',
  // 中が 2 行のリンク（名前の innerText に改行が入る）
  '/list': `<h1>予約一覧</h1><ul style="list-style:none;padding:0">
<li><a href="/r/1" style="display:block;padding:8px"><span style="display:block">山田 太郎 様</span><span style="display:block">予約済み</span></a></li>
<li><a href="/r/2" style="display:block;padding:8px"><span style="display:block">佐藤 花子 様</span><span style="display:block">取消済み</span></a></li>
</ul>`,
  '/r/1': '<h1>予約の詳細</h1>',
  '/r/2': '<h1>予約の詳細</h1>',
};

/** point の枠の見張り: .ts-frame.ts-point が画面の中に濃く（opacity 0.9 以上）出ていた時間を、出た順に /seen へ送る */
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
// 休日の設定の画面の形: 上に小さい曜日のボタン、ずっと下に日付のボタン（指すと画面が下へ送られる）
PAGES['/holidays'] = `<h1>休日の設定</h1>
<section><button type="button" style="width:88px;height:42px">日</button> <button type="button" style="width:88px;height:42px">月</button></section>
<div style="height:1400px"></div>
<section><button type="button" style="width:90px;height:90px">15</button></section>
<div style="height:600px"></div>${FRAME_WATCH}`;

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
function cutScenario(baseUrl, steps, forbid) {
  const s = exampleScenario(baseUrl);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/menu' }] } };
  s.forbid = forbid;
  s.cuts = [{ slug: '01-cut', role: 'viewer', title: 'カット', steps }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-cut'] }] };
  delete s.video;
  delete s.videos;
  return s;
}

// ---------------------------------------------------------------- A: 禁止ボタンの誤検知（リンクには当てない）

const FORBID_A = { buttons: ['承認', '却下', '差戻', '削除'], paths: ['/settings'] };

test('A lib.mjs validate: role が link の「承認管理」「却下一覧」は forbid.buttons の「承認」「却下」に当たらない（終了コード 0）', () => {
  const dir = tmpDir('v034-a-link');
  writeScenario(dir, cutScenario('http://127.0.0.1:3000/', [
    { do: 'goto', path: '/menu' },
    { do: 'click', target: { role: 'link', name: '承認管理' } },
    { do: 'waitFor', path: '/approvals' },
    { do: 'goto', path: '/menu' },
    { do: 'click', target: { role: 'link', name: '却下一覧' } },
  ], FORBID_A));
  const v = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(v.status, 0, v.out);
  assert.doesNotMatch(v.out, /押さないボタン/);
});

test('A lib.mjs validate: button・text の「承認管理」は今のまま部分一致で止める（終了コード 1・出る行は今と同じ形）', () => {
  for (const target of [{ role: 'button', name: '承認管理' }, { text: '承認管理' }]) {
    const dir = tmpDir('v034-a-btn');
    writeScenario(dir, cutScenario('http://127.0.0.1:3000/', [{ do: 'goto', path: '/menu' }, { do: 'click', target }], FORBID_A));
    const v = run('lib.mjs', ['validate', '--studio', dir]);
    assert.strictEqual(v.status, 1, v.out);
    assert.match(v.out, /押さないボタン「承認」に当たります（押そうとした要素:「承認管理」）/);
  }
});

test('A forbidCheck（関数）は今のまま: 名前だけで部分一致（リンクかどうかは見ない。見分けるのは validate と実行時）', async () => {
  const { forbidCheck } = await lib();
  assert.strictEqual(forbidCheck({ forbid: FORBID_A }, { kind: 'click', name: '承認管理' }).blocked, true);
  assert.strictEqual(forbidCheck({ forbid: FORBID_A }, { kind: 'click', name: '一覧' }).blocked, false);
});

const shoot = (studio) => runAsync('shoot.mjs', ['--studio', studio], { timeout: 180000 });
function shootStudio(prefix, steps, forbid = FORBID_A) {
  const studio = studioWithPw(prefix);
  writeScenario(studio, cutScenario(app.url, steps, forbid));
  return studio;
}

test('A shoot（実行時）: 実 DOM の a[href] のリンク「承認管理」「却下一覧」は forbid.buttons に「承認」「却下」があっても押して画面を移る', { skip }, async () => {
  const studio = shootStudio('v034-a-run-link', [
    { do: 'goto', path: '/menu' },
    { do: 'click', target: { role: 'link', name: '承認管理' } },
    { do: 'waitFor', path: '/approvals' },
    { do: 'goto', path: '/menu' },
    { do: 'clickFirst', target: { role: 'link' }, nameMatches: '^却下' },
    { do: 'waitFor', path: '/rejects' },
  ]);
  app.log.length = 0;
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(app.log.includes('GET /approvals'), JSON.stringify(app.log));
  assert.ok(app.log.includes('GET /rejects'), JSON.stringify(app.log));
  assert.ok(fs.existsSync(path.join(studio, 'output', '01-cut.png')));
});

test('A shoot（実行時）: 同じ語のボタン「承認する」は押す前に止める（終了コード 3）', { skip }, async () => {
  const studio = shootStudio('v034-a-run-btn', [{ do: 'goto', path: '/menu' }, { do: 'clickFirst', target: { role: 'button' }, nameMatches: '承認' }]);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /押さないボタン「承認」に当たります（押そうとした要素:「承認する」）。押す前に止めました/);
  assert.ok(!fs.existsSync(path.join(studio, 'output', '01-cut.png')));
});

test('A shoot（実行時）: リンクの行き先が forbid.paths（/settings）なら押す前に止める（終了コード 3・そのページは開かない）', { skip }, async () => {
  const studio = shootStudio('v034-a-run-path', [{ do: 'goto', path: '/menu' }, { do: 'click', target: { role: 'link', name: '設定を開く' } }]);
  app.log.length = 0;
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /開かないページ「\/settings」に当たります（\/settings）。止めました/);
  assert.ok(!app.log.includes('GET /settings'), JSON.stringify(app.log));
});

// A（追加）: リンクでも、名前に壊す語（explore が辿らないリンクの語と同じ一覧）が入っていれば止める

const DESTROY_LINKS = [['ログアウト', 'ログアウト', '/bye'], ['アカウントを削除', '削除', '/account/remove']];

test('A 一覧の共有: lib の LINK_FORBID_NAME_WORDS と explore の一覧は同じもの・承認管理は当たらず、ログアウト・アカウントを削除・Log out は当たる', async () => {
  const m = await lib();
  const ex = await import(require('node:url').pathToFileURL(path.join(SKILL, 'scripts', 'explore.mjs')).href);
  assert.strictEqual(ex.LINK_FORBID_NAME_WORDS, m.LINK_FORBID_NAME_WORDS);
  for (const w of ['ログアウト', 'サインアウト', '退会', '削除', '解約', 'logout', 'log out', 'sign out', 'delete', 'unsubscribe']) assert.ok(m.LINK_FORBID_NAME_WORDS.includes(w), w);
  assert.strictEqual(m.linkNameForbiddenWord('承認管理'), '');
  assert.strictEqual(m.linkNameForbiddenWord('ログアウト'), 'ログアウト');
  assert.strictEqual(m.linkNameForbiddenWord('アカウントを削除'), '削除');
  assert.strictEqual(m.linkNameForbiddenWord('Log out'), 'logout');
  assert.strictEqual(ex.linkForbiddenWord('アカウントを削除', '/x'), '削除', 'explore の辿らない判定も同じ');
});

test('A lib.mjs validate: link「ログアウト」「アカウントを削除」は forbid.buttons に無くても止める（終了コード 1）', () => {
  for (const [name, word] of DESTROY_LINKS) {
    const dir = tmpDir('v034-a-destroy');
    writeScenario(dir, cutScenario('http://127.0.0.1:3000/', [{ do: 'goto', path: '/menu' }, { do: 'click', target: { role: 'link', name } }], { buttons: ['承認'], paths: [] }));
    const v = run('lib.mjs', ['validate', '--studio', dir]);
    assert.strictEqual(v.status, 1, v.out);
    assert.ok(v.out.includes(`押さないリンクの語「${word}」に当たります（押そうとしたリンク:「${name}」）`), v.out);
  }
});

test('A shoot（実行時）: リンク「ログアウト」「アカウントを削除」は押す前に止める（終了コード 3・行き先は開かない）', { skip }, async () => {
  for (const [name, word, dest] of DESTROY_LINKS) {
    // validate を通る書き方（名前を書かない clickFirst）で、実行時の確かめだけを見る
    const studio = shootStudio('v034-a-run-destroy', [{ do: 'goto', path: '/menu' }, { do: 'clickFirst', target: { role: 'link' }, nameMatches: `^${name}$` }], { buttons: [], paths: [] });
    app.log.length = 0;
    const r = await shoot(studio);
    assert.strictEqual(r.status, 3, r.out);
    assert.ok(r.stderr.includes(`押さないリンクの語「${word}」に当たります（押そうとしたリンク:「${name}」）。押す前に止めました`), r.out);
    assert.ok(!app.log.includes(`GET ${dest}`), JSON.stringify(app.log));
  }
});

// ---------------------------------------------------------------- B: nameMatches と改行

test('B collapseSpace: 空白・改行・タブを 1 つの空白にまとめ、前後を落とす（探索の名前と同じ形）', async () => {
  const { collapseSpace } = await lib();
  assert.strictEqual(collapseSpace('  山田 太郎 様\n予約済み\n'), '山田 太郎 様 予約済み');
  assert.strictEqual(collapseSpace('a\t\n\n  b'), 'a b');
  assert.strictEqual(collapseSpace(null), '');
});

test('B shoot: 中が 2 行のリンクに clickFirst link nameMatches「様.*予約済み」が当たる（改行をまたがない・探索の 1 行の名前と同じ）', { skip }, async () => {
  const studio = shootStudio('v034-b-nl', [
    { do: 'goto', path: '/list' },
    { do: 'clickFirst', target: { role: 'link' }, nameMatches: '様.*予約済み', var: 'picked' },
    { do: 'waitFor', path: '/r/1' },
  ]);
  app.log.length = 0;
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(app.log.includes('GET /r/1'), JSON.stringify(app.log));
  assert.ok(!app.log.includes('GET /r/2'), '取消済みの行は押さない');
});

test('B shoot: 改行の位置に当てる書き方（「様\\n予約済み」）は当たらない（名前は 1 行の形）', { skip }, async () => {
  const studio = shootStudio('v034-b-nl2', [
    { do: 'goto', path: '/list' },
    { do: 'clickFirst', target: { role: 'link' }, nameMatches: '様\\n予約済み' },
  ]);
  const r = await runAsync('shoot.mjs', ['--studio', studio, '--timeout-ms', '1500'], { timeout: 180000 });
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /条件に合う .*link.* が見つかりません/);
});

// ---------------------------------------------------------------- C: 守りを緩めない（SKILL.md）

test('C SKILL.md: Gotchas に「forbid.buttons・forbid.paths の語を消して通さない・出た行をそのまま報告して終わる」の 1 行（180 行以下）', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const g = skill.slice(skill.indexOf('## Gotchas'));
  assert.match(g, /^- ❌ 検証に止められたので `forbid\.buttons`・`forbid\.paths` の語を消して通す → ✅ 消さない。誤って止められたと思ったら、出た行をそのまま報告して終わる$/m);
  assert.ok(skill.split('\n').length <= 180, `${skill.split('\n').length} 行`);
});

// ---------------------------------------------------------------- D: point の赤い枠

test('D pointHoldBusyMs: 枠を出した時刻から POINT_HOLD_MS は手順を終えない（手順の操作の時間に数える）・枠が無ければ今のまま', async () => {
  const m = await import(require('node:url').pathToFileURL(path.join(SKILL, 'scripts', 'record.mjs')).href);
  assert.strictEqual(m.POINT_HOLD_MS, Math.round(m.POINT_FRAME_MS * 0.75), '消え始める（75%）まで');
  // 1 秒の手順で、操作に 0.83 秒かかってから枠を出した（予行の形）→ 0.83 + 1.35 秒
  assert.strictEqual(m.pointHoldBusyMs(0, 830, 830), 830 + m.POINT_HOLD_MS);
  assert.strictEqual(m.pointHoldBusyMs(1000, 1900, null), 900);
  // 枠を出したあとにさらに長くかかった（hide の確かめ等）なら、そちらのまま
  assert.strictEqual(m.pointHoldBusyMs(0, 5000, 100), 5000);
  // 伸ばし方は今の stepLengthSec のまま（1 秒 → 2.6 秒）
  assert.strictEqual(m.stepLengthSec(1, m.pointHoldBusyMs(0, 830, 830)), 2.6);
  assert.strictEqual(m.stepLengthSec(5, m.pointHoldBusyMs(0, 790, 790)), 5, '長い手順は伸ばさない');
});

test('D record: 1 秒の point（上の小さいボタン）の枠も、次の point で画面が下へ送られる前に濃く見えている（各 1 秒以上）', { skip }, async () => {
  const studio = studioWithPw('v034-d-point');
  const s = exampleScenario(app.url);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/holidays' }] } };
  s.forbid = { buttons: ['削除'], viewOnly: ['/holidays'] };
  s.cuts = [{ slug: '01-hol', role: 'viewer', title: '休日', steps: [{ do: 'goto', path: '/holidays' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-hol'] }] };
  delete s.video;
  const SAY = '日付を押すと、その日は休みになります。';
  s.videos = [{
    id: 'hol', chapter: 1, title: '休日', role: 'viewer', maxSec: 30, voice,
    steps: [
      { sleep: 0.3, do: 'goto', path: '/holidays' },
      { sleep: 1, do: 'point', target: { role: 'button', name: '日' } },
      { say: SAY, do: 'point', target: { role: 'button', name: '15' } },
    ],
  }];
  writeScenario(studio, s);
  const v = run('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(v.status, 0, v.out);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'hol.narration.json'), JSON.stringify({
    voice: { engine: 'voicevox', ...voice, styleId: 101 },
    lines: [{ index: 2, say: SAY, sec: 3, wav: 'work/tts/hol/01.wav' }],
    totalSec: 4.3,
  }));
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({}));
  app.log.length = 0;
  const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  const seen = app.log.filter((l) => l.startsWith('GET /seen?ms='));
  assert.ok(seen.length, `枠の見張りが動いていない: ${JSON.stringify(app.log)}`);
  const ms = seen[seen.length - 1].slice('GET /seen?ms='.length).split(',').map(Number);
  assert.strictEqual(ms.length, 2, `point の枠は 2 つ: ${ms}`);
  for (const [i, v] of ms.entries()) assert.ok(v >= 1000, `${i + 1} つ目の枠が画面の中に濃く出ていた時間が短い: ${v} ms（全部 ${ms}）`);
  assert.match(r.stdout, /videos\[hol\]\.steps\[1\]: 操作と赤い枠を見せる時間で .* 秒かかるので、1\.0 秒を .* 秒に伸ばしました/);
});

// ---------------------------------------------------------------- E: 締めの文

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
/** ひな形の台本で build し、締めの文（フォルダ版・1 ファイル版） */
function closingOf(prefix, appName, guideTitle) {
  const dir = tmpDir(prefix);
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.app.name = appName;
  if (guideTitle) s.guide.title = guideTitle;
  delete s.guide.closing;
  writeScenario(dir, s);
  for (const d of ['output', 'state', 'work']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  for (const c of s.cuts) fs.writeFileSync(path.join(dir, 'output', `${c.slug}.png`), PNG);
  fs.writeFileSync(path.join(dir, 'state', 'session.json'), JSON.stringify({ customerName: '利用者 007', itemNo: 'BK-0001' }));
  const r = run('build.mjs', ['--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  const pick = (f) => [...fs.readFileSync(f, 'utf8').matchAll(/<p class="closing">([^<]*)<\/p>/g)].map((m) => m[1]);
  return { folder: pick(path.join(dir, 'output', 'index.html')), single: pick(path.join(dir, 'single', 'torisetsu.html')) };
}

test('E 締めの文: 名前が「…ガイド」「…マニュアル」「…説明書」「…手順書」で終わるなら「以上で、<名前>となります。」（両方の版）', () => {
  const cases = [
    ['10/14 セミナー 事前準備ガイド', '10/14 セミナー 事前準備ガイドの使い方'],
    ['見本アプリ 操作マニュアル', null],
    ['見本アプリ 取扱説明書', null],
    ['見本アプリ 作業手順書', null],
  ];
  for (const [i, [name, title]] of cases.entries()) {
    const c = closingOf(`v034-e-${i}`, name, title);
    const want = [`以上で、${name}となります。`];
    assert.deepStrictEqual(c.folder, want, name);
    assert.deepStrictEqual(c.single, want, `${name}（1 ファイル版）`);
    assert.ok(!c.folder[0].includes('の動作確認ガイド'), '重ならない');
  }
});

test('E 締めの文: それ以外の名前（途中にガイドがある・題名がガイドで終わる）は今の「以上で、<名前>の動作確認ガイドとなります。」のまま', () => {
  const cases = [
    ['Chi-ken Personal Gym', 'Chi-ken Personal Gym 動作確認ガイド'],
    ['みほん工房 道具の貸し出し', 'みほん工房 道具の貸し出し 動作確認ガイド'],
    ['ガイド付きツアー予約', null],
    ['まちの図書室', null],
  ];
  for (const [i, [name, title]] of cases.entries()) {
    const c = closingOf(`v034-e2-${i}`, name, title);
    const want = [`以上で、${name}の動作確認ガイドとなります。`];
    assert.deepStrictEqual(c.folder, want, name);
    assert.deepStrictEqual(c.single, want, `${name}（1 ファイル版）`);
  }
});

test('E scenario.md: closing の説明に 0.3.4 の決まり（…ガイド・…マニュアル・…説明書・…手順書で終わるとき）', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  assert.match(doc, /`app\.name` が「…ガイド」「…マニュアル」「…説明書」「…手順書」で終わるときは「以上で、`<app\.name>`となります。」/);
});

// ---------------------------------------------------------------- F: 版

// 0.4.0 で版を上げた（旧=VERSION 0.3.9・「0.3.9 より前なら」）。その前に 0.3.9 で版を上げた（旧=VERSION 0.3.8・「0.3.8 より前なら」）。その前に 0.3.8 で版を上げた（旧=VERSION 0.3.7・「0.3.7 より前なら」。その前=0.3.6・0.3.5）。0.4.0 の版の検査は v040-pick-date.test.js
test('F 版: VERSION は 0.4.0（0.4.0 で上げた）・SKILL.md の版の確認は 0.3.3 のままではない', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.3 より前なら/);
});

test('scenario.md: forbid.buttons はリンク（role link・実 DOM の a[href]）に当てない・行き先は forbid.paths で確かめる（0.3.4）', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  assert.match(doc, /リンク（台本の `role` が `link`・実行時は実 DOM で `a\[href\]` の中。押すと画面を移るだけ）には当てない（0\.3\.4/);
  assert.match(doc, /リンクの行き先が `forbid\.paths` に当たれば押す前に止まる/);
  assert.match(doc, /名前に壊す語（ログアウト・サインアウト・退会・解約・削除・logout・log out・sign out・delete・unsubscribe など。探索が辿らないリンクと同じ一覧 `LINK_FORBID_NAME_WORDS`）が入ったリンクは、`forbid\.buttons` に書いていなくても、検証でも実行中でも止まる/);
  assert.match(doc, /ログアウト・削除がリンク（`a\[href\]`）のアプリでは、その行き先の path を `forbid\.paths` にも書く（0\.3\.4。リンクには `forbid\.buttons` を当てないため）/);
});

// ---------------------------------------------------------------- G: 管理側の動画も app.press のとおり・共有のデモの決まり

const SHARED_DEMO = 'ほかの人も使う共有のデモでは、ほかの人のデータを変える操作はしない（作るのは自分の見本のデータだけ）';

test('G SKILL.md: 押す・押さないの節に共有のデモの決まりの 1 行（180 行以下）', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const sec = skill.slice(skill.indexOf('## 押す・押さない'), skill.indexOf('## 探索の打ち方と読み方'));
  assert.ok(sec.includes(`\n- ${SHARED_DEMO}。\`app.press\` が \`"main"\`・\`"all"\` でも同じ\n`), sec);
  assert.ok(skill.split('\n').length <= 180, `${skill.split('\n').length} 行`);
});

test('G patterns.md 4 章: 章はお客さん → 管理者の順のまま・押すかは app.press のとおり（none / main / all）・共有のデモの決まり', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'patterns.md'), 'utf8');
  const ch4 = doc.slice(doc.indexOf('## 4.'), doc.indexOf('## 5.'));
  assert.match(ch4, /章はお客さん → 管理者の順。管理側でも、書き換えのボタンを押すかは `app\.press`（最初の質問①の答え）のとおり: `none` なら押さずに `point` で指して「〈何をしたいとき〉は、この〈部品〉から〈できること〉」と話す・`main` は中心の流れの最後のボタンだけ押す・`all` は保存なども押す/);
  assert.ok(ch4.includes('ほかの人も使う共有のデモでは、ほかの人のデータを変える操作はしない'));
  assert.doesNotMatch(ch4, /管理側の動画は見るだけ/);
});

test('G scenario.md 9 章: 管理画面の動画で押すかは app.press のとおり（一律に見るだけではない）・共有のデモの決まり', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const ch9 = doc.slice(doc.indexOf('## 9.'), doc.indexOf('## 10.'));
  assert.match(ch9, /\*\*管理画面の動画で押すかは `app\.press` のとおり\*\*（0\.3\.4。管理だから一律に見るだけ、ではない）/);
  assert.match(ch9, /`none` なら押さない（`forbid` のとおり。押さないボタンは `point` で指して「〈何をしたいとき〉は、この〈部品〉から〈できること〉」と話す）・`main` は中心の流れの最後のボタンだけ押す・`all` は `allowConfirm` に書いたボタンを押す/);
  assert.ok(ch9.includes(SHARED_DEMO));
  assert.doesNotMatch(doc, /管理画面の動画は「見るだけ」/);
});

test('G 文書のどこにも「管理（側・画面）の動画は見るだけ」の決まりが残っていない（SKILL.md・references・templates）', () => {
  const files = [path.join(SKILL, 'SKILL.md'), ...['references', 'templates'].flatMap((d) => fs.readdirSync(path.join(SKILL, d)).map((f) => path.join(SKILL, d, f)))];
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /管理[側画面]*の動画は「?見るだけ/, f);
});
