#!/usr/bin/env node
/**
 * 0.4.0 E 操作して見せる（school-starter 1.35.0 の計画 T7）のテスト。
 *   最初の質問で「操作して見せる」を選んだときだけ（app.operate）、動画の中で作る・変えるボタンを押し、cleanup（戻し方）で必ず戻す。
 *   控え帳 work/created.json（押す前に書く → 作ったあと一意の印 → 戻せたら消し込む）と、次の回の最初の戻し
 * 公開アプリには繋がない。127.0.0.1 に模擬アプリ（メモの一覧・作る・消す・今日の営業の設定）を立てて確かめる
 * 実行: TORISETSU_PW_ROOT=<playwright と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040-operate.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { SCRIPTS, PW_SKIP, studioWithPw, writeScenario, exampleScenario, tmpDir } = require('./helpers.js');
const { runAsync } = require('./fixtures/run-async.js');

/** 直す前の道具（E の前の写し）。環境変数があるときだけ、新しいテストがそこで落ちることを確かめる */
const BEFORE = process.env.TORISETSU_BEFORE_SCRIPTS || '';
const mod = (name) => import(pathToFileURL(path.join(BEFORE || SCRIPTS, name)).href);
const scriptOf = (name) => (BEFORE ? path.join(BEFORE, name) : name);

const voice = { character: 'テスト太郎', style: 'ノーマル' };
const SAY = [
  '名前の欄に、見本のメモの名前を入れます。',
  '「メモを追加」ボタンから、新しいメモを作れます。',
  '作ったメモの画面が開きます。',
  '営業の設定の画面を開きます。',
  '「臨時休業にする」ボタンで、今日をお休みに切り替えられます。',
  '今日の営業が臨時休業に切り替わります。',
];

/** 操作して見せる台本（メモを作る → 今日を臨時休業に切り替える。戻し方は 2 つ） */
function operateScenario(baseUrl, opts = {}) {
  const s = exampleScenario(baseUrl);
  s.app.press = 'main';
  s.app.allowConfirm = ['メモを追加', '臨時休業にする'];
  delete s.app.allowNamed;
  s.app.operate = { shared: false, pointOnly: [] };
  s.roles = { staff: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/items' }] } };
  s.forbid = { buttons: ['削除'] };
  s.hide = [];
  s.cuts = [{ slug: '01-items', role: 'staff', title: 'メモの一覧', steps: [{ do: 'goto', path: '/items' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-items'] }] };
  delete s.video;
  const steps = [
    { sleep: 0.3, do: 'goto', path: '/new' },
    { say: SAY[0], do: 'fill', target: { role: 'textbox', name: '名前' }, value: 'トリセツ見本 {{var.tsRun}}' },
    { say: SAY[1], do: 'click', target: { role: 'button', name: 'メモを追加' } },
    { say: SAY[2], do: 'waitText', text: 'トリセツ見本' },
    ...(opts.failAfterCreate ? [{ say: '星を付けられます。', do: 'click', target: { role: 'button', name: 'メモに星を付ける' } }] : []),
    { say: SAY[3], do: 'goto', path: '/settings' },
    { say: SAY[4], do: 'click', target: { role: 'button', name: '臨時休業にする' } },
    { say: SAY[5], do: 'waitText', text: '今日の営業: 臨時休業' },
  ];
  const at = (name) => steps.findIndex((st) => st.target && st.target.name === name);
  s.videos = [{
    id: 'demo', chapter: 1, title: '操作して見せる', role: 'staff', maxSec: 60, voice, steps,
    cleanup: [
      {
        name: '見本のメモ', kind: 'created', at: at('メモを追加'), marker: 'トリセツ見本 {{var.tsRun}}',
        mark: { url: '^/items/([a-z0-9]+)$' },
        find: { path: '/items', expectText: 'メモの一覧', target: { role: 'link', name: '{{var.tsMarker}}' } },
        steps: [
          { do: 'goto', path: '/items/{{var.tsMark}}' },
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

/** 声の原稿（narrate の代わり）と session.json を置く */
function prepareStudio(studio, scenario) {
  writeScenario(studio, scenario);
  const work = path.join(studio, 'work');
  fs.mkdirSync(work, { recursive: true });
  const lines = scenario.videos[0].steps.map((st, index) => ({ st, index })).filter((x) => typeof x.st.say === 'string')
    .map((x, k) => ({ index: x.index, say: x.st.say, sec: 1.6, audioSec: 1.0, wav: `work/tts/demo/${String(k + 1).padStart(2, '0')}.wav` }));
  fs.writeFileSync(path.join(work, 'demo.narration.json'), JSON.stringify({ voice: { engine: 'voicevox', ...voice, styleId: 101 }, lines, totalSec: 10 }));
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{}');
  return work;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * 模擬アプリ。前からあるメモ（ほかの人のもの・目印に似た名前のもの）と、今日の営業の設定を持つ
 * @param {{ items?: { id: string, name: string }[], hangCreate?: boolean }} [o]
 */
function startOperateApp(o = {}) {
  const st = { items: (o.items ?? [{ id: 'a1', name: '山田さんのメモ' }, { id: 'a2', name: 'トリセツ見本' }]).map((x) => ({ ...x })), setting: '営業', seq: 0, hangCreate: !!o.hangCreate };
  const log = [];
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
      if (req.method === 'GET' && u.pathname === '/items') {
        return html('メモの一覧', `<h1>メモの一覧</h1><ul>${st.items.map((i) => `<li><a href="/items/${i.id}">${esc(i.name)}</a></li>`).join('')}</ul><a href="/new">新しいメモ</a>`);
      }
      if (req.method === 'GET' && u.pathname === '/new') {
        return html('新しいメモ', '<h1>新しいメモ</h1><label>名前 <input id="n" aria-label="名前"></label><button type="button" id="b">メモを追加</button>' +
          '<script>document.getElementById("b").onclick=async()=>{const r=await fetch("/api/items",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:document.getElementById("n").value})});const j=await r.json();location.href="/items/"+j.id;};</script>');
      }
      const m = /^\/items\/([a-z0-9]+)$/.exec(u.pathname);
      if (req.method === 'GET' && m) {
        const it = st.items.find((i) => i.id === m[1]);
        if (!it) return html('ありません', '<h1>このメモはありません</h1>');
        return html(it.name, `<h1>${esc(it.name)}</h1><button type="button" id="d">削除する</button><button type="button" id="s">メモに星を付ける</button>` +
          `<script>document.getElementById("d").onclick=async()=>{await fetch("/api/items/${it.id}",{method:"DELETE"});location.href="/items";};` +
          `document.getElementById("s").onclick=async()=>{await fetch("/api/items/${it.id}/star",{method:"POST"});};</script>`);
      }
      if (req.method === 'GET' && u.pathname === '/settings') {
        const next = st.setting === '営業' ? '臨時休業' : '営業';
        return html('営業の設定', `<h1>営業の設定</h1><p id="mode">今日の営業: ${st.setting}</p><button type="button" id="t">${next}にする</button>` +
          `<script>document.getElementById("t").onclick=async()=>{await fetch("/api/setting",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({v:"${next}"})});location.reload();};</script>`);
      }
      if (req.method === 'POST' && u.pathname === '/api/items') {
        const id = `n${++st.seq}`;
        st.items.push({ id, name: JSON.parse(body).name });
        if (st.hangCreate) return; // 返事をしない（このあいだに道具を強制終了する）
        return json(201, { id });
      }
      const d = /^\/api\/items\/([a-z0-9]+)(\/star)?$/.exec(u.pathname);
      if (d && req.method === 'DELETE') {
        st.items = st.items.filter((i) => i.id !== d[1]);
        return json(200, { ok: true });
      }
      if (d && d[2] && req.method === 'POST') return json(200, { ok: true });
      if (req.method === 'POST' && u.pathname === '/api/setting') {
        st.setting = JSON.parse(body).v;
        return json(200, { ok: true });
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nf');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, st, log, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) }));
  });
}

const namesOf = (st) => st.items.map((i) => `${i.id}:${i.name}`);

// ---------------------------------------------------------------- validate（ブラウザを開かない）

test('E validate: 操作して見せる台本は通る・cleanup は app.operate のときだけ・押す手順には戻し方が要る', async () => {
  const lib = await mod('lib.mjs');
  const good = operateScenario('http://127.0.0.1:3000/');
  assert.deepStrictEqual(lib.validateScenario(good, { hosts: ['127.0.0.1'] }), []);
  const msg = (s) => lib.validateScenario(s, { hosts: ['127.0.0.1'] }).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  // ① を選んでいない（app.operate が無い）のに cleanup がある
  const noOp = structuredClone(good);
  delete noOp.app.operate;
  assert.match(msg(noOp), /cleanup（操作して見せたあとの戻し方）は、最初の質問で「操作して見せる」を選んだとき/);
  // 押してよいボタンを押すのに戻し方が無い
  const noCleanup = structuredClone(good);
  noCleanup.videos[0].cleanup = noCleanup.videos[0].cleanup.slice(0, 1);
  assert.match(msg(noCleanup), /「臨時休業にする」を押す手順に戻し方がありません/);
  // role と nameMatches だけで書いた clickFirst も、押してよいボタンを押す手順として数える（すり抜けない）
  const byRe = structuredClone(good);
  byRe.videos[0].steps.push({ say: 'もう 1 件作れます。', do: 'clickFirst', target: { role: 'button' }, nameMatches: '^メモを追加$' });
  assert.match(msg(byRe), /「メモを追加」を押す手順に戻し方がありません/);
  const byReCut = structuredClone(good);
  byReCut.cuts[0].steps.push({ do: 'clickFirst', target: { role: 'button' }, nameMatches: 'メモを' });
  assert.match(msg(byReCut), /書き換えるボタン「メモを追加」を押すのは動画の中だけです/);
  // 写真（shoot）では書き換えない
  const inCut = structuredClone(good);
  inCut.cuts[0].steps.push({ do: 'click', target: { role: 'button', name: 'メモを追加' } });
  assert.match(msg(inCut), /書き換えるボタン「メモを追加」を押すのは動画の中だけです/);
  // ② メール・お金のボタンと pointOnly は押さない
  const mail = structuredClone(good);
  mail.app.allowConfirm.push('予約メールを送る');
  mail.videos[0].steps.push({ say: '送ります。', do: 'click', target: { role: 'button', name: '予約メールを送る' } });
  assert.match(msg(mail), /「予約メールを送る」は「メール」を含むので、操作して見せるときも押しません/);
  const po = structuredClone(good);
  po.app.operate.pointOnly = ['メモを追加'];
  assert.match(msg(po), /「メモを追加」は押すとメールや通知が飛ぶ・お金が動くボタン（app.operate.pointOnly）です/);
  // ③「最初に戻す」系は押さない（戻す手順の中でも）
  const reset = structuredClone(good);
  reset.videos[0].cleanup[0].steps.push({ do: 'click', target: { role: 'button', name: 'データをリセット' } });
  assert.match(msg(reset), /「データをリセット」は「リセット」を含む「最初に戻す」系のボタンです/);
  // ③ 共有のデモでは設定を変えない
  const shared = structuredClone(good);
  shared.app.operate.shared = true;
  assert.match(msg(shared), /ほかの人も使うデモ（app.operate.shared: true）では、設定は変えません/);
  // 目印の名前に回ごとの番号が無い・作る前の fill に目印が無い
  const noRun = structuredClone(good);
  noRun.videos[0].cleanup[0].marker = 'トリセツ見本';
  assert.match(msg(noRun), /目印の名前に \{\{var.tsRun\}\}（回ごとの番号）を入れてください/);
  const noFill = structuredClone(good);
  noFill.videos[0].steps[1].value = '見本';
  assert.match(msg(noFill), /作るボタンを押す前の fill の値に、目印の名前「トリセツ見本 \{\{var.tsRun\}\}」をそのまま入れてください/);
  // 消す前に目印の名前を確かめない戻し方
  const noLook = structuredClone(good);
  noLook.videos[0].cleanup[0].steps = noLook.videos[0].cleanup[0].steps.filter((x) => x.do !== 'waitText');
  assert.match(msg(noLook), /消すボタンを押す前に、waitText で目印の名前（\{\{var.tsMarker\}\}）が出ていることを確かめてください/);
  // 戻す手順で消すボタン（forbid.buttons の「削除」）は押せる。動画の本編では押せない
  const delInVideo = structuredClone(good);
  delInVideo.videos[0].steps.push({ say: '消せます。', do: 'click', target: { role: 'button', name: '削除する' } });
  assert.match(msg(delInVideo), /削除/);
});

test('E finish ⑤: 控え帳に残りがあれば「戻せていない」・戻せていれば件数・操作して見せていなければ null', async () => {
  const lib = await mod('lib.mjs');
  const studio = tmpDir('operate-summary');
  writeScenario(studio, operateScenario('http://127.0.0.1:3000/'));
  const sc = lib.loadScenario(studio);
  assert.strictEqual(lib.cleanupSummary(sc, studio), 'まだ録っていません');
  fs.mkdirSync(path.join(studio, 'work'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'work', 'demo.timing.json'), JSON.stringify({ cleanup: [{ line: '「見本のメモ」（目印「トリセツ見本 AB12」）を消しました' }, { line: '「今日の営業」を元の値「営業」に戻しました' }] }));
  assert.strictEqual(lib.cleanupSummary(sc, studio), '2 件を戻しました（demo: 「見本のメモ」（目印「トリセツ見本 AB12」）を消しました／demo: 「今日の営業」を元の値「営業」に戻しました）・控え帳は空です');
  lib.ledgerAdd(studio, { key: 'demo:0:AB12', video: 'demo', name: '見本のメモ', kind: 'created', cleanup: 0, run: 'AB12', marker: 'トリセツ見本 AB12', state: 'pressing' });
  assert.match(lib.cleanupSummary(sc, studio), /^戻せていないものが 1 件あります（「見本のメモ」）。次に record を打つと最初に戻します/);
  assert.match(lib.finishChecklist(sc, studio, { cleanup: lib.cleanupSummary(sc, studio) })[4], /^⑤ 操作して見せたあとの戻し: 戻せていないものが 1 件/);
  lib.ledgerRemove(studio, 'demo:0:AB12');
  assert.ok(!fs.existsSync(lib.ledgerFile(studio)), '空になったら控え帳を消す');
  const plain = exampleScenario('http://127.0.0.1:3000/');
  const studio2 = tmpDir('operate-summary2');
  writeScenario(studio2, plain);
  assert.strictEqual(lib.cleanupSummary(lib.loadScenario(studio2), studio2), null);
});

test('maxSec の合計 300 秒超えの NG は、説明を削らせない（maxSec を実際の長さに近づける・動画にする章を選ぶ）', async () => {
  const lib = await mod('lib.mjs');
  const s = operateScenario('http://127.0.0.1:3000/');
  const v = s.videos[0];
  s.guide.chapters = [1, 2, 3].map((n) => ({ title: `c${n}`, cuts: n === 1 ? ['01-items'] : [] }));
  s.videos = [1, 2, 3].map((n) => ({ ...structuredClone(v), id: `v${n}`, chapter: n, maxSec: 140, ...(n > 1 ? { cleanup: undefined } : {}) }));
  for (const x of s.videos) if (x.cleanup === undefined) delete x.cleanup;
  const e = lib.validateScenario(s, { hosts: ['127.0.0.1'] }).find((x) => x.where === 'videos' && x.key === 'maxSec');
  assert.ok(e, '合計 300 秒超えの NG が出る');
  assert.match(e.message, /説明の文と手順は削りません/);
  assert.match(e.message, /実際の長さ/);
  assert.doesNotMatch(e.message, /短く書いてください/);
});

// ---------------------------------------------------------------- 実ブラウザの録画（127.0.0.1 の模擬アプリ）

test('E record 成功: 作る→見せる→戻す。控え帳は空・一覧と設定は元どおり・ほかの人の似た名前のメモは消さない・確定の記録に書かず次の回も押せる', { skip: PW_SKIP }, async () => {
  const app = await startOperateApp();
  try {
    const studio = studioWithPw('operate-ok');
    const work = prepareStudio(studio, operateScenario(app.url));
    const before = namesOf(app.st);
    const r = await runAsync(scriptOf('record.mjs'), ['--studio', studio], { timeout: 180000 });
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(namesOf(app.st), before, `一覧が元どおり（件数と文字）: ${r.out}`);
    assert.strictEqual(app.st.setting, '営業', '設定が元の値に戻る');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空（ファイルごと消える）');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '録画の間持った控え帳の鍵は、終わりに外す（1.35）');
    const writes = app.log.map((l) => l.split(' ').slice(0, 2).join(' '));
    assert.deepStrictEqual(writes, ['POST /api/items', 'POST /api/setting', 'POST /api/setting', 'DELETE /api/items/n1'], `押した順と、戻した順（新しい順）: ${app.log.join(' / ')}`);
    assert.match(r.out, /控え帳（work\/created.json）に「見本のメモ」を書いてから押します/);
    assert.match(r.out, /戻しました: 「今日の営業」を元の値「営業」に戻しました/);
    assert.match(r.out, /戻しました: 「見本のメモ」（目印「トリセツ見本 [A-Z0-9]+」）を消しました/);
    const t = JSON.parse(fs.readFileSync(path.join(work, 'demo.timing.json'), 'utf8'));
    assert.deepStrictEqual(t.cleanup.map((x) => x.result), ['restored', 'restored']);
    assert.ok(!fs.existsSync(path.join(work, 'confirmed', 'record-demo.json')), 'E の組は確定の記録に書かない');
    // 戻せた組は、次の回にもう一度押してよい（撮り直し）
    const again = await runAsync(scriptOf('record.mjs'), ['--studio', studio], { timeout: 180000 });
    assert.strictEqual(again.status, 0, again.out);
    assert.deepStrictEqual(namesOf(app.st), before);
    assert.strictEqual(app.st.setting, '営業');
  } finally {
    await app.close();
  }
});

test('E record 途中で失敗: 止まっても、ブラウザを閉じる前に作ったものを戻す（動画は残さない・控え帳は空）', { skip: PW_SKIP }, async () => {
  const app = await startOperateApp();
  try {
    const studio = studioWithPw('operate-fail');
    const work = prepareStudio(studio, operateScenario(app.url, { failAfterCreate: true }));
    const before = namesOf(app.st);
    const r = await runAsync(scriptOf('record.mjs'), ['--studio', studio], { timeout: 180000 });
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /宣言の無いボタン「メモに星を付ける」/);
    assert.match(r.out, /操作して見せたものは戻しました: 「見本のメモ」（目印「トリセツ見本 [A-Z0-9]+」）を消しました/);
    assert.deepStrictEqual(namesOf(app.st), before, app.log.join(' / '));
    assert.strictEqual(app.st.setting, '営業', '止まった後の設定は押していない');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
    assert.ok(!fs.existsSync(path.join(work, 'created.lock')), '止まっても控え帳の鍵は外す（1.35）');
    assert.ok(!fs.existsSync(path.join(work, 'demo.webm')), '止まったときは動画を残さない');
  } finally {
    await app.close();
  }
});

test('E record 強制終了: 押した直後にプロセスを kill → 次の回の最初に、目印の名前で 1 件だけ見つけて戻してから録る', { skip: PW_SKIP }, async () => {
  const app = await startOperateApp({ hangCreate: true });
  try {
    const studio = studioWithPw('operate-kill');
    const work = prepareStudio(studio, operateScenario(app.url));
    const before = namesOf(app.st);
    // 1 回目: 作るボタンを押した（POST が届いた）ところで、道具とブラウザをまとめて強制終了する
    const child = spawn(process.execPath, [path.join(BEFORE || SCRIPTS, 'record.mjs'), '--studio', studio], { detached: true, stdio: 'ignore', env: process.env });
    const deadline = Date.now() + 120000;
    while (!app.log.some((l) => l.startsWith('POST /api/items')) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 100));
    assert.ok(app.log.some((l) => l.startsWith('POST /api/items')), '作るボタンが押された');
    await new Promise((r) => setTimeout(r, 300));
    process.kill(-child.pid, 'SIGKILL');
    await new Promise((r) => setTimeout(r, 500));
    assert.strictEqual(app.st.items.length, before.length + 1, '作られたメモが残っている（止まったので戻せていない）');
    const ledger = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8'));
    assert.strictEqual(ledger.entries.length, 1);
    assert.strictEqual(ledger.entries[0].state, 'pressing', '押す前に書いた控え（印はまだ無い）');
    assert.ok(!('mark' in ledger.entries[0]));
    // 2 回目: 何よりも先に戻す（最初の書き込みは消す要求）。そのあと普通に録る
    app.st.hangCreate = false;
    const mark = app.log.length;
    const r = await runAsync(scriptOf('record.mjs'), ['--studio', studio], { timeout: 180000 });
    assert.strictEqual(r.status, 0, r.out);
    assert.match(r.out, /前の回の控え（work\/created.json）が 1 件残っています。ほかのことの前に、先に戻します/);
    assert.match(r.out, /戻しました: 「見本のメモ」（目印「トリセツ見本 [A-Z0-9]+」）を消しました/);
    assert.strictEqual(app.log[mark], 'DELETE /api/items/n1', `次の回の最初の書き込みは前の回の戻し: ${app.log.slice(mark).join(' / ')}`);
    assert.deepStrictEqual(namesOf(app.st), before);
    assert.strictEqual(app.st.setting, '営業');
    assert.ok(!fs.existsSync(path.join(work, 'created.json')));
  } finally {
    await app.close();
  }
});

test('E record 同じ目印が 2 件: どれが自分のものか分からないので、どれも消さずに止める（ほかの人の同じ名前のメモを消さない）', { skip: PW_SKIP }, async () => {
  // 回ごとの番号を決めて、ほかの人が同じ目印のメモを持っている状態を作る
  const app = await startOperateApp({ items: [{ id: 'a1', name: '山田さんのメモ' }, { id: 'o9', name: 'トリセツ見本 DUP1' }] });
  try {
    const studio = studioWithPw('operate-dup');
    const s = operateScenario(app.url);
    s.videos[0].cleanup = s.videos[0].cleanup.slice(0, 1);
    s.videos[0].steps = s.videos[0].steps.slice(0, 4);
    const work = prepareStudio(studio, s);
    const r = await runAsync(scriptOf('record.mjs'), ['--studio', studio], { timeout: 180000, env: { TORISETSU_RUN_ID: 'DUP1' } });
    assert.strictEqual(r.status, 3, r.out);
    assert.match(r.out, /目印「トリセツ見本 DUP1」のものが 2 件あります。どれがこの回に作ったものか分からないので、どれも消さずに止めました/);
    assert.match(r.out, /手で戻すとき: アプリの \/items で目印「トリセツ見本 DUP1」の付いた見本のメモを探し/);
    assert.ok(app.st.items.some((i) => i.id === 'o9'), 'ほかの人のメモは残る');
    assert.ok(!app.log.some((l) => l.startsWith('DELETE')), app.log.join(' / '));
    const ledger = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8'));
    assert.strictEqual(ledger.entries.length, 1, '戻せなかった控えは残す');
    assert.strictEqual(ledger.entries[0].mark, 'n1', '作ったあと一意の印を書き足している');
    // 次の回も、戻せるまで先に進まない（録画しない）
    const n = app.log.length;
    const again = await runAsync(scriptOf('record.mjs'), ['--studio', studio], { timeout: 180000, env: { TORISETSU_RUN_ID: 'DUP1' } });
    assert.strictEqual(again.status, 3, again.out);
    assert.match(again.out, /前の回の控えを戻せませんでした（1 件）。戻せるまで先に進みません/);
    assert.deepStrictEqual(app.log.slice(n), [], '何も押していない');
  } finally {
    await app.close();
  }
});
