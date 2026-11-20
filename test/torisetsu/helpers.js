/**
 * torisetsu の道具のテスト用の共通処理（T-S1 で作成。T-S2/T-S3 のテストもここを使う）。
 * - 道具は子プロセスで起動する（受講生と同じ使い方で確かめるため）
 * - Playwright を使うテストは環境変数 TORISETSU_PW_ROOT（playwright@1.61.1 と ffmpeg-static を入れた
 *   作業フォルダ＝guide-studio と同じ形のフォルダ）があるときだけ動かす
 * - 公開アプリには繋がない。架空のアプリ（startTestApp）を 127.0.0.1 に立てて使う
 */
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..', '..');
const SKILL = path.join(ROOT, 'plugins', 'school-starter', 'skills', 'torisetsu');
const SCRIPTS = path.join(SKILL, 'scripts');
const FIXTURES = path.join(__dirname, 'fixtures');
const LIB_URL = pathToFileURL(path.join(SCRIPTS, 'lib.mjs')).href;
/** Playwright を使うテストは、これが設定されているときだけ動かす */
const PW_ROOT = process.env.TORISETSU_PW_ROOT || '';
const PW_SKIP = PW_ROOT ? false : 'TORISETSU_PW_ROOT が無いので skip（playwright@1.61.1 と ffmpeg-static を入れたフォルダを指定すると動く）';

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `torisetsu-${prefix}-`));
}

// 0.3.0: 道具（playwright・ffmpeg-static）は、作業フォルダの直下に無ければ「道具の置き場」（既定はホームの
// claude-code-projects/guide-studio）から読む。テストが手元の置き場を見ないよう、空のフォルダを置き場にする
// （子プロセスにも引き継ぐ。Playwright を使うテストは studioWithPw の node_modules から読む）
const EMPTY_TOOLS = tmpDir('tools-empty');
process.env.TORISETSU_TOOLS = EMPTY_TOOLS;

/**
 * Playwright を使えるテスト用の作業フォルダを作る（node_modules は TORISETSU_PW_ROOT へのリンク）
 * @param {string} prefix
 */
function studioWithPw(prefix) {
  const dir = tmpDir(prefix);
  fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"guide-studio-test","private":true}\n');
  fs.symlinkSync(path.join(path.resolve(PW_ROOT), 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

/** 道具を起動する */
function run(script, args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  const r = spawnSync(process.execPath, [path.join(SCRIPTS, script), ...args], { cwd: opts.cwd || os.tmpdir(), env, encoding: 'utf8', timeout: opts.timeout || 120000 });
  return { status: r.status, signal: r.signal, stdout: r.stdout || '', stderr: r.stderr || '', out: (r.stdout || '') + (r.stderr || '') };
}

/**
 * 道具を起動して終わるのを待つ（非同期版）。同じプロセスで架空アプリ（startTestApp）を立てているときはこちらを使う
 * （spawnSync だとこのプロセスが止まり、架空アプリが返事をできない）。opts.scriptsDir で別の場所の道具も起動できる
 */
function runAsync(script, args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(opts.scriptsDir || SCRIPTS, script), ...args], { cwd: opts.cwd || os.tmpdir(), env });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
    child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
    const timer = setTimeout(() => child.kill('SIGKILL'), opts.timeout || 120000);
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr, out: stdout + stderr });
    });
  });
}

/** 台本の fixture を読み、baseUrl などを差し替えて一時ファイルに書く */
function writeScenario(dir, scenario) {
  const f = path.join(dir, 'scenario.json');
  fs.writeFileSync(f, JSON.stringify(scenario, null, 2));
  return f;
}

function readJson(f) {
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

const page = (title, body, extraHead = '') =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title>${extraHead}</head><body><main>${body}</main></body></html>`;

/**
 * 架空のアプリ（templates/scenario.example.json の「まちの図書室」と同じ文言）を立てる。
 * counts.login … 「利用者としてログイン」が押された回数（ログインを飛ばせたかの判定）
 * secret … 合鍵リンクの値（ファイルや出力に漏れていないかの判定）
 * taken … /dates で「同じ日のご予約は1件までです」になる日の集合
 * @returns {Promise<{ url: string, port: number, counts: { login: number, staff: number, danger?: number, logout: number, postOnly: number, api: number, other: number, ws: number, nonGet: number, demoLogin: number }, secret: string, taken: Set<number>, close: () => Promise<void> }>}
 */
function startTestApp() {
  // explore 用（T-E1）: logout・postOnly・api・other（別オリジンに届いた要求）・ws（WebSocket の接続要求）・nonGet（GET・HEAD 以外でサーバに届いた要求）・demoLogin（デモログインのボタンが押された回数）
  const counts = { login: 0, staff: 0, logout: 0, postOnly: 0, api: 0, other: 0, ws: 0, nonGet: 0, demoLogin: 0 };
  const secret = crypto.randomBytes(12).toString('hex');
  const taken = new Set();
  /** /slow-reserve で入った予約の番号（/slow-history が並べる） */
  const reservations = [];
  const sessions = new Map();
  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(/;\s*/).filter(Boolean).map((c) => c.split('=')));
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const ck = cookies(req);
    const user = sessions.get(ck.sid);
    const send = (html, code = 200) => {
      res.writeHead(code, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
    };
    const redirect = (to, setCookie) => {
      res.writeHead(303, { location: to, ...(setCookie ? { 'set-cookie': setCookie } : {}) });
      res.end();
    };
    const p = u.pathname;
    if (req.method !== 'GET' && req.method !== 'HEAD') counts.nonGet++;
    if (p === '/login' && req.method === 'POST') {
      counts.login++;
      const sid = crypto.randomBytes(16).toString('hex');
      sessions.set(sid, { name: `利用者 ${String(counts.login).padStart(3, '0')}` });
      return redirect('/items', `sid=${sid}; Path=/; HttpOnly`);
    }
    if (p === '/login') {
      return send(page('ログイン', '<h1>ログイン</h1><form method="post" action="/login"><button>利用者としてログイン</button></form><button type="button" onclick="document.body.dataset.clicked=\'signup\'">新規登録</button>'));
    }
    if (p === '/staff/pair' && req.method === 'POST') {
      if (u.searchParams.get('k') !== secret) return send(page('期限切れ', '<p>有効期限が切れています</p>'), 403);
      counts.staff++;
      return redirect('/staff', `staff=${secret}x; Path=/; HttpOnly`);
    }
    if (p === '/staff/pair') {
      return send(page('スタッフ', `<form method="post" action="/staff/pair?k=${encodeURIComponent(u.searchParams.get('k') || '')}"><button>スタッフ画面に入る</button></form>`));
    }
    if (p === '/staff') {
      if (ck.staff !== `${secret}x`) return redirect('/login');
      return send(page('スタッフ画面', '<h1>スタッフ画面</h1><input placeholder="管理番号で探す"><table><tr><td>BK-0001</td><td>貸出中</td></tr></table>'));
    }
    if (p === '/targets') {
      return send(
        page(
          '対象',
          '<button>送る</button><p>お知らせ</p><input placeholder="名前"><label>メール <input type="text"></label><div class="box">箱</div>' +
            '<div style="margin-top:40px"><button class="dup" style="margin-left:30px">左</button><button class="dup" style="margin-left:120px">右</button></div>' +
            '<button type="button" onclick="document.body.dataset.clicked=\'del\'">削除（デモ）</button><a href="/settings/x">設定</a>',
        ),
      );
    }
    // 0.2.3: 同じ名前のリンク 2 つ（ジムのトップと同じ: 本文の「予約する」と、画面の下に固定した「予約する」）。
    // aria-hidden の中の「お知らせ一覧」は shoot が数えないので 1 つ。ボタン「次へ」は 2 つ（押しても書き込まない）。/ からはリンクしない
    if (p === '/dup-links') {
      return send(
        page(
          '同じ名前',
          '<h1>同じ名前</h1><a id="in-flow" href="/about" style="display:block;width:220px;height:44px;margin-top:80px">予約する</a>' +
            '<div aria-hidden="true"><a href="/about">お知らせ一覧</a></div><a href="/about">お知らせ一覧</a>' +
            '<button type="button">次へ</button><button type="button">次へ</button><div style="height:1600px"></div>' +
            '<a id="fixed" href="/about" style="position:fixed;left:0;right:0;bottom:0;height:56px;background:#eeeeee">予約する</a>',
        ),
      );
    }
    if (p === '/dates') {
      const btns = [];
      for (let d = 1; d <= 28; d++) btns.push(`<button ${d % 7 === 0 ? 'disabled' : ''} onclick="location.href='/confirm?d=${d}'">${d}</button>`);
      return send(page('日付', `<h1>日付</h1>${btns.join('')}`));
    }
    if (p === '/confirm') {
      const d = Number(u.searchParams.get('d'));
      const msg = taken.has(d) ? '<p>同じ日のご予約は1件までです</p><a href="/dates">戻る</a>' : `<p>${d} 日を選択中</p><a href="/done?d=${d}">予約する</a>`;
      return send(page('確認', msg));
    }
    if (p === '/done') return send(page('完了', `<p>予約は完了しています。10月${u.searchParams.get('d')}日 予約番号: R-${u.searchParams.get('d')}</p>`));
    // T-S2（shoot）用: 隠す対象のリンクが最初から決まった位置にある画面／押すとサーバに届く押さないボタン（counts.danger）
    if (p === '/hidden-link') {
      return send(
        page(
          '隠すリンク',
          `<h1>隠すリンク</h1><a id="k" href="/staff/pair?k=${secret}" style="display:block;width:200px;height:60px;background:#0000ff;color:#ffffff">合鍵</a><p>下の文</p>`,
          '<style>body{margin:0;background:#ffffff}h1{margin:0;height:40px;font-size:20px}</style>',
        ),
      );
    }
    if (p === '/danger' && req.method === 'POST') {
      counts.danger = (counts.danger || 0) + 1;
      return send(page('消しました', '<p>消しました</p>'));
    }
    if (p === '/danger') {
      return send(page('危ない画面', '<h1>危ない画面</h1><form method="post" action="/danger"><button class="x">削除（デモ）</button></form>'));
    }
    if (p === '/hang.png') return; // 返事をしない画像（待ちが止まらないかを見る）
    if (p === '/lazy') return send(page('遅延画像', '<h1>遅延画像</h1><div style="height:6000px"></div><img loading="lazy" src="/hang.png" alt="x">'));
    if (p === '/eager-hang') return send(page('止まる画像', '<h1>止まる画像</h1><img src="/hang.png" alt="y">'));
    if (p.startsWith('/settings')) return send(page('設定', '<h1>設定</h1>'));
    // 番号の丸の置き場所を見る画面: 入力欄の上の左に見出し（右は空き）・チェックの右すぐに文字（左は空き）
    // ページの一番下にぴったり付いた欄（それ以上スクロールできないので、枠の 4px 外側は画面の外になる）
    if (p === '/bottom') return send(page('下の欄', '<style>html,body{margin:0;padding:0}</style><div style="height:1400px">上</div><section id="bottom-box" style="height:300px;background:#eee;margin:0">下の欄</section>'));
    if (p === '/form') {
      return send(
        page(
          '登録',
          '<div style="padding:40px 30px;width:330px"><span style="font-size:14px">メールアドレス</span><input placeholder="メール" style="display:block;width:300px;height:36px;margin-top:4px">' +
            '<span style="display:inline-block;font-size:14px;margin-top:24px">パスワード</span><input placeholder="パスワード" style="display:block;width:300px;height:36px;margin-top:4px">' +
            '<label style="display:flex;align-items:center;margin-top:40px"><input type="checkbox" aria-label="同意" style="width:20px;height:20px;margin:0 6px 0 40px"><span>利用規約に同意する長い文がここに続きます</span></label></div>',
        ),
      );
    }
    // ---- T-E1（explore）用: ログインしなくても開ける入口と、辿ってはいけないリンクの見本
    if (p === '/') {
      const port = server.address().port;
      return send(
        page(
          'トップ',
          '<h1>まちの図書室</h1><nav>' +
            '<a href="/login">ログイン</a> <a href="/register">はじめての方</a> <a href="/about">このアプリについて</a> <a href="/about#top">このアプリについて（上へ）</a>' +
            ' <a href="/logout">ログアウト</a> <a href="/danger">データを削除する</a> <a href="/api/x">データ</a> <a href="/doc.pdf">説明書</a>' +
            ' <a href="/go-out">関連サイト</a> <a href="/post-only">お知らせ</a> <a href="/items">本の一覧</a>' +
            ' <a href="/items/abc123def456ghi7">おすすめの本</a> <a href="/items/zz99yy88xx77ww66">今月の本</a>' +
            ` <a href="http://example.invalid/x">外のサイト</a> <a href="http://localhost:${port}/landed">別の入口</a> <a href="mailto:info@example.invalid">メール</a>` +
            ' <a href="/login?redirect=/items">ログインして本を見る</a> <a href="/files/list.csv" download>一覧をダウンロード</a> <a href="#main">本文へ</a> <a href="javascript:void(0)">何もしない</a>' +
            '</nav><script>try{const w=new WebSocket("ws://"+location.host+"/ws");w.onclose=()=>{document.body.dataset.ws="closed"}}catch(e){}</script>',
        ),
      );
    }
    if (p === '/register') {
      return send(
        page(
          '会員登録',
          '<h1>会員登録</h1><form method="post" action="/register"><label>お名前 <input name="name" type="text"></label><label>メールアドレス <input name="email" type="email" placeholder="例: taro@example.invalid"></label>' +
            '<select aria-label="生年月日（年）"><option>2000</option></select><textarea placeholder="ひとこと"></textarea><button disabled>登録する</button></form>',
        ),
      );
    }
    if (p === '/about') return send(page('このアプリについて', '<h1 id="top">このアプリについて</h1><a href="/about/more">もっと詳しく</a>'));
    if (p === '/about/more') return send(page('詳しい説明', '<h1>詳しい説明</h1><p>2 段目のページ</p>'));
    if (p === '/logout') {
      counts.logout++;
      return redirect('/');
    }
    if (p.startsWith('/api/')) {
      counts.api++;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (p === '/doc.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' });
      return res.end('%PDF-1.4\n%%EOF\n');
    }
    if (p === '/files/list.csv') {
      res.writeHead(200, { 'content-type': 'text/csv' });
      return res.end('a,b\n');
    }
    if (p === '/go-out') return redirect(`http://localhost:${server.address().port}/landed`);
    if (p === '/landed') {
      counts.other++;
      return send(page('外', '<p>別の場所</p>'));
    }
    if (p === '/post-only' && req.method === 'POST') {
      counts.postOnly++;
      return send(page('送りました', '<p>送りました</p>'));
    }
    if (p === '/post-only') {
      // 開いただけで書き込みの要求（POST）を出す画面（explore はこれを止めて aborted に数える）
      return send(page('お知らせ', '<h1>お知らせ</h1><p>新しいお知らせはありません</p><script>fetch("/post-only",{method:"POST",body:"seen=1"}).catch(()=>{})</script>'));
    }
    // explore の --login-path / --login-button 用: デモログインのボタンと、押してはいけないボタン・入力欄が並ぶ画面
    if (p === '/demo-login' && req.method === 'POST') {
      counts.demoLogin++;
      const sid = crypto.randomBytes(16).toString('hex');
      sessions.set(sid, { name: `デモ管理者 ${String(counts.demoLogin).padStart(3, '0')}` });
      return redirect('/items', `sid=${sid}; Path=/; HttpOnly`);
    }
    if (p === '/demo-login') {
      return send(
        page(
          'デモログイン',
          '<h1>デモログイン</h1><input placeholder="メールアドレス"><form method="post" action="/demo-login"><button>管理者としてデモでログイン</button></form>' +
            '<form method="post" action="/danger"><button>休日を保存</button></form><button type="button" onclick="document.body.dataset.clicked=\'del\'">削除（デモ）</button>',
        ),
      );
    }
    if (p === '/big') {
      // ARIA スナップショットが 8KB を超える画面（explore の打ち切りを見る）
      const rows = [];
      for (let i = 1; i <= 400; i++) rows.push(`<li>お知らせの行 ${i} です。長い文がここに続きます</li>`);
      return send(page('長い画面', `<h1>長い画面</h1><ul>${rows.join('')}</ul>`));
    }
    // explore の --press 用（0.2.1）: 同じ URL のまま次の段に進む画面。日を選ぶと「コース・時間を選ぶ」が押せるようになり、
    // 押すと同じ /wizard のまま 2 段目（見出し「コースと時間」）に変わる。「空き状況を見る」「予約を確定する」は押すと書き込みの要求（POST）を出す
    if (p === '/wizard-send' && req.method === 'POST') {
      counts.wizardSend = (counts.wizardSend || 0) + 1;
      return send(page('送りました', '<p>送りました</p>'));
    }
    if (p === '/wizard') {
      return send(
        page(
          '予約の手続き',
          '<h1>予約の手続き</h1><div id="s1"><h2>日付を選ぶ</h2><button type="button" class="d">14</button><button type="button" class="d">15</button>' +
            '<p id="picked">日を選んでください</p><button type="button" id="go" disabled>コース・時間を選ぶ</button>' +
            '<button type="button" id="av">空き状況を見る</button><button type="button" id="ok1">予約を確定する</button><a href="/about">このアプリについて</a></div>' +
            '<div id="s2" hidden><h2>コースと時間</h2><label>コース <input name="course" type="text"></label><button type="button">10:00</button><button type="button" id="ok2">予約を確定する</button></div>' +
            '<script>document.querySelectorAll(".d").forEach((b)=>b.addEventListener("click",()=>{document.getElementById("picked").textContent=b.textContent+" 日を選択中";document.getElementById("go").disabled=false}));' +
            // 押してから 0.7 秒後に 2 段目へ（ジムの「コース・時間を選ぶ」が約 0.6 秒後に移るのと同じ。押した直後に撮ると 1 段目が写る）
            'document.getElementById("go").addEventListener("click",()=>{setTimeout(()=>{document.getElementById("s1").hidden=true;document.getElementById("s2").hidden=false},700)});' +
            'document.getElementById("av").addEventListener("click",()=>{fetch("/wizard-send",{method:"POST",body:"x=1"}).catch(()=>{})});' +
            'for(const id of ["ok1","ok2"])document.getElementById(id).addEventListener("click",()=>{fetch("/wizard-send",{method:"POST",body:"ok=1"}).catch(()=>{})});</script>',
        ),
      );
    }
    // shoot の押したあとの待ち用（0.2.2）: 「この内容で予約する」は POST を出し、サーバは 1 秒遅れて予約を 1 件足してから返事をする。
    // 画面は返事が来てから（ジムの await createReservation → router.push と同じ）、URL を /slow-reserve/done に変えて完了の見出しを出す。
    // 押してすぐ /slow-history を開くと、まだ予約が無いので「キャンセル」のボタンが出ない（0.2.1 の予行で起きたこと）
    if (p === '/slow-reserve' && req.method === 'POST') {
      return setTimeout(() => {
        counts.slowReserve = (counts.slowReserve || 0) + 1;
        reservations.push(`R-${String(reservations.length + 1).padStart(3, '0')}`);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"ok":true}');
      }, 1000);
    }
    if (p === '/slow-reserve') {
      return send(
        page(
          '予約の確認',
          '<h1>予約の確認</h1><p>10月20日 10:00</p><button type="button" id="ok">この内容で予約する</button>' +
            '<script>document.getElementById("ok").addEventListener("click",async()=>{await fetch("/slow-reserve",{method:"POST",body:"ok=1"});' +
            'history.pushState({},"","/slow-reserve/done");document.querySelector("main").innerHTML="<h1>予約が完了しました</h1>"})</script>',
        ),
      );
    }
    // 0.3.0 押す前の門・押したあとの保険用: 「保存する」（押すと body に印が付くだけ）・名前に「承認」が入ったリンク・
    // 名前に書き込みの語が無いのに押すと POST を出す「次へ」（counts.sneaky）・英語の「Add to cart」と「Edit address」
    if (p === '/gate-sneaky' && req.method === 'POST') {
      counts.sneaky = (counts.sneaky || 0) + 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (p === '/gate') {
      return send(
        page(
          '門',
          '<h1>門</h1><button type="button" id="save" onclick="document.body.dataset.clicked=\'save\'">保存する</button>' +
            '<a href="/about">承認管理</a> <a href="/about"><span>送信履歴</span></a>' +
            '<button type="button" id="sneaky" onclick="fetch(\'/gate-sneaky\',{method:\'POST\',body:\'x=1\'}).then(()=>{document.body.dataset.clicked=\'sneaky\'})">次へ</button>' +
            '<button type="button" onclick="document.body.dataset.clicked=\'cart\'">Add to cart</button>' +
            '<button type="button" onclick="document.body.dataset.clicked=\'address\'">Edit address</button>' +
            '<label><input type="radio" name="f"> 承認済みだけ</label><select aria-label="承認の状態"><option>すべて</option><option>承認待ち</option></select>',
        ),
      );
    }
    // 0.3.0 explore の「ボタンではない操作」用: select（combobox）・チェック・スイッチ（role=switch の button）・タブ・ボタン
    if (p === '/controls') {
      return send(
        page(
          '操作',
          '<h1>操作</h1><label>表示する月 <select><option>2025年10月</option><option>2025年11月</option></select></label>' +
            '<label><input type="checkbox"> 未承認だけ</label><button type="button" role="switch" aria-checked="false">夜勤</button>' +
            '<div role="tablist"><button type="button" role="tab" aria-selected="true">全員</button><button type="button" role="tab" aria-selected="false">自分</button></div>' +
            '<button type="button" role="radio" id="rd" aria-checked="false" value="day"></button><label for="rd">日帰り</label>' +
            '<button type="button">絞り込む</button><a href="/about">承認管理</a>',
        ),
      );
    }
    // 0.3.1 選択欄の名前: <label for> の付いた <button role="combobox">（中の文字は選んでいる値）・名前の無いもの・select（選んでいる値）。
    // Playwright の getByRole('combobox', { name }) が当たるのは label の文字だけ（中の文字・選んでいる値は名前にならない）
    if (p === '/combo') {
      return send(
        page(
          '選択欄',
          '<h1>休暇の申請</h1><label for="kind">休暇の種類</label><button type="button" role="combobox" id="kind" aria-expanded="false">年次有給休暇</button>' +
            '<button type="button" role="combobox" aria-expanded="false">特別休暇</button>' +
            '<label>表示する月 <select><option>2025年10月</option><option selected>2025年11月</option></select></label>' +
            '<nav><a href="/combo">申請</a><span aria-current="page">いまの画面</span></nav>',
        ),
      );
    }
    // 0.3.1 scrollTo: 長いページの見出しへ移る。上に固定の帯（高さ 60px）がある
    if (p === '/sections') {
      const sec = (i) => `<section style="height:900px;border-top:1px solid #ccc"><h2 id="s${i}">節 ${i}</h2><p>節 ${i} の本文</p></section>`;
      return send(page('節', `<style>body{margin:0}header{position:fixed;top:0;left:0;right:0;height:60px;background:#fff;z-index:5}</style><header>上の帯</header><div style="height:80px"></div>${[1, 2, 3, 4].map(sec).join('')}`));
    }
    // 0.3.1 既定で写さないリンク: 合鍵（/auth/ の下・token=）は隠す。ログインの画面へのリンク（/auth/login）は隠さない
    if (p === '/auth-links') {
      return send(
        page(
          '合鍵',
          '<h1>合鍵の画面</h1><a id="pair" href="/auth/demo/pair?k=x">管理画面を開く合鍵</a> <a id="tok" href="/enter?token=abc">招待のリンク</a> <a id="login" href="/auth/login">ログインの画面へ</a> <a id="plain" href="/about">このアプリについて</a>',
        ),
      );
    }
    if (p === '/slow-history') {
      counts.slowHistory = (counts.slowHistory || 0) + 1;
      const rows = reservations.map((code) => `<li>${code} <button type="button">キャンセル</button></li>`).join('');
      return send(page('予約履歴', `<h1>予約履歴</h1>${rows ? `<ul>${rows}</ul>` : '<p>予約はありません</p>'}`));
    }
    // 読み込み直しの保険用（0.2.2）: /flaky-list は 1 回目に開いたときだけ空・2 回目からボタンが出る。/flaky-never はいつも空
    if (p === '/flaky-list') {
      counts.flakyList = (counts.flakyList || 0) + 1;
      return send(page('一覧', `<h1>一覧</h1>${counts.flakyList >= 2 ? '<button type="button">キャンセル</button>' : '<p>まだありません</p>'}`));
    }
    if (p === '/flaky-never') {
      counts.flakyNever = (counts.flakyNever || 0) + 1;
      return send(page('一覧', '<h1>一覧</h1><p>まだありません</p>'));
    }
    if (/^\/items\/[a-z0-9]{16,}$/.test(p)) return send(page('おすすめの本', '<h1>おすすめの本</h1><p>ログインしなくても見られる本</p>'));
    if (!user) return redirect('/login');
    if (p === '/items') {
      return send(page('本の一覧', '<h1>本の一覧</h1><input placeholder="書名で探す"><ul><li><a href="/items/1">やさしい料理の本</a></li><li><a href="/items/2">はじめての園芸</a></li></ul>'));
    }
    if (p === '/items/1') {
      return send(page('本の詳細', '<h1>やさしい料理の本</h1><p>管理番号: BK-0001</p><button>借りる</button><button type="button" onclick="document.body.dataset.clicked=\'del\'">削除</button>'));
    }
    if (p === '/mypage') {
      return send(
        page(
          'マイページ',
          `<h1>マイページ</h1><p>${user.name} さん</p><footer id="f"></footer><script>setTimeout(()=>{const a=document.createElement('a');a.href='/staff/pair?k=${secret}';a.textContent='スタッフ画面を開くリンク';document.getElementById('f').appendChild(a);},500)</script>`,
        ),
      );
    }
    return send(page('なし', '<p>ありません</p>'), 404);
  });
  // WebSocket の接続要求（explore は routeWebSocket で閉じるので、ここに届けば 1 以上になる）
  server.on('upgrade', (req, socket) => {
    counts.ws++;
    socket.destroy();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ url: `http://127.0.0.1:${port}/`, port, counts, secret, taken, reservations, close:() => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) });
    });
  });
}

/** ひな形（scenario.example.json）を架空アプリの URL に向けたもの */
function exampleScenario(baseUrl) {
  const s = readJson(path.join(SKILL, 'templates', 'scenario.example.json'));
  s.app.baseUrl = baseUrl;
  return s;
}

module.exports = { EMPTY_TOOLS, ROOT, SKILL, SCRIPTS, FIXTURES, LIB_URL, PW_ROOT, PW_SKIP, tmpDir, studioWithPw, run, runAsync, writeScenario, readJson, startTestApp, exampleScenario };
