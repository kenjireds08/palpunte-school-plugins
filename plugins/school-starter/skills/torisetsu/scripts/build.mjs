/**
 * Torisetsu のガイドの組み立て。台本の guide と撮れた画像から 2 つの版を書き出す。
 *
 *   node <torisetsu>/scripts/build.mjs [--studio <作業フォルダ>] [--max-single-bytes <バイト>]
 *
 * - フォルダ版 output/index.html（＋ output/guide.css）: 表紙（紹介文 guide.about → わかること guide.lead）→ 目次
 *   → 章（各画像の下に番号つきの説明。文だけの項目 { title, body } は画像なしの枠）→ 締めの文（guide.closing。
 *   省略時は決まりの文）→ お問い合わせ（guide.contact に中身があるときだけ。{} や空なら節も目次の行も出さない）→ フッター（発行日・クレジット）。output/<video.slug>.mp4 があれば、最初の章の先頭に
 *   <video controls poster playsinline> で入れる（無ければ画像だけ）。章ごとの動画（台本の videos。0.2.4）は、それぞれの
 *   videos[].chapter の章の先頭（章の説明 lead のすぐ後・最初の画像の前）に 1 本ずつ入れる。poster は動画ごと、
 *   クレジットは動画ごとの credit を重ねずにフッターへ並べる。画像・動画は index.html からの相対パス
 * - 1 ファイル版 single/torisetsu.html: CSS は <style> に、画像・poster・動画は data: で中に入れた 1 枚
 *   （外を 1 つも読まない）。output/ の外に置く（公開するのは output/ だけ）。
 *   大きさが上限（既定 10MB）以上なら書き出さず、古い single/torisetsu.html も消す（終了コードは 0）
 * - 前の回の画像・動画: output/ 直下の .png .jpg .mp4 で、いまの台本の cuts・video の slug に無いものは
 *   work/output-old-<日時>/ へ移す（消さない。同じ作業フォルダで依頼を送り直したときに古い画像を公開しないため）
 * - 公開前の検査: lib の checkOutputPublic で output/ を調べ、置いてはいけないファイルがあれば表に出して終了コード 1
 *
 * 終了コード: 0 成功／1 台本の誤り・output/ に公開できないファイル／2 画像が足りない・動画のクレジットが無い・
 *   台本の差し込みに使う値（session.json）が無い／3 1 ファイル版の自己検査に落ちた
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONST,
  EXIT,
  SKILL_DIR,
  checkOutputPublic,
  describeTarget,
  ensureStudioDirs,
  fail,
  finishChecklist,
  interpolate,
  isTextItem,
  loadScenario,
  main,
  parseArgs,
  readMarksRecord,
  readSession,
  studioDir,
  videoFiles,
  quotePath,
} from "./lib.mjs";

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE_CSS = path.join(SKILL_DIR, "templates", "guide.css");
const SINGLE_NAME = "torisetsu.html";
const MB = 1024 * 1024;

/** HTML に入れる文字は必ずこれを通す */
const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** @param {number} bytes */
const mb = (bytes) => `${(bytes / MB).toFixed(1)} MB`;
/** 上限の書き方（10485760 → 10MB） */
const limitText = (bytes) => (bytes % MB === 0 ? `${bytes / MB}MB` : `${bytes} バイト`);

/** 「2026-10-14」→「2026年10月14日」 */
function jaDate(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : ymd;
}

/**
 * mp4 の長さ（秒）。moov/mvhd の timescale と duration を読む（ffmpeg を使わない）。読めなければ null
 * @param {Buffer} buf
 */
function mp4DurationSec(buf) {
  const findBox = (start, end, type) => {
    let i = start;
    while (i + 8 <= end) {
      let size = buf.readUInt32BE(i);
      const t = buf.toString("latin1", i + 4, i + 8);
      let head = 8;
      if (size === 1) {
        if (i + 16 > end) return null;
        size = Number(buf.readBigUInt64BE(i + 8));
        head = 16;
      } else if (size === 0) size = end - i;
      if (size < head || i + size > end) return null;
      if (t === type) return { start: i + head, end: i + size };
      i += size;
    }
    return null;
  };
  try {
    const moov = findBox(0, buf.length, "moov");
    if (!moov) return null;
    const mvhd = findBox(moov.start, moov.end, "mvhd");
    if (!mvhd) return null;
    const v = buf.readUInt8(mvhd.start);
    const timescale = v === 1 ? buf.readUInt32BE(mvhd.start + 20) : buf.readUInt32BE(mvhd.start + 12);
    const duration = v === 1 ? Number(buf.readBigUInt64BE(mvhd.start + 24)) : buf.readUInt32BE(mvhd.start + 16);
    return timescale > 0 ? duration / timescale : null;
  } catch {
    return null;
  }
}

/** 連絡先をオブジェクトで書いたときの既定の前置き（0.3.2: 連絡先が 1 つも無いときの仮置きの枠は出さない） */
const CONTACT_LEAD = "ご不明な点がありましたら、以下までご連絡ください。";
/** 文だけの項目に付ける印 */
const TEXT_ITEM_TAG = "画面の外（メールなど）";

/**
 * guide.contact を描く形にする。無ければ null・文字なら 0.1.6 と同じ 1 段落・オブジェクトなら項目ごと
 * @param {unknown} c
 * @param {(t: unknown) => string} s 差し込み
 */
function contactModel(c, s) {
  if (c === undefined || c === null) return null;
  if (typeof c === "string") {
    const text = s(c);
    return text.trim() ? { kind: "text", text } : null;
  }
  const o = /** @type {Record<string, string>} */ (c);
  // 空白だけの値は書いていないのと同じ（差し込んだ結果が空になったときも）
  const get = (k) => {
    if (o[k] === undefined) return null;
    const v = s(o[k]);
    return v.trim() ? v : null;
  };
  const m = { kind: "obj", lead: get("lead"), name: get("name"), email: get("email"), phone: get("phone"), url: get("url"), note: get("note") };
  const empty = m.name === null && m.email === null && m.phone === null && m.url === null;
  // 0.3.2: 連絡先（name・email・phone・url）も補足（note）も無ければ、お問い合わせの節も目次の行も出さない
  //（旧=「ここに連絡先を書きます」の仮置きの枠が公開ページに残った）。締めの文は残す
  if (empty && m.note === null) return null;
  // 連絡先が無く補足だけのときは、決まりの前置き（「以下までご連絡ください」）を付けない（指す先が無いため）。書いた前置きは出す
  return { ...m, lead: m.lead ?? (empty ? null : CONTACT_LEAD), empty };
}

/**
 * 連絡先の「担当」の行。name が「担当」で始まるときは見出しの「担当」を重ねない（「担当担当 菊池」にしない）:
 * 「担当 菊池」「担当：菊池」「担当:菊池」「担当者 山田」は区切りまでを見出しに置き換え、残り（菊池・山田）だけを出す。
 * 区切りの無い「担当課 営業部」のような名前は、削らずに見出し無しでそのまま出す
 * @param {string} name 差し込み済み
 */
function contactNameLi(name) {
  const key = '<span class="contact-key">担当</span>';
  if (!/^[\s　]*担当/.test(name)) return `<li>${key}${esc(name)}</li>`;
  const rest = name.replace(/^[\s　]*担当者?(?:[\s　]*[:：][\s　]*|[\s　]+)/, "");
  if (rest !== name && rest.trim()) return `<li>${key}${esc(rest)}</li>`;
  return `<li>${esc(name.trim())}</li>`;
}

/** 連絡先の欄（オブジェクトの形）の HTML。リンクにするのは mailto・tel・http(s) の URL だけ */
function renderContactObj(c) {
  const o = c.lead === null ? [] : [`<p class="contact-lead">${esc(c.lead)}</p>`];
  if (!c.empty) {
    const li = [];
    if (c.name !== null) li.push(contactNameLi(c.name));
    if (c.email !== null) li.push(`<li><span class="contact-key">メール</span><a href="${esc(`mailto:${c.email.trim()}`)}">${esc(c.email)}</a></li>`);
    if (c.phone !== null) {
      const tel = c.phone.replace(/[^\d+]/g, "");
      li.push(`<li><span class="contact-key">電話</span>${tel ? `<a href="${esc(`tel:${tel}`)}">${esc(c.phone)}</a>` : esc(c.phone)}</li>`);
    }
    if (c.url !== null) {
      const u = c.url.trim();
      const link = /^https?:\/\/[^\s]+$/i.test(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(c.url)}</a>` : esc(c.url);
      li.push(`<li><span class="contact-key">ページ</span>${link}</li>`);
    }
    o.push(`<ul class="contact-list">${li.join("")}</ul>`);
  }
  if (c.note !== null) o.push(`<p class="contact-note">${esc(c.note)}</p>`);
  return o.join("");
}

/** 画像・動画の参照（フォルダ版はファイル名、1 ファイル版は data:） */
const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".mp4": "video/mp4" };

/**
 * ガイドの中身（文字は差し込み済み）
 * @param {any} sc
 * @param {Record<string, unknown>} vars
 * media.dropped（0.3.1）: カットの slug → shoot が外した枠（台本の marks の番号。0 から）。外した枠の説明は載せない
 * @param {{ output: string, videos: { chapter: number, file: string, poster: string | null, sec: number | null, title: string | null }[], credits: string[], dropped?: (slug: string) => Set<number> }} media
 */
function buildModel(sc, vars, media) {
  const s = (t) => interpolate(String(t), vars);
  const g = sc.guide;
  const bySlug = new Map(sc.cuts.map((c) => [c.slug, c]));
  const title = s(g.title);
  const lead = g.lead === undefined ? [] : (Array.isArray(g.lead) ? g.lead : [g.lead]).map(s);
  const about = g.about === undefined ? [] : (Array.isArray(g.about) ? g.about : [g.about]).map(s);
  return {
    appName: sc.app.name,
    title,
    docTitle: title.includes(sc.app.name) ? title : `${title}（${sc.app.name}）`,
    about,
    lead,
    leadIsList: Array.isArray(g.lead),
    issuedOn: s(g.issuedOn ?? "{{today:YMD}}"),
    contact: contactModel(g.contact, s),
    closing: s(g.closing ?? defaultClosing(sc.app.name)),
    credits: media.credits,
    videos: media.videos,
    chapters: g.chapters.map((ch) => ({
      title: s(ch.title),
      lead: ch.lead === undefined ? null : s(ch.lead),
      cuts: ch.cuts.map((item) => {
        // 文だけの項目（画面の外: メールなど）。画像は無い
        if (isTextItem(item)) return { text: true, title: s(item.title), body: s(item.body) };
        const slug = item;
        const c = bySlug.get(slug);
        const vp = sc.viewports[sc.roles[c.role].viewport];
        // shoot が外した枠（対象が見つからなかった枠）は画像に無いので、説明も載せない（0.3.1）。番号は台本のまま
        const dropped = media.dropped ? media.dropped(slug) : new Set();
        const marks = (c.marks ?? []).filter((_, j) => !dropped.has(j));
        return {
          text: false,
          slug,
          title: s(c.title),
          caption: c.caption === undefined ? null : s(c.caption),
          phone: vp.width <= 480,
          file: `${slug}.png`,
          marks: marks.map((m) => ({ n: marks.length === 1 ? null : m.n, label: s(m.label) })),
        };
      }),
    })),
  };
}

/** 名前がこれで終わるなら、決まりの締めの文に「の動作確認ガイド」を足さない（0.3.4。「…ガイドの動作確認ガイド」と重なるため） */
const CLOSING_DOC_SUFFIXES = Object.freeze(["ガイド", "マニュアル", "説明書", "手順書"]);

/**
 * 決まりの締めの文（guide.closing が無いとき）。文に入れるのは app.name。名前が「…ガイド」「…マニュアル」「…説明書」「…手順書」で
 * 終わるなら「以上で、<名前>となります。」、ほかは「以上で、<名前>の動作確認ガイドとなります。」（0.3.4）
 * @param {string} name
 */
function defaultClosing(name) {
  const n = String(name ?? "").trim();
  if (CLOSING_DOC_SUFFIXES.some((w) => n.endsWith(w))) return `以上で、${n}となります。`;
  return `以上で、${n}の動作確認ガイドとなります。`;
}

/**
 * HTML を組み立てる。mode が "folder" ならファイル名で参照し CSS は <link>、"single" なら data: と <style>
 * @param {ReturnType<typeof buildModel>} m
 * @param {{ mediaRef: (file: string) => string, cssTag: string }} how
 */
function renderHtml(m, how) {
  const o = [];
  o.push("<!DOCTYPE html>");
  o.push('<html lang="ja" style="color-scheme: light only">');
  o.push("<head>");
  o.push('<meta charset="UTF-8">');
  o.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  o.push('<meta name="color-scheme" content="light only">');
  o.push('<meta name="robots" content="noindex, nofollow">');
  o.push(`<title>${esc(m.docTitle)}</title>`);
  o.push(how.cssTag);
  o.push("</head>");
  o.push("<body>");
  o.push('<header class="cover"><div class="cover-inner">');
  if (!m.title.includes(m.appName)) o.push(`<p class="cover-app">${esc(m.appName)}</p>`);
  o.push(`<h1>${esc(m.title)}</h1>`);
  for (const a of m.about) o.push(`<p class="cover-about">${esc(a)}</p>`);
  if (m.lead.length) {
    if (m.leadIsList) {
      o.push('<p class="cover-meta">このガイドでわかること</p>');
      o.push(`<ul class="cover-lead">${m.lead.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`);
    } else o.push(`<p class="cover-lead">${esc(m.lead[0])}</p>`);
  }
  o.push(`<p class="cover-meta">${esc(jaDate(m.issuedOn))} 発行</p>`);
  o.push("</div></header>");
  o.push('<main class="wrap">');
  o.push('<nav class="toc" aria-label="目次"><p class="toc-title">目次</p><ol>');
  m.chapters.forEach((ch, i) => o.push(`<li><a href="#ch-${i + 1}">${esc(ch.title)}</a></li>`));
  if (m.contact !== null) o.push('<li><a href="#contact">お問い合わせ</a></li>');
  o.push("</ol></nav>");

  m.chapters.forEach((ch, i) => {
    o.push(`<section class="chapter" id="ch-${i + 1}">`);
    o.push(`<h2><span class="chapter-num" aria-hidden="true">${i + 1}</span>${esc(ch.title)}</h2>`);
    if (ch.lead !== null) o.push(`<p class="chapter-lead">${esc(ch.lead)}</p>`);
    // 動画はその章の先頭（説明 lead の後・最初の画像の前）。先に流れを通しで見てから、1 画面ずつの説明を読む順にする
    for (const v of m.videos.filter((x) => x.chapter === i + 1)) {
      const poster = v.poster ? ` poster="${esc(how.mediaRef(v.poster))}"` : "";
      const sec = v.sec !== null ? `・約${Math.round(v.sec)}秒` : "";
      const label = v.title !== null ? ` aria-label="${esc(v.title)}"` : "";
      o.push('<div class="movie">');
      o.push(`<video controls${poster}${label} playsinline preload="metadata" src="${esc(how.mediaRef(v.file))}"></video>`);
      o.push(v.title !== null ? `<p>${esc(v.title)}の動画（音声つき${sec}）</p>` : `<p>操作の流れの動画（音声つき${sec}）</p>`);
      o.push("</div>");
    }
    for (const c of ch.cuts) {
      if (c.text) {
        o.push('<article class="cut-text">');
        o.push(`<p class="cut-tag">${esc(TEXT_ITEM_TAG)}</p>`);
        o.push(`<h3>${esc(c.title)}</h3>`);
        o.push(`<p class="cut-body">${esc(c.body)}</p>`);
        o.push("</article>");
        continue;
      }
      o.push(`<article class="cut" id="cut-${esc(c.slug)}">`);
      o.push(`<h3>${esc(c.title)}</h3>`);
      o.push(`<figure class="shot ${c.phone ? "shot--phone" : "shot--wide"}">`);
      o.push(`<img src="${esc(how.mediaRef(c.file))}" alt="${esc(`${c.title}の画面`)}">`);
      if (c.caption !== null) o.push(`<figcaption>${esc(c.caption)}</figcaption>`);
      o.push("</figure>");
      if (c.marks.length === 1) {
        o.push(`<ul class="marks marks--plain"><li>${esc(c.marks[0].label)}</li></ul>`);
      } else if (c.marks.length > 1) {
        o.push('<ol class="marks">');
        for (const mk of c.marks) o.push(`<li><span class="mark-num">${esc(mk.n)}</span>${esc(mk.label)}</li>`);
        o.push("</ol>");
      }
      o.push("</article>");
    }
    o.push("</section>");
  });

  // 締めの文は最後の章の後・お問い合わせの前（「以上で…となります。ご不明な点がありましたら、以下まで…」の流れ）
  o.push(`<p class="closing">${esc(m.closing)}</p>`);
  if (m.contact !== null) {
    const body = m.contact.kind === "text" ? `<p>${esc(m.contact.text)}</p>` : renderContactObj(m.contact);
    o.push(`<section class="contact" id="contact"><h2>お問い合わせ</h2>${body}</section>`);
  }
  o.push('<footer class="guide-footer">');
  o.push(`<p>${esc(jaDate(m.issuedOn))} 発行</p>`);
  if (m.credits.length) o.push(`<p class="credit">音声 ${esc(m.credits.join("・"))}</p>`);
  o.push("</footer>");
  o.push("</main>");
  o.push("</body>");
  o.push("</html>");
  return o.join("\n") + "\n";
}

/**
 * 1 ファイル版の自己検査（外を 1 つも読まないこと）
 * @param {string} html
 * @returns {string[]} 問題（空なら OK）
 */
function singleProblems(html) {
  const problems = [];
  for (const [, attr, val] of html.matchAll(/\b(src|poster|href)\s*=\s*"([^"]*)"/gi)) {
    if (attr.toLowerCase() === "href") {
      // 押したときに開くリンク（ページ内の #・メール・電話・連絡先の http(s) の URL）は読み込みではないので許す
      if (!/^(#|mailto:|tel:|https?:\/\/)/i.test(val)) problems.push(`href="${val.slice(0, 40)}" が外を指しています`);
    } else if (!val.startsWith("data:")) problems.push(`${attr}="${val.slice(0, 40)}" が data: ではありません`);
  }
  if (/<link\b[^>]*rel\s*=\s*["']?stylesheet/i.test(html)) problems.push('<link rel="stylesheet"> があります');
  // 外の URL を許すのは <a>（押して開くリンク）だけ。<link> などの href は # 以外を認めない
  for (const [tag] of html.matchAll(/<(?!a\b)[a-z][a-z0-9]*\b[^>]*\bhref\s*=\s*"(?!#)[^"]*"[^>]*>/gi)) problems.push(`${tag.slice(0, 40)} が外を指しています`);
  for (const [, css] of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const [, u] of css.matchAll(/url\(\s*['"]?([^'")]*)/gi)) if (!u.startsWith("data:")) problems.push(`CSS の url(${u.slice(0, 40)}) が data: ではありません`);
    if (/@import/i.test(css)) problems.push("CSS に @import があります");
  }
  if (/prefers-color-scheme\s*:\s*dark/i.test(html)) problems.push("暗い表示の切り替えがあります");
  return problems;
}

/** output/ の中のファイル（相対パスと大きさ） */
function listOutput(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else out.push({ rel: path.relative(dir, f).split(path.sep).join("/"), bytes: fs.statSync(f).size });
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

/** 退避フォルダの名前に使う日時（YYYYMMDD-HHMMSS） */
function stamp(d = new Date()) {
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

/**
 * output/ の直下にある画像・動画（.png .jpg .mp4）のうち、いまの台本で使わないもの（cuts の slug の png・
 * video.slug の mp4 と poster 以外）を work/output-old-<日時>/ へ移す。同じ作業フォルダで依頼を送り直したとき、
 * 前の回の画像が新しいガイドと一緒に公開されないようにするため。.html .css やそれ以外のファイルは動かさない
 * （公開前の検査 checkOutputPublic が見る）
 * @returns {{ dir: string | null, files: string[] }}
 */
function moveStaleMedia(sc, p) {
  const keep = new Set(sc.cuts.map((c) => `${c.slug}.png`));
  for (const v of sc.videos) for (const f of [`${v.slug}.mp4`, `${v.slug}.poster.jpg`]) keep.add(f);
  if (!fs.existsSync(p.output)) return { dir: null, files: [] };
  const stale = fs
    .readdirSync(p.output, { withFileTypes: true })
    .filter((e) => e.isFile() && [".png", ".jpg", ".mp4"].includes(path.extname(e.name).toLowerCase()) && !keep.has(e.name))
    .map((e) => e.name)
    .sort();
  if (!stale.length) return { dir: null, files: [] };
  let dir = path.join(p.work, `output-old-${stamp()}`);
  for (let i = 2; fs.existsSync(dir); i++) dir = path.join(p.work, `output-old-${stamp()}-${i}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of stale) fs.renameSync(path.join(p.output, f), path.join(dir, f));
  return { dir, files: stale };
}

main(async () => {
  const { opts } = parseArgs(process.argv.slice(2));
  const studio = studioDir(opts);
  const sc = loadScenario(typeof opts.scenario === "string" ? opts.scenario : studio);
  let maxSingle = CONST.singleMaxBytes;
  if (opts["max-single-bytes"] !== undefined) {
    maxSingle = Number(opts["max-single-bytes"]);
    if (!Number.isInteger(maxSingle) || maxSingle <= 0) fail(EXIT.USAGE, "--max-single-bytes には 1 以上の整数（バイト）を書いてください");
  }
  const p = ensureStudioDirs(studio);
  const vars = readSession(studio);

  // 画像がそろっているか
  const needed = [...new Set(sc.guide.chapters.flatMap((ch) => ch.cuts.filter((c) => !isTextItem(c))))];
  const missing = needed.filter((slug) => !fs.existsSync(path.join(p.output, `${slug}.png`)));
  if (missing.length) {
    fail(
      EXIT.LOGIN,
      `画像が ${missing.length} 枚足りません: ${missing.map((s) => `output/${s}.png`).join("・")}`,
      missing.map((s) => `node ${quotePath(path.join(SCRIPTS, "shoot.mjs"))} --only ${s}`).join("\n"),
    );
  }

  // 前の回の画像・動画（台本に無い slug のもの）は公開しないように、work/ の下へ退避する
  const moved = moveStaleMedia(sc, p);
  if (moved.files.length) console.log(`台本に無い前の回の画像・動画 ${moved.files.length} 件を ${moved.dir} に移しました（公開しないため。消してはいません）: ${moved.files.join("・")}`);

  // 動画（あれば入れる）とクレジット。video（1 本）は最初の章、videos（章ごと）は videos[].chapter の章
  const multi = sc.videoMode === "multi";
  /** @type {{ chapter: number, file: string, poster: string | null, sec: number | null, title: string | null }[]} */
  const videos = [];
  /** @type {string[]} */
  const credits = [];
  /** @type {string[]} */
  const notYet = [];
  for (const v of sc.videos) {
    const vf = videoFiles(studio, sc, v);
    const file = `${v.slug}.mp4`;
    if (!fs.existsSync(vf.mp4)) {
      notYet.push(v.slug);
      continue;
    }
    let credit;
    try {
      const c = JSON.parse(fs.readFileSync(vf.credit, "utf8"));
      if (typeof c?.credit !== "string" || !c.credit.trim()) throw new Error("credit が空です");
      credit = c.credit;
    } catch {
      fail(EXIT.LOGIN, `動画（output/${file}）はありますが、声のクレジット（${vf.names.credit}）がありません`, `node ${quotePath(path.join(SCRIPTS, "narrate.mjs"))}${multi ? ` --only ${v.slug}` : ""}`);
    }
    if (!credits.includes(credit)) credits.push(credit);
    const posterName = `${v.slug}.poster.jpg`;
    const poster = fs.existsSync(path.join(p.output, posterName)) ? posterName : null;
    videos.push({ chapter: multi ? v.chapter : 1, file, poster, sec: mp4DurationSec(fs.readFileSync(vf.mp4)), title: multi ? interpolate(String(v.title), vars) : null });
  }

  /** @type {Map<string, Set<number>>} */
  const droppedBySlug = new Map();
  for (const c of sc.cuts) {
    const d = readMarksRecord(studio, c.slug);
    if (d.size) droppedBySlug.set(c.slug, d);
  }
  for (const [slug, d] of droppedBySlug) {
    const c = sc.cuts.find((x) => x.slug === slug);
    const names = [...d].filter((j) => c.marks?.[j]).map((j) => `${c.marks.length === 1 ? "" : ` ${c.marks[j].n}`}（${describeTarget(c.marks[j].target)}）`);
    if (names.length) console.log(`注意: ${slug} の枠${names.join("・枠")} は撮影で外したので、ガイドの説明にも載せていません`);
  }
  const model = buildModel(sc, vars, { output: p.output, videos, credits, dropped: (slug) => droppedBySlug.get(slug) ?? new Set() });
  const css = fs.readFileSync(TEMPLATE_CSS, "utf8");

  // フォルダ版
  const folderHtml = renderHtml(model, {
    mediaRef: (f) => encodeURIComponent(f),
    cssTag: '<link rel="stylesheet" href="guide.css">',
  });
  fs.writeFileSync(path.join(p.output, "index.html"), folderHtml, "utf8");
  fs.writeFileSync(path.join(p.output, "guide.css"), css, "utf8");

  // 公開前の検査（output/ だけを見る。single/ は見ない）
  const files = listOutput(p.output);
  console.log(`フォルダ版: ${path.join(p.output, "index.html")}`);
  console.log("");
  console.log("| ファイル（output/） | 大きさ | 10MB 以上 |");
  console.log("|---|---|---|");
  for (const f of files) console.log(`| ${f.rel} | ${mb(f.bytes)} | ${f.bytes >= CONST.maxMp4Bytes ? "はい" : "いいえ"} |`);
  const total = files.reduce((n, f) => n + f.bytes, 0);
  console.log(`| 合計（${files.length} ファイル） | ${mb(total)} | — |`);
  console.log("");
  const pub = checkOutputPublic(studio);
  if (!pub.ok) {
    console.log("| 公開できないファイル（output/） | 理由 |");
    console.log("|---|---|");
    for (const q of pub.problems) console.log(`| ${q.file} | ${q.reason} |`);
    fail(
      EXIT.USAGE,
      `output/ に公開できないファイルが ${pub.problems.length} 件あります（上の表）。このままでは公開（Netlify）に出せません`,
      "表のファイルを output/ の外（work/ など）へ移してから、もう一度 build.mjs を打ってください",
    );
  }

  // 1 ファイル版
  const singleFile = path.join(p.single, SINGLE_NAME);
  const dataRef = (f) => `data:${MIME[path.extname(f).toLowerCase()] ?? "application/octet-stream"};base64,${fs.readFileSync(path.join(p.output, f)).toString("base64")}`;
  const singleHtml = renderHtml(model, { mediaRef: dataRef, cssTag: `<style>\n${css.replace(/^@charset[^;]*;\s*/, "")}</style>` });
  const problems = singleProblems(singleHtml);
  if (problems.length) fail(EXIT.FAIL, `1 ファイル版が外を読む形になっています（書き出していません）:\n${problems.join("\n")}`, "スキルを入れ直してください");
  const singleBytes = Buffer.byteLength(singleHtml, "utf8");

  console.log("| 版 | 場所 | 大きさ |");
  console.log("|---|---|---|");
  console.log(`| フォルダ版 | ${p.output}（${files.length} ファイル） | ${mb(total)} |`);
  if (singleBytes >= maxSingle) {
    if (fs.existsSync(singleFile)) fs.unlinkSync(singleFile);
    console.log(`| 1 ファイル版 | 作らず | ${mb(singleBytes)} |`);
    console.log("");
    console.log(`1 ファイル版: 作らず（${mb(singleBytes)} ≥ ${limitText(maxSingle)}）`);
    console.log(
      videos.length
        ? `動画を短くするか、node ${quotePath(path.join(SCRIPTS, "mux.mjs"))} --crf 32 で作り直してください（mux.mjs --crf 32）。フォルダ版はそのまま使えます`
        : "画像の枚数を減らすと 1 ファイル版を作れます。フォルダ版はそのまま使えます",
    );
  } else {
    fs.writeFileSync(singleFile, singleHtml, "utf8");
    console.log(`| 1 ファイル版 | ${singleFile} | ${mb(singleBytes)} |`);
  }
  console.log("");
  if (!multi) {
    const video = videos[0];
    console.log(`動画: ${video ? `入れました（output/${video.file}${video.poster ? "・poster あり" : "・poster なし"}）` : "なし（画像だけのガイド）"}`);
  } else {
    console.log(
      `動画: ${videos.length ? `${videos.length} 本入れました（${videos.map((v) => `章 ${v.chapter} の先頭に output/${v.file}${v.poster ? "・poster あり" : "・poster なし"}`).join("／")}）` : "なし（画像だけのガイド）"}`,
    );
    if (notYet.length) console.log(`まだ作っていない動画: ${notYet.map((id) => `output/${id}.mp4`).join("・")}（入れていません。作るときは narrate → record → mux を --only ${notYet[0]} で）`);
  }
  if (credits.length) console.log(`クレジット: ${credits.join("・")}`);
  console.log("公開（Netlify）するのは output/ フォルダだけです（state/・work/・single/ は上げません）");
  // 0.4.0 D: 仕上げの見直し（できたと言う前に。報告にそのまま写す）
  console.log("");
  console.log("仕上げの見直し（できたと言う前に。報告にそのまま写す）:");
  for (const l of finishChecklist(sc, studio)) console.log(`  ${l}`);
  return EXIT.OK;
});
