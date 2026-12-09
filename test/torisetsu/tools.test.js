#!/usr/bin/env node
/**
 * torisetsu の SKILL.md・references・templates と、スキル一式の決まりごと（T-S4 の完了条件）
 *
 * ブラウザも声のアプリも使わない（常に動く）。受講生の環境のルール（hooks・deny）に当たる書き方が
 * スキルの文書に無いことと、SKILL.md が Claude に守らせる決まりが書かれていることを確かめる。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, SKILL, SCRIPTS } = require('./helpers.js');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}
const SKILL_MD = path.join(SKILL, 'SKILL.md');
const skill = fs.readFileSync(SKILL_MD, 'utf8');
const docs = [SKILL_MD, ...walk(path.join(SKILL, 'references')), ...walk(path.join(SKILL, 'templates'))];
const rel = (f) => path.relative(SKILL, f);
const tools = fs.readdirSync(SCRIPTS).filter((f) => f.endsWith('.mjs') && f !== 'lib.mjs').map((f) => f.replace(/\.mjs$/, ''));
/** 見出し（## …）から次の ## までの本文 */
function section(title) {
  const i = skill.indexOf(`\n## ${title}`);
  assert.ok(i >= 0, `見出し「## ${title}」がありません`);
  const j = skill.indexOf('\n## ', i + 4);
  return skill.slice(i, j < 0 ? undefined : j);
}

test('frontmatter: name は torisetsu・description に 4 つの言い回しがある', () => {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(skill);
  assert.ok(m, 'frontmatter がありません');
  assert.match(m[1], /^name: torisetsu$/m);
  const desc = /^description: (.+)$/m.exec(m[1]);
  assert.ok(desc, 'description がありません');
  for (const w of ['取扱説明書', '動作確認ガイド', '操作マニュアル', '操作説明の動画']) assert.ok(desc[1].includes(w), `description に「${w}」がありません`);
});

test('最初に宣言すること: 質問は最初の 1 回だけ・提案しないもの・道具を書かない・画像と動画を Read しない・node -e・.env・本名（0.3.1: 1 行 1 コマンドの決まりは外した）', () => {
  const s = section('最初に宣言すること');
  assert.match(s, /質問は最初の 1 回だけ/);
  assert.match(s, /feature-dev・Plan Mode・実装計画のファイル・DESIGN\.md・Codex のレビューを提案しない/);
  assert.match(s, /道具のスクリプトを書き直さない・新しいスクリプト（\.mjs・\.js・\.ts）を作らない/);
  assert.match(s, /画像を加工するライブラリを入れない/);
  assert.match(s, /撮った画像・動画を Read で見返さない/);
  assert.doesNotMatch(s, /コマンドは 1 行に 1 つ/);
  assert.match(s, /node に -e を付けてコードを渡す打ち方はしない/);
  assert.match(s, /curl・wget・brew install・winget は使わない/);
  assert.match(s, /`\.env` で始まるファイルは作らず、読まない/);
  assert.match(s, /本名・本物のメールアドレス・電話番号は入力しない/);
  assert.match(s, /Netlify や Vercel のコマンド（CLI）も使わない/);
  // AskUserQuestion の語は SKILL.md 全体で 1 か所（最初の質問）だけ
  assert.strictEqual((skill.match(/AskUserQuestion/g) || []).length, 1);
  assert.match(section('依頼文の読み方と、最初の質問（1 回だけ）'), /AskUserQuestion/);
  // chromium などの許可は質問にしない
  assert.match(skill, /許可を求められたら許可してください/);
});

test('道具が NG（終了コード 1〜5）で終わったとき: 原因 1 行＋次に打つコマンド 1 行を報告して終わる・質問しない・打ち直さない', () => {
  const s = section('道具が NG で終わったとき');
  assert.match(s, /終了コード 1〜5/);
  assert.match(s, /原因 1 行/);
  assert.match(s, /次に打つコマンド 1 行/);
  assert.match(s, /報告して終わる/);
  assert.match(s, /質問しない/);
  assert.match(s, /同じ道具を自分で打ち直さない/);
  assert.match(s, /使う人が依頼文を送り直す/);
  // 数え方 3 つ（T-S6 と同じ語）
  assert.match(s, /① 質問の回数/);
  assert.match(s, /② 使う人が依頼文を送り直した回数（再実行）/);
  assert.match(s, /③ 道具が NG（終了コード 1〜5）で終わった回数/);
});

test('state/ の節: 秘密・共有 PC では使わない・24 時間・公開するのは output/ だけ（state/ work/ single/ は上げない）', () => {
  const s = section('ログイン済みの状態（state/）と公開するもの');
  assert.match(s, /秘密/);
  assert.match(s, /共有 PC では使わない/);
  assert.match(s, /24 時間/);
  assert.match(s, /公開（Netlify）するのは `output\/` だけ/);
  assert.match(s, /`state\/` `work\/` `single\/` は上げない/);
  // 消すのは rm でなく Finder／エクスプローラー（受講生の rm -rf は確認で止まる）
  assert.match(s, /Finder／エクスプローラー/);
});

test('state/ の中身は開かない（session.json を Read・cat・grep しない）と、state の節と Gotchas の両方に書いてある', () => {
  assert.match(section('ログイン済みの状態（state/）と公開するもの'), /Read・cat・grep・type などで開かない/);
  assert.match(section('Gotchas'), /`state\/session\.json` を Read・cat・grep で開く → ✅ 開かない/);
});

test('送り直しの決まり: 台本があれば食い違うカットだけ直す・shoot が NG なら build を打たない・全部撮りは毎回ログインし直す', () => {
  const s1 = section('流れ（短い依頼で最後まで）');
  assert.match(s1, /全部を書き直さない/);
  assert.match(s1, /食い違っているカット/);
  assert.match(s1, /shoot が NG で終わったら build を打たない/);
  assert.match(section('Gotchas'), /shoot が NG で止まったのに build を打つ → ✅ 打たない/);
  assert.match(section('ログイン済みの状態（state\/）と公開するもの'), /どの役も毎回新しくログインする/);
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const ch3 = doc.slice(doc.indexOf('## 3.'), doc.indexOf('## 4.'));
  assert.match(ch3, /どの役も毎回新しくログインする/);
  assert.doesNotMatch(ch3, /次からはログインを飛ばす/);
});

test('道具の置き場の package.json の中身は 4 つのキー（name・version・private・type）・npm init は使わない（0.3.0）', () => {
  const s = section('道具と作業フォルダ');
  const m = s.match(/`(\{ "name": "torisetsu-tools"[^`]*\})`/);
  assert.ok(m, 'package.json の 1 行がありません');
  assert.deepStrictEqual(JSON.parse(m[1]), { name: 'torisetsu-tools', version: '1.0.0', private: true, type: 'module' });
  assert.match(s, /npm init は使わない/);
  assert.match(s, /作業フォルダは、いま開いているフォルダの下の `torisetsu\/`/);
  assert.match(s, /前の版の作業フォルダ（guide-studio）を開いているときは、そのフォルダをそのまま使う/);
  assert.match(s, /道具の置き場/);
});

test('台本を書くとき画面の作りを推測しない: SKILL.md と scenario.md の 5 章（main が無いアプリは body・role と文字で探す・controls の role）', () => {
  assert.match(skill, /画面の作りは推測しない/);
  assert.match(section('流れ（短い依頼で最後まで）'), /探索に出た役割（`role`）と見えている文字でそのまま書く/);
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  const ch5 = doc.slice(doc.indexOf('## 5.'), doc.indexOf('## 6.'));
  assert.match(ch5, /推測で書かない/);
  assert.match(ch5, /`<main>` が無いアプリがある/);
  assert.match(ch5, /\{ "css": "body" \}/);
  assert.match(ch5, /役割（`role`）と画面に見えている文字/);
  assert.match(ch5, /探索の `controls`（ボタンではない操作）に出た名前は、その `role` で書く/);
  assert.ok(!/"css": "main/.test(ch5), '5 章の例に css main が残っている');
  const ch3 = doc.slice(doc.indexOf('## 3.'), doc.indexOf('## 4.'));
  assert.match(ch3, /ログインしない役/);
  assert.match(ch3, /"state": false/);
});

test('流れ: STEP 0〜6・動画は VOICEVOX で無い声に落とさない・利用規約の 1 行・章の 1 枚目から・埋め込みは build をもう一度と容量の表・報告の項目（0.3.0）', () => {
  const s = section('流れ（短い依頼で最後まで）');
  for (const h of ['STEP 0 点検', '最初の質問', 'STEP 1 探索', 'STEP 2 台本', 'STEP 3 撮影とページ', 'STEP 4 動画', 'STEP 5 埋め込み', 'STEP 6 報告']) assert.ok(s.includes(`**${h}`), `「${h}」がありません`);
  assert.match(s, /説明の順に章とカットを並べる/);
  assert.match(s, /動画はその章の 1 枚目の画面から始める/);
  // 0.3.2: 旧=「ログインのある役は、その役の login の最初の画面（ふつうはトップ）から始めてログインを見せる」。
  // login の最初の画面はふつうログインの画面で、章の 1 枚目（トップ）と食い違った。決まりを章の 1 枚目の goto にそろえる
  assert.match(s, /動画の最初の `goto` は、その章の 1 枚目のカットの最初の `goto` と同じ path にする/);
  assert.match(s, /ログインの要る役でも、章がログインの前の画面から始まるなら、その画面から始めてログインの操作も動画に入れる/);
  assert.doesNotMatch(s, /`login` の最初の画面（ふつうはトップ）から始めて/);
  assert.match(s, /VOICEVOX/);
  assert.match(s, /無い声には落とさない/);
  assert.match(s, /利用規約の 1 行を使う人に見せる/);
  assert.match(s, /`node "<torisetsu>\/scripts\/build\.mjs"` をもう一度打つ/); // 0.3.7: パスは引用符つき
  assert.match(s, /容量の表をそのまま見せ/);
  assert.match(s, /作ったデータ: shoot・record が出した `確定を押しました: …` の行をそのまま/);
  assert.match(s, /見つからなかったもの/);
  assert.match(s, /公開するのは `output` フォルダだけ/);
  assert.doesNotMatch(skill, /作った予約/, '報告の項目は「作ったデータ」');
});

test('最初の質問（0.3.1）: 書かれていないものだけ・4 つまで・テスト用か押すか（3 択＋本番）／誰向け／スマホかパソコンか／連絡先／声・「質問しないで」の既定・声は VOICEVOX だけ', () => {
  const s = section('依頼文の読み方と、最初の質問（1 回だけ）');
  assert.match(s, /torisetsu で、このアプリ（URL）の動作確認ガイドを動画つきで作ってください。（説明）/);
  assert.match(s, /最初に 1 回だけ、まとめて/);
  assert.match(s, /書かれていることは聞かない/);
  for (const w of ['テスト・デモ用か・押すか', '誰向けか（どの役）', 'スマホかパソコンか', '④ 連絡先', '声（動画つきのとき）']) assert.ok(s.includes(w), w);
  for (const w of ['はい・押さない（枠と説明だけ）', 'はい・テスト用のデータを作る（中心の流れだけ。画像と動画で 1 件ずつ）', 'はい・テスト環境なので保存・追加なども押す', 'いいえ（本番のアプリ）']) assert.ok(s.includes(w), w);
  assert.match(s, /問いは 4 つまで。5 つとも要るときは、②と③を 1 つの問いにまとめる/);
  assert.doesNotMatch(s, /データを作ってよいか/);
  assert.match(s, /「質問しないで」のときの既定/);
  assert.match(s, /声は VOICEVOX だけ。パソコンに入っている読み上げの声・edge-tts・ElevenLabs・OpenAI などは使わない/);
  const desc = /^description: (.+)$/m.exec(skill)[1];
  assert.match(desc, /torisetsu で、このアプリ（URL）の動作確認ガイドを動画つきで作ってください/);
});

test('押す・押さない（0.3.1）: 既定は画面を移るだけ・書き換えのボタンは枠と文で説明・①の答えで app.press（none・main・all）・削除などは名前を言われたときだけ allowNamed', () => {
  const s = section('押す・押さない');
  assert.match(s, /既定で押すもの/);
  assert.match(s, /既定で押さないもの/);
  assert.match(s, /「〈何をしたいとき〉は、この〈部品〉から〈できること〉」と説明する/);
  assert.match(s, /①の答えで `app\.press` に書く/);
  for (const w of ['"none"', '"main"', '"all"']) assert.ok(s.includes(w), w);
  assert.match(s, /`app\.allowConfirm`/);
  assert.match(s, /押すカットは台本に 1 つだけ/);
  assert.match(s, /削除・退会・解約・決済・購入の入ったボタンは `"all"` でも押さない/);
  assert.match(s, /依頼文がそのボタンの名前をそのまま書いて押してよいと言ったときだけ、その名前を `app\.allowNamed` に書く/);
  // 依頼文に書かれていれば聞かない（言い回しと答えの対応）
  const q = section('依頼文の読み方と、最初の質問（1 回だけ）');
  assert.match(q, /「1 件作ってよい」「テスト用のデータを作ってよい」→ 中心の流れだけ/);
  assert.match(q, /「テスト環境なので操作してよい」「保存なども押してよい」→ 保存なども押す/);
  assert.match(section('Gotchas'), /`app\.allowConfirm` を足して打ち直す → ✅ 足さない/);
  const doc = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  assert.match(doc, /### 押してよいボタン（`app\.allowConfirm`・0\.3\.0）/);
  assert.doesNotMatch(doc, /中心の流れの確定（1 回の撮影で 1 回だけ押す）/);
  for (const w of ['`app.press`', '`app.allowNamed`', '`"none"`', '`"main"`（書かなければこれ）', '`"all"`']) assert.ok(doc.includes(w), `scenario.md に ${w}`);
});

test('練習用の一覧（0.3.0）: Claude は黙って足さない・依頼主に「このURLはテスト・デモ用ですか」・作業フォルダの practice-hosts.json・本番の実データのアプリには使わない', () => {
  const s = section('本物のお客さんの情報があるアプリで使うときの注意');
  assert.match(s, /本物のお客さんの実データがあるアプリのためのものではない/);
  assert.match(s, /Claude は黙ってホストを足さない/);
  assert.match(s, /「このURLはテスト・デモ用ですか」/);
  assert.match(s, /作業フォルダの `practice-hosts\.json`/);
  assert.match(s, /報告にその答えを 1 行で書く/);
  assert.match(s, /スキルの `<torisetsu>\/references\/practice-hosts\.json`（書き換えない）/);
  assert.match(section('Gotchas'), /一覧に無い URL なので、練習用の一覧にホストを足して進める → ✅/);
});

test('SKILL.md の大きさ（0.3.0）: 180 行以下・1 行 350 文字以下・予行の数字を書かない・よくある画面の型は patterns.md へ', () => {
  const lines = skill.split('\n');
  assert.ok(lines.length <= 180, `${lines.length} 行`);
  for (const [i, l] of lines.entries()) assert.ok([...l].length <= 350, `${i + 1} 行目が ${[...l].length} 文字`);
  assert.doesNotMatch(skill, /予行|実測/);
  for (const w of ['nameGte', '見本 太郎', 'FOCUS 60', '来店済み', 'この内容で予約する']) assert.ok(!skill.includes(w), `SKILL.md に「${w}」`);
  assert.match(skill, /よくある画面の型が探索の結果にあるときだけ `<torisetsu>\/references\/patterns\.md` を読む/);
  const pat = fs.readFileSync(path.join(SKILL, 'references', 'patterns.md'), 'utf8');
  assert.match(pat, /^# よくある画面の型（例）/);
  for (const w of ['nameGte', '見本 太郎', 'キャンセル', 'hrefFrom', 'allowConfirm']) assert.ok(pat.includes(w), `patterns.md に「${w}」が無い`);
});

test('道具の呼び出しはすべて node "<torisetsu>/scripts/<name>.mjs" の形（0.3.7 から引用符つき）・6 本がそろう・<torisetsu> は check.mjs の印字', () => {
  const calls = skill.match(/[^\s`"]*scripts\/[a-z]+\.mjs/g) || [];
  assert.ok(calls.length >= 8, `呼び出しが少なすぎます: ${calls.length}`);
  for (const c of calls) assert.strictEqual(c, c.replace(/^.*?(scripts\/)/, '<torisetsu>/$1'), `「${c}」が <torisetsu>/scripts/ の形ではありません`);
  for (const line of skill.split('\n').filter((l) => /scripts\/[a-z]+\.mjs/.test(l) && /(^|`)node /.test(l))) {
    assert.match(line, /node "<torisetsu>\/scripts\/[a-z]+\.mjs"/, line);
    assert.doesNotMatch(line, /node <torisetsu>\//, `${line}: 引用符の無い呼び出し`);
    // 道具を呼ぶ行には <torisetsu> 以外のプレースホルダを置かない
    const ph = (line.match(/<[^>\s]+>/g) || []).filter((p) => p !== '<torisetsu>');
    assert.deepStrictEqual(ph, [], `${line}: <torisetsu> 以外のプレースホルダ`);
  }
  for (const t of tools) assert.ok(skill.includes(`node "<torisetsu>/scripts/${t}.mjs"`), `${t}.mjs が SKILL.md にありません`);
  assert.ok(!skill.includes('CLAUDE_PLUGIN_ROOT'), '${CLAUDE_PLUGIN_ROOT} は書かない（単体配布で無い）');
  assert.doesNotMatch(skill, /\/Users\/|[A-Z]:\\\\?Users|\/home\//, '生の絶対パスを書かない');
  assert.match(skill, /`<torisetsu>` は `check\.mjs` が印字した場所。自分で組み立てない/);
});

test('本物のお客さんの情報があるアプリの注意・Read しない・公開は output/ だけ', () => {
  assert.match(skill, /## 本物のお客さんの情報があるアプリで使うときの注意/);
  assert.match(skill, /マスク（ぼかし）の機能はありません/);
  assert.match(skill, /撮った画像・動画を Read で見返さない/);
  assert.match(skill, /Netlify Drop/);
});

test('受講生の hooks・deny に当たる書き方が無い（&&・node -e・~/・rm・10 個以上の連結）', () => {
  for (const f of docs) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!src.includes('&&'), `${rel(f)}: &&`);
    assert.ok(!/node\s+-e\b/.test(src), `${rel(f)}: node -e`);
    assert.ok(!src.includes('~/'), `${rel(f)}: ~/`);
    assert.ok(!/(^|[\s`])rm\s+-/m.test(src), `${rel(f)}: rm`);
    for (const line of src.split('\n')) assert.ok((line.match(/&&|\|\||;/g) || []).length < 10, `${rel(f)}: 連結が多い行 ${line}`);
  }
  // 作業フォルダにメモの .md・.txt を作らせない（hook の check-md-creation で止まる）
  assert.match(skill, /作業フォルダに `\.md`・`\.txt` を作らない/);
});

test('使わない道具・声の語は「使わない」の文脈だけ（curl・wget・brew install・winget・edge-tts・mac の say・ElevenLabs・OpenAI）', () => {
  const words = [/\bcurl\b/, /\bwget\b/, /brew install/, /\bwinget\b/, /edge-tts/, /(^|[\s(（「])say\s+(-v\b|["'])/, /ElevenLabs/, /OpenAI/, /mac の `?say`? コマンド/];
  for (const f of docs) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      for (const w of words) {
        if (w.test(line)) assert.match(line, /使わない|使いません/, `${rel(f)}: 「${w}」が使わない文脈以外にあります: ${line}`);
      }
    }
  }
});

test('references/scenario.md: 語彙表（10 の動詞・5 つの対象）・example と同じ流れ・月またぎと変数の日付計算の制限', () => {
  const md = fs.readFileSync(path.join(SKILL, 'references', 'scenario.md'), 'utf8');
  for (const v of ['goto', 'click', 'clickFirst', 'fill', 'waitText', 'waitFor', 'scrollTo', 'read', 'hrefFrom', 'sleep']) assert.match(md, new RegExp(`\\| \`${v}\` \\|`), `動詞 ${v}`);
  for (const t of ['"role"', '"text"', '"placeholder"', '"label"', '"css"']) assert.ok(md.includes(t), `対象 ${t}`);
  assert.match(md, /来月にまたがる日は選べない/);
  assert.match(md, /変数の日付計算.*は無い/);
  const ex = fs.readFileSync(path.join(SKILL, 'templates', 'scenario.example.json'), 'utf8');
  for (const w of ['デモでログイン', 'FOCUS 60', '合鍵']) assert.ok(!ex.includes(w), `example にジムの文言「${w}」`);
});

test('references/gotchas.md: 終了コードごとの読み方（1〜5）と、報告して終わる', () => {
  const g = fs.readFileSync(path.join(SKILL, 'references', 'gotchas.md'), 'utf8');
  for (const c of ['1', '2', '3', '4', '5']) assert.match(g, new RegExp(`\\| ${c} \\|`), `終了コード ${c} の行`);
  assert.match(g, /報告して終わる/);
  assert.match(g, /VOICEVOX/);
});

test('スキル一式のファイル名・フォルダ名に password secret credential token .key が無い・全 .mjs が node --check を通る', () => {
  for (const f of walk(SKILL)) {
    const r = rel(f);
    assert.doesNotMatch(r, /password|secret|credential|token|\.key$/i, r);
  }
  for (const f of fs.readdirSync(SCRIPTS).filter((x) => x.endsWith('.mjs'))) {
    const r = spawnSync(process.execPath, ['--check', path.join(SCRIPTS, f)], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, `${f}: ${r.stderr}`);
  }
});

test('スキル一式（文書と道具）に使えない言葉が無い', () => {
  for (const f of walk(SKILL)) {
    const src = fs.readFileSync(f, 'utf8');
    assert.ok(!/ちーけんさん|~\/\.claude/.test(src), `${rel(f)}: 使えない言葉`);
    assert.ok(!/python/i.test(src), `${rel(f)}: python`);
    assert.ok(!src.includes('CLAUDE_PLUGIN_ROOT'), `${rel(f)}: CLAUDE_PLUGIN_ROOT`);
    if (f.endsWith('.mjs')) assert.ok(!src.includes('import.meta.dirname'), `${rel(f)}: import.meta.dirname`);
  }
});

test('package.json: test:torisetsu を test の最後に連結・既存の test:hooks・test:pre-delivery-check・test:comp-to-lp・test:showcase-video はそのまま', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.scripts['test:torisetsu'], 'node --test test/torisetsu/*.test.js');
  assert.strictEqual(pkg.scripts.test, 'npm run test:hooks && npm run test:pre-delivery-check && npm run test:comp-to-lp && npm run test:showcase-video && npm run test:torisetsu');
  assert.match(pkg.scripts['test:hooks'], /^node --test plugins\/school-starter\/scripts\//);
  assert.match(pkg.scripts['test:comp-to-lp'], /^node --test test\/comp-to-lp\//);
});
