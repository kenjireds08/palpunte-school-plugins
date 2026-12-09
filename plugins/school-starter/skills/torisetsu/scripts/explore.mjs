/**
 * Torisetsu の探索。アプリの同じ場所（オリジン）のリンクだけを辿って、ページごとの事実（タイトル・見出し・
 * リンク・ボタン・入力欄の名前・ARIA スナップショット・小さなスクショ）を work/explore/<役>/ に残す。
 * Claude は summary.json を読んでから台本を書く（セレクタを推測しない）。
 *
 *   node <torisetsu>/scripts/explore.mjs --url <URL>                  … 段階 1: ログイン前（台本が無くてよい。役名は guest）
 *   node <torisetsu>/scripts/explore.mjs --role <役>                  … 段階 2: 台本の roles.<役>.login で入ってから辿る
 *   node <torisetsu>/scripts/explore.mjs --role <役> --start <path>   … 2-plus 用: そのページから辿る
 *   node <torisetsu>/scripts/explore.mjs --login-path <path> --login-button <ボタンの名前> --as <名前> [--url <URL>] [--start <path>]
 *        … 段階 2（台本の役を使わない入り方）: ログイン画面のデモボタンを 1 回だけ押して入り、着いた画面から辿る。
 *          hrefFrom で入る役（管理側など）もこれで探索できる。--url が無ければ台本の app.baseUrl・hide・forbid を使う
 *   上の 3 つのどれにも [--press <ボタンの名前>]（最大 3 回・書いた順に押す）を足せる（0.2.1）:
 *        … 同じ URL のまま次の段に進む画面（日付を選ぶ → 「コース・時間を選ぶ」など）を見る。--start のページ
 *          （--url ならその URL・どちらも無ければログインのあとに着いた画面）を記録してから、名前が完全一致するボタンを
 *          順に押し、押すたびにその画面を記録する。リンクは辿らない。結果は work/explore/<役>-press-<path の短い名前>/
 *          （段階 2 の work/explore/<役>/ は消さない）。例 --role customer --start /reserve/date --press 14 --press "コース・時間を選ぶ"
 *   共通: [--studio <作業フォルダ>] [--max-pages 24] [--depth 3] [--budget-sec 120]
 *   （--timeout-ms <ミリ秒> はログインの手順の待ちの上限。既定 45000。道具のテスト用）
 *
 * 安全の決まり（探索は事実集め。押さない・入れない）:
 * - 要素は押さない・入力しない。開くのは見えている <a href> の同じオリジンのページだけ（page.goto で開く）
 * - 例外は --login-button の 1 回だけ（名前に「ログイン」「login」「sign in」が入ったボタンに限る。lib の runSteps で
 *   名前が完全一致する 1 つだけを押す）。GET/HEAD 以外を通すのも、その 1 回の直後（画面が移るまで）だけ
 * - もう 1 つの例外は --press のボタン（最大 3 つ。lib の runSteps で名前が完全一致する 1 つだけを押す。--press-has は名前にその文字を
 *   含む見えている押せるボタンの最初の 1 つで、押す前に実際の名前も押さない語と照合する・0.4.0）。名前に
 *   PRESS_FORBID_WORDS（確定・送信・保存・登録・キャンセル・削除 など）か台本の forbid.buttons の語が入っていたら、
 *   ブラウザを開く前に止める（押す要素の実際の名前も runSteps が押す前に照合する）。押している間も GET/HEAD 以外は
 *   止める。止めた要求が出たら、その段を記録して、その先は押さない
 * - ブラウザの要求は最初から見張る: 別オリジンへの画面の移動・GET/HEAD 以外の要求は止める（段階 2 のログイン中だけ
 *   GET/HEAD 以外を通し、「ログインで送った要求」として出す）。画面の移動はリダイレクトを 1 回ずつ確かめ、
 *   別オリジンへ向かうものはそこで止める（別オリジンには 1 回も届かない）。html でない応答（PDF など）も開かない
 * - WebSocket は閉じる・Service Worker は使わせない（newPlainContext の serviceWorkers: "block"）
 * - 辿らない: クエリ（?）付き・ページ内（#）・mailto: tel: javascript:・download 属性・/api/ と /auth/ の配下・
 *   禁止語（削除・ログアウト など）の当たるリンク・台本の forbid.paths
 * - 段階 2 は台本の hide を document-start で入れる（隠すリンクは見えないので一覧にも出ない）
 * - 書くのは work/explore/<役>/ だけ。state/ と state/session.json には触らない（ログイン状態を保存しない）
 * - ファイルと標準出力に出す path は pathname だけ（クエリは出さない）。長いランダムな区間は :id にまとめる
 *
 * 1 つの画面（context）で、1280×800 でリンクを集めて desktop のスクショ → 390×844 に変えて mobile のスクショ。
 * 画面を 2 つにしないのは、段階 2 のログインを 1 回で済ませるため（デモのログインを 2 回しない）
 *
 * 終了コード: 0 成功（打ち切りも 0）／1 使い方・練習用でないホスト・探索できない役・台本の誤り／2 ログインできない／
 *   3 最初のページを開けない・forbid に当たった／4 Playwright・chromium が無い
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONST,
  EXIT,
  HIDE_ATTR,
  TorisetsuError,
  assertPathAllowed,
  fail,
  hideInitScript,
  launchBrowser,
  loadScenario,
  main,
  newPlainContext,
  normalizeForMatch,
  LINK_FORBID_NAME_WORDS,
  linkNameForbiddenWord,
  parseArgs,
  pathnameOf,
  practiceHostHint,
  practiceHosts,
  runSteps,
  isLoginButtonName,
  sameOriginHref,
  settle,
  studioDir,
  studioPaths,
  toHideCss,
  quotePath,
  restorePendingLedger,
  holdLedgerLock,
  readLedger,
  forbidButtons,
  forbidButtonHit,
  pagePathKey,
} from "./lib.mjs";

const SELF = fileURLToPath(import.meta.url);

/** リンクの文字と href の両方で見る禁止語（押すと何かが変わる操作の言葉） */
export const FORBID_WORDS = Object.freeze([
  "削除",
  "キャンセル",
  "ログアウト",
  "退会",
  "送信",
  "保存",
  "編集",
  "解除",
  "取消",
  "承認",
  "logout",
  "log-out",
  "signout",
  "sign-out",
  "delete",
  "remove",
  "cancel",
  "withdraw",
  "destroy",
]);
/**
 * リンク（a[href]）の名前で見る禁止語（0.3.0。旧=FORBID_WORDS を名前にも当てていた）。探索はリンクを押さずに href を
 * GET で開くだけなので、名前に「承認」「編集」などが入っていても辿る（画面を移るだけ）。名前で止めるのは、開いただけで
 * ログインが切れたり、退会・削除の手続きが始まったりする言葉だけ。href の path は今までどおり FORBID_WORDS・FORBID_PATH_WORDS で見る
 */
export { LINK_FORBID_NAME_WORDS }; // 0.3.4: 一覧は lib.mjs に移した（shoot・record のリンクの押す前の確かめと共有）
/** 探索が「ボタンではない操作」（controls）として、role 付きで書き出す役割（0.3.0） */
export const CONTROL_ROLES = Object.freeze(["combobox", "listbox", "checkbox", "switch", "radio", "tab", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "slider", "spinbutton", "searchbox", "treeitem"]);
/** href（pathname）だけで見る禁止語 */
export const FORBID_PATH_WORDS = Object.freeze(["/reset", "/checkout", "/unsubscribe", "/confirm", "/verify", "/sign-out", "/logout"]);

// --login-button で押してよい名前か（「ログイン」「login」「sign in」が入っているものだけ）。0.2.2 で lib へ移した
// （shoot・record が「確定を押しました」からログインのボタンを外すのにも使う）。ここからも今までどおり export する
export { isLoginButtonName };

/**
 * ARIA の写し（aria）を上限で切ったときの注記（0.3.1）。切れるのは aria だけで、見出し・リンク・ボタン・ボタンではない操作・入力欄の
 * 一覧は別に全部集めている（予行で、Claude が「ページの一番上までしか読み取れなかった」と報告した）
 */
export const ARIA_NOTE = `aria（画面の細かい中身の写し）は読み取りの上限 ${CONST.exploreAriaMaxBytes} バイトで途中までです。見出し・リンク・ボタン・ボタンではない操作・入力欄の一覧（headings・links・buttons・controls・fields）は画面の最後まで全部取れています`;

/** --press で押せる数の上限（選択肢を 1 つ選ぶ → 次の段へ進む、で足りる数） */
export const PRESS_MAX = 3;
/** --press のボタンが見えるまで待つ上限（見つからないボタンで長く止まらない。--timeout-ms が短ければそちら） */
const PRESS_TIMEOUT_MS = 10000;
/** --press で押したあとの待ち（押してから最低・画面が変わらない長さ・上限。ミリ秒） */
const PRESS_SETTLE = Object.freeze({ minMs: 1200, quietMs: 800, maxMs: 10000 });

/**
 * --press で押さないボタンの語（FORBID_WORDS に、押すと書き込み・確定・申し込みになるボタンの言葉を足したもの）。
 * 空白・括弧・全角半角はそろえ、英字は大文字小文字を区別せずに部分一致で比べる
 */
export const PRESS_FORBID_WORDS = Object.freeze([
  ...FORBID_WORDS,
  "確定",
  "登録",
  "申込",
  "申し込",
  "購入",
  "注文",
  "支払",
  "決済",
  "予約する",
  "取り消",
  "送る",
  "変更",
  "更新",
  "追加",
  "作成",
  "submit",
  "confirm",
  "register",
  "signup",
  "purchase",
  "order",
  "checkout",
  "pay",
  "save",
  "send",
  "update",
]);

/**
 * --press のボタンの名前が押さない語に当たるか（当たった語。当たらなければ ""）
 * @param {string} name
 * @param {any[]} [scenarioButtons] 台本の forbid.buttons（文字は部分一致・{ "exact": "…" } は名前が同じものだけ。1.35）
 */
export function pressForbiddenWord(name, scenarioButtons = []) {
  const n = normalizeForMatch(name).toLowerCase();
  for (const w of [...PRESS_FORBID_WORDS, ...scenarioButtons]) {
    if (w !== null && typeof w === "object") {
      if (forbidButtonHit(w, name)) return String(w.exact);
      continue;
    }
    const nw = normalizeForMatch(String(w)).toLowerCase();
    if (nw && n.includes(nw)) return String(w);
  }
  return "";
}

/**
 * 引数から --press の値を書いた順にすべて取り出す（parseArgs は同じキーを最後の 1 つにまとめるため、ここで数える）
 * @param {string[]} argv
 * @returns {(string | true)[]} 値が無い --press は true
 */
export function pressArgs(argv) {
  /** @type {(string | true)[]} */
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--press") {
      if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out.push(argv[++i]);
      else out.push(true);
    } else if (a.startsWith("--press=")) out.push(a.slice("--press=".length));
  }
  return out;
}

/**
 * 引数から --press（名前が完全一致）と --press-has（名前にその文字を含む最初の 1 つ・0.4.0）を書いた順に取り出す。
 * 名前が日やデータで変わるボタン（「12月10日 山田 10:00」のような予約の行）の小窓を探索で開くため
 * @param {string[]} argv
 * @returns {{ text: string | true, has: boolean }[]} 値が無いものは text: true
 */
export function pressSpecs(argv) {
  /** @type {{ text: string | true, has: boolean }[]} */
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--press" || a === "--press-has") {
      const has = a === "--press-has";
      if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) out.push({ text: argv[++i], has });
      else out.push({ text: true, has });
    } else if (a.startsWith("--press=")) out.push({ text: a.slice("--press=".length), has: false });
    else if (a.startsWith("--press-has=")) out.push({ text: a.slice("--press-has=".length), has: true });
  }
  return out;
}

/** 正規表現の特別な文字を、そのままの文字として扱えるようにする */
function escapeRe(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** 2 つの画面の大きさ（リンクを集めるのは desktop） */
export const EXPLORE_VIEWPORTS = Object.freeze({
  desktop: Object.freeze({ width: 1280, height: 800, scale: 1 }),
  mobile: Object.freeze({ width: 390, height: 844, scale: 1 }),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 長いランダムな区間（UUID 形・数字を含む 16 文字以上の英数字）か @param {string} seg */
export function isIdSegment(seg) {
  return UUID_RE.test(seg) || (/^[A-Za-z0-9]{16,}$/.test(seg) && /\d/.test(seg));
}

/** pathname を「同じ画面の形」にそろえる（長いランダムな区間は :id） @param {string} pathname */
export function normalizePath(pathname) {
  const p = pathnameOf(pathname);
  return p
    .split("/")
    .map((seg) => (seg && isIdSegment(seg) ? ":id" : seg))
    .join("/");
}

/**
 * 禁止語に当たるか（当たった語。当たらなければ ""）
 * @param {string} name リンクの名前
 * @param {string} pathname
 */
export function forbiddenWord(name, pathname) {
  const n = normalizeForMatch(name).toLowerCase();
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    // 読めない % はそのまま比べる
  }
  p = p.toLowerCase();
  for (const w of FORBID_WORDS) {
    const lw = w.toLowerCase();
    if (n.includes(normalizeForMatch(lw)) || p.includes(lw)) return w;
  }
  for (const w of FORBID_PATH_WORDS) if (p.includes(w)) return w;
  return "";
}

/**
 * リンクを辿らない語に当たるか（0.3.0。当たった語。当たらなければ ""）。名前は LINK_FORBID_NAME_WORDS だけ、
 * href の path は FORBID_WORDS と FORBID_PATH_WORDS（forbiddenWord と同じ）で見る
 * @param {string} name リンクの名前
 * @param {string} pathname
 */
export function linkForbiddenWord(name, pathname) {
  return linkNameForbiddenWord(name) || forbiddenWord("", pathname);
}

/**
 * リンク 1 本を辿るかどうか決める（ページの中の値だけで決まる。ここでは要求を出さない）
 * @param {{ href: string, name: string, download?: boolean }} link href は属性の値そのまま
 * @param {{ pageUrl: string, origin: string, scenario?: any }} ctx
 * @returns {{ follow: string, path: string } | { skip: string, path?: string }} follow は開く pathname・path はそろえた形（skip では台本の forbid に当たったときだけ path を付ける）
 */
export function classifyLink(link, ctx) {
  const raw = String(link.href ?? "").trim();
  if (!raw) return { skip: "href が空" };
  if (raw.startsWith("#")) return { skip: "ページ内の移動（#）" };
  if (/^(mailto|tel|javascript|data|blob):/i.test(raw)) return { skip: "メール・電話・スクリプトのリンク" };
  if (link.download) return { skip: "ダウンロード（download 属性）" };
  let u;
  try {
    u = new URL(raw, ctx.pageUrl);
  } catch {
    return { skip: "URL として読めない" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { skip: "メール・電話・スクリプトのリンク" };
  if (u.origin !== ctx.origin) return { skip: "アプリの外" };
  if (u.search) return { skip: "クエリ付き（?）" };
  const lower = u.pathname.toLowerCase();
  if (lower.includes("/api/") || lower.endsWith("/api")) return { skip: "/api/ 配下" };
  if (lower.includes("/auth/") || lower.endsWith("/auth")) return { skip: "/auth/ 配下" };
  const w = linkForbiddenWord(link.name, u.pathname);
  if (w) return { skip: `禁止語「${w}」` };
  if (ctx.scenario) {
    try {
      assertPathAllowed(ctx.scenario, u.pathname, "explore");
    } catch (e) {
      if (e instanceof TorisetsuError && e.forbid) return { skip: "forbid（台本の開かないページ）", path: normalizePath(u.pathname) };
      throw e;
    }
  }
  return { follow: u.pathname, path: normalizePath(u.pathname) };
}

/** ARIA スナップショットからリンク先（/url: の行）を落とす（クエリの合鍵を残さない） @param {string} text */
export function scrubAria(text) {
  const lines = String(text ?? "")
    .split("\n")
    .filter((l) => !/^\s*-\s*\/url:/.test(l));
  const indent = (l) => /^\s*/.exec(l)[0].length;
  // 子の行（/url:）を落として子が無くなった「- link "名前":」の末尾の : を外す
  return lines.map((l, i) => (l.endsWith(":") && (i + 1 >= lines.length || indent(lines[i + 1]) <= indent(l)) ? l.slice(0, -1) : l)).join("\n");
}

/**
 * バイト数の上限で行ごとに切る
 * @param {string} text
 * @param {number} [max]
 * @returns {{ aria: string, truncated: boolean, bytes: number }}
 */
export function truncateAria(text, max = CONST.exploreAriaMaxBytes) {
  const full = String(text ?? "");
  const bytes = Buffer.byteLength(full, "utf8");
  if (bytes <= max) return { aria: full, truncated: false, bytes };
  const out = [];
  let used = 0;
  for (const line of full.split("\n")) {
    const b = Buffer.byteLength(line, "utf8") + 1;
    if (used + b > max) break;
    out.push(line);
    used += b;
  }
  let aria = out.join("\n");
  // 1 行目だけで上限を超えるときは文字単位で切る
  if (!aria) {
    let s = "";
    for (const ch of full) {
      if (Buffer.byteLength(s + ch, "utf8") > max) break;
      s += ch;
    }
    aria = s;
  }
  return { aria, truncated: true, bytes };
}

/** ファイル名に使う短い名前 @param {string} p そろえた pathname */
export function slugOf(p) {
  if (p === "/" || p === "") return "top";
  const s = p
    .replace(/:id/g, "id")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s || "page";
}

/** @param {string | true | undefined} v @param {number} def @param {number} min @param {number} max @param {string} name */
function intOpt(v, def, min, max, name) {
  if (v === undefined) return def;
  const n = Number(v);
  if (v === true || !Number.isInteger(n) || n < min || n > max) fail(EXIT.USAGE, `--${name} は ${min}〜${max} の整数で書いてください（いま: ${String(v)}）`);
  return n;
}

/** 空の画面（about:blank）へ移す。遅れて来るエラーの画面に割り込まれたら 1 回だけやり直す @param {any} page */
async function toBlank(page) {
  for (let i = 0; i < 2; i++) {
    try {
      await page.goto("about:blank", { timeout: 5000 });
      return;
    } catch {
      await page.waitForTimeout(200).catch(() => {});
    }
  }
}

/**
 * 同じ名前のリンク・ボタンの数（0.2.3）。shoot が対象を数えるのと同じく、見えていて aria-hidden の中にないものだけ数える。
 * lists は同じ画面を幅を変えて集めたもの（desktop・mobile）。名前ごとに多いほうの数を返す
 * @param {{ name: string, hid?: boolean }[][]} lists
 * @returns {Map<string, number>}
 */
export function nameCounts(lists) {
  /** @type {Map<string, number>} */
  const out = new Map();
  for (const list of lists) {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const x of list) if (!x.hid && x.name) m.set(x.name, (m.get(x.name) ?? 0) + 1);
    for (const [k, v] of m) out.set(k, Math.max(out.get(k) ?? 0, v));
  }
  return out;
}

/**
 * 名前の同じリンクを 1 つにまとめる（名前だけを残す。href はファイルに書かない）。同じ名前が 2 つ以上見えていれば count を付ける
 * @param {{ name: string }[]} links
 * @param {Map<string, number>} counts nameCounts の戻り値
 * @returns {{ name: string, count?: number }[]}
 */
export function groupLinks(links, counts) {
  /** @type {{ name: string, count?: number }[]} */
  const out = [];
  for (const l of links) {
    if (out.some((x) => x.name === l.name)) continue;
    const c = counts.get(l.name) ?? 0;
    out.push(c >= 2 ? { name: l.name, count: c } : { name: l.name });
  }
  return out;
}

/**
 * 探索で開いたページのリンクから、その役のメニュー（ナビゲーションのリンク）を決める（0.3.6）。
 * メニューとみなすのは、辿れるリンク（壊す語・?・/api/・/auth/・アプリの外・台本の forbid.paths は辿らないので入らない）のうち、
 * ナビゲーション（nav・header・aside）の中にあるもの、または、フッターの外で、開いたページの半分以上（2 ページ以上）に出るもの。
 * フッターの中だけのリンク（利用規約・プライバシーポリシーなど）は入れない。同じ行き先は 1 つにまとめる（名前は nav の中のリンクを優先。なければ最初の名前。
 * 1.35: 末尾の /index.html・.html・/ の違いは同じ行き先。開いたかも同じそろえ方で見る）
 * @param {{ name: string, nav?: boolean, core?: boolean, foot?: boolean, hid?: boolean, path: string | null }[][]} perPage 開いたページごとのリンク（path は辿る行き先。辿らないものは null）
 * @param {string[]} openedPaths 開いたページの path
 * @returns {{ name: string, path: string, opened: boolean }[]}
 */
export function menusOf(perPage, openedPaths) {
  /** @type {Map<string, { name: string, path: string, nav: boolean, pages: number }>} */
  const by = new Map();
  for (const links of perPage) {
    /** @type {Set<string>} */
    const seenHere = new Set();
    for (const l of links) {
      if (!l || l.hid || !l.name || !l.path) continue;
      let m = by.get(l.name);
      if (!m) {
        m = { name: l.name, path: l.path, nav: false, core: false, pages: 0 };
        by.set(l.name, m);
      }
      if (l.nav) m.nav = true;
      if (l.core) m.core = true;
      if (!l.foot && !seenHere.has(l.name)) {
        seenHere.add(l.name);
        m.pages++;
      }
    }
  }
  const need = Math.max(2, Math.ceil(perPage.length / 2));
  /** @type {{ name: string, path: string, opened: boolean }[]} */
  const out = [];
  /** 同じ行き先の名前を、nav の中のリンク（core）を優先して選ぶ（header のロゴより「ダッシュボード」） */
  const keep = new Map();
  for (const m of by.values()) {
    if (!(m.nav || m.pages >= need)) continue;
    // 1.35 T9: 静的な配信の /x と /x.html（/x/ と /x/index.html）は同じ行き先（pagePathKey でそろえる）
    const key = pagePathKey(m.path);
    const had = keep.get(key);
    if (!had) keep.set(key, { m, at: keep.size });
    else if (m.core && !had.m.core) keep.set(key, { m, at: had.at });
  }
  const openedKeys = new Set(openedPaths.map(pagePathKey));
  for (const { m } of [...keep.values()].sort((a, b) => a.at - b.at)) out.push({ name: m.name, path: m.path, opened: openedKeys.has(pagePathKey(m.path)) });
  return out;
}

/**
 * 名前の同じボタンを 1 つにまとめる。disabled は全部が押せないときだけ true。同じ名前が 2 つ以上見えていれば count を付ける
 * @param {{ name: string, disabled: boolean }[]} buttons
 * @param {Map<string, number>} counts nameCounts の戻り値
 * @returns {{ name: string, disabled: boolean, count?: number }[]}
 */
export function groupButtons(buttons, counts) {
  /** @type {{ name: string, disabled: boolean, count?: number }[]} */
  const out = [];
  for (const b of buttons) {
    const had = out.find((x) => x.name === b.name);
    if (had) {
      had.disabled = had.disabled && b.disabled;
      continue;
    }
    const c = counts.get(b.name) ?? 0;
    out.push(c >= 2 ? { name: b.name, disabled: b.disabled, count: c } : { name: b.name, disabled: b.disabled });
  }
  return out;
}

/** CONTROL_ROLES の要素を集めるセレクタ（collectInPage に渡す） */
export const CONTROL_SELECTOR = CONTROL_ROLES.map((r) => `[role="${r}"]`).join(", ");

/**
 * 同じ role と名前の操作（controls）を 1 つにまとめる。disabled は全部が押せないときだけ true。同じものが 2 つ以上見えていれば count
 * value（0.3.1）は選択欄の選んでいる値（名前ではない）。同じ名前の 1 つ目の値を残す
 * @param {{ role: string, name: string, value?: string, disabled: boolean }[]} controls
 * @param {{ role: string, name: string, hid?: boolean }[][]} lists 数えるもの（desktop・mobile）
 * @returns {{ role: string, name: string, value?: string, disabled: boolean, count?: number }[]}
 */
export function groupControls(controls, lists) {
  const counts = nameCounts(lists.map((l) => l.map((c) => ({ name: `${c.role}\u0000${c.name}`, hid: c.hid }))));
  /** @type {{ role: string, name: string, value?: string, disabled: boolean, count?: number }[]} */
  const out = [];
  for (const c of controls) {
    const had = out.find((x) => x.role === c.role && x.name === c.name);
    if (had) {
      had.disabled = had.disabled && c.disabled;
      continue;
    }
    const n = counts.get(`${c.role}\u0000${c.name}`) ?? 0;
    /** @type {{ role: string, name: string, value?: string, disabled: boolean, count?: number }} */
    const o = { role: c.role, name: c.name };
    if (typeof c.value === "string" && c.value) o.value = c.value;
    o.disabled = c.disabled;
    if (n >= 2) o.count = n;
    out.push(o);
  }
  return out;
}

/**
 * ページの中で動く: 見えているリンク・ボタン・ボタンではない操作（controls）・入力欄・見出しを集める（押さない・入れない。読むだけ）
 * @param {string} controlSelector CONTROL_SELECTOR
 */
function collectInPage(controlSelector) {
  const vis = (el) => {
    if (!el.isConnected) return false;
    const r = el.getBoundingClientRect();
    // Playwright の isVisible と同じく、幅か高さのどちらかが 0 なら見えていないとする（shoot が数える数え方に合わせる。0.2.3）
    if (!(r.width > 0 && r.height > 0)) return false;
    return typeof el.checkVisibility === "function" ? el.checkVisibility({ visibilityProperty: true }) : true;
  };
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const byIds = (ids) =>
    String(ids)
      .split(/\s+/)
      .map((id) => (document.getElementById(id) || {}).textContent || "")
      .join(" ");
  const textWithoutControls = (el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll("input, select, textarea, option").forEach((n) => n.remove());
    return c.textContent || "";
  };
  const nameOf = (el) =>
    clean(el.getAttribute("aria-label")) ||
    (el.getAttribute("aria-labelledby") ? clean(byIds(el.getAttribute("aria-labelledby"))) : "") ||
    clean(el.innerText) ||
    // 0.3.0: 中に文字の無い部品（<button role="radio"> と <label for> の組など）は、label の文字が名前になる（getByRole と同じ）
    clean(Array.from(el.labels || []).map(textWithoutControls).join(" ")) ||
    clean(el.getAttribute("title")) ||
    clean(Array.from(el.querySelectorAll("img[alt]")).map((i) => i.getAttribute("alt")).join(" ")) ||
    clean(el.value);
  // hid: aria-hidden="true" の中にある（Playwright の getByRole が数えない＝shoot の対象にならない。同じ名前の数に入れない）
  const hid = (el) => !!el.closest('[aria-hidden="true"]');
  // 0.3.0: 要素の ARIA の role（role 属性の最初の語）。<button role="combobox"> のような要素は、Playwright の getByRole では
  // button ではなく combobox で見つかるので、ボタンとして書き出さず controls に role 付きで出す
  const roleAttr = (el) => String(el.getAttribute("role") || "").trim().split(/\s+/)[0].toLowerCase();
  const disabledOf = (el) => el.disabled === true || el.getAttribute("aria-disabled") === "true";
  const links = Array.from(document.querySelectorAll("a[href]"))
    .filter(vis)
    .map((a) => {
      const r = roleAttr(a);
      // 0.3.6: メニュー（ナビゲーション）の中か・フッターの中か（summary.json の menus を決める。ファイルの links には書かない）
      const nav = !!a.closest('nav, [role="navigation"], header, [role="banner"], aside, [role="complementary"]');
      const foot = !!a.closest('footer, [role="contentinfo"]');
      return { name: nameOf(a), href: a.getAttribute("href") || "", download: a.hasAttribute("download"), hid: hid(a), nav: nav && !foot, core: !foot && !!a.closest('nav, [role="navigation"]'), foot, ...(r && r !== "link" ? { role: r } : {}) };
    });
  const buttons = [];
  const controls = [];
  for (const b of Array.from(document.querySelectorAll('button, [role="button"], input[type="submit"], input[type="button"], input[type="reset"]')).filter(vis)) {
    const r = roleAttr(b);
    if (r && r !== "button") continue; // role の付いたもの（combobox・tab・radio・checkbox・switch など）は下の controls で集める
    buttons.push({ name: nameOf(b), disabled: disabledOf(b), hid: hid(b) });
  }
  // 0.3.1: 中身の文字から名前を取らない role（選択欄・入力欄・つまみ）。Playwright の getByRole(role, { name }) は、これらの名前を
  // aria-label・aria-labelledby・<label>・title からだけ取る（中の文字＝選んでいる値は名前にならない）。探索の名前もそれに合わせ、
  // 選んでいる値は value に分けて出す（台本の対象の name に value を書くと、shoot が見つけられない）
  const NO_CONTENT_NAME = ["combobox", "listbox", "searchbox", "slider", "spinbutton", "textbox"];
  const authorName = (el) =>
    clean(el.getAttribute("aria-label")) ||
    (el.getAttribute("aria-labelledby") ? clean(byIds(el.getAttribute("aria-labelledby"))) : "") ||
    clean(Array.from(el.labels || []).map(textWithoutControls).join(" ")) ||
    clean(el.getAttribute("title"));
  for (const el of Array.from(document.querySelectorAll(controlSelector)).filter(vis)) {
    if (el.matches("a[href]")) continue; // リンクは links に出す（role も付く）
    const r = roleAttr(el);
    if (NO_CONTENT_NAME.includes(r)) {
      const name = authorName(el);
      const value = clean(el instanceof HTMLElement ? el.innerText : el.textContent) || clean(el.value);
      controls.push({ role: r, name, ...(value && value !== name ? { value } : {}), disabled: disabledOf(el), hid: hid(el) });
      continue;
    }
    controls.push({ role: r, name: nameOf(el), disabled: disabledOf(el), hid: hid(el) });
  }
  // role 属性の無い HTML の選ぶ部品（select・チェック・ラジオ）も、Playwright の getByRole で見つかる role で出す（入力欄の一覧 fields にも出る）
  const implicitRole = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "select") return el.multiple || Number(el.getAttribute("size") || 0) > 1 ? "listbox" : "combobox";
    const t = String(el.getAttribute("type") || "").toLowerCase();
    return t === "checkbox" || t === "radio" ? t : "";
  };
  for (const el of Array.from(document.querySelectorAll('select:not([role]), input[type="checkbox"]:not([role]), input[type="radio"]:not([role])'))) {
    if (!vis(el) && !Array.from(el.labels || []).some(vis)) continue;
    const r = implicitRole(el);
    if (!r) continue;
    const name = authorName(el);
    // select の選んでいる値（0.3.1。名前ではない）
    const value = el.tagName.toLowerCase() === "select" ? clean(el.selectedOptions?.[0]?.textContent) : "";
    controls.push({ role: r, name, ...(value && value !== name ? { value } : {}), disabled: disabledOf(el), hid: hid(el) });
  }
  const fields = Array.from(document.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="reset"]):not([type="image"]), select, textarea'))
    .filter((f) => vis(f) || Array.from(f.labels || []).some(vis))
    .map((f) => {
      const tag = f.tagName.toLowerCase();
      const label =
        clean(f.getAttribute("aria-label")) ||
        (f.getAttribute("aria-labelledby") ? clean(byIds(f.getAttribute("aria-labelledby"))) : "") ||
        clean(Array.from(f.labels || []).map(textWithoutControls).join(" "));
      /** @type {Record<string, string>} */
      const o = { type: tag === "input" ? (f.getAttribute("type") || "text").toLowerCase() : tag };
      if (label) o.label = label;
      const ph = clean(f.getAttribute("placeholder"));
      if (ph) o.placeholder = ph;
      const nm = clean(f.getAttribute("name"));
      if (nm) o.name = nm;
      return o;
    });
  const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]'))
    .filter(vis)
    .map((h) => clean(h.innerText))
    .filter(Boolean);
  return { title: clean(document.title), links, buttons, controls, fields, headings };
}

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function explore(argv) {
  const t0 = Date.now();
  const { opts } = parseArgs(argv);
  const usage =
    "使い方: node <torisetsu>/scripts/explore.mjs --url <URL>（ログイン前）か --role <役> [--start <path>]（台本の login で入る）か --login-path <path> --login-button <ボタンの名前> --as <名前> [--url <URL>] [--start <path>]（ログインのボタンを 1 回だけ押して入る）。どれにも [--press <ボタンの名前>]（最大 3 回・書いた順に押して先の画面を記録）を足せる。名前が日やデータで変わるボタンは [--press-has <名前に含まれる文字>]（その文字を含む最初の 1 つ）。共通: [--studio <作業フォルダ>] [--max-pages 24] [--depth 3] [--budget-sec 120]";
  const hasUrl = typeof opts.url === "string" && opts.url !== "";
  const hasRole = typeof opts.role === "string" && opts.role !== "";
  const hasPress = opts["login-path"] !== undefined || opts["login-button"] !== undefined || opts.as !== undefined;
  /** ログインのボタンを 1 回だけ押す入り方（--login-path・--login-button・--as） @type {{ path: string, button: string } | null} */
  let press = null;
  if (hasPress) {
    if (hasRole) fail(EXIT.USAGE, `--login-path・--login-button・--as は --role と一緒には使えません。${usage}`);
    const lp = opts["login-path"];
    const lb = opts["login-button"];
    const as = opts.as;
    if (typeof lp !== "string" || !lp.startsWith("/") || /[?#]/.test(lp)) fail(EXIT.USAGE, `--login-path は / で始まる path（? と # なし）で書いてください（いま: ${String(lp)}）。${usage}`);
    if (typeof lb !== "string" || !lb.trim()) fail(EXIT.USAGE, `--login-button に押すボタンの名前を書いてください。${usage}`);
    if (typeof as !== "string" || !as.trim()) fail(EXIT.USAGE, `--as に結果の名前（例: admin）を書いてください。${usage}`);
    // 0.3.3: 人の名前のデモのログインのボタン（例「<役> <名前>」）は止めたまま、台本の役の login で入る次の一手を添える
    if (!isLoginButtonName(lb)) {
      fail(
        EXIT.USAGE,
        `--login-button「${lb}」は押せません。押せるのは名前に「ログイン」「login」「sign in」が入ったボタンだけです`,
        "デモのログインのボタンの名前に『ログイン』が無いときは、台本の役の login にそのボタンを押す手順を書き、validate を通してから `explore.mjs --role <役>` で探索してください",
      );
    }
    press = { path: lp, button: lb };
  } else if (hasUrl === hasRole) {
    fail(EXIT.USAGE, `--url と --role のどちらか 1 つを指定してください。${usage}`);
  }
  if (opts.start !== undefined && !hasRole && !press) fail(EXIT.USAGE, `--start は --role か --login-path と一緒に使います。${usage}`);
  // --press（書いた順に押すボタン。最大 PRESS_MAX）。名前の確かめはブラウザを開く前に全部済ませる
  const pressList = pressSpecs(argv);
  if (pressList.length > PRESS_MAX) fail(EXIT.USAGE, `--press は ${PRESS_MAX} 回までです（いま ${pressList.length} 回）。--press-has も合わせて数えます。選択肢を 1 つ選ぶ → 次の段へ進む、の順で書いてください`);
  for (const p of pressList) if (p.text === true || !String(p.text).trim()) fail(EXIT.USAGE, `${p.has ? "--press-has に、押すボタンの名前に含まれる文字" : "--press に押すボタンの名前"}を書いてください。${usage}`);
  /** @type {string[]} */
  const pressNames = pressList.map((p) => String(p.text));
  const pressHas = pressList.map((p) => p.has);
  const pressMode = pressNames.length > 0;
  // --press のときはリンクを辿らない（開くのは最初の 1 ページだけ。押したあとの画面は press に記録する）
  const maxPages = pressMode ? 1 : intOpt(opts["max-pages"], CONST.exploreMaxPages, 1, 50, "max-pages");
  const depth = pressMode ? 0 : intOpt(opts.depth, CONST.exploreDepth, 0, 10, "depth");
  const budgetSec = intOpt(opts["budget-sec"], CONST.exploreBudgetSec, 5, 600, "budget-sec");
  // 待ちの上限（ログインの手順でボタンが出るまで待つ時間）。道具のテスト用。既定 45000
  const timeoutMs = intOpt(opts["timeout-ms"], CONST.defaultTimeoutMs, 500, 600000, "timeout-ms");
  const studio = studioDir(opts);
  const hosts = practiceHosts(studio);
  // 0.3.0: 一覧に足すのは Claude が黙ってではなく、依頼主に聞いて「テスト・デモ用」と答えたときだけ（作業フォルダの一覧に）
  const hostHint = practiceHostHint(studio);

  /** @type {any} */
  let scenario = null;
  /** @type {any} */
  let role = null;
  let roleName = "guest";
  /** @type {URL} */
  let startUrl;
  if (hasUrl) {
    let u;
    try {
      u = new URL(String(opts.url));
    } catch {
      fail(EXIT.USAGE, `--url を URL として読めません: ${String(opts.url)}`, "https://… の形で書いてください");
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") fail(EXIT.USAGE, "--url は https://… か http://… の形で書いてください");
    if (!hosts.includes(u.hostname.toLowerCase())) fail(EXIT.USAGE, `ホスト ${u.hostname} は練習用の一覧（references/practice-hosts.json と、作業フォルダの practice-hosts.json）にありません。1 ページも開いていません`, hostHint);
    if (u.search) fail(EXIT.USAGE, "クエリ（?）の付いた URL からは始めません。? より前だけを --url に書いてください");
    u.hash = "";
    startUrl = u;
  } else if (press && !fs.existsSync(studioPaths(studio).scenario)) {
    // 0.3.1: 台本を書く前の --login-path（--url なし）は、段階 1（--url）で探索した URL のオリジンを使う。
    // SKILL の順（ログインの前 → ログインのボタンで入る → 台本）のまま、1 回で通るように
    const guest = path.join(studioPaths(studio).work, "explore", "guest", "summary.json");
    let origin0 = "";
    try {
      origin0 = String(JSON.parse(fs.readFileSync(guest, "utf8"))?.origin ?? "");
    } catch {
      origin0 = "";
    }
    let u;
    try {
      u = new URL(origin0);
    } catch {
      fail(EXIT.USAGE, "台本がまだ無いので、どのアプリを開くか分かりません（--login-path に --url がありません）", `--url <アプリの URL> を足して打ってください（例 node ${quotePath(SELF)} --url <URL> --login-path ${press.path} --login-button "${press.button}" --as ${String(opts.as)}）`);
    }
    if (!hosts.includes(u.hostname.toLowerCase())) fail(EXIT.USAGE, `ホスト ${u.hostname} は練習用の一覧（references/practice-hosts.json と、作業フォルダの practice-hosts.json）にありません。1 ページも開いていません`, hostHint);
    startUrl = new URL("/", u);
  } else {
    // 台本の app.baseUrl・hide・forbid を使う（--role は必須。--login-path で --url が無いときも台本から読む）
    scenario = loadScenario(studioPaths(studio).scenario);
    const base = new URL(scenario.app.baseUrl);
    if (!hosts.includes(base.hostname.toLowerCase())) fail(EXIT.USAGE, `ホスト ${base.hostname} は練習用の一覧（references/practice-hosts.json と、作業フォルダの practice-hosts.json）にありません。1 ページも開いていません`, hostHint);
    if (hasRole) {
      roleName = String(opts.role);
      role = scenario.roles?.[roleName];
      if (!role || roleName === "_note") fail(EXIT.USAGE, `役「${roleName}」が台本の roles にありません（ある役: ${Object.keys(scenario.roles ?? {}).filter((k) => k !== "_note").join("・")}）`);
      if ((role.login ?? []).some((st) => st?.do === "hrefFrom")) {
        fail(EXIT.USAGE, `この役は探索できません（役「${roleName}」は hrefFrom で入る役です）。--login-path と --login-button で、ログイン画面のボタンから入ってください`);
      }
    }
    startUrl = base;
  }
  if (press) roleName = String(opts.as);
  if (opts.start !== undefined) {
    const s = String(opts.start);
    if (opts.start === true || !s.startsWith("/") || /[?#]/.test(s)) fail(EXIT.USAGE, `--start は / で始まる path（? と # なし）で書いてください（いま: ${s}）`);
    const u = sameOriginHref(startUrl.href, s, "--start");
    if (scenario) assertPathAllowed(scenario, u.pathname, "--start");
    startUrl = u;
  }
  if (press && scenario) assertPathAllowed(scenario, sameOriginHref(startUrl.href, press.path, "--login-path").pathname, "--login-path");
  if (!/^[A-Za-z0-9_-]+$/.test(roleName)) fail(EXIT.USAGE, `役の名前「${roleName}」は英数字・_・- だけにしてください（フォルダ名に使います）`);
  const scenarioButtons = forbidButtons(scenario);
  for (const name of pressNames) {
    const w = pressForbiddenWord(name, scenarioButtons);
    if (w) fail(EXIT.USAGE, `--press${pressHas[pressNames.indexOf(name)] ? "-has" : ""}「${name}」は押せません（押さない語「${w}」が入っています）。確定・送信・保存・登録・キャンセル・削除などのボタンは、探索では押しません`, "台本では forbid.buttons に書いて、枠（marks）と文で説明してください");
  }
  const origin = startUrl.origin;

  // 1.35: 控え帳の鍵（work/created.lock）を、走り始めてから終わりまで持つ（控え帳が無くても。操作して見せる record が一時データを
  // 作っている間に、同じアプリを同時に動かして見ないため）。控え戻しもこの鍵の中で行う。終わりと失敗のときに外す（プロセスの終わりにも外す）
  const releaseLock = holdLedgerLock(studio);
  let browser;
  try {
    // 0.4.0 E: 前の回の控え（操作して見せたまま戻せなかったもの）が残っていれば、開く前に戻す（済むまで先に進まない）
    if (readLedger(studio).length) {
      const sp = studioPaths(studio).scenario;
      await restorePendingLedger(studio, scenario ?? (fs.existsSync(sp) ? loadScenario(sp) : null));
    }
    ({ browser } = await launchBrowser(studio));
  } catch (e) {
    releaseLock();
    throw e;
  }
  /** 結果を書くフォルダ（--press のときは、段階 2 の結果を消さないよう別のフォルダ。ログインのあとに決める） */
  let outDir = path.join(studioPaths(studio).work, "explore", roleName);
  /** @type {{ method: string, path: string }[]} */
  const loginRequests = [];
  /** @type {{ method: string, path: string, page: string }[]} */
  const blocked = [];
  let loginGrant = false;
  /** いま開いているページの path（止めた要求をどのページで出たかに付ける） */
  let currentPage = "(ログイン)";
  /** いまの page.goto で、route が画面の移動を止めた理由 */
  let navBlockReason = "";

  try {
    const context = await newPlainContext(browser, EXPLORE_VIEWPORTS.desktop, { serviceWorkers: "block", timeoutMs });
    // ページを開く前に壁を張る（最初の 1 要求から効く）
    await context.routeWebSocket("**", (ws) => ws.close());
    await context.route("**/*", async (route) => {
      const rq = route.request();
      let u;
      try {
        u = new URL(rq.url());
      } catch {
        return route.abort().catch(() => {});
      }
      const isNav = rq.isNavigationRequest();
      if (isNav && u.origin !== origin) {
        navBlockReason = "外へ移動";
        return route.abort().catch(() => {});
      }
      const method = rq.method().toUpperCase();
      if (method !== "GET" && method !== "HEAD") {
        if (loginGrant) {
          loginRequests.push({ method, path: u.origin === origin ? pathnameOf(u.pathname) : `${u.origin}${pathnameOf(u.pathname)}` });
          return route.continue().catch(() => {});
        }
        blocked.push({ method, path: u.origin === origin ? normalizePath(u.pathname) : u.origin, page: currentPage });
        if (isNav) navBlockReason = "書き込みの要求";
        return route.abort().catch(() => {});
      }
      if (!isNav) return route.continue().catch(() => {});
      // 画面の移動（GET）: リダイレクトを自分で 1 回ずつ確かめる（別オリジンへ向かうものはここで止める）
      let mainFrame = true;
      try {
        mainFrame = rq.frame().parentFrame() === null;
      } catch {
        mainFrame = true;
      }
      try {
        const resp = await route.fetch({ maxRedirects: 0, timeout: CONST.navTimeoutMs });
        const status = resp.status();
        const loc = resp.headers()["location"];
        if (status >= 300 && status < 400 && loc) {
          let to;
          try {
            to = new URL(loc, u);
          } catch {
            navBlockReason = "読めないリダイレクト";
            return route.abort().catch(() => {});
          }
          if (to.origin !== origin) {
            navBlockReason = "外へ移動";
            return route.abort().catch(() => {});
          }
        } else if (mainFrame && status < 300) {
          const ct = String(resp.headers()["content-type"] ?? "").toLowerCase();
          if (ct && !ct.includes("text/html") && !ct.includes("application/xhtml")) {
            navBlockReason = `html でない（${ct.split(";")[0].trim()}）`;
            return route.abort().catch(() => {});
          }
        }
        return route.fulfill({ response: resp }).catch(() => {});
      } catch {
        navBlockReason = "開けない（応答なし）";
        return route.abort().catch(() => {});
      }
    });
    if (scenario) await context.addInitScript(hideInitScript, { css: toHideCss(scenario.hide), attr: HIDE_ATTR });
    const page = await context.newPage();

    /**
     * いまの画面の事実を集めて、小さなスクショを 2 枚（desktop・mobile）撮る（押さない・入れない。読むだけ）。
     * あとから描かれる部分（画面の中で取りに行く一覧・遅れて出るリンク）も拾う。待ちには上限を付ける
     * @param {string} base ファイル名（pages/ の下・拡張子なし）
     */
    const snapPage = async (base) => {
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
      await settle(page);
      const facts = await page.evaluate(collectInPage, CONTROL_SELECTOR);
      const ariaRaw = await page
        .locator("body")
        .ariaSnapshot({ timeout: 10000 })
        .catch(() => "");
      const { aria, truncated, bytes } = truncateAria(scrubAria(ariaRaw));
      const shots = { desktop: `pages/${base}.desktop.jpg`, mobile: `pages/${base}.mobile.jpg` };
      await page.screenshot({ path: path.join(outDir, shots.desktop), type: "jpeg", quality: 60 });
      await page.setViewportSize({ width: EXPLORE_VIEWPORTS.mobile.width, height: EXPLORE_VIEWPORTS.mobile.height });
      await settle(page, { timeoutMs: 2000 });
      await page.screenshot({ path: path.join(outDir, shots.mobile), type: "jpeg", quality: 60 });
      // 同じ名前の数は mobile の幅でも数える（スマホの幅でだけ出る下の固定のボタンなど。0.2.3）
      const mobileFacts = await page.evaluate(collectInPage, CONTROL_SELECTOR).catch(() => ({ links: [], buttons: [], controls: [] }));
      await page.setViewportSize({ width: EXPLORE_VIEWPORTS.desktop.width, height: EXPLORE_VIEWPORTS.desktop.height });
      const linkList = groupLinks(facts.links, nameCounts([facts.links, mobileFacts.links]));
      // role の付いたリンク（<a role="tab" href> など）は、名前の一覧に role を残す（台本は role のとおりに書く）
      for (const l of linkList) {
        const src = facts.links.find((x) => x.name === l.name && x.role);
        if (src) l.role = src.role;
      }
      const buttonList = groupButtons(facts.buttons, nameCounts([facts.buttons, mobileFacts.buttons]));
      const controlList = groupControls(facts.controls, [facts.controls, mobileFacts.controls ?? []]);
      return { facts, linkList, buttonList, controlList, aria, truncated, bytes, shots };
    };

    // 段階 2: 台本の login だけを実行する（state・session.json は書かない）
    if (role) {
      loginGrant = true;
      try {
        await runSteps(page, role.login, { scenario, studio, role: roleName, vars: {}, inLogin: true, browser, timeoutMs, where: `roles.${roleName}.login` });
      } catch (e) {
        if (e instanceof TorisetsuError && !e.forbid && e.code === EXIT.FAIL) {
          fail(EXIT.LOGIN, `役「${roleName}」でログインできません: ${e.message}`, e.hint ?? "台本の login がアプリの今の画面と合っているか確かめてください");
        }
        throw e;
      } finally {
        loginGrant = false;
      }
    }
    // ログインのボタンを 1 回だけ押す（押すのはここの 1 回だけ。GET 以外を通すのも、この 1 回の直後だけ）
    let pressLanding = "";
    if (press) {
      const pressSc = {
        app: { baseUrl: `${origin}/` },
        forbid: { buttons: [], paths: scenario?.forbid?.paths ?? [], viewOnly: scenario?.forbid?.viewOnly ?? [] },
        hide: [],
      };
      const loginUrl = sameOriginHref(`${origin}/`, press.path, "--login-path");
      try {
        await runSteps(page, [{ do: "goto", path: loginUrl.pathname }], { scenario: pressSc, studio, vars: {}, timeoutMs, where: "--login-path" });
        loginGrant = true;
        await runSteps(page, [{ do: "click", target: { role: "button", name: press.button } }], { scenario: pressSc, studio, vars: {}, timeoutMs, where: "--login-button" });
        // 押したあとの要求（ログインの送信）と画面の移動が終わるまで待ってから閉じる
        await page.waitForURL((u) => u.pathname !== loginUrl.pathname, { timeout: 15000 }).catch(() => {});
        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        await settle(page);
      } catch (e) {
        if (e instanceof TorisetsuError && !e.forbid && e.code === EXIT.FAIL) {
          fail(EXIT.LOGIN, `ボタン「${press.button}」でログインできません: ${e.message}`, "--login-path の画面にその名前のボタンが 1 つだけあるか（名前は完全一致）、段階 1 の summary.json の buttons で確かめてください");
        }
        throw e;
      } finally {
        loginGrant = false;
      }
      pressLanding = normalizePath(new URL(page.url()).pathname);
    }
    if ((role || press) && opts.start === undefined) {
      // ログインのあとに着いた画面から辿る
      const now = new URL(page.url());
      if (now.origin === origin) startUrl = new URL(now.pathname, origin);
    }
    if (pressMode) outDir = path.join(studioPaths(studio).work, "explore", `${roleName}-press-${slugOf(normalizePath(startUrl.pathname))}`);

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(path.join(outDir, "pages"), { recursive: true });

    const deadline = Date.now() + budgetSec * 1000;
    /** 段は開始のページを 0 として数える（--depth N は N 段目まで開く） @type {{ real: string, path: string, depth: number, from: number, name: string }[]} */
    const queue = [{ real: startUrl.pathname, path: normalizePath(startUrl.pathname), depth: 0, from: -1, name: "" }];
    /** 一度でも並べた path（同じ画面を 2 回並べない） */
    const seen = new Set([queue[0].path]);
    /** 開いて記録した path */
    const visited = new Set();
    /** @type {any[]} */
    const pages = [];
    /** ページを持たない「辿らなかった」（最初のページの外へ移動など） @type {any[]} */
    const topSkipped = [];
    /** @type {string[]} */
    const cutOff = [];
    let deeper = 0;
    /** 開いたページごとのリンクと行き先（0.3.6。メニューを決める。ファイルには書かない） @type {{ name: string, nav?: boolean, core?: boolean, foot?: boolean, hid?: boolean, path: string | null }[][]} */
    const menuSrc = [];
    const addSkip = (from, entry) => {
      const list = from >= 0 ? pages[from].skipped : topSkipped;
      if (!list.some((s) => s.name === entry.name && s.reason === entry.reason && s.path === entry.path)) list.push(entry);
    };

    while (queue.length) {
      if (pages.length >= maxPages) {
        cutOff.push(`${maxPages} ページに達しました（残り ${queue.length} ページは開いていません）`);
        break;
      }
      const left = deadline - Date.now();
      if (left <= 0) {
        cutOff.push(`${budgetSec} 秒に達しました（残り ${queue.length} ページは開いていません）`);
        break;
      }
      const item = queue.shift();
      if (visited.has(item.path)) continue;
      const linkName = item.name;
      currentPage = item.path;
      navBlockReason = "";
      let resp;
      try {
        resp = await page.goto(new URL(item.real, origin).href, { waitUntil: "domcontentloaded", timeout: Math.max(5000, Math.min(CONST.navTimeoutMs, left)) });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // 止めた移動のあと、ブラウザは遅れてエラーの画面へ移る。それが次の goto を割り込みで止めないよう、空の画面で受けておく
        await toBlank(page);
        const reason = navBlockReason || (/Download is starting/i.test(msg) ? "html でない（ダウンロード）" : /Timeout/i.test(msg) ? "開けない（時間切れ）" : "開けない");
        if (item.from < 0) fail(EXIT.FAIL, `最初のページ ${item.path} を開けません（${reason}）`, "--url（--start）の場所と、アプリが動いているかを確かめてください");
        addSkip(item.from, { name: linkName, path: item.path, reason });
        continue;
      }
      const final = new URL(page.url());
      if (final.origin !== origin || !hosts.includes(final.hostname.toLowerCase())) {
        if (item.from < 0) fail(EXIT.FAIL, `最初のページ ${item.path} からアプリの外へ移動しました。止めました`);
        addSkip(item.from, { name: linkName, path: item.path, reason: "外へ移動" });
        continue;
      }
      const status = resp ? resp.status() : 200;
      if (status >= 400) {
        if (item.from < 0) fail(EXIT.FAIL, `最初のページ ${item.path} を開けません（${status}）`, "--url（--start）の場所を確かめてください");
        addSkip(item.from, { name: linkName, path: item.path, reason: `開けない（${status}）` });
        continue;
      }
      const ct = String(resp?.headers()["content-type"] ?? "").toLowerCase();
      if (ct && !ct.includes("text/html") && !ct.includes("application/xhtml")) {
        if (item.from < 0) fail(EXIT.FAIL, `最初のページ ${item.path} は html ではありません（${ct.split(";")[0]}）`);
        addSkip(item.from, { name: linkName, path: item.path, reason: `html でない（${ct.split(";")[0].trim()}）` });
        continue;
      }
      const finalPath = normalizePath(final.pathname);
      if (finalPath !== item.path) {
        if (visited.has(finalPath)) {
          addSkip(item.from, { name: linkName, path: item.path, reason: `${finalPath} へ移動（開いたことのある画面）` });
          continue;
        }
        seen.add(finalPath);
      }
      if (scenario) {
        try {
          assertPathAllowed(scenario, final.pathname, "explore");
        } catch (e) {
          if (!(e instanceof TorisetsuError && e.forbid)) throw e;
          if (item.from < 0) throw e;
          addSkip(item.from, { name: linkName, path: item.path, reason: "forbid（台本の開かないページ）" });
          continue;
        }
      }
      currentPage = finalPath;
      visited.add(finalPath);

      const n = pages.length + 1;
      const base = `${String(n).padStart(2, "0")}-${slugOf(finalPath)}`;
      const { facts, linkList, buttonList, controlList, aria, truncated, bytes, shots } = await snapPage(base);

      const rec = {
        n,
        path: finalPath,
        title: facts.title,
        depth: item.depth,
        headings: facts.headings,
        // 名前の同じリンク・ボタンは 1 つにまとめ、2 つ以上見えていれば count を付ける（0.2.3）
        links: linkList,
        buttons: buttonList,
        // ボタンではない操作（0.3.0。combobox・tab・radio・checkbox・switch など。台本では { "role": その role, "name": … } で指す）
        controls: controlList,
        fields: facts.fields,
        aborted: [],
        skipped: [],
        file: `pages/${base}.json`,
        shots,
        ...(truncated ? { ariaTruncated: true } : {}),
      };
      pages.push(rec);
      const idx = pages.length - 1;
      /** @type {{ name: string, nav?: boolean, core?: boolean, foot?: boolean, hid?: boolean, path: string | null }[]} */
      const here = [];
      menuSrc.push(here);
      for (const l of facts.links) {
        const c = classifyLink(l, { pageUrl: final.href, origin, scenario });
        here.push({ name: l.name, nav: l.nav, core: l.core, foot: l.foot, hid: l.hid, path: "skip" in c ? null : c.path });
        if ("skip" in c) {
          addSkip(idx, c.path ? { name: l.name, path: c.path, reason: c.skip } : { name: l.name, reason: c.skip });
          continue;
        }
        if (seen.has(c.path)) continue;
        if (item.depth + 1 > depth) {
          deeper++;
          continue;
        }
        seen.add(c.path);
        queue.push({ real: c.follow, path: c.path, depth: item.depth + 1, from: idx, name: l.name });
      }
      fs.writeFileSync(
        path.join(outDir, rec.file),
        JSON.stringify({ n, path: finalPath, title: facts.title, aria, ariaBytes: bytes, truncated, ...(truncated ? { ariaNote: ARIA_NOTE } : {}), headings: facts.headings, links: rec.links, buttons: rec.buttons, controls: rec.controls, fields: facts.fields }, null, 2) + "\n",
      );
    }
    // --press: 最初のページから、書いた順にボタンを押して、押すたびに画面を記録する（リンクは辿らない）
    /** @type {any[]} */
    const pressStages = [];
    let pressStopped = "";
    if (pressMode && pages.length === 1) {
      // 押す前に、最初のページの遅れた要求を数え終える（最初のページの aborted に付ける）
      await page.waitForTimeout(300).catch(() => {});
      const pressSc = {
        app: { baseUrl: `${origin}/` },
        forbid: { buttons: [...PRESS_FORBID_WORDS, ...scenarioButtons], paths: scenario?.forbid?.paths ?? [], viewOnly: scenario?.forbid?.viewOnly ?? [] },
        hide: [],
      };
      // 見えているが押せない（disabled）ボタンは、押す操作の待ちが context の既定の上限（--timeout-ms・既定 45 秒）まで続くので、
      // 押す間はボタンを待つ上限と同じにする（このあと context は閉じるので戻さない）
      context.setDefaultTimeout(Math.min(timeoutMs, PRESS_TIMEOUT_MS));
      for (let i = 0; i < pressNames.length; i++) {
        const name = pressNames[i];
        const n = i + 1;
        if (Date.now() >= deadline) {
          pressStopped = `${budgetSec} 秒に達したので、${n} 番目の「${name}」から先は押していません`;
          break;
        }
        const label = `${pages[0].path} の ${n} 番目の押したあと`;
        currentPage = label;
        const before = blocked.length;
        /** @type {any} */
        const stage = { n, button: name, pressed: false, ...(pressHas[i] ? { has: name } : {}) };
        try {
          if (pressHas[i]) {
            // 0.4.0: 名前が日やデータで変わるボタン。clickFirst（見えている押せるもの・名前にこの文字を含む最初の 1 つ）で押し、
            // 押す前に実際の名前を押さない語と照合する（lib の assertClickAllowed。「予約を取り消す」のような名前なら押さずに止まる）
            const vars = {};
            await runSteps(page, [{ do: "clickFirst", target: { role: "button" }, enabled: true, nameMatches: escapeRe(name), var: "pressed" }], {
              scenario: pressSc,
              studio,
              vars,
              timeoutMs: Math.min(timeoutMs, PRESS_TIMEOUT_MS),
              where: `--press-has[${n}]`,
              settleAfterClick: PRESS_SETTLE,
            });
            stage.button = String(vars.pressed ?? name);
            stage.pressed = true;
          } else {
          // 押すのは名前が完全一致する見えているボタン 1 つだけ（lib の runSteps。押す要素の実際の名前も押す前に照合する）
          // 押したあとは lib の waitScreenQuiet で待つ（押してから出た要求が 0・画面が quietMs 変わらない。最低 minMs・上限 maxMs）
          await runSteps(page, [{ do: "click", target: { role: "button", name } }], {
            scenario: pressSc,
            studio,
            vars: {},
            timeoutMs: Math.min(timeoutMs, PRESS_TIMEOUT_MS),
            where: `--press[${n}]`,
            settleAfterClick: PRESS_SETTLE,
          });
          stage.pressed = true;
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message.split("\n")[0] : String(e);
          stage.reason = e instanceof TorisetsuError && e.forbid ? `押す前に止めました（${msg}）` : /Timeout|timeout|見つかりません|件あり/.test(msg) ? `押せませんでした（ボタンが見つからない・押せない状態。${msg}）` : `押せませんでした（${msg}）`;
        }
        let now = null;
        try {
          now = new URL(page.url());
        } catch {
          now = null;
        }
        if (!now || now.origin !== origin) {
          stage.reason = stage.reason ?? "押したあと、アプリの外へ移りました";
          pressStages.push(stage);
          pressStopped = `${n} 番目の「${name}」のあと、アプリの外へ移ったので、この先は押していません`;
          break;
        }
        const base = `press-${String(n).padStart(2, "0")}-${slugOf(normalizePath(now.pathname))}`;
        const { facts, linkList, buttonList, controlList, aria, truncated, bytes, shots } = await snapPage(base);
        await page.waitForTimeout(300).catch(() => {});
        const stopped = blocked.slice(before);
        Object.assign(stage, {
          path: normalizePath(now.pathname),
          samePath: normalizePath(now.pathname) === pages[0].path,
          title: facts.title,
          headings: facts.headings,
          links: linkList,
          buttons: buttonList,
          controls: controlList,
          fields: facts.fields,
          aborted: [...new Map(stopped.map((b) => [`${b.method} ${b.path}`, { method: b.method, path: b.path }])).values()],
          file: `pages/${base}.json`,
          shots,
        });
        fs.writeFileSync(
          path.join(outDir, stage.file),
          JSON.stringify({ n, button: name, pressed: stage.pressed, path: stage.path, title: facts.title, aria, ariaBytes: bytes, truncated, ...(truncated ? { ariaNote: ARIA_NOTE } : {}), headings: facts.headings, links: stage.links, buttons: stage.buttons, controls: stage.controls, fields: facts.fields }, null, 2) + "\n",
        );
        pressStages.push(stage);
        if (!stage.pressed) {
          pressStopped = `${n} 番目の「${name}」を押せなかったので、この先は押していません`;
          break;
        }
        if (stopped.length) {
          pressStopped = `${n} 番目の「${name}」で書き込みの要求を止めたので、この先は押していません`;
          break;
        }
      }
    }
    // 最後のページの遅れた要求も数えてから閉じる。止めた要求は、出たときに開いていたページに付ける
    await page.waitForTimeout(300).catch(() => {});
    for (const pg of pages) {
      for (const b of blocked) if (b.page === pg.path && !pg.aborted.some((a) => a.method === b.method && a.path === b.path)) pg.aborted.push({ method: b.method, path: b.path });
    }
    if (deeper && !pressMode) cutOff.push(`深さ ${depth} より先のリンク ${deeper} 本は開いていません`);
    await context.close().catch(() => {});

    const allSkipped = [];
    for (const s of [...topSkipped, ...pages.flatMap((pg) => pg.skipped)]) {
      if (!allSkipped.some((x) => x.name === s.name && x.reason === s.reason && x.path === s.path)) allSkipped.push(s);
    }
    const sec = Math.round((Date.now() - t0) / 100) / 10;
    const summary = {
      tool: "explore",
      role: roleName,
      stage: role || press ? 2 : 1,
      origin,
      start: normalizePath(startUrl.pathname),
      limits: { maxPages, depth, budgetSec },
      cutOff,
      sec,
      loginPress: press ? { path: normalizePath(press.path), button: press.button, landed: pressLanding } : null,
      loginRequests,
      blockedWrites: blocked.length,
      skipped: topSkipped,
      pages,
    };
    // 0.3.6: その役のメニュー（ナビゲーションのリンク）。台本ではメニューを全部ガイドに入れる（lib.mjs validate が足りないものを「注意:」で出す）
    const menus = pressMode ? [] : menusOf(menuSrc, pages.map((pg) => pg.path));
    if (!pressMode) summary.menus = menus;
    // --press のときだけ: 押した手順（書いた順）と、押すたびの画面（見出し・ボタン・入力欄・スクショ）
    if (pressMode) summary.press = { from: pages[0]?.path ?? normalizePath(startUrl.pathname), buttons: pressNames, stopped: pressStopped, stages: pressStages };
    fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2) + "\n");

    // Claude が読む短い報告
    const lines = [];
    lines.push(`探索: 役 ${roleName}（${origin} の ${summary.start} から・最大 ${maxPages} ページ・深さ ${depth}・${budgetSec} 秒）`);
    if (press) {
      lines.push(`押したボタン: ${normalizePath(press.path)} の「${press.button}」を 1 回（ほかは押していない）`);
      if (pressLanding === normalizePath(press.path)) lines.push(`注意: 押したあとも ${pressLanding} のままです（ログインできていないかもしれません。下の一覧はログイン前の画面の可能性があります）`);
    }
    if (role || press) {
      if (loginRequests.length) for (const r of loginRequests) lines.push(`ログインで送った要求: ${r.method} ${r.path}`);
      else lines.push("ログインで送った要求: なし");
    }
    lines.push(`ページ ${pages.length} 件:`);
    for (const pg of pages) lines.push(`  ${String(pg.n).padStart(2, "0")} ${pg.path}  ${pg.title || "（タイトルなし）"}（段 ${pg.depth}・リンク ${pg.links.length}・ボタン ${pg.buttons.length}・ボタンではない操作 ${pg.controls.length}・入力欄 ${pg.fields.length}）`);
    // ボタンではない操作（0.3.0）: 台本では role: button ではなく、この role で指す
    const ctrlLines = [];
    for (const pg of pages) for (const c of pg.controls) ctrlLines.push(`  ${pg.path} の ${c.role}「${c.name || "（名前なし）"}」${c.value ? `（選んでいる値「${c.value}」。名前ではない）` : ""}`);
    if (ctrlLines.length) {
      lines.push(`ボタンではない操作 ${ctrlLines.length} 件（台本では "role": "button" ではなく、この role と「」の中の名前で書く。選んでいる値は名前に書かない。例 { "role": "combobox", "name": "…" }）:`);
      lines.push(...ctrlLines.slice(0, 20));
      if (ctrlLines.length > 20) lines.push(`  ほか ${ctrlLines.length - 20} 件（summary.json の controls）`);
    }
    // 0.3.1: aria を上限で切ったページ。切れたのは aria だけ（一覧は全部ある）と、報告に書くときの言い方を 1 行で出す
    const cutAria = pages.filter((pg) => pg.ariaTruncated).map((pg) => pg.path);
    if (cutAria.length) {
      lines.push(`注意: ${cutAria.join("・")} の ${ARIA_NOTE}。報告に書くときは「画面の細かい中身の一部は読み取りの上限で省きました（見出し・リンク・ボタンの一覧は全部取れています）」と書く`);
    }
    if (pressMode) {
      lines.push(`押した手順 ${pressStages.filter((s) => s.pressed).length} / ${pressNames.length}（${pages[0]?.path ?? summary.start} から。リンクは辿っていない）:`);
      for (const s of pressStages) {
        const head = s.headings?.length ? `見出し ${s.headings.slice(0, 4).map((h) => `「${h}」`).join("")}` : "見出しなし";
        const where = s.path === undefined ? "" : ` → ${s.path}${s.samePath ? "（同じ path）" : ""}`;
        lines.push(`  ${s.n}「${s.button}」${s.pressed ? "を押した" : `: ${s.reason}`}${where}${s.path === undefined ? "" : `・${head}・ボタン ${s.buttons.length}・入力欄 ${s.fields.length}・止めた書き込み要求 ${s.aborted.length} 件`}`);
      }
      if (pressStopped) lines.push(`押すのをやめた: ${pressStopped}`);
    }
    // 同じ名前が 2 つ以上見えているリンク・ボタン（押す手順の対象にするなら first: true が要る。0.2.3）
    const dupLines = [];
    const dupSources = [...pages.map((pg) => [pg.path, pg]), ...pressStages.filter((st) => st.path !== undefined).map((st) => [`${st.path}（${st.n} 番目の押したあと）`, st])];
    for (const [where, rec] of dupSources) {
      for (const l of rec.links ?? []) if (l.count >= 2) dupLines.push(`  ${where} のリンク「${l.name}」 ${l.count} つ`);
      for (const b of rec.buttons ?? []) if (b.count >= 2) dupLines.push(`  ${where} のボタン「${b.name}」 ${b.count} つ`);
    }
    if (dupLines.length) {
      lines.push(`同じ名前が 2 つ以上見えているもの ${dupLines.length} 件（押す手順の対象にするなら "first": true を付ける。枠だけなら付けなくてよい）:`);
      lines.push(...dupLines.slice(0, 20));
      if (dupLines.length > 20) lines.push(`  ほか ${dupLines.length - 20} 件（summary.json の count）`);
    }
    if (!pressMode) {
      lines.push(`メニュー ${menus.length} 件（ナビゲーションのリンク。全部をガイドに入れる。説明に無いものは章の後ろに「そのほかのメニュー」として 1 画面 1 カット・1 役 ${CONST.maxCutsPerRole} カットまで）${menus.length ? ":" : ""}`);
      for (const mn of menus) lines.push(`  ${mn.name} ${mn.path}${mn.opened ? "" : "（開いていない。--start でそのページから探索してからカットにする）"}`);
    }
    lines.push(`止めた書き込み要求 ${blocked.length} 件${blocked.length ? `（${[...new Set(blocked.map((b) => `${b.page} で ${b.method} ${b.path}`))].slice(0, 10).join("・")}）` : ""}`);
    lines.push(`辿らなかったリンク ${allSkipped.length} 件${allSkipped.length ? ":" : ""}`);
    for (const s of allSkipped.slice(0, 40)) lines.push(`  ${s.name || "（名前なし）"}${s.path ? ` ${s.path}` : ""} — ${s.reason}`);
    if (allSkipped.length > 40) lines.push(`  ほか ${allSkipped.length - 40} 件（summary.json の skipped）`);
    for (const c of cutOff) lines.push(`打ち切り: ${c}`);
    lines.push(`かかった時間 ${sec} 秒`);
    lines.push(
      pressMode
        ? `次: ${path.join(outDir, "summary.json")} の press.stages を読んで、押した先の画面のカットを書く（押した先を待つ waitFor は stages の見出しかボタンの名前で書く。.jpg は読まない）`
        : `次: ${path.join(outDir, "summary.json")} を読んで台本を書く（撮る画面の pages/NN-*.json だけ読む。.jpg は読まない）`,
    );
    console.log(lines.join("\n"));
    return EXIT.OK;
  } finally {
    await browser.close().catch(() => {});
    releaseLock();
  }
}

function isDirectRun() {
  try {
    if (!process.argv[1]) return false;
    const norm = (f) => {
      let r = path.resolve(f);
      try {
        r = fs.realpathSync.native(r);
      } catch {
        // 実体が読めなければそのまま比べる
      }
      return process.platform === "win32" ? r.toLowerCase() : r;
    };
    return norm(process.argv[1]) === norm(SELF);
  } catch {
    return false;
  }
}

if (isDirectRun()) main(() => explore(process.argv.slice(2)));
