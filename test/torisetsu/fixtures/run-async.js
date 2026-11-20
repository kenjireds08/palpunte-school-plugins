/**
 * 道具を子プロセスで起動し、終わるのを Promise で待つ（T-S3 のテスト用）。
 * helpers.js の run は spawnSync なので、同じプロセスで立てた偽サーバ（偽 VOICEVOX・テスト用のページ）が
 * 応答できなくなる。偽サーバと一緒に使うときはこちらを使う。返す形は run と同じ。
 */
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { SCRIPTS } = require('../helpers.js');

function runAsync(script, args, opts = {}) {
  const env = { ...process.env, ...(opts.env || {}) };
  const file = path.isAbsolute(script) ? script : path.join(SCRIPTS, script);
  return new Promise((resolve) => {
    const ch = spawn(process.execPath, [file, ...args], { cwd: opts.cwd || os.tmpdir(), env });
    let stdout = '';
    let stderr = '';
    ch.stdout.on('data', (d) => (stdout += d));
    ch.stderr.on('data', (d) => (stderr += d));
    const timer = setTimeout(() => ch.kill('SIGKILL'), opts.timeout || 180000);
    ch.on('close', (status, signal) => {
      clearTimeout(timer);
      resolve({ status, signal, stdout, stderr, out: stdout + stderr });
    });
  });
}

module.exports = { runAsync };
