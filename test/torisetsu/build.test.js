#!/usr/bin/env node
/**
 * build.mjs のテスト（T-S2 の契約）。画像は小さな PNG を置いて組み立てる（ブラウザは要らない）。
 * 1 ファイル版をブラウザで開いて画像と動画が出るかの確認だけ Playwright と ffmpeg-static を使う
 * （TORISETSU_PW_ROOT が無いと skip）。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/build.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { LIB_URL, PW_SKIP, SCRIPTS, SKILL, tmpDir, studioWithPw, exampleScenario, writeScenario, readJson, run } = require('./helpers.js');

const BUILD = path.join(SCRIPTS, 'build.mjs');
/** 1×1 の白い PNG */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const CUTS = ['01-list', '02-detail', '03-staff'];

/** ひな形の台本と、撮れた画像（PNG）と session.json を置いた作業フォルダ */
function setup(prefix, { studio, mutate } = {}) {
  const dir = studio || tmpDir(prefix);
  const s = exampleScenario('http://127.0.0.1:3000/');
  if (mutate) mutate(s);
  writeScenario(dir, s);
  fs.mkdirSync(path.join(dir, 'output'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'work'), { recursive: true });
  for (const c of CUTS) fs.writeFileSync(path.join(dir, 'output', `${c}.png`), PNG);
  fs.writeFileSync(path.join(dir, 'state', 'session.json'), JSON.stringify({ customerName: '利用者 007', itemNo: 'BK-0001' }));
  return dir;
}

const build = (dir, args = []) => run('build.mjs', ['--studio', dir, ...args]);
const read = (f) => fs.readFileSync(f, 'utf8');
/** 本文の文字（タグ・属性・data: を除く） */
const bodyText = (html) =>
  html
    .replace(/^[\s\S]*?<body>/, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** 動画を置く（fake: 中身は何でもよい mp4 の名前のファイル） */
function putVideo(dir, { credit = 'VOICEVOX:四国めたん', mp4 = Buffer.from('not-a-real-mp4'), poster = PNG } = {}) {
  fs.writeFileSync(path.join(dir, 'output', 'reserve.mp4'), mp4);
  if (poster) fs.writeFileSync(path.join(dir, 'output', 'reserve.poster.jpg'), poster);
  if (credit) fs.writeFileSync(path.join(dir, 'work', 'credit.json'), JSON.stringify({ credit }));
}

test('フォルダ版: index.html と guide.css・ライト固定・外部の読み込み 0・画像ごとの <li> が marks と同数・フッターに発行日', () => {
  const dir = setup('build1');
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  const html = read(path.join(dir, 'output', 'index.html'));
  const css = read(path.join(dir, 'output', 'guide.css'));
  assert.match(html, /<html[^>]*style="color-scheme: light only"/);
  assert.match(css, /color-scheme: light only/);
  assert.ok(!/prefers-color-scheme/.test(html + css), '暗い表示の切り替えがあります');
  assert.ok(!/(src|href|poster)="https?:/i.test(html), '外部の読み込み');
  assert.ok(!/url\(\s*['"]?https?:/i.test(css));
  assert.ok(!/@import/.test(css));
  const sc = exampleScenario('http://x/');
  for (const c of sc.cuts) {
    const art = new RegExp(`<article class="cut" id="cut-${c.slug}">([\\s\\S]*?)</article>`).exec(html);
    assert.ok(art, c.slug);
    assert.strictEqual((art[1].match(/<li>/g) || []).length, (c.marks || []).length, `${c.slug} の <li>`);
    assert.match(art[1], new RegExp(`<img src="${c.slug}\\.png" alt="`));
  }
  // 番号つき（枠 2 つ以上）は 1 から、枠 1 つは番号なし
  assert.match(html, /<li><span class="mark-num">1<\/span>書名の一部/);
  assert.match(html, /<ul class="marks marks--plain"><li>この本を借りたいときは、このボタンから借りる/);
  const today = new Date(Date.now() + 9 * 3600 * 1000);
  assert.match(html, new RegExp(`<footer class="guide-footer">\\s*<p>${today.getUTCFullYear()}年${today.getUTCMonth() + 1}月${today.getUTCDate()}日 発行</p>`));
  assert.match(html, /ご自身の利用者（利用者 007）/, '章の lead の差し込み');
  assert.ok(!/<video/.test(html), '動画が無いときは video 0 件');
  assert.ok(!/class="credit"/.test(html), 'mp4 も credit.json も無ければクレジット欄は無い');
});

test('動画: output/<video.slug>.mp4 があると最初の章の先頭に <video controls poster playsinline> が 1 つ、無いと 0（同じ台本で 2 回）', () => {
  const dir = setup('build2');
  assert.strictEqual(build(dir).status, 0);
  assert.strictEqual((read(path.join(dir, 'output', 'index.html')).match(/<video/g) || []).length, 0);
  putVideo(dir);
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  const html = read(path.join(dir, 'output', 'index.html'));
  assert.strictEqual((html.match(/<video/g) || []).length, 1);
  assert.match(html, /<video controls poster="reserve\.poster\.jpg" playsinline preload="metadata" src="reserve\.mp4"><\/video>/);
  const ch1 = /<section class="chapter" id="ch-1">([\s\S]*?)<\/section>/.exec(html)[1];
  assert.ok(ch1.indexOf('<video') < ch1.indexOf('<article'), '章の先頭（最初の画像より前）');
  assert.ok(!/<video/.test(/<section class="chapter" id="ch-2">([\s\S]*?)<\/section>/.exec(html)[1]));
  assert.match(html, /<p class="credit">音声 VOICEVOX:四国めたん<\/p>/, 'クレジットは credit.json の文字列そのまま');
});

test('mp4 があって credit.json が無ければ終了コード 2 で narrate.mjs を出す', () => {
  const dir = setup('build3');
  putVideo(dir, { credit: null });
  const r = build(dir);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.stderr, /work\/credit\.json/);
  assert.ok(r.stderr.includes(`node "${path.join(SCRIPTS, 'narrate.mjs')}"`)); // 0.3.7: パスは引用符つき
});

test('1 ファイル版: src・poster がすべて data:・<link rel=stylesheet> 0・CSS の url( は data: だけ・<title> に app.name・本文がフォルダ版と一致・single/ は output/ の外', () => {
  const dir = setup('build4');
  putVideo(dir);
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  const single = read(path.join(dir, 'single', 'torisetsu.html'));
  const folder = read(path.join(dir, 'output', 'index.html'));
  const attrs = [...single.matchAll(/\b(src|poster)="([^"]*)"/g)];
  assert.strictEqual(attrs.filter(([, a]) => a === 'src').length, CUTS.length + 1, '画像 3 枚＋動画');
  assert.ok(attrs.some(([, a]) => a === 'poster'));
  for (const [, a, v] of attrs) assert.ok(v.startsWith('data:'), `${a}="${v.slice(0, 30)}"`);
  assert.match(single, /<video[^>]*src="data:video\/mp4;base64,/);
  assert.match(single, /poster="data:image\/jpeg;base64,/);
  assert.ok(!/<link[^>]*stylesheet/i.test(single));
  const styles = [...single.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
  assert.ok(styles.length > 1000, 'CSS が中に入っている');
  for (const [, u] of styles.matchAll(/url\(\s*['"]?([^'")]*)/g)) assert.ok(u.startsWith('data:'), `url(${u})`);
  assert.ok(!/https?:\/\//.test(single), 'http の参照');
  assert.match(single, /<title>[^<]*まちの図書室[^<]*<\/title>/);
  assert.match(folder, /<title>[^<]*まちの図書室[^<]*<\/title>/);
  assert.strictEqual(bodyText(single), bodyText(folder), '本文の文字が違います');
  assert.ok(!fs.existsSync(path.join(dir, 'output', 'torisetsu.html')), 'output/ に 1 ファイル版が混ざっています');
  assert.match(r.stdout, /\| 1 ファイル版 \| .*single\/torisetsu\.html \| \d+\.\d MB \|/);
  assert.match(r.stdout, /\| フォルダ版 \| /);
});

test('--max-single-bytes 1000: 1 ファイル版を作らず・表に「作らず」と mux.mjs --crf 32 の 1 行・終了コード 0・フォルダ版は残る・古い single は消える', () => {
  const dir = setup('build5');
  putVideo(dir);
  assert.strictEqual(build(dir).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'single', 'torisetsu.html')), '前回の 1 ファイル版');
  const r = build(dir, ['--max-single-bytes', '1000']);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /1 ファイル版: 作らず（\d+\.\d MB ≥ 1000 バイト）/);
  assert.match(r.stdout, /動画を短くするか、node ".*mux\.mjs" --crf 32 で作り直してください/);
  assert.ok(!fs.existsSync(path.join(dir, 'single', 'torisetsu.html')), '古い 1 ファイル版が残っています');
  assert.ok(fs.existsSync(path.join(dir, 'output', 'index.html')));
  // 既定の上限は 10MB と表示する
  const big = setup('build5b');
  putVideo(big, { mp4: Buffer.alloc(8 * 1024 * 1024, 1) });
  const r2 = build(big);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.match(r2.stdout, /1 ファイル版: 作らず（1\d\.\d MB ≥ 10MB）/);
});

test('output/ に .html .css .png .jpg .mp4 以外があると終了コード 1 で、そのファイル名を表に出す（single/ は見ない）', () => {
  const dir = setup('build6');
  fs.writeFileSync(path.join(dir, 'output', 'x.json'), '{}');
  const r = build(dir);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stdout, /\| x\.json \| 置いてよいのは/);
  // single/ に何があっても output/ の検査には入らない
  const ok = setup('build6b');
  fs.mkdirSync(path.join(ok, 'single'), { recursive: true });
  fs.writeFileSync(path.join(ok, 'single', 'memo.json'), '{}');
  assert.strictEqual(build(ok).status, 0);
  // ログイン状態の値が output/ の HTML に入っていたら止める（公開前の検査は lib の checkOutputPublic）
  const leak = setup('build6c');
  fs.writeFileSync(path.join(leak, 'state', 'customer.json'), JSON.stringify({ savedAt: new Date().toISOString(), storageState: { cookies: [{ name: 'sid', value: 'secret-cookie-value-123' }], origins: [] } }));
  fs.writeFileSync(path.join(leak, 'output', 'extra.html'), '<p>secret-cookie-value-123</p>');
  const r3 = build(leak);
  assert.strictEqual(r3.status, 1, r3.out);
  assert.match(r3.stdout, /\| extra\.html \| ログイン状態の値が入っています \|/);
});

test('送り直したとき: 台本に無い前の回の画像・動画は work/output-old-<日時>/ へ移す（消さない）・台本の画像と動画・index.html は残す・2 回目は何も移さない', () => {
  const dir = setup('buildstale');
  putVideo(dir);
  const old = ['01-date.png', '07-customers.png', 'walk.mp4', 'walk.poster.jpg'];
  for (const f of old) fs.writeFileSync(path.join(dir, 'output', f), PNG);
  fs.writeFileSync(path.join(dir, 'output', 'note.css'), 'p{}'); // .png .jpg .mp4 以外は動かさない（検査が見る）
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /台本に無い前の回の画像・動画 4 件を .*output-old-\d{8}-\d{6} に移しました/);
  const moved = fs.readdirSync(path.join(dir, 'work')).filter((f) => f.startsWith('output-old-'));
  assert.strictEqual(moved.length, 1);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'work', moved[0])).sort(), [...old].sort());
  assert.deepStrictEqual(
    fs.readdirSync(path.join(dir, 'output')).sort(),
    ['01-list.png', '02-detail.png', '03-staff.png', 'guide.css', 'index.html', 'note.css', 'reserve.mp4', 'reserve.poster.jpg'],
  );
  const html = read(path.join(dir, 'output', 'index.html'));
  for (const f of old) assert.ok(!html.includes(f), f);
  assert.ok(!/\| 01-date\.png \|/.test(r.stdout), '容量の表に古い画像が出ている');
  const r2 = build(dir);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.ok(!/移しました/.test(r2.stdout), '2 回目に移すものは無い');
  assert.strictEqual(fs.readdirSync(path.join(dir, 'work')).filter((f) => f.startsWith('output-old-')).length, 1);
});

test('画像が足りないとき終了コード 2 で shoot.mjs --only <slug> を出す', () => {
  const dir = setup('build7');
  fs.unlinkSync(path.join(dir, 'output', '02-detail.png'));
  const r = build(dir);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.stderr, /output\/02-detail\.png/);
  assert.ok(r.stderr.includes(`node "${path.join(SCRIPTS, 'shoot.mjs')}" --only 02-detail`)); // 0.3.7: パスは引用符つき
  assert.ok(!fs.existsSync(path.join(dir, 'output', 'index.html')));
});

test('差し込みに使う値（session.json の customerName）が無いと終了コード 2', () => {
  const dir = setup('build8');
  fs.writeFileSync(path.join(dir, 'state', 'session.json'), '{}');
  const r = build(dir);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.stderr, /customerName/);
});

test('1 ファイル版をブラウザで開くと、画像と動画が出る（img.complete && naturalWidth > 0・video.readyState >= 1）', { skip: PW_SKIP }, async () => {
  const studio = studioWithPw('build9');
  const dir = setup('build9', { studio });
  const { ffmpegPath, launchBrowser } = await import(LIB_URL);
  const ff = ffmpegPath(studio);
  const mp4 = path.join(dir, 'work', 'src.mp4');
  execFileSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366cc:s=320x240:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', mp4]);
  const poster = path.join(dir, 'work', 'poster.jpg');
  execFileSync(ff, ['-y', '-loglevel', 'error', '-i', mp4, '-frames:v', '1', poster]);
  putVideo(dir, { mp4: fs.readFileSync(mp4), poster: fs.readFileSync(poster) });
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(read(path.join(dir, 'output', 'index.html')), /音声つき・約2秒/, 'mp4 の長さを読む');
  const { browser } = await launchBrowser(studio);
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`file://${path.join(dir, 'single', 'torisetsu.html')}`);
    await page.waitForFunction(() => document.querySelector('video').readyState >= 1, null, { timeout: 15000 });
    const st = await page.evaluate(() => ({
      imgs: [...document.images].filter((i) => i.complete && i.naturalWidth > 0).length,
      video: document.querySelector('video').readyState,
      scheme: getComputedStyle(document.documentElement).colorScheme,
    }));
    assert.strictEqual(st.imgs, CUTS.length);
    assert.ok(st.video >= 1);
    assert.match(st.scheme, /light/);
  } finally {
    await browser.close();
  }
});

test('ジムの台本でも組み立てられる（12 枚・章 2・動画の slug は reserve）', () => {
  const dir = tmpDir('build10');
  const s = readJson(path.join(__dirname, 'fixtures', 'gym.scenario.json'));
  writeScenario(dir, s);
  fs.mkdirSync(path.join(dir, 'output'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
  for (const c of s.cuts) fs.writeFileSync(path.join(dir, 'output', `${c.slug}.png`), PNG);
  fs.writeFileSync(path.join(dir, 'state', 'session.json'), JSON.stringify({ customerName: 'デモ会員017', reservationDate: '2026-10-16', reservationCode: 'CGP-1' }));
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  const html = read(path.join(dir, 'output', 'index.html'));
  assert.strictEqual((html.match(/<article class="cut"/g) || []).length, 12);
  const at = ['01-register.png', '02-login.png', '03-date.png'].map((f) => html.indexOf(f));
  assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], `会員登録 → ログイン → 日付の順: ${at}`);
  assert.match(html, /ご自身の予約（デモ会員017）です/);
  assert.match(html, /<title>パーソナルジム予約 予約アプリ 動作確認ガイド<\/title>/);
});

test('build.mjs: node --check・暗い表示の切り替えが無い・外の URL を書かない', () => {
  const { spawnSync } = require('node:child_process');
  assert.strictEqual(spawnSync(process.execPath, ['--check', BUILD]).status, 0);
  const src = read(BUILD) + read(path.join(SKILL, 'templates', 'guide.css'));
  assert.ok(!/prefers-color-scheme:\s*dark/.test(src));
  assert.ok(!/https?:\/\//.test(read(path.join(SKILL, 'templates', 'guide.css'))));
  assert.ok(!/\.newContext\(|chromium\.launch\(/.test(read(BUILD)));
});

// ---------------------------------------------------------------- 0.2.0（T-E2）: 紹介文・締めの文・連絡先・文だけの項目

/** 組み立てて、フォルダ版と 1 ファイル版の HTML を返す（どちらも終了コード 0 が前提） */
function buildBoth(prefix, mutate) {
  const dir = setup(prefix, { mutate });
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  const folder = read(path.join(dir, 'output', 'index.html'));
  const single = read(path.join(dir, 'single', 'torisetsu.html'));
  assert.strictEqual(bodyText(single), bodyText(folder), '本文の文字がフォルダ版と 1 ファイル版で違います');
  return { dir, r, folder, single };
}
/** お問い合わせの欄（無ければ null） */
const contactOf = (html) => (/<section class="contact" id="contact">([\s\S]*?)<\/section>/.exec(html) || [])[1] ?? null;

test('0.2.0 guide.about: 文字は 1 段落・配列は 1 文 1 段落で、cover-lead より前（フォルダ版・1 ファイル版）・無ければ cover-about 0 件', () => {
  // ひな形（scenario.example.json）は about を文字で持つ
  const ex = exampleScenario('http://x/');
  assert.strictEqual(typeof ex.guide.about, 'string', 'ひな形に about があります');
  const one = buildBoth('about1');
  for (const html of [one.folder, one.single]) {
    const ps = [...html.matchAll(/<p class="cover-about">([^<]*)<\/p>/g)].map((m) => m[1]);
    assert.deepStrictEqual(ps, [ex.guide.about]);
    assert.ok(html.indexOf('class="cover-about"') < html.indexOf('class="cover-lead"'), 'cover-about が cover-lead より前');
    assert.ok(html.indexOf('<h1>') < html.indexOf('class="cover-about"'), '題名の後');
  }
  const arr = buildBoth('about2', (s) => {
    s.guide.about = ['1 文目の紹介です。', '利用者（{{var.customerName}}）向けです。'];
  });
  for (const html of [arr.folder, arr.single]) {
    const ps = [...html.matchAll(/<p class="cover-about">([^<]*)<\/p>/g)].map((m) => m[1]);
    assert.deepStrictEqual(ps, ['1 文目の紹介です。', '利用者（利用者 007）向けです。'], '差し込みも効く');
    assert.ok(html.lastIndexOf('class="cover-about"') < html.indexOf('class="cover-lead"'));
  }
  // lead が無くても about は出る
  const noLead = buildBoth('about3', (s) => {
    delete s.guide.lead;
  });
  assert.match(noLead.folder, /<p class="cover-about">/);
  assert.ok(!/class="cover-lead"/.test(noLead.folder));
  const none = buildBoth('about4', (s) => {
    delete s.guide.about;
  });
  assert.ok(!/class="cover-about"/.test(none.folder + none.single));
});

test('0.2.0 guide.closing: 省略すると決まりの文（app.name 入り）・書くとその文・最後の章の後でお問い合わせの前（両方の版）', () => {
  // 0.3.2: ひな形の連絡先は {}（節を出さない）になったので、並び（締めの文 → お問い合わせ）は連絡先を足して確かめる
  const def = buildBoth('closing1', (s) => {
    s.guide.contact = { name: '見本の窓口', email: 'sample@example.com' };
  });
  for (const html of [def.folder, def.single]) {
    assert.match(html, /<p class="closing">以上で、まちの図書室の動作確認ガイドとなります。<\/p>/);
    const at = html.indexOf('<p class="closing">');
    const lastChapter = html.lastIndexOf('<section class="chapter"');
    assert.ok(lastChapter >= 0 && html.indexOf('</section>', lastChapter) < at, '最後の章（の閉じ）より後');
    const contact = html.indexOf('<section class="contact" id="contact">');
    assert.ok(contact >= 0 && at < contact, 'お問い合わせより前（章 → 締めの文 → お問い合わせ → フッター）');
    assert.ok(contact < html.indexOf('<footer class="guide-footer">'), 'お問い合わせはフッターより前');
  }
  const own = buildBoth('closing2', (s) => {
    s.guide.closing = 'ご確認、ありがとうございました（{{var.customerName}}）。';
  });
  for (const html of [own.folder, own.single]) {
    assert.match(html, /<p class="closing">ご確認、ありがとうございました（利用者 007）。<\/p>/);
    assert.ok(!html.includes('動作確認ガイドとなります'), '書いたときは決まりの文を出さない');
  }
  // お問い合わせが無くても締めの文は出る（フッターの前）
  const noContact = buildBoth('closing3', (s) => {
    delete s.guide.contact;
  });
  assert.ok(noContact.folder.indexOf('<p class="closing">') < noContact.folder.indexOf('<footer'));
});

test('0.2.0 guide.contact: 文字は 0.1.6 と同じ 1 段落・無ければ欄も目次の項目も無い', () => {
  const str = buildBoth('contact1', (s) => {
    s.guide.contact = '受付（平日 10〜17 時）までお電話ください';
  });
  assert.strictEqual(contactOf(str.folder), '<h2>お問い合わせ</h2><p>受付（平日 10〜17 時）までお電話ください</p>');
  assert.match(str.folder, /<li><a href="#contact">お問い合わせ<\/a><\/li>/);
  assert.ok(!str.folder.includes('[object Object]'));
  const none = buildBoth('contact2', (s) => {
    delete s.guide.contact;
  });
  assert.strictEqual(contactOf(none.folder), null);
  assert.ok(!/id="contact"|href="#contact"/.test(none.folder + none.single));
});

test('0.2.0 guide.contact をオブジェクトで: 前置き（省略時は決まりの文）→ 名前・メール（mailto）・電話（tel）・URL（別タブ）の一覧 → 補足・1 ファイル版も作れる', () => {
  const full = buildBoth('contact3', (s) => {
    s.guide.contact = { name: 'まちの図書室 受付', email: 'info@example.com', phone: '03-0000-0000', url: 'https://example.com/contact', note: '平日 10〜17 時に受け付けます。' };
  });
  assert.ok(fs.existsSync(path.join(full.dir, 'single', 'torisetsu.html')), '1 ファイル版の自己検査がリンクで落ちていない');
  for (const html of [full.folder, full.single]) {
    const c = contactOf(html);
    assert.ok(c, 'お問い合わせの欄');
    assert.ok(!html.includes('[object Object]'));
    assert.match(c, /^<h2>お問い合わせ<\/h2><p class="contact-lead">ご不明な点がありましたら、以下までご連絡ください。<\/p><ul class="contact-list">/);
    assert.match(c, /<li><span class="contact-key">担当<\/span>まちの図書室 受付<\/li>/);
    assert.match(c, /<a href="mailto:info@example\.com">info@example\.com<\/a>/);
    assert.match(c, /<a href="tel:0300000000">03-0000-0000<\/a>/);
    assert.match(c, /<a href="https:\/\/example\.com\/contact" target="_blank" rel="noopener">https:\/\/example\.com\/contact<\/a>/);
    assert.match(c, /<\/ul><p class="contact-note">平日 10〜17 時に受け付けます。<\/p>$/);
    assert.ok(!/ここに連絡先を書きます/.test(c));
    const order = ['contact-lead', '担当', 'mailto:', 'tel:', 'https://example.com', 'contact-note'].map((k) => c.indexOf(k));
    assert.deepStrictEqual([...order].sort((a, b) => a - b), order, `並び: ${order}`);
  }
  // 前置きを書いたらその文
  const lead = buildBoth('contact4', (s) => {
    s.guide.contact = { lead: '担当までご連絡ください。', email: 'info@example.com' };
  });
  assert.match(contactOf(lead.folder), /<p class="contact-lead">担当までご連絡ください。<\/p>/);
  assert.ok(!contactOf(lead.folder).includes('ご不明な点がありましたら'));
  assert.ok(!/contact-key">(担当|電話|ページ)</.test(contactOf(lead.folder)), '書いていない項目は出さない');
});

test('0.2.1 guide.contact.name が「担当」で始まる（担当 菊池・担当：・担当:・担当者）: 見出しの「担当」を重ねない（「担当担当」にしない）', () => {
  const cases = [
    ['担当 菊池', '<li><span class="contact-key">担当</span>菊池</li>'],
    ['担当　菊池', '<li><span class="contact-key">担当</span>菊池</li>'],
    ['担当：菊池', '<li><span class="contact-key">担当</span>菊池</li>'],
    ['担当: 菊池', '<li><span class="contact-key">担当</span>菊池</li>'],
    ['担当者 山田', '<li><span class="contact-key">担当</span>山田</li>'],
    ['担当課 営業部', '<li>担当課 営業部</li>'],
    ['担当', '<li>担当</li>'],
    ['菊池（担当）', '<li><span class="contact-key">担当</span>菊池（担当）</li>'],
  ];
  cases.forEach(([name, want], i) => {
    const b = buildBoth(`contact-tanto${i}`, (s) => {
      s.guide.contact = { name, email: 'info@example.com' };
    });
    for (const html of [b.folder, b.single]) {
      const c = contactOf(html);
      assert.ok(c.includes(want), `${name}: ${c}`);
      assert.ok(!/担当<\/span>担当/.test(c), `${name}: 見出しの「担当」が重なっています`);
      assert.ok(!c.includes('担当担当'), name);
    }
  });
});

// 0.3.2: 旧=「{} なら『ここに連絡先を書きます』の枠」。予行で、その仮置きの枠が公開ページに残ったので、中身が無ければ節ごと出さない
test('0.3.2 guide.contact が {}・中身が空（前置きだけ・空の文字）: お問い合わせの節も目次の行も出さない・締めの文は残す（両方の版）', () => {
  for (const [prefix, contact] of [['contact5', {}], ['contact5b', { lead: 'お問い合わせ先' }], ['contact5c', '   ']]) {
    const b = buildBoth(prefix, (s) => {
      s.guide.contact = contact;
    });
    for (const html of [b.folder, b.single]) {
      assert.strictEqual(contactOf(html), null, prefix);
      assert.ok(!/id="contact"|href="#contact"|お問い合わせ/.test(html), `${prefix}: お問い合わせの節か目次の行が残っています`);
      assert.ok(!/ここに連絡先を書きます|contact-placeholder/.test(html), `${prefix}: 仮置きの枠が残っています`);
      assert.match(html, /<p class="closing">以上で、まちの図書室の動作確認ガイドとなります。<\/p>/, `${prefix}: 締めの文`);
      assert.ok(html.indexOf('<p class="closing">') < html.indexOf('<footer class="guide-footer">'), '締めの文はフッターの前');
    }
  }
});

test('0.3.2 guide.contact が補足（note）だけ: 節は出す・決まりの前置き（以下までご連絡ください）と仮置きの枠は出さない・書いた前置きは出す', () => {
  const only = buildBoth('contact6', (s) => {
    s.guide.contact = { note: '受付時間は決まり次第お知らせします。' };
  });
  for (const html of [only.folder, only.single]) {
    assert.strictEqual(contactOf(html), '<h2>お問い合わせ</h2><p class="contact-note">受付時間は決まり次第お知らせします。</p>');
    assert.match(html, /<li><a href="#contact">お問い合わせ<\/a><\/li>/);
  }
  const withLead = buildBoth('contact7', (s) => {
    s.guide.contact = { lead: 'お問い合わせ先', note: '受付時間は決まり次第お知らせします。' };
  });
  assert.strictEqual(contactOf(withLead.folder), '<h2>お問い合わせ</h2><p class="contact-lead">お問い合わせ先</p><p class="contact-note">受付時間は決まり次第お知らせします。</p>');
});

test('0.2.0 文だけの項目 { title, body }: 画像なしの枠に「画面の外（メールなど）」の印で描く・画像の確認（needed）に入らない・slug の画像は従来どおり要る', () => {
  const item = { title: '確認のメールが届きます', body: '登録すると、確認のメールが届きます（{{var.customerName}}）。' };
  const b = buildBoth('text1', (s) => {
    s.guide.chapters[0].cuts.splice(1, 0, item);
  });
  assert.ok(!fs.existsSync(path.join(b.dir, 'output', '確認のメールが届きます.png')));
  assert.ok(!/\[object Object\]/.test(b.folder + b.r.out));
  for (const html of [b.folder, b.single]) {
    const art = /<article class="cut-text">([\s\S]*?)<\/article>/.exec(html);
    assert.ok(art, '文だけの項目の枠');
    assert.ok(!/<img|<figure/.test(art[1]), '画像は無い');
    assert.match(art[1], /<p class="cut-tag">画面の外（メールなど）<\/p>/);
    assert.match(art[1], /<h3>確認のメールが届きます<\/h3>/);
    assert.match(art[1], /<p class="cut-body">登録すると、確認のメールが届きます（利用者 007）。<\/p>/);
    // slug と混ぜた順のまま（01-list → 文だけ → 02-detail）
    const at = ['id="cut-01-list"', 'class="cut-text"', 'id="cut-02-detail"'].map((k) => html.indexOf(k));
    assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], `並び: ${at}`);
    assert.strictEqual((html.match(/<article class="cut"/g) || []).length, CUTS.length, '画像の枠の数は変わらない');
  }
  // 1 ファイル版の img は画像のカットの数だけ
  assert.strictEqual((b.single.match(/<img /g) || []).length, CUTS.length);
  // 画像のカットは従来どおり確認する（文だけの項目があっても 02-detail が無ければ止まる）
  const miss = setup('text2', {
    mutate: (s) => {
      s.guide.chapters[0].cuts.push({ title: 'メール', body: '届きます。' });
    },
  });
  fs.unlinkSync(path.join(miss, 'output', '02-detail.png'));
  const r = build(miss);
  assert.strictEqual(r.status, 2, r.out);
  assert.match(r.stderr, /画像が 1 枚足りません: output\/02-detail\.png/);
  assert.ok(!/object|メール/.test(r.stderr), '文だけの項目を画像として探していない');
});

test('0.2.0 エスケープ: about・closing・連絡先・文だけの項目の < > & " \' はそのまま文字になる・javascript: の URL はリンクにしない（両方の版）', () => {
  const evil = `<b>太字</b> & "引用" 'x'`;
  const b = buildBoth('esc1', (s) => {
    s.guide.about = [evil];
    s.guide.closing = evil;
    s.guide.contact = { lead: evil, name: evil, email: `a@example.com"><script>x</script>`, phone: evil, url: 'javascript:alert(1)', note: evil };
    s.guide.chapters[0].cuts.push({ title: evil, body: evil });
  });
  const escaped = '&lt;b&gt;太字&lt;/b&gt; &amp; &quot;引用&quot; &#39;x&#39;';
  for (const html of [b.folder, b.single]) {
    const body = html.replace(/^[\s\S]*?<body>/, '');
    assert.ok(!body.includes('<b>'), '生の <b> があります');
    assert.ok(!/<script/i.test(html), '<script> があります');
    assert.match(body, new RegExp(`<p class="cover-about">${escaped}</p>`));
    assert.match(body, new RegExp(`<p class="closing">${escaped}</p>`));
    assert.match(body, new RegExp(`<p class="cut-body">${escaped}</p>`));
    assert.match(body, new RegExp(`<h3>${escaped}</h3>`));
    const c = contactOf(html);
    assert.match(c, new RegExp(`<p class="contact-lead">${escaped}</p>`));
    assert.match(c, new RegExp(`<p class="contact-note">${escaped}</p>`));
    assert.match(c, /<a href="mailto:a@example\.com&quot;&gt;&lt;script&gt;x&lt;\/script&gt;">/);
    assert.ok(!/href="javascript:/i.test(c), 'javascript: をリンクにしています');
    assert.match(c, /<span class="contact-key">ページ<\/span>javascript:alert\(1\)<\/li>/, 'http(s) でない URL は文字で出す');
  }
});

test('0.2.0 ジムの台本に連絡先（オブジェクト）・紹介文・文だけの項目を足しても組み立てられる（画像の枠は 12 のまま）', () => {
  const dir = tmpDir('build11');
  const s = readJson(path.join(__dirname, 'fixtures', 'gym.scenario.json'));
  s.guide.about = 'こちらの資料は、見本の予約アプリの流れを説明した資料です。';
  s.guide.contact = { name: '見本 受付', email: 'info@example.com' };
  s.guide.chapters[0].cuts.splice(1, 0, { title: '確認のメールが届きます', body: '登録すると、確認のメールが届きます。' });
  writeScenario(dir, s);
  fs.mkdirSync(path.join(dir, 'output'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
  for (const c of s.cuts) fs.writeFileSync(path.join(dir, 'output', `${c.slug}.png`), PNG);
  fs.writeFileSync(path.join(dir, 'state', 'session.json'), JSON.stringify({ customerName: 'デモ会員017', reservationDate: '2026-10-16', reservationCode: 'CGP-1' }));
  const r = build(dir);
  assert.strictEqual(r.status, 0, r.out);
  const html = read(path.join(dir, 'output', 'index.html'));
  assert.strictEqual((html.match(/<article class="cut"/g) || []).length, 12);
  assert.strictEqual((html.match(/<article class="cut-text"/g) || []).length, 1);
  assert.match(html, /<p class="closing">以上で、パーソナルジム予約の動作確認ガイドとなります。<\/p>/);
  assert.ok(fs.existsSync(path.join(dir, 'single', 'torisetsu.html')));
});
