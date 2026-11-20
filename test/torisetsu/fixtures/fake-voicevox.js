/**
 * 偽の VOICEVOX（T-S3 のテスト用）。node の http だけで /version /speakers /speaker_info /audio_query /synthesis を返す。
 * - キャラ 2 人 × スタイル 2 つ（talk）＋歌のスタイル 1 つ（narrate は talk 以外を候補にしない）
 * - 「テスト花子」だけ speaker_info.policy に URL を入れる（「テスト太郎」は policy が空）
 * - /synthesis は本物の RIFF（24kHz・モノラル・16bit）を返す。長さは文字数で決まる（文ごとに sec が違う）
 * - 音は小さめの正弦波（素の VOICEVOX と同じく平均 -25dB 前後。mux の loudnorm の効きを測るため）
 * - received … /audio_query に届いた text（読みの置き換えの確認用）
 */
const http = require('node:http');

const SPEAKERS = [
  {
    name: 'テスト太郎',
    speaker_uuid: '00000000-0000-4000-8000-000000000001',
    styles: [
      { name: 'ノーマル', id: 101, type: 'talk' },
      { name: 'あまあま', id: 102, type: 'talk' },
      { name: 'うた', id: 103, type: 'sing' },
    ],
    version: '0.0.1',
  },
  {
    name: 'テスト花子',
    speaker_uuid: '00000000-0000-4000-8000-000000000002',
    styles: [
      { name: 'ノーマル', id: 201 },
      { name: 'ささやき', id: 202, type: 'talk' },
    ],
    version: '0.0.1',
  },
];
const POLICY = {
  '00000000-0000-4000-8000-000000000001': '',
  '00000000-0000-4000-8000-000000000002': 'テスト花子の声は「VOICEVOX:テスト花子」と書けば使えます。\n詳しくは https://example.test/hanako/terms をご確認ください。',
};

/** 文字数に比例した長さの wav（24kHz・mono・s16le） */
function makeWav(text, { sampleRate = 24000, channels = 1, amp = 0.08 } = {}) {
  const sec = 0.2 + [...text].length * 0.09;
  const frames = Math.round(sec * sampleRate);
  const data = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * amp * 32767);
    for (let c = 0; c < channels; c++) data.writeInt16LE(v, (i * channels + c) * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(sampleRate, 24);
  h.writeUInt32LE(sampleRate * channels * 2, 28);
  h.writeUInt16LE(channels * 2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return { buf: Buffer.concat([h, data]), sec: frames / sampleRate };
}

/**
 * @param {{ sampleRate?: number, channels?: number }} [opts] 返す wav の形（既定 24kHz・mono。違う形で正規化を試す）
 */
function startFakeVoicevox(opts = {}) {
  const received = [];
  const counts = { synthesis: 0 };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const json = (obj, code = 200) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      if (u.pathname === '/version') return json('0.0.0-fake');
      if (u.pathname === '/speakers') return json(SPEAKERS);
      if (u.pathname === '/speaker_info') {
        const id = u.searchParams.get('speaker_uuid');
        if (!(id in POLICY)) return json({ detail: 'not found' }, 404);
        return json({ policy: POLICY[id], portrait: '', style_infos: [] });
      }
      if (u.pathname === '/audio_query' && req.method === 'POST') {
        const text = u.searchParams.get('text') || '';
        const speaker = Number(u.searchParams.get('speaker'));
        received.push({ text, speaker });
        return json({ kana: text, speedScale: 1, outputSamplingRate: 24000, outputStereo: false, _speaker: speaker });
      }
      if (u.pathname === '/synthesis' && req.method === 'POST') {
        counts.synthesis++;
        let q = {};
        try {
          q = JSON.parse(body);
        } catch {
          return json({ detail: 'bad json' }, 422);
        }
        const w = makeWav(String(q.kana || ''), opts);
        res.writeHead(200, { 'content-type': 'audio/wav' });
        return res.end(w.buf);
      }
      return json({ detail: 'not found' }, 404);
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        url: `http://127.0.0.1:${port}`,
        received,
        counts,
        close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }),
      });
    });
  });
}

module.exports = { startFakeVoicevox, makeWav, SPEAKERS };
