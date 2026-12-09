#!/usr/bin/env node
/**
 * 0.3.3 のテスト: 押した先の中身を動画に写す（record が押した後の waitFor・waitText の対象を画面に入れる／対象の無いまま話すと
 * validate が「注意:」）・ほかのカットや動画がそのページで押すなら viewOnly を勧めない・人の名前のデモのログインのボタンの
 * 次の一手・SKILL.md の決まり（声の無い間は報告だけ）・版 0.3.3。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v033.test.js
 *   TORISETSU_PW_ROOT が無いと record のテストは skip。検証と文書の検査は常に動く。相手は 127.0.0.1 に立てたこのファイルのページだけ。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { LIB_URL, PW_SKIP, SKILL, FIXTURES, tmpDir, studioWithPw, exampleScenario, writeScenario, readJson, run } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const lib = () => import(LIB_URL);
const BASE = 'http://127.0.0.1:3000/';
const voice = { character: 'テスト太郎', style: 'ノーマル' };
const EXAMPLE = path.join(SKILL, 'templates', 'scenario.example.json');
const GYM = path.join(FIXTURES, 'gym.scenario.json');

/** 章ごとの動画 1 本（役 customer）の台本（ひな形から） */
function videoScenario(steps) {
  const s = exampleScenario(BASE);
  delete s.video;
  s.videos = [{ id: 'list', chapter: 1, title: '一覧の流れ', role: 'customer', maxSec: 30, voice, steps }];
  return s;
}
const MSG = (id, n) => `動画 ${id} の steps[${n}] の click の後に、押して出てくる中身を point か waitFor で示してください`;
const revealWarns = (ws) => ws.filter((w) => /押して出てくる中身/.test(w.message));

// ---------------------------------------------------------------- A: 押した後に中身を示さないまま話す（validate の注意）

test('A videoWarnings: 押した後に対象の無い手順のまま話すと「動画 <id> の steps[N] の click の後に、押して出てくる中身を point か waitFor で示してください」', async () => {
  const { videoWarnings, validateScenario } = await lib();
  const row = { role: 'link', name: 'やさしい料理の本' };
  const cases = [
    // 予行で出た形: 行を押して（声あり）、sleep を挟み、次の操作へ進む（押した中身を示さないまま話していた）
    ['声つきで押し、sleep の後に次の操作', [
      { sleep: 0.3, do: 'goto', path: '/items' },
      { say: '本を選ぶと、上に内容が出ます。', do: 'click', target: row },
      { sleep: 1.0 },
      { say: '次の画面へ移ります。', do: 'click', target: { role: 'link', name: '本の一覧へ' } },
    ], 1],
    // 押した後に、操作の無い声だけの手順が続く
    ['押した後に声だけの手順', [
      { sleep: 0.3, do: 'goto', path: '/items' },
      { sleep: 1.0, do: 'click', target: row },
      { say: '内容を確かめます。' },
    ], 1],
    // sleep を挟んでから声だけの手順
    ['押した後に sleep・声だけ', [
      { sleep: 0.3, do: 'goto', path: '/items' },
      { sleep: 1.0, do: 'clickFirst', target: { role: 'link' } },
      { sleep: 0.5, do: 'sleep', sec: 0.5 },
      { say: '内容が出ました。' },
    ], 1],
    // 声つきで押して、sleep を挟んで別の画面へ（sleep のあいだ、押した中身を見せたまま話している）
    ['声つきで押し、sleep の後に goto', [
      { sleep: 0.3, do: 'goto', path: '/items' },
      { say: '本を選ぶと、上に内容が出ます。', do: 'click', target: row },
      { sleep: 1.0 },
      { say: '一覧へ戻ります。', do: 'goto', path: '/items' },
    ], 1],
    // 声つきで押して、sleep で動画が終わる
    ['声つきで押し、sleep で終わる', [
      { sleep: 0.3, do: 'goto', path: '/items' },
      { say: '本を選ぶと、上に内容が出ます。', do: 'click', target: row },
      { sleep: 1.0 },
    ], 1],
  ];
  for (const [name, steps, n] of cases) {
    const s = videoScenario(steps);
    assert.deepStrictEqual(validateScenario(s), [], `${name}: 台本は通る（注意だけ）`);
    const w = revealWarns(videoWarnings(s));
    assert.deepStrictEqual(w.map((x) => [x.where, x.message]), [[`videos[list].steps[${n}]`, MSG('list', n)]], name);
  }
});

test('A videoWarnings: 押した後に point・waitFor（target / path）・waitText・goto・fill・scrollTo が来る・すぐ次の操作・ログインのボタン・声が無いなら出さない', async () => {
  const { videoWarnings } = await lib();
  const row = { role: 'link', name: 'やさしい料理の本' };
  const head = [{ sleep: 0.3, do: 'goto', path: '/items' }];
  const okCases = [
    ['point', [{ sleep: 1.0, do: 'click', target: row }, { say: '内容です。', do: 'point', target: { role: 'heading', name: '本の内容' } }]],
    ['waitFor target', [{ say: '本を選びます。', do: 'click', target: row }, { sleep: 0.5 }, { say: '内容です。', do: 'waitFor', target: { role: 'heading', name: '本の内容' } }]],
    ['waitFor path', [{ sleep: 1.0, do: 'click', target: row }, { say: '内容です。', do: 'waitFor', path: '/items/' }]],
    ['waitText', [{ sleep: 1.0, do: 'click', target: row }, { say: '内容です。', do: 'waitText', text: '本の内容' }]],
    ['goto（すぐ次）', [{ say: '本を選びます。', do: 'click', target: row }, { say: '一覧へ戻ります。', do: 'goto', path: '/items' }]],
    ['声の無い押す手順の後に sleep と goto', [{ sleep: 1.0, do: 'click', target: row }, { sleep: 0.5 }, { say: '一覧へ戻ります。', do: 'goto', path: '/items' }]],
    ['fill', [{ sleep: 1.0, do: 'click', target: row }, { say: 'メモを入れます。', do: 'fill', target: { label: 'メモ' }, value: '見本' }]],
    ['scrollTo', [{ sleep: 1.0, do: 'click', target: row }, { say: '内容です。', do: 'scrollTo', target: { role: 'heading', name: '本の内容' } }]],
    ['すぐ次の操作（その声はその操作の説明）', [{ say: '一覧を開きます。', do: 'click', target: { role: 'link', name: '本の一覧へ' } }, { say: '本を選びます。', do: 'click', target: row }, { say: '内容です。', do: 'point', target: { role: 'heading', name: '本の内容' } }]],
    ['声の無い押す手順と sleep だけ', [{ sleep: 1.0, do: 'click', target: row }, { sleep: 1.0 }]],
    ['最後の手順が押す', [{ say: '本を選ぶと内容が出ます。', do: 'click', target: row }]],
    ['ログインのボタン（台本の役の login で押す名前・「ログイン」の入った名前）', [{ say: '入ります。', do: 'click', target: { role: 'button', name: '利用者としてログイン' } }, { sleep: 1.0 }, { say: '一覧です。' }]],
  ];
  for (const [name, steps] of okCases) {
    assert.deepStrictEqual(revealWarns(videoWarnings(videoScenario([...head, ...steps]))), [], name);
  }
  // 人の名前のデモのログインのボタンも、台本の役の login に書いてあれば見ない
  const s = videoScenario([...head, { say: '入ります。', do: 'click', target: { role: 'button', name: '利用者 見本花子' } }, { sleep: 1.0 }, { say: '一覧です。' }]);
  s.roles.customer.login[1] = { do: 'click', target: { role: 'button', name: '利用者 見本花子' } };
  assert.deepStrictEqual(revealWarns(videoWarnings(s)), []);
});

test('A: ひな形（scenario.example.json）と gym の台本はこの注意を出さない（ひな形を写した台本が注意を受けない）', async () => {
  const { videoWarnings, loadScenario } = await lib();
  for (const f of [EXAMPLE, GYM]) assert.deepStrictEqual(revealWarns(videoWarnings(loadScenario(f))), [], f);
});

test('A lib.mjs validate: 「注意: videos[<id>].steps[N]: 動画 <id> の steps[N] の click の後に…」の行で終了コード 0・1 本の video は video.steps[N] と slug', () => {
  const dir = tmpDir('v033-reveal');
  writeScenario(
    dir,
    videoScenario([
      { sleep: 0.3, do: 'goto', path: '/items' },
      { say: '本の一覧を開きます。', do: 'click', target: { role: 'link', name: '本の一覧へ' } },
      { say: '本を選ぶと、上に内容が出ます。', do: 'click', target: { text: 'やさしい料理の本', first: true } },
      { sleep: 1.0 },
      { say: '次の画面へ移ります。', do: 'click', target: { role: 'link', name: '本の一覧へ' } },
    ]),
  );
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  const lines = r.stdout.split('\n').filter((l) => /押して出てくる中身/.test(l));
  assert.deepStrictEqual(lines, [`注意: videos[list].steps[2]: ${MSG('list', 2)}`], r.stdout);

  const one = tmpDir('v033-reveal-one');
  const s = exampleScenario(BASE);
  s.video.steps.push({ say: 'もう一度選びます。', do: 'click', target: { role: 'link', name: '本の一覧へ' } }, { say: '内容を確かめます。' });
  writeScenario(one, s);
  const r2 = run('lib.mjs', ['validate', '--studio', one]);
  assert.strictEqual(r2.status, 0, r2.out);
  const n = s.video.steps.length - 2;
  assert.match(r2.stdout, new RegExp(`^注意: video\\.steps\\[${n}\\]: 動画 reserve の steps\\[${n}\\] の click の後に、押して出てくる中身を point か waitFor で示してください$`, 'm'));
});

// ---------------------------------------------------------------- A: record が押した後の waitFor・waitText の対象を画面に入れる

/**
 * /list … 上に固定の帯（高さ 56px）、その下に詳細の欄（見出し「申請の詳細」）、さらに下に 40 行の一覧（行は 90px）。
 * 行を押すと、ページは移らずに上の詳細の欄に中身が出る。詳細の見出し・中身の文字が画面に入った時刻に、その位置を GET で知らせる
 * （画面に入ったかを、アプリの側から確かめる。GET 以外は書き込みに数えられるので使わない）
 */
function startListApp() {
  const log = [];
  const html = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>一覧</title>
<style>body{margin:0;font:16px sans-serif}header{position:fixed;top:0;left:0;right:0;height:56px;background:#234;color:#fff;z-index:5}
main{padding-top:56px}#detail{padding:16px 24px;min-height:120px;border-bottom:1px solid #ccc}#body{display:none}
li{height:90px;line-height:90px;padding:0 24px;border-bottom:1px solid #eee;cursor:pointer;list-style:none}</style></head>
<body><header>見本の一覧アプリ</header><main>
<section id="detail"><h2 id="dh">申請の詳細</h2><p id="body">選んだ項目: <span id="picked"></span></p></section>
<ul style="margin:0;padding:0">${Array.from({ length: 40 }, (_, i) => `<li data-n="${i + 1}">項目 ${String(i + 1).padStart(2, '0')}</li>`).join('')}</ul>
</main>
<script>
let picked = false;
document.querySelectorAll('li').forEach((li) => li.addEventListener('click', () => {
  document.getElementById('picked').textContent = '項目 ' + li.dataset.n + ' の中身';
  document.getElementById('body').style.display = 'block';
  picked = true;
}));
const report = (kind) => new IntersectionObserver((es) => {
  for (const e of es) if (e.isIntersecting && picked) {
    const top = Math.round(document.getElementById(kind === 'h' ? 'dh' : 'body').getBoundingClientRect().top);
    fetch('/seen?kind=' + kind + '&top=' + top);
  }
});
report('h').observe(document.getElementById('dh'));
report('t').observe(document.getElementById('body'));
</script></body></html>`;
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
    if (u.pathname === '/list') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(html);
    }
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
  app = await startListApp();
});
test.after(async () => {
  if (app) await app.close();
});

/** 一覧の下の行（項目 40）を押してから、steps の後半（waitFor・waitText）で中身を示す動画を録る */
async function recordList(prefix, tail) {
  const studio = studioWithPw(prefix);
  const s = exampleScenario(app.url);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/list' }] } };
  s.forbid = { buttons: ['削除'], paths: ['/settings'] };
  s.cuts = [{ slug: '01-list', role: 'viewer', title: '一覧', steps: [{ do: 'goto', path: '/list' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-list'] }] };
  delete s.video;
  const SAY1 = '下の行を選びます。';
  const SAY2 = '上に、選んだ項目の中身が出ます。';
  s.videos = [
    {
      id: 'list',
      chapter: 1,
      title: '一覧の流れ',
      role: 'viewer',
      maxSec: 30,
      voice,
      steps: [{ sleep: 0.3, do: 'goto', path: '/list' }, { say: SAY1, do: 'click', target: { text: '項目 40' } }, { sleep: 0.5 }, { say: SAY2, ...tail }],
    },
  ];
  writeScenario(studio, s);
  const v = run('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(v.status, 0, v.out);
  assert.doesNotMatch(v.stdout, /押して出てくる中身/);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(
    path.join(work, 'list.narration.json'),
    JSON.stringify({
      voice: { engine: 'voicevox', ...voice, styleId: 101 },
      lines: [
        { index: 1, say: SAY1, sec: 1.5, wav: 'work/tts/list/01.wav' },
        { index: 3, say: SAY2, sec: 1.8, wav: 'work/tts/list/02.wav' },
      ],
      totalSec: 4.1,
    }),
  );
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({}));
  app.log.length = 0;
  const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.statSync(path.join(work, 'list.webm')).size > 1000, '録画がある');
  return { r, seen: app.log.filter((l) => l.startsWith('GET /seen')) };
}

test('A record: 一覧の下の行を押した後の waitFor（見出し）は、上に出た中身を画面に入れる（見出しは上に寄せ、固定の帯の下に出す）', { skip }, async () => {
  const { r, seen } = await recordList('v033-rec-h', { do: 'waitFor', target: { role: 'heading', name: '申請の詳細' } });
  const h = seen.find((l) => l.includes('kind=h'));
  assert.ok(h, `見出しが画面に入っていない: ${JSON.stringify(app.log)}`);
  const top = Number(/top=(-?\d+)/.exec(h)[1]);
  assert.ok(top >= 56 && top < 200, `見出しは固定の帯（56px）の下・画面の上のほう: top=${top}`);
  assert.match(r.stdout, /^確定はこの回では押していません（データは作っていません）$/m);
});

test('A record: 押した後の waitText も、中身の文字を画面に入れる（見出しでないものは画面の中へ）', { skip }, async () => {
  const { seen } = await recordList('v033-rec-t', { do: 'waitText', text: '項目 40 の中身' });
  const t = seen.find((l) => l.includes('kind=t'));
  assert.ok(t, `中身の文字が画面に入っていない: ${JSON.stringify(app.log)}`);
  const top = Number(/top=(-?\d+)/.exec(t)[1]);
  assert.ok(top >= 56 && top < 800, `画面の中: top=${top}`);
});

// ---------------------------------------------------------------- B: viewOnly の勧めと、そのページで押すカット・動画

/** 作業フォルダに探索の結果（summary.json）を置く */
function withExplore(dir, folder, pages) {
  const d = path.join(dir, 'work', 'explore', folder);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'summary.json'), JSON.stringify({ pages }));
}
const voWarns = (ws) => ws.filter((x) => /viewOnly/.test(x.message));

test('B scenarioWarnings: ほかのカットや動画がそのページで押す（行・タブ・リンク）なら viewOnly を勧めない（何も出さない）・押さなければ勧める', async () => {
  const { scenarioWarnings, exploreScreens } = await lib();
  const dir = tmpDir('v033-vo');
  withExplore(dir, 'staff', [
    { path: '/staff', links: [{ name: 'スタッフ画面' }], buttons: [{ name: 'メモを保存' }, { name: '履歴' }], controls: [], headings: ['スタッフ画面'], fields: [{ type: 'textarea' }] },
    { path: '/staff/orders/:id', links: [], buttons: [{ name: '更新する' }], controls: [], headings: ['注文の詳細'], fields: [{ type: 'text' }] },
  ]);
  const screens = exploreScreens(dir);
  /** /staff を見るだけのカット（ひな形の 03-staff を、押さない形に） */
  const base = () => {
    const s = exampleScenario(BASE);
    s.cuts[2].steps = [{ do: 'goto', path: '/staff' }];
    s.cuts[2].marks = [{ target: { role: 'heading', name: 'スタッフ画面' }, label: 'a' }];
    return s;
  };
  // 押すカット・動画が無ければ勧める（0.3.1 のまま）
  const w0 = voWarns(scenarioWarnings(base(), { exploreScreens: screens }));
  assert.strictEqual(w0.length, 1, JSON.stringify(w0));
  assert.match(w0[0].message, /forbid\.viewOnly に「\/staff」を足してください/);

  // ほかのカットが同じページで押す（タブ）
  const cut = base();
  cut.cuts.push({ slug: '04-staff-tab', role: 'staff', title: '履歴', steps: [{ do: 'goto', path: '/staff' }, { do: 'click', target: { role: 'tab', name: '履歴' } }, { do: 'waitFor', target: { role: 'heading', name: '履歴' } }] });
  assert.deepStrictEqual(voWarns(scenarioWarnings(cut, { exploreScreens: screens })), [], 'ほかのカットが押す');

  // 動画が同じページで押す（行）
  const vid = base();
  vid.video.steps = [{ sleep: 0.3, do: 'goto', path: '/staff' }, { say: '行を選びます。', do: 'click', target: { text: '注文 1', first: true } }, { say: '中身です。', do: 'point', target: { role: 'heading', name: 'スタッフ画面' } }];
  assert.deepStrictEqual(voWarns(scenarioWarnings(vid, { exploreScreens: screens })), [], '動画が押す');

  // 動画がメニューのリンク（名前が探索のその画面の見出しと同じ）で入ってから押す
  const viaLink = base();
  viaLink.videos = [{ id: 'staff', chapter: 2, title: 'スタッフ', role: 'staff', maxSec: 30, voice, steps: [{ sleep: 0.3, do: 'goto', path: '/items' }, { say: 'スタッフ画面を開きます。', do: 'click', target: { role: 'link', name: 'スタッフ画面' } }, { say: '行を選びます。', do: 'click', target: { text: '注文 1', first: true } }] }];
  delete viaLink.video;
  assert.deepStrictEqual(voWarns(scenarioWarnings(viaLink, { exploreScreens: screens })), [], 'リンクで入ってから押す');

  // 別のページで押すだけなら勧める（押す場所が違う）
  const other = base();
  other.cuts.push({ slug: '04-items', role: 'customer', title: '一覧', steps: [{ do: 'goto', path: '/items' }, { do: 'click', target: { role: 'link', name: 'やさしい料理の本' } }, { do: 'waitFor', path: '/items/' }] });
  assert.strictEqual(voWarns(scenarioWarnings(other, { exploreScreens: screens })).length, 1, '別のページで押す');

  // :id のある画面: 勧める形（/staff/orders/）の下のページで押すなら勧めない
  const byId = exampleScenario(BASE);
  byId.cuts[2].steps = [{ do: 'goto', path: '/staff/orders/8f3a' }];
  byId.cuts[2].marks = [{ target: { role: 'heading', name: '注文の詳細' }, label: 'a' }];
  const w1 = voWarns(scenarioWarnings(byId, { exploreScreens: screens }));
  assert.strictEqual(w1.length, 1, JSON.stringify(w1));
  assert.match(w1[0].message, /「\/staff\/orders\/」を足してください/);
  byId.cuts.push({ slug: '04-order', role: 'staff', title: '別の注文', steps: [{ do: 'goto', path: '/staff/orders/77aa' }, { do: 'click', target: { role: 'tab', name: '明細' } }, { do: 'waitFor', target: { role: 'heading', name: '明細' } }] });
  assert.deepStrictEqual(voWarns(scenarioWarnings(byId, { exploreScreens: screens })), [], ':id の下のページで押す');
});

test('B lib.mjs validate: ほかのカットが押すページには viewOnly の注意の行を出さない（終了コード 0）', () => {
  const dir = tmpDir('v033-vo-cli');
  withExplore(dir, 'staff', [{ path: '/staff', links: [], buttons: [{ name: 'メモを保存' }, { name: '履歴' }], controls: [], headings: ['スタッフ画面'], fields: [{ type: 'textarea' }] }]);
  const s = exampleScenario(BASE);
  s.cuts[2].steps = [{ do: 'goto', path: '/staff' }];
  s.cuts[2].marks = [{ target: { role: 'heading', name: 'スタッフ画面' }, label: 'a' }];
  writeScenario(dir, s);
  const r0 = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r0.status, 0, r0.out);
  assert.match(r0.stdout, /^注意: cuts\[03-staff\]\.steps\[0\]: .*forbid\.viewOnly に「\/staff」を足してください/m);
  s.cuts.push({ slug: '04-staff-tab', role: 'staff', title: '履歴', steps: [{ do: 'goto', path: '/staff' }, { do: 'click', target: { role: 'tab', name: '履歴' } }, { do: 'waitFor', target: { role: 'heading', name: '履歴' } }] });
  s.guide.chapters[1].cuts.push('04-staff-tab');
  writeScenario(dir, s);
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  assert.doesNotMatch(r.stdout, /viewOnly/);
});

// ---------------------------------------------------------------- C: 人の名前のデモのログインのボタン

test('C explore: --login-button「従業員 見本太郎」は止めたまま（終了コード 1・ブラウザなし）、次の一手（台本の役の login に書いて --role で探索）の行を出す', () => {
  const studio = tmpDir('v033-login-button');
  const r = run('explore.mjs', ['--studio', studio, '--url', 'http://127.0.0.1:9/', '--login-path', '/', '--login-button', '従業員 見本太郎', '--as', 'employee']);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stderr, /^--login-button「従業員 見本太郎」は押せません。押せるのは名前に「ログイン」「login」「sign in」が入ったボタンだけです$/m);
  assert.match(
    r.stderr,
    /^次にすること: デモのログインのボタンの名前に『ログイン』が無いときは、台本の役の login にそのボタンを押す手順を書き、validate を通してから `explore\.mjs --role <役>` で探索してください$/m,
  );
  assert.ok(!fs.existsSync(path.join(studio, 'work')), '何も開いていない');
});

test('C 台本の役の login に人の名前のデモのログインのボタンを書いた台本は validate を通る（--role で探索できる形）', async () => {
  const { validateScenario } = await lib();
  const s = exampleScenario(BASE);
  s.roles.customer.login[1] = { do: 'click', target: { role: 'button', name: '利用者 見本花子' } };
  assert.deepStrictEqual(validateScenario(s), []);
});

// ---------------------------------------------------------------- C・D・E: SKILL.md の決まりと版

test('C・D SKILL.md: 探索の節に「ログイン」の無いデモのログインのボタンの入り方・声の無い間は報告だけで録り直さない（180 行以下のまま）', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  const explore = skill.slice(skill.indexOf('## 探索の打ち方と読み方'), skill.indexOf('## 足す'));
  assert.match(explore, /名前に「ログイン」が無いデモのログインのボタン（人の名前など）は、台本の役の login にそのボタンを押す手順を書き、validate を通して `--role` と役の名前で探索する/);
  const report = skill.slice(skill.indexOf('**STEP 6 報告**'), skill.indexOf('## 押す・押さない'));
  assert.match(report, /声の無い間が 3 秒を超えていても報告に写すだけで、録り直さない/);
  assert.ok(skill.split('\n').length <= 180, `${skill.split('\n').length} 行`);
});

// 0.4.0 で版を上げた（旧=VERSION 0.3.9・「0.3.9 より前なら」）。その前に 0.3.9 で版を上げた（旧=VERSION 0.3.8・「0.3.8 より前なら」）。その前に 0.3.8 で版を上げた（旧=VERSION 0.3.7・「0.3.7 より前なら」。その前=0.3.6・0.3.5・0.3.4）。0.4.0 の版の検査は v040-pick-date.test.js
test('E 版: VERSION は 0.4.0（0.4.0 で上げた）・SKILL.md の版の確認は 0.3.2 のままではない', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.2 より前なら/);
});

test('scenario.md: 9 章に「押して出てくる中身は point か waitFor で示す」・viewOnly の勧めはそのページで押すカット・動画があれば出さない', () => {
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const ch9 = doc.slice(doc.indexOf('## 9.'), doc.indexOf('## 10.'));
  assert.match(ch9, /押して出てくる中身は `point` か `waitFor` で示す/);
  assert.match(ch9, /動画 <id> の steps\[N\] の click の後に、押して出てくる中身を point か waitFor で示してください/);
  assert.match(doc, /そのページでほかのカットや動画が `click`・`clickFirst`・`fill`（一覧の行・リンク・タブなど）をするときは勧めない/);
});
