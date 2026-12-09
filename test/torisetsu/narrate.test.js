#!/usr/bin/env node
/**
 * narrate.mjs のテスト（T-S3 の契約）。相手は 127.0.0.1 の偽 VOICEVOX（fixtures/fake-voicevox.js）だけ。
 * 実行: node --test test/torisetsu/narrate.test.js
 *   wav の形の変換（48kHz・ステレオ → 24kHz・モノラル）だけは ffmpeg-static が要るので TORISETSU_PW_ROOT があるときだけ動く。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SCRIPTS, PW_SKIP, tmpDir, studioWithPw, writeScenario, readJson, exampleScenario } = require('./helpers.js');
const { startFakeVoicevox } = require('./fixtures/fake-voicevox.js');
const { runAsync: runA } = require('./fixtures/run-async.js');

const SAYS = [
  'ログインの画面で、利用者としてログインを押します。',
  '本の一覧から、読みたい本を選びます。',
  '内容を確かめて、借りるを押します。',
  '一番上のボタンを押します。',
  '以上で終わりです。',
];

/** 5 文＋sleep 2 つの台本（架空の図書室） */
function scenario(voice, mutate) {
  const s = exampleScenario('http://127.0.0.1:3000/');
  s.video.voice = voice;
  s.video.steps = [
    { say: SAYS[0], do: 'goto', path: '/login' },
    { sleep: 0.8, do: 'click', target: { role: 'button', name: '利用者としてログイン' } },
    { say: SAYS[1], do: 'waitFor', path: '/items' },
    { sleep: 1.0, do: 'click', target: { role: 'link', name: 'やさしい料理の本' } },
    { say: SAYS[2], do: 'waitFor', path: '/items/' },
    { say: SAYS[3] },
    { say: SAYS[4] },
  ];
  if (mutate) mutate(s);
  return s;
}

function studioFor(voice, mutate, withPw = false) {
  const dir = withPw ? studioWithPw('narrate') : tmpDir('narrate');
  writeScenario(dir, scenario(voice, mutate));
  return dir;
}

function wavInfo(f) {
  const b = fs.readFileSync(f);
  assert.strictEqual(b.toString('ascii', 0, 4), 'RIFF');
  return { rate: b.readUInt32LE(24), ch: b.readUInt16LE(22), bits: b.readUInt16LE(34), sec: b.readUInt32LE(40) / (b.readUInt32LE(24) * b.readUInt16LE(22) * 2) };
}

const ceil10 = (x) => Math.ceil(Number((x * 10).toFixed(6))) / 10;

let fake;
test.before(async () => {
  fake = await startFakeVoicevox();
});
test.after(async () => {
  if (fake) await fake.close();
});

const env = () => ({ TORISETSU_VOICE_BASE_URL: fake.url });

test('5 文 → tts/01..05.wav・<slug>.wav（24kHz・mono・sec まで無音埋め・sleep も無音）・narration.json・credit.json', async () => {
  const studio = studioFor({ character: 'テスト太郎', style: 'あまあま' });
  const r = await runA('narrate.mjs', ['--studio', studio], { env: env() });
  assert.strictEqual(r.status, 0, r.out);
  const work = path.join(studio, 'work');
  const nar = readJson(path.join(work, 'narration.json'));
  assert.deepStrictEqual(nar.voice, { engine: 'voicevox', character: 'テスト太郎', style: 'あまあま', styleId: 102 });
  assert.deepStrictEqual(nar.lines.map((l) => l.index), [0, 2, 4, 5, 6]);
  assert.deepStrictEqual(nar.lines.map((l) => l.say), SAYS);
  for (let i = 0; i < 5; i++) {
    const f = path.join(work, 'tts', `0${i + 1}.wav`);
    const w = wavInfo(f);
    assert.deepStrictEqual([w.rate, w.ch, w.bits], [24000, 1, 16], f);
    assert.strictEqual(nar.lines[i].wav, `work/tts/0${i + 1}.wav`);
    assert.strictEqual(nar.lines[i].sec, ceil10(w.sec + 0.6), `sec は長さ＋0.6 を 0.1 秒切り上げ（${i + 1} 文目）`);
  }
  assert.ok(new Set(nar.lines.map((l) => l.sec)).size > 1, '文ごとに長さが違うはず');
  const total = nar.lines.reduce((a, l) => a + l.sec, 0) + 0.8 + 1.0;
  const all = wavInfo(path.join(work, 'reserve.wav'));
  assert.deepStrictEqual([all.rate, all.ch, all.bits], [24000, 1, 16]);
  assert.ok(Math.abs(all.sec - total) < 0.001, `全体の長さ ${all.sec} が sec と sleep の合計 ${total} と違う`);
  assert.ok(Math.abs(nar.totalSec - total) < 0.001);
  // 1 文目の声のあとは無音（sec まで埋めてある）
  const b = fs.readFileSync(path.join(work, 'reserve.wav')).subarray(44);
  const s1 = wavInfo(path.join(work, 'tts', '01.wav')).sec;
  const tailStart = Math.ceil(s1 * 24000) * 2 + 2;
  const tailEnd = Math.round(nar.lines[0].sec * 24000) * 2;
  assert.ok(b.subarray(tailStart, tailEnd).every((x) => x === 0), '1 文目の後ろが無音で埋まっていません');
  assert.deepStrictEqual(readJson(path.join(work, 'credit.json')), { credit: 'VOICEVOX:テスト太郎' });
  assert.match(r.stdout, /クレジット: VOICEVOX:テスト太郎/);
  // 合成の前に利用規約の 1 行（テスト太郎は policy が空 → エンジンの既定の URL）
  const policyLine = r.stdout.split('\n').findIndex((l) => l === 'テスト太郎 の利用規約: https://voicevox.hiroshiba.jp/');
  const firstWav = r.stdout.split('\n').findIndex((l) => l.includes('01.wav'));
  assert.ok(policyLine >= 0 && policyLine < firstWav, r.stdout);
});

test('利用規約の URL: speaker_info.policy に URL があればそれ', async () => {
  const studio = studioFor({ character: 'テスト花子', style: 'ささやき' });
  const r = await runA('narrate.mjs', ['--studio', studio], { env: env() });
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(r.stdout.split('\n').includes('テスト花子 の利用規約: https://example.test/hanako/terms'), r.stdout);
  assert.strictEqual(readJson(path.join(studio, 'work', 'narration.json')).voice.styleId, 202);
  assert.deepStrictEqual(readJson(path.join(studio, 'work', 'credit.json')), { credit: 'VOICEVOX:テスト花子' });
});

for (const [label, voice] of [
  ['存在しないキャラ名', { character: 'だれか', style: 'ノーマル' }],
  ['存在するキャラの無いスタイル名', { character: 'テスト太郎', style: 'ささやき' }],
  ['歌のスタイル（talk でない）', { character: 'テスト太郎', style: 'うた' }],
]) {
  test(`声が無い（${label}）→ 終了コード 1・全キャラ／スタイルの一覧・wav を 1 本も書かない`, async () => {
    const studio = studioFor(voice);
    const before = fake.counts.synthesis;
    const r = await runA('narrate.mjs', ['--studio', studio], { env: env() });
    assert.strictEqual(r.status, 1, r.out);
    assert.match(r.stderr, /ほかの(声|スタイル)には置き換えません/);
    assert.ok(r.stderr.includes('テスト太郎／ノーマル・あまあま'), r.stderr);
    assert.ok(r.stderr.includes('テスト花子／ノーマル・ささやき'), r.stderr);
    assert.doesNotMatch(r.stderr, /テスト太郎／[^\n]*うた/, '歌のスタイルは一覧に出さない');
    assert.strictEqual(fake.counts.synthesis, before, '合成してはいけない');
    const tts = path.join(studio, 'work', 'tts');
    assert.ok(!fs.existsSync(tts) || fs.readdirSync(tts).filter((f) => f.endsWith('.wav')).length === 0);
    assert.ok(!fs.existsSync(path.join(studio, 'work', 'reserve.wav')));
    assert.ok(!fs.existsSync(path.join(studio, 'work', 'narration.json')));
    assert.ok(!fs.existsSync(path.join(studio, 'work', 'credit.json')));
  });
}

test('VOICEVOX が応答しない → 終了コード 4・「VOICEVOX …起動…同じ依頼文をもう一度」', async () => {
  const studio = studioFor({ character: 'テスト太郎', style: 'ノーマル' });
  // いったん開いて閉じたポート（誰も聞いていない）
  const dead = await startFakeVoicevox();
  const url = dead.url;
  await dead.close();
  const r = await runA('narrate.mjs', ['--studio', studio], { env: { TORISETSU_VOICE_BASE_URL: url } });
  assert.strictEqual(r.status, 4, r.out);
  assert.match(r.stderr, /VOICEVOX[^\n]*起動してから、同じ依頼文をもう一度/);
  assert.ok(!fs.existsSync(path.join(studio, 'work', 'narration.json')));
});

test('--list-voices: キャラ名／スタイル名の一覧を出して終了コード 0（合成しない）', async () => {
  const studio = studioFor({ character: 'テスト太郎', style: 'ノーマル' });
  const before = fake.counts.synthesis;
  const r = await runA('narrate.mjs', ['--studio', studio, '--list-voices'], { env: env() });
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /テスト太郎／ノーマル・あまあま/);
  assert.match(r.stdout, /テスト花子／ノーマル・ささやき/);
  assert.strictEqual(fake.counts.synthesis, before);
});

test('読みの置き換え: 「一番上」は「いちばんうえ」で送り、1 行出す。原稿（say）はそのまま残す', async () => {
  const studio = studioFor({ character: 'テスト太郎', style: 'ノーマル' });
  const n = fake.received.length;
  const r = await runA('narrate.mjs', ['--studio', studio], { env: env() });
  assert.strictEqual(r.status, 0, r.out);
  const sent = fake.received.slice(n).map((x) => x.text);
  assert.ok(sent.includes('いちばんうえのボタンを押します。'), JSON.stringify(sent));
  assert.ok(!sent.some((t) => t.includes('一番上')));
  assert.ok(r.stdout.split('\n').includes('4 文目: 読みを置き換えました 一番上 → いちばんうえ'), r.stdout);
  const nar = readJson(path.join(studio, 'work', 'narration.json'));
  assert.strictEqual(nar.lines[3].say, '一番上のボタンを押します。');
  assert.strictEqual(nar.lines[3].reading, 'いちばんうえのボタンを押します。');
  assert.strictEqual(nar.lines[0].reading, undefined, '置き換えの無い文に reading は付けない');
});

test('readingFor: sayReading があればそれを送る（置き換え表は当てない）・無ければ置き換え表', async () => {
  const m = await import(pathToFileURL(path.join(SCRIPTS, 'narrate.mjs')).href);
  assert.deepStrictEqual(m.readingFor({ say: '一番上を押す', sayReading: 'いちばんうえをおす' }), { text: 'いちばんうえをおす', how: 'reading', fixes: [] });
  assert.deepStrictEqual(m.readingFor({ say: '右上と一番下' }), { text: 'みぎうえといちばんした', how: 'fixed', fixes: [['一番下', 'いちばんした'], ['右上', 'みぎうえ']] });
  assert.deepStrictEqual(m.readingFor({ say: 'そのまま', sayReading: '  ' }), { text: 'そのまま', how: 'as-is', fixes: [] });
  assert.strictEqual(m.ceilToTenth(1.0), 1.0);
  assert.strictEqual(m.ceilToTenth(1.01), 1.1);
  assert.strictEqual(m.ceilToTenth(0.7 + 0.6), 1.3);
});

test('長さが video.maxSec を超える → 終了コード 1・narration.json を書かない', async () => {
  const studio = studioFor({ character: 'テスト太郎', style: 'ノーマル' }, (s) => (s.video.maxSec = 5));
  const r = await runA('narrate.mjs', ['--studio', studio], { env: env() });
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stderr, /上限 5 秒を超えます/);
  // 0.4.0 C-1: 動画の長さは機能の数で決まるので、説明を削らせず maxSec を上げるか章で分けさせる（旧=「原稿を短くするか」）
  assert.match(r.stderr, /説明は削らずに、video\.maxSec を \d+ 秒以上に上げてください（冒頭のタイトルの画面と合わせて 1 本 150 秒・全部で 300 秒まで）。それでも収まらなければ、章ごとに動画を分けます/);
  assert.doesNotMatch(r.stderr, /原稿を短く/);
  assert.ok(!fs.existsSync(path.join(studio, 'work', 'narration.json')));
});

test('声のアプリが 48kHz・ステレオで返しても 24kHz・モノラルにそろえる（ffmpeg-static）', { skip: PW_SKIP }, async () => {
  const f48 = await startFakeVoicevox({ sampleRate: 48000, channels: 2 });
  try {
    const studio = studioFor({ character: 'テスト太郎', style: 'ノーマル' }, null, true);
    const r = await runA('narrate.mjs', ['--studio', studio], { env: { TORISETSU_VOICE_BASE_URL: f48.url } });
    assert.strictEqual(r.status, 0, r.out);
    const w = wavInfo(path.join(studio, 'work', 'tts', '01.wav'));
    assert.deepStrictEqual([w.rate, w.ch, w.bits], [24000, 1, 16]);
    const expect = 0.2 + [...SAYS[0]].length * 0.09;
    assert.ok(Math.abs(w.sec - expect) < 0.05, `長さが変わってしまった: ${w.sec} / ${expect}`);
  } finally {
    await f48.close();
  }
});

test('ほかの声に落とさない: 道具のソースに別の読み上げの名前・キャラ名の定数・ポート番号が無い', async () => {
  for (const f of ['narrate.mjs', 'record.mjs', 'mux.mjs']) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    assert.doesNotMatch(src, /["'`](say|openai|eleven|edge)["'`]/, f);
    assert.doesNotMatch(src, /openai|eleven|edge-tts|\bedge\b/i, f);
    assert.doesNotMatch(src, /ずんだもん|四国めたん|冥鳴ひまり|春日部つむぎ|雨晴はう|波音リツ|玄野武宏|白上虎太郎|青山龍星|九州そら|もち子さん|剣崎雌雄|WhiteCUL|後鬼|No\.7|ちび式じい|櫻歌ミコ|小夜|ナースロボ|聖騎士 紅桜|雀松朱司|麒ヶ島宗麟|春歌ナナ|猫使アル|猫使ビィ|中国うさぎ|栗田まろん|あいえるたん|満別花丸|琴詠ニア/, f);
    assert.doesNotMatch(src, /50021|10101/, f);
  }
});
