#!/usr/bin/env node
/**
 * 1.35 の受講生環境での通し（T9・2026-12-09）で出た問題を直したことのテスト。
 *   - 問題 1: 前の台本（0.3.x）を土台に作り直すと、前の答えを引き継いで最初の質問の ⑥（操作して見せるか）を聞かずに進んだ。
 *     ⑥ の答えは台本の app.operate に残す（見せない → false・見せる → { shared, pointOnly }）。無い（＝まだ聞いていない）台本に
 *     動画があれば、validate が「注意: app.operate: …」を出し、build の仕上げの見直しの ⑤ にも添える。SKILL.md は ⑥ を
 *     「①が押すとき」に限らず、台本に答えが無ければ聞く形にした
 *   - 問題 2: 機能の網羅（メニューの照合）で、静的な配信の /staff/calendar と /staff/calendar.html（/staff/ と /staff/index.html）を
 *     別の画面と数えて「メニューがガイドにありません」を誤って出した。samePagePath が末尾の /index.html・.html・/ をそろえる
 * 実行: node --test test/torisetsu/v040-t9.test.js（ブラウザは開かない）
 * 直す前の道具で落ちることの確かめ: TORISETSU_BEFORE_SCRIPTS=<直す前の scripts の写し（絶対パス）> を付けて同じテストを動かす
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, tmpDir, studioWithPw, writeScenario, exampleScenario } = require('./helpers.js');

const BEFORE = process.env.TORISETSU_BEFORE_SCRIPTS ? path.resolve(process.env.TORISETSU_BEFORE_SCRIPTS) : '';
const DIR = BEFORE || SCRIPTS;
/** SKILL.md・references・templates を読む場所（BEFORE があれば、その scripts の 1 つ上） */
const SKILL_AT = BEFORE ? path.dirname(BEFORE) : SKILL;
const lib = () => import(pathToFileURL(path.join(DIR, 'lib.mjs')).href);
const validateCli = (file) => spawnSync(process.execPath, [path.join(DIR, 'lib.mjs'), 'validate', '--scenario', file], { encoding: 'utf8' });

/** ひな形の台本から、⑥ の答え（app.operate）を消した 0.3.x の形 */
function oldScenario() {
  const s = exampleScenario('http://127.0.0.1:3000/');
  delete s.app.operate;
  return s;
}

// ---------------------------------------------------------------- 問題 1: ⑥ の答えを台本に残す・無ければ聞く

test('問題 1 validate: app.operate の false（⑥ で「見せない」）は通る。true・文字は NG（形の文に「見せない」なら false）', async () => {
  const { validateScenario } = await lib();
  const ok = exampleScenario('http://127.0.0.1:3000/');
  ok.app.operate = false;
  assert.deepStrictEqual(validateScenario(ok), [], '「見せない」の記録 false は誤りではない（直す前は「{ shared, pointOnly } の形にしてください」で NG）');
  for (const bad of [true, 'no', 0]) {
    const s = exampleScenario('http://127.0.0.1:3000/');
    s.app.operate = bad;
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.key === 'operate' && /\{ "shared": false, "pointOnly": \[\] \} の形にしてください/.test(e.message)), `${JSON.stringify(bad)}: ${JSON.stringify(errs)}`);
  }
});

test('問題 1 operateAnswerWarnings: 動画があって app.operate が無いときだけ 1 件（false・{ shared } なら 0 件・動画が無ければ 0 件）', async () => {
  const m = await lib();
  assert.strictEqual(typeof m.operateAnswerWarnings, 'function', 'operateAnswerWarnings が無い（直す前）');
  const w = m.operateAnswerWarnings(oldScenario());
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.strictEqual(w[0].where, 'app.operate');
  assert.match(w[0].message, /最初の質問の ⑥（操作して見せるか）の答えが台本にありません/);
  assert.match(w[0].message, /前の答えを引き継ぐときも、この注意だけは先へ進まず、依頼主に聞いてください（⑥ の問いを出す。報告に写して済ませない）/);
  assert.match(w[0].message, /聞かずに false を書かない/);
  const no = oldScenario();
  no.app.operate = false;
  assert.deepStrictEqual(m.operateAnswerWarnings(no), []);
  const yes = oldScenario();
  yes.app.operate = { shared: false, pointOnly: [] };
  assert.deepStrictEqual(m.operateAnswerWarnings(yes), []);
  const noVideo = oldScenario();
  delete noVideo.video;
  assert.deepStrictEqual(m.operateAnswerWarnings(noVideo), [], '動画が無ければ ⑥ は聞かない');
  const multi = oldScenario();
  multi.videos = [{ ...multi.video, id: 'a', chapter: 1, title: 't' }];
  delete multi.video;
  delete multi.videos[0].slug;
  assert.strictEqual(m.operateAnswerWarnings(multi).length, 1, '章ごとの動画（videos）でも');
});

test('問題 1 validate（打つ）: 0.3.x の台本（動画あり・app.operate 無し）は「注意: app.operate: …」を出す（終了コード 0）。false を書けば出ない', () => {
  const dir = tmpDir('t9-operate-cli');
  const f = path.join(dir, 'scenario.json');
  fs.writeFileSync(f, JSON.stringify(oldScenario()));
  const r = validateCli(f);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /注意: app\.operate: 動画があるのに、最初の質問の ⑥（操作して見せるか）の答えが台本にありません/, `直す前は注意が出ない: ${r.stdout}`);
  const s = oldScenario();
  s.app.operate = false;
  fs.writeFileSync(f, JSON.stringify(s));
  const r2 = validateCli(f);
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  assert.doesNotMatch(r2.stdout, /注意/, r2.stdout);
});

test('問題 1 finishChecklist: 動画があって ⑥ の答えが無ければ、⑤ に「⑥ を聞かずに進んでいます」を添える（false なら今までどおり「操作なし」）', async () => {
  const m = await lib();
  const studio = studioWithPw('t9-finish');
  writeScenario(studio, oldScenario());
  const five = m.finishChecklist(m.loadScenario(studio), studio).find((l) => l.startsWith('⑤'));
  assert.strictEqual(five, '⑤ 操作して見せたあとの戻し: 操作なし（最初の質問の ⑥ の答えが台本にありません。⑥ を聞かずに進んでいます）');
  const s = oldScenario();
  s.app.operate = false;
  writeScenario(studio, s);
  assert.strictEqual(m.finishChecklist(m.loadScenario(studio), studio).find((l) => l.startsWith('⑤')), '⑤ 操作して見せたあとの戻し: 操作なし');
});

test('問題 1 SKILL.md・scenario.md・ひな形: ⑥ は「①が押すとき」に限らず台本に答えが無ければ聞く・作り直しでも ⑥ だけは聞く・答えは app.operate に残す', () => {
  const skill = fs.readFileSync(path.join(SKILL_AT, 'SKILL.md'), 'utf8');
  const row = skill.split('\n').find((l) => l.startsWith('| ⑥ '));
  assert.ok(row, '⑥ の行');
  assert.ok(!row.includes('①が押すとき'), `⑥ を①が押すときに限っている: ${row}`);
  assert.match(row, /台本に `app\.operate` の答えが無いとき（作り直しで前の答えを引き継ぐときも・①が押さないでも聞く）/);
  assert.match(skill, /⑥ の答えは台本に残す: 見せない（既定も）→ `app\.operate` に `false`／見せる → scenario\.md の 9 章の形と `app\.press` を `"main"`/);
  assert.match(skill, /「押さない」「データは作らない」なら ⑥ も聞かず見せない（`false`）/, '依頼文で押さないと言われたら ⑥ の答えも決まる');
  assert.match(skill, /前の答え（押す・役・画面・連絡先・声）は引き継いでよいが、`app\.operate` が無い台本（0\.3\.x）は ⑥ だけ聞く/);
  const doc = fs.readFileSync(path.join(SKILL_AT, 'references', 'scenario.md'), 'utf8');
  assert.match(doc, /⑥ の答えは台本に残す（1\.35）: 「見せない」（「質問しないで」の既定も）なら `"operate": false`/);
  assert.match(doc, /⑥ だけは依頼主に聞き、聞かずに `false` を書かない。この注意だけは「直せなければ報告に写して先へ」にせず、先へ進まずに ⑥ を聞いてから台本に書く/);
  assert.match(skill, /（直せなければ報告に写して先へ。`app\.operate` の注意だけは先へ進まず、依頼主に ⑥ を聞いてから台本に書く）/, 'SKILL の「注意:」の扱いの行に例外を書く');
  const ex = JSON.parse(fs.readFileSync(path.join(SKILL_AT, 'templates', 'scenario.example.json'), 'utf8'));
  assert.strictEqual(ex.app.operate, false, 'ひな形は ⑥ の答え（見せない）を残した形');
});

// ---------------------------------------------------------------- 問題 2: 末尾の .html・/index.html・/ の違いを同じページとみなす

test('問題 2 samePagePath: 末尾の .html・/index.html・/ の違いは同じページ（両向き）。名前の違う画面は別', async () => {
  const { samePagePath } = await lib();
  const same = [
    ['/staff/calendar', '/staff/calendar.html'],
    ['/staff/calendar.html', '/staff/calendar'],
    ['/staff/', '/staff/index.html'],
    ['/staff/index.html', '/staff'],
    ['/', '/index.html'],
    ['/index.html', '/'],
    ['/staff/calendar/', '/staff/calendar.html'],
    ['/items/:id', '/items/abc123.html'],
    ['/staff/calendar', '/staff/calendar.html?week=1'],
  ];
  for (const [a, b] of same) assert.strictEqual(samePagePath(a, b), true, `${a} と ${b} は同じページ`);
  const diff = [
    ['/staff/calendar', '/staff/calendar-old.html'],
    ['/staff/calendar', '/staff/calendar.htm'],
    ['/staff', '/staff/calendar.html'],
    ['/staff/index', '/staff/'],
    ['/', '/staff.html'],
  ];
  for (const [a, b] of diff) assert.strictEqual(samePagePath(a, b), false, `${a} と ${b} は別の画面`);
});

test('問題 2 menuWarnings: 探索のメニューの行き先が .html 付き・無し・/index.html のどれでも、goto の画面と同じなら「ガイドにありません」を出さない', async () => {
  const { menuWarnings } = await lib();
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.cuts = [
    { slug: '01-cal', role: 'staff', title: '予約表', steps: [{ do: 'goto', path: '/staff/calendar' }] },
    { slug: '02-holi', role: 'staff', title: '休日の設定', steps: [{ do: 'goto', path: '/staff/holidays.html' }] },
    { slug: '03-top', role: 'staff', title: 'トップ', steps: [{ do: 'goto', path: '/staff/' }] },
  ];
  const menus = [
    { name: '予約表', path: '/staff/calendar.html', opened: true },
    { name: '休日の設定', path: '/staff/holidays', opened: true },
    { name: 'トップ', path: '/staff/index.html', opened: true },
  ];
  assert.deepStrictEqual(menuWarnings(s, [{ dir: 'staff', cutOff: [], menus }]), [], '直す前は 3 件とも「ガイドにありません」に数えていた');
  // 本当に無いメニューは今までどおり出す
  const w = menuWarnings(s, [{ dir: 'staff', cutOff: [], menus: [...menus, { name: 'スタッフ', path: '/staff/members.html', opened: true }] }]);
  assert.strictEqual(w.length, 1, JSON.stringify(w));
  assert.match(w[0].message, /のうち 1 件がガイドにありません（スタッフ \/staff\/members\.html）/);
});

test('問題 2 menusOf（探索）: /x と /x.html は同じ行き先として 1 つにまとめ、どちらの形で開いても「開いた」とみなす', async () => {
  const { menusOf } = await import(pathToFileURL(path.join(DIR, 'explore.mjs')).href);
  const pages = [
    [{ name: '予約表', nav: true, core: true, path: '/staff/calendar.html' }, { name: 'スタッフ', nav: true, core: true, path: '/staff/members.html' }],
    [{ name: '予約表', nav: true, path: '/staff/calendar' }, { name: 'スタッフ', nav: true, core: true, path: '/staff/members.html' }],
  ];
  // Cloudflare の静的配信は /staff/calendar.html を /staff/calendar へ移すので、開いたページの path は .html の無い形になる
  assert.deepStrictEqual(menusOf(pages, ['/staff/calendar', '/staff/members']), [
    { name: '予約表', path: '/staff/calendar.html', opened: true },
    { name: 'スタッフ', path: '/staff/members.html', opened: true },
  ], '直す前は「開いていない」と数えていた');
});

