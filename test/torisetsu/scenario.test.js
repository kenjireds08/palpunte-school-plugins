#!/usr/bin/env node
/**
 * torisetsu の台本の検証・差し込み・照合と、lib.mjs のソースの決まりごと（T-S1 の契約）。
 * ブラウザは使わない（Playwright 無しでも全部動く）。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EMPTY_TOOLS, SKILL, SCRIPTS, FIXTURES, LIB_URL, run, tmpDir, readJson, exampleScenario } = require('./helpers.js');

const GYM = path.join(FIXTURES, 'gym.scenario.json');
const EXAMPLE = path.join(SKILL, 'templates', 'scenario.example.json');
const BAD = path.join(FIXTURES, 'scenario.bad');
const lib = () => import(LIB_URL);

test('gym.scenario.json と scenario.example.json が検証を通る（終了コード 0）', () => {
  for (const f of [GYM, EXAMPLE]) {
    const r = run('lib.mjs', ['validate', '--scenario', f]);
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.stdout, /台本 OK/);
  }
});

test('--studio の直下の scenario.json を検証する（既定の置き場所）', () => {
  const dir = tmpDir('validate');
  fs.copyFileSync(GYM, path.join(dir, 'scenario.json'));
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  const empty = tmpDir('validate-empty');
  const r2 = run('lib.mjs', ['validate', '--studio', empty]);
  assert.strictEqual(r2.status, 1, r2.out);
  assert.match(r2.stderr, /台本が見つかりません/);
});

test('fixture に eval・js・CSS 以外の生コードが無い', () => {
  for (const f of [GYM, EXAMPLE]) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/\beval\b/i.test(src), `${f}: eval`);
    assert.ok(!/"js"\s*:/.test(src), `${f}: js キー`);
    assert.ok(!/=>|function\s*\(|<script/i.test(src), `${f}: コードらしい文字`);
  }
});

test('gym: ジムの流れの手順がすべて語彙で書けていて、手順ごとに _note に語彙名がある', async () => {
  const { VERBS } = await lib();
  const s = readJson(GYM);
  const steps = [
    ...Object.values(s.roles).flatMap((r) => [...r.login, ...(r.nameRead || [])]),
    ...s.cuts.flatMap((c) => c.steps),
    ...s.video.steps.filter((st) => st.do),
  ];
  for (const st of steps) {
    assert.ok(VERBS.includes(st.do), `語彙に無い動詞: ${st.do}`);
    assert.ok(typeof st._note === 'string' && st._note.startsWith(st.do), `_note が語彙名で始まっていません: ${JSON.stringify(st)}`);
  }
  const has = (pred) => steps.some(pred);
  const cust = s.roles.customer;
  assert.deepStrictEqual(cust.login.map((x) => x.do), ['goto', 'click', 'waitFor']);
  assert.strictEqual(cust.login[1].target.name, 'お客さんとしてデモでログイン');
  assert.strictEqual(cust.login[2].path, '/reserve/date');
  assert.ok(has((x) => x.do === 'clickFirst' && x.enabled === true && x.nameGte === '{{today+4:D}}'), '4 日以上先の押せる最初の日（10/12・10/13 の予行でも 10/15 以降）');
  assert.ok(!has((x) => x.nameGte === '{{today+2:D}}'), 'today+2 が残っていない');
  assert.ok(has((x) => x.do === 'click' && x.target?.name === 'FOCUS 60'), 'コース FOCUS 60');
  assert.ok(has((x) => x.do === 'clickFirst' && /:/.test(x.nameMatches || '')), '押せる最初の時刻');
  assert.ok(has((x) => x.do === 'clickFirst' && x.retryOnText === '同じ日のご予約は'), '同じ日は 1 件までで次の日');
  const adm = s.roles.admin.login;
  assert.strictEqual(adm[0].do, 'hrefFrom');
  assert.strictEqual(adm[0].role, 'customer');
  assert.strictEqual(adm[0].target.name, '管理画面（デモ）を開く合鍵リンク');
  assert.ok(adm.some((x) => x.do === 'click' && x.target.name === '管理画面（デモ）に入る'));
  assert.ok(has((x) => x.do === 'fill' && x.target?.placeholder === '氏名・電話番号・予約番号で検索' && x.value === '{{var.reservationCode}}'), '検索欄に予約番号');
  const reads = steps.filter((x) => x.do === 'read').map((x) => x.var).sort();
  assert.deepStrictEqual(reads, ['customerName', 'reservationCode', 'reservationDate']);
  assert.ok(has((x) => x.do === 'read' && x.var === 'reservationDate' && x.format === 'ymd'), 'reservationDate は YYYY-MM-DD（依頼文版と同じ形）');
});

test('gym・example とも: practice・video.slug reserve・voice・nameRead・video の先頭が goto /login・gym の hide', () => {
  for (const f of [GYM, EXAMPLE]) {
    const s = readJson(f);
    assert.strictEqual(s.app.practice, true, f);
    assert.strictEqual(s.video.slug, 'reserve', f);
    assert.ok(s.video.voice.character && s.video.voice.style, f);
    const nr = s.roles.customer.nameRead;
    assert.ok(nr.some((x) => x.do === 'read' && x.var === 'customerName'), f);
    assert.strictEqual(s.video.steps[0].do, 'goto', f);
    assert.strictEqual(s.video.steps[0].path, '/login', f);
    assert.strictEqual(s.video.fresh, true, f);
  }
  assert.deepStrictEqual(readJson(GYM).hide.map(({ _note, ...h }) => h), [{ hrefStartsWith: '/auth/demo/pair' }]);
});

test('example にジムの文言が無い', () => {
  const src = fs.readFileSync(EXAMPLE, 'utf8');
  for (const w of ['デモでログイン', 'FOCUS 60', '合鍵', 'personal-gym']) assert.ok(!src.includes(w), w);
});

test('見本の台本は <main> に頼らない: example に css "main" が無い・両台本の nameRead は css "main" で読まない', () => {
  const ex = readJson(EXAMPLE);
  const targets = [];
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (o && typeof o === 'object') {
      if (o.target) targets.push(o.target);
      Object.values(o).forEach(walk);
    }
  };
  walk(ex);
  assert.ok(targets.length > 5, '対象を集められている（テストの前提）');
  for (const t of targets) assert.ok(!(typeof t.css === 'string' && /^\s*main\b/.test(t.css)), `example に css main: ${JSON.stringify(t)}`);
  for (const f of [GYM, EXAMPLE]) {
    for (const st of readJson(f).roles.customer.nameRead) {
      if (st.do === 'read') assert.notStrictEqual(st.target.css, 'main', `${f}: nameRead が css main`);
    }
  }
  // gym の管理画面（08-detail）の main は実測で在るので、ここでは禁じない
});

test('gym: 12 枚（会員登録 → … → 顧客の詳細 → 休日の設定）・番号と同じ順・章 1 は 01〜06・章 2「管理画面でできること」は 07〜12', () => {
  const s = readJson(GYM);
  assert.deepStrictEqual(s.cuts.map((c) => c.slug), ['01-register', '02-login', '03-date', '04-time', '05-complete', '06-history', '07-reservations', '08-detail', '09-customers', '10-customer-detail', '11-holidays-week', '12-holidays-calendar']);
  assert.deepStrictEqual(s.guide.chapters.map((ch) => ch.cuts.length), [6, 6]);
  assert.strictEqual(s.guide.chapters[1].title, '管理画面でできること');
  assert.deepStrictEqual(s.guide.chapters.flatMap((ch) => ch.cuts), s.cuts.map((c) => c.slug));
});

test('gym: 管理画面の追加カットは押さない・入れない（予約の詳細の操作 4 つ・顧客のメモ・休日の設定）', async () => {
  const { forbidCheck } = await lib();
  const s = readJson(GYM);
  const c = (slug) => s.cuts.find((x) => x.slug === slug);
  // 会員登録: 同意のチェックに枠（チェックは入れない）
  assert.ok(c('01-register').marks.some((mk) => mk.target.role === 'checkbox' && /押せません/.test(mk.label)));
  // 予約の詳細: 4 つの操作に枠・どれも押さない
  const names = c('08-detail').marks.map((mk) => mk.target.name).filter(Boolean);
  assert.deepStrictEqual(names, ['来店済みにする', '無断キャンセルにする', '編集', 'キャンセル代行']);
  for (const n of names) assert.strictEqual(forbidCheck(s, { kind: 'click', name: n }).blocked, true, n);
  // 顧客の詳細: メモの欄と保存のボタンに枠・入力も保存もしない
  const cd = c('10-customer-detail');
  assert.deepStrictEqual(cd.steps.filter((x) => x.do === 'fill'), []);
  assert.ok(cd.marks.some((mk) => mk.target.name === 'メモを保存'));
  assert.strictEqual(forbidCheck(s, { kind: 'click', name: 'メモを保存' }).blocked, true);
  // 休日の設定: 開いてよい（paths から外した）が、見るだけ。押す・入れる手順が無い
  assert.ok(!s.forbid.paths.includes('/admin/holidays'));
  for (const slug of ['11-holidays-week', '12-holidays-calendar']) {
    assert.deepStrictEqual(c(slug).steps.filter((x) => ['click', 'clickFirst', 'fill'].includes(x.do)), [], slug);
    assert.strictEqual(c(slug).steps[0].path, '/admin/holidays');
  }
  for (const p of ['/admin/holidays', '/admin/customers/abc', '/admin/reservations/abc']) assert.strictEqual(forbidCheck(s, { kind: 'act', path: p }).blocked, true, p);
  for (const p of ['/admin', '/admin/customers', '/reserve/date']) assert.strictEqual(forbidCheck(s, { kind: 'act', path: p }).blocked, false, p);
});

test('forbid.viewOnly: 見るだけのページで押す・入れる手順は検証で NG・形の誤りも NG', async () => {
  const { validateScenario } = await lib();
  const cases = [
    [(s) => s.cuts[10].steps.push({ do: 'click', target: { role: 'button', name: '月' } }), 'cuts[11-holidays-week].steps[2]', 'do'],
    [(s) => s.cuts[9].steps.push({ do: 'fill', target: { role: 'textbox' }, value: 'x' }), 'cuts[10-customer-detail].steps[4]', 'do'],
    [(s) => (s.forbid.viewOnly = ['admin']), 'forbid', 'viewOnly'],
  ];
  for (const [mut, where, key] of cases) {
    const s = readJson(GYM);
    mut(s);
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === where && e.key === key), `${where} ${key}: ${JSON.stringify(errs)}`);
  }
});

test('gym: 予約履歴の枠は「先頭の項目」でなく、いま読んだ予約番号を含む項目（送り直して前の予約が先に並んでも外れない）', () => {
  const c = readJson(GYM).cuts.find((x) => x.slug === '06-history');
  assert.deepStrictEqual(c.marks.map((mk) => mk.target), [{ role: 'listitem', hasText: '{{var.reservationCode}}' }]);
  assert.ok(c.steps.some((st) => st.do === 'waitText' && st.text === '{{var.reservationCode}}'));
  assert.ok(!/一番上/.test(JSON.stringify(c)), '「一番上に出る」は送り直すと事実と違う');
});

test('gym: 会員登録・ログインの 2 枚はログインしない役で撮り、何も入力せず何も押さない', async () => {
  const { forbidCheck } = await lib();
  const s = readJson(GYM);
  const guest = s.roles.guest;
  assert.strictEqual(guest.state, false, 'ログイン状態を保存しない');
  assert.strictEqual(guest.nameRead, undefined);
  assert.deepStrictEqual(guest.login.map((x) => x.do), ['goto'], 'login は goto だけ（押さない）');
  for (const slug of ['01-register', '02-login']) {
    const c = s.cuts.find((x) => x.slug === slug);
    assert.strictEqual(c.role, 'guest', slug);
    assert.deepStrictEqual(c.steps.filter((x) => ['click', 'clickFirst', 'fill'].includes(x.do)), [], `${slug}: 入力・押す手順がある`);
    assert.ok(c.marks.length >= 3, slug);
    assert.ok(c.marks.every((mk) => !/デモ/.test(mk.target.name ?? '')), `${slug}: デモログインのボタンに枠`);
    assert.ok(/デモの会員/.test(c.caption), `${slug}: 説明に「デモの会員で入って撮っている」旨`);
    assert.ok(!/合鍵/.test(JSON.stringify(c)), `${slug}: 合鍵の話`);
  }
  assert.deepStrictEqual(s.cuts[0].steps[0], { do: 'goto', path: '/register', _note: s.cuts[0].steps[0]._note });
  assert.deepStrictEqual(s.cuts[1].steps[0].path, '/login');
  // 送信のボタンは forbid で押せない（押す前に止まる）。デモのログイン・新規会員登録の名前とは当たらない
  for (const name of ['登録する', 'ログインする']) assert.strictEqual(forbidCheck(s, { kind: 'click', name }).blocked, true, name);
  for (const name of ['お客さんとしてデモでログイン', '管理画面（デモ）に入る', 'この内容で予約する']) assert.strictEqual(forbidCheck(s, { kind: 'click', name }).blocked, false, name);
});

// 負例: 1 本ずつ、終了コード 1 と「場所（カット slug とステップ番号）・キー名」
const NEG = {
  'unknown-key': ['cuts[01-date].steps[1]', 'clik'],
  'empty-target': ['cuts[02-time].steps[2]', 'target'],
  'first-step-not-goto': ['cuts[01-date].steps[0]', 'do'],
  'click-forbid-button': ['cuts[06-detail].steps[5]', 'target'],
  'goto-forbid-path': ['cuts[07-customers].steps[0]', 'path'],
  'hreffrom-outside-login': ['cuts[05-reservations].steps[1]', 'do'],
  'video-step-no-say-sleep': ['video.steps[1]', 'say'],
  'marks-not-sequential': ['cuts[02-time].marks[1]', 'n'],
  'practice-missing': ['app', 'practice'],
  'practice-not-true': ['app', 'practice'],
  'hide-role': ['hide[0]', 'role'],
  'var-date-math': ['video.steps[3]', 'nameGte'],
  'voice-missing': ['video', 'voice'],
  'voice-empty-character': ['video.voice', 'character'],
  'voice-empty-style': ['video.voice', 'style'],
  'host-not-practice': ['app', 'baseUrl'],
};

test('負例のファイルが揃っている（12 本の契約＋practice・voice・練習用ホストの追加分）', () => {
  const files = fs.readdirSync(BAD).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
  assert.deepStrictEqual(files, Object.keys(NEG).sort());
  assert.ok(files.length >= 12);
});

for (const [name, [where, key]] of Object.entries(NEG)) {
  test(`負例 ${name}: 終了コード 1・場所 ${where}・キー ${key}`, () => {
    const r = run('lib.mjs', ['validate', '--scenario', path.join(BAD, `${name}.json`)]);
    assert.strictEqual(r.status, 1, r.out);
    const line = r.stderr.split('\n').find((l) => l.startsWith(`${where} キー ${key}:`));
    assert.ok(line, `「${where} キー ${key}:」の行がありません:\n${r.stderr}`);
    assert.match(r.stderr, /1 つも実行していません/);
  });
}

test('負例は 1 か所だけ壊してある（gym との差分の誤りは 1 種類）', async () => {
  const { validateScenario } = await lib();
  for (const name of Object.keys(NEG)) {
    const errs = validateScenario(readJson(path.join(BAD, `${name}.json`)));
    const kinds = new Set(errs.map((e) => e.where));
    assert.strictEqual(kinds.size, 1, `${name}: ${JSON.stringify(errs)}`);
  }
});

test('その他の検証: 知らない動詞・hrefFrom の自分参照・sleep を cut で使う・marks 1 つに n・hide の css に { }・say と sleep の両方', async () => {
  const { validateScenario } = await lib();
  const cases = [
    [(s) => (s.cuts[2].steps[1] = { do: 'evaluate', target: { css: 'x' } }), 'cuts[03-date].steps[1]', 'do'],
    [(s) => (s.roles.admin.login[0].role = 'admin'), 'roles.admin.login[0]', 'role'],
    [(s) => s.cuts[2].steps.push({ do: 'sleep', sec: 1 }), 'cuts[03-date].steps[3]', 'do'],
    [(s) => (s.cuts[4].marks[0].n = 1), 'cuts[05-complete].marks[0]', 'n'],
    [(s) => (s.hide = [{ css: 'a { color: red }' }]), 'hide[0]', 'css'],
    [(s) => (s.video.steps[0].sleep = 1), 'video.steps[0]', 'say'],
    [(s) => (s.video.voice.engine = 'eleven'), 'video.voice', 'engine'],
    [(s) => (s.guide.chapters[0].cuts.push('99-none')), 'guide.chapters[0]', 'cuts'],
    [(s) => (s.cuts[3].steps[4].nameMatches = '('), 'cuts[04-time].steps[4]', 'nameMatches'],
    [(s) => (s.cuts[4].steps[7].pattern = '予約番号'), 'cuts[05-complete].steps[7]', 'pattern'],
    [(s) => (s.cuts[2].steps[2].text = '{{today-1:D}}'), 'cuts[03-date].steps[2]', 'text'],
    [(s) => (s.cuts.push({ ...s.cuts[2] })), 'cuts[03-date]', 'slug'],
    [(s) => (s.cuts[5].marks[0].target.hasText = ''), 'cuts[06-history].marks[0]', 'target.hasText'],
    [(s) => (s.cuts[5].marks[0].target.hasText = '{{var.reservationDate+1:D}}'), 'cuts[06-history].marks[0].target', 'hasText'],
  ];
  for (const [mut, where, key] of cases) {
    const s = readJson(GYM);
    mut(s);
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === where && e.key === key), `${where} ${key}: ${JSON.stringify(errs)}`);
  }
});

test('sayReading: 空でない say がある動画の手順にだけ書ける（正例 1・負例 4）', async () => {
  const { validateScenario } = await lib();
  const ok = readJson(GYM);
  ok.video.steps[0].sayReading = 'ろぐいんのがめんで、おきゃくさんとしてでもでろぐいんをおします。';
  assert.deepStrictEqual(validateScenario(ok), []);
  const cases = [
    [(s) => (s.video.steps[1].sayReading = 'よみ'), 'video.steps[1]'], // sleep の手順（say が無い）
    [(s) => (s.video.steps[0].sayReading = ''), 'video.steps[0]'], // 空
    [(s) => (s.video.steps[0].sayReading = 3), 'video.steps[0]'], // 文字でない
    [(s) => (s.cuts[2].steps[0].sayReading = 'よみ'), 'cuts[03-date].steps[0]'], // 動画の外
  ];
  for (const [mut, where] of cases) {
    const s = readJson(GYM);
    mut(s);
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === where && e.key === 'sayReading'), `${where}: ${JSON.stringify(errs)}`);
  }
});

test('壊れた JSON は終了コード 1（読めない旨）', () => {
  const dir = tmpDir('broken');
  const f = path.join(dir, 'scenario.json');
  fs.writeFileSync(f, '{ "app": ');
  const r = run('lib.mjs', ['validate', '--scenario', f]);
  assert.strictEqual(r.status, 1, r.out);
  assert.match(r.stderr, /JSON として読めません/);
});

test('loadScenario: 既定の viewports・video の既定値を補う', async () => {
  const { loadScenario, DEFAULT_VIEWPORTS } = await lib();
  const s = loadScenario(EXAMPLE);
  assert.deepStrictEqual(s.viewports.mobile, { ...DEFAULT_VIEWPORTS.mobile });
  assert.deepStrictEqual(s.viewports.video, { width: 1024, height: 576, scale: 1 });
  assert.strictEqual(s.video.viewport, 'video');
  assert.strictEqual(s.video.maxSec, 45);
  assert.deepStrictEqual(s.forbid.paths, ['/settings']);
});

test('forbid.buttons: 空白と括弧を無視した部分一致（正例・負例）', async () => {
  const { forbidCheck, normalizeForMatch } = await lib();
  const sc = readJson(GYM);
  assert.strictEqual(forbidCheck(sc, { kind: 'click', name: '来店済みにする（デモ）' }).blocked, true);
  assert.strictEqual(forbidCheck(sc, { kind: 'click', name: '来店済みに する' }).blocked, true);
  assert.strictEqual(forbidCheck(sc, { kind: 'click', name: '「キャンセル」' }).blocked, true);
  assert.strictEqual(forbidCheck(sc, { kind: 'click', name: '来店済みの一覧' }).blocked, false);
  assert.strictEqual(forbidCheck(sc, { kind: 'click', name: 'この内容で予約する' }).blocked, false);
  assert.strictEqual(forbidCheck(sc, { kind: 'click', name: 'お客さんとしてデモでログイン' }).blocked, false);
  assert.strictEqual(normalizeForMatch('管理画面（デモ） に入る'), '管理画面デモに入る');
  // 休日の設定は 0.1.3 から「開いて撮るだけ」（forbid.viewOnly）。開くのは止めず、押す・入れるを止める
  assert.strictEqual(forbidCheck(sc, { kind: 'goto', path: '/admin/holidays/2026' }).blocked, false);
  assert.strictEqual(forbidCheck(sc, { kind: 'act', path: '/admin/holidays/2026' }).blocked, true);
  assert.strictEqual(forbidCheck(sc, { kind: 'goto', path: '/signup/x' }).blocked, true);
  assert.strictEqual(forbidCheck(sc, { kind: 'goto', path: 'http://localhost:3000/signup?x=1' }).blocked, true);
  assert.strictEqual(forbidCheck(sc, { kind: 'goto', path: '/admin' }).blocked, false);
});

test('gym の台本が押すボタンは、どれも forbid に当たらない', async () => {
  const { forbidCheck } = await lib();
  const s = readJson(GYM);
  const steps = [...Object.values(s.roles).flatMap((r) => [...r.login, ...(r.nameRead || [])]), ...s.cuts.flatMap((c) => c.steps), ...s.video.steps];
  for (const st of steps.filter((x) => x.do === 'click' || x.do === 'clickFirst')) {
    const name = st.target.name ?? st.target.text ?? '';
    assert.strictEqual(forbidCheck(s, { kind: 'click', name }).blocked, false, name);
  }
});

test('日付の差し込みは JST（TZ=UTC でも同じ値）・{{var.x}} はそのまま', () => {
  // 2026-10-11 23:30 JST = 2026-10-11 14:30 UTC（UTC と JST で日付が同じ）／2026-10-12 00:30 JST = 10-11 15:30 UTC（日付がずれる）
  const prog = `import(${JSON.stringify(LIB_URL)}).then((m) => {
    const out = [];
    for (const now of [Date.UTC(2026, 9, 11, 14, 30), Date.UTC(2026, 9, 11, 15, 30)]) {
      out.push(m.interpolate('{{today+2:D}}|{{today+3:D}}|{{today+2:YMD}}|{{today:YMD}}|{{var.customerName}}', { customerName: 'デモ会員 017' }, now));
    }
    console.log(JSON.stringify(out));
  });`;
  const results = ['UTC', 'Asia/Tokyo', 'America/Los_Angeles'].map((tz) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', prog], { encoding: 'utf8', env: { ...process.env, TZ: tz } });
    assert.strictEqual(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  });
  for (const r of results) assert.deepStrictEqual(r, ['13|14|2026-10-13|2026-10-11|デモ会員 017', '14|15|2026-10-14|2026-10-12|デモ会員 017']);
});

test('差し込み: 来月にまたがる D・知らない変数・変数の日付計算は止まる', async () => {
  const { interpolate, TorisetsuError, EXIT } = await lib();
  const oct30 = Date.UTC(2026, 9, 30, 3, 0);
  assert.strictEqual(interpolate('{{today+1:D}}', {}, oct30), '31');
  assert.strictEqual(interpolate('{{today+2:YMD}}', {}, oct30), '2026-11-01');
  const code = (fn) => {
    try {
      fn();
    } catch (e) {
      assert.ok(e instanceof TorisetsuError, String(e));
      return e.code;
    }
    return 0;
  };
  assert.strictEqual(code(() => interpolate('{{today+2:D}}', {}, oct30)), EXIT.USAGE);
  assert.strictEqual(code(() => interpolate('{{var.reservationCode}}', {}, oct30)), EXIT.LOGIN);
  assert.strictEqual(code(() => interpolate('{{var.reservationDate+1:D}}', { reservationDate: '2026-10-13' }, oct30)), EXIT.USAGE);
});

test('toYmd: 「10月16日」は次に来るその日・年つきはそのまま', async () => {
  const { toYmd } = await lib();
  const oct11 = Date.UTC(2026, 9, 11, 3, 0);
  assert.strictEqual(toYmd('10月16日(金) 10:00', oct11), '2026-10-16');
  assert.strictEqual(toYmd('１月５日', oct11), '2027-01-05');
  assert.strictEqual(toYmd('2026/12/01', oct11), '2026-12-01');
  assert.strictEqual(toYmd('予約番号 R-1', oct11), null);
});

test('toHideCss: hrefStartsWith を a[href^="…"] に展開・!important つき', async () => {
  const { toHideCss, hideSelector } = await lib();
  assert.strictEqual(toHideCss([{ hrefStartsWith: '/auth/demo/pair' }]), 'a[href^="/auth/demo/pair"] { visibility: hidden !important; }');
  assert.strictEqual(hideSelector([{ hrefStartsWith: '/a"b' }, { css: '.x' }]), 'a[href^="/a\\"b"], .x');
  assert.strictEqual(toHideCss([]), '');
});

test('声のエンジン: 設定は lib の ENGINES 1 か所・台本の voice.engine で選ぶ・URL は環境変数で差し替え', async () => {
  const { ENGINES, DEFAULT_ENGINE, voiceEngine, creditFor } = await lib();
  assert.strictEqual(DEFAULT_ENGINE, 'voicevox');
  assert.strictEqual(ENGINES.voicevox.port, 50021);
  assert.strictEqual(ENGINES.aivisspeech.port, 10101);
  for (const e of Object.values(ENGINES)) for (const k of ['engineName', 'host', 'port', 'creditPrefix', 'startHint', 'policyUrl']) assert.ok(e[k], `${e.id}.${k}`);
  const saved = process.env.TORISETSU_VOICE_BASE_URL;
  delete process.env.TORISETSU_VOICE_BASE_URL;
  try {
    assert.strictEqual(voiceEngine(readJson(GYM)).baseUrl, 'http://127.0.0.1:50021');
    assert.strictEqual(voiceEngine({ voice: { engine: 'aivisspeech' } }).baseUrl, 'http://127.0.0.1:10101');
    process.env.TORISETSU_VOICE_BASE_URL = 'http://127.0.0.1:9999/';
    assert.strictEqual(voiceEngine(readJson(GYM)).baseUrl, 'http://127.0.0.1:9999');
  } finally {
    if (saved === undefined) delete process.env.TORISETSU_VOICE_BASE_URL;
    else process.env.TORISETSU_VOICE_BASE_URL = saved;
  }
  assert.strictEqual(creditFor(ENGINES.voicevox, 'ずんだもん'), 'VOICEVOX:ずんだもん');
});

test('lib.mjs: 使えない言葉・書き方が無い（コメントも含む）・node --check', () => {
  const f = path.join(SCRIPTS, 'lib.mjs');
  const src = fs.readFileSync(f, 'utf8');
  for (const w of ['ちーけんさん', '~/.claude', 'CLAUDE_PLUGIN_ROOT', 'import.meta.dirname', 'ffprobe']) assert.ok(!src.includes(w), w);
  assert.ok(!/python/i.test(src), 'python');
  assert.ok(!/50021|10101/.test(src.replace(/ENGINES = Object\.freeze\(\{[\s\S]*?\n\}\);/, '')), 'ポート番号が ENGINES の外にあります');
  assert.ok(!/shell:\s*true/.test(src));
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
});

test('lib.mjs: 凍結した公開関数・定数がすべて export されている', async () => {
  const m = await lib();
  const names = ['EXIT', 'CONST', 'OUTPUT_EXTS', 'NPM_INSTALL_LINE', 'SCRIPTS_DIR', 'SKILL_DIR', 'TOOL_NAMES', 'skillVersion', 'HIDE_ATTR', 'MARK_ATTR', 'ENGINES', 'DEFAULT_ENGINE', 'voiceEngine', 'creditFor', 'TorisetsuError', 'fail', 'main', 'parseArgs', 'studioDir', 'studioPaths', 'ensureStudioDirs', 'writeSecretJson', 'readSession', 'writeSession', 'checkOutputPublic', 'loadPlaywright', 'launchBrowser', 'ffmpegPath', 'validateScenario', 'formatErrors', 'loadScenario', 'practiceHosts', 'videoTimeline', 'todayJst', 'interpolate', 'toYmd', 'normalizeForMatch', 'forbidCheck', 'toHideCss', 'hideSelector', 'resolveTarget', 'describeTarget', 'waitVisibleOne', 'openRole', 'runSteps', 'markBoxes', 'settle', 'AFTER_CLICK_SETTLE', 'waitScreenQuiet', 'isWriteRequest', 'confirmLine', 'RELOAD_AFTER_MS', 'isConfirmPress', 'isLoginButtonName', 'scenarioWarnings', 'exploreDups'];
  for (const n of names) assert.ok(n in m, n);
  assert.strictEqual(m.CONST.rippleColor, '#ffffff');
  assert.strictEqual(m.CONST.markColor, '#E5484D');
  assert.strictEqual(m.SKILL_DIR, SKILL);
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  for (const n of names) assert.ok(doc.includes(n), `references/scenario.md の付録に ${n} がありません`);
});

test('context を作るのは lib だけ: lib 以外の道具に browser.newContext( と chromium.launch( が 0 件（shoot・record は名指し）', () => {
  const tools = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith('.mjs') && f !== 'lib.mjs');
  for (const f of tools) {
    const src = fs.readFileSync(path.join(SCRIPTS, f), 'utf8');
    assert.ok(!src.includes('browser.newContext('), `${f}: browser.newContext(`);
    assert.ok(!src.includes('chromium.launch('), `${f}: chromium.launch(`);
    assert.ok(!/\.newContext\(/.test(src), `${f}: newContext（openRole を使ってください）`);
  }
  for (const f of ['shoot.mjs', 'record.mjs']) {
    if (!tools.includes(f)) continue;
    assert.match(fs.readFileSync(path.join(SCRIPTS, f), 'utf8'), /openRole\(/, `${f}: openRole を使っていません`);
  }
});

test('lib.mjs を別名のパス（シンボリックリンク・相対）で起動しても validate が動く（黙って 0 で終わらない）', () => {
  const dir = tmpDir('link');
  const link = path.join(dir, 'skill');
  fs.symlinkSync(SKILL, link, 'dir');
  const r = spawnSync(process.execPath, [path.join(link, 'scripts', 'lib.mjs'), 'validate', '--scenario', GYM], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /台本 OK/);
  const r2 = spawnSync(process.execPath, [path.join('scripts', 'lib.mjs'), 'validate', '--scenario', GYM], { encoding: 'utf8', cwd: SKILL });
  assert.match(r2.stdout, /台本 OK/);
  const r3 = spawnSync(process.execPath, [path.join(SCRIPTS, 'lib.mjs')], { encoding: 'utf8' });
  assert.strictEqual(r3.status, 1, '引数なしは使い方を出して 1');
});

test('practice-hosts.json の初期値', async () => {
  const { practiceHosts } = await lib();
  assert.deepStrictEqual(practiceHosts(), ['localhost', '127.0.0.1']);
});

test('videoTimeline: say は narration の sec・sleep は秒', async () => {
  const { videoTimeline, loadScenario } = await lib();
  const s = loadScenario(GYM);
  const t = videoTimeline(s, { lines: [{ index: 0, say: s.video.steps[0].say, sec: 3.4 }] });
  assert.strictEqual(t.length, s.video.steps.length);
  assert.deepStrictEqual(t[0], { index: 0, say: s.video.steps[0].say, sec: 3.4 });
  assert.ok(typeof s.video.steps[1].sleep === 'number');
  assert.deepStrictEqual(t[1], { index: 1, say: null, sec: s.video.steps[1].sleep });
  assert.strictEqual(t[2].sec, null);
  assert.strictEqual(t.filter((x) => x.say).length, 5);
});

test('ffmpegPath・loadPlaywright: 作業フォルダに無ければ終了コード 4 と npm install の 1 行', () => {
  const dir = tmpDir('nodeps');
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  const prog = `import(${JSON.stringify(LIB_URL)}).then(async (m) => {
    for (const f of [() => m.ffmpegPath(process.argv[1]), () => m.loadPlaywright(process.argv[1])]) {
      try { await f(); console.log('no-error'); } catch (e) { console.log(e.code + '\\t' + e.hint); }
    }
  });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', prog, dir], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.strictEqual(lines.length, 2);
  for (const l of lines) assert.strictEqual(l, `4\tnpm install --prefix "${EMPTY_TOOLS}" --save-dev --save-exact playwright@1.61.1 ffmpeg-static`); // 0.3.7: パスは引用符つき
});

// ---------------------------------------------------------------- 0.2.0（T0・T-L）: explore 用の export・guide.about・closing・contact の形・文だけの項目

test('0.2.0 lib: explore 用に足した export（pathnameOf・sameOriginHref・assertPathAllowed・hideInitScript・newPlainContext・isTextItem・CONTACT_KEYS）と TOOL_NAMES 7 本・CONST の explore 4 キー', async () => {
  const m = await lib();
  for (const n of ['pathnameOf', 'sameOriginHref', 'assertPathAllowed', 'hideInitScript', 'newPlainContext', 'isTextItem']) assert.strictEqual(typeof m[n], 'function', n);
  assert.deepStrictEqual(m.TOOL_NAMES, ['check', 'explore', 'shoot', 'build', 'narrate', 'record', 'mux']);
  assert.deepStrictEqual([m.CONST.exploreMaxPages, m.CONST.exploreDepth, m.CONST.exploreBudgetSec, m.CONST.exploreAriaMaxBytes], [24, 3, 120, 8192]); // 0.3.6: 旧=[15, 3, 90, 8192]（メニューを一通り見るため）
  assert.deepStrictEqual([...m.CONTACT_KEYS], ['lead', 'name', 'email', 'phone', 'url', 'note']);
  // pathnameOf: クエリと # を落とす（合鍵の値を path に残さない）
  assert.strictEqual(m.pathnameOf('/staff/pair?k=abc#x'), '/staff/pair');
  assert.strictEqual(m.pathnameOf('https://example.invalid/a/b?x=1'), '/a/b');
  // sameOriginHref: 同じオリジンは URL・外は終了コード 3
  const u = m.sameOriginHref('http://127.0.0.1:3000/', '/items?x=1', 'explore');
  assert.strictEqual(u.href, 'http://127.0.0.1:3000/items?x=1');
  assert.strictEqual(m.sameOriginHref('http://127.0.0.1:3000/top', 'items', 'w').pathname, '/items');
  for (const href of ['http://example.invalid/x', 'http://127.0.0.1:3001/items', 'https://127.0.0.1:3000/items']) {
    assert.throws(() => m.sameOriginHref('http://127.0.0.1:3000/', href, 'explore'), (e) => e instanceof m.TorisetsuError && e.code === m.EXIT.FAIL && /アプリの外/.test(e.message), href);
  }
  // assertPathAllowed: forbid.paths に当たれば e.forbid つきで止まる・当たらなければ何もしない
  const sc = readJson(GYM);
  assert.doesNotThrow(() => m.assertPathAllowed(sc, '/admin', 'w'));
  assert.throws(() => m.assertPathAllowed(sc, '/signup/x', 'w'), (e) => e instanceof m.TorisetsuError && e.forbid === true && e.code === m.EXIT.FAIL);
  // isTextItem: slug（文字）は false・{ title, body } は true
  assert.strictEqual(m.isTextItem('01-register'), false);
  assert.strictEqual(m.isTextItem({ title: 't', body: 'b' }), true);
  assert.strictEqual(m.isTextItem(null), false);
  assert.strictEqual(m.isTextItem(['x']), false);
});

test('0.2.0 guide.about: 文字・文字の配列は OK／数値・空の文字・空の配列・空の文字を含む配列は NG', async () => {
  const { validateScenario } = await lib();
  for (const about of ['こちらの資料は、予約の流れを説明した資料です。', ['1 文目です。', '2 文目です。']]) {
    const s = readJson(GYM);
    s.guide.about = about;
    assert.deepStrictEqual(validateScenario(s), [], JSON.stringify(about));
  }
  for (const about of [3, '', '   ', [], ['ok', ''], ['ok', 1], { text: 'x' }]) {
    const s = readJson(GYM);
    s.guide.about = about;
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === 'guide' && e.key === 'about'), `${JSON.stringify(about)}: ${JSON.stringify(errs)}`);
  }
});

test('0.2.0 guide.closing: 文字は OK／数値・空の文字・配列は NG', async () => {
  const { validateScenario } = await lib();
  const ok = readJson(GYM);
  ok.guide.closing = '以上で、ジムの予約アプリの動作確認ガイドとなります。';
  assert.deepStrictEqual(validateScenario(ok), []);
  for (const closing of [1, '', ['以上です。']]) {
    const s = readJson(GYM);
    s.guide.closing = closing;
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === 'guide' && e.key === 'closing'), `${JSON.stringify(closing)}: ${JSON.stringify(errs)}`);
  }
});

test('0.2.0 guide.contact: 文字（0.1.6 の形）はそのまま OK・{ lead, name, email, phone, url, note } は一部でも空でも OK／知らないキー・空の値・文字でない値・数値は NG', async () => {
  const { validateScenario } = await lib();
  assert.strictEqual(typeof readJson(GYM).guide.contact, 'string', '前提: gym は 0.1.6 の文字の形');
  const oks = [
    'ここに連絡先を書きます',
    { lead: 'ご不明な点がありましたら、以下までご連絡ください。', name: '見本ジム 受付', email: 'info@example.com', phone: '03-0000-0000', url: 'https://example.com/contact', note: '平日 10:00〜18:00' },
    { name: '見本ジム 受付' },
    {},
  ];
  for (const contact of oks) {
    const s = readJson(GYM);
    s.guide.contact = contact;
    assert.deepStrictEqual(validateScenario(s), [], JSON.stringify(contact));
  }
  const ngs = [
    [{ name: '受付', fax: '03-0000-0001' }, 'guide.contact', 'fax'],
    [{ email: '' }, 'guide.contact', 'email'],
    [{ phone: 300000000 }, 'guide.contact', 'phone'],
    [{ name: ['受付'] }, 'guide.contact', 'name'],
    [5, 'guide', 'contact'],
    [['受付'], 'guide', 'contact'],
  ];
  for (const [contact, where, key] of ngs) {
    const s = readJson(GYM);
    s.guide.contact = contact;
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === where && e.key === key), `${JSON.stringify(contact)} → ${where} ${key}: ${JSON.stringify(errs)}`);
  }
  // _note はどこでも書ける（既存の決まり）
  const n = readJson(GYM);
  n.guide.contact = { _note: '説明文に連絡先が無いので空', lead: 'ご不明な点がありましたら、以下までご連絡ください。' };
  assert.deepStrictEqual(validateScenario(n), []);
});

test('0.2.0 文だけの項目: 章の cuts に { title, body } を slug と混ぜて書ける／title・body が無い・空・知らないキー・差し込みの誤りは NG・知らない slug は従来どおり NG', async () => {
  const { validateScenario } = await lib();
  const ok = readJson(GYM);
  ok.guide.chapters[0].cuts.splice(1, 0, { title: '確認のメールが届きます', body: '登録すると、登録したメールアドレスに確認のメールが届きます（画面の外のため、画像はありません）。' });
  ok.guide.chapters[1].cuts.push({ _note: '画面の外', title: '予約日の前日', body: '{{today:YMD}} 時点の決まりです。' });
  assert.deepStrictEqual(validateScenario(ok), []);
  const cases = [
    [{ title: 'メール' }, 'guide.chapters[0].cuts[1]', 'body'],
    [{ body: '本文だけ' }, 'guide.chapters[0].cuts[1]', 'title'],
    [{ title: '', body: 'x' }, 'guide.chapters[0].cuts[1]', 'title'],
    [{ title: 'x', body: '  ' }, 'guide.chapters[0].cuts[1]', 'body'],
    [{ title: 'x', body: 3 }, 'guide.chapters[0].cuts[1]', 'body'],
    [{ title: 'x', body: 'y', image: 'a.png' }, 'guide.chapters[0].cuts[1]', 'image'],
    [{ title: 'x', body: '{{today-1:D}}' }, 'guide.chapters[0].cuts[1]', 'body'],
    ['99-none', 'guide.chapters[0]', 'cuts'],
  ];
  for (const [item, where, key] of cases) {
    const s = readJson(GYM);
    s.guide.chapters[0].cuts.splice(1, 0, item);
    const errs = validateScenario(s);
    assert.ok(errs.some((e) => e.where === where && e.key === key), `${JSON.stringify(item)} → ${where} ${key}: ${JSON.stringify(errs)}`);
  }
  // 文だけの項目だけの章でも検証は通る（章に画像が 1 枚も無くてもよい）
  const only = readJson(GYM);
  only.guide.chapters.push({ title: '画面の外で起きること', cuts: [{ title: 'メール', body: '確認のメールが届きます。' }] });
  assert.deepStrictEqual(validateScenario(only), []);
});

test('0.2.0 の新しいキーを全部入れた台本も validate（直接起動）が終了コード 0・0.1.6 の台本（gym・example）は誤り 0 のまま', async () => {
  const { validateScenario } = await lib();
  for (const f of [GYM, EXAMPLE]) assert.deepStrictEqual(validateScenario(readJson(f)), [], f);
  const s = readJson(GYM);
  s.guide.about = ['こちらの資料は、予約の流れを説明した資料です。'];
  s.guide.closing = '以上で、動作確認ガイドとなります。';
  s.guide.contact = { lead: 'ご不明な点がありましたら、以下までご連絡ください。', name: '受付' };
  s.guide.chapters[0].cuts.push({ title: 'メール', body: '確認のメールが届きます。' });
  const dir = tmpDir('v020');
  const f = path.join(dir, 'scenario.json');
  fs.writeFileSync(f, JSON.stringify(s));
  const r = run('lib.mjs', ['validate', '--scenario', f]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /台本 OK/);
});

// ---------------------------------------------------------------- 0.2.1: validate の警告（NG ではない）

test('0.2.1 scenarioWarnings: 押したあとに待ちも枠も無いカット・前のカットと同じ goto で枠 0 のカットを警告・gym と example は警告 0', async () => {
  const { scenarioWarnings, validateScenario } = await lib();
  for (const f of [GYM, EXAMPLE]) assert.deepStrictEqual(scenarioWarnings(readJson(f)), [], f);
  const s = readJson(GYM);
  const role = s.cuts.find((c) => c.role === 'customer').role;
  const mark = [{ target: { role: 'heading', name: 'x' }, label: 'ここ' }];
  s.cuts.push(
    // 1) 押したあと待たない・枠なし（前のカットと別の goto）→ 押した手順の警告
    { slug: '90-press-nowait', role, title: '押した先', steps: [{ do: 'goto', path: '/w-a' }, { do: 'click', target: { role: 'button', name: '次へ' } }] },
    // 2) 押したあと waitFor あり → 警告しない
    { slug: '91-press-wait', role, title: '押した先', steps: [{ do: 'goto', path: '/w-b' }, { do: 'click', target: { role: 'button', name: '次へ' } }, { do: 'waitFor', target: { role: 'heading', name: '次の段' } }] },
    // 3) 押したあと待たないが枠あり → 警告しない
    { slug: '92-press-marks', role, title: '押した先', steps: [{ do: 'goto', path: '/w-c' }, { do: 'clickFirst', target: { role: 'button' } }], marks: mark },
    // 4) 前のカット（92）と同じ goto・枠なし・押さない → 同じ画面の警告だけ
    { slug: '93-same-goto', role, title: '同じ画面', steps: [{ do: 'goto', path: '/w-c' }] },
    // 5) 前のカットと同じ goto だが枠あり → 警告しない
    { slug: '94-same-goto-marks', role, title: '同じ画面', steps: [{ do: 'goto', path: '/w-c' }], marks: mark },
  );
  s.guide.chapters[0].cuts.push('90-press-nowait', '91-press-wait', '92-press-marks', '93-same-goto', '94-same-goto-marks');
  assert.deepStrictEqual(validateScenario(s), [], '警告は誤りではない');
  const w = scenarioWarnings(s);
  assert.deepStrictEqual(w.map((x) => x.where), ['cuts[90-press-nowait].steps[1]', 'cuts[93-same-goto].steps[0]'], JSON.stringify(w));
  assert.match(w[0].message, /waitFor/);
  assert.match(w[0].message, /--press/);
  assert.match(w[1].message, /前のカットと同じ \/w-c/);
  // 直接起動: 終了コード 0・「台本 OK」の後に「注意:」の行と件数
  const dir = tmpDir('v021-warn');
  const f = path.join(dir, 'scenario.json');
  fs.writeFileSync(f, JSON.stringify(s));
  const r = run('lib.mjs', ['validate', '--scenario', f]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /台本 OK/);
  // 0.3.6: gym の動画の steps[3]〜[4]（声の無い clickFirst・click で 3.5 秒）も「声の無い手順が 2 つ続く」の注意に当たる（旧=2 件）
  // 0.4.0: 足したカット 92・94 の枠の文「ここ」は、何ができるかの無い文として文の注意に当たる（旧=3 件）
  const notes = r.stdout.split('\n').filter((l) => l.startsWith('注意: '));
  assert.strictEqual(notes.length, 5, r.stdout);
  assert.strictEqual(notes.filter((l) => l.startsWith('注意: video.steps[3]: ') && l.includes('声の無い手順が 2 つ続きます')).length, 1, r.stdout);
  assert.deepStrictEqual(notes.filter((l) => l.includes('何ができるかを足してください')).map((l) => l.split(':')[1].trim()), ['cuts[92-press-marks].marks[0]', 'cuts[94-same-goto-marks].marks[0]'], r.stdout);
  assert.match(r.stdout, /注意 5 件（台本は通っています/);
  assert.ok(r.stdout.indexOf('台本 OK') < r.stdout.indexOf('注意: '));
  // 0.3.6: gym の台本は「声の無い手順が 2 つ続く」（steps[3]〜[4]）の注意 1 件だけ（旧=注意なし。0.3.5 までは point が続くときだけ見ていた）
  const r2 = run('lib.mjs', ['validate', '--scenario', GYM]);
  assert.strictEqual(r2.status, 0, r2.out);
  const gymNotes = r2.stdout.split('\n').filter((l) => l.startsWith('注意: '));
  assert.strictEqual(gymNotes.length, 1, r2.stdout);
  assert.ok(gymNotes[0].startsWith('注意: video.steps[3]: ') && gymNotes[0].includes('声の無い手順が 2 つ続きます'), r2.stdout);
  assert.match(r2.stdout, /注意 1 件（台本は通っています/);
  // 警告の無い台本（ひな形）は「注意」の行を出さない
  const exDir = tmpDir('v021-nowarn');
  const exFile = path.join(exDir, 'scenario.json');
  fs.writeFileSync(exFile, JSON.stringify(exampleScenario('http://127.0.0.1:3000/')));
  const r3 = run('lib.mjs', ['validate', '--scenario', exFile]);
  assert.strictEqual(r3.status, 0, r3.out);
  assert.doesNotMatch(r3.stdout, /注意/);
});

// ---------------------------------------------------------------- 0.2.3: 探索で同じ名前が 2 つ以上のものを押す手順の警告

test('0.2.3 scenarioWarnings（exploreDups）・exploreDups・validate: 探索で count 2 以上の名前を click の対象にして first が無い手順だけ「注意:」', async () => {
  const { scenarioWarnings, validateScenario, exploreDups } = await lib();
  const dups = [{ kind: 'link', name: 'お知らせ', count: 2, where: 'guest の /' }, { kind: 'button', name: '次へ', count: 3, where: 'customer-press-wizard の /wizard' }];
  const s = readJson(GYM);
  const role = s.cuts.find((c) => c.role === 'customer').role;
  const mark = [{ target: { role: 'heading', name: 'x' }, label: 'ここ' }];
  s.cuts.push(
    // 1) 押す・first なし → 警告
    { slug: '95-dup-click', role, title: 'a', steps: [{ do: 'goto', path: '/d-a' }, { do: 'click', target: { role: 'link', name: 'お知らせ' } }], marks: mark },
    // 2) first: true → 警告しない
    { slug: '96-dup-first', role, title: 'b', steps: [{ do: 'goto', path: '/d-b' }, { do: 'click', target: { role: 'link', name: 'お知らせ', first: true } }], marks: mark },
    // 3) hasText で絞る → 警告しない
    { slug: '97-dup-hastext', role, title: 'c', steps: [{ do: 'goto', path: '/d-c' }, { do: 'click', target: { role: 'button', name: '次へ', hasText: '次' } }], marks: mark },
    // 4) 枠だけ（押さない）→ 警告しない
    { slug: '98-dup-mark', role, title: 'd', steps: [{ do: 'goto', path: '/d-d' }], marks: [{ target: { role: 'link', name: 'お知らせ' }, label: 'ここ' }] },
    // 5) 名前は同じでも role が違う（button「お知らせ」）→ 警告しない
    { slug: '99-dup-role', role, title: 'e', steps: [{ do: 'goto', path: '/d-e' }, { do: 'click', target: { role: 'button', name: 'お知らせ' } }], marks: mark },
  );
  s.guide.chapters[0].cuts.push('95-dup-click', '96-dup-first', '97-dup-hastext', '98-dup-mark', '99-dup-role');
  s.video.steps.push({ sleep: 1, do: 'click', target: { role: 'button', name: '次へ' } });
  assert.deepStrictEqual(validateScenario(s), [], '警告は誤りではない');
  assert.deepStrictEqual(scenarioWarnings(s), [], '探索の結果を渡さなければ、この警告は出ない');
  const w = scenarioWarnings(s, { exploreDups: dups });
  const vIdx = s.video.steps.length - 1;
  assert.deepStrictEqual(w.map((x) => x.where), ['cuts[95-dup-click].steps[1]', `video.steps[${vIdx}]`], JSON.stringify(w));
  assert.match(w[0].message, /guest の \/ にリンク「お知らせ」が 2 つ/);
  assert.match(w[0].message, /"first": true/);
  assert.match(w[1].message, /ボタン「次へ」が 3 つ/);

  // exploreDups: work/explore/*/summary.json の pages と press.stages の count だけを拾う・壊れたファイルは飛ばす
  const dir = tmpDir('v023-dups');
  const ex = path.join(dir, 'work', 'explore');
  fs.mkdirSync(path.join(ex, 'guest'), { recursive: true });
  fs.mkdirSync(path.join(ex, 'customer-press-wizard'), { recursive: true });
  fs.mkdirSync(path.join(ex, 'broken'), { recursive: true });
  fs.writeFileSync(path.join(ex, 'guest', 'summary.json'), JSON.stringify({ pages: [{ path: '/', links: [{ name: 'お知らせ', count: 2 }, { name: 'ログイン' }], buttons: [] }] }));
  fs.writeFileSync(path.join(ex, 'customer-press-wizard', 'summary.json'), JSON.stringify({ pages: [{ path: '/wizard', links: [], buttons: [{ name: '14', disabled: false }] }], press: { stages: [{ path: '/wizard', links: [], buttons: [{ name: '次へ', disabled: false, count: 3 }] }] } }));
  fs.writeFileSync(path.join(ex, 'broken', 'summary.json'), '{');
  assert.deepStrictEqual(exploreDups(dir), [{ kind: 'button', name: '次へ', count: 3, where: 'customer-press-wizard の /wizard' }, { kind: 'link', name: 'お知らせ', count: 2, where: 'guest の /' }]);
  assert.deepStrictEqual(exploreDups(tmpDir('v023-none')), [], '探索をしていなければ空');

  // 直接起動: 台本の隣の work/explore/ を読む。終了コード 0・「注意:」2 行
  fs.writeFileSync(path.join(dir, 'scenario.json'), JSON.stringify(s));
  const r = run('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(r.status, 0, r.out);
  assert.match(r.stdout, /台本 OK/);
  // 0.3.6: gym の動画の声の無い clickFirst・click（steps[3]〜[4]）の注意を除いて 2 行（旧=全部で 2 行）
  // 0.4.0: 足したカット 95〜99 の枠の文「ここ」の文の注意 5 行も除いて数える。探索の /wizard の日のボタン「14」は、
  // gym の clickFirst（nameGte で日を選ぶ）の nameMatches に合うので、機能の照合に出ない（押して見せている）
  const all = r.stdout.split('\n').filter((l) => l.startsWith('注意: '));
  assert.deepStrictEqual(all.filter((l) => l.includes('何ができるかを足してください')).map((l) => l.split(':')[1].trim()), ['95-dup-click', '96-dup-first', '97-dup-hastext', '98-dup-mark', '99-dup-role'].map((x) => `cuts[${x}].marks[0]`), r.stdout);
  assert.strictEqual(all.filter((l) => l.startsWith('注意: 機能の照合')).length, 0, r.stdout);
  const lines = all.filter((l) => !l.includes('声の無い手順が') && !l.includes('何ができるかを足してください'));
  assert.strictEqual(lines.length, 2, r.stdout);
  assert.strictEqual(all.length, 8, r.stdout);
  assert.strictEqual(r.stdout.split('\n').filter((l) => l.startsWith('注意: video.steps[3]: ') && l.includes('声の無い手順が 2 つ続きます')).length, 1, r.stdout);
  assert.match(lines[0], /^注意: cuts\[95-dup-click\]\.steps\[1\]: 探索で guest の \//);
});
