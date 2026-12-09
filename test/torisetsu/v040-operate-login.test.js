#!/usr/bin/env node
/**
 * 1.35 E の残り（親の決定 2026-12-08）のテスト。
 *   - 次の回の最初の戻し（restorePendingLedger）は、ログインした状態で開く（ログインの控え state/<役>.json があれば読み、
 *     無ければ台本の login で入る）。ログインできなければ戻さずに止める（終了コード 3・手で戻す手順）。
 *     数える画面がログインの画面へ移されたときは、0 件を「もう無い」と信じずに止める（控えを残す）
 *   - forbid.buttons に名前が同じものだけ止める書き方（{ "exact": "…" }）。文字の部分一致の意味は変えない
 *   - 開くだけのボタン（app.opens）: 門の語（追加など）が入っていても押せる。メール・お金などの語と forbid に当たるものは書けない。
 *     押したあとに書き込みが出れば今までどおり止まる
 * 公開アプリには繋がない。127.0.0.1 に、ログインしないと開けない模擬アプリ（営業の設定・メモ・予約表）を立てて確かめる
 * 実行: TORISETSU_PW_ROOT=<playwright と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040-operate-login.test.js
 * 直す前の道具で落ちることの確かめ: TORISETSU_BEFORE_SCRIPTS=<直す前の scripts の写し（絶対パス）> を付けて同じテストを動かす
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SCRIPTS, PW_SKIP, studioWithPw, writeScenario, exampleScenario, runAsync } = require('./helpers.js');

const BEFORE = process.env.TORISETSU_BEFORE_SCRIPTS ? path.resolve(process.env.TORISETSU_BEFORE_SCRIPTS) : '';
if (BEFORE && !fs.existsSync(path.join(BEFORE, 'lib.mjs'))) throw new Error(`TORISETSU_BEFORE_SCRIPTS に lib.mjs がありません: ${BEFORE}`);
const mod = (name) => import(pathToFileURL(path.join(BEFORE || SCRIPTS, name)).href);
/** 道具を起動する（BEFORE があれば直す前の写しの道具） */
const tool = (name, args, opts = {}) => runAsync(name, args, { timeout: 180000, ...opts, ...(BEFORE ? { scriptsDir: BEFORE } : {}) });
/** 控え帳を置く（今の道具の関数で。直す前の写しでも同じ形の控えを読む） */
const libNow = () => import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);

const voice = { character: 'テスト太郎', style: 'ノーマル' };
const LOGIN = [
  { do: 'goto', path: '/login' },
  { do: 'click', target: { role: 'button', name: 'ログイン' } },
  { do: 'waitText', text: 'ようこそ' },
];

/**
 * ログインの要る台本。動画は「メモを作る → 今日を臨時休業にする」（戻し方 2 つ）。カットは予約表
 * @param {string} baseUrl @param {{ state?: boolean, cutSteps?: any[], forbid?: any[], opens?: string[] }} [o]
 */
function loginScenario(baseUrl, o = {}) {
  const s = exampleScenario(baseUrl);
  s.app.press = 'main';
  s.app.allowConfirm = ['メモを追加', '臨時休業にする'];
  delete s.app.allowNamed;
  s.app.operate = { shared: false, pointOnly: [] };
  if (o.opens) s.app.opens = o.opens;
  s.roles = { staff: { viewport: 'desktop', state: o.state !== false, login: LOGIN } };
  s.forbid = { buttons: o.forbid ?? ['削除', { exact: '予約を入れる' }] };
  s.hide = [];
  s.cuts = [{ slug: '01-reserve', role: 'staff', title: '予約表', steps: o.cutSteps ?? [{ do: 'goto', path: '/reserve' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-reserve'] }] };
  delete s.video;
  const steps = [
    { sleep: 0.3, do: 'goto', path: '/login' },
    { say: 'ログインします。', do: 'click', target: { role: 'button', name: 'ログイン' } },
    { say: '新しいメモの画面を開きます。', do: 'goto', path: '/new' },
    { say: '名前の欄に、見本のメモの名前を入れます。', do: 'fill', target: { role: 'textbox', name: '名前' }, value: 'トリセツ見本 {{var.tsRun}}' },
    { say: '「メモを追加」ボタンで、新しいメモを作れます。', do: 'click', target: { role: 'button', name: 'メモを追加' } },
    { say: '営業の設定の画面を開きます。', do: 'goto', path: '/settings' },
    { say: '「臨時休業にする」ボタンで、今日をお休みに切り替えられます。', do: 'click', target: { role: 'button', name: '臨時休業にする' } },
  ];
  const at = (name) => steps.findIndex((st) => st.target && st.target.name === name);
  s.videos = [{
    id: 'demo', chapter: 1, title: '操作して見せる', role: 'staff', maxSec: 60, voice, steps,
    cleanup: [
      {
        name: '見本のメモ', kind: 'created', at: at('メモを追加'), marker: 'トリセツ見本 {{var.tsRun}}',
        find: { path: '/items', expectText: 'メモの一覧', target: { role: 'link', name: '{{var.tsMarker}}' } },
        steps: [
          { do: 'waitText', text: '{{var.tsMarker}}' },
          { do: 'click', target: { role: 'button', name: '削除する' } },
        ],
      },
      {
        name: '今日の営業', kind: 'setting', at: at('臨時休業にする'),
        value: { path: '/settings', target: { css: '#mode' }, pattern: '今日の営業: (.+)' },
        steps: [{ do: 'goto', path: '/settings' }, { do: 'click', target: { role: 'button', name: '営業にする' } }],
      },
    ],
  }];
  return s;
}

/** 台本と session.json を置く */
function prepareStudio(studio, scenario) {
  writeScenario(studio, scenario);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{}');
  return work;
}

/** ログインの控え（state/staff.json）を置く。sid の値が sid=ok ならログインした状態 @param {string} studio @param {string} sid */
function writeLoginState(studio, host, sid) {
  const f = path.join(studio, 'state', 'staff.json');
  const storageState = { cookies: [{ name: 'sid', value: sid, domain: host, path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' }], origins: [] };
  fs.writeFileSync(f, JSON.stringify({ savedAt: new Date().toISOString(), storageState }), { mode: 0o600 });
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * 模擬アプリ。/login 以外はログイン（Cookie sid=ok）が無いと /login へ移す
 * @param {{ loginWorks?: boolean, phoneAddWrites?: boolean }} [o] loginWorks: false ならログインのボタンを押しても入れない／
 *   phoneAddWrites: 「電話で受けた予約を追加」が、開くだけでなく下書きを書き込む作り
 */
function startLoginApp(o = {}) {
  const st = {
    loginWorks: o.loginWorks !== false,
    phoneAddWrites: !!o.phoneAddWrites,
    items: [{ id: 'a1', name: '山田さんのメモ' }, { id: 'n9', name: 'トリセツ見本 AB12' }],
    setting: '臨時休業',
    reservations: 0,
  };
  const log = [];
  const page = (title, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><main>${body}</main></body></html>`;
  const post = (url, id, after) => `<script>document.getElementById("${id}").onclick=async()=>{await fetch("${url}",{method:"POST"});${after}};</script>`;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.method !== 'GET') log.push(`${req.method} ${u.pathname}`);
      const authed = /(?:^|;\s*)sid=ok(?:;|$)/.test(String(req.headers.cookie || ''));
      const html = (t, b) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page(t, b));
      };
      const json = (code, j, headers = {}) => {
        res.writeHead(code, { 'content-type': 'application/json', ...headers });
        res.end(JSON.stringify(j));
      };
      if (req.method === 'GET' && u.pathname === '/login') {
        return html('ログイン', '<h1>ログイン</h1><button type="button" id="in">ログイン</button>' +
          '<script>document.getElementById("in").onclick=async()=>{await fetch("/api/login",{method:"POST"});location.href="/home";};</script>');
      }
      if (req.method === 'POST' && u.pathname === '/api/login') {
        if (!st.loginWorks) return json(401, { ok: false });
        return json(200, { ok: true }, { 'set-cookie': 'sid=ok; Path=/; HttpOnly; SameSite=Lax' });
      }
      if (!authed) {
        if (req.method === 'GET') {
          res.writeHead(302, { location: '/login' });
          return res.end();
        }
        return json(401, { ok: false });
      }
      if (req.method === 'GET' && u.pathname === '/home') return html('ホーム', '<h1>ようこそ</h1>');
      if (req.method === 'GET' && u.pathname === '/items') {
        return html('メモの一覧', `<h1>メモの一覧</h1><ul>${st.items.map((i) => `<li><a href="/items/${i.id}">${esc(i.name)}</a></li>`).join('')}</ul>`);
      }
      const m = /^\/items\/([a-z0-9]+)$/.exec(u.pathname);
      if (req.method === 'GET' && m) {
        const it = st.items.find((i) => i.id === m[1]);
        if (!it) return html('ありません', '<h1>このメモはありません</h1>');
        return html(it.name, `<h1>${esc(it.name)}</h1><button type="button" id="d">削除する</button>${post(`/api/items/${it.id}/delete`, 'd', 'location.href="/items";')}`);
      }
      const dm = /^\/api\/items\/([a-z0-9]+)\/delete$/.exec(u.pathname);
      if (req.method === 'POST' && dm) {
        st.items = st.items.filter((i) => i.id !== dm[1]);
        return json(200, { ok: true });
      }
      if (req.method === 'GET' && u.pathname === '/settings') {
        const next = st.setting === '営業' ? '臨時休業' : '営業';
        return html('営業の設定', `<h1>営業の設定</h1><p id="mode">今日の営業: ${st.setting}</p><button type="button" id="t">${next}にする</button>${post(`/api/setting/${next === '営業' ? 'open' : 'close'}`, 't', 'location.reload();')}`);
      }
      if (req.method === 'POST' && u.pathname === '/api/setting/open') {
        st.setting = '営業';
        return json(200, { ok: true });
      }
      if (req.method === 'POST' && u.pathname === '/api/setting/close') {
        st.setting = '臨時休業';
        return json(200, { ok: true });
      }
      if (req.method === 'GET' && u.pathname === '/reserve') {
        const phone = st.phoneAddWrites
          ? 'document.getElementById("phone").onclick=async()=>{await fetch("/api/drafts",{method:"POST"});document.getElementById("dlg").hidden=false;};'
          : 'document.getElementById("phone").onclick=()=>{document.getElementById("dlg").hidden=false;};';
        return html('予約表', '<h1>予約表</h1><button type="button" id="next">次回の予約を入れる</button><button type="button" id="phone">電話で受けた予約を追加</button>' +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label><button type="button" id="save">予約を入れる</button></div>' +
          `<script>document.getElementById("next").onclick=()=>{document.getElementById("dlg").hidden=false;};${phone}` +
          'document.getElementById("save").onclick=async()=>{await fetch("/api/reservations",{method:"POST"});};</script>');
      }
      if (req.method === 'POST' && u.pathname === '/api/reservations') {
        st.reservations++;
        return json(201, { ok: true });
      }
      if (req.method === 'POST' && u.pathname === '/api/drafts') return json(201, { ok: true });
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nf');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, host: '127.0.0.1', st, log, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) }));
  });
}

/** 戻しのテストの forbid（直す前の道具でも validate を通る文字だけの形。戻しの違いで赤になることを見るため） */
const OLD_FORBID = ['削除', '予約を入れる'];

/** 前の回に戻せなかった控え（今日を臨時休業にしたまま） */
const SETTING_ENTRY = { key: 'demo:1:AB12', video: 'demo', role: 'staff', cleanup: 1, name: '今日の営業', kind: 'setting', run: 'AB12', state: 'made', before: '営業' };
/** 前の回に戻せなかった控え（見本のメモを作ったまま。一意の印は無い） */
const CREATED_ENTRY = { key: 'demo:0:AB12', video: 'demo', role: 'staff', cleanup: 0, name: '見本のメモ', kind: 'created', run: 'AB12', state: 'made', marker: 'トリセツ見本 AB12' };

// ---------------------------------------------------------------- validate（ブラウザを開かない）

test('forbid.buttons の exact: 名前が同じものだけ止める（文字の部分一致は今までどおり）。保存は止め、開くボタン「次回の予約を入れる」は押せる', async () => {
  const lib = await mod('lib.mjs');
  const opts = { hosts: ['127.0.0.1'] };
  const msg = (s) => lib.validateScenario(s, opts).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  const base = 'http://127.0.0.1:3000/';
  const reserve = [
    { do: 'goto', path: '/reserve' },
    { do: 'click', target: { role: 'button', name: '次回の予約を入れる' } },
    { do: 'fill', target: { label: 'お名前' }, value: '見本 花子' },
  ];
  const good = loginScenario(base, { cutSteps: reserve });
  assert.deepStrictEqual(lib.validateScenario(good, opts), [], msg(good));
  // 保存のボタンそのものを押す手順は NG（exact に当たる）
  const save = structuredClone(good);
  save.cuts[0].steps.push({ do: 'click', target: { role: 'button', name: '予約を入れる' } });
  assert.match(msg(save), /押さないボタン「予約を入れる」（名前が同じものだけ）に当たります（押そうとした要素:「予約を入れる」）/);
  // 空白・全角半角はそろえて比べる
  const spaced = structuredClone(good);
  spaced.cuts[0].steps.push({ do: 'click', target: { role: 'button', name: '予約を　入れる' } });
  assert.match(msg(spaced), /（名前が同じものだけ）に当たります/);
  // 文字で書けば今までどおり部分一致（開くボタンも止まる）
  const partial = loginScenario(base, { cutSteps: reserve, forbid: ['削除', '予約を入れる'] });
  assert.match(msg(partial), /押さないボタン「予約を入れる」に当たります（押そうとした要素:「次回の予約を入れる」）/);
  // 書けない形
  for (const bad of [{ exact: '' }, { exact: '予約を入れる', has: '予約' }, { name: '予約を入れる' }, 3]) {
    const s = loginScenario(base, { forbid: ['削除', bad] });
    assert.match(msg(s), /forbid buttons: 文字列（名前に含むものを止める）か \{ "exact": "名前" \}（名前が同じものだけ止める）の配列にしてください/, JSON.stringify(bad));
  }
  // 押してよいボタンとの重なり: 同じ名前は NG・名前を含むだけなら重ならない
  const same = loginScenario(base, { forbid: ['削除', { exact: 'メモを追加' }] });
  assert.match(msg(same), /「メモを追加」は forbid.buttons の「メモを追加」（名前が同じものだけ）と重なります/);
  const contains = loginScenario(base, { forbid: ['削除', { exact: 'メモ' }] });
  assert.deepStrictEqual(lib.validateScenario(contains, opts), [], msg(contains));
  // 関数: forbidCheck と、探索の --press の止め
  assert.strictEqual(lib.forbidCheck(good, { kind: 'click', name: '次回の予約を入れる' }).blocked, false);
  assert.strictEqual(lib.forbidCheck(good, { kind: 'click', name: '予約を入れる' }).blocked, true);
  assert.strictEqual(lib.forbidCheck(good, { kind: 'click', name: '予約を削除する' }).blocked, true, '文字の「削除」は部分一致のまま');
  const ex = await mod('explore.mjs');
  assert.strictEqual(ex.pressForbiddenWord('予約を入れる', [{ exact: '予約を入れる' }]), '予約を入れる');
  assert.strictEqual(ex.pressForbiddenWord('次回の予約を入れる', [{ exact: '予約を入れる' }]), '');
  assert.strictEqual(ex.pressForbiddenWord('空き状況を見る', ['空き状況']), '空き状況', '文字は部分一致のまま');
});

test('app.opens: 開くだけのボタンは門の語（追加）が入っていても押せる。メール・お金・削除・最初に戻す系と forbid に当たるものは書けない', async () => {
  const lib = await mod('lib.mjs');
  const opts = { hosts: ['127.0.0.1'] };
  const msg = (s) => lib.validateScenario(s, opts).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  const base = 'http://127.0.0.1:3000/';
  const phone = [{ do: 'goto', path: '/reserve' }, { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } }];
  // 書かなければ今までどおり門で NG
  const none = loginScenario(base, { cutSteps: phone });
  assert.match(msg(none), /「電話で受けた予約を追加」はデータを書き換えるボタンの名前（「追加」を含む）で、app.allowConfirm に無いので押しません/);
  // opens に書けば通る（app.operate とは関係なく書ける）
  const ok = loginScenario(base, { cutSteps: phone, opens: ['電話で受けた予約を追加'] });
  assert.deepStrictEqual(lib.validateScenario(ok, opts), [], msg(ok));
  const noOp = structuredClone(ok);
  delete noOp.app.operate;
  delete noOp.videos;
  assert.deepStrictEqual(lib.validateScenario(noOp, opts), [], msg(noOp));
  // opens に無いほかの「…を追加」は今までどおり NG
  const other = structuredClone(ok);
  other.cuts[0].steps.push({ do: 'click', target: { role: 'button', name: '来店の記録を追加' } });
  assert.match(msg(other), /「来店の記録を追加」はデータを書き換えるボタンの名前（「追加」を含む）/);
  // 書けないもの
  const cases = [
    ['予約メールを追加', /「予約メールを追加」は「メール」を含むので、開くだけのボタンにできません/],
    ['お支払いを追加', /「お支払いを追加」は「支払」を含むので、開くだけのボタンにできません/],
    ['予約を削除', /「予約を削除」は「削除」を含むので、開くだけのボタンにできません/],
    ['設定をリセット', /「設定をリセット」は「リセット」を含むので、開くだけのボタンにできません/],
    ['予約を入れる', /「予約を入れる」は forbid.buttons に当たるので、開くだけのボタンにできません/],
    ['メモを追加', /「メモを追加」は押してよいボタン（allowConfirm・allowNamed）にも書いてあります/],
  ];
  for (const [name, re] of cases) assert.match(msg(loginScenario(base, { opens: [name] })), re, name);
  assert.match(msg(loginScenario(base, { opens: ['a を開く', 'b を開く', 'c を開く', 'd を開く'] })), /開くだけのボタンは 3 つまでです（いま 4 つ）/);
  assert.match(msg(loginScenario(base, { opens: '電話で受けた予約を追加' })), /app opens: 押しても画面や小窓が開くだけのボタンの名前（文字）の配列にしてください/);
  // 押してよいボタンにはしない（押したあとの書き込みの見張りが外れない・戻し方も求めない・数にも入らない）
  assert.strictEqual(lib.isOpenOnly(ok, '電話で受けた予約を追加'), true);
  assert.strictEqual(lib.isOpenOnly(ok, '電話で受けた予約を 追加'), true, '空白はそろえて比べる');
  assert.strictEqual(lib.isAllowedConfirm(ok, '電話で受けた予約を追加'), false);
  assert.strictEqual(lib.isOpenOnly(ok, '電話で受けた予約を追加する'), false, '完全一致だけ');
  // 台本を validate せずに渡されても、メールの語の入った名前は開くだけのボタンにしない
  const raw = loginScenario(base, { opens: ['予約メールを追加'] });
  assert.strictEqual(lib.isOpenOnly(raw, '予約メールを追加'), false);
});

// ---------------------------------------------------------------- 実行（127.0.0.1 の模擬アプリ）

test('opens と exact の実行: 開くボタンを押して入力まで見せ、保存は押さない。開くだけのはずが書き込んだら止める', { skip: PW_SKIP }, async () => {
  const steps = [
    { do: 'goto', path: '/reserve' },
    { do: 'click', target: { role: 'button', name: '次回の予約を入れる' } },
    { do: 'fill', target: { label: 'お名前' }, value: '見本 花子' },
    { do: 'goto', path: '/reserve' },
    { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
    { do: 'waitFor', target: { role: 'button', name: '予約を入れる' } },
  ];
  let app = await startLoginApp();
  try {
    const studio = studioWithPw('opens-ok');
    prepareStudio(studio, loginScenario(app.url, { cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    fs.rmSync(path.join(studio, 'work', 'created.json'), { force: true });
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(app.log, ['POST /api/login'], `ログインのほかに書き込みは無い: ${app.log.join(',')}`);
    assert.strictEqual(app.st.reservations, 0);
  } finally {
    await app.close();
  }
  app = await startLoginApp({ phoneAddWrites: true });
  try {
    const studio = studioWithPw('opens-writes');
    prepareStudio(studio, loginScenario(app.url, { cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました/);
  } finally {
    await app.close();
  }
});

test('次の回の最初の戻し: ログインの控え（state）を読んで、ログインが要る画面の設定を戻してから撮る（ログインし直さない）', { skip: PW_SKIP }, async () => {
  const app = await startLoginApp();
  try {
    const studio = studioWithPw('restore-state');
    const work = prepareStudio(studio, loginScenario(app.url, { forbid: OLD_FORBID }));
    writeLoginState(studio, app.host, 'ok');
    (await libNow()).ledgerAdd(studio, SETTING_ENTRY);
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.out, /戻しました: 「今日の営業」を元の値「営業」に戻しました/);
    assert.strictEqual(app.st.setting, '営業');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    // 戻すときは控えを読んだので、ログインしていない（最初の書き込みが戻す手順。撮影のほうがあとで入り直すのは shoot の決まり）
    assert.strictEqual(app.log[0], 'POST /api/setting/open', `最初の書き込みは戻す手順（ログインより前）: ${app.log.join(',')}`);
  } finally {
    await app.close();
  }
});

test('次の回の最初の戻し: ログインの控えが無ければ台本の login で入ってから戻す（作ったメモを目印で 1 件見つけて消す）', { skip: PW_SKIP }, async () => {
  const app = await startLoginApp();
  try {
    const studio = studioWithPw('restore-login');
    const work = prepareStudio(studio, loginScenario(app.url, { state: false, forbid: OLD_FORBID }));
    const lib = await libNow();
    lib.ledgerAdd(studio, CREATED_ENTRY);
    lib.ledgerAdd(studio, SETTING_ENTRY);
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.out, /戻しました: 「見本のメモ」（目印「トリセツ見本 AB12」）を消しました/);
    assert.match(r.out, /戻しました: 「今日の営業」を元の値「営業」に戻しました/);
    assert.deepStrictEqual(app.st.items.map((i) => i.name), ['山田さんのメモ'], 'ほかの人のメモは残る');
    assert.strictEqual(app.st.setting, '営業');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    assert.strictEqual(app.log[0], 'POST /api/login', '戻す前にログインした');
  } finally {
    await app.close();
  }
});

test('次の回の最初の戻し: ログインできなければ戻さずに止める（終了コード 3・控えは残る・手で戻す手順）', { skip: PW_SKIP }, async () => {
  const app = await startLoginApp({ loginWorks: false });
  try {
    const studio = studioWithPw('restore-nologin');
    const sc = loginScenario(app.url, { state: false, forbid: OLD_FORBID });
    const work = prepareStudio(studio, sc);
    (await libNow()).ledgerAdd(studio, SETTING_ENTRY);
    const lib = await mod('lib.mjs');
    const loaded = lib.loadScenario(studio);
    let err = null;
    try {
      await lib.restorePendingLedger(studio, loaded, { timeoutMs: 3000, loginRetryWaitMs: 100 });
    } catch (e) {
      err = e;
    }
    assert.ok(err, '止まる');
    assert.strictEqual(err.code, 3, String(err && err.message));
    assert.match(err.message, /前の回の控えを戻せませんでした（1 件）/);
    assert.match(err.message, /「今日の営業」: 役「staff」でログインできないので、戻していません/);
    assert.match(String(err.hint), /アプリの \/settings で「今日の営業」を元の値「営業」に手で戻してください/);
    assert.strictEqual(app.st.setting, '臨時休業', '戻していない');
    assert.ok(!app.log.some((l) => l.startsWith('POST /api/setting')), `設定の画面で何も押していない: ${app.log.join(',')}`);
    const left = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8')).entries;
    assert.deepStrictEqual(left.map((e) => e.key), [SETTING_ENTRY.key], '控えは残る');
  } finally {
    await app.close();
  }
});

test('次の回の最初の戻し: 切れたログインの控えがあっても、捨てて login で入り直してから戻す（作ったメモ・設定とも）', { skip: PW_SKIP }, async () => {
  const app = await startLoginApp();
  try {
    const studio = studioWithPw('restore-expired');
    const work = prepareStudio(studio, loginScenario(app.url, { forbid: OLD_FORBID }));
    writeLoginState(studio, app.host, 'expired'); // 24 時間以内の控えだが、アプリの側ではもう切れている
    const lib = await libNow();
    lib.ledgerAdd(studio, CREATED_ENTRY);
    lib.ledgerAdd(studio, SETTING_ENTRY);
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.out, /役「staff」: 保存したログイン状態が切れていたので、捨ててログインし直します（前の回の控え「今日の営業」を戻す前）/);
    assert.match(r.out, /戻しました: 「今日の営業」を元の値「営業」に戻しました/);
    assert.match(r.out, /戻しました: 「見本のメモ」（目印「トリセツ見本 AB12」）を消しました/);
    assert.deepStrictEqual(app.st.items.map((i) => i.name), ['山田さんのメモ'], 'ほかの人のメモは残る');
    assert.strictEqual(app.st.setting, '営業');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    assert.strictEqual(app.log[0], 'POST /api/login', `戻す前に入り直した: ${app.log.join(',')}`);
  } finally {
    await app.close();
  }
});

test('次の回の最初の戻し: 切れたログインの控えを捨てて login でも入れなければ、戻さずに止める（設定でもログインが原因と分かる文・控えは残る）', { skip: PW_SKIP }, async () => {
  const app = await startLoginApp({ loginWorks: false });
  try {
    const studio = studioWithPw('restore-expired-nologin');
    const work = prepareStudio(studio, loginScenario(app.url, { forbid: OLD_FORBID }));
    writeLoginState(studio, app.host, 'expired');
    (await libNow()).ledgerAdd(studio, SETTING_ENTRY);
    const lib = await mod('lib.mjs');
    let err = null;
    try {
      await lib.restorePendingLedger(studio, lib.loadScenario(studio), { timeoutMs: 3000, loginRetryWaitMs: 100 });
    } catch (e) {
      err = e;
    }
    assert.ok(err, '止まる');
    assert.strictEqual(err.code, 3, String(err && err.message));
    assert.match(err.message, /「今日の営業」: 保存したログインが切れていたので入り直そうとしましたが、役「staff」でログインできないので、戻していません/);
    assert.match(String(err.hint), /アプリの \/settings で「今日の営業」を元の値「営業」に手で戻してください/);
    assert.strictEqual(app.st.setting, '臨時休業', '戻していない');
    assert.ok(!app.log.some((l) => l.startsWith('POST /api/setting')), `設定の画面で何も押していない: ${app.log.join(',')}`);
    assert.ok(!fs.existsSync(path.join(studio, 'state', 'staff.json')), '切れた控えは捨てた');
    const left = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8')).entries;
    assert.deepStrictEqual(left.map((e) => e.key), [SETTING_ENTRY.key], '控えは残る');
  } finally {
    await app.close();
  }
});

test('戻しの数える画面がログインの画面へ移ったら、0 件と信じずに止める（login の手順が入れたつもりで入れていないアプリ・控えを消さない）', { skip: PW_SKIP }, async () => {
  const app = await startLoginApp();
  try {
    const studio = studioWithPw('restore-redirect');
    const sc = loginScenario(app.url, { state: false, forbid: OLD_FORBID });
    sc.roles.staff.login = [{ do: 'goto', path: '/login' }, { do: 'waitText', text: 'ログイン' }]; // 押さずに終わる（入れていない）
    const work = prepareStudio(studio, sc);
    (await libNow()).ledgerAdd(studio, CREATED_ENTRY);
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /数える画面 \/items を開いたのに \/login に移りました（ログインが切れたなど）。0 件かどうかが分からないので、触らずに止めました/);
    assert.match(r.out, /目印「トリセツ見本 AB12」の付いた見本のメモを探し/);
    const left = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8')).entries;
    assert.deepStrictEqual(left.map((e) => e.key), [CREATED_ENTRY.key], '控えは残る');
    assert.strictEqual(app.st.items.length, 2, 'メモは残ったまま（手で戻す）');
  } finally {
    await app.close();
  }
});
