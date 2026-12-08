#!/usr/bin/env node
/**
 * pre-delivery-check の形を守るテスト（v1.34.0〜）
 *
 * 1. 2期生の道（Vercel 版）の節は 1 文字も変えない。
 *    「### 項目 1:」の行から「## 最終レポート出力フォーマット」の直前まで（項目 1〜10・2-b・実機検証 5 項目）。
 *    2期生の第10回のシートが「設定まわり 10 個＋本番 5 個」の流れに頼っているため。
 *    ハッシュは 1.33.0 の HEAD（d4504f0・ファイルの最終変更は 1.31.0 の 4eb67c7）から取った値で固定する。
 *
 * 実行: `npm run test:pre-delivery-check`
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const test = require('node:test');
const assert = require('node:assert');

const SKILL_DIR = path.join(__dirname, '..', '..', 'plugins', 'school-starter', 'skills', 'pre-delivery-check');
const SKILL_PATH = path.join(SKILL_DIR, 'SKILL.md');

// 4eb67c7 の SKILL.md から切り出した区間の sha256（変えてよいのは、2期生の道の中身を直すと決めたときだけ）
const VERCEL_SECTION_SHA256 = '0f8570f1bbf6d5d3409da2525a27c18c0b7bbda8b66f6dd1e63a8323e7f36f10';
const VERCEL_SECTION_LINES = 503; // 区間の最後の改行で分けたときの数（空の末尾を含む）

const START_MARK = '\n### 項目 1:'; // コロンまで含める（「### 項目 10」に当たらないように）
const END_MARK = '\n## 最終レポート出力フォーマット';

function vercelSection(text) {
  const s = text.indexOf(START_MARK);
  const e = text.indexOf(END_MARK);
  assert.ok(s >= 0, '「### 項目 1:」の見出しが見つからない');
  assert.ok(e > s, '「## 最終レポート出力フォーマット」の見出しが、項目 1 の後に見つからない');
  assert.strictEqual(text.indexOf(START_MARK, s + 1), -1, '「### 項目 1:」の見出しが2つある');
  assert.strictEqual(text.indexOf(END_MARK, e + 1), -1, '「## 最終レポート出力フォーマット」の見出しが2つある');
  return text.slice(s + 1, e + 1);
}

const skill = fs.readFileSync(SKILL_PATH, 'utf8');

test('2期生の道（Vercel 版）の項目 1〜10・実機検証の節が 1 文字も変わっていない', () => {
  const section = vercelSection(skill);
  assert.strictEqual(section.split('\n').length, VERCEL_SECTION_LINES);
  assert.strictEqual(crypto.createHash('sha256').update(section, 'utf8').digest('hex'), VERCEL_SECTION_SHA256);
});

test('2期生の道の数え方（10 項目＋実機検証 5 項目）の見出しが残っている', () => {
  const section = vercelSection(skill);
  for (let i = 1; i <= 10; i++) assert.match(section, new RegExp(`^### 項目 ${i}: `, 'm'));
  assert.match(section, /^### 項目 2-b: /m);
  for (let i = 1; i <= 5; i++) assert.match(section, new RegExp(`^#### 4-${i}\\. `, 'm'));
});

// --- 2. SKILL.md の区間の外（v1.34.0 で足した所） ---

test('frontmatter の description は1行・二重引用符つきで、Cloudflare と Vercel の両方を含む', () => {
  const fm = skill.split('\n---')[0];
  const line = fm.split('\n').find((l) => l.startsWith('description: '));
  assert.ok(line, 'description の行が無い');
  assert.match(line, /^description: ".*"$/);
  assert.match(line, /Cloudflare/);
  assert.match(line, /Vercel/);
});

test('「公開先と DB を見分ける」の節が、起動時の意図確認より前にあり、1行を最優先・食い違いは聞く', () => {
  const s = skill.indexOf('\n## 公開先と DB を見分ける');
  const e = skill.indexOf('\n## 起動時の意図確認');
  assert.ok(s >= 0 && e > s, '節が無いか、順番が違う');
  const sec = skill.slice(s, e);
  for (const name of ['wrangler.toml', 'wrangler.jsonc', 'wrangler.json', 'cloudflare.config.ts', 'vercel.json', '.vercel/']) {
    assert.ok(sec.includes('`' + name + '`'), `${name} が無い`);
  }
  assert.match(sec, /公開先: cloudflare/);
  assert.match(sec, /公開先: vercel/);
  assert.match(sec, /公開先: そのほか/);
  assert.match(sec, /食い違う[^\n]*\*\*1行に従わずに聞く\*\*/);
  assert.match(sec, /同じ1回の質問画面にまとめる/);
  assert.match(sec, /d1_databases/);
});

test('10 項目の見出しの直後（項目 1 の前）に、Cloudflare 版を Read で読む指示がある', () => {
  const s = skill.indexOf('\n## 10 項目チェックリスト');
  const e = skill.indexOf(START_MARK);
  assert.ok(s >= 0 && e > s);
  const sec = skill.slice(s, e);
  assert.ok(sec.includes('`${CLAUDE_PLUGIN_ROOT}/skills/pre-delivery-check/references/cloudflare.md` を Read'));
  assert.match(sec, /読まずに進めない/);
});

test('区間の外にも、レビューの古い2段階・コピペの言い方が残っていない', () => {
  assert.doesNotMatch(skill, /2 段階レビュー/);
  assert.doesNotMatch(skill, /Codex 独立レビュー/);
});

// --- 3. Cloudflare 版（references/cloudflare.md） ---

const CF_PATH = path.join(SKILL_DIR, 'references', 'cloudflare.md');
const cf = fs.readFileSync(CF_PATH, 'utf8');

function itemBody(id) {
  const head = `\n### 項目 ${id}:`;
  const s = cf.indexOf(head);
  assert.ok(s >= 0, `### 項目 ${id}: が無い`);
  const rest = cf.slice(s + head.length);
  const next = rest.search(/\n#{2,3} /);
  return next < 0 ? rest : rest.slice(0, next);
}

test('C1〜C10 と C2-b・C4-b の見出しがそろっている', () => {
  for (const id of ['C1', 'C2', 'C2-b', 'C3', 'C4', 'C4-b', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10']) itemBody(id);
});

test('Cloudflare 版の中身を書いた項目は、6 つの欄（一言で言うと〜N/A）がそろう', () => {
  const FIELDS = ['一言で言うと', 'コピペ先', '確認方法', 'PASS の条件', 'FAIL の対処', 'N/A になるケース'];
  for (const id of ['C1', 'C2', 'C4', 'C4-b', 'C5', 'C6', 'C8', 'C9', 'C10']) {
    const body = itemBody(id);
    for (const f of FIELDS) assert.ok(body.includes(`**${f}**`), `項目 ${id} に「${f}」が無い`);
  }
  // 公開先によらない項目は SKILL.md の同じ項目を使う
  assert.match(itemBody('C2-b'), /SKILL\.md の項目 2-b/);
  assert.match(itemBody('C3'), /SKILL\.md の項目 3/);
  assert.match(itemBody('C7'), /SKILL\.md の項目 7/);
});

test('実機検証 5 項目と、最終レポートの表（1〜10・2-b・4-b と実機 5 行）がある', () => {
  for (let i = 1; i <= 5; i++) assert.match(cf, new RegExp(`^#### C 版 4-${i}\\. `, 'm'));
  const s = cf.indexOf('\n## 最終レポート（Cloudflare 版）');
  assert.ok(s >= 0);
  const rep = cf.slice(s);
  for (const n of ['1', '2', '2-b', '3', '4', '4-b', '5', '6', '7', '8', '9', '10', '4-1', '4-2', '4-3', '4-4', '4-5']) {
    assert.match(rep, new RegExp(`^\\| ${n} \\| `, 'm'), `表に ${n} の行が無い`);
  }
});

test('C4 は画面と Worker の 2 本・1 本でよい場合・Windows の curl.exe', () => {
  const c4 = itemBody('C4');
  // 見る札の行だけを出す（Set-Cookie などログインの合札が入りうる行をチャットに出さない）
  assert.strictEqual((c4.match(/^curl -sI \S+ \| grep -iE '\^\(HTTP\/\|strict-transport-security/gm) || []).length, 2);
  assert.doesNotMatch(c4, /^curl -I /m);
  // Windows も 2 本とも札の行だけに絞る（絞らない curl.exe の行を残さない）
  assert.strictEqual((c4.match(/^curl\.exe -sI \S+ \| Select-String -Pattern '\^\(HTTP\/\|strict-transport-security/gm) || []).length, 2);
  assert.strictEqual((c4.match(/curl\.exe/g) || []).length, 3); // 説明文の 1 回＋コマンド 2 本
  assert.doesNotMatch(c4, /set-cookie\|/i);
  assert.match(c4, /Worker が答える URL が無いアプリ[^\n]*1 本でよい/);
  assert.match(c4, /curl\.exe/);
  assert.match(c4, /`_headers` だけ直して/);
});

test('C4-b は preview_urls を書かないときの既定と、版ごとの URL が本番の D1 につながることを書いている', () => {
  const c = itemBody('C4-b');
  assert.match(c, /preview_urls/);
  assert.match(c, /書いていないと、既定で `workers_dev` と同じ/);
  assert.match(c, /本番の D1 にそのままつながる/);
  assert.match(c, /"workers_dev": false/);
});

test('C5 は別のブラウザ・デモの人・ログインせずに開く・書き換えと削除も試す', () => {
  const c = itemBody('C5');
  assert.match(c, /別のブラウザ/);
  assert.match(c, /デモの人/);
  assert.match(c, /ログインせずに/);
  assert.match(c, /保存・削除を試す/);
  assert.match(c, /bind\(\)/);
});

test('.dev.vars は開かない（有無と .gitignore だけ）・本番の実データは Claude が読まない', () => {
  assert.match(itemBody('C1'), /`\.dev\.vars` は開かない/);
  assert.doesNotMatch(cf, /cat [^\n]*\.dev\.vars/);
  assert.doesNotMatch(cf, /\.dev\.vars` を Read/);
  assert.match(cf, /本番の実データは Claude が読まない/);
  assert.match(itemBody('C8'), /人が打つ/);
});

test('合言葉の値を書く場所がコマンドの見本に無い（試すのは付けない側だけ）', () => {
  const blocks = cf.match(/```[\s\S]*?```/g) || [];
  for (const b of blocks) assert.doesNotMatch(b, /Bearer |合言葉=/);
  assert.match(itemBody('C6'), /試すのは「付けない」側だけ/);
});

test('数字は公式で確かめたもの（10 万・500 万・5GB・500MB・7 日・1027）', () => {
  for (const s of ['10 万リクエスト', '500 万行', '書き 1 日 10 万行', '5GB', '500MB', '無料なら 7 日', '1027']) {
    assert.ok(cf.includes(s), `${s} が無い`);
  }
});

test('Vercel・Supabase の画面への誘導と、Cloudflare の奥のページへの直リンクが無い', () => {
  assert.doesNotMatch(cf, /vercel\.com|supabase\.com\/dashboard/);
  assert.doesNotMatch(cf, /dash\.cloudflare\.com\/\S/);
});

test('出典に公式の URL と確認日がある・コードの枠に貼り付けの印が無い', () => {
  assert.match(cf, /^## 出典（確認日 \d{4}-\d{2}-\d{2}）/m);
  assert.match(cf, /https:\/\/developers\.cloudflare\.com\/workers\//);
  assert.match(cf, /https:\/\/developers\.cloudflare\.com\/d1\//);
  for (const b of cf.match(/```[\s\S]*?```/g) || []) assert.doesNotMatch(b, /----ここから----/);
});
