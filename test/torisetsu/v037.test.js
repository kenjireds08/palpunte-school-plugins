#!/usr/bin/env node
/**
 * 0.3.7 のテスト: (1) 空白を含むパス（Windows の C:\Users\Taro Yamada など）でも「次にすること」のコマンドがそのまま打てる
 * （パスは二重引用符で囲む）・(2) 送り直しで確定のボタンをもう一度押さない（work/confirmed/ の記録と、押す前の止め方）・版 0.3.7。
 *
 * 実行: node --test test/torisetsu/v037.test.js（ブラウザも ffmpeg も使わない検査だけ）
 *   ブラウザを使う検査（1 回目は押せて記録が残る・2 回目は押す前に止まる・名前の無い対象は押す直前に止まる）は、
 *   同時に動くテストのファイルを増やさないよう、既存のファイルの末尾に置いた: shoot.test.js と record.test.js の「0.3.7 B」。
 *   ここでは、道具の置き場に Playwright が無い作業フォルダで、記録があれば終了コード 3（ブラウザを開く前に止まる）・
 *   記録が無ければ終了コード 4（Playwright が無いので、その先＝ブラウザを開くところまで進んだ）で、止まる場所を確かめる。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, EMPTY_TOOLS, exampleScenario, writeScenario, readJson, run } = require('./helpers.js');

const lib = () => import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);
/** 空白を含む一時フォルダ（ユーザー名に空白がある PC の形） */
const spaced = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), `torisetsu ${prefix} Taro Yamada-`));
const RESERVE = 'この内容で予約する';

/** 1 カット（確定を押す）・動画 1 本（確定を押す）の台本を置いた作業フォルダ（Playwright は無い） */
function confirmStudio(dir) {
  const s = exampleScenario('http://127.0.0.1:9/');
  s.app.press = 'main';
  s.app.allowConfirm = [RESERVE];
  delete s.roles.staff;
  s.cuts = [
    { slug: '01-reserved', role: 'customer', title: '予約の完了', steps: [{ do: 'goto', path: '/slow-reserve' }, { do: 'click', target: { role: 'button', name: RESERVE } }, { do: 'waitFor', target: { role: 'heading', name: '予約が完了しました' } }] },
    { slug: '02-history', role: 'customer', title: '履歴', steps: [{ do: 'goto', path: '/items' }] },
  ];
  s.guide.chapters = [{ title: '章', cuts: ['01-reserved', '02-history'] }];
  s.video = {
    slug: 'rec',
    role: 'customer',
    fresh: true,
    voice: { character: 'テスト太郎', style: 'ノーマル' },
    steps: [
      { say: '確認の画面です。', do: 'goto', path: '/slow-reserve' },
      { sleep: 3.0, do: 'click', target: { role: 'button', name: RESERVE } },
    ],
  };
  writeScenario(dir, s);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'narration.json'), JSON.stringify({ voice: { engine: 'voicevox', character: 'テスト太郎', style: 'ノーマル', styleId: 101 }, lines: [{ index: 0, say: '確認の画面です。', sec: 1.5, wav: 'work/tts/01.wav' }], totalSec: 4.5 }));
  return s;
}

/** 前の回に押した記録を、道具と同じ関数で置く */
async function seed(dir, tool, slug, role = 'customer') {
  const m = await lib();
  return m.addConfirmRecord(dir, tool, { slug, role, button: RESERVE, line: `確定を押しました: ${slug} の「${RESERVE}」（アプリが受け付けました。データが 1 件できています）`, at: new Date('2026-10-13T01:02:03Z') });
}

// ---------------------------------------------------------------- (1) 空白を含むパス

test('1 空白入りのパス: check.mjs の「次にすること」の npm install は --prefix "<道具の置き場>"・chromium の行・「このあと Claude が使う道具」は node "<絶対パス>"', () => {
  const tools = spaced('tools');
  const studio = path.join(spaced('studio'), 'torisetsu');
  const r = run('check.mjs', ['--studio', studio], { env: { TORISETSU_TOOLS: tools, TORISETSU_VOICE_BASE_URL: 'http://127.0.0.1:9' } });
  assert.strictEqual(r.status, 1, r.out);
  const rows = Object.fromEntries(r.stdout.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| 道具') && !l.startsWith('|---')).map((l) => l.slice(2, -2).split(' | ')).map((x) => [x[0], x]));
  const npm = `npm install --prefix "${tools}" --save-dev --save-exact playwright@1.61.1 ffmpeg-static`;
  assert.ok(tools.includes(' '), '空白を含むフォルダで確かめる');
  assert.strictEqual(rows.playwright[3], npm);
  assert.strictEqual(rows.ffmpeg[3], npm);
  const lines = r.stdout.split('\n');
  const at = lines.indexOf('このあと Claude が使う道具:');
  const cmds = lines.slice(at + 1, at + 7);
  for (const c of cmds) {
    assert.match(c, /^node "[^"]+\.mjs"$/, c);
    assert.ok(fs.existsSync(c.slice(6, -1)), c);
  }
});

test('1 lib: quotePath・NPM_INSTALL_LINE・chromiumInstallLine はパスを二重引用符で囲む（空白入りでも 1 つの引数）', async () => {
  const m = await lib();
  const dir = path.join('C:', 'Users', 'Taro Yamada', 'claude-code-projects', 'guide-studio');
  assert.strictEqual(m.quotePath(dir), `"${dir}"`);
  assert.strictEqual(m.NPM_INSTALL_LINE(dir), `npm install --prefix "${dir}" --save-dev --save-exact playwright@1.61.1 ffmpeg-static`);
  const prev = process.env.TORISETSU_TOOLS;
  const tools = spaced('tools2');
  process.env.TORISETSU_TOOLS = tools;
  try {
    assert.strictEqual(m.chromiumInstallLine(spaced('s')), `node "${path.join(tools, 'node_modules', 'playwright', 'cli.js')}" install chromium`);
  } finally {
    process.env.TORISETSU_TOOLS = prev;
  }
});

test('1 空白入りの作業フォルダ: record の「次にすること」は node "<narrate.mjs>" --studio "<作業フォルダ>"', () => {
  const studio = spaced('rec');
  confirmStudio(studio);
  fs.rmSync(path.join(studio, 'work', 'narration.json'));
  const r = run('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 2, r.out);
  assert.ok(r.stderr.includes(`先に声を作ってください: node "${path.join(SCRIPTS, 'narrate.mjs')}" --studio "${studio}"`), r.stderr);
});

test('1 ソース: 道具が出すコマンドのパスは quotePath を通す（引用符の無い node ${…} ・--prefix ${…}・--studio ${studio} が 0 件）', () => {
  for (const f of fs.readdirSync(SCRIPTS).filter((x) => x.endsWith('.mjs'))) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    assert.doesNotMatch(src, /node \$\{(?!quotePath\()/, `${f}: node \${…} を quotePath で囲んでいません`);
    assert.doesNotMatch(src, /--prefix \$\{(?!quotePath\()/, `${f}: --prefix`);
    assert.doesNotMatch(src, /--studio \$\{studio\}/, `${f}: --studio`);
  }
});

// ---------------------------------------------------------------- (2) 確定の記録

test('2 lib: 記録を足す・読む（work/confirmed/<道具>-<slug>.json・役・ボタン・時刻・行）・名前は空白と全角半角をそろえて比べる・無ければ null', async () => {
  const m = await lib();
  const studio = spaced('lib');
  assert.strictEqual(m.CONFIRMED_DIR, 'confirmed');
  assert.strictEqual(m.readConfirmRecord(studio, 'shoot', '01-reserved'), null);
  const file = await seed(studio, 'shoot', '01-reserved');
  assert.strictEqual(file, path.join(studio, 'work', 'confirmed', 'shoot-01-reserved.json'));
  assert.strictEqual(m.confirmRecordFile(studio, 'record', 'rec'), path.join(studio, 'work', 'confirmed', 'record-rec.json'));
  const rec = m.readConfirmRecord(studio, 'shoot', '01-reserved');
  assert.deepStrictEqual(rec.presses.map((x) => x.button), [RESERVE]);
  assert.strictEqual(rec.role, 'customer');
  assert.strictEqual(rec.presses[0].at, '2026-10-13T01:02:03.000Z');
  assert.match(rec.presses[0].line, /^確定を押しました: 01-reserved の/);
  assert.ok(m.recordedPress(rec, 'この内容で　予約する'), '全角の空白はそろえて比べる');
  assert.strictEqual(m.recordedPress(rec, '予約を取り消す'), null);
  assert.strictEqual(m.recordedPress(null, RESERVE), null);
  // 道具ごと・カットごとに分ける（撮影の 1 件と動画の 1 件は別）
  assert.strictEqual(m.readConfirmRecord(studio, 'record', '01-reserved'), null);
  assert.strictEqual(m.readConfirmRecord(studio, 'shoot', '02-history'), null);
  // 2 件目は足す（同じファイル）
  m.addConfirmRecord(studio, 'shoot', { slug: '01-reserved', role: 'customer', button: '保存する', line: 'x' });
  assert.deepStrictEqual(m.readConfirmRecord(studio, 'shoot', '01-reserved').presses.map((x) => x.button), [RESERVE, '保存する']);
});

test('2 lib: 読めない記録は押したか分からないので終了コード 3（記録の場所を消す次の一手）', async () => {
  const m = await lib();
  const studio = spaced('bad');
  const f = m.confirmRecordFile(studio, 'shoot', '01-reserved');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, '{ 壊れた');
  assert.throws(() => m.readConfirmRecord(studio, 'shoot', '01-reserved'), (e) => e.code === 3 && /押す前に止めました/.test(e.message) && e.hint.includes(`"${f}"`));
});

test('2 lib: stepsPressRecorded は台本の click・clickFirst の名前（name・text・hasText・nameMatches）と記録を照らす。名前の無い対象・押さない手順は当てない', async () => {
  const m = await lib();
  const rec = { tool: 'shoot', slug: 'x', role: 'customer', presses: [{ button: RESERVE, at: '', line: '' }] };
  assert.ok(m.stepsPressRecorded([{ do: 'click', target: { role: 'button', name: RESERVE } }], rec));
  assert.ok(m.stepsPressRecorded([{ do: 'click', target: { text: RESERVE } }], rec));
  assert.ok(m.stepsPressRecorded([{ do: 'click', target: { role: 'button', hasText: RESERVE } }], rec));
  assert.ok(m.stepsPressRecorded([{ do: 'clickFirst', target: { role: 'button' }, nameMatches: '予約する$' }], rec));
  assert.strictEqual(m.stepsPressRecorded([{ do: 'click', target: { css: '#ok' } }], rec), null, '名前の無い対象は押す直前に照らす');
  assert.strictEqual(m.stepsPressRecorded([{ do: 'point', target: { role: 'button', name: RESERVE } }], rec), null, 'point は押さない');
  assert.strictEqual(m.stepsPressRecorded([{ do: 'click', target: { role: 'button', name: '次へ' } }], rec), null);
  assert.strictEqual(m.stepsPressRecorded([{ do: 'click', target: { role: 'button', name: RESERVE } }], null), null, '記録が無ければ当てない');
});

test('2 lib: 原因の 1 行は「前の回で「…」を押してデータを作っています」「もう一度押すと同じデータが増えます」', async () => {
  const m = await lib();
  const msg = m.confirmAgainMessage('cuts[01-reserved]', { button: RESERVE, at: '2026-10-13T01:02:03Z' });
  assert.strictEqual(msg.split('\n').length, 1);
  assert.match(msg, /^cuts\[01-reserved\]: 前の回で「この内容で予約する」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました（2026\/10\/13 10:02:03 に押しました）$/);
});

test('2 shoot: 記録があれば、ブラウザを開く前に終了コード 3（state・output・session はそのまま）。画像があれば (a) 画像のまま先へ（まだ無いカットだけ --only）を先に・(b) を後に', async () => {
  const studio = spaced('shoot');
  confirmStudio(studio);
  // 記録が無ければ、確かめを通ってブラウザを開くところ（Playwright が無いので終了コード 4）まで進む
  const r0 = run('shoot.mjs', ['--studio', studio]);
  assert.strictEqual(r0.status, 4, r0.out);
  await seed(studio, 'shoot', '01-reserved');
  for (const d of ['state', 'output']) fs.mkdirSync(path.join(studio, d), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'customer.json'), '{}');
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{"customerName":"利用者 001"}');
  fs.writeFileSync(path.join(studio, 'output', '01-reserved.png'), 'png');
  const r = run('shoot.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 3, r.out);
  const [first] = r.stderr.split('\n');
  assert.match(first, /^cuts\[01-reserved\]: 前の回で「この内容で予約する」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました（.+ に押しました）$/);
  assert.match(r.stderr, /ブラウザは開いていません/);
  assert.match(r.stderr, /^確定はこの回では押していません（データは作っていません）$/m);
  const hint = r.stderr.split('\n').find((l) => l.startsWith('次にすること: '));
  assert.ok(hint, r.stderr);
  const a = hint.indexOf('(a) ');
  const b = hint.indexOf('(b) ');
  assert.ok(a > 0 && b > a, `(a) が先・(b) が後: ${hint}`);
  assert.ok(hint.includes(`node "${path.join(SCRIPTS, 'shoot.mjs')}" --only 02-history`), `まだ無い画像だけを撮る: ${hint}`);
  assert.ok(!hint.includes('--only 01-reserved'), '記録のあるカットは撮り直さない');
  assert.ok(hint.includes(`"${path.join(studio, 'work', 'confirmed', 'shoot-01-reserved.json')}"`), '消す記録の場所（引用符つき）');
  // 何も捨てていない
  assert.ok(fs.existsSync(path.join(studio, 'state', 'customer.json')), 'ログインの状態を捨てた');
  assert.deepStrictEqual(readJson(path.join(studio, 'state', 'session.json')), { customerName: '利用者 001' });
  assert.ok(fs.existsSync(path.join(studio, 'output', '01-reserved.png')));
  // 全部の画像があれば、次は build
  fs.writeFileSync(path.join(studio, 'output', '02-history.png'), 'png');
  const r2 = run('shoot.mjs', ['--studio', studio]);
  assert.strictEqual(r2.status, 3, r2.out);
  assert.ok(r2.stderr.includes(`次は node "${path.join(SCRIPTS, 'build.mjs')}"`), r2.stderr);
  // --only でそのカットだけ撮り直すときも止まる。ほかのカットだけなら止めない（終了コード 4＝ブラウザを開くところまで進む）
  assert.strictEqual(run('shoot.mjs', ['--studio', studio, '--only', '01']).status, 3);
  assert.strictEqual(run('shoot.mjs', ['--studio', studio, '--only', '02-history']).status, 4);
});

test('2 shoot: 記録のあるカットの画像が無ければ (b) だけ（データと記録を消して撮り直す）', async () => {
  const studio = spaced('shootb');
  confirmStudio(studio);
  await seed(studio, 'shoot', '01-reserved');
  const r = run('shoot.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 3, r.out);
  const hint = r.stderr.split('\n').find((l) => l.startsWith('次にすること: '));
  assert.ok(!hint.includes('(a) '), hint);
  assert.match(hint, /撮り直すしかありません: アプリで前の回に作られたデータ（予約など）を消してから、Finder／エクスプローラーで記録 ".+shoot-01-reserved\.json" を削除して、同じ依頼文をもう一度送ってください$/);
});

test('2 shoot: 台本のそのカットが押さない形に直されていれば（marks の枠だけ）、記録があっても止めない', async () => {
  const studio = spaced('shootfixed');
  const s = confirmStudio(studio);
  s.cuts[0].steps = [{ do: 'goto', path: '/slow-reserve' }];
  s.cuts[0].marks = [{ target: { role: 'button', name: RESERVE }, label: 'ここを押すと予約できます。' }];
  s.video.steps[1] = { sleep: 3.0, do: 'point', target: { role: 'button', name: RESERVE } };
  s.app.press = 'none';
  s.app.allowConfirm = [];
  writeScenario(studio, s);
  await seed(studio, 'shoot', '01-reserved');
  const r = run('shoot.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 4, r.out);
});

test('2 record: 記録があれば、ブラウザを開く前に終了コード 3（.webm はそのまま）。動画があれば (a) 次は mux・(b) を後に。無ければ (b) だけ', async () => {
  const studio = spaced('record');
  confirmStudio(studio);
  const r0 = run('record.mjs', ['--studio', studio]);
  assert.strictEqual(r0.status, 4, r0.out);
  await seed(studio, 'record', 'rec');
  const rb = run('record.mjs', ['--studio', studio]);
  assert.strictEqual(rb.status, 3, rb.out);
  assert.match(rb.stderr.split('\n')[0], /^video\.steps: 前の回で「この内容で予約する」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました（.+ に押しました）$/);
  assert.match(rb.stderr, /録り直すしかありません/);
  fs.writeFileSync(path.join(studio, 'work', 'rec.webm'), 'webm');
  const r = run('record.mjs', ['--studio', studio]);
  assert.strictEqual(r.status, 3, r.out);
  const hint = r.stderr.split('\n').find((l) => l.startsWith('次にすること: '));
  assert.ok(hint.indexOf('(a) ') > 0 && hint.indexOf('(b) ') > hint.indexOf('(a) '), hint);
  assert.ok(hint.includes(`次は node "${path.join(SCRIPTS, 'mux.mjs')}" --studio "${studio}"`), hint);
  assert.ok(hint.includes(`"${path.join(studio, 'work', 'confirmed', 'record-rec.json')}"`), hint);
  assert.ok(fs.existsSync(path.join(studio, 'work', 'rec.webm')), '.webm を消した');
  // 撮影の記録（shoot）は録画を止めない（画像の 1 件と動画の 1 件は別の決まり）
  const other = spaced('record2');
  confirmStudio(other);
  await seed(other, 'shoot', '01-reserved');
  assert.strictEqual(run('record.mjs', ['--studio', other]).status, 4);
});

test('2 ソース: shoot・record は確定を押した直後（afterClick）に記録し、ブラウザを開く前（launchBrowser より前）に記録と照らし、押す直前（beforeClick）にも照らす。全部撮るときも記録を消さない', () => {
  for (const f of ['shoot.mjs', 'record.mjs']) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    const tool = f.replace('.mjs', '');
    assert.ok(src.includes(`addConfirmRecord(studio, "${tool}"`), `${f}: 記録を書いていません`);
    assert.match(src, /afterClick: \([^)]*\) => \{[\s\S]{0,400}?addConfirmRecord\(/, `${f}: afterClick の中で書いていません`);
    assert.match(src, /beforeClick: /, `${f}: 押す直前に照らしていません`);
    const pre = src.indexOf('stepsPressRecorded(');
    const launch = src.indexOf('await launchBrowser(');
    assert.ok(pre > 0 && launch > pre, `${f}: ブラウザを開く前に照らしていません`);
    assert.ok(!/rmSync\([^)]*CONFIRMED_DIR|confirmed["']\)?, \{ recursive/.test(src), `${f}: 記録を消しています`);
  }
  const lib = fs.readFileSync(path.join(SCRIPTS, 'lib.mjs'), 'utf8');
  assert.match(lib, /if \(ctx\.hooks\?\.beforeClick\) await ctx\.hooks\.beforeClick\(\{ step: st, index, name: name0 \}\);\n\s*await hook\(l\);/, 'click: 押す直前（カーソルの見せ方より前）');
  assert.match(lib, /if \(ctx\.hooks\?\.beforeClick\) await ctx\.hooks\.beforeClick\(\{ step: st, index, name \}\);\n\s*await hook\(l\);\n\s*requestTracker\(page\);\n\s*const since = Date\.now\(\);\n\s*await l\.click\(\);/, 'clickFirst: 押す直前');
});

// ---------------------------------------------------------------- 版と文書

// 0.4.0 で版を上げた（旧=VERSION 0.3.9・「0.3.9 より前なら」）。その前に 0.3.9 で版を上げた（旧=VERSION 0.3.8・「0.3.8 より前なら」）。その前に 0.3.8 で版を上げた（旧=VERSION 0.3.7・「0.3.7 より前なら」）。0.4.0 の版の検査は v040-pick-date.test.js
test('版: VERSION は 0.4.0・SKILL.md の版の確認も 0.4.0（0.4.0 で上げた）・180 行以下・1 行 350 文字以下', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.6 より前なら/);
  const lines = skill.split('\n');
  assert.ok(lines.length <= 180, `${lines.length} 行`);
  for (const [i, l] of lines.entries()) assert.ok([...l].length <= 350, `${i + 1} 行目`);
});

test('SKILL.md: パスは必ず二重引用符で囲む（例も引用符つき）・確定の記録と送り直しの決まり', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  for (const w of [
    '**コマンドのパスは必ず二重引用符で囲む**（例 `node "<torisetsu>/scripts/check.mjs"`',
    'ユーザー名に空白がある PC で失敗するため',
    '押して書き込みが出た確定は `work/confirmed/` に記録し、次の回に同じカット・動画で同じ確定を押そうとすると、押す前に止まる（終了コード 3）',
    '次にすることの (a)（できている画像・動画のまま先へ進む）と (b)（作られたデータと記録を使う人が消してから撮り直す）をそのまま伝える。記録は Claude が消さない',
    '確定の記録（`work/confirmed/`）を消して打ち直す',
    '前の回に確定を押したカット・動画は撮り直さない',
  ]) {
    assert.ok(skill.includes(w), `SKILL.md に ${w}`);
  }
  assert.doesNotMatch(skill, /node <torisetsu>\//, '引用符の無い例が残っています');
  const gotchas = fs.readFileSync(path.join(SKILL, 'references', 'gotchas.md'), 'utf8');
  assert.ok(gotchas.includes('「前の回で「…」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました」（shoot・record・終了コード 3・0.3.7）'));
  const md = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  for (const n of ['quotePath(p)', 'chromiumInstallLine(studio)', '`CONFIRMED_DIR`', 'readConfirmRecord(studio, tool, slug)', 'addConfirmRecord(studio, tool, { slug, role, button, line })', 'recordedPress(record, name)', 'stepsPressRecorded(steps, record)', 'confirmAgainMessage(where, press)', '`beforeClick({ step, index, name })`（0.3.7）']) {
    assert.ok(md.includes(n), `scenario.md の付録に ${n}`);
  }
  assert.ok(md.includes('`npm install --prefix "<dir>" --save-dev'), 'NPM_INSTALL_LINE の形');
});

test('lib.mjs: 0.3.7 で足した公開関数・定数がすべて export されている', async () => {
  const m = await lib();
  for (const n of ['quotePath', 'chromiumInstallLine', 'CONFIRMED_DIR', 'confirmRecordFile', 'readConfirmRecord', 'addConfirmRecord', 'recordedPress', 'stepsPressRecorded', 'confirmAgainMessage']) assert.ok(n in m, n);
  assert.ok(EMPTY_TOOLS);
});
