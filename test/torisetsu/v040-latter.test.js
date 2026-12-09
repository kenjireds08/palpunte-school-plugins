#!/usr/bin/env node
/**
 * 0.4.0 後半（school-starter 1.35.0 の計画 T4〜T8）のテスト。
 *   G 間を詰める（mux）・H 読み間違い（narrate）・C 説明の深さ（validate の注意・press）・F 機能の照合・E 操作して見せる・D 仕上げの一覧
 * 実行: TORISETSU_PW_ROOT=<playwright と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040-latter.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { SKILL, SCRIPTS, PW_ROOT, PW_SKIP, studioWithPw, writeScenario, exampleScenario } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

const mod = (name) => import(pathToFileURL(path.join(SCRIPTS, name)).href);
let FF = '';
const ff = (args) => {
  const r = spawnSync(FF, args, { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, stdout: r.stdout, stderr: String(r.stderr || '') };
};
const durOf = (f) => {
  const m = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(ff(['-hide_banner', '-i', f]).stderr);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
};

test.before(() => {
  if (PW_SKIP) return;
  FF = createRequire(path.join(PW_ROOT, 'package.json'))('ffmpeg-static');
});

// ---------------------------------------------------------------- G 間を詰める

test('G silentWindows: 声と声のあいだだけ（タイトルの画面・最初の声の前・最後の声のあとは含めない）・声の前後 0.5 秒を残す・1.5 秒以下は候補にしない', async () => {
  const m = await mod('mux.mjs');
  const steps = [
    { index: 0, sec: 0.3, stretchSec: 0 }, // 無言の goto
    { index: 1, sec: 2, stretchSec: 0 }, // 声 1.1 秒
    { index: 2, sec: 4, stretchSec: 1 }, // 声の無い操作（伸びた）
    { index: 3, sec: 2, stretchSec: 0 }, // 声 1.1 秒
    { index: 4, sec: 2.2, stretchSec: 0 }, // 声 1.4 秒（すぐ前の声との間は 0.9 − 1.0 で候補にならない）
    { index: 5, sec: 6, stretchSec: 0 }, // 最後の声のあと（クレジット）は候補にしない
  ];
  const lines = [{ index: 1, sec: 2, audioSec: 1.1 }, { index: 3, sec: 2, audioSec: 1.1 }, { index: 4, sec: 2.2, audioSec: 1.4 }];
  const w = m.silentWindows(steps, lines, 2.5);
  // 声 1 は 2.8〜3.9・声 2 は 2.8+2+5=9.8 から → 候補は 4.4〜9.3 だけ
  assert.deepStrictEqual(w, [{ start: 4.4, end: 9.3 }]);
});

test('G cutRanges: 重なりの前後に 0.75 秒ずつ残して真ん中を切る・端は 0.04 秒のコマ境界・1.5 秒以下の重なりと 1 コマ未満は切らない', async () => {
  const m = await mod('mux.mjs');
  const cuts = m.cutRanges([{ start: 4.4, end: 9.3 }], [{ start: 3, end: 8.013 }, { start: 8.5, end: 9.9 }]);
  // 重なり 4.4〜8.013 → 5.15〜7.263 → 5.16〜7.24（内側へ丸め）。8.5〜9.3 は 0.8 秒で切らない
  assert.deepStrictEqual(cuts, [{ start: 5.16, end: 7.24 }]);
  for (const c of cuts) {
    assert.ok(Math.abs(c.start / 0.04 - Math.round(c.start / 0.04)) < 1e-6, `${c.start} がコマ境界でない`);
    assert.ok(Math.abs(c.end / 0.04 - Math.round(c.end / 0.04)) < 1e-6, `${c.end} がコマ境界でない`);
  }
  assert.deepStrictEqual(m.cutRanges([{ start: 0, end: 10 }], [{ start: 1, end: 2.5 }]), [], '1.5 秒ちょうどは切らない');
  assert.deepStrictEqual(m.cutRanges([{ start: 0, end: 10 }], [{ start: 1, end: 2.53 }]), [], '1 コマ未満は切らない');
});

test('G parseFreezes: freezedetect のログの形（終わりの無い区間は切り出しの最後で閉じる）', async () => {
  const m = await mod('mux.mjs');
  const log = '[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 0.02\n[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 1.48\n[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 1.5\n[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 3.5\n';
  assert.deepStrictEqual(m.parseFreezes(log, 10, 6), [{ start: 10.02, end: 11.5 }, { start: 13.5, end: 16 }]);
});

test('G syncProblem・mapAfterCuts: 映像と声の長さのずれ・声の始まりのずれ（0.04 秒を超える）・数の違いを見つける', async () => {
  const m = await mod('mux.mjs');
  const cuts = [{ start: 2, end: 4 }];
  assert.strictEqual(m.mapAfterCuts(5, cuts), 3);
  assert.strictEqual(m.mapAfterCuts(3, cuts), null);
  const ok = { videoSec: 6, audioSec: 6.02, before: [0, 5], after: [0, 3.03], cuts };
  assert.strictEqual(m.syncProblem(ok), null);
  assert.match(m.syncProblem({ ...ok, audioSec: 6.1 }), /長さが合いません/);
  assert.match(m.syncProblem({ ...ok, after: [0, 3.1] }), /2 文目の声の始まりが 0\.10 秒ずれます/);
  assert.match(m.syncProblem({ ...ok, after: [0] }), /数が/);
  assert.match(m.syncProblem({ ...ok, before: [0, 3] }), /切った区間の中/);
});

/**
 * 声 2 文のあいだに 5 秒の声の無い操作がある動画の材料を作る（タイトルの画面なし）
 * @param {'still' | 'moving'} kind 声の無い間の映像（止まっている／動いている）
 */
function trimSetup(kind) {
  const W = 640;
  const H = 360;
  const studio = studioWithPw(`trim-${kind}`);
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.video = {
    slug: 'rec', role: 'customer', fresh: true, titleCard: false, voice: { character: 'テスト太郎', style: 'ノーマル' },
    steps: [{ say: '一つ目の文です。', do: 'goto', path: '/login' }, { sleep: 5, do: 'goto', path: '/login' }, { say: '二つ目の文です。', do: 'goto', path: '/login' }],
  };
  writeScenario(studio, s);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  const src = kind === 'still' ? `smptebars=s=${W}x${H}:r=25:d=9.5` : `testsrc=s=${W}x${H}:r=25:d=9.5`;
  const r = ff(['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=0x7f7f7f:s=${W}x${H}:r=25:d=1`, '-f', 'lavfi', '-i', src,
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libvpx', '-b:v', '1M', '-t', '10.5', path.join(work, 'rec.webm')]);
  assert.strictEqual(r.status, 0, r.stderr);
  // 声: 0〜1.1 秒と 7〜8.1 秒に音（全部で 9 秒）
  const rate = 24000;
  const pcm = Buffer.alloc(9 * rate * 2);
  for (const [from, len] of [[0, 1.1], [7, 1.1]]) {
    for (let i = Math.round(from * rate); i < Math.round((from + len) * rate); i++) pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * i) / rate) * 0.08 * 32767), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path.join(work, 'rec.wav'), Buffer.concat([h, pcm]));
  const lines = [{ index: 0, say: '一つ目の文です。', sec: 2, wav: 'work/tts/01.wav', audioSec: 1.1 }, { index: 2, say: '二つ目の文です。', sec: 2, wav: 'work/tts/02.wav', audioSec: 1.1 }];
  fs.writeFileSync(path.join(work, 'narration.json'), JSON.stringify({ voice: { engine: 'voicevox', character: 'テスト太郎', style: 'ノーマル', styleId: 101 }, lines, totalSec: 9 }));
  fs.writeFileSync(path.join(work, 'credit.json'), JSON.stringify({ credit: 'VOICEVOX:テスト太郎' }));
  fs.writeFileSync(path.join(work, 'rec.timing.json'), JSON.stringify({ slug: 'rec', viewport: { width: W, height: H }, firstPaintSec: 1, lastStepEndSec: 10, steps: [], hideChecks: [] }));
  return { studio, work, mp4: path.join(studio, 'output', 'rec.mp4') };
}

/** 声の始まり（-40dB の無音が終わる時刻） */
function onsets(file) {
  const r = ff(['-hide_banner', '-i', file, '-vn', '-af', 'silencedetect=n=-40dB:d=0.3', '-f', 'null', '-']);
  return [...r.stderr.matchAll(/silence_end:\s*(\d+(?:\.\d+)?)/g)].map((x) => Number(x[1]));
}

test('G mux: 声も動きも無い 5 秒を 1.5 秒まで詰める・映像と声を同じ区間で切る（長さが 0.04 秒以内で一致・2 文目の声が切った秒だけ前へ）・trim.json', { skip: PW_SKIP }, async () => {
  const c = trimSetup('still');
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /詰めた間: 1 か所・合計 3\.\d\d 秒/);
  const trim = JSON.parse(fs.readFileSync(path.join(c.work, 'rec.trim.json'), 'utf8'));
  assert.strictEqual(trim.cuts.length, 1);
  // 声の無い区間は 1.6〜6.5 → 前後 0.75 秒を残す → 2.36〜5.72（3.36 秒）
  assert.ok(Math.abs(trim.cutSec - 3.36) < 0.09, `切った秒 ${trim.cutSec}`);
  const d = durOf(c.mp4);
  assert.ok(Math.abs(d - (9 - trim.cutSec)) < 0.1, `詰めたあとの長さ ${d}`);
  const m = await mod('mux.mjs');
  const vs = m.streamSec(FF, c.mp4, 'v');
  const as = m.streamSec(FF, c.mp4, 'a');
  assert.ok(Math.abs(vs - as) <= 0.04 + 1e-9, `映像 ${vs} 秒・声 ${as} 秒`);
  const on = onsets(c.mp4);
  assert.ok(on.length >= 1 && Math.abs(on[0] - (7 - trim.cutSec)) < 0.06, `2 文目の声の始まり ${on.join(',')}（予定 ${7 - trim.cutSec}）`);
  assert.deepStrictEqual(fs.readdirSync(c.work).filter((f) => f.startsWith('.')), [], '一時ファイルが残っています');
});

test('G mux: 声の無い間でも映像が動いていれば切らない（詰めた間: なし・長さはそのまま）', { skip: PW_SKIP }, async () => {
  const c = trimSetup('moving');
  const r = await runAsync('mux.mjs', ['--studio', c.studio]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /詰めた間: なし/);
  assert.ok(!fs.existsSync(path.join(c.work, 'rec.trim.json')));
  const d = durOf(c.mp4);
  assert.ok(Math.abs(d - 9) < 0.1, `長さ ${d}`);
});

// ---------------------------------------------------------------- C 説明の深さ・F 機能の照合

test('C sentenceWarnings: 講師が直した 3 組（直す前は注意・直したあとは 0 件）。枠の文・caption・声の文のどれでも', async () => {
  const lib = await mod('lib.mjs');
  const base = exampleScenario('http://127.0.0.1:3000/');
  const withTexts = (label, caption, say) => {
    const s = structuredClone(base);
    s.cuts[0].marks = [{ target: { role: 'button', name: '電話で受けた予約を追加' }, label }];
    s.cuts[0].caption = caption;
    s.video.steps[2].say = say;
    return s;
  };
  const bad = lib.sentenceWarnings(withTexts('電話で受けた予約はこのボタンから入れます', 'ここから記録と写真を残します', 'お客さんの行を押すと、カルテが開きます'));
  assert.strictEqual(bad.length, 3, JSON.stringify(bad));
  assert.match(bad[0].where, /caption/);
  assert.match(bad[0].message, /説明「ここから記録と写真を残します」に、何ができるかを足してください/);
  assert.match(bad[1].message, /「電話で受けた予約を追加」の説明「電話で受けた予約はこのボタンから入れます」に、何ができるかを足してください/);
  assert.match(bad[2].message, /「行」は、押すものの名前で書いてください（例「お客さんの名前を押すと」）/);
  const good = lib.sentenceWarnings(withTexts('電話で受けた予約は、このボタンから追加できます', '施術のあとは『今日の記録を書く』ボタンから、写真と施術の内容を記録できます', 'お客さんの名前を押すと、カルテが開きます'));
  assert.deepStrictEqual(good, []);
});

test('C 手本（scenario.example.json）の文は文の注意が 0 件・「ここを押すと」を手本にしていない', async () => {
  const lib = await mod('lib.mjs');
  const ex = JSON.parse(fs.readFileSync(path.join(SKILL, 'templates', 'scenario.example.json'), 'utf8'));
  assert.deepStrictEqual(lib.sentenceWarnings(ex), []);
  assert.ok(!JSON.stringify(ex).includes('ここを押すと'));
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.ok(!skill.includes('ここを押すと'), 'SKILL.md の手本が「ここを押すと」のまま');
  assert.match(skill, /〈何をしたいとき〉は、この〈部品〉から〈できること〉/);
});

test('C ariaToggles: 同じ並びのボタン・タブのうち [pressed]・[selected] の付いたものと、ほかの選択肢', async () => {
  const lib = await mod('lib.mjs');
  const aria = ['- main:', '  - heading "予約表" [level=1]', '  - group:', '    - button "週間" [pressed]', '    - button "月間"', '  - tablist:', '    - tab "スタッフ" [selected]', '    - tab "お客さん"', '  - button "電話で受けた予約を追加"'].join('\n');
  assert.deepStrictEqual(lib.ariaToggles(aria), [{ selected: '週間', others: ['月間'] }, { selected: 'スタッフ', others: ['お客さん'] }]);
  assert.deepStrictEqual(lib.ariaToggles('- button "保存"\n- button "やめる"'), [], '選ばれた印が無ければ切り替えではない');
});

test('C・F coverageWarnings: 切り替えのもう片方・小窓・ボタンが、ガイドにも動画にも無ければ注意。押す手順・枠・guide.leftOut があれば数えない', async () => {
  const lib = await mod('lib.mjs');
  const s = exampleScenario('http://127.0.0.1:3000/');
  const ex = {
    screens: [{ dir: 'staff', path: '/staff', buttons: ['今日の記録を書く', 'ログアウト', '週間'] }],
    toggles: [{ dir: 'staff', path: '/staff', selected: '週間', others: ['月間'] }],
    dialogs: [{ dir: 'staff-press-staff', button: '山田 花子 10:00' }],
  };
  const w = lib.coverageWarnings(s, ex);
  assert.strictEqual(w.length, 3, JSON.stringify(w));
  assert.match(w[0].message, /\/staff の「月間」（いまは「週間」）/);
  assert.match(w[1].message, /押すと小窓が出るボタン（「山田 花子 10:00」）の小窓のカットがありません/);
  assert.match(w[2].message, /ボタン 2 件.*「今日の記録を書く」.*「週間」/);
  assert.ok(!w[2].message.includes('ログアウト'));
  const s2 = structuredClone(s);
  s2.cuts[2].steps.push({ do: 'click', target: { role: 'button', name: '月間' } });
  s2.cuts[2].marks.push({ n: s2.cuts[2].marks.length + 1, target: { role: 'button', name: '今日の記録を書く' }, label: '施術のあとは、このボタンから記録できます。' });
  s2.guide.leftOut = [{ name: '山田 花子 10:00', reason: '予約の名前は日で変わるので、小窓は別の予約で見せています' }, { name: '週間', reason: 'いま選ばれている表示です' }];
  assert.deepStrictEqual(lib.coverageWarnings(s2, ex), []);
  assert.deepStrictEqual(lib.validateScenario(s2), lib.validateScenario(s), 'guide.leftOut は台本に書ける');
  assert.match(JSON.stringify(lib.validateScenario({ ...s, guide: { ...s.guide, leftOut: [{ name: 'x' }] } })), /leftOut/);
});

test('C-4 viewOnlyLinkErrors: リンクで見るだけのページに入ったあとの操作は NG（goto で入るときと同じ）。最後に回せば通る', async () => {
  const lib = await mod('lib.mjs');
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.forbid.viewOnly = ['/staff/holidays'];
  s.video.steps = [
    { say: '一覧の画面です。', do: 'goto', path: '/items' },
    { say: '休日の設定では、定休日の曜日を選ぶと、その曜日が毎週お休みになります。', do: 'click', target: { role: 'link', name: '休日の設定' } },
    { say: '本の名前を押すと、詳しい内容が開きます。', do: 'click', target: { role: 'link', name: 'やさしい料理の本' } },
  ];
  const links = [{ name: '休日の設定', path: '/staff/holidays' }, { name: 'やさしい料理の本', path: '/items/1' }];
  const e = lib.viewOnlyLinkErrors(s, links);
  assert.strictEqual(e.length, 1);
  assert.strictEqual(e[0].where, 'video.steps[2]');
  assert.match(e[0].message, /リンクで入った見るだけのページ \/staff\/holidays の後に操作があります。見るだけのページの上では押さない・入れない決まりです（リンクも押せません）。別のページへは goto で移ってください（goto で出たあとは操作できます）/);
  // 1.35 T9: goto で出てからなら押してよい（直す前は goto も NG）
  s.video.steps = [s.video.steps[0], s.video.steps[1], { sleep: 1.0, do: 'goto', path: '/items' }, s.video.steps[2]];
  assert.deepStrictEqual(lib.viewOnlyLinkErrors(s, links), [], 'goto で出たあとのリンクは通る');
  s.video.steps = [s.video.steps[0], s.video.steps[1], s.video.steps[3]];
  s.video.steps = [s.video.steps[0], s.video.steps[2], s.video.steps[1]];
  assert.deepStrictEqual(lib.viewOnlyLinkErrors(s, links), []);
});

test('C-4 validate（CLI）: 探索のメニューにあるリンクで見るだけのページに入ったあとの操作で終了コード 1', async () => {
  const studio = studioWithPw('viewlink');
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.forbid.viewOnly = ['/staff/holidays'];
  s.video.steps = [
    { say: '一覧の画面です。', do: 'goto', path: '/items' },
    { say: '休日の設定では、定休日の曜日を選べます。', do: 'click', target: { role: 'link', name: '休日の設定' } },
    { say: '本の名前を押すと、詳しい内容が開きます。', do: 'click', target: { role: 'link', name: 'やさしい料理の本' } },
  ];
  writeScenario(studio, s);
  const ex = path.join(studio, 'work', 'explore', 'customer');
  fs.mkdirSync(ex, { recursive: true });
  fs.writeFileSync(path.join(ex, 'summary.json'), JSON.stringify({ pages: [], menus: [{ name: '休日の設定', path: '/staff/holidays', opened: true }] }));
  const r = await runAsync('lib.mjs', ['validate', '--studio', studio]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stderr, /video\.steps\[2\] キー do: .*リンクで入った見るだけのページ/);
});

test('C press: 語彙に press（key は "Escape" だけ）。ほかのキーは NG', async () => {
  const lib = await mod('lib.mjs');
  assert.ok(lib.VERBS.includes('press'));
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.video.steps.push({ say: '小窓は、エスケープのキーで閉じられます。', do: 'press', key: 'Escape' });
  assert.deepStrictEqual(lib.validateScenario(s), []);
  s.video.steps[s.video.steps.length - 1].key = 'Enter';
  const e = lib.validateScenario(s);
  assert.strictEqual(e.length, 1);
  assert.match(e[0].message, /"Escape" だけ書けます/);
});

// ---------------------------------------------------------------- H 読み間違い

test('H readingFor: 施術→せじゅつ・行を押→ぎょうをお・各行→かくぎょう。旅行・銀行・行います・実行は変えない', async () => {
  const m = await mod('narrate.mjs');
  assert.strictEqual(m.readingFor({ say: '施術のあとに記録します。' }).text, 'せじゅつのあとに記録します。');
  assert.strictEqual(m.readingFor({ say: '予約の行を押すと開きます。' }).text, '予約のぎょうを押すと開きます。');
  assert.strictEqual(m.readingFor({ say: '一覧の行をクリックします。' }).text, '一覧のぎょうをクリックします。');
  assert.strictEqual(m.readingFor({ say: '各行に名前が出ます。' }).text, 'かくぎょうに名前が出ます。');
  for (const say of ['旅行を楽しみます。', '銀行の口座です。', '保存を行います。', '実行を押します。', '行き先を選びます。']) {
    assert.deepStrictEqual(m.readingFor({ say }), { text: say, how: 'as-is', fixes: [] }, say);
  }
});

test('H readingFor: 台本の app.readings を置き換え表より先に当てる（長い語から）・sayReading があればそれだけ', async () => {
  const m = await mod('narrate.mjs');
  const r = m.readingFor({ say: '縮毛矯正と施術の記録です。' }, { 縮毛: 'しゅくもう', 縮毛矯正: 'しゅくもうきょうせい' });
  assert.strictEqual(r.text, 'しゅくもうきょうせいとせじゅつの記録です。');
  assert.deepStrictEqual(r.fixes[0], ['縮毛矯正', 'しゅくもうきょうせい']);
  assert.deepStrictEqual(m.readingFor({ say: '施術', sayReading: 'せじゅつ' }, { 施術: 'しじゅつ' }).text, 'せじゅつ');
});

test('H validate: app.readings は { 語: ひらがなかカタカナ } の形・30 語まで。形の違いは NG', async () => {
  const lib = await mod('lib.mjs');
  const base = exampleScenario('http://127.0.0.1:3000/');
  const ok = { ...base, app: { ...base.app, readings: { 施術: 'せじゅつ', 予約枠: 'ヨヤクワク' } } };
  assert.deepStrictEqual(lib.validateScenario(ok), lib.validateScenario(base));
  const msgs = (readings) => JSON.stringify(lib.validateScenario({ ...base, app: { ...base.app, readings } }));
  assert.match(msgs(['施術']), /readings/);
  assert.match(msgs({ 施術: '施術' }), /ひらがなかカタカナ/);
  assert.match(msgs({ 施術: 3 }), /readings\.施術/);
  const many = Object.fromEntries(Array.from({ length: 31 }, (_, i) => [`語${i}`, 'ご']));
  assert.match(msgs(many), /30 語まで/);
});

test('H narrate --check-readings: 声のアプリの読み（kana）を文ごとに出すだけ・声は作らない・ファイルを書かない', async () => {
  const { startFakeVoicevox } = require('./fixtures/fake-voicevox.js');
  const fake = await startFakeVoicevox();
  try {
    const studio = studioWithPw('readings');
    const s = exampleScenario('http://127.0.0.1:3000/');
    s.app.readings = { 縮毛矯正: 'しゅくもうきょうせい' };
    s.video.voice = { character: 'テスト太郎', style: 'ノーマル' };
    s.video.steps = [{ say: '施術の記録を見ます。', do: 'goto', path: '/login' }, { say: '縮毛矯正の予約です。' }];
    writeScenario(studio, s);
    const before = fake.counts.synthesis;
    const r = await runAsync('narrate.mjs', ['--studio', studio, '--check-readings'], { env: { TORISETSU_VOICE_BASE_URL: fake.url } });
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.stdout, /1 文目: 施術の記録を見ます。\n {2}読み: せじゅつの記録を見ます。（置き換えた文: せじゅつの記録を見ます。）/);
    assert.match(r.stdout, /2 文目: 縮毛矯正の予約です。\n {2}読み: しゅくもうきょうせいの予約です。/);
    assert.match(r.stdout, /app\.readings/);
    assert.strictEqual(fake.counts.synthesis, before, '声を作っていない');
    const work = path.join(studio, 'work');
    assert.ok(!fs.existsSync(path.join(work, 'narration.json')) && !fs.existsSync(path.join(work, 'tts')), '声のファイルを書いていない');
  } finally {
    await fake.close();
  }
});

// ---------------------------------------------------------------- C-3 探索の --press-has（名前が日で変わる予約の行の小窓）

/** 予約の行（名前に日と時刻が入る）を押すと小窓が出る見本。「取り消す」のボタンは押すと文字が「取り消しました」に変わる */
function startDialogApp() {
  const http = require('node:http');
  const html = '<main><h1>予約表</h1>' +
    '<button type="button" id="r1">12月10日 山田 花子 10:00</button>' +
    '<button type="button" id="r2">12月11日の予約を取り消す</button>' +
    '<div role="dialog" aria-label="予約の中身" id="dlg" hidden><h2>予約の中身</h2><button type="button" id="close">閉じる</button></div>' +
    '<p id="state">なし</p></main>' +
    '<script>document.getElementById("r1").onclick=()=>{document.getElementById("dlg").hidden=false;};' +
    'document.getElementById("close").onclick=()=>{document.getElementById("dlg").hidden=true;};' +
    'document.getElementById("r2").onclick=()=>{document.getElementById("state").textContent="取り消しました";};</script>';
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const p = new URL(req.url, 'http://x').pathname;
      if (p !== '/book') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('nf');
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>予約表</title></head><body>${html}</body></html>`);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => new Promise((r) => srv.close(r)) }));
  });
}

test('C-3 pressSpecs: --press（完全一致）と --press-has（含む）を書いた順に取り出す・値の無いものは true', async () => {
  const m = await mod('explore.mjs');
  assert.deepStrictEqual(m.pressSpecs(['--role', 'staff', '--press', '週間', '--press-has', '山田', '--press-has=10:00', '--press=閉じる', '--press-has']), [
    { text: '週間', has: false },
    { text: '山田', has: true },
    { text: '10:00', has: true },
    { text: '閉じる', has: false },
    { text: true, has: true },
  ]);
  assert.strictEqual(m.pressForbiddenWord('12月11日の予約を取り消す'), '取り消', '「取り消す」は「取消」に当たらないので語を足した');
});

test('C-3 explore --press-has: 名前に含む最初の 1 つを押して小窓を記録（実際の名前で）・照合は clickFirst の nameMatches で数える', { skip: PW_SKIP }, async () => {
  const app = await startDialogApp();
  try {
    const studio = studioWithPw('press-has');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/book', app.url).href, '--press-has', '山田'], { timeout: 180000 });
    assert.strictEqual(r.status, 0, r.out);
    const dir = path.join(studio, 'work', 'explore', 'guest-press-book');
    const sum = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    const st = sum.press.stages;
    assert.strictEqual(st.length, 1, JSON.stringify(st));
    assert.deepStrictEqual([st[0].pressed, st[0].button, st[0].has], [true, '12月10日 山田 花子 10:00', '山田']);
    const aria = JSON.parse(fs.readFileSync(path.join(dir, st[0].file), 'utf8')).aria;
    assert.match(aria, /^\s*- dialog\b/m, aria);
    const lib = await mod('lib.mjs');
    const sw = lib.exploreSwitches(studio);
    assert.deepStrictEqual(sw.dialogs, [{ dir: 'guest-press-book', button: '12月10日 山田 花子 10:00' }]);
    // 照合: 小窓のカットが無ければ注意。clickFirst（nameMatches が実際の名前に合う）で開けば数えない
    const s = exampleScenario(app.url);
    s.roles = { guest: { viewport: 'desktop', login: [] } };
    s.cuts = [{ slug: '01-book', role: 'guest', title: '予約表', steps: [{ do: 'goto', path: '/book' }] }];
    s.guide.chapters = [{ title: '予約表', cuts: ['01-book'] }];
    delete s.video;
    const ex = { screens: [], toggles: [], dialogs: sw.dialogs };
    assert.match(JSON.stringify(lib.coverageWarnings(s, ex)), /小窓が出るボタン（「12月10日 山田 花子 10:00」）/);
    s.cuts.push({ slug: '02-dialog', role: 'guest', title: '予約の中身', steps: [{ do: 'goto', path: '/book' }, { do: 'clickFirst', target: { role: 'button' }, nameMatches: '\\d+月\\d+日 .+ \\d+:\\d+' }], marks: [{ target: { role: 'button', name: '閉じる' }, label: '閉じるボタンから、予約表に戻れます。' }] });
    assert.deepStrictEqual(lib.coverageWarnings(s, ex), []);
  } finally {
    await app.close();
  }
});

test('C-3 explore --press-has: 含む文字で選んだボタンの実際の名前が押さない語（取り消す）なら押さない', { skip: PW_SKIP }, async () => {
  const app = await startDialogApp();
  try {
    const studio = studioWithPw('press-has-forbid');
    const r = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/book', app.url).href, '--press-has', '12月11日'], { timeout: 180000 });
    assert.strictEqual(r.status, 0, r.out);
    const dir = path.join(studio, 'work', 'explore', 'guest-press-book');
    const sum = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
    const st = sum.press.stages[0];
    assert.strictEqual(st.pressed, false, JSON.stringify(st));
    assert.match(st.reason, /押す前に止めました/);
    const aria = JSON.parse(fs.readFileSync(path.join(dir, st.file), 'utf8')).aria;
    assert.ok(!aria.includes('取り消しました'), '押していない');
    // 書いた文字そのものに押さない語が入っていれば、ブラウザを開く前に止める
    const r2 = await runAsync('explore.mjs', ['--studio', studio, '--url', new URL('/book', app.url).href, '--press-has', '取り消']);
    assert.strictEqual(r2.status, 1, r2.out);
    assert.match(r2.stderr, /--press-has「取り消」は押せません/);
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- C-5 press（Escape）を実ブラウザの録画で確かめる

test('C-5 record: press の Escape で、閉じるボタンの無い小窓が閉じる（録画の中で押す・小窓が開いてから閉じたことをページが知らせる）', { skip: PW_SKIP }, async () => {
  const http = require('node:http');
  const log = [];
  const html = '<main><h1>予約表</h1><button type="button" id="r1">12月10日 山田 花子 10:00</button>' +
    '<div role="dialog" aria-label="予約の中身" id="dlg" hidden><h2>予約の中身</h2><p>カット 10:00〜11:00</p></div></main>' +
    '<script>const d=document.getElementById("dlg");' +
    'document.getElementById("r1").onclick=()=>{d.hidden=false;fetch("/log?open="+(!d.hidden));};' +
    'document.addEventListener("keydown",(e)=>{if(e.key==="Escape"&&!d.hidden){d.hidden=true;fetch("/log?closed="+d.hidden);}});</script>';
  const app = await new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      log.push(`${req.method} ${u.pathname}${u.search}`);
      if (u.pathname === '/log') {
        res.writeHead(204);
        return res.end();
      }
      if (u.pathname !== '/book') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('nf');
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>予約表</title></head><body>${html}</body></html>`);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => new Promise((r) => srv.close(r)) }));
  });
  try {
    const studio = studioWithPw('press-escape');
    const voice = { character: 'テスト太郎', style: 'ノーマル' };
    const SAY1 = '予約の名前を押すと、予約の中身が小窓で開きます。';
    const SAY2 = 'エスケープのキーを押すと、小窓が閉じます。';
    const s = exampleScenario(app.url);
    s.roles = { viewer: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/book' }] } };
    s.forbid = { buttons: ['削除'] };
    s.cuts = [{ slug: '01-v', role: 'viewer', title: '予約表', steps: [{ do: 'goto', path: '/book' }] }];
    s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-v'] }] };
    delete s.video;
    s.videos = [{ id: 'v', chapter: 1, title: '予約表', role: 'viewer', maxSec: 40, voice, steps: [
      { sleep: 0.3, do: 'goto', path: '/book' },
      { say: SAY1, do: 'clickFirst', target: { role: 'button' }, nameMatches: '\\d+月\\d+日' },
      { say: SAY2, do: 'press', key: 'Escape' },
    ] }];
    writeScenario(studio, s);
    const v = await runAsync('lib.mjs', ['validate', '--studio', studio]);
    assert.strictEqual(v.status, 0, v.out);
    const work = path.join(studio, 'work');
    fs.mkdirSync(work, { recursive: true });
    fs.writeFileSync(path.join(work, 'v.narration.json'), JSON.stringify({
      voice: { engine: 'voicevox', ...voice, styleId: 101 },
      lines: [[1, SAY1, 3], [2, SAY2, 3]].map(([index, say, sec], k) => ({ index, say, sec, audioSec: sec - 0.6, wav: `work/tts/v/${String(k + 1).padStart(2, '0')}.wav` })),
      totalSec: 6.3,
    }));
    fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
    fs.writeFileSync(path.join(studio, 'state', 'session.json'), JSON.stringify({}));
    const r = await runAsync('record.mjs', ['--studio', studio], { timeout: 180000 });
    assert.strictEqual(r.status, 0, r.out);
    assert.ok(log.includes('GET /log?open=true'), `小窓が開いていない: ${log.join(' / ')}`);
    assert.ok(log.includes('GET /log?closed=true'), `Escape で小窓が閉じていない: ${log.join(' / ')}`);
    assert.ok(log.indexOf('GET /log?open=true') < log.indexOf('GET /log?closed=true'), '開いてから閉じる');
    const t = JSON.parse(fs.readFileSync(path.join(work, 'v.timing.json'), 'utf8'));
    assert.deepStrictEqual(t.steps.map((x) => x.index), [0, 1, 2], JSON.stringify(t.steps));
    assert.ok(fs.statSync(path.join(work, 'v.webm')).size > 1000, '録画がある');
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- D 仕上げの見直しの一覧（T8）

test('D finishChecklist: ①読み込み中 ②声の無い間 3 秒超（詰める前）③文の注意 ④機能の抜け ⑤戻し（操作して見せていなければ「操作なし」）の 5 行', async () => {
  const lib = await mod('lib.mjs');
  const studio = studioWithPw('finish');
  const s = exampleScenario('http://127.0.0.1:3000/');
  writeScenario(studio, s);
  const sc = lib.loadScenario(studio);
  // 録っていない・探索していない・文の注意なし
  const empty = lib.finishChecklist(sc, studio);
  assert.deepStrictEqual(empty, [
    '① 読み込み中: 写真: なし（shoot が撮る前に確かめ済み）・動画: 録っていません',
    '② 声の無い間 3 秒超（詰める前）: 動画なし',
    '③ 文の注意: なし。写真を Read で見て、文と画面が合っているかも確かめる',
    '④ 切り替え・小窓・機能の抜け: 探索の結果なし（照らしていません）',
    '⑤ 操作して見せたあとの戻し: 操作なし',
  ]);
  // 録った動画の timing.json（読み込み中の印・声の無い間）・探索の結果・文の注意
  const work = path.join(studio, 'work');
  fs.mkdirSync(path.join(work, 'explore', 'customer'), { recursive: true });
  fs.writeFileSync(path.join(work, 'reserve.timing.json'), JSON.stringify({ loadingSigns: ['読み込み中'], silentGaps: [{ afterStep: 2, sec: 1.2 }, { afterStep: 5, sec: 4.25 }] }));
  fs.writeFileSync(path.join(work, 'explore', 'customer', 'summary.json'), JSON.stringify({ pages: [{ path: '/items', file: 'pages/items.json', links: [], buttons: [{ name: '返却の予定を見る' }] }] }));
  const sc2 = structuredClone(sc);
  sc2.cuts[0].marks[0].label = 'ここから探します。';
  const full = lib.finishChecklist(sc2, studio, { cleanup: '作った 1 件を戻しました（控え帳は空）' });
  assert.strictEqual(full[0], '① 読み込み中: 写真: なし（shoot が撮る前に確かめ済み）・動画: 写った場面あり（reserve「読み込み中」）');
  assert.strictEqual(full[1], '② 声の無い間 3 秒超（詰める前）: 1 か所（reserve の steps[5] のあと 4.3 秒）');
  assert.strictEqual(full[2], '③ 文の注意: 1 件（cuts[01-list].marks[0]）。写真を Read で見て、文と画面が合っているかも確かめる');
  assert.match(full[3], /^④ 切り替え・小窓・機能の抜け: 1 件（.*「返却の予定を見る」/);
  assert.strictEqual(full[4], '⑤ 操作して見せたあとの戻し: 作った 1 件を戻しました（控え帳は空）');
  sc2.app.ignoreLoading = true;
  assert.match(lib.finishChecklist(sc2, studio)[0], /^① 読み込み中: 写真: 台本の ignoreLoading のため見ていません/);
});

test('D build: 最後に「仕上げの見直し」の一覧を出す（build.mjs が finishChecklist を出す）', () => {
  const src = fs.readFileSync(path.join(SCRIPTS, 'build.mjs'), 'utf8');
  assert.match(src, /console\.log\("仕上げの見直し（できたと言う前に。報告にそのまま写す）:"\);\n\s+for \(const l of finishChecklist\(sc, studio\)\) console\.log/);
  const rec = fs.readFileSync(path.join(SCRIPTS, 'record.mjs'), 'utf8');
  assert.match(rec, /loadingSigns: \[\.\.\.loadingSeen\],/, 'record が動画に写った読み込み中の印を timing.json に残す');
});
