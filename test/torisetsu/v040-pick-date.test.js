#!/usr/bin/env node
/**
 * 1.35 T9 の続き: 操作して見せる（app.operate）の切り替えの対象を、日付を台本に書かずに選ぶ。
 *   T9 で受講生側の Claude は、休日のカレンダーのボタン名「2026年12月21日（月） お休み。押すと営業の日にします」を
 *   台本に直接書いた。日が過ぎる・月が変わるとボタンが無くなり、作り直したときに止まる。
 *   - clickFirst の "afterToday": true: 名前の日付が今日（日本時間）より後のものだけから、条件に合う最初の 1 つを選ぶ
 *     （年が無ければ今日にいちばん近い年。今日と、日付の読めない名前は選ばない）
 *   - 選んだボタンの実際の名前を控え帳（work/created.json）に書き、戻すときと読み直しの確かめはその名前と toggle.key で行う
 *   - 条件に合うものが今日までの日だけなら、押す前に止めて「次の月」へ進めるか条件を直すよう出す
 *   - validate は、押す対象の名前・nameMatches・allowConfirm の日付の直書きに「注意:」を出す
 * 公開アプリには繋がない。127.0.0.1 に模擬アプリ（日は今日から数えて作る休日のカレンダー）を立てて確かめる
 * 実行: TORISETSU_PW_ROOT=<playwright と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/v040-pick-date.test.js
 * 直す前の道具で落ちることの確かめ: TORISETSU_BEFORE_SCRIPTS=<直す前の scripts の写し> を付けて同じテストを動かす
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SCRIPTS, SKILL, FIXTURES, PW_SKIP, tmpDir, studioWithPw, writeScenario, exampleScenario, runAsync } = require('./helpers.js');

const BEFORE = process.env.TORISETSU_BEFORE_SCRIPTS || '';
const mod = (name) => import(pathToFileURL(path.join(BEFORE || SCRIPTS, name)).href);
/** 道具を起動する（BEFORE があれば直す前の写しの道具） */
const tool = (name, args, opts = {}) => runAsync(name, args, { timeout: 180000, ...opts, ...(BEFORE ? { scriptsDir: BEFORE } : {}) });

const voice = { character: 'テスト太郎', style: 'ノーマル' };
const WEEK = '日月火水木金土';
const DAY_MS = 86400000;
const JST_MS = 9 * 3600000;

/** 今日（日本時間）から n 日あとの日。{ ymd, label: 「M月D日（曜）」 } */
function dayFromToday(n) {
  const t = new Date(Date.now() + JST_MS);
  const base = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) + n * DAY_MS;
  const d = new Date(base);
  const ymd = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  return { ymd, label: `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WEEK[d.getUTCDay()]}）` };
}

/**
 * 休日を切り替えて戻す台本。押す対象は日付を書かず、選び方（nameMatches と afterToday）で書く
 * @param {string} baseUrl @param {{ afterToday?: boolean }} [o]
 */
function pickScenario(baseUrl, o = {}) {
  const s = exampleScenario(baseUrl);
  s.app.press = 'main';
  s.app.allowConfirm = [{ has: '押すと営業の日にします' }];
  delete s.app.allowNamed;
  s.app.operate = { shared: false, pointOnly: [] };
  s.roles = { staff: { viewport: 'desktop', state: false, login: [{ do: 'goto', path: '/holidays' }] } };
  s.forbid = { buttons: ['削除'] };
  s.hide = [];
  s.cuts = [{ slug: '01-holidays', role: 'staff', title: '休日の設定', steps: [{ do: 'goto', path: '/holidays' }] }];
  s.guide = { title: 't', chapters: [{ title: 'c', cuts: ['01-holidays'] }] };
  delete s.video;
  const press = { say: 'お休みの日を押すと、その日を臨時の営業日に切り替えられます。', do: 'clickFirst', target: { role: 'button' }, nameMatches: '押すと営業の日にします' };
  if (o.afterToday !== false) press.afterToday = true;
  s.videos = [{
    id: 'demo', chapter: 1, title: '休日の切り替え', role: 'staff', maxSec: 60, voice,
    steps: [
      { sleep: 0.3, do: 'goto', path: '/holidays' },
      press,
      { say: 'その日が営業の日に切り替わります。', do: 'waitText', text: '臨時営業' },
    ],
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
  fs.writeFileSync(path.join(work, 'demo.narration.json'), JSON.stringify({ voice: { engine: 'voicevox', ...voice, styleId: 101 }, lines, totalSec: 8 }));
  fs.mkdirSync(path.join(studio, 'state'), { recursive: true });
  fs.writeFileSync(path.join(studio, 'state', 'session.json'), '{}');
  return work;
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * 模擬アプリ: 休日のカレンダー。日のボタンの名前は日付入り（年なし）で、押すと名前が変わる。日は今日から数えて作る
 * （過ぎた日を先頭に置く。今日もお休み）
 * @param {{ futureClosed?: boolean, stuck?: boolean, dupe?: boolean }} [o] futureClosed: false なら今日より後のお休みの日を作らない。
 *   dupe: 3 日後の日のボタンを、同じ名前でもう 1 つ並べる（週と月の表示が同じ画面にあるアプリなど）
 */
function startCalendarApp(o = {}) {
  const futureClosed = o.futureClosed !== false;
  const spec = [[-3, true, 0], [-1, false, 0], [0, true, 0], [2, false, 1], [3, futureClosed, 0], [5, futureClosed, 0], ...(o.dupe ? [[3, futureClosed, 0]] : [])];
  const st = { days: spec.map(([n, closed, count]) => ({ ...dayFromToday(n), closed, count })), stuck: !!o.stuck, toggles: 0 };
  const log = [];
  const name = (d) => `${d.label}　${d.closed ? 'お休み（臨時休）' : '営業'}${d.count ? `　予約${d.count}件` : ''}。押すと${d.closed ? '営業の日' : 'お休み'}にします`;
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (req.method !== 'GET') log.push(`${req.method} ${u.pathname}${body ? ` ${body}` : ''}`);
      if (req.method === 'GET' && u.pathname === '/holidays') {
        const cells = st.days.map((d) => `<li><button type="button" data-day="${d.ymd}" aria-label="${esc(name(d))}">${Number(d.ymd.slice(8))}${d.closed ? ' 臨時休' : ' 臨時営業'}</button></li>`).join('');
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return res.end(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>休日の設定</title></head><body><main><h1>休日の設定</h1><p>日にちを押すと、営業の日とお休みが切り替わります。</p><ul>${cells}</ul>` +
          '<script>document.querySelectorAll("[data-day]").forEach((b)=>{b.onclick=async()=>{await fetch("/api/toggle",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({date:b.dataset.day})});location.reload();};});</script></main></body></html>');
      }
      if (req.method === 'POST' && u.pathname === '/api/toggle') {
        const d = st.days.find((x) => x.ymd === JSON.parse(body).date);
        res.writeHead(d ? 200 : 404, { 'content-type': 'application/json' });
        if (!d) return res.end('{"ok":false}');
        st.toggles++;
        if (!(st.stuck && st.toggles >= 2)) d.closed = !d.closed;
        return res.end('{"ok":true}');
      }
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('nf');
    });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${srv.address().port}/`, st, log, names: () => st.days.map(name), name, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) }));
  });
}

// ---------------------------------------------------------------- 名前の日付（ブラウザを開かない）

test('nameDateOf・nameIsAfterToday: 年が無ければ今日にいちばん近い年・今日は含まない・年つきはその年・読めなければ選ばない', async () => {
  const lib = await mod('lib.mjs');
  const now = new Date('2026-12-09T03:00:00Z'); // 日本時間 12月9日 12時
  assert.strictEqual(lib.nameDateOf('12月1日（火）　お休み（臨時休）。押すと営業の日にします', now), '2026-12-01', '同じ月の過ぎた日は今年（来年にしない）');
  assert.strictEqual(lib.nameIsAfterToday('12月1日（火） お休み', now), false);
  assert.strictEqual(lib.nameIsAfterToday('12月9日（水） お休み', now), false, '今日は選ばない');
  assert.strictEqual(lib.nameIsAfterToday('12月10日（木） お休み', now), true);
  assert.strictEqual(lib.nameDateOf('1月5日（火）', now), '2027-01-05', '12 月から見た 1 月は来年');
  assert.strictEqual(lib.nameDateOf('11月20日', now), '2026-11-20');
  assert.strictEqual(lib.nameDateOf('2026年12月21日（月） お休み。押すと営業の日にします', now), '2026-12-21');
  assert.strictEqual(lib.nameIsAfterToday('2025年12月21日（日） お休み', now), false, '年つきはその年');
  assert.strictEqual(lib.nameIsAfterToday('12/31 お休み', now), true);
  assert.strictEqual(lib.nameDateOf('お休み。押すと営業の日にします', now), null);
  assert.strictEqual(lib.nameIsAfterToday('お休み。押すと営業の日にします', now), false, '日付の読めない名前は選ばない');
  assert.strictEqual(lib.nameDateOf('2月30日', now), null, '無い日は読めない');
  // 年の変わり目: 日本時間 12月31日 の 23 時（UTC では 14 時）から見た「1月1日」は来年・明日
  assert.strictEqual(lib.nameIsAfterToday('1月1日（金）', new Date('2026-12-31T14:00:00Z')), true);
  assert.strictEqual(lib.nameIsAfterToday('12月31日（木）', new Date('2026-12-31T14:00:00Z')), false);
});

// ---------------------------------------------------------------- validate（ブラウザを開かない）

test('validate: clickFirst の afterToday は true だけ・日付を書かない台本は通る（注意も無い）', async () => {
  const lib = await mod('lib.mjs');
  const opts = { hosts: ['127.0.0.1'] };
  const msg = (s) => lib.validateScenario(s, opts).map((e) => `${e.where} ${e.key}: ${e.message}`).join('\n');
  const good = pickScenario('http://127.0.0.1:3000/');
  assert.deepStrictEqual(lib.validateScenario(good, opts), [], msg(good));
  assert.deepStrictEqual(lib.dateLiteralWarnings(good), [], '日付を書いていないので注意も無い（toggle.key の \\d+月\\d+日 には当てない）');
  const bad = structuredClone(good);
  bad.videos[0].steps[1].afterToday = 'yes';
  assert.match(msg(bad), /afterToday: 書くときは true だけです/);
});

test('validate の注意: 押す対象の名前・nameMatches・allowConfirm に日付が直接書いてあれば「注意:」（_note・say・path には当てない）', async () => {
  const lib = await mod('lib.mjs');
  // T9 で出た形: ボタン名を日付ごと書き、押してよいボタンにも同じ名前
  const t9 = pickScenario('http://127.0.0.1:3000/', { afterToday: false });
  const t9Name = '2026年12月21日（月） お休み。押すと営業の日にします';
  t9.app.allowConfirm = [t9Name];
  t9.videos[0].steps[1] = { say: '12月21日を押すと、臨時の営業日になります。', do: 'click', target: { role: 'button', name: t9Name }, _note: '12月21日を押す' };
  const w = lib.dateLiteralWarnings(t9);
  assert.deepStrictEqual(w.map((x) => x.where), ['app.allowConfirm[0]', 'videos[demo].steps[1]'], JSON.stringify(w));
  assert.match(w[1].message, /押す対象「2026年12月21日（月） お休み。押すと営業の日にします」に日付（2026年12月21日）が直接書いてあります/);
  assert.match(w[1].message, /"afterToday": true/);
  assert.match(w[1].message, /日付は台本に書かず、選び方で書いてください/);
  // ほかの書き方: 12/21・nameMatches・has・matches・カットの押す手順・戻す手順
  const other = pickScenario('http://127.0.0.1:3000/');
  other.app.allowConfirm = [{ has: '12/21 お休み' }, { matches: '^12月21日' }];
  other.videos[0].steps[1].nameMatches = '^12月21日';
  other.cuts[0].steps.push({ do: 'clickFirst', target: { role: 'button', hasText: '12月21日' } });
  other.videos[0].cleanup[0].steps = [{ do: 'click', target: { role: 'button', name: '1/2 次の月' } }];
  assert.deepStrictEqual(lib.dateLiteralWarnings(other).map((x) => x.where), ['app.allowConfirm[0]', 'app.allowConfirm[1]', 'cuts[01-holidays].steps[1]', 'videos[demo].steps[1]', 'videos[demo].cleanup[0].steps[0]']);
  // 差し込み {{today+N:D}} と正規表現の \d には当てない・テストのひな形と gym の台本にも出ない
  const tok = pickScenario('http://127.0.0.1:3000/');
  tok.videos[0].steps[1].nameMatches = '^{{today+2:D}}日|^\\d{1,2}月\\d{1,2}日';
  assert.deepStrictEqual(lib.dateLiteralWarnings(tok), []);
  const example = JSON.parse(fs.readFileSync(path.join(SKILL, 'templates', 'scenario.example.json'), 'utf8'));
  assert.deepStrictEqual(lib.dateLiteralWarnings(example), [], 'ひな形の _note の日付には当てない');
  const gym = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'gym.scenario.json'), 'utf8'));
  assert.deepStrictEqual(lib.dateLiteralWarnings(gym), []);
  // lib.mjs validate（CLI）も「注意:」で出す（終了コード 0）
  const dir = tmpDir('v040-date-cli');
  writeScenario(dir, t9);
  const v = await tool('lib.mjs', ['validate', '--studio', dir]);
  assert.strictEqual(v.status, 0, v.out);
  assert.match(v.out, /注意: videos\[demo\]\.steps\[1\]: 押す対象「2026年12月21日（月） お休み。押すと営業の日にします」に日付（2026年12月21日）が直接書いてあります/);
});

test('文書: SKILL.md と scenario.md に「日付を台本に直接書かない。選び方で書く」・9 章の例は日付を書かない・afterToday の説明', () => {
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /日付を台本に直接書かない。選び方で書く/);
  assert.match(skill, /"afterToday": true/);
  const lines = skill.split('\n');
  assert.ok(lines.length <= 180, `${lines.length} 行`);
  for (const [i, l] of lines.entries()) assert.ok([...l].length <= 350, `${i + 1} 行目`);
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  assert.match(doc, /\| `afterToday` \| `true` なら、名前の日付/);
  const op = doc.slice(doc.indexOf('### 操作して見せる'), doc.indexOf('## 10.'));
  assert.match(op, /日付は台本に直接書かない。選び方で書く/);
  assert.match(op, /今日より後で条件に合う最初の 1 つ/);
  assert.match(op, /「次の月」/);
  // 9 章の JSON の例（```json の中）に、日付の直書きが無い
  const blocks = [...op.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocks.length >= 2);
  for (const b of blocks) assert.doesNotMatch(b, /"(?:name|nameMatches|has|matches)":\s*"[^"]*\d{1,2}月\d{1,2}日/, b);
});

// ---------------------------------------------------------------- 実ブラウザの録画（127.0.0.1 の模擬アプリ）

test('record afterToday: 今日より後で条件に合う最初の日（3 日後）だけを押し、同じ日を押し直して戻す（過ぎた日・今日は押さない）', { skip: PW_SKIP }, async () => {
  const app = await startCalendarApp();
  try {
    const studio = studioWithPw('pick-ok');
    const work = prepareStudio(studio, pickScenario(app.url));
    const before = app.names();
    const pick = app.st.days[4];
    const pickedName = app.name(pick).replace(/\s+/g, ' ');
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 0, r.out);
    assert.deepStrictEqual(app.log, [`POST /api/toggle {"date":"${pick.ymd}"}`, `POST /api/toggle {"date":"${pick.ymd}"}`], `押したのも戻したのも 3 日後だけ: ${app.log.join(' / ')}`);
    assert.deepStrictEqual(app.names(), before, '休日の一覧が元どおり');
    assert.ok(r.out.includes(`控え帳（work/created.json）に「休日の切り替え」を書いてから押します（押すボタン「${pickedName}」。今日より後で条件に合う最初の 1 つを選びました）`), r.out);
    assert.ok(r.out.includes(`戻しました: 「休日の切り替え」を元の値「${pickedName}」に戻しました`), r.out);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '控え帳は空');
  } finally {
    await app.close();
  }
});

test('record afterToday: 押し直しても戻らないとき、控え帳に選んだボタンの実際の名前と日付の部分が残る → 次の回の最初にその名前で戻す', { skip: PW_SKIP }, async () => {
  const app = await startCalendarApp({ stuck: true });
  try {
    const studio = studioWithPw('pick-stuck');
    const work = prepareStudio(studio, pickScenario(app.url));
    const before = app.names();
    const pick = app.st.days[4];
    const pickedName = app.name(pick).replace(/\s+/g, ' ');
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    const ledger = JSON.parse(fs.readFileSync(path.join(work, 'created.json'), 'utf8'));
    assert.strictEqual(ledger.entries.length, 1, r.out);
    assert.strictEqual(ledger.entries[0].pressed, pickedName, '選んだボタンの実際の名前');
    assert.strictEqual(ledger.entries[0].before, pickedName, '押す前の名前（戻ったかの読み直しに使う）');
    assert.strictEqual(ledger.entries[0].toggleKey, pick.label, '名前の変わらない部分（日付）');
    assert.strictEqual(app.log.length, 2, app.log.join(' / '));
    // 次の回: 最初に、控えの実際の名前と日付で戻す（今日より後の別の日を選び直さない）
    app.st.stuck = false;
    app.st.toggles = 0;
    const mark = app.log.length;
    const again = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(again.status, 0, again.out);
    assert.strictEqual(app.log[mark], `POST /api/toggle {"date":"${pick.ymd}"}`, '次の回の最初の書き込みは前の回の戻し');
    assert.deepStrictEqual(app.names(), before);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')));
  } finally {
    await app.close();
  }
});

test('record afterToday: 条件に合うのが今日までの日だけなら、押す前に止めて「次の月」へ進めるか条件を直すよう出す（控え帳も書かない）', { skip: PW_SKIP }, async () => {
  const app = await startCalendarApp({ futureClosed: false });
  try {
    const studio = studioWithPw('pick-none');
    const work = prepareStudio(studio, pickScenario(app.url));
    const before = app.names();
    const t = dayFromToday(0).label.replace(/（.）$/, '');
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.ok(r.out.includes(`条件（nameMatches 押すと営業の日にします）に合うものは、今日（${t}）までの日か、日付の読めない名前だけです`), r.out);
    assert.match(r.out, /今日より後の日が無いので、押す前に止めました（データは変えていません/);
    assert.match(r.out, /「次の月」へ進むボタンを押す手順を足すか/);
    assert.match(r.out, /nameMatches の条件を直してください/);
    assert.deepStrictEqual(app.log, [], '何も押していない');
    assert.deepStrictEqual(app.names(), before);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '押す前に止めたので控えも書かない');
  } finally {
    await app.close();
  }
});

test('record afterToday: 選んだボタンと同じ名前のものが画面に 2 つあれば、どれを押したか分からないので押す前に止める（控え帳も書かない）', { skip: PW_SKIP }, async () => {
  const app = await startCalendarApp({ dupe: true });
  try {
    const studio = studioWithPw('pick-dupe');
    const work = prepareStudio(studio, pickScenario(app.url));
    const before = app.names();
    const pickedName = app.name(app.st.days[4]).replace(/\s+/g, ' ');
    const r = await tool('record.mjs', ['--studio', studio]);
    assert.strictEqual(r.status, 3, r.out);
    assert.ok(r.out.includes(`選んだ「${pickedName}」と同じ名前の button が画面に 2 件あります。どれを押したか分からなくなるので、押す前に止めました`), r.out);
    assert.deepStrictEqual(app.log, [], '何も押していない');
    assert.deepStrictEqual(app.names(), before);
    assert.ok(!fs.existsSync(path.join(work, 'created.json')), '押す前に止めたので控えも書かない');
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------- 版（1.35.0 で上げた。旧=torisetsu 0.3.9・プラグイン 1.34.0）

test('版: VERSION は 0.4.0・SKILL.md の版の確認も 0.4.0（「0.3.9 より前なら」は残っていない）・プラグインの版は plugin.json・marketplace の 2 か所・変更履歴の一番上の見出しでそろっている', () => {
  assert.strictEqual(fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim(), '0.4.0');
  const skill = fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8');
  assert.match(skill, /スキルの版が 0\.4\.0 より前なら/);
  assert.doesNotMatch(skill, /0\.3\.9 より前なら/);
  // プラグインの版は文字で固定しない（torisetsu に関係の無い次の版上げで、このテストが赤くならないように）。そろっているかだけを見る
  const plugin = path.resolve(SKILL, '..', '..');
  const v = JSON.parse(fs.readFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), 'utf8')).version;
  assert.match(v, /^\d+\.\d+\.\d+$/);
  const market = JSON.parse(fs.readFileSync(path.resolve(plugin, '..', '..', '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.strictEqual(market.version, v, 'marketplace の版');
  assert.deepStrictEqual(market.plugins.filter((p) => p.name === 'school-starter').map((p) => p.version), [v], 'marketplace の school-starter の版');
  const log = fs.readFileSync(path.join(plugin, 'references', 'plugin-changelog.md'), 'utf8');
  const top = /^## v(\S+) — \d{4}-\d{2}-\d{2}$/m.exec(log);
  assert.ok(top, '変更履歴に版の見出しがある');
  assert.strictEqual(top[1], v, '変更履歴の一番上の見出し');
});
