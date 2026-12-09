#!/usr/bin/env node
/**
 * 0.3.9 のテスト: ページのセキュリティ設定（CSP の style-src 'self'）があるアプリでも撮れるようにした件。
 *   - lib の newPlainContext・openRole は bypassCSP: true（撮影用のブラウザの中だけ CSP を外す）
 *   - shoot は撮る直前に、hide の <style> が本当に効いているか（sheet と規則・当たる要素が見えない）を確かめ、
 *     効いていなければ撮らずに止める（record のカーテンの確認と同じ考え方）
 *   - record のカーテンが入らないときの案内文は「何が起きたか・何をすればよいか」
 *   - SKILL.md に安全の考え（CSP を外すのは撮影用のブラウザの中だけ・本当の守りは練習・デモ用だけの決まり・許可ホストは補助）
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v039.test.js
 *   TORISETSU_PW_ROOT が無いとブラウザを使うテストは skip。ソースと文書の検査は常に動く。
 *   相手は 127.0.0.1 に立てたこのファイルのページだけ（CSP の見出しを返す・inline の script は使わない静的な HTML）。
 *   許可されていないホストで止まることの検査は explore.test.js（--url のホストが練習用の一覧に無い → 終了コード 1）にあり、そのまま残す。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createRequire } = require('node:module');
const { LIB_URL, PW_ROOT, PW_SKIP, SKILL, SCRIPTS, tmpDir, studioWithPw, exampleScenario, writeScenario, run } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const skip = PW_SKIP;
const lib = () => import(LIB_URL);
const voice = { character: 'テスト太郎', style: 'ノーマル' };
const CSP = "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'";

// 見出しの CSP で、hide の <style>（inline）とカーテンの <style> が止められるページ。見た目は外の app.css だけで決める
// （style 属性も CSP に止められるので使わない）。青い枠 .mine（x 0〜200・y 40〜100）は台本の hide で隠す
const PAGE = (title) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="/app.css"></head>
<body><h1>${title}</h1><a class="mine" href="/detail">見本のリンク</a><a class="key" href="/enter?token=abc">合鍵のリンク</a><p class="t">下の文</p></body></html>`;
const CSS = `html, body { margin: 0; background: #fff; }
h1 { position: absolute; left: 260px; top: 0; margin: 0; font-size: 16px; }
a.mine { position: absolute; left: 0; top: 40px; width: 200px; height: 60px; display: block; background: #00f; color: #00f; }
a.key { position: absolute; left: 0; top: 160px; width: 200px; height: 60px; display: block; background: #0a0; color: #0a0; }
p.t { position: absolute; left: 0; top: 300px; margin: 0; }
`;
// アプリの側が hide の要素を強く「見える」に指定する（詳細度が hide の規則より高い !important）
const OVERRIDE_CSS = `${CSS}html body a.mine { visibility: visible !important; }\n`;

function startCspApp() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/app.css' || u.pathname === '/override.css') {
      res.writeHead(200, { 'content-type': 'text/css; charset=utf-8' });
      return res.end(u.pathname === '/app.css' ? CSS : OVERRIDE_CSS);
    }
    if (u.pathname === '/csp' || u.pathname === '/override') {
      const html = u.pathname === '/csp' ? PAGE('CSP のある画面') : PAGE('CSP のある画面').replace('/app.css', '/override.css');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP });
      return res.end(html);
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

let app;
let browser;
test.before(async () => {
  if (skip) return;
  app = await startCspApp();
  const { chromium } = createRequire(path.join(path.resolve(PW_ROOT), 'package.json'))('playwright');
  browser = await chromium.launch();
});
test.after(async () => {
  if (browser) await browser.close();
  if (app) await app.close();
});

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
const WHITE = [255, 255, 255];
const BLUE = [0, 0, 255];

/** CSP のある画面を 1 枚撮る台本の作業フォルダ（役 viewer はログインせず、その画面を開くだけ） */
function cspStudio(prefix, pathname, hide = [{ css: 'a.mine', _note: 'テストの青い枠' }]) {
  const studio = studioWithPw(prefix);
  const s = exampleScenario(app.url);
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: pathname }] } };
  s.forbid = { buttons: ['削除'], paths: ['/settings'] };
  s.hide = hide;
  s.cuts = [{ slug: '01-csp', role: 'viewer', title: 'CSP のある画面', steps: [{ do: 'goto', path: pathname }, { do: 'waitText', text: '下の文' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-csp'] }] };
  delete s.video;
  delete s.videos;
  writeScenario(studio, s);
  return studio;
}
/** 台本の画面の倍率（画像のピクセル＝CSS px × 倍率） */
async function scaleOf(studio) {
  const { loadScenario } = await lib();
  const s = loadScenario(path.join(studio, 'scenario.json'));
  return s.viewports[s.roles.viewer.viewport].scale ?? 1;
}
const shoot = (studio, opts = {}) => runAsync('shoot.mjs', ['--studio', studio], { timeout: 180000, ...opts });
const shotFile = (studio) => path.join(studio, 'output', '01-csp.png');

/** スキルを一時フォルダへ写し、lib.mjs の bypassCSP: true を全部 false にした変異版（道具の scripts のフォルダを返す） */
function noBypassSkill() {
  const dir = path.join(tmpDir('v039-mutant'), 'torisetsu');
  fs.cpSync(SKILL, dir, { recursive: true });
  const f = path.join(dir, 'scripts', 'lib.mjs');
  const src = fs.readFileSync(f, 'utf8');
  assert.strictEqual(src.split('bypassCSP: true').length, 3, 'lib.mjs に bypassCSP: true がちょうど 2 か所（newPlainContext と openRole）あるはず');
  fs.writeFileSync(f, src.split('bypassCSP: true').join('bypassCSP: false'));
  return path.join(dir, 'scripts');
}

// ---------------------------------------------------------------- A: 静止画（shoot）の hide

test('A shoot: CSP（style-src \'self\'）のある画面でも hide が効く（青い枠の位置が背景の白・合鍵のリンクも白）・終了コード 0', { skip }, async () => {
  const studio = cspStudio('v039-shoot', '/csp');
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const k = await scaleOf(studio);
  const [mine, key] = await pixels(shotFile(studio), [[100 * k, 70 * k], [100 * k, 190 * k]]);
  assert.ok(near(mine, WHITE, 8), `CSP の画面で、隠したはずの青い枠が写っています: ${mine}`);
  assert.ok(near(key, WHITE, 8), `CSP の画面で、既定で隠す合鍵のリンク（token=）が写っています: ${key}`);
});

test('A shoot 対照: 同じ CSP の画面で台本の hide を空にすると青く写る（テストが本当に見分けられること）', { skip }, async () => {
  const studio = cspStudio('v039-shoot-nohide', '/csp', []);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  const k = await scaleOf(studio);
  const [mine] = await pixels(shotFile(studio), [[100 * k, 70 * k]]);
  assert.ok(near(mine, BLUE, 24), `hide が無いのに青くない: ${mine}`);
});

test('A shoot: hide の <style> が CSP に止められた（bypassCSP を外した変異版）→ 撮らずに終了コード 3・「このページに入りませんでした」・画像を出さない', { skip }, async () => {
  const studio = cspStudio('v039-shoot-mutant', '/csp');
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, `変異の前（本物）は撮れる: ${r.out}`);
  fs.rmSync(path.join(studio, 'output'), { recursive: true, force: true });
  const r2 = await runAsync(path.join(noBypassSkill(), 'shoot.mjs'), ['--studio', studio], { timeout: 180000 });
  assert.strictEqual(r2.status, 3, r2.out);
  assert.match(r2.stderr, /写さない要素（hide）を隠す設定が、このページに入りませんでした/);
  assert.match(r2.stderr, /スキルの版が 0\.3\.9 より前なら、新しいスキルを入れ直してから/);
  assert.ok(!fs.existsSync(shotFile(studio)), 'hide が効いていないのに画像を出しています');
});

test('A shoot: アプリの側が hide の要素を強く「見える」に指定している → 撮らずに終了コード 3・「見えたまま」・画像を出さない', { skip }, async () => {
  const studio = cspStudio('v039-shoot-override', '/override');
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /写さない要素（hide）が 1 件、アプリ側の指定で見えたままです/);
  assert.match(r.stderr, /台本の cuts からこのカットを外して/);
  assert.ok(!fs.existsSync(shotFile(studio)), '見えたままなのに画像を出しています');
});

// ---------------------------------------------------------------- B: 動画（record）のカーテン

/** CSP のある画面を録る（声はこのテストで書いた narration.json の秒だけ。wav は使わない） */
async function recordCsp(prefix, scriptsDir) {
  const studio = cspStudio(prefix, '/csp');
  const s = JSON.parse(fs.readFileSync(path.join(studio, 'scenario.json'), 'utf8'));
  const SAY1 = '画面を開きます。';
  const SAY2 = '下の文を見ます。';
  s.videos = [
    {
      id: 'csp',
      chapter: 1,
      title: 'CSP のある画面',
      role: 'viewer',
      maxSec: 30,
      voice,
      steps: [{ say: SAY1, do: 'goto', path: '/csp' }, { say: SAY2, do: 'point', target: { text: '下の文' } }],
    },
  ];
  writeScenario(studio, s);
  const v = run('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(v.status, 0, v.out);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(
    path.join(work, 'csp.narration.json'),
    JSON.stringify({
      voice: { engine: 'voicevox', ...voice, styleId: 101 },
      lines: [
        { index: 0, say: SAY1, sec: 1.2, wav: 'work/tts/csp/01.wav' },
        { index: 1, say: SAY2, sec: 1.2, wav: 'work/tts/csp/02.wav' },
      ],
      totalSec: 2.4,
    }),
  );
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({}));
  const r = await runAsync(path.join(scriptsDir ?? SCRIPTS, 'record.mjs'), ['--studio', studio], { timeout: 180000 });
  return { r, studio, work };
}

test('B record: CSP（style-src \'self\'）のある画面でもカーテンと hide が入る → 終了コード 0・録画がある', { skip }, async () => {
  const { r, work } = await recordCsp('v039-rec');
  assert.strictEqual(r.status, 0, r.out);
  assert.doesNotMatch(r.out, /カーテンが張られていません/);
  assert.ok(fs.statSync(path.join(work, 'csp.webm')).size > 1000, '録画がある');
});

test('B record: bypassCSP を外した変異版 → カーテンが入らず終了コード 3・案内文は何が起きたか（幕が入らない）と何をするか（版・入れ直し・動画つきを外す）', { skip }, async () => {
  const { r, work } = await recordCsp('v039-rec-mutant', noBypassSkill());
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /カーテンが張られていません/);
  assert.match(r.stderr, /録画の初めに画面を覆う幕（カーテン）が、このページに入りませんでした/);
  assert.match(r.stderr, /スキルの版が 0\.3\.9 より前なら、新しいスキルを入れ直してから/);
  assert.match(r.stderr, /依頼文から「動画つきで」を外して送り直し/);
  assert.doesNotMatch(r.stderr, /講師に知らせてください/);
  const left = fs.readdirSync(work, { recursive: true }).filter((f) => String(f).endsWith('.webm'));
  assert.deepStrictEqual(left, [], '.webm が残っています');
});

// ---------------------------------------------------------------- C: ソース・文書・版（ブラウザなし）

test('C lib.mjs: newPlainContext と openRole の newContext に bypassCSP: true（context を作るのはこの 2 か所だけ）', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'lib.mjs'), 'utf8');
  const calls = src.split('browser.newContext({').slice(1).map((c) => c.slice(0, c.indexOf('});')));
  assert.strictEqual(calls.length, 2, 'lib.mjs の browser.newContext({ は 2 か所');
  for (const c of calls) assert.match(c, /bypassCSP: true/);
});

test('C shoot.mjs: 撮る直前（screenshot の前）に hide の効きを確かめる（hideState）・record のカーテンの案内文に「CSP でカーテンが入らないことがあります。講師に知らせて」が残っていない', () => {
  const shootSrc = fs.readFileSync(path.join(SCRIPTS, 'shoot.mjs'), 'utf8');
  const check = shootSrc.indexOf('await assertHideWorks(r.page, scenario, where);');
  const shotAt = shootSrc.indexOf('await r.page.screenshot(');
  assert.ok(check > 0 && shotAt > check, 'assertHideWorks が screenshot の前に無い');
  assert.match(shootSrc, /hideState\(page, scenario\)/);
  const recordSrc = fs.readFileSync(path.join(SCRIPTS, 'record.mjs'), 'utf8');
  assert.doesNotMatch(recordSrc, /CSP）でカーテンが入らないことがあります。講師に知らせてください/);
});

test('C SKILL.md: 安全の考え（CSP を外すのは撮影用のブラウザの中だけ・アプリの守りは変わらない・本当の守りは練習・デモ用だけの決まり・許可ホストは補助）', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /撮影用のブラウザはページのセキュリティ設定（CSP）を外して開く/);
  assert.match(skill, /外すのは撮影用のブラウザの中だけで、アプリの守りは変わらない/);
  assert.match(skill, /一覧は依頼主の返事で足せる補助で、本当の守りは「練習・デモ用だけ・本番の実データのアプリには使わない」の決まり/);
});

test('版: VERSION は 0.4.0・SKILL.md の版の確認も 0.4.0（「0.3.8 より前なら」は残っていない）・180 行以下・1 行 350 文字以下', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.8 より前なら/);
  const lines = skill.split('\n');
  assert.ok(lines.length <= 180, `${lines.length} 行`);
  for (const [i, l] of lines.entries()) assert.ok([...l].length <= 350, `${i + 1} 行目`);
});
