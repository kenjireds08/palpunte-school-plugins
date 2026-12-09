#!/usr/bin/env node
/**
 * 0.3.6 のテスト: メニューを一通りガイドに入れる（探索の menus・validate の注意・1 役 15 カット）・動画の長さの上限
 *（1 本 150 秒・合計 300 秒。タイトルの画面を含む）・動画の冒頭のタイトルの画面（mux）・声の無い手順が続く注意・版 0.3.6。
 *
 * 実行: node --test test/torisetsu/v036.test.js（ブラウザも ffmpeg も使わない検査だけ）
 *   ブラウザを使う検査は、同時に動くテストのファイルを増やさないよう（壁時計の秒を測るテストが負荷で揺れる）、
 *   既存のファイルの末尾に置いた: 探索の menus は explore.test.js の「0.3.6 A」、タイトルの画面は mux.test.js の「0.3.6 E」。
 *   fixtures/lending-v034.scenario.json は架空のアプリ（みほん工房 道具の貸し出し）の台本で、0.3.4 の予行の台本と同じ形（役 3・カット 8・章 2・動画 2）。
 *   gym-v035.scenario.json は 0.3.5 の予行の台本の写し（連絡先だけ見本に差し替え）。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, FIXTURES, tmpDir, exampleScenario, writeScenario, readJson, run } = require('./helpers.js');

const lib = () => import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);
const exploreMod = () => import(pathToFileURL(path.join(SCRIPTS, 'explore.mjs')).href);
const muxMod = () => import(pathToFileURL(path.join(SCRIPTS, 'mux.mjs')).href);
const voice = { character: 'テスト太郎', style: 'ノーマル' };

// ---------------------------------------------------------------- 台本（架空のアプリ・予行の写し）と、探索のメニュー

/** 架空のアプリの探索で出るメニュー（0.3.6 の explore の summary.json の menus と同じ形） */
const LENDING_MENUS = {
  member: [
    ['ホーム', '/member/home'], ['借りる', '/member/borrow'], ['貸出の記録', '/member/history'], ['修理の連絡', '/member/repair'],
    ['予約の申込', '/member/reserve'], ['作業台の予約', '/member/workbench'], ['講習の申込', '/member/classes'], ['申込の履歴', '/member/requests'],
    ['お知らせの設定', '/member/notice-settings'],
  ],
  staff: [
    ['ホーム', '/staff/home'], ['申込の確認', '/staff/requests'], ['月の集計', '/staff/reports'], ['会員の管理', '/staff/members'],
    ['道具の台帳', '/staff/tools'], ['棚の番号', '/staff/shelves'], ['設定', '/staff/settings'],
  ],
};
const GYM_MENUS = {
  customer: [['戻る', '/'], ['予約する', '/reserve/date'], ['予約履歴', '/reserve/history'], ['マイページ', '/mypage']],
  admin: [['顧客リスト', '/admin/customers'], ['休日設定', '/admin/holidays'], ['← 顧客アプリを見る', '/'], ['予約一覧', '/admin'], ['マイページ', '/mypage'], ['予約する', '/reserve/date'], ['予約履歴', '/reserve/history']],
};

/**
 * 台本を作業フォルダに置く（練習用の一覧に台本のホストを足す）。menus があれば探索の summary.json も置く
 * @param {string} name lending-v034 か gym-v035 @param {Record<string, [string, string][]> | null} menus @param {(s: any) => void} [mutate]
 */
function rehearsal(name, menus, mutate) {
  const dir = tmpDir(`v036-${name}`);
  const s = readJson(path.join(FIXTURES, `${name}.scenario.json`));
  if (mutate) mutate(s);
  writeScenario(dir, s);
  fs.writeFileSync(path.join(dir, 'practice-hosts.json'), JSON.stringify({ _note: 'テスト', hosts: [new URL(s.app.baseUrl).hostname] }));
  for (const [role, list] of Object.entries(menus ?? {})) {
    const d = path.join(dir, 'work', 'explore', role);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'summary.json'), JSON.stringify({ tool: 'explore', role, cutOff: [], pages: list.map(([, p]) => ({ path: p, links: [], buttons: [], controls: [], headings: [], fields: [] })), menus: list.map(([n, p]) => ({ name: n, path: p, opened: true })) }));
  }
  return dir;
}
const menuLines = (out) => out.split('\n').filter((l) => /^注意: cuts（役 /.test(l));

test('D 台本（架空の貸し出し・gym の写し）は、探索が 0.3.5 の形（menus なし）でも 0.3.6 の形でも validate が通る（終了コード 0）', () => {
  for (const [name, menus] of [['lending-v034', LENDING_MENUS], ['gym-v035', GYM_MENUS]]) {
    for (const m of [null, menus]) {
      const v = run('lib.mjs', ['validate', '--studio', rehearsal(name, m)]);
      assert.strictEqual(v.status, 0, `${name}: ${v.out}`);
      assert.match(v.stdout, /台本 OK/);
      if (m === null) assert.deepStrictEqual(menuLines(v.stdout), [], `${name}: menus の無い探索ではメニューの注意を出さない`);
    }
  }
});

test('A・D 足りないメニューが validate の「注意:」で分かる: 架空の貸し出しの台本に無い会員 5 つ・係 4 つを名前と path で出す', () => {
  const v = run('lib.mjs', ['validate', '--studio', rehearsal('lending-v034', LENDING_MENUS)]);
  assert.strictEqual(v.status, 0, v.out);
  const lines = menuLines(v.stdout);
  assert.strictEqual(lines.length, 2, v.stdout);
  const emp = lines.find((l) => l.includes('役 member の'));
  const adm = lines.find((l) => l.includes('役 staff の'));
  assert.match(emp, /探索のメニュー 9 件のうち 5 件がガイドにありません（貸出の記録 \/member\/history・修理の連絡 \/member\/repair・作業台の予約 \/member\/workbench・講習の申込 \/member\/classes・お知らせの設定 \/member\/notice-settings）/);
  assert.match(emp, /章の後ろに「そのほかのメニュー」として 1 画面 1 カットで足してください/);
  assert.match(adm, /探索のメニュー 7 件のうち 4 件がガイドにありません（会員の管理 \/staff\/members・道具の台帳 \/staff\/tools・棚の番号 \/staff\/shelves・設定 \/staff\/settings）/);
  // 説明にあったメニュー（借りる・予約の申込・申込の確認など）は出さない
  for (const n of ['借りる ', '予約の申込 ', '申込の履歴 ', '申込の確認 ', '月の集計 ']) assert.ok(!emp.includes(`（${n}`) && !adm.includes(`（${n}`), n);
});

test('A そのほかのメニューを 1 画面 1 カットで足すと、注意が消える（架空の貸し出しの会員）', () => {
  const extra = LENDING_MENUS.member.slice(2).filter(([n]) => !['予約の申込', '申込の履歴'].includes(n));
  const dir = rehearsal('lending-v034', { member: LENDING_MENUS.member }, (s) => {
    for (const [i, [n, p]] of extra.entries()) {
      const slug = `09-other-${i + 1}`;
      s.cuts.push({ slug, role: 'member', title: n, steps: [{ do: 'goto', path: p }], caption: `${n}の画面です。` });
      s.guide.chapters[0].cuts.push(slug);
    }
  });
  const v = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(v.status, 0, v.out);
  assert.deepStrictEqual(menuLines(v.stdout), [], v.stdout);
});

test('A ほかの役のカットにある画面は入っているとみなす・forbid に当たるメニュー・壊す語のメニューは数えない（gym）', () => {
  const v = run('lib.mjs', ['validate', '--studio', rehearsal('gym-v035', GYM_MENUS)]);
  assert.strictEqual(v.status, 0, v.out);
  const lines = menuLines(v.stdout);
  // 管理者のメニューの「予約する」「予約履歴」「← 顧客アプリを見る」は、お客さん・ログイン前のカットにある画面なので出さない
  assert.deepStrictEqual(lines.map((l) => /のうち (\d+) 件/.exec(l)[1]), ['1', '1'], v.stdout);
  for (const l of lines) assert.match(l, /（マイページ \/mypage）/);
  // forbid.paths・forbid.buttons に当たる・壊す語のメニューは数えない
  const dir = rehearsal('gym-v035', { customer: [...GYM_MENUS.customer, ['ログアウト', '/logout'], ['退会する', '/leave']] }, (s) => {
    s.forbid.paths = [...(s.forbid.paths ?? []), '/mypage'];
  });
  const w = menuLines(run('lib.mjs', ['validate', '--studio', dir]).stdout);
  assert.deepStrictEqual(w, [], 'マイページは forbid.paths・ログアウトと退会は壊す語');
});

test('A 1 役 15 カットまで: 16 枚目で NG（入れなかったメニューに書くよう出す）・15 枚ちょうどは通る', async () => {
  const { validateScenario, CONST } = await lib();
  assert.strictEqual(CONST.maxCutsPerRole, 15);
  const s = readJson(path.join(FIXTURES, 'lending-v034.scenario.json'));
  let made = 0;
  const add = (k) => {
    for (let n = 0; n < k; n++) {
      const i = made++;
      const slug = `20-extra-${i}`;
      s.cuts.push({ slug, role: 'staff', title: `画面 ${i}`, steps: [{ do: 'goto', path: `/staff/x${i}` }] });
      s.guide.chapters[1].cuts.push(slug);
    }
  };
  add(12); // 係 3 + 12 = 15
  const hosts = [new URL(s.app.baseUrl).hostname];
  assert.deepStrictEqual(validateScenario(s, { hosts }), [], '15 枚ちょうどは OK');
  add(1);
  const errs = validateScenario(s, { hosts });
  assert.strictEqual(errs.length, 1, JSON.stringify(errs));
  assert.strictEqual(errs[0].key, 'role');
  assert.match(errs[0].message, /役 staff のカットが 16 枚あります。1 役 15 カットまでです。.*「入れなかったメニュー」/);
});

test('A 15 枚に入らないメニューは「入れなかったメニュー」に書くよう注意に出す', async () => {
  const { menuWarnings } = await lib();
  const s = readJson(path.join(FIXTURES, 'lending-v034.scenario.json'));
  for (let i = 0; i < 10; i++) {
    s.cuts.push({ slug: `20-extra-${i}`, role: 'staff', title: `画面 ${i}`, steps: [{ do: 'goto', path: `/staff/x${i}` }] });
  }
  // 係のカットは 13 枚。足りないメニューは 4 つ → 2 つは入る・2 つは入らない
  const w = menuWarnings(s, [{ dir: 'staff', cutOff: [], menus: LENDING_MENUS.staff.map(([name, p]) => ({ name, path: p, opened: true })) }]);
  assert.strictEqual(w.length, 1);
  assert.match(w[0].message, /1 画面 1 カットで足してください（会員の管理・道具の台帳）/);
  assert.match(w[0].message, /1 役 15 カットまでなので、棚の番号・設定 は足さずに、報告の「入れなかったメニュー」に名前を書いてください/);
  // 探索を打ち切っていれば、その旨も添える
  const cut = menuWarnings(s, [{ dir: 'staff', cutOff: ['24 ページに達しました（残り 3 ページは開いていません）'], menus: [{ name: '設定', path: '/staff/settings', opened: false }] }]);
  assert.match(cut[0].message, /設定 \/staff\/settings（探索で開いていない）/);
  assert.match(cut[0].message, /探索は途中で打ち切っています: 24 ページに達しました/);
  // 役の名前と違うフォルダ（--press の結果など）は見ない
  assert.deepStrictEqual(menuWarnings(s, [{ dir: 'staff-press-x', cutOff: [], menus: [{ name: 'A', path: '/a', opened: true }] }]), []);
});

test('A menusOf: ナビの中のリンク・半分以上のページに出るリンクはメニュー。フッターだけ・1 ページだけ・辿らないリンクは入れない。同じ行き先は 1 つ', async () => {
  const { menusOf } = await exploreMod();
  const nav = (name, p) => ({ name, path: p, nav: true, foot: false });
  const plain = (name, p) => ({ name, path: p, nav: false, foot: false });
  const foot = (name, p) => ({ name, path: p, nav: false, foot: true });
  const pages = [
    [nav('ホーム', '/home'), nav('設定', '/settings'), nav('プライバシー設定', '/privacy-settings'), { name: 'ログアウト', path: null, nav: true }, plain('お知らせ', '/news'), plain('詳しく', '/detail'), foot('利用規約', '/terms'), foot('プライバシーポリシー', '/privacy')],
    [nav('ホーム', '/home'), plain('お知らせ', '/news'), foot('利用規約', '/terms'), foot('プライバシーポリシー', '/privacy'), nav('ロゴ', '/home')],
    [plain('お知らせ', '/news'), foot('利用規約', '/terms')],
  ];
  assert.deepStrictEqual(menusOf(pages, ['/home', '/settings', '/news']), [
    { name: 'ホーム', path: '/home', opened: true },
    { name: '設定', path: '/settings', opened: true },
    { name: 'プライバシー設定', path: '/privacy-settings', opened: false },
    { name: 'お知らせ', path: '/news', opened: true },
  ]);
  // 1 ページだけの探索では、ナビの中のリンクだけ
  assert.deepStrictEqual(menusOf([[plain('お知らせ', '/news'), nav('ホーム', '/home')]], ['/']).map((m) => m.name), ['ホーム']);
});

// ---------------------------------------------------------------- B: 動画の長さの上限と titleCard

test('B 長さの上限: CONST（1 本 150 秒・合計 300 秒・タイトル 2.5 秒）・titleCard は true か false・既定は出す', async () => {
  const { CONST, validateScenario, loadScenario, titleSecOf } = await lib();
  assert.strictEqual(CONST.maxVideoSecCap, 150);
  assert.strictEqual(CONST.maxVideosTotalSec, 300);
  assert.strictEqual(CONST.titleCardSec, 2.5);
  assert.strictEqual(CONST.maxVideoSec, 45, '省略の既定は 45 秒のまま');
  assert.strictEqual(titleSecOf({}), 2.5);
  assert.strictEqual(titleSecOf({ titleCard: false }), 0);
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.video.titleCard = 'no';
  assert.ok(validateScenario(s).some((e) => e.key === 'titleCard'), 'titleCard は boolean');
  s.video.titleCard = false;
  s.video.maxSec = 150;
  assert.deepStrictEqual(validateScenario(s), []);
  delete s.video.titleCard;
  assert.ok(validateScenario(s).some((e) => e.key === 'maxSec' && /147\.5 以下/.test(e.message)), 'タイトルありなら 147.5 まで');
  s.video.maxSec = 120;
  const dir = tmpDir('v036-load');
  writeScenario(dir, s);
  assert.strictEqual(loadScenario(dir).video.titleCard, true, '書かなければ出す');
});

test('B 台本（架空の貸し出しの 2 本）を 1 本 140 秒にしても通る（合計 285 秒）・3 本目を足して 300 秒を超えると NG', async () => {
  const { validateScenario } = await lib();
  const s = readJson(path.join(FIXTURES, 'lending-v034.scenario.json'));
  const hosts = [new URL(s.app.baseUrl).hostname];
  for (const v of s.videos) v.maxSec = 140;
  assert.deepStrictEqual(validateScenario(s, { hosts }), []);
  s.guide.chapters.push({ title: 'その他', cuts: ['01-login'] });
  s.videos.push({ ...s.videos[0], id: 'third', chapter: 3, maxSec: 10 });
  assert.deepStrictEqual(validateScenario(s, { hosts }), [], '142.5 × 2 ＋ 12.5 ＝ 297.5 秒は OK');
  s.videos[2].maxSec = 20;
  assert.ok(validateScenario(s, { hosts }).some((e) => e.where === 'videos' && e.key === 'maxSec' && /307\.5 秒で、300 秒を超えます/.test(e.message)), '142.5 × 2 ＋ 22.5 ＝ 307.5 秒は NG');
});

// ---------------------------------------------------------------- E: 冒頭のタイトルの画面（mux の録画を使う検査は mux.test.js・探索の検査は explore.test.js。同時に動くテストの数を増やさないため）

test('E titleCardText: 章ごとの動画は title と下にガイドの名前・1 本の video はガイドの名前と下にアプリの名前', async () => {
  const { titleCardText } = await muxMod();
  const sc = { videoMode: 'multi', guide: { title: '貸し出しの動作確認ガイド' }, app: { name: '貸し出しアプリ' } };
  assert.deepStrictEqual(titleCardText(sc, { title: '会員の使い方の流れ' }), { title: '会員の使い方の流れ', sub: '貸し出しの動作確認ガイド' });
  assert.deepStrictEqual(titleCardText({ ...sc, videoMode: 'single' }, { slug: 'x' }), { title: '貸し出しの動作確認ガイド', sub: '貸し出しアプリ' });
  assert.deepStrictEqual(titleCardText({ videoMode: 'single', guide: { title: 'A' }, app: { name: 'A' } }, {}), { title: 'A', sub: '' });
});

test('E ソース: タイトルの画面は ffmpeg の drawtext を使わず Playwright で描く', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'mux.mjs'), 'utf8');
  assert.ok(!src.includes('drawtext='), 'drawtext を使わない');
  assert.match(src, /async function renderTitlePng\(/);
});

// ---------------------------------------------------------------- F: 声の無い手順が 2 つ以上続く注意

function silentVideoScenario(steps) {
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/' }] } };
  s.forbid = { buttons: ['削除'] };
  s.cuts = [{ slug: '01-v', role: 'viewer', title: '画面', steps: [{ do: 'goto', path: '/' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-v'] }] };
  delete s.video;
  s.videos = [{ id: 'gym', chapter: 1, title: '画面', role: 'viewer', maxSec: 40, voice, steps }];
  return s;
}
const silentLines = (out) => out.split('\n').filter((l) => l.includes('声の無い手順が'));

test('F validate: 声のあと「声の無い goto → 声の無い point」（0.3.5 の予行の gym の形）で「注意:」・1 つの say にまとめるか片方に say', () => {
  const dir = tmpDir('v036-f-warn');
  writeScenario(dir, silentVideoScenario([
    { sleep: 0.3, do: 'goto', path: '/' },
    { say: '予約が完了しました。', do: 'point', target: { role: 'heading', name: '完了' } },
    { sleep: 1, do: 'goto', path: '/reserve/history' },
    { sleep: 1, do: 'point', target: { role: 'heading', name: '予約履歴' } },
    { say: '予約履歴で確かめられます。', do: 'point', target: { role: 'heading', name: '予約履歴' } },
  ]));
  const v = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(v.status, 0, v.out);
  const lines = silentLines(v.out);
  assert.strictEqual(lines.length, 1, v.out);
  assert.match(lines[0], /^注意: videos\[gym\]\.steps\[2\]: 動画 gym の steps\[2\]〜steps\[3\] は声の無い手順が 2 つ続きます（goto・point）。.*1 つの say にまとめるか、片方に say を付けてください/);
});

test('F validate: 声の無い click → sleep だけ・3 つ続く形も拾う／最初の無言の goto・待つだけの waitFor は数えない', () => {
  const cases = [
    [[{ sleep: 0.3, do: 'goto', path: '/' }, { say: 'a', do: 'point', target: { role: 'heading', name: 'x' } }, { sleep: 1, do: 'click', target: { role: 'link', name: 'y' } }, { sleep: 1 }], /steps\[2\]〜steps\[3\] は声の無い手順が 2 つ続きます（click・sleep）/],
    [[{ sleep: 0.3, do: 'goto', path: '/' }, { say: 'a', do: 'point', target: { role: 'heading', name: 'x' } }, { sleep: 1, do: 'click', target: { role: 'link', name: 'y' } }, { sleep: 1, do: 'point', target: { role: 'heading', name: 'z' } }, { sleep: 1, do: 'point', target: { role: 'heading', name: 'w' } }], /steps\[2\]〜steps\[4\] は声の無い手順が 3 つ続きます/],
  ];
  for (const [steps, re] of cases) {
    const dir = tmpDir('v036-f-cases');
    writeScenario(dir, silentVideoScenario(steps));
    const lines = silentLines(run('lib.mjs', ['validate', '--studio', dir]).out);
    assert.strictEqual(lines.length, 1, JSON.stringify(steps));
    assert.match(lines[0], re);
  }
  // 数えない: 最初の無言の goto の次に声の無いログインの click（1 つだけ）・声の無い手順のあいだの waitFor は数えないが続きも切らない
  const ok = tmpDir('v036-f-ok');
  writeScenario(ok, silentVideoScenario([
    { sleep: 0.3, do: 'goto', path: '/' },
    { sleep: 1, do: 'click', target: { role: 'link', name: 'y' } },
    { say: 'a', do: 'waitFor', path: '/y' },
    { sleep: 1, do: 'point', target: { role: 'heading', name: 'z' } },
    { say: 'b', do: 'point', target: { role: 'heading', name: 'w' } },
  ]));
  assert.deepStrictEqual(silentLines(run('lib.mjs', ['validate', '--studio', ok]).out), []);
});

// ---------------------------------------------------------------- 版と文書

// 0.4.0 で版を上げた（旧=VERSION 0.3.9・「0.3.9 より前なら」）。その前に 0.3.9 で版を上げた（旧=VERSION 0.3.8・「0.3.8 より前なら」）。その前に 0.3.8 で版を上げた（旧=VERSION 0.3.7・「0.3.7 より前なら」。その前=0.3.6）。0.4.0 の版の検査は v040-pick-date.test.js
test('版: VERSION は 0.4.0・SKILL.md の版の確認も 0.4.0（0.4.0 で上げた）・180 行以下・1 行 350 文字以下', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.5 より前なら/);
  const lines = skill.split('\n');
  assert.ok(lines.length <= 180, `${lines.length} 行`);
  for (const [i, l] of lines.entries()) assert.ok([...l].length <= 350, `${i + 1} 行目`);
});

test('SKILL.md: メニューは一通り（そのほかのメニュー・1 役 15 カット・入れなかったメニュー・範囲が書かれていればそれに従う）・動画も一通り・上限 150 秒／300 秒・titleCard', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  for (const w of ['**メニューは一通り入れる**', '「そのほかのメニュー」として 1 画面 1 カット', '**1 役 15 カットまで**', '報告の「入れなかったメニュー」に名前を出す', '「〇〇だけ」「ざっとでいい」', '**動画もその役のメニューを一通り巡る**', '1 本 150 秒・全部で 300 秒まで', '`"titleCard": false`', '入れなかったメニュー（役ごとに名前と理由。無ければ「なし」）', '声の無い手順は 2 つ続けない']) {
    assert.ok(skill.includes(w), `SKILL.md に ${w}`);
  }
  assert.doesNotMatch(skill, /合計 90 秒/);
  assert.doesNotMatch(skill, /説明に当たらないページ（利用規約など）はカットにしない/);
  assert.doesNotMatch(skill, /最大 12）/);
  assert.doesNotMatch(skill, /1 本 5 文以内/);
});

test('scenario.md: メニューの決まり（8 章）・タイトルの画面と一通り巡る（9 章）・合計 300 秒・声の無い手順・CONST の新しい値・付録の新しい関数', () => {
  const md = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  for (const w of ['**メニューは一通り入れる**（0.3.6。既定）', '**1 役のカットは 15 枚まで**', '**冒頭のタイトルの画面**（0.3.6）', '**動画もその役のメニューを一通り巡る**（0.3.6。既定）', '**1 本 150 秒まで**', '**300 秒まで**', '`titleCard`', 'maxVideoSecCap: 150, maxVideosTotalSec: 300, titleCardSec: 2.5, titleCardFadeSec: 0.4, maxCutsPerRole: 15', 'exploreMaxPages: 24, exploreDepth: 3, exploreBudgetSec: 120', '`exploreMenus(studio)`', '`menuWarnings(obj, exploreMenus の戻り値)`', '`titleSecOf(video)`', 'menus[{ name, path, opened }]', '`menusOf(']) {
    assert.ok(md.includes(w), `scenario.md に ${w}`);
  }
  assert.doesNotMatch(md, /\*\*90 秒まで\*\*/);
});
