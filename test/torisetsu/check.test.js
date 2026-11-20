#!/usr/bin/env node
/**
 * check.mjs のテスト（T-S2 の契約）。声のアプリは 127.0.0.1 の偽サーバ（TORISETSU_VOICE_BASE_URL で向ける）。
 *
 * 実行: TORISETSU_PW_ROOT=<playwright@1.61.1 と ffmpeg-static を入れたフォルダ> node --test test/torisetsu/check.test.js
 *   Playwright・ffmpeg が OK になる行の確認は TORISETSU_PW_ROOT があるときだけ（無ければ skip）。
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { EMPTY_TOOLS, PW_SKIP, SCRIPTS, SKILL, tmpDir, studioWithPw, runAsync } = require('./helpers.js');

const CHECK = path.join(SCRIPTS, 'check.mjs');
const TOOLS = ['explore', 'shoot', 'build', 'narrate', 'record', 'mux'];
/** 道具の一覧の見出し（受講生が打つものと間違えない言い方。依頼文・SKILL はこの行の下から道具の場所を読む） */
const TOOLS_HEADING = 'このあと Claude が使う道具:';
const ROWS = ['Node', 'playwright', 'chromium', 'ffmpeg', 'VOICEVOX', 'スキルの版'];
let voice;
let voiceUrl;

test.before(async () => {
  voice = http.createServer((req, res) => {
    if (req.url === '/version') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('"0.99.0"');
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => voice.listen(0, '127.0.0.1', r));
  voiceUrl = `http://127.0.0.1:${voice.address().port}`;
});

test.after(async () => {
  voice.closeAllConnections();
  await new Promise((r) => voice.close(r));
});

const check = (studio, { scriptsDir, voiceBase = voiceUrl } = {}) =>
  runAsync('check.mjs', ['--studio', studio], { scriptsDir, timeout: 120000, env: { TORISETSU_VOICE_BASE_URL: voiceBase } });

/** 表の行（| 道具 | OK・NG | 版 | 次にすること |） */
function rowsOf(stdout) {
  return stdout
    .split('\n')
    .filter((l) => /^\| /.test(l) && !/^\| 道具 \|/.test(l) && !/^\|---/.test(l))
    .map((l) => l.slice(2, -2).split(' | '));
}

test('4 列 × 6 行の表・表の前に torisetsu の場所（絶対パス）・表の後に「このあと Claude が使う道具:」と 6 つの道具（先頭が explore）の node <絶対パス> の行・全部 OK で終了コード 0', { skip: PW_SKIP }, async () => {
  const studio = studioWithPw('check1');
  const r = await check(studio);
  assert.strictEqual(r.status, 0, r.out);
  const lines = r.stdout.split('\n');
  assert.strictEqual(lines[0], `torisetsu の場所: ${SKILL}`);
  assert.ok(lines.includes('| 道具 | OK・NG | 版 | 次にすること |'));
  const rows = rowsOf(r.stdout);
  assert.deepStrictEqual(rows.map((x) => x[0]), ROWS);
  assert.ok(rows.every((x) => x.length === 4), '4 列');
  assert.ok(rows.every((x) => x[1] === 'OK'), r.stdout);
  assert.strictEqual(rows[1][2], '1.61.1');
  assert.strictEqual(rows[4][2], '0.99.0', '声のアプリの版');
  assert.strictEqual(rows[5][2], fs.readFileSync(path.join(SKILL, 'VERSION'), 'utf8').trim());
  const at = lines.indexOf(TOOLS_HEADING);
  assert.ok(at > 0 && at > lines.findIndex((l) => l.startsWith('| スキルの版')));
  assert.ok(!r.stdout.includes('次に打つコマンド'), '受講生が打つものと間違える見出しが残っています');
  const cmds = lines.slice(at + 1, at + 1 + TOOLS.length);
  assert.strictEqual(lines[at + 1 + TOOLS.length], '', '道具の行は 6 行ちょうど（その下は空行）');
  TOOLS.forEach((t, i) => {
    const file = path.join(SCRIPTS, `${t}.mjs`);
    assert.strictEqual(cmds[i], fs.existsSync(file) ? `node "${file}"` : `準備中: ${t}`); // 0.3.7: パスは引用符つき
  });
  for (const t of ['shoot', 'build']) assert.ok(cmds.includes(`node "${path.join(SCRIPTS, `${t}.mjs`)}"`), t);
});

test('別の場所に展開しても印字はその場所の絶対パス・scripts/ に無い道具は「準備中」で NG に数えない（終了コードが変わらない）', { skip: PW_SKIP }, async () => {
  const studio = studioWithPw('check2');
  const copy = path.join(tmpDir('check2-skill'), 'torisetsu');
  fs.cpSync(SKILL, copy, { recursive: true });
  for (const t of ['narrate', 'record', 'mux']) fs.rmSync(path.join(copy, 'scripts', `${t}.mjs`), { force: true });
  const full = await check(studio);
  const r = await check(studio, { scriptsDir: path.join(copy, 'scripts') });
  assert.strictEqual(r.status, full.status, r.out);
  assert.strictEqual(r.status, 0, r.out);
  const lines = r.stdout.split('\n');
  const real = fs.realpathSync(copy); // Node は起動したファイルの実体のパスを使う（/var → /private/var など）
  assert.strictEqual(lines[0], `torisetsu の場所: ${real}`);
  for (const t of ['narrate', 'record', 'mux']) assert.ok(lines.includes(`準備中: ${t}`), t);
  for (const t of ['shoot', 'build']) assert.ok(lines.includes(`node "${path.join(real, 'scripts', `${t}.mjs`)}"`), t);
  assert.ok(!r.stdout.includes(SKILL + path.sep), '元の場所を印字しています');
});

test('Playwright・ffmpeg-static の無い作業フォルダ: その行が NG で npm install の 1 行・声のアプリが応答しないと NG・終了コード 1', async () => {
  const studio = tmpDir('check3');
  fs.writeFileSync(path.join(studio, 'package.json'), '{"name":"x","private":true}');
  const r = await check(studio, { voiceBase: 'http://127.0.0.1:9' });
  assert.strictEqual(r.status, 1, r.out);
  const rows = Object.fromEntries(rowsOf(r.stdout).map((x) => [x[0], x]));
  assert.strictEqual(rows.playwright[1], 'NG');
  assert.strictEqual(rows.playwright[3], `npm install --prefix "${EMPTY_TOOLS}" --save-dev --save-exact playwright@1.61.1 ffmpeg-static`); // 0.3.7: パスは引用符つき
  assert.strictEqual(rows.chromium[1], 'NG');
  assert.strictEqual(rows.ffmpeg[1], 'NG');
  assert.match(rows.ffmpeg[3], /npm install --prefix/);
  assert.strictEqual(rows.VOICEVOX[1], 'NG');
  assert.match(rows.VOICEVOX[3], /VOICEVOX のアプリを起動してから/);
  assert.strictEqual(rows.Node[1], 'OK');
  assert.ok(!fs.existsSync(path.join(studio, 'node_modules')), '何も入れない');
  assert.ok(fs.existsSync(path.join(studio, 'state')) && fs.existsSync(path.join(studio, 'output')), '作業フォルダの中のフォルダは用意する');
});

test('台本の voice.engine が aivisspeech なら、声の行は AivisSpeech', async () => {
  const studio = tmpDir('check4');
  fs.writeFileSync(path.join(studio, 'scenario.json'), JSON.stringify({ video: { voice: { engine: 'aivisspeech', character: 'a', style: 'b' } } }));
  const r = await check(studio);
  const row = rowsOf(r.stdout).find((x) => x[0] === 'AivisSpeech');
  assert.ok(row, r.stdout);
  assert.strictEqual(row[1], 'OK');
});

test('check.mjs のソース: 何も入れない（spawn/exec の引数に npm が無い）・絶対パスは import.meta.url から組む（homedir や ~ から組まない）', () => {
  const src = fs.readFileSync(CHECK, 'utf8');
  for (const m of src.matchAll(/\b(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(([^)]*)\)/g)) assert.ok(!/npm/.test(m[1]), `npm を起動しています: ${m[0]}`);
  assert.ok(/fileURLToPath\(new URL\("\.", import\.meta\.url\)\)/.test(src));
  assert.ok(!/homedir/.test(src));
  assert.ok(!/["'`]~\//.test(src));
  assert.ok(!/\.newContext\(/.test(src));
  const { spawnSync } = require('node:child_process');
  assert.strictEqual(spawnSync(process.execPath, ['--check', CHECK]).status, 0);
});
