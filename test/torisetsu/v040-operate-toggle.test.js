#!/usr/bin/env node
/**
 * 1.35 E の仕上げ（講師の決定 2026-12-08「休日は押す・予約は保存の手前まで」）のテスト。
 *   - app.allowConfirm に名前の決まった一部（has）・正規表現（matches）の形を足し、日付入りの名前のボタンを押す。
 *     押すのは画面でその形に当たるものがちょうど 1 つのときだけ（0 件・2 件以上は押す前に止める）
 *   - 戻し方 toggle: 押す前の実際の名前を控え帳に書き、名前の変わらない部分（key）が同じボタンを押し直して、
 *     名前が押す前に戻ったかを読み直す（戻らなければ止めて、控えを残す）
 *   - 予約は追加の画面を開いて入力するまで見せ、保存のボタンは押さずに point で指す（fill は書き込まない）
 *   - メール・お金の語は、押して確定するボタンにだけ当てる（メニューのリンク「注文一覧」は押せる）
 *   - shoot は、確定の記録による止めより先に、前の回の控えを戻す
 * 公開アプリには繋がない。127.0.0.1 に模擬アプリ（休日のカレンダー・予約の追加の小窓）を立てて確かめる
 * 実行: TORISETSU_PW_ROOT=<playwright と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040-operate-toggle.test.js
 * 直す前の道具で落ちることの確かめ: TORISETSU_BEFORE_SCRIPTS=<直す前の scripts の写し> を付けて同じテストを動かす
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SCRIPTS, PW_SKIP, studioWithPw, writeScenario, exampleScenario, runAsync } = require('./helpers.js');

const BEFORE = process.env.TORISETSU_BEFORE_SCRIPTS || '';
const mod = (name) => import(pathToFileURL(path.join(BEFORE || SCRIPTS, name)).href);
/** 道具を起動する（BEFORE があれば直す前の写しの道具） */
const tool = (name, args, opts = {}) => runAsync(name, args, { timeout: 180000, ...opts, ...(BEFORE ? { scriptsDir: BEFORE } : {}) });

const voice = { character: 'テスト太郎', style: 'ノーマル' };
/** 押すボタン（日付入り）。画面の名前は全角の空白を含むが、道具は空白を 1 つの半角にまとめて比べる */
const DAY20 = '12月20日（日） 営業。押すとお休みにします';

/**
 * 休日を切り替えて戻す・予約は保存の手前まで、の台本
 * @param {string} baseUrl @param {{ allow?: any, nameMatches?: string, extraSteps?: any[] }} [o]
 */
function toggleScenario(baseUrl, o = {}) {
  const s = exampleScenario(baseUrl);
  s.app.press = 'main';
  s.app.allowConfirm = [o.allow ?? { matches: '^12月20日（日） 営業。押すとお休みにします$' }];
  delete s.app.allowNamed;
  s.app.operate = { shared: false, pointOnly: [] };
  s.roles = { staff: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/holidays' }] } };
  s.forbid = { buttons: ['削除', '予約を入れる'] };
  s.hide = [];
  s.cuts = [{ slug: '01-holidays', role: 'staff', title: '休日の設定', steps: [{ do: 'goto', path: '/holidays' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-holidays'] }] };
  delete s.video;
  const steps = [
    { sleep: 0.3, do: 'goto', path: '/holidays' },
    { say: '日にちを押すと、その日をお休みに切り替えられます。', do: 'clickFirst', target: { role: 'button' }, nameMatches: o.nameMatches ?? '^12月20日' },
    { say: 'その日がお休みに切り替わります。', do: 'waitText', text: '臨時休' },
    { say: '予約表の画面を開きます。', do: 'goto', path: '/reserve' },
    { say: '「新しい予約を書く」ボタンで、予約を入れる窓が開きます。', do: 'click', target: { role: 'button', name: '新しい予約を書く' } },
    { say: 'お名前の欄に、お客さんの名前を入れます。', do: 'fill', target: { label: 'お名前' }, value: '見本 花子' },
    { say: '最後に「予約を入れる」ボタンで保存できます。', do: 'point', target: { role: 'button', name: '予約を入れる' } },
    ...(o.extraSteps ?? []),
  ];
  s.videos = [{
    id: 'demo', chapter: 1, title: '休日と予約', role: 'staff', maxSec: 60, voice, steps,
    cleanup: [{ name: '休日の切り替え', kind: 'setting', at: 1, toggle: { path: '/holidays', key: '^(\\d+月\\d+日（.）)' } }],
  }];
  return s;
}

/** 声の原稿（narrate の代わり）と session.json を置く */
function prepareStudio(studio, scenario) {
  writeScenario(studio, scenario);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  const lines = scenario.videos[0].steps.map((st, index) => ({ st, index })).filter((x) => typeof x.st.say === 'string')
    .map((x, k) => ({ index: x.index, say: x.st.say, sec: 1.6, audioSec: 1.0, wav: `work/tts/demo/${String(k + 1).padStart(2, '0')}.wav` }));
  fs.writeFileSync(path.join(work, 'demo.narration.json'), JSON.stringify({ voice: { engine: 'voicevox', ...voice, styleId: 101 }, lines, totalSec: 12 }));
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{}');
  return work;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * 模擬アプリ: 休日のカレンダー（日のボタンの名前が日付入りで、押すと名前が変わる）と、予約表（追加の小窓・保存のボタン）
 * @param {{ stuck?: boolean }} [o] stuck: 2 回目からの切り替えは受け付けるが、何も変えない（戻らない作り）
 */
function startHolidayApp(o = {}) {
  const st = {
    days: [
      { date: '2026-12-19', label: '12月19日（土）', closed: false, count: 0 },
      { date: '2026-12-20', label: '12月20日（日）', closed: false, count: 0 },
      { date: '2026-12-21', label: '12月21日（月）', closed: false, count: 2 },
    ],
    stuck: !!o.stuck,
    toggles: 0,
    reservations: 0,
  };
  const log = [];
  const name = (d) => `${d.label}　${d.closed ? 'お休み（臨時休）' : '営業'}${d.count ? `　予約${d.count}件` : ''}。押すと${d.closed ? '営業の日' : 'お休み'}にします`;
  const page = (title, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><main>${body}</main></body></html>`;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.method !== 'GET') log.push(`${req.method} ${u.pathname}${body ? ` ${body}` : ''}`);
      const html = (t, b) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page(t, b));
      };
      const json = (code, j) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(j));
      };
      if (req.method === 'GET' && u.pathname === '/holidays') {
        const cells = st.days.map((d) => `<li><button type="button" data-day="${d.date}" aria-label="${esc(name(d))}">${Number(d.date.slice(8))}${d.closed ? ' 臨時休' : ''}</button></li>`).join('');
        return html('休日の設定', `<h1>休日の設定</h1><p>日にちを押すと、営業の日とお休みが切り替わります。</p><ul>${cells}</ul>` +
          '<script>document.querySelectorAll("[data-day]").forEach((b)=>{b.onclick=async()=>{await fetch("/api/toggle",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({date:b.dataset.day})});location.reload();};});</script>');
      }
      if (req.method === 'GET' && u.pathname === '/reserve') {
        return html('予約表', '<h1>予約表</h1><button type="button" id="open">新しい予約を書く</button>' +
          '<div role="dialog" aria-label="予約を入れる窓" id="dlg" hidden><label>お名前 <input id="nm"></label><label>メモ <input id="memo"></label>' +
          '<button type="button" id="save">予約を入れる</button></div>' +
          '<script>document.getElementById("open").onclick=()=>{document.getElementById("dlg").hidden=false;};' +
          'document.getElementById("save").onclick=async()=>{await fetch("/api/reservations",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:document.getElementById("nm").value})});};</script>');
      }
      if (req.method === 'POST' && u.pathname === '/api/toggle') {
        const d = st.days.find((x) => x.date === JSON.parse(body).date);
        if (!d) return json(404, { ok: false });
        st.toggles++;
        if (!(st.stuck && st.toggles >= 2)) d.closed = !d.closed;
        return json(200, { ok: true });
      }
      if (req.method === 'POST' && u.pathname === '/api/reservations') {
        st.reservations++;
        return json(201, { ok: true });
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nf');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, st, log, names: () => st.days.map(name), close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) }));
  });
}

// ---------------------------------------------------------------- validate（ブラウザを開かない）

test('E validate: allowConfirm の has・matches は操作して見せるときだけ書ける・toggle の戻し方・保存のボタンは forbid で守る・メールの語はリンクに当てない', async () => {
  const lib = await mod('lib.mjs');
  const opts = { hosts: ['127.0.0.1'] };
  const msg = (s) => lib.validateScenario(s, opts).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  const good = toggleScenario('http://127.0.0.1:3000/');
  assert.deepStrictEqual(lib.validateScenario(good, opts), [], msg(good));
  const has = toggleScenario('http://127.0.0.1:3000/', { allow: { has: '12月20日（日） 営業。押すとお休み' } });
  assert.deepStrictEqual(lib.validateScenario(has, opts), [], msg(has));
  // 名前の形は操作して見せるときだけ
  const noOp = structuredClone(good);
  delete noOp.app.operate;
  delete noOp.videos[0].cleanup;
  assert.match(msg(noOp), /名前の一部（has）・正規表現（matches）で書けるのは、操作して見せる（app.operate）ときだけです/);
  // 押さない語は名前の形にも書けない
  const del = toggleScenario('http://127.0.0.1:3000/', { allow: { matches: '^予約を削除' } });
  assert.match(msg(del), /「\^予約を削除」は「削除」を含むので、名前の形では押せません/);
  const both = toggleScenario('http://127.0.0.1:3000/', { allow: { has: 'a', matches: 'b' } });
  assert.match(msg(both), /どちらか 1 つ/);
  // toggle の key は ( ) で 1 つ囲む・value と一緒に書かない
  const noGroup = structuredClone(good);
  noGroup.videos[0].cleanup[0].toggle.key = '^\\d+月';
  assert.match(msg(noGroup), /押しても変わらない名前の部分（日付など）を \( \) で 1 つ囲んだ正規表現を書いてください/);
  const withValue = structuredClone(good);
  withValue.videos[0].cleanup[0].value = { path: '/holidays', target: { css: '#x' } };
  assert.match(msg(withValue), /toggle と value は一緒に書けません/);
  // 共有のデモでは設定（toggle も）を変えない
  const shared = structuredClone(good);
  shared.app.operate.shared = true;
  assert.match(msg(shared), /ほかの人も使うデモ（app.operate.shared: true）では、設定は変えません/);
  // 予約は保存の手前まで: 保存のボタン（forbid.buttons）を押す手順は NG（point で指すのはよい）
  const save = structuredClone(good);
  save.videos[0].steps.push({ say: '保存します。', do: 'click', target: { role: 'button', name: '予約を入れる' } });
  assert.match(msg(save), /押さないボタン「予約を入れる」に当たります/);
  // メール・お金の語は、押して確定するボタンにだけ当てる。メニューのリンク「注文一覧」は押せる
  const link = structuredClone(good);
  link.videos[0].steps.push({ say: '注文の一覧を開きます。', do: 'click', target: { role: 'link', name: '注文一覧' } });
  assert.deepStrictEqual(lib.validateScenario(link, opts), [], msg(link));
  const mail = structuredClone(good);
  mail.app.allowConfirm.push('予約メールを送る');
  mail.videos[0].steps.push({ say: '送ります。', do: 'click', target: { role: 'button', name: '予約メールを送る' } });
  assert.match(msg(mail), /「予約メールを送る」は「メール」を含むので、操作して見せるときも押しません/);
  // 実際の名前に当てる確かめ（record が押す前に使う）
  assert.strictEqual(lib.operatePressProblem(good, DAY20), '');
  assert.match(lib.operatePressProblem(good, '12月20日 お知らせメールを送る'), /「メール」を含む/);
  assert.match(lib.operatePressProblem(good, '12月20日 予約を削除'), /名前の形（has・matches）では押せません/);
  // 名前の形は、操作して見せるときだけ効く
  assert.strictEqual(lib.isAllowedConfirm(good, DAY20), true);
  assert.strictEqual(lib.isAllowedConfirm(noOp, DAY20), false);
  // 手で戻す文: 切り替え（toggle）の控えは名前の変わらない部分で、前からある value の設定は元の文のまま
  const studio = '/tmp/torisetsu-toggle-text';
  const tgText = lib.manualRestoreText(studio, { kind: 'setting', name: '休日の切り替え', key: 'demo:0:AB12', before: DAY20, toggleKey: '12月20日（日）' }, good.videos[0].cleanup[0]);
  assert.match(tgText, /^アプリの \/holidays で、名前が「12月20日（日）」で始まるボタンを、名前が押す前の「12月20日（日） 営業。押すとお休みにします」に戻るように手で押してください/);
  const valueSpec = { name: '今日の営業', kind: 'setting', at: 5, value: { path: '/settings', target: { css: '#mode' } }, steps: [{ do: 'goto', path: '/settings' }] };
  const valueText = lib.manualRestoreText(studio, { kind: 'setting', name: '今日の営業', key: 'demo:1:AB12', before: '営業' }, valueSpec);
  assert.match(valueText, /^アプリの \/settings で「今日の営業」を元の値「営業」に手で戻してください/);
});

// ---------------------------------------------------------------- 実ブラウザの録画（127.0.0.1 の模擬アプリ）

test('E record 戻し方の無い手順で、名前の形に当たるボタンを押そうとしたら押す前に止める（nameMatches の字面では分からない）', { skip: PW_SKIP }, async () => {
  const app = await startHolidayApp();
  try {
    const studio = studioWithPw('toggle-nocleanup');
    const s = toggleScenario(app.url);
    delete s.videos[0].cleanup;
    const work = prepareStudio(studio, s);
    const lib = await mod('lib.mjs');
    assert.deepStrictEqual(lib.validateScenario(s, { hosts: ['127.0.0.1'] }).filter((e) => !/^注意/.test(e.message)).map((e) => e.message), [], 'validate は字面では止められない（実行のときに止める）');
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, new RegExp(`押してよいボタン「${DAY20}」を、戻し方（cleanup）の無い手順で押そうとしたので、押す前に止めました`));
    assert.deepStrictEqual(app.log, [], '何も押していない');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')));
  } finally {
    await app.close();
  }
});

test('E shoot: 操作して見せるとき、写真のカットでは名前の形に当たるボタンも押す前に止める', { skip: PW_SKIP }, async () => {
  const app = await startHolidayApp();
  try {
    const studio = studioWithPw('toggle-shootpress');
    const s = toggleScenario(app.url);
    s.cuts[0].steps.push({ do: 'clickFirst', target: { role: 'button' }, nameMatches: '^12月20日' });
    prepareStudio(studio, s);
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, new RegExp(`書き換えるボタン「${DAY20}」を押すのは動画の中だけです。写真では押さないので、押す前に止めました`));
    assert.deepStrictEqual(app.log, [], '何も押していない');
  } finally {
    await app.close();
  }
});

test('E record 休日の切り替え: 日付入りのボタンを 1 つだけ押し、同じ日のボタンを押し直して戻す（名前を読み直す）。予約は入力まで・保存は押さない', { skip: PW_SKIP }, async () => {
  const app = await startHolidayApp();
  try {
    const studio = studioWithPw('toggle-ok');
    const work = prepareStudio(studio, toggleScenario(app.url));
    const before = app.names();
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(app.names(), before, `休日の一覧が元どおり: ${r.out}`);
    assert.deepStrictEqual(app.log.map((l) => l.replace(/\s.*$/, '')), ['POST', 'POST'], `書き込みは切り替えと戻しの 2 回だけ（入力・保存の手前では書き込まない）: ${app.log.join(' / ')}`);
    assert.ok(app.log.every((l) => l === 'POST /api/toggle {"date":"2026-12-20"}'), `押したのも戻したのも 20 日だけ: ${app.log.join(' / ')}`);
    assert.strictEqual(app.st.reservations, 0, '予約の保存は押していない');
    assert.match(r.out, new RegExp(`控え帳（work/created.json）に「休日の切り替え」を書いてから押します（押すボタン「${DAY20}」）`));
    assert.match(r.out, new RegExp(`戻しました: 「休日の切り替え」を元の値「${DAY20}」に戻しました`));
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    const t = JSON.parse(fs.readFileSync(path.join(work, 'demo.timing.json'), 'utf8'));
    assert.deepStrictEqual(t.cleanup.map((x) => x.result), ['restored']);
  } finally {
    await app.close();
  }
});

test('E record 名前の形が 2 件に当たる: どちらも押さずに止める（控え帳にも書かない）', { skip: PW_SKIP }, async () => {
  const app = await startHolidayApp();
  try {
    const studio = studioWithPw('toggle-two');
    const work = prepareStudio(studio, toggleScenario(app.url, { allow: { has: '営業。押すとお休みにします' }, nameMatches: '営業。押すとお休み' }));
    const before = app.names();
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /押してよいボタンの形（「営業。押すとお休みにします」を含む名前）に当たる button が画面に 2 件あります/);
    assert.match(r.out, /ちょうど 1 件のときだけ押すので、押す前に止めました/);
    assert.deepStrictEqual(app.log, [], '何も押していない');
    assert.deepStrictEqual(app.names(), before);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '押す前に止めたので控えも書かない');
  } finally {
    await app.close();
  }
});

test('E record 押し直しても名前が戻らない: 止めて控えを残す（押し直しは 1 回だけ）→ 次の回の最初に戻してから録る', { skip: PW_SKIP }, async () => {
  const app = await startHolidayApp({ stuck: true });
  try {
    const studio = studioWithPw('toggle-stuck');
    const work = prepareStudio(studio, toggleScenario(app.url));
    const before = app.names();
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, new RegExp(`押し直したあとの名前が「12月20日（日） お休み（臨時休）。押すと営業の日にします」で、押す前の「${DAY20}」に戻っていません（もう一度は押しません）`));
    assert.match(r.out, /手で戻すとき: アプリの \/holidays で、名前が「12月20日（日）」で始まるボタンを/);
    assert.strictEqual(app.log.length, 2, `押したのと押し直したのの 2 回だけ: ${app.log.join(' / ')}`);
    const ledger = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8'));
    assert.strictEqual(ledger.entries.length, 1, '戻せなかった控えは残す');
    assert.strictEqual(ledger.entries[0].before, DAY20, '押す前の実際の名前を控えている');
    assert.strictEqual(ledger.entries[0].toggleKey, '12月20日（日）', '名前の変わらない部分を控えている');
    assert.match(ledger.entries[0].key, /^demo:0:/, '控えの通し番号は上書きしない');
    assert.strictEqual(ledger.entries[0].state, 'made', '押したあと「made」を書き足している');
    assert.strictEqual(ledger.entries[0].pressed, DAY20);
    // アプリが直ったあとの次の回: ほかの何よりも先に戻し（名前を読み直して確かめる）、そのあと録る
    app.st.stuck = false;
    app.st.toggles = 0;
    const mark = app.log.length;
    const again = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(again.status, 0, again.out);
    assert.match(again.out, /前の回の控え（work\/created.json）が 1 件残っています。ほかのことの前に、先に戻します/);
    assert.match(again.out, new RegExp(`戻しました: 「休日の切り替え」を元の値「${DAY20}」に戻しました`));
    assert.strictEqual(app.log[mark], 'POST /api/toggle {"date":"2026-12-20"}', '次の回の最初の書き込みは前の回の戻し');
    assert.deepStrictEqual(app.names(), before);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')));
  } finally {
    await app.close();
  }
});

test('shoot: 前の回の控えは、確定の記録による止めより先に戻す', { skip: PW_SKIP }, async () => {
  const app = await startHolidayApp();
  try {
    const studio = studioWithPw('toggle-shoot');
    const s = toggleScenario(app.url);
    s.cuts[0].steps.push({ do: 'goto', path: '/reserve' }, { do: 'click', target: { role: 'button', name: '新しい予約を書く' } });
    const work = prepareStudio(studio, s);
    // 前の回: 20 日を休みにしたまま止まった（控えが残っている）。同じカットの押す手順に、確定の記録もある
    app.st.days[1].closed = true;
    const lib = await import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);
    lib.ledgerAdd(studio, { key: 'demo:0:AB12', video: 'demo', role: 'staff', cleanup: 0, name: '休日の切り替え', kind: 'setting', run: 'AB12', state: 'made', before: DAY20, toggleKey: '12月20日（日）', pressed: DAY20 });
    lib.addConfirmRecord(studio, 'shoot', { slug: '01-holidays', role: 'staff', button: '新しい予約を書く', line: '確定を押しました: 01-holidays' });
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /前の回で「新しい予約を書く」を押してデータを作っています/);
    const restoredAt = r.out.indexOf('戻しました: ');
    assert.ok(restoredAt >= 0 && restoredAt < r.out.indexOf('前の回で「新しい予約を書く」'), `確定の記録で止まる前に戻している: ${r.out}`);
    assert.strictEqual(app.st.days[1].closed, false, '20 日は営業に戻っている');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
  } finally {
    await app.close();
  }
});
