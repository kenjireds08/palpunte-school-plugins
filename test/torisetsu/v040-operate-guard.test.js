#!/usr/bin/env node
/**
 * 1.35 の Codex の点検の指摘（2026-12-08）を直したことのテスト。
 *   - app.opens（開くだけのボタン）には、確定の語（保存・更新・確定・登録など。門の語から「開く」系の語を除いたもの）の入った名前と、
 *     「開く」系の語の無い名前は書けない（validate）。押してから、次に押してよいボタン（allowConfirm）を押す直前か撮影・録画の終わりまで
 *     （2026-12-09 の 2 回目の点検で直した。旧=画面が静かになるまで）、書き込みの要求はアプリへ送らずに取り消して止める。
 *     取り消しは役のブラウザ（BrowserContext）ごと（3 回目の点検で直した。旧=ページごとでポップアップが素通り）。押す途中の例外・
 *     record が止まったとき（録り直しの合図も）も、取り消した書き込みがあれば元の誤りより先にそれで止める
 *   - 役のブラウザは Service Worker を使わせない（page.route を迂回させない）
 *   - record・shoot・explore は、走り始めてから終わるまで控え帳の鍵を持つ（控え帳が無くても・app.operate が無くても）
 *   - 前の回の控えの戻しで、作ったもの（created）を 0 件と数えて控えを消すのは、数える画面がログインした状態の正しい画面
 *     （見えるパスワードの入力欄が無い・find.expectText が見えている）と確かめられたときだけ
 *   - 控え帳の鍵 work/created.lock（排他作成・pid と時刻）。動いている pid の鍵があれば止める・動いていない pid なら取り直す
 * 公開アプリには繋がない。127.0.0.1 に模擬アプリを立てて確かめる
 * 実行: TORISETSU_PW_ROOT=<playwright と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040-operate-guard.test.js
 * 直す前の道具で落ちることの確かめ: TORISETSU_BEFORE_SCRIPTS=<直す前の scripts の写し（絶対パス）> を付けて同じテストを動かす
 * （戻しと鍵のテストは、台本を今の道具で読んでから直す前の関数に渡すので、validate ではなく振る舞いの違いで赤になる）
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { SCRIPTS, PW_SKIP, studioWithPw, writeScenario, exampleScenario, runAsync } = require('./helpers.js');

const BEFORE = process.env.TORISETSU_BEFORE_SCRIPTS ? path.resolve(process.env.TORISETSU_BEFORE_SCRIPTS) : '';
if (BEFORE && !fs.existsSync(path.join(BEFORE, 'lib.mjs'))) throw new Error(`TORISETSU_BEFORE_SCRIPTS に lib.mjs がありません: ${BEFORE}`);
/** 確かめる道具の関数（BEFORE があれば直す前の写し） */
const mod = (name) => import(pathToFileURL(path.join(BEFORE || SCRIPTS, name)).href);
/** 道具を起動する（BEFORE があれば直す前の写しの道具） */
const tool = (name, args, opts = {}) => runAsync(name, args, { timeout: 180000, ...opts, ...(BEFORE ? { scriptsDir: BEFORE } : {}) });
/** 台本を読む・控えを置く・鍵を持つ（今の道具の関数で） */
const libNow = () => import(pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href);

const voice = { character: 'テスト太郎', style: 'ノーマル' };
const LOGIN = [
  { do: 'goto', path: '/login' },
  { do: 'click', target: { role: 'button', name: 'ログイン' } },
  { do: 'waitText', text: 'ようこそ' },
];
/** 入れたつもりで入れていないログイン（押さずに終わる） */
const FAKE_LOGIN = [{ do: 'goto', path: '/login' }, { do: 'waitText', text: 'ログイン' }];

/**
 * ログインの要る台本。動画は「メモを作る → 今日を臨時休業にする」（戻し方 2 つ）。カットは予約表
 * @param {string} baseUrl @param {{ login?: any[], cutSteps?: any[], opens?: string[], video?: boolean }} [o]
 */
function guardScenario(baseUrl, o = {}) {
  const s = exampleScenario(baseUrl);
  s.app.press = 'main';
  s.app.allowConfirm = ['メモを追加', '臨時休業にする'];
  delete s.app.allowNamed;
  s.app.operate = { shared: false, pointOnly: [] };
  if (o.opens) s.app.opens = o.opens;
  s.roles = { staff: { viewport: 'desktop', state: false, login: o.login ?? LOGIN } };
  s.forbid = { buttons: ['削除', '予約を入れる'] };
  s.hide = [];
  s.cuts = [{ slug: '01-reserve', role: 'staff', title: '予約表', steps: o.cutSteps ?? [{ do: 'goto', path: '/reserve' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-reserve'] }] };
  delete s.video;
  if (o.video === false) {
    // 動画なし（開くだけのボタンのテスト。直す前の道具の validate も通る形）
    delete s.app.operate;
    delete s.videos;
    return s;
  }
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

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * 模擬アプリ。/login 以外はログイン（Cookie sid=ok）が要る
 * @param {{ sameUrlLogin?: 'password' | 'code' }} [o] ログインしていないとき、/login へ移さずに同じ URL のままログインの画面を出す作り
 *   （password: パスワードの入力欄があり、案内の文に「メモの一覧」が入る／code: パスワードの欄が無い、メールのコードの画面）
 */
function startGuardApp(o = {}) {
  const st = {
    items: [{ id: 'a1', name: '山田さんのメモ' }, { id: 'n9', name: 'トリセツ見本 AB12' }],
    setting: '臨時休業',
    drafts: 0,
    swFetch: 0,
  };
  const log = [];
  const page = (title, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><main>${body}</main></body></html>`;
  const post = (url, id, after) => `<script>document.getElementById("${id}").onclick=async()=>{await fetch("${url}",{method:"POST"});${after}};</script>`;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    req.setEncoding('utf8');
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
      if (req.method === 'POST' && u.pathname === '/api/login') return json(200, { ok: true }, { 'set-cookie': 'sid=ok; Path=/; HttpOnly; SameSite=Lax' });
      if (!authed) {
        if (req.method !== 'GET') return json(401, { ok: false });
        if (o.sameUrlLogin === 'password') {
          return html('ログイン', '<h1>ログイン</h1><p>メモの一覧を見るには、ログインしてください</p><label>パスワード <input type="password" id="pw"></label><button type="button">ログイン</button>');
        }
        if (o.sameUrlLogin === 'code') {
          return html('ログイン', '<h1>ログイン</h1><p>メールに届いた 6 桁のコードを入れてください</p><label>コード <input type="text" id="code"></label><button type="button">ログイン</button>');
        }
        res.writeHead(302, { location: '/login' });
        return res.end();
      }
      if (req.method === 'GET' && u.pathname === '/home') return html('ホーム', '<h1>ようこそ</h1>');
      if (req.method === 'GET' && u.pathname === '/new') {
        // 操作して見せる record 用: 名前を入れて「メモを追加」で作る
        return html('新しいメモ', '<h1>新しいメモ</h1><label>名前 <input id="nm"></label><button type="button" id="add">メモを追加</button>' +
          '<script>document.getElementById("add").onclick=async()=>{await fetch("/api/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:document.getElementById("nm").value})});location.href="/items";};</script>');
      }
      if (req.method === 'POST' && u.pathname === '/api/items') {
        let name = '';
        try {
          name = String(JSON.parse(body).name || '');
        } catch {
          name = '';
        }
        st.items.push({ id: `n${st.items.length + 10}`, name });
        return json(201, { ok: true });
      }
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
        // 「電話で受けた予約を追加」は、窓を開くだけでなく、押したとたんに下書きを書き込む作り
        return html('予約表', '<h1>予約表</h1><button type="button" id="phone">電話で受けた予約を追加</button>' +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label></div>' +
          '<script>document.getElementById("phone").onclick=async()=>{document.getElementById("dlg").hidden=false;try{await fetch("/api/drafts?token=abc",{method:"POST"});}catch(e){}};</script>');
      }
      if (req.method === 'POST' && u.pathname === '/api/drafts') {
        st.drafts++;
        return json(201, { ok: true });
      }
      if (req.method === 'GET' && u.pathname === '/reserve-next') {
        // 開くだけのボタン（書き込まない）と、名前に書き換えの語の無い「次へ」（押すと下書きを書き込む）
        return html('予約表', '<h1>予約表</h1><button type="button" id="phone">電話で受けた予約を追加</button><button type="button" id="nx">次へ</button>' +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label></div>' +
          '<script>document.getElementById("phone").onclick=()=>{document.getElementById("dlg").hidden=false;};' +
          'document.getElementById("nx").onclick=async()=>{try{await fetch("/api/drafts",{method:"POST"});}catch(e){}};</script>');
      }
      if (req.method === 'GET' && u.pathname === '/reserve-late') {
        // 押したときは窓を開くだけ。画面が静かになったあと（2.5 秒後）に setTimeout で下書きを書き込む作り
        return html('予約表', '<h1>予約表</h1><button type="button" id="phone">電話で受けた予約を追加</button><p id="st"></p>' +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label></div>' +
          '<script>document.getElementById("phone").onclick=()=>{document.getElementById("dlg").hidden=false;' +
          'setTimeout(async()=>{try{await fetch("/api/drafts",{method:"POST"});}catch(e){}document.getElementById("st").textContent="送り終えました";},2500);};</script>');
      }
      if (req.method === 'GET' && u.pathname === '/reserve-popup') {
        // 押すと新しいタブ（window.open）を開くだけのはずのボタン。開いたタブが下書きを書き込み、終わったら元の画面に「送り終えました」を出す
        return html('予約表', '<h1>予約表</h1><button type="button" id="phone">電話で受けた予約を追加</button><p id="st"></p>' +
          '<script>document.getElementById("phone").onclick=()=>{window.open("/popup-post?token=abc","_blank");};</script>');
      }
      if (req.method === 'GET' && u.pathname === '/popup-post') {
        return html('予約の窓', '<h1>予約の窓</h1><script>(async()=>{try{await fetch("/api/drafts",{method:"POST"});}catch(e){}' +
          'if(window.opener)window.opener.document.getElementById("st").textContent="送り終えました";})();</script>');
      }
      if (req.method === 'GET' && u.pathname === '/reserve-stuck') {
        // 押したときは窓を開くだけで、1.5 秒後に下書きを書き込む作り。「次の画面」は押せない（disabled）ので、押そうとすると時間切れになる
        return html('予約表', '<h1>予約表</h1><button type="button" id="phone">電話で受けた予約を追加</button><button type="button" id="nx" disabled>次の画面</button>' +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label></div>' +
          '<script>document.getElementById("phone").onclick=()=>{document.getElementById("dlg").hidden=false;' +
          'setTimeout(async()=>{try{await fetch("/api/drafts",{method:"POST"});}catch(e){}},1500);};</script>');
      }
      if (req.method === 'GET' && u.pathname === '/reserve-delay') {
        // 押したときは窓を開くだけで、3 秒後に下書きを書き込む作り（押す手順の待ちが終わったあと）。?loading=1 なら「読み込み中…」が出たまま
        const loading = u.searchParams.get('loading') === '1' ? '<p>読み込み中…</p>' : '';
        return html('予約表', `<h1>予約表</h1>${loading}<button type="button" id="phone">電話で受けた予約を追加</button>` +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label></div>' +
          '<script>document.getElementById("phone").onclick=()=>{document.getElementById("dlg").hidden=false;' +
          'setTimeout(async()=>{try{await fetch("/api/drafts",{method:"POST"});}catch(e){}},3000);};</script>');
      }
      if (req.method === 'GET' && u.pathname === '/reserve-ok') {
        // 開くだけのボタン 2 つ（書き込まない）と、押してよいボタン「メモを追加」（書き込む）
        return html('予約表', '<h1>予約表</h1><button type="button" id="phone">電話で受けた予約を追加</button><button type="button" id="nw">メモを新規作成</button>' +
          '<div role="dialog" aria-label="予約の窓" id="dlg" hidden><label>お名前 <input id="nm"></label></div><p id="st"></p>' +
          '<button type="button" id="add">メモを追加</button>' +
          '<script>for(const id of ["phone","nw"])document.getElementById(id).onclick=()=>{document.getElementById("dlg").hidden=false;};' +
          'document.getElementById("add").onclick=async()=>{const r=await fetch("/api/items/add",{method:"POST"});document.getElementById("st").textContent=r.ok?"追加しました":"追加できません";};</script>');
      }
      if (req.method === 'POST' && u.pathname === '/api/items/add') {
        st.items.push({ id: `x${st.items.length}`, name: '電話のメモ' });
        return json(201, { ok: true });
      }
      if (req.method === 'GET' && u.pathname === '/pwa') {
        // Service Worker を登録しようとする画面（結果を文字で出す）
        return html('PWA', '<h1>PWA</h1><p id="sw">確かめ中</p><script>' +
          'const show=(t)=>{document.getElementById("sw").textContent=t;};' +
          'if(!("serviceWorker" in navigator)){show("登録の結果: 使えません");}' +
          'else{navigator.serviceWorker.register("/sw.js").then(()=>show("登録の結果: 登録しました"),()=>show("登録の結果: 登録できません"));' +
          'setTimeout(()=>{if(document.getElementById("sw").textContent==="確かめ中")show("登録の結果: 返事がありません");},3000);}</script>');
      }
      if (req.method === 'GET' && u.pathname === '/sw.js') {
        st.swFetch = (st.swFetch ?? 0) + 1;
        res.writeHead(200, { 'content-type': 'text/javascript', 'service-worker-allowed': '/' });
        return res.end('self.addEventListener("fetch",()=>{});');
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nf');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, host: '127.0.0.1', st, log, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) }));
  });
}

/** 前の回に戻せなかった控え（今日を臨時休業にしたまま） */
const SETTING_ENTRY = { key: 'demo:1:AB12', video: 'demo', role: 'staff', cleanup: 1, name: '今日の営業', kind: 'setting', run: 'AB12', state: 'made', before: '営業' };
/** 前の回に戻せなかった控え（見本のメモを作ったまま。一意の印は無い） */
const CREATED_ENTRY = { key: 'demo:0:AB12', video: 'demo', role: 'staff', cleanup: 0, name: '見本のメモ', kind: 'created', run: 'AB12', state: 'made', marker: 'トリセツ見本 AB12' };

/** 戻しを関数で呼んで、投げたものを返す（投げなければ null） */
async function restoreErr(studio, scenario) {
  const lib = await mod('lib.mjs');
  try {
    await lib.restorePendingLedger(studio, scenario, { timeoutMs: 3000, loginRetryWaitMs: 100 });
    return null;
  } catch (e) {
    return e;
  }
}

/** 終わった子プロセスの pid（動いていない pid） */
function deadPid() {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, ['-e', '0']);
    c.on('exit', () => resolve(c.pid));
  });
}

// ---------------------------------------------------------------- validate（ブラウザを開かない）

test('app.opens: 確定の語（保存・更新・確定・登録など）の入った名前と、「開く」系の語の無い名前は書けない。開く語は定数で決まっている', async () => {
  const lib = await mod('lib.mjs');
  const opts = { hosts: ['127.0.0.1'] };
  const msg = (s) => lib.validateScenario(s, opts).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  const base = 'http://127.0.0.1:3000/';
  const ng = [
    ['予約を保存', '保存'],
    ['新規予約を保存', '保存'],
    ['内容を更新', '更新'],
    ['予約を確定', '確定'],
    ['お客さんを新規登録', '登録'],
    ['予約を追加して変更', '変更'],
    ['Save and add', 'save'],
  ];
  for (const [name, word] of ng) {
    const s = guardScenario(base, { video: false, opens: [name] });
    assert.match(msg(s), new RegExp(`app opens\\[0\\]: 「${name}」は確定の語「${word}」を含むので、開くだけのボタンにできません`), name);
  }
  // 「開く」系の語の無い名前
  assert.match(msg(guardScenario(base, { video: false, opens: ['予約表'] })), /「予約表」には「開く」系の語（追加・新規・作成・入れる・開く・add・new・create・open）が無いので、開くだけのボタンにできません/);
  // 開く語だけなら通る
  for (const name of ['電話で受けた予約を追加', '新規の予約', '予約の窓を開く', 'メモを作成', 'Add a booking']) {
    const s = guardScenario(base, { video: false, opens: [name] });
    assert.deepStrictEqual(lib.validateScenario(s, opts), [], `${name}: ${msg(s)}`);
  }
  // 定数で固定する（どの語を「開く語」とするか・確定の語は門の語から開く語を除いたもの）
  assert.deepStrictEqual([...lib.OPENS_OPEN_WORDS], ['追加', '新規', '作成', '入れる', '開く', 'add', 'new', 'create', 'open']);
  for (const w of ['保存', '更新', '確定', '送信', '登録', '変更', '削除', 'save', 'update', 'submit']) assert.ok(lib.OPENS_CONFIRM_WORDS.includes(w), w);
  for (const w of ['追加', '作成', 'add', 'create']) assert.ok(!lib.OPENS_CONFIRM_WORDS.includes(w), w);
  assert.deepStrictEqual([...lib.OPENS_CONFIRM_WORDS], lib.CONFIRM_GATE_WORDS.filter((w) => !lib.OPENS_OPEN_WORDS.includes(w)));
  // validate せずに渡されても、確定の語の入った名前は開くだけのボタンにしない（実行の門が外れない）
  const raw = guardScenario(base, { video: false, opens: ['予約を保存', '予約表'] });
  assert.strictEqual(lib.isOpenOnly(raw, '予約を保存'), false);
  assert.strictEqual(lib.isOpenOnly(raw, '予約表'), false);
});

test('find.expectText: 作ったもの（created）の戻しには必須（無い・空・差し込み入りは NG）', async () => {
  const lib = await mod('lib.mjs');
  const opts = { hosts: ['127.0.0.1'] };
  const msg = (s) => lib.validateScenario(s, opts).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  const base = 'http://127.0.0.1:3000/';
  const ok = guardScenario(base);
  assert.deepStrictEqual(lib.validateScenario(ok, opts), [], msg(ok));
  for (const bad of [undefined, '', '  ', '{{var.tsMarker}} の一覧']) {
    const s = guardScenario(base);
    if (bad === undefined) delete s.videos[0].cleanup[0].find.expectText;
    else s.videos[0].cleanup[0].find.expectText = bad;
    assert.match(msg(s), /videos\[demo\]\.cleanup\[0\]\.find expectText: 数える画面にログインした状態でだけ出る文字/, String(bad));
  }
});

// ---------------------------------------------------------------- 実行（127.0.0.1 の模擬アプリ）

test('app.opens の実行: 開くだけのはずのボタンが書き込もうとしたら、要求をアプリへ送らずに取り消して止める（サーバーが受けた件数 0・確定の記録なし）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-abort');
    const steps = [{ do: 'goto', path: '/reserve' }, { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } }];
    const work = prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.strictEqual(app.st.drafts, 0, `下書きの書き込みはサーバーに届いていない: ${app.log.join(',')}`);
    assert.ok(!app.log.includes('POST /api/drafts'), `書き込みの要求は届いていない: ${app.log.join(',')}`);
    assert.match(r.out, /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました。開くだけのボタン（app.opens）なので、書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/);
    assert.doesNotMatch(r.out, /token=abc/, 'クエリは出さない');
    assert.doesNotMatch(r.out, /確定を押しました/, '確定の記録の行は出さない');
    const confirmed = path.join(work, 'confirmed');
    const recs = fs.existsSync(confirmed) ? fs.readdirSync(confirmed) : [];
    assert.deepStrictEqual(recs, [], '確定の記録に書かない（次の回が止まらない）');
    // clickFirst で押しても同じ（押す前の準備より前に取り消しを張る）
    const studio2 = studioWithPw('opens-abort-first');
    const first = [{ do: 'goto', path: '/reserve' }, { do: 'clickFirst', target: { role: 'button' }, nameMatches: '^電話で受けた予約を追加$' }];
    prepareStudio(studio2, guardScenario(app.url, { video: false, cutSteps: first, opens: ['電話で受けた予約を追加'] }));
    const r2 = await tool('shoot.mjs', ['--studio', studio2]);
    assert.strictEqual(r2.status, 3, r2.out);
    assert.strictEqual(app.st.drafts, 0, `clickFirst でも届いていない: ${app.log.join(',')}`);
    assert.match(r2.out, /書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/);
  } finally {
    await app.close();
  }
});

test('戻し: 同じ URL のままパスワードの入力欄のあるログインの画面が出たら、案内の文に expectText があっても 0 件と信じずに止める（控えを消さない）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp({ sameUrlLogin: 'password' });
  try {
    const studio = studioWithPw('restore-same-url-pw');
    const work = prepareStudio(studio, guardScenario(app.url, { login: FAKE_LOGIN }));
    const now = await libNow();
    now.ledgerAdd(studio, CREATED_ENTRY);
    const err = await restoreErr(studio, now.loadScenario(studio));
    assert.ok(err, '止まる（直す前は 0 件を「もう無い」として控えを消し込んでいた）');
    assert.strictEqual(err.code, 3, String(err.message));
    assert.match(err.message, /数える画面 \/items が、ログインした状態の正しい画面か確かめられません（パスワードの入力欄が出ています（ログインの画面のようです））。0 件かどうかが分からないので、触らずに止めました/);
    assert.match(String(err.hint), /目印「トリセツ見本 AB12」の付いた見本のメモを探し/);
    const left = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8')).entries;
    assert.deepStrictEqual(left.map((e) => e.key), [CREATED_ENTRY.key], '控えは残る');
    assert.strictEqual(app.st.items.length, 2, 'メモは残ったまま（手で戻す）');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '止まっても鍵は外す');
  } finally {
    await app.close();
  }
});

test('戻し: 数える画面に find.expectText が見えなければ（パスワードの欄の無いコードのログインの画面）、0 件と信じずに止める（控えを消さない）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp({ sameUrlLogin: 'code' });
  try {
    const studio = studioWithPw('restore-same-url-code');
    const work = prepareStudio(studio, guardScenario(app.url, { login: FAKE_LOGIN }));
    const now = await libNow();
    now.ledgerAdd(studio, CREATED_ENTRY);
    const err = await restoreErr(studio, now.loadScenario(studio));
    assert.ok(err, '止まる');
    assert.strictEqual(err.code, 3, String(err.message));
    assert.match(err.message, /数える画面 \/items が、ログインした状態の正しい画面か確かめられません（この画面にあるはずの「メモの一覧」（find\.expectText）が見えません）/);
    const left = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8')).entries;
    assert.deepStrictEqual(left.map((e) => e.key), [CREATED_ENTRY.key], '控えは残る');
    assert.strictEqual(app.st.items.length, 2);
  } finally {
    await app.close();
  }
});

test('戻し: ログインした正しい画面なら、expectText を確かめたうえで今までどおり 1 件見つけて消す', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp({ sameUrlLogin: 'password' });
  try {
    const studio = studioWithPw('restore-same-url-ok');
    const work = prepareStudio(studio, guardScenario(app.url));
    const now = await libNow();
    now.ledgerAdd(studio, CREATED_ENTRY);
    const err = await restoreErr(studio, now.loadScenario(studio));
    assert.strictEqual(err, null, String(err && err.message));
    assert.deepStrictEqual(app.st.items.map((i) => i.name), ['山田さんのメモ']);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '鍵は外す');
  } finally {
    await app.close();
  }
});

test('控え帳の鍵: 動いている pid の鍵があれば戻さずに止める（控え・設定はそのまま・ほかの道具の鍵は外さない）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  try {
    const studio = studioWithPw('lock-alive');
    const work = prepareStudio(studio, guardScenario(app.url));
    const now = await libNow();
    now.ledgerAdd(studio, SETTING_ENTRY);
    const lock = path.join(work, 'created.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: holder.pid, at: '2026-12-08T00:00:00.000Z' }));
    const err = await restoreErr(studio, now.loadScenario(studio));
    assert.ok(err, '止まる（直す前は鍵を見ずに戻していた）');
    assert.strictEqual(err.code, 3, String(err.message));
    assert.match(err.message, new RegExp(`ほかの撮影が動いています（控え帳の鍵 .*created\\.lock.*・pid ${holder.pid}・2026-12-08T00:00:00.000Z から）`));
    assert.strictEqual(app.st.setting, '臨時休業', '戻していない');
    assert.ok(!app.log.some((l) => l.startsWith('POST')), `アプリに何も書いていない: ${app.log.join(',')}`);
    const left = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8')).entries;
    assert.deepStrictEqual(left.map((e) => e.key), [SETTING_ENTRY.key], '控えは残る');
    assert.strictEqual(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, holder.pid, 'ほかの道具の鍵は外さない');
    // 控え帳の書き換え（押す前に控えを足す）も、動いている鍵があれば止まる
    if (!BEFORE) assert.throws(() => now.ledgerAdd(studio, CREATED_ENTRY), /ほかの撮影が動いています/);
  } finally {
    holder.kill();
    await app.close();
  }
});

test('控え帳の鍵: 動いていない pid の鍵は古い鍵として取り直して戻す（終わったら鍵を外す）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('lock-dead');
    const work = prepareStudio(studio, guardScenario(app.url));
    const now = await libNow();
    now.ledgerAdd(studio, SETTING_ENTRY);
    const lock = path.join(work, 'created.lock');
    fs.writeFileSync(lock, JSON.stringify({ pid: await deadPid(), at: '2026-12-08T00:00:00.000Z' }));
    const err = await restoreErr(studio, now.loadScenario(studio));
    assert.strictEqual(err, null, String(err && err.message));
    assert.strictEqual(app.st.setting, '営業', '戻した');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    assert.ok(!fs.existsSync(lock), '終わったら鍵を外す');
  } finally {
    await app.close();
  }
});

test('控え帳の鍵（関数）: 排他作成で pid と時刻を書く・同じ道具の中では重ねて持てる・外すと消える・ほかの道具の鍵は外さない', async () => {
  const lib = await libNow();
  const studio = studioWithPw('lock-unit');
  fs.mkdirSync(path.join(studio, 'work'), { recursive: true });
  const lock = lib.ledgerLockFile(studio);
  assert.strictEqual(path.basename(lock), 'created.lock');
  const r1 = lib.holdLedgerLock(studio);
  const owner = JSON.parse(fs.readFileSync(lock, 'utf8'));
  assert.strictEqual(owner.pid, process.pid);
  assert.ok(!Number.isNaN(Date.parse(owner.at)));
  const r2 = lib.holdLedgerLock(studio);
  lib.ledgerAdd(studio, SETTING_ENTRY); // 持っている間も、同じ道具の書き換えは止まらない
  r2();
  assert.ok(fs.existsSync(lock), '重ねて持った分を外しても、最初の分が残る');
  r1();
  r1();
  assert.ok(!fs.existsSync(lock), '全部外すと消える');
  // 書き換えのたびに取って外す（ほかの道具が控えを読んでから書き換えるまでに割り込めない）
  lib.ledgerRemove(studio, SETTING_ENTRY.key);
  assert.ok(!fs.existsSync(lock));
  assert.strictEqual(lib.pidAlive(process.pid), true);
  assert.strictEqual(lib.pidAlive(await deadPid()), false);
});

// ---------------------------------------------------------------- Codex の点検 2 回目（2026-12-09）
// 開くだけのボタンの取り消しは、静かになったあとも張ったまま（外すのは押してよいボタンの直前と撮影・録画の終わり）。
// 役のブラウザは Service Worker を使わせない。record・shoot・explore は走っている間ずっと控え帳の鍵を持つ

/** 声の原稿（narrate の代わり）を置く（動画のある台本の record 用） */
function prepareNarration(studio, scenario) {
  const work = path.join(studio, 'work');
  const v = scenario.videos[0];
  const lines = v.steps.map((st, index) => ({ st, index })).filter((x) => typeof x.st.say === 'string')
    .map((x, k) => ({ index: x.index, say: x.st.say, sec: 1.6, audioSec: 1.0, wav: `work/tts/${v.id}/${String(k + 1).padStart(2, '0')}.wav` }));
  fs.writeFileSync(path.join(work, `${v.id}.narration.json`), JSON.stringify({ voice: { engine: 'voicevox', ...voice, styleId: 101 }, lines, totalSec: 10 }));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('app.opens の実行: 画面が静かになったあと（2.5 秒後）に setTimeout で書き込むボタンも、取り消して止める（サーバーが受けた件数 0・終了コード 3・鍵は残らない）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-late');
    const steps = [
      { do: 'goto', path: '/reserve-late' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'waitText', text: '送り終えました' },
    ];
    const work = prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(app.st.drafts, 0, `静かになったあとの書き込みもサーバーに届いていない（直す前は静かになったところで取り消しを外していた）: ${app.log.join(',')}`);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました。開くだけのボタン（app.opens）なので、書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/);
    assert.doesNotMatch(r.out, /確定を押しました/);
    assert.ok(!fs.existsSync(path.join(studio, 'output', '01-reserve.png')), '画像は出さない');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '止まっても鍵は外す');
  } finally {
    await app.close();
  }
});

test('app.opens の実行: 取り消しを張ったまま、名前に書き換えの語の無いボタンが書き込もうとしても、取り消して止める（「確定を押しました」も確定の記録も出さない）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-then-plain');
    const steps = [
      { do: 'goto', path: '/reserve-next' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'click', target: { role: 'button', name: '次へ' } },
    ];
    const work = prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(app.st.drafts, 0, `書き込みはサーバーに届いていない: ${app.log.join(',')}`);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/);
    assert.doesNotMatch(r.out, /確定を押しました/, '届いていない書き込みを「確定を押しました」にしない');
    assert.doesNotMatch(r.out, /データが 1 件できているかもしれません/);
    const confirmed = path.join(work, 'confirmed');
    assert.deepStrictEqual(fs.existsSync(confirmed) ? fs.readdirSync(confirmed) : [], [], '確定の記録に書かない（次の回が止まらない）');
  } finally {
    await app.close();
  }
});

test('app.opens の実行: 開くだけのボタンを 2 つ押したあとに押してよいボタン（allowConfirm）を押すと、その書き込みは通る（取り消しは確定の直前に外れる）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-then-confirm');
    const steps = [
      { do: 'goto', path: '/reserve-ok' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'click', target: { role: 'button', name: 'メモを新規作成' } },
      { do: 'click', target: { role: 'button', name: 'メモを追加' } },
      { do: 'waitText', text: '追加しました' },
    ];
    const work = prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加', 'メモを新規作成'] }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.ok(app.log.includes('POST /api/items/add'), `確定の書き込みはアプリに届く: ${app.log.join(',')}`);
    assert.strictEqual(app.st.items.filter((i) => i.name === '電話のメモ').length, 1);
    assert.match(r.out, /確定を押しました: 01-reserve の「メモを追加」/);
    assert.ok(fs.existsSync(path.join(studio, 'output', '01-reserve.png')));
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '終わったら鍵は外す（控え帳が無くても持っていた鍵）');
  } finally {
    await app.close();
  }
});

test('操作して見せる record: 最後の確定のあとに開くだけのボタンを押しても、戻しの書き込みは取り消さない（作ったものと設定が元に戻る）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-before-cleanup');
    const s = guardScenario(app.url, { opens: ['電話で受けた予約を追加'] });
    s.videos[0].steps.push(
      { say: '予約表を開きます。', do: 'goto', path: '/reserve-ok' },
      { say: '電話で受けた予約は、このボタンから入れます。', do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
    );
    const work = prepareStudio(studio, s);
    prepareNarration(studio, s);
    app.st.setting = '営業'; // 動画は「臨時休業にする」を押す（戻しで営業に戻す）
    const before = app.st.items.map((i) => i.name);
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.ok(app.log.includes('POST /api/items'), `動画でメモを作った: ${app.log.join(' / ')}`);
    assert.deepStrictEqual(app.st.items.map((i) => i.name), before, `作ったメモは戻した: ${app.log.join(' / ')}`);
    assert.strictEqual(app.st.setting, '営業', '設定は元の値に戻した');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '鍵は外す');
  } finally {
    await app.close();
  }
});

test('役のブラウザは Service Worker を使わせない（serviceWorkers: "block"。page.route を迂回する経路を塞ぐ）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('sw-block');
    const steps = [{ do: 'goto', path: '/pwa' }, { do: 'waitText', text: '登録の結果:' }];
    prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.strictEqual(app.st.swFetch, 0, 'Service Worker の台本（/sw.js）を取りに行かない（直す前は登録していた）');
  } finally {
    await app.close();
  }
  // 形でも確かめる（役のブラウザを作る所は openRole だけ）
  const src = fs.readFileSync(path.join(BEFORE || SCRIPTS, 'lib.mjs'), 'utf8');
  const open = src.slice(src.indexOf('export async function openRole('));
  assert.match(open.slice(0, open.indexOf('context.setDefaultTimeout')), /browser\.newContext\(\{[\s\S]*serviceWorkers: "block",[\s\S]*\}\);/, 'openRole の newContext に serviceWorkers: "block"');
});

test('控え帳の鍵: record は控え帳が無くても（操作して見せない台本でも）走っている間ずっと鍵を持ち、その間に shoot を起動すると止まる', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('lock-record-shoot');
    const s = guardScenario(app.url);
    delete s.app.operate;
    delete s.videos[0].cleanup;
    s.videos[0].steps = [
      { sleep: 0.3, do: 'goto', path: '/login' },
      { say: 'ログインします。', do: 'click', target: { role: 'button', name: 'ログイン' } },
      { say: '予約表を開きます。', do: 'goto', path: '/reserve-ok' },
      { sleep: 14, do: 'goto', path: '/home' },
    ];
    const work = prepareStudio(studio, s);
    prepareNarration(studio, s);
    const lock = path.join(work, 'created.lock');
    const rec = tool('record.mjs', ['--studio', studio]);
    const t0 = Date.now();
    while (!fs.existsSync(lock) && Date.now() - t0 < 6000) await sleep(100);
    await sleep(1500); // 直す前の record は鍵を取らないので、録画が始まるまで待ってから shoot を起動する
    const r = await tool('shoot.mjs', ['--studio', studio]);
    const rr = await rec;
    assert.strictEqual(r.status, 3, `shoot は止まる（直す前は record と同時に撮っていた）: ${r.out}`);
    assert.match(r.out, /ほかの撮影が動いています（控え帳の鍵 .*created\.lock.*・pid \d+・/);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は無いまま');
    assert.strictEqual(rr.status, 0, rr.out);
    assert.ok(!fs.existsSync(lock), 'record が終わったら鍵は外れる');
  } finally {
    await app.close();
  }
});

test('控え帳の鍵: explore は走っている間ずっと鍵を持ち、終わったら（成功・失敗とも）鍵を残さない。動いている鍵があれば止まる', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']);
  try {
    const studio = studioWithPw('lock-explore');
    const work = prepareStudio(studio, guardScenario(app.url, { video: false }));
    const lock = path.join(work, 'created.lock');
    const ok = await tool('explore.mjs', ['--studio', studio, '--url', app.url]);
    assert.strictEqual(ok.status, 0, ok.out);
    assert.ok(!fs.existsSync(lock), '成功: 鍵は残らない');
    // 失敗（鍵を取ったあと、ログインのボタンが見つからずに止まる）
    const s2 = studioWithPw('lock-explore-fail');
    const work2 = prepareStudio(s2, guardScenario(app.url, { video: false, login: [{ do: 'goto', path: '/login' }, { do: 'click', target: { role: 'button', name: '無いボタン' } }] }));
    const ng = await tool('explore.mjs', ['--studio', s2, '--role', 'staff', '--timeout-ms', '2000']);
    assert.notStrictEqual(ng.status, 0, ng.out);
    assert.doesNotMatch(ng.out, /ほかの撮影が動いています/);
    assert.ok(!fs.existsSync(path.join(work2, 'created.lock')), '失敗: 鍵は残らない');
    // 動いている pid の鍵があれば、控え帳が無くても止まる
    fs.writeFileSync(lock, JSON.stringify({ pid: holder.pid, at: '2026-12-09T00:00:00.000Z' }));
    const busy = await tool('explore.mjs', ['--studio', studio, '--url', app.url]);
    assert.strictEqual(busy.status, 3, `止まる（直す前は控え帳が無いと鍵を見なかった）: ${busy.out}`);
    assert.match(busy.out, new RegExp(`ほかの撮影が動いています（控え帳の鍵 .*created\\.lock.*・pid ${holder.pid}・`));
    assert.strictEqual(JSON.parse(fs.readFileSync(lock, 'utf8')).pid, holder.pid, 'ほかの道具の鍵は外さない');
  } finally {
    holder.kill();
    await app.close();
  }
});

// ---------------------------------------------------------------- Codex の点検 3 回目（2026-12-09）
// 開くだけのボタンの取り消しは役のブラウザ（BrowserContext）ごとに張る（開いたポップアップ・新しいタブの書き込みも取り消す）。
// 押す途中で例外になっても・record が止まっても（録り直しの合図も）、取り消した書き込みがあれば、元の誤りより先にそれで止める

test('app.opens の実行: 開くだけのボタンが開いたポップアップ（新しいタブ）の書き込みも取り消して止める（サーバーが受けた件数 0・終了コード 3）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-popup');
    const steps = [
      { do: 'goto', path: '/reserve-popup' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'waitText', text: '送り終えました' },
    ];
    const work = prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.ok(!app.log.includes('POST /api/drafts'),`ポップアップの書き込みもサーバーに届いていない（直す前は元のページにしか張っていなかった）: ${app.log.join(',')}`);
    assert.strictEqual(app.st.drafts, 0, app.log.join(','));
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました。開くだけのボタン（app.opens）なので、書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/);
    assert.doesNotMatch(r.out, /token=abc/, 'クエリは出さない');
    assert.doesNotMatch(r.out, /確定を押しました/);
    assert.ok(!fs.existsSync(path.join(studio, 'output', '01-reserve.png')), '画像は出さない');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '止まっても鍵は外す');
  } finally {
    await app.close();
  }
});

test('app.opens の実行: 開くだけのボタンのあと、次のボタンを押す途中で例外（時間切れ）になっても、取り消した書き込みがあればそれで止める（終了コード 3・取り消しの文）', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-click-throws');
    const steps = [
      { do: 'goto', path: '/reserve-stuck' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'click', target: { role: 'button', name: '次の画面' } },
    ];
    prepareStudio(studio, guardScenario(app.url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加'] }));
    const r = await tool('shoot.mjs', ['--studio', studio, '--timeout-ms', '4000']);
    assert.strictEqual(app.st.drafts, 0, `書き込みはサーバーに届いていない: ${app.log.join(',')}`);
    assert.strictEqual(r.status, 3, `押す途中の例外より取り消しを優先する（直す前は時間切れの誤りで終わっていた）: ${r.out}`);
    assert.match(r.out, /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました。開くだけのボタン（app.opens）なので、書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/);
    assert.match(r.out, /押さないもの・開かないページに当たったので、この回の画像は 1 枚も output\/ に出していません/, 'forbid として扱う');
  } finally {
    await app.close();
  }
});

test('操作して見せる record: 開くだけのボタンのあとに取り消した書き込みがあれば、手順が別の理由で止まっても（録り直しの合図）それで止め、戻しは今どおり行う', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-record-retry');
    const s = guardScenario(app.url, { opens: ['電話で受けた予約を追加'] });
    const v = s.videos[0];
    v.steps = [
      { sleep: 0.3, do: 'goto', path: '/login' },
      { say: 'ログインします。', do: 'click', target: { role: 'button', name: 'ログイン' } },
      { say: '新しいメモの画面を開きます。', do: 'goto', path: '/new' },
      { say: '名前の欄に、見本のメモの名前を入れます。', do: 'fill', target: { role: 'textbox', name: '名前' }, value: 'トリセツ見本 {{var.tsRun}}' },
      { say: '「メモを追加」ボタンで、新しいメモを作れます。', do: 'click', target: { role: 'button', name: 'メモを追加' } },
      { say: '予約表を開きます。', do: 'goto', path: '/reserve-late' },
      { say: '電話で受けた予約は、このボタンから入れます。', do: 'clickFirst', target: { role: 'button' }, nameMatches: '^電話で受けた予約を追加$', retryOnText: '送り終えました' },
      { sleep: 1, do: 'waitFor', path: '/never' },
    ];
    v.cleanup = [{ ...v.cleanup[0], at: 4 }];
    prepareStudio(studio, s);
    prepareNarration(studio, s);
    const before = app.st.items.map((i) => i.name);
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(app.st.drafts, 0, `書き込みはサーバーに届いていない: ${app.log.join(' / ')}`);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました。開くだけのボタン（app.opens）なので、書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/,
      `録り直しの合図より取り消しを優先する（直す前は取り消しを確かめずに外していた）: ${r.out}`);
    assert.ok(app.log.includes('POST /api/items'), `動画でメモを作った: ${app.log.join(' / ')}`);
    assert.deepStrictEqual(app.st.items.map((i) => i.name), before, `戻しは今どおり行う: ${app.log.join(' / ')}`);
    assert.ok(!fs.existsSync(path.join(studio, 'work', 'created.json')), '控え帳は空');
  } finally {
    await app.close();
  }
});

// 1.35 T9（問題 4）: shoot の止まったときの後始末でも、取り消した書き込みを確かめる（click 以外の手順・runSteps のあとの誤り）

/** 撮れるカット 1 枚（ホーム）のあとに、開くだけのボタンを押して別の理由で止まるカットを置いた台本 @param {string} url @param {any[]} steps */
function shootStopScenario(url, steps) {
  const s = guardScenario(url, { video: false, cutSteps: steps, opens: ['電話で受けた予約を追加'] });
  s.cuts.unshift({ slug: '00-home', role: 'staff', title: 'ホーム', steps: [{ do: 'goto', path: '/home' }] });
  s.guide.chapters[0].cuts.unshift('00-home');
  return s;
}

const GUARD_STOP_RE = /宣言の無いボタン「電話で受けた予約を追加」を押したあとに書き込みの要求（POST \/api\/drafts）が出たので、ここで止めました。開くだけのボタン（app.opens）なので、書き込みの要求はアプリへ送らずに取り消しました（取り消した要求: POST \/api\/drafts）/;

test('shoot: 開くだけのボタンのあと、click 以外の手順（waitText の時間切れ）で止まっても、取り消した書き込みがあればそれで止め、撮れた分も output/ に出さない', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-shoot-waittext');
    const steps = [
      { do: 'goto', path: '/reserve-delay' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'waitText', text: '出てこない文字' },
    ];
    prepareStudio(studio, shootStopScenario(app.url, steps));
    const r = await tool('shoot.mjs', ['--studio', studio, '--timeout-ms', '6000']);
    assert.strictEqual(app.st.drafts, 0, `書き込みはサーバーに届いていない: ${app.log.join(',')}`);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, GUARD_STOP_RE, `時間切れより取り消しを優先する（直す前は waitText の時間切れで終わっていた）: ${r.out}`);
    assert.match(r.out, /押さないもの・開かないページに当たったので、この回の画像は 1 枚も output\/ に出していません/, r.out);
    assert.doesNotMatch(r.out, /止まる前に撮れた/, r.out);
    assert.ok(!fs.existsSync(path.join(studio, 'output', '00-home.png')), '先に撮れたホームの画像も出さない');
  } finally {
    await app.close();
  }
});

test('shoot: 開くだけのボタンのあと、runSteps のあと（読み込み中の表示が残る）で止まっても、取り消した書き込みがあればそれで止め、撮れた分も出さない', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-shoot-loading');
    const steps = [
      { do: 'goto', path: '/reserve-delay?loading=1' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
    ];
    prepareStudio(studio, shootStopScenario(app.url, steps));
    const r = await tool('shoot.mjs', ['--studio', studio]);
    assert.strictEqual(app.st.drafts, 0, `書き込みはサーバーに届いていない: ${app.log.join(',')}`);
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, GUARD_STOP_RE, `読み込み中の止めより取り消しを優先する（直す前は読み込み中の文で終わっていた）: ${r.out}`);
    assert.doesNotMatch(r.out, /読み込み中の表示（/, r.out);
    assert.ok(!fs.existsSync(path.join(studio, 'output', '00-home.png')), '先に撮れたホームの画像も出さない');
  } finally {
    await app.close();
  }
});

test('shoot: 取り消した書き込みが無いまま別の理由で止まったときは、今までどおり元の誤りで止め、撮れた分は output/ に出す', { skip: PW_SKIP }, async () => {
  const app = await startGuardApp();
  try {
    const studio = studioWithPw('opens-shoot-noguard');
    const steps = [
      { do: 'goto', path: '/reserve-ok' },
      { do: 'click', target: { role: 'button', name: '電話で受けた予約を追加' } },
      { do: 'waitText', text: '出てこない文字' },
    ];
    prepareStudio(studio, shootStopScenario(app.url, steps));
    const r = await tool('shoot.mjs', ['--studio', studio, '--timeout-ms', '3000']);
    assert.strictEqual(r.status, 3, r.out);
    assert.doesNotMatch(r.out, /宣言の無いボタン/, r.out);
    assert.match(r.out, /出てこない文字/, r.out);
    assert.match(r.out, /止まる前に撮れた 1 枚（00-home）は output\/ に出しました/, r.out);
    assert.ok(fs.existsSync(path.join(studio, 'output', '00-home.png')));
  } finally {
    await app.close();
  }
});
