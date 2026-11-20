#!/usr/bin/env node
/**
 * 0.3.0 のテスト: 作業フォルダ（開いているフォルダの下の torisetsu/）と道具の置き場・作業フォルダごとの練習用ホスト・
 * 押してよいボタン（app.allowConfirm）の門と押したあとの保険・探索の「ボタンではない操作」（controls）・動画の最初の画面の注意。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v030.test.js
 *   TORISETSU_PW_ROOT が無いと Playwright を使うテストは skip。関数の検査は常に動く。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { FIXTURES, LIB_URL, PW_SKIP, tmpDir, studioWithPw, startTestApp, exampleScenario, writeScenario, readJson, run, runAsync } = require('./helpers.js');

const skip = PW_SKIP;
const lib = () => import(LIB_URL);
const GYM = path.join(FIXTURES, 'gym.scenario.json');
const errWhere = (errs) => errs.map((e) => `${e.where}|${e.key}`);

// ---------------------------------------------------------------- 作業フォルダと道具の置き場（ブラウザなし）

test('studioDir: --studio が最優先・開いているフォルダの下の torisetsu/・0.2.x の作業フォルダはそのまま・ホームとルートでは止める', async () => {
  const { studioDir, isLegacyStudio, WORK_DIR_NAME, TorisetsuError } = await lib();
  assert.strictEqual(WORK_DIR_NAME, 'torisetsu');
  const proj = tmpDir('v030-proj');
  assert.strictEqual(studioDir({}, proj), path.join(proj, 'torisetsu'), '無ければ <開いているフォルダ>/torisetsu（作るのは check・shoot など）');
  assert.strictEqual(studioDir({ studio: '/x/y' }, proj), path.resolve('/x/y'));
  // 0.2.x の guide-studio（scenario.json と state/ か work/）を開いているなら、そのフォルダを使う
  const legacy = tmpDir('v030-legacy');
  fs.writeFileSync(path.join(legacy, 'scenario.json'), '{}');
  assert.strictEqual(isLegacyStudio(legacy), false, 'scenario.json だけでは前の版とみなさない');
  fs.mkdirSync(path.join(legacy, 'work'));
  assert.strictEqual(isLegacyStudio(legacy), true);
  assert.strictEqual(studioDir({}, legacy), legacy);
  // torisetsu/ が既にあればそちらが勝つ
  fs.mkdirSync(path.join(legacy, 'torisetsu'));
  assert.strictEqual(studioDir({}, legacy), path.join(legacy, 'torisetsu'));
  for (const bad of [os.homedir(), path.parse(os.homedir()).root]) {
    assert.throws(() => studioDir({}, bad), (e) => e instanceof TorisetsuError && e.code === 1 && /ホームフォルダかルート/.test(e.message), bad);
  }
});

test('toolsDir: 作業フォルダの直下に node_modules/<name> があればそこ・無ければ TORISETSU_TOOLS・それも無ければホームの guide-studio', async () => {
  const { toolsDir, defaultToolsDir } = await lib();
  const studio = tmpDir('v030-tools');
  const saved = process.env.TORISETSU_TOOLS;
  try {
    process.env.TORISETSU_TOOLS = '/opt/torisetsu-tools';
    assert.strictEqual(toolsDir(studio), path.resolve('/opt/torisetsu-tools'));
    delete process.env.TORISETSU_TOOLS;
    assert.strictEqual(toolsDir(studio), path.join(os.homedir(), 'claude-code-projects', 'guide-studio'));
    assert.strictEqual(defaultToolsDir(), path.join(os.homedir(), 'claude-code-projects', 'guide-studio'));
    fs.mkdirSync(path.join(studio, 'node_modules', 'playwright'), { recursive: true });
    fs.writeFileSync(path.join(studio, 'node_modules', 'playwright', 'package.json'), '{"version":"1.61.1"}');
    assert.strictEqual(toolsDir(studio), studio, '0.2.x の guide-studio（直下に入っている）はそのまま');
    assert.strictEqual(toolsDir(studio, 'ffmpeg-static'), path.join(os.homedir(), 'claude-code-projects', 'guide-studio'), 'パッケージごとに見る');
  } finally {
    if (saved === undefined) delete process.env.TORISETSU_TOOLS;
    else process.env.TORISETSU_TOOLS = saved;
  }
});

test('ensureStudioDirs: 作業フォルダに .gitignore（state/・work/・single/）を置く・既にあれば書き換えない', async () => {
  const { ensureStudioDirs, STUDIO_GITIGNORE } = await lib();
  const studio = path.join(tmpDir('v030-ensure'), 'torisetsu');
  ensureStudioDirs(studio);
  const gi = fs.readFileSync(path.join(studio, '.gitignore'), 'utf8');
  assert.strictEqual(gi, STUDIO_GITIGNORE);
  for (const l of ['state/', 'work/', 'single/']) assert.ok(gi.split('\n').includes(l), l);
  fs.writeFileSync(path.join(studio, '.gitignore'), 'mine\n');
  ensureStudioDirs(studio);
  assert.strictEqual(fs.readFileSync(path.join(studio, '.gitignore'), 'utf8'), 'mine\n');
});

test('check: 開いているフォルダの下に torisetsu/ を作り、作業フォルダと道具の置き場を表の前に出す', () => {
  const proj = tmpDir('v030-check');
  const r = run('check.mjs', [], { cwd: proj, env: { TORISETSU_TOOLS: tmpDir('v030-check-tools') } });
  // 道具が無いので終了コードは 1（NG）。ここで見るのは前置きの行と、作業フォルダができたこと
  assert.strictEqual(r.status, 1, r.out);
  const studio = fs.realpathSync(path.join(proj, 'torisetsu'));
  assert.ok(fs.existsSync(path.join(studio, 'state')) || fs.existsSync(studio));
  assert.match(r.stdout, /^作業フォルダ: .*torisetsu（作りました）（scenario\.json・state・work・output・single をここに置く）$/m);
  assert.match(r.stdout, /^道具の置き場: .*v030-check-tools-.*（playwright と ffmpeg-static。案件ごとには入れない。まだ無いので、入れる前に .*package\.json を作る）$/m);
  assert.ok(fs.existsSync(path.join(studio, '.gitignore')));
});

// ---------------------------------------------------------------- 練習用ホスト（作業フォルダごと）

test('practiceHosts: スキルの一覧に作業フォルダの practice-hosts.json を足す・形が変なら終了コード 1・hint は依頼主に聞く文', async () => {
  const { practiceHosts, practiceHostHint, TorisetsuError, validateScenario } = await lib();
  const studio = tmpDir('v030-hosts');
  const base = practiceHosts(studio);
  assert.ok(base.includes('127.0.0.1') && base.includes('localhost'));
  assert.ok(!base.includes('tool-lending.example.com'), 'スキルの一覧に勝手に足していない');
  fs.writeFileSync(path.join(studio, 'practice-hosts.json'), JSON.stringify({ _note: '依頼主が 2026-10-12 にテスト用と答えた', hosts: ['Demo.Example.Invalid'] }));
  assert.ok(practiceHosts(studio).includes('demo.example.invalid'));
  fs.writeFileSync(path.join(studio, 'practice-hosts.json'), JSON.stringify({ hosts: ['https://x.invalid/'] }));
  assert.throws(() => practiceHosts(studio), (e) => e instanceof TorisetsuError && e.code === 1);
  fs.writeFileSync(path.join(studio, 'practice-hosts.json'), '{');
  assert.throws(() => practiceHosts(studio), (e) => e instanceof TorisetsuError && e.code === 1);
  assert.match(practiceHostHint(studio), /「このURLはテスト・デモ用ですか」/);
  assert.match(practiceHostHint(studio), /_note/);
  // validate は渡された一覧で見る（作業フォルダの一覧に足したホストは通る）
  const s = exampleScenario('https://demo.example.invalid/');
  assert.ok(errWhere(validateScenario(s)).includes('app|baseUrl'));
  assert.deepStrictEqual(validateScenario(s, { hosts: ['demo.example.invalid'] }), []);
});

// ---------------------------------------------------------------- 押してよいボタン（validate）

test('gateWord: 日本語は部分一致・英語は語の切れ目・ログインのボタンは門に当てない', async () => {
  const { gateWord, CONFIRM_GATE_WORDS, NEVER_ALLOW_WORDS, ALLOW_CONFIRM_MAX } = await lib();
  assert.strictEqual(ALLOW_CONFIRM_MAX, 3);
  for (const w of ['承認', '打刻', '出勤', '保存', '予約する', 'save', 'submit']) assert.ok(CONFIRM_GATE_WORDS.includes(w), w);
  for (const w of ['購入', '削除', '退会', 'delete', 'checkout']) assert.ok(NEVER_ALLOW_WORDS.includes(w), w);
  assert.strictEqual(gateWord('この内容で予約する'), '予約する');
  assert.strictEqual(gateWord('出勤を打刻'), '打刻');
  assert.strictEqual(gateWord('申請を承認'), '申請');
  assert.strictEqual(gateWord('Add to cart'), 'add');
  assert.strictEqual(gateWord('Edit address'), '', 'address の中の add には当てない');
  assert.strictEqual(gateWord('Bookmarks'), '', 'bookmarks の中の book には当てない');
  assert.strictEqual(gateWord('Save changes'), 'save');
  assert.strictEqual(gateWord('予約履歴'), '');
  assert.strictEqual(gateWord('次へ'), '');
  assert.strictEqual(gateWord('2025年10月'), '');
  assert.strictEqual(gateWord('ログインして予約する'), '', 'ログインのボタン');
});

test('validate: role: button の書き込みのボタンは allowConfirm に無ければ誤り・あれば OK・exact:false は誤り・ログインは門の外', async () => {
  const { validateScenario } = await lib();
  const s = readJson(GYM);
  assert.deepStrictEqual(validateScenario(s), [], 'fixture（allowConfirm に「この内容で予約する」）');
  const none = readJson(GYM);
  delete none.app.allowConfirm;
  const w = errWhere(validateScenario(none));
  assert.ok(w.some((x) => /\|target$/.test(x)), JSON.stringify(w));
  const msg = validateScenario(none).find((e) => e.key === 'target').message;
  assert.match(msg, /「この内容で予約する」はデータを書き換えるボタンの名前（「予約する」を含む）で、app\.allowConfirm に無いので押しません/);
  // exact: false で押す
  const loose = readJson(GYM);
  for (const c of loose.cuts) for (const st of c.steps) if (st.target?.name === 'この内容で予約する') st.target.exact = false;
  assert.ok(errWhere(validateScenario(loose)).some((x) => /\|target\.exact$/.test(x)));
  // role が button 以外（text）は誤りにしない（DOM が分からない）→ scenarioWarnings の「注意:」
  const { scenarioWarnings } = await lib();
  const t = readJson(GYM);
  delete t.app.allowConfirm;
  for (const st of [...t.cuts.flatMap((c) => c.steps), ...(t.video?.steps ?? [])]) if (st.target?.name === 'この内容で予約する') st.target = { text: 'この内容で予約する' };
  assert.deepStrictEqual(errWhere(validateScenario(t)).filter((x) => /\|target$/.test(x)), []);
  assert.ok(scenarioWarnings(t).some((x) => /データを書き換えるボタンの語（「予約する」）/.test(x.message)), JSON.stringify(scenarioWarnings(t)));
  // role: link は注意もしない（リンクは画面を移るだけ）
  const l = readJson(GYM);
  l.cuts[0].steps.push({ do: 'click', target: { role: 'link', name: '承認管理' } });
  assert.ok(!scenarioWarnings(l).some((x) => /承認管理/.test(x.message)));
});

test('validate: allowConfirm の形（文字の配列・3 つまで・購入や削除は書けない・forbid.buttons と重ならない）・押すカットは 1 つ', async () => {
  const { validateScenario } = await lib();
  const cases = [
    [(s) => (s.app.allowConfirm = 'この内容で予約する'), 'app|allowConfirm'],
    [(s) => (s.app.allowConfirm = ['a', 'b', 'c', 'この内容で予約する']), 'app|allowConfirm'],
    [(s) => (s.app.allowConfirm = ['この内容で予約する', '購入する']), 'app|allowConfirm[1]'],
    [(s) => (s.app.allowConfirm = ['この内容で予約する', 'アカウントを削除']), 'app|allowConfirm[1]'],
    [(s) => (s.app.allowConfirm = ['この内容で予約する', 'Checkout']), 'app|allowConfirm[1]'],
    [(s) => ((s.forbid = { ...(s.forbid || {}), buttons: ['予約する'] })), 'app|allowConfirm[0]'],
  ];
  for (const [mut, want] of cases) {
    const s = readJson(GYM);
    mut(s);
    const w = errWhere(validateScenario(s));
    assert.ok(w.includes(want), `${want} が出ない: ${JSON.stringify(w)}`);
  }
  // 押すカットが 2 つ
  const two = readJson(GYM);
  const pressing = two.cuts.find((c) => c.steps.some((st) => st.target?.name === 'この内容で予約する'));
  two.cuts.push({ ...JSON.parse(JSON.stringify(pressing)), slug: '99-again' });
  two.guide.chapters[0].cuts.push('99-again');
  const e = validateScenario(two).find((x) => x.where === 'cuts[99-again]' && x.key === 'steps');
  assert.ok(e, JSON.stringify(validateScenario(two)));
  assert.match(e.message, /押すカットが 2 つあります/);
});

test('scenarioWarnings（exploreControls）: 探索で combobox などだった名前を role: button で指すと「注意:」（role を直す）', async () => {
  const { scenarioWarnings, exploreControls } = await lib();
  const s = readJson(GYM);
  s.cuts[0].steps.push({ do: 'click', target: { role: 'button', name: '2025年10月' } });
  const controls = [{ name: '2025年10月', role: 'combobox', where: 'admin の /admin', alsoButton: false }];
  assert.ok(!scenarioWarnings(s).some((x) => /2025年10月/.test(x.message)), '探索の結果が無ければ出ない');
  const w = scenarioWarnings(s, { exploreControls: controls }).filter((x) => /2025年10月/.test(x.message));
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.match(w[0].message, /ボタンではなく combobox でした（admin の \/admin）.*"role": "combobox"/);
  assert.deepStrictEqual(scenarioWarnings(s, { exploreControls: [{ ...controls[0], alsoButton: true }] }).filter((x) => /2025年10月/.test(x.message)), [], '同じ名前のボタンもあれば出さない');
  // exploreControls: summary.json の pages と press.stages の controls を拾う
  const dir = tmpDir('v030-controls');
  const ex = path.join(dir, 'work', 'explore', 'admin');
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(ex, 'summary.json'), JSON.stringify({ pages: [{ path: '/admin', links: [], buttons: [{ name: '絞り込む' }], controls: [{ role: 'combobox', name: '2025年10月' }, { role: 'tab', name: '絞り込む' }] }] }));
  const got = exploreControls(dir);
  assert.ok(got.some((c) => c.name === '2025年10月' && c.role === 'combobox' && c.alsoButton === false && /admin/.test(c.where)), JSON.stringify(got));
  assert.ok(got.some((c) => c.name === '絞り込む' && c.alsoButton === true), JSON.stringify(got));
  assert.deepStrictEqual(exploreControls(tmpDir('v030-nocontrols')), []);
});

test('videoWarnings: 動画の最初の画面が、その章の 1 枚目のカットとも役のログインの最初の画面とも違えば「注意:」', async () => {
  const { videoWarnings } = await lib();
  const s = exampleScenario('http://127.0.0.1:3000/');
  const firstCut = s.cuts.find((c) => c.slug === s.guide.chapters[0].cuts[0]);
  const firstGoto = firstCut.steps.find((st) => st.do === 'goto').path;
  const loginFirst = s.roles[s.video.role].login[0].path;
  // 章のある動画（videos）で見る（1 本の video は章を持たない）
  const at = (p) => {
    const x = JSON.parse(JSON.stringify(s));
    const v = x.video;
    delete x.video;
    x.videos = [{ id: 'one', chapter: 1, title: '一本', role: v.role, maxSec: 30, voice: v.voice, steps: [{ ...v.steps[0], do: 'goto', path: p }, ...v.steps.slice(1)] }];
    return videoWarnings(x).filter((w) => /動画の最初の画面/.test(w.message));
  };
  assert.deepStrictEqual(at(loginFirst), [], 'ログインの最初の画面から始まる');
  assert.deepStrictEqual(at(firstGoto), [], '章の 1 枚目と同じ画面から始まる');
  const w = at('/somewhere-else');
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.match(w[0].message, /動画の最初の画面 \/somewhere-else が/);
});

// ---------------------------------------------------------------- 押す前の門・押したあとの保険（Playwright）

let app;
test.before(async () => {
  if (skip) return;
  app = await startTestApp();
});
test.after(async () => {
  if (app) await app.close();
});

function gateStudio(prefix, steps, allowConfirm) {
  const studio = studioWithPw(prefix);
  const s = exampleScenario(app.url);
  if (allowConfirm) s.app.allowConfirm = allowConfirm;
  s.cuts = [{ slug: '01-gate', role: 'customer', title: '門', steps: [{ do: 'goto', path: '/gate' }, ...steps] }];
  s.guide.chapters = [{ title: '章', cuts: ['01-gate'] }];
  delete s.video;
  writeScenario(studio, s);
  return studio;
}
const shoot = (studio, args = []) => runAsync('shoot.mjs', ['--studio', studio, ...args], { timeout: 180000 });

test('門（実行時）: validate を通る書き方（text）でも、画面でボタンなら押す前に止める・終了コード 3', { skip }, async () => {
  const studio = gateStudio('v030-gate-text', [{ do: 'click', target: { text: '保存する' } }]);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /「保存する」はデータを書き換えるボタンの名前（「保存」を含む）で、app\.allowConfirm に無いので押しません。.*押す前に止めました/);
  assert.ok(!fs.existsSync(path.join(studio, 'output', '01-gate.png')));
});

test('門（実行時）: 名前に「承認」「送信」が入っていても、画面でリンク（a[href]）なら辿る・英語の「Edit address」は押せる', { skip }, async () => {
  const studio = gateStudio('v030-gate-link', [
    { do: 'click', target: { role: 'link', name: '承認管理' } },
    { do: 'waitFor', path: '/about' },
    { do: 'goto', path: '/gate' },
    { do: 'click', target: { text: '送信履歴' } },
    { do: 'waitFor', path: '/about' },
    { do: 'goto', path: '/gate' },
    { do: 'click', target: { role: 'button', name: 'Edit address' } },
  ]);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.existsSync(path.join(studio, 'output', '01-gate.png')));
  assert.match(r.stdout, /^確定はこの回では押していません（データは作っていません）$/m);
});

test('門（実行時）: 名前に「承認」が入っていても、HTML のラジオ（input type=radio）は選ぶだけなので押せる（申し込みの一覧の絞り込みの形）', { skip }, async () => {
  const studio = gateStudio('v030-gate-radio', [{ do: 'click', target: { role: 'radio', name: '承認済みだけ' } }]);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(fs.existsSync(path.join(studio, 'output', '01-gate.png')));
});

test('門（実行時）: 英語の「Add to cart」は語の切れ目で当たり、宣言が無ければ押さない', { skip }, async () => {
  const studio = gateStudio('v030-gate-en', [{ do: 'click', target: { text: 'Add to cart' } }]);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.match(r.stderr, /「Add to cart」はデータを書き換えるボタンの名前（「add」を含む）/);
});

test('保険（shoot）: 名前に書き込みの語が無いのに、押したあと書き込みの要求が出たら止める（データが 1 件できているかもしれない）', { skip }, async () => {
  const before = app.counts.sneaky || 0;
  const studio = gateStudio('v030-sneaky', [{ do: 'click', target: { role: 'button', name: '次へ' } }]);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 3, r.out);
  assert.strictEqual((app.counts.sneaky || 0) - before, 1, '押したのは 1 回だけ（やり直していない）');
  assert.match(r.stderr, /宣言の無いボタン「次へ」を押したあとに書き込みの要求（POST \/gate-sneaky）が出たので、ここで止めました。データが 1 件できているかもしれません/);
  assert.match(r.stderr, /確定を押しました: 01-gate の「次へ」/, '押したことはその場の行で分かる');
});

test('保険（shoot）: 押してよいボタン（allowConfirm）なら書き込みが出ても止めない', { skip }, async () => {
  const before = app.counts.sneaky || 0;
  const studio = gateStudio('v030-sneaky-ok', [{ do: 'click', target: { role: 'button', name: '次へ' } }], ['次へ']);
  const r = await shoot(studio);
  assert.strictEqual(r.status, 0, r.out);
  assert.strictEqual((app.counts.sneaky || 0) - before, 1);
  assert.match(r.stdout, /確定を押しました: 01-gate の「次へ」（アプリが受け付けました。データが 1 件できています）/);
});

test('保険は shoot と record だけ: explore の --press と同じ runSteps でも enforceWrites を渡さなければ止めない（ソース）', () => {
  const dir = path.join(__dirname, '..', '..', 'plugins', 'school-starter', 'skills', 'torisetsu', 'scripts');
  const count = (f) => (fs.readFileSync(path.join(dir, f), 'utf8').match(/enforceWrites: true/g) || []).length;
  assert.strictEqual(count('shoot.mjs'), 1);
  assert.strictEqual(count('record.mjs'), 1);
  assert.strictEqual(count('explore.mjs'), 0);
  const src = fs.readFileSync(path.join(dir, 'lib.mjs'), 'utf8');
  assert.match(src, /ctx\.enforceWrites === true/);
  assert.match(src, /if \(ctx\._confirmed\) \{/);
});

// ---------------------------------------------------------------- 探索の「ボタンではない操作」（Playwright）

test('explore: combobox・checkbox・switch・tab は buttons に出さず controls に role 付きで出す・名前に「承認」のリンクも辿る', { skip }, async () => {
  const studio = studioWithPw('v030-explore');
  const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/controls', app.url).href, '--depth', '1']);
  assert.strictEqual(r.status, 0, r.out);
  const sum = readJson(path.join(studio, 'work', 'explore', 'guest', 'summary.json'));
  const pg = sum.pages.find((p) => p.path === '/controls');
  assert.ok(pg, JSON.stringify(sum.pages.map((p) => p.path)));
  assert.deepStrictEqual(pg.buttons.map((b) => b.name), ['絞り込む'], JSON.stringify(pg.buttons));
  const roles = Object.fromEntries(pg.controls.map((c) => [c.name, c.role]));
  assert.strictEqual(roles['夜勤'], 'switch', JSON.stringify(pg.controls));
  assert.strictEqual(roles['全員'], 'tab');
  assert.strictEqual(roles['自分'], 'tab');
  assert.strictEqual(roles['表示する月'], 'combobox');
  assert.strictEqual(roles['未承認だけ'], 'checkbox');
  assert.strictEqual(roles['日帰り'], 'radio', '中に文字の無い radio は label の文字が名前（value の day ではない）');
  assert.ok(sum.pages.some((p) => p.path === '/about'), '「承認管理」のリンクを辿っている');
  assert.match(r.stdout, /ボタンではない操作/);
  assert.match(r.stdout, /\/controls の switch「夜勤」/);
});
