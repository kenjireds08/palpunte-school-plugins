/**
 * Torisetsu の撮影。台本の cuts を 1 枚ずつ撮り、枠と番号をページに重ねて描いてから撮る。
 *
 *   node <torisetsu>/scripts/shoot.mjs [--studio <作業フォルダ>] [--only <slug か 先頭の番号>]
 *   （--timeout-ms <ミリ秒> は待ちの上限。既定 45000。道具のテスト用）
 *
 * - 役ごとのブラウザは lib の openRole だけで開く（ここで context は作らない）。
 * - 全部のカットを撮るとき（--only なし）は、保存したログイン状態と state/session.json を最初に捨てて、
 *   どの役も新しくログインする（デモのログインは毎回別の利用者になる。同じ利用者の作ったデータが溜まって
 *   「同じ日は 1 件まで」のような決まりで撮れなくなったり、前の回の値とずれたりしないように）。
 *   保存した状態を使い回すのは --only で一部のカットだけを撮り直すときだけ
 *   --only のとき、保存したログイン状態を読んだら、表示名を読み直す（nameRead）などでログインが生きているかを確かめ、
 *   切れていれば状態を捨ててログインし直す（それでも入れなければ終了コード 2）
 * - 枠は「対象の Locator → scrollIntoViewIfNeeded() → boundingBox()」の矩形（lib の markBoxes）を
 *   page.evaluate に渡して position: fixed で置く。CSS を知らない role/name の対象でも描ける。撮ったら取り除く
 *   枠の対象が 2 件以上見えているときは止めず、見えている最初の 1 つに付けて「注意:」の行を出す（0.2.3。枠は押さないため。
 *   押す手順の対象が 2 件以上なら、今までどおり終了コード 3）
 *   枠の対象が見つからないとき（0.3.1）も止めず、その枠だけ外して撮り「注意: <カット> の枠 N（<対象>）が見つからないので外しました」を
 *   出す。最後に「外した枠: …」の 1 行。外した枠は work/marks/<slug>.json に書き、build がその枠の説明を HTML に載せない。
 *   押す手順（click など）・waitFor・waitText の対象が見つからないときは、今までどおり終了コード 3
 *   0.3.5: 枠を付ける前に、最後の位置で対象が本当に見えているか（lib の probeVisible。祖先の overflow で切れていない・
 *   固定・sticky の帯に覆われていない）を確かめる。切れていれば祖先のスクロールできる枠の中を動かし、帯に覆われていれば
 *   全部の枠が帯のあいだに入る位置へずらす。それでも見えなければ外して「注意: … が見えないので外しました」（外した枠に数える）
 * - 画像は work/shoot-tmp/ に撮ってから output/<slug>.png へ移す。押さないもの（forbid）で止まったときは
 *   1 枚も output/ に出さない。それ以外で止まったときは、止まる前に撮れた分だけ output/ に出す（--only で続きを撮れる）
 * - read の変数は state/session.json に書く（キー名は台本の var のまま）
 * - 枠の位置の記録を work/shoot-tmp/<slug>.marks.json に残す（確認用。公開しない）
 * - 押したあと（click・clickFirst）は lib の runSteps が画面が落ち着くまで待つ。押したときに書き込み（GET 以外の要求。
 *   データを作る確定など）が出たら、その場で「確定を押しました: <slug> の「<ボタン>」（…）」の 1 行を出す（scenario.md 8 章の
 *   「中心の流れの確定」を通ったことの印）。最後と、止まったときのメッセージにも、確定を押したかどうかを 1 行入れる
 * - 押す前の門（0.3.0）: データを書き換えるボタンの語に当たり app.allowConfirm に無いボタンは押す前に止める（lib の assertClickAllowed）。
 *   押したあとの保険（0.3.0。runSteps の ctx の enforceWrites を真にする）: 宣言の無いボタンを押して書き込みが出たら、そこで止める
 * - 確定の記録（0.3.7）: 確定を押して書き込みが出たら、その場で work/confirmed/shoot-<slug>.json に記録する（役・カット・ボタン・時刻）。
 *   次の回に同じカットで同じボタンを押そうとしたら、押す前に止める（終了コード 3）。台本から分かるものはブラウザを開く前に止める
 *   （ログインの状態・画像はそのまま）。名前の書いていない対象は、押す直前（runSteps の hooks.beforeClick）で止める。
 *   次にすることは 2 つから選ぶ: (a) 撮れている画像をそのまま使い、記録のあるカットは撮り直さずに先へ進む（既定。画像があるとき）／
 *   (b) アプリで作られたデータを使う人が消し、記録のファイルも消してから撮り直す（画像が無いときはこれだけ）
 * - hide の確認（0.3.9）: 撮る直前に、写さない要素（hide）を隠す <style> が本当に効いているか（lib の hideState。sheet と規則が
 *   入っている・当たる要素が全部見えない）を確かめ、効いていなければ撮らずに止める（終了コード 3。そのカットの画像は出さない）。
 *   ブラウザは lib が bypassCSP: true で開くので、ページのセキュリティ設定（CSP）があっても入る
 * - 読み込み中を撮らない（0.4.0）: goto のあとも lib の runSteps が画面が落ち着くまで待つ。そのうえで枠を測る前に、見えている
 *   読み込み中の印（lib の loadingSigns。短い文字の「読み込み中」など・aria-busy・role="progressbar"）が消えるのを
 *   LOADING_WAIT_MS（5 秒）まで待ち、残っていれば撮らずに止める（終了コード 3）。台本の app.ignoreLoading: true で外せる。
 *   押したあと・goto のあとの待ちが上限に当たったら、終わっていない通信を「注意:」の 1 行で出す（lib の quietTimeoutText）
 *
 * 終了コード: 0 成功／1 台本の誤り・--only の指定違い／2 ログインできない・前のカットの値が無い／
 *   3 押す・待つ対象が 0 件・押す対象が 2 件以上・押さないもの・待ちの時間切れ・hide が効いていない・読み込み中が消えない（枠の対象が 0 件は外して 0）／4 Playwright・chromium が無い
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  addConfirmRecord,
  confirmAgainMessage,
  confirmRecordFile,
  readConfirmRecord,
  recordedPress,
  stepsPressRecorded,
  BAND_MARGIN,
  CONST,
  EXIT,
  MARK_ATTR,
  MARKS_DIR,
  TorisetsuError,
  confirmLine,
  describeTarget,
  ensureStudioDirs,
  isConfirmPress,
  fail,
  interpolate,
  launchBrowser,
  loadScenario,
  main,
  markBoxes,
  bandShift,
  invisibleReasonText,
  hideState,
  openRole,
  parseArgs,
  probeVisible,
  readSession,
  runSteps,
  scrollInnerToShow,
  scrollNearestBy,
  settle,
  quietTimeoutText,
  waitLoadingGone,
  LOADING_HINT,
  LOADING_WAIT_MS,
  studioDir,
  studioPaths,
  writeMarksRecord,
  writeSecretJson,
  writeSession,
  quotePath,
  restorePendingLedger,
  holdLedgerLock,
  checkOpenGuard,
  endOpenGuard,
  isAllowedConfirm,
} from "./lib.mjs";

const SELF = fileURLToPath(import.meta.url);
/** 枠が画面の端にくっつかないように空ける余白（CSS px） */
const FIT_MARGIN = 24;

/**
 * --only の値に合うカット（slug と同じ、または「03」のような先頭の番号）
 * @param {any[]} cuts
 * @param {string | true | undefined} only
 */
function selectCuts(cuts, only) {
  if (only === undefined) return cuts;
  if (typeof only !== "string" || !only.trim()) fail(EXIT.USAGE, "--only には撮り直すカットの slug か番号を書いてください（例 --only 03）");
  const key = only.trim();
  const picked = cuts.filter((c) => c.slug === key || c.slug.startsWith(`${key}-`));
  if (picked.length === 0) fail(EXIT.USAGE, `--only ${key} に合うカットがありません（台本のカット: ${cuts.map((c) => c.slug).join("・")}）`, "台本の slug か、その先頭の番号を書いてください");
  return picked;
}

/**
 * 前の回の確定をもう一度押す前に止めたときの「次にすること」（0.3.7）。
 * 記録のあるカットの画像が全部あれば (a) 画像をそのまま使って先へ進む を先に書き、(b) データと記録を消して撮り直す を後に書く。
 * 画像が無いカットがあれば (a) はできないので (b) だけ
 * @param {string} studio @param {any[]} cuts この回に撮るカット @param {string[]} slugs 記録のあるカット
 */
function confirmAgainHint(studio, cuts, slugs) {
  const out = studioPaths(studio).output;
  const has = (slug) => fs.existsSync(path.join(out, `${slug}.png`));
  const files = slugs.map((slug) => quotePath(confirmRecordFile(studio, "shoot", slug))).join("・");
  const redo = `アプリで前の回に作られたデータ（予約など）を消してから、Finder／エクスプローラーで記録 ${files} を削除して、同じ依頼文をもう一度送ってください`;
  if (!slugs.every(has)) return `記録のあるカット（${slugs.join("・")}）の画像がまだ無いので、撮り直すしかありません: ${redo}`;
  const rest = cuts.filter((c) => !slugs.includes(c.slug) && !has(c.slug)).map((c) => `node ${quotePath(SELF)} --only ${c.slug}`);
  const next = rest.length ? `まだ無い画像だけを撮ります: ${rest.join("・")}` : `次は node ${quotePath(path.join(path.dirname(SELF), "build.mjs"))}`;
  return `(a) 前の回の画像をそのまま使うなら、記録のあるカット（${slugs.join("・")}）は撮り直さずに進みます。${next}／(b) 撮り直すなら、${redo}`;
}

/**
 * 写さない要素（hide）を隠す設定が、撮る直前の画面で効いているか（0.3.9）。効いていなければ撮らずに止める（終了コード 3）。
 * record のカーテンの確認と同じ考え方: <style> があるだけでは足りない（CSP に止められると、あっても何も隠れない）
 * @param {any} page @param {any} scenario @param {string} where
 */
async function assertHideWorks(page, scenario, where) {
  const h = await hideState(page, scenario);
  if (!h.present || !h.applied) {
    fail(
      EXIT.FAIL,
      `${where}: 写さない要素（hide）を隠す設定が、このページに入りませんでした。隠すはずの所がそのまま写るので、このカットは撮らずに止めました（この画像は出していません）`,
      "スキルの版が 0.3.9 より前なら、新しいスキルを入れ直してから、同じ依頼文をもう一度送ってください（0.3.9 から、ページのセキュリティ設定（CSP）があっても入るようにしました）。0.3.9 以降でもう一度同じ表示が出たら、このアプリは隠しながら撮れません。撮影はここで止めたままにして、この表示の全文を講師に送ってください",
    );
  }
  if (h.hidden !== h.matched) {
    fail(
      EXIT.FAIL,
      `${where}: 写さない要素（hide）が ${h.matched - h.hidden} 件、アプリ側の指定で見えたままです。そのまま写るので、このカットは撮らずに止めました（この画像は出していません）`,
      "アプリの画面がその要素を強く「見える」に指定していて、隠せません。台本の cuts からこのカットを外して（その画面は撮らない）、同じ依頼文をもう一度送ってください",
    );
  }
}

/** その手順の並びで read する変数の名前 */
function readVarNames(steps) {
  return steps.filter((st) => st?.do === "read" && typeof st.var === "string").map((st) => st.var);
}

/**
 * ページの中で動く: 枠と番号を position: fixed で置く。置いた枠の実際の矩形を返す
 * @param {{ marks: { n: number | null, box: { x: number, y: number, width: number, height: number } }[], attr: string, c: any }} arg
 */
function drawMarks(arg) {
  const { marks, attr, c } = arg;
  const host = document.body || document.documentElement;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // 画面の文字の矩形（番号の丸を文字に重ねないため。枠と丸を置く前に測る）
  const textRects = [];
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    if (!t.textContent || !t.textContent.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(t);
    for (const r of range.getClientRects()) {
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) textRects.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
  }
  const clampX = (x) => Math.min(Math.max(x, 2), vw - c.badgeSize - 2);
  const clampY = (y) => Math.min(Math.max(y, 2), vh - c.badgeSize - 2);
  const hitsText = (x, y) => textRects.some((r) => x < r.right && x + c.badgeSize > r.left && y < r.bottom && y + c.badgeSize > r.top);
  const placed = [];
  const hitsBadge = (x, y) => placed.some((b) => x < b.x + c.badgeSize && x + c.badgeSize > b.x && y < b.y + c.badgeSize && y + c.badgeSize > b.y);
  const out = [];
  for (const m of marks) {
    const frame = document.createElement("div");
    frame.setAttribute(attr, "frame");
    // 枠は対象の 4px 外側。画面の端（ページの一番下など、それ以上スクロールできない所）にはみ出すときは、
    // 辺が切れないよう画面の内側に収める
    const left = Math.max(m.box.x - c.markOffset, 0);
    const top = Math.max(m.box.y - c.markOffset, 0);
    const frameRight = Math.min(m.box.x + m.box.width + c.markOffset, vw);
    const frameBottom = Math.min(m.box.y + m.box.height + c.markOffset, vh);
    Object.assign(frame.style, {
      position: "fixed",
      left: `${left}px`,
      top: `${top}px`,
      width: `${frameRight - left}px`,
      height: `${frameBottom - top}px`,
      border: `${c.markWidth}px solid ${c.markColor}`,
      borderRadius: `${c.markRadius}px`,
      boxSizing: "border-box",
      background: "transparent",
      pointerEvents: "none",
      zIndex: "2147483646",
      margin: "0",
      padding: "0",
    });
    host.appendChild(frame);
    let badge = null;
    if (m.n !== null && m.n !== undefined) {
      badge = document.createElement("div");
      badge.setAttribute(attr, "badge");
      badge.textContent = String(m.n);
      const half = c.badgeSize / 2;
      const right = frameRight;
      const inset = c.markWidth + 2;
      // 置き場所の候補（この順に試す）: 枠の右上の角・左上の角・右上の内側・左上の内側。
      // 画面の外にはみ出すときは内側へ寄せ、文字（欄の見出しなど）とほかの丸に重ならない最初の候補を使う。全部重なるなら右上の角
      const cands = [
        [right - half, top - half],
        [left - half, top - half],
        [right - inset - c.badgeSize, top + inset],
        [left + inset, top + inset],
      ].map(([x, y]) => [clampX(x), clampY(y)]);
      const pick = cands.find(([x, y]) => !hitsText(x, y) && !hitsBadge(x, y)) ?? cands[0];
      const [bx, by] = pick;
      placed.push({ x: bx, y: by });
      Object.assign(badge.style, {
        position: "fixed",
        left: `${bx}px`,
        top: `${by}px`,
        width: `${c.badgeSize}px`,
        height: `${c.badgeSize}px`,
        borderRadius: "50%",
        background: c.markColor,
        color: "#ffffff",
        font: `700 ${Math.round(c.badgeSize * 0.57)}px/${c.badgeSize}px system-ui, -apple-system, "Hiragino Sans", "Yu Gothic", sans-serif`,
        textAlign: "center",
        boxSizing: "border-box",
        border: "2px solid #ffffff",
        boxShadow: "0 1px 3px rgba(0,0,0,.35)",
        pointerEvents: "none",
        zIndex: "2147483647",
        margin: "0",
        padding: "0",
        letterSpacing: "0",
      });
      host.appendChild(badge);
    }
    const r = frame.getBoundingClientRect();
    const b = badge ? badge.getBoundingClientRect() : null;
    out.push({
      n: m.n ?? null,
      frame: { x: r.x, y: r.y, width: r.width, height: r.height },
      badge: b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null,
    });
  }
  return out;
}

/** ページの中で動く: 足した注釈を全部取り除き、残った数を返す */
function removeMarks(attr) {
  document.querySelectorAll(`[${attr}]`).forEach((e) => e.remove());
  return document.querySelectorAll(`[${attr}]`).length;
}

/** @param {{ x: number, y: number, width: number, height: number }} b @param {{ width: number, height: number }} vp */
const inside = (b, vp) => b.x >= 0 && b.y >= 0 && b.x + b.width <= vp.width && b.y + b.height <= vp.height;

/**
 * 枠の矩形を測る。全部が 1 画面に入らなければ、まとまりの上端へスクロールして測り直す
 * （markBoxes は対象を順に scrollIntoView した最後の位置で測るため、上の対象が画面の外に出ることがある）
 */
async function measureMarks(page, cut, vars, vp, where, timeoutMs) {
  // 同じ名前の要素が 2 件以上見えていた枠（0.2.3。止めずに見えている最初の 1 件に付ける）。番号 j → 件数
  /** @type {Map<number, number>} */
  const many = new Map();
  const onMany = (j, count) => many.set(j, Math.max(count, many.get(j) ?? 0));
  // 対象が見つからない枠（0.3.1。止めずに外して撮る）。番号 j → 誤りの 1 行目
  /** @type {Map<number, string>} */
  const missing = new Map();
  const onMissing = (j, e) => missing.set(j, String(e.message).split("\n")[0]);
  const opts = () => ({ where, timeoutMs, onMany, onMissing, skip: new Set(missing.keys()) });
  let boxes = await markBoxes(page, cut.marks ?? [], vars, opts());
  if (!boxes.every((m) => inside(m.box, vp))) {
    const scrollY = await page.evaluate(() => window.scrollY);
    const top = Math.min(...boxes.map((m) => m.box.y)) + scrollY;
    const bottom = Math.max(...boxes.map((m) => m.box.y + m.box.height)) + scrollY;
    if (bottom - top <= vp.height - FIT_MARGIN * 2) {
      const target = Math.max(0, Math.min(top - FIT_MARGIN, bottom + FIT_MARGIN - vp.height));
      await page.evaluate((y) => window.scrollTo(0, y), target);
      boxes = await markBoxes(page, cut.marks ?? [], vars, opts());
    }
  }
  // 0.3.5: 最後の位置で、枠の対象が本当に見えているか（祖先の overflow で切れていない・固定の帯に覆われていない）を全部確かめる
  const hidden = await dropInvisible(boxes);
  if (hidden.size) {
    boxes = boxes.filter((m) => !hidden.has(m.j));
    if (boxes.length === 1) boxes[0].n = null; // 残った枠が 1 つなら番号の丸は付けない（markBoxes・build と同じ）
  }
  const outside = boxes.filter((m) => !inside(m.box, vp)).map((m) => (m.n === null ? "（番号なし）" : String(m.n)));
  return { boxes, outside, many, missing, hidden };
}

/**
 * 枠の対象のうち見えていないものを直し、直せなければ外す（0.3.5）。切れていれば祖先のスクロールできる枠の中だけを動かし、
 * 固定・sticky の帯に覆われていれば、全部の枠が帯のあいだに入る位置へずらす（入りきらなければずらさない）。
 * 動かしたら全部の枠を測り直して確かめ直す。画面の外の枠（offscreen）は外さない（今までどおり「1 画面に入りきりません」）。
 * boxes の box は測り直した値に書き換える
 * @param {{ j: number, box: any, l: any }[]} boxes
 * @returns {Promise<Map<number, string>>} 外す枠の番号 j → 見えない理由
 */
async function dropInvisible(boxes) {
  /** @type {Map<number, string>} */
  const hidden = new Map();
  const probeAll = () => Promise.all(boxes.map((m) => probeVisible(m.l)));
  let probes = await probeAll();
  const bad = () => probes.map((p, i) => ({ p, m: boxes[i] })).filter(({ p }) => !p.visible && p.reason !== "offscreen");
  if (!bad().length) return hidden;
  let moved = false;
  for (const { p, m } of bad()) if (p.scrollable && (await scrollInnerToShow(m.l))) moved = true;
  if (moved) {
    await remeasure(boxes);
    probes = await probeAll();
  }
  const covered = bad().filter(({ p }) => p.reason === "covered" && (p.coverTop > 0 || p.coverBottom > 0));
  if (covered.length) {
    const coverTop = Math.max(...covered.map(({ p }) => p.coverTop));
    const coverBottom = Math.max(...covered.map(({ p }) => p.coverBottom));
    const vh = await boxes[0].l.evaluate(() => window.innerHeight).catch(() => 0);
    const top = Math.min(...boxes.map((m) => m.box.y));
    const bottom = Math.max(...boxes.map((m) => m.box.y + m.box.height));
    // 全部の枠が帯のあいだに入るときだけずらす（入らないのにずらすと、ほかの枠が画面の外へ出る）
    if (vh && bottom - top <= vh - coverTop - coverBottom - 2 * BAND_MARGIN) {
      const dy = bandShift(top, bottom, coverTop, coverBottom, vh);
      if (dy !== 0 && (await scrollNearestBy(covered[0].m.l, dy))) {
        await remeasure(boxes);
        probes = await probeAll();
      }
    }
  }
  for (const { p, m } of bad()) hidden.set(m.j, invisibleReasonText(p));
  return hidden;
}

/** 枠の矩形を今の位置で測り直す（スクロールしない） @param {{ box: any, l: any }[]} boxes */
async function remeasure(boxes) {
  for (const m of boxes) {
    const b = await m.l.boundingBox().catch(() => null);
    if (b) m.box = b;
  }
}

main(async () => {
  const { opts } = parseArgs(process.argv.slice(2));
  const studio = studioDir(opts);
  const scenario = loadScenario(typeof opts.scenario === "string" ? opts.scenario : studio);
  const cuts = selectCuts(scenario.cuts, opts.only);
  let timeoutMs = CONST.defaultTimeoutMs;
  if (opts["timeout-ms"] !== undefined) {
    timeoutMs = Number(opts["timeout-ms"]);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1000) fail(EXIT.USAGE, "--timeout-ms には 1000 以上の整数（ミリ秒）を書いてください");
  }
  const p = ensureStudioDirs(studio);
  // 1.35: 控え帳の鍵（work/created.lock）を、走り始めてから終わりまで持つ（控え帳が無くても。操作して見せる record が鍵を持って
  // 一時データを作っている間に、同じアプリを同時に動かして撮らないため）。控え戻しもこの鍵の中で行う。終わりと失敗のときに外す
  // （プロセスの終わりにも外す）。ほかの撮影が動いていれば「ほかの撮影が動いています」で止まる
  const releaseLock = holdLedgerLock(studio);
  try {
    return await shootLocked({ opts, studio, scenario, cuts, timeoutMs, p });
  } finally {
    releaseLock();
  }
});

/**
 * shoot の中身（控え帳の鍵を持って呼ぶ）
 * @param {{ opts: Record<string, any>, studio: string, scenario: any, cuts: any[], timeoutMs: number, p: any }} a
 */
async function shootLocked({ opts, studio, scenario, cuts, timeoutMs, p }) {
  // 0.4.0 E: 前の回の控え（操作して見せたまま戻せなかったもの）を、ほかの何よりも先に戻す（済むまで先に進まない）。
  // 1.35: 確定の記録による止めより前に置く（旧=止めの後ろ。確定の記録があると控えが戻らないまま止まっていた）
  await restorePendingLedger(studio, scenario);
  // 0.3.7: 前の回の確定の記録（この回に押した分は入れない。同じ回の中で同じボタンを続けて押す台本は止めない）。
  // 台本から分かるものは、ログインの状態・画像を捨てる前に止める
  const prevConfirms = new Map(cuts.map((c) => [c.slug, readConfirmRecord(studio, "shoot", c.slug)]));
  const again = cuts.map((c) => ({ cut: c, press: stepsPressRecorded(c.steps, prevConfirms.get(c.slug)) })).filter((x) => x.press);
  if (again.length) {
    fail(
      EXIT.FAIL,
      `${confirmAgainMessage(`cuts[${again[0].cut.slug}]`, again[0].press)}\nブラウザは開いていません（ログインの状態と output/ の画像はそのままです）\n確定はこの回では押していません（データは作っていません）`,
      confirmAgainHint(studio, cuts, again.map((x) => x.cut.slug)),
    );
  }
  const stateFile = (roleName) => path.join(p.state, `${roleName}.json`);
  const dropState = (roleName) => {
    if (fs.existsSync(stateFile(roleName))) fs.unlinkSync(stateFile(roleName));
  };
  const fullRun = opts.only === undefined;
  if (fullRun) {
    // 全部撮るときは毎回まっさらに入る（前の回の会員・前の回に読んだ値を使わない）
    for (const roleName of Object.keys(scenario.roles)) if (roleName !== "_note") dropState(roleName);
    writeSecretJson(p.session, {});
    // 外した枠の記録（0.3.1）も前の回の分を捨てる
    fs.rmSync(path.join(p.work, MARKS_DIR), { recursive: true, force: true });
  }
  const tmp = path.join(p.work, "shoot-tmp");
  fs.mkdirSync(tmp, { recursive: true });
  for (const f of fs.readdirSync(tmp)) fs.unlinkSync(path.join(tmp, f));

  const { browser } = await launchBrowser(studio);
  /** @type {Map<string, { context: any, page: any, vars: Record<string, unknown>, how: string }>} */
  const opened = new Map();
  /** 撮れたカット（slug → work/shoot-tmp の png） */
  const shot = [];
  /** @type {string[]} */
  const notes = [];
  /** 外した枠（0.3.1。対象が見つからなかった枠）の 1 行（撮った順。最後のまとめと、止まったときのメッセージに入れる） */
  /** @type {string[]} */
  const droppedLines = [];
  const droppedSummary = () => (droppedLines.length ? `外した枠: ${droppedLines.length} 件（${droppedLines.join("・")}）` : "外した枠: なし");
  /** 確定を押した（書き込みが出た）押す操作の 1 行（押した順。lib の confirmLine） */
  /** @type {string[]} */
  const confirms = [];
  /** 最後と止まったときに出す、確定を押したかどうかの行（押していれば押した行そのもの） */
  const confirmSummary = () => (confirms.length === 0 ? "確定はこの回では押していません（データは作っていません）" : confirms.join("\n"));

  /**
   * 保存した状態で開いた役が、まだログインできているか。
   * nameRead がある役は表示名を読み直す。無い役は、その役の最初のカットの goto 先を開き、
   * ログインの画面などへ移されずにそのパスのまま居られるかを見る
   */
  const stillLoggedIn = async (roleName, r, sessionBefore) => {
    const role = scenario.roles[roleName];
    if (role.nameRead) {
      // セッションに名前が無かったときは、openRole が状態を読んだあとに nameRead を済ませている（＝ログインできている）
      if (!sessionBefore.customerName) return true;
      const vars = { ...r.vars };
      try {
        await runSteps(r.page, role.nameRead, { scenario, studio, role: roleName, vars, where: `roles.${roleName}.nameRead`, browser, timeoutMs });
      } catch (e) {
        if (e instanceof TorisetsuError && !e.forbid && (e.code === EXIT.FAIL || e.code === EXIT.LOGIN)) return false;
        throw e;
      }
      const patch = {};
      for (const k of readVarNames(role.nameRead)) if (vars[k] !== undefined && vars[k] !== sessionBefore[k]) patch[k] = vars[k];
      if (Object.keys(patch).length) {
        writeSession(studio, patch);
        Object.assign(r.vars, patch);
      }
      return true;
    }
    const first = scenario.cuts.find((c) => c.role === roleName)?.steps?.[0];
    if (!first?.path) return true;
    let want;
    try {
      want = new URL(interpolate(first.path, r.vars), scenario.app.baseUrl);
    } catch (e) {
      if (e instanceof TorisetsuError) return true; // まだ値が無い差し込み（撮るときに改めて止まる）
      throw e;
    }
    await r.page.goto(want.href, { waitUntil: "load" });
    return new URL(r.page.url()).pathname.startsWith(want.pathname);
  };

  /** 役のブラウザを開く（保存した状態が切れていたら、捨ててログインし直す） */
  const open = async (roleName) => {
    const cached = opened.get(roleName);
    if (cached) return cached;
    const sessionBefore = readSession(studio);
    const hadState = fs.existsSync(stateFile(roleName));
    let r;
    try {
      r = await openRole(roleName, { browser, scenario, studio, timeoutMs });
    } catch (e) {
      // 状態を読んだ直後の表示名の読み取りで止まった＝状態が切れている。捨ててログインし直す
      if (!(hadState && e instanceof TorisetsuError && !e.forbid && e.code === EXIT.FAIL)) throw e;
      dropState(roleName);
      notes.push(`役「${roleName}」: 保存したログイン状態が切れていたので、ログインし直しました`);
      r = await openRole(roleName, { browser, scenario, studio, timeoutMs });
    }
    if (r.how === "state" && !(await stillLoggedIn(roleName, r, sessionBefore))) {
      await r.context.close().catch(() => {});
      dropState(roleName);
      notes.push(`役「${roleName}」: 保存したログイン状態が切れていたので、ログインし直しました`);
      r = await openRole(roleName, { browser, scenario, studio, timeoutMs });
      if (!(await stillLoggedIn(roleName, r, readSession(studio)))) {
        await r.context.close().catch(() => {});
        dropState(roleName);
        fail(EXIT.LOGIN, `役「${roleName}」でログインし直しても、ログインできた状態になりません`, "少し待ってから、同じ依頼をもう一度送ってください");
      }
    }
    opened.set(roleName, r);
    return r;
  };

  /** work/shoot-tmp の画像を output/ へ移す */
  const publish = () => {
    for (const s of shot) {
      fs.renameSync(s.tmpFile, path.join(p.output, `${s.slug}.png`));
      writeMarksRecord(studio, s.slug, s.dropped);
    }
    return shot.map((s) => s.slug);
  };

  /** いま撮っているカットの場所（止まったときの取り消しの確かめの文に使う） */
  let curWhere = cuts.length ? `cuts[${cuts[0].slug}]` : "cuts";
  try {
    for (const cut of cuts) {
      const where = `cuts[${cut.slug}]`;
      curWhere = where;
      const r = await open(cut.role);
      const vp = scenario.viewports[scenario.roles[cut.role].viewport];
      const vars = { ...r.vars, ...readSession(studio) };
      const hooks = {
        // 0.3.7: 台本から分からなかった（名前の無い対象の）確定も、押す直前に前の回の記録と照らす
        beforeClick: ({ name }) => {
          // 1.35 E: 操作して見せるとき、写真では押してよいボタンも押さない（nameMatches で書いた手順も、実際の名前で確かめる）
          if (scenario.app.operate !== null && typeof scenario.app.operate === "object" && isAllowedConfirm(scenario, name)) {
            throw new TorisetsuError(EXIT.FAIL, `${where}: 操作して見せるとき（app.operate）、書き換えるボタン「${name}」を押すのは動画の中だけです。写真では押さないので、押す前に止めました`, "このカットの押す手順を消し、枠（marks）で説明してください");
          }
          const hit = recordedPress(prevConfirms.get(cut.slug), name);
          if (!hit) return;
          const e = new TorisetsuError(EXIT.FAIL, confirmAgainMessage(where, hit), confirmAgainHint(studio, cuts, [cut.slug]));
          e.confirmAgain = true;
          throw e;
        },
        afterClick: ({ name, settled }) => {
          if (!isConfirmPress(name, settled, scenario)) return;
          const line = confirmLine(cut.slug, name, settled);
          confirms.push(line);
          console.log(line);
          // 0.3.7: その場で記録する（このあと止まっても、次の回に同じ確定を押さないように）
          addConfirmRecord(studio, "shoot", { slug: cut.slug, role: cut.role, button: name, line });
        },
        // 0.4.0: 待ちが上限に当たったら、終わっていない通信を 1 行で出す（止めない）
        onQuietTimeout: ({ index, settled }) => {
          const text = quietTimeoutText(settled);
          if (text) console.log(`注意: ${where}.steps[${index}]: ${text}`);
        },
      };
      await runSteps(r.page, cut.steps, { scenario, studio, role: cut.role, vars, where: `${where}.steps`, browser, timeoutMs, hooks, enforceWrites: true });
      const patch = {};
      for (const k of readVarNames(cut.steps)) if (vars[k] !== undefined) patch[k] = vars[k];
      if (Object.keys(patch).length) {
        writeSession(studio, patch);
        Object.assign(r.vars, patch);
      }
      // 0.4.0: 読み込み中の表示が残っていたら、消えるまで待つ（枠を測る前。待つあいだに画面の並びが変わるため）。残れば撮らずに止める
      const lw = await waitLoadingGone(r.page, scenario);
      if (lw.left.length) {
        fail(EXIT.FAIL, `${where}: 画面に読み込み中の表示（${lw.left.join("・")}）が ${Math.round(LOADING_WAIT_MS / 1000)} 秒たっても残っているので、撮らずに止めました`, LOADING_HINT);
      }

      const { boxes, outside, many, missing, hidden } = await measureMarks(r.page, cut, vars, vp, `${where}.marks`, timeoutMs);
      // 0.3.1: 対象が見つからない枠は外して撮る（枠は押さないので止めない。押す手順・waitFor は今までどおり止まる）
      // 0.3.5: 対象が見えていない枠（切れている・固定の帯に覆われている）も外して撮る。外した枠に数える
      const dropped = [...[...missing].map(([j, msg]) => ({ j, msg, why: "見つからない" })), ...[...hidden].map(([j, msg]) => ({ j, msg, why: "見えない" }))].sort((a, b) => a.j - b.j);
      for (const { j, msg, why } of dropped) {
        const label = (cut.marks ?? []).length === 1 ? "" : ` ${cut.marks[j].n}`;
        console.log(`注意: ${cut.slug} の枠${label}（${describeTarget(cut.marks[j].target)}）が${why}ので外しました（${msg}）。画像とガイドの説明から、この枠を外しています`);
        droppedLines.push(`${cut.slug} の枠${label}（${describeTarget(cut.marks[j].target)}）`);
      }
      const droppedJ = dropped.map((d) => d.j);
      for (const [j, count] of [...many].sort((a, b) => a[0] - b[0])) {
        const n = boxes.find((b) => b.j === j)?.n;
        notes.push(
          `${cut.slug}: 枠 ${n === null || n === undefined ? "（番号なし）" : n}（${where}.marks[${j}]）の ${describeTarget(cut.marks[j].target)} が ${count} 件見えているので、見えている最初の 1 つに枠を付けました。ほかの 1 つに付けたいときは、台本の対象を hasText などで絞ってください`,
        );
      }
      if (outside.length) notes.push(`${cut.slug}: 枠 ${outside.join("・")} が 1 画面に入りきりません（画面の外の部分は写りません）`);
      const st = await settle(r.page);
      if (st.timedOut) notes.push(`${cut.slug}: 画面の読み込みが ${Math.round(CONST.settleMaxMs / 1000)} 秒で落ち着かなかったので、そのまま撮りました`);
      // 0.3.9: 写さない要素（hide）を隠す <style> が本当に効いているかを、撮る直前に確かめる（効いていなければ撮らずに止める）
      await assertHideWorks(r.page, scenario, where);

      let drawn;
      let left = -1;
      const tmpFile = path.join(tmp, `${cut.slug}.png`);
      try {
        drawn = await r.page.evaluate(drawMarks, {
          marks: boxes.map((m) => ({ n: m.n, box: m.box })),
          attr: MARK_ATTR,
          c: { markColor: CONST.markColor, markWidth: CONST.markWidth, markRadius: CONST.markRadius, markOffset: CONST.markOffset, badgeSize: CONST.badgeSize },
        });
        await r.page.screenshot({ path: tmpFile, fullPage: false, animations: "allow", caret: "initial" });
      } finally {
        left = await r.page.evaluate(removeMarks, MARK_ATTR).catch(() => -1);
        if (left !== 0) fail(EXIT.FAIL, `${where}: 撮ったあとの注釈が取り除けません（残り ${left}）`, "もう一度撮ってください");
      }
      fs.writeFileSync(
        path.join(tmp, `${cut.slug}.marks.json`),
        JSON.stringify({ slug: cut.slug, role: cut.role, viewport: vp, marks: boxes.map((m, i) => ({ j: m.j, n: m.n, label: m.label, box: m.box, ...drawn[i] })), dropped: droppedJ, leftAfter: left }, null, 2) + "\n",
      );
      // 1.35: 開くだけのボタンを押したあと、撮る間に出た書き込みを取り消していれば止める（取り消しはこの回の終わりまで張ったまま）
      await checkOpenGuard(r.page, where);
      shot.push({ slug: cut.slug, tmpFile, dropped: droppedJ });
      console.log(`撮りました: output/${cut.slug}.png（${cut.title}・枠 ${boxes.length}${droppedJ.length ? `・外した枠 ${droppedJ.length}` : ""}）`);
    }
    // 1.35: 撮影の終わりで、開くだけのボタンの書き込みの取り消しを確かめてから外す（取り消していれば、画像を出さずに止める）
    for (const r of opened.values()) await endOpenGuard(r.page, `cuts[${cuts[cuts.length - 1].slug}]`);
  } catch (e0) {
    let e = e0;
    // 1.35 T9: 開くだけのボタン（app.opens）のあと、click 以外の手順（waitText の時間切れなど）や runSteps のあと（読み込み中・枠・
    // hide・撮影）の誤りで止まっても、その間に取り消した書き込みがあれば、元の誤りより先にそれで止める（record の止まったときと同じ）。
    // 取り消しのエラーは forbid なので、撮れた分も output/ に出さない。確かめ自体の失敗（ページが閉じたなど）では元の誤りを隠さない
    // すでに押さないもの・取り消しで止まっているとき（forbid）は、そのまま（同じ取り消しを 2 度言わない）
    for (const r of e0 instanceof TorisetsuError && e0.forbid ? [] : opened.values()) {
      try {
        await checkOpenGuard(r.page, curWhere);
      } catch (ge) {
        if (ge instanceof TorisetsuError && ge.forbid) {
          e = ge;
          break;
        }
      }
    }
    const forbid = e instanceof TorisetsuError && e.forbid;
    if (forbid) {
      for (const s of shot) fs.rmSync(s.tmpFile, { force: true });
      if (e instanceof TorisetsuError) e.message += "\n押さないもの・開かないページに当たったので、この回の画像は 1 枚も output/ に出していません";
    } else if (shot.length) {
      const saved = publish();
      if (e instanceof TorisetsuError) e.message += `\n止まる前に撮れた ${saved.length} 枚（${saved.join("・")}）は output/ に出しました`;
    }
    // 止まったときも、確定を押したかどうかを必ず出す（押していれば、データがもう 1 件できている）
    if (e instanceof TorisetsuError) {
      if (droppedLines.length) e.message += `\n${droppedSummary()}`;
      e.message += `\n${confirmSummary()}`;
      if (confirms.length) e.message += "\n打ち直すと、もう 1 件できます";
    } else console.log(confirmSummary());
    if (e instanceof TorisetsuError && e.code === EXIT.FAIL && !forbid && !e.confirmAgain) {
      const at = cuts.find((c) => !shot.some((s) => s.slug === c.slug));
      // 確定を押したカットで止まったら --only を勧めない（同じログインで入るので、データが 2 件目になる）
      const confirmedHere = at && confirms.some((l) => l.startsWith(`確定を押しました: ${at.slug} の`));
      // 0.3.7: 押した確定は記録してあるので、打ち直す前に、作られたデータと記録を使う人が消す（消さないと次の回は押す前に止まる）
      if (confirmedHere) e.hint = `${e.hint ? `${e.hint}。` : ""}アプリで作られたデータ（予約など）を消し、Finder／エクスプローラーで記録 ${quotePath(confirmRecordFile(studio, "shoot", at.slug))} を削除してから、台本を直して node ${quotePath(SELF)}（--only を付けずに全部を撮り直す。確定を押すカットは新しいログインで撮る）`;
      else if (at && !e.hint) e.hint = `台本を直してから node ${quotePath(SELF)} --only ${at.slug}`;
    }
    throw e;
  } finally {
    for (const r of opened.values()) await r.context.close().catch(() => {});
    await browser.close().catch(() => {});
  }

  const saved = publish();
  for (const n of notes) console.log(`注意: ${n}`);
  console.log(droppedSummary());
  console.log(confirmSummary());
  const session = readSession(studio);
  const keys = Object.keys(session).filter((k) => k !== "baselineCustomerName");
  console.log(`撮れた画像: ${saved.length} 枚（${studioPaths(studio).output}）`);
  if (fullRun) console.log("ログイン: 全部のカットを撮ったので、どの役も新しくログインしました（前の回の会員は使っていません）");
  console.log(`state/session.json に入っている値の名前: ${keys.join("・") || "（なし）"}`);
  return EXIT.OK;
}
