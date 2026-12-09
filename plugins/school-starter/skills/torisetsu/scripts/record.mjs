#!/usr/bin/env node
/**
 * 動画の手順（台本の video.steps）を録画する。narrate.mjs のあと、mux.mjs の前に使う。
 *
 *   node <torisetsu>/scripts/record.mjs [--studio <作業フォルダ>] [--only <動画の id>]
 *
 * 章ごとの動画（台本の videos。0.2.4）は 1 本ずつ、それぞれ新しい context（新しいログイン）で録る。--only <id> でその 1 本だけ。
 * app.press が main のとき、作るデータは動画全体で 1 件（撮影の 1 件と合わせて最大 2 件）にする決まり: 2 本目以降の動画で確定を押したら
 * 「警告:」の行を出す（validate も前もって注意する。all なら出さない）。
 * 押す前の門と押したあとの保険（0.3.0）は shoot と同じ（runSteps の ctx の enforceWrites を真にする）
 * 確定の記録（0.3.7）も shoot と同じ: 確定を押して書き込みが出たら work/confirmed/record-<動画の slug>.json に記録し、次の回に同じ動画で
 * 同じボタンを押そうとしたら押す前に止める（終了コード 3。台本から分かるものはブラウザを開く前）。次にすることは
 * (a) 録れている動画をそのまま使い、記録のある動画は録り直さずに先へ進む（既定。動画があるとき）／(b) データと記録を消して録り直す
 *
 * 守ること（順番が安全そのもの）:
 *   1. 録画は context を作った瞬間から始まる。だから lib.openRole の initScripts で document-start に
 *      カーテン（画面全体を覆う不透明な板）と矢印カーソルを入れる（hide の CSS は lib が先に入れる）
 *   2. 最初の手順（goto）の画面が出て、カーテンが張られていること・hide の <style> があること・
 *      hide に当たる要素が全部 visibility: hidden であることを確かめてから、カーテンを外す（その時刻が firstPaintSec）
 *   3. 各手順は narration.json の sec が「最低の長さ」。操作は手順の始めに行い（カーソル移動 → 赤い枠 → 白い波紋 → 押す）、
 *      残りの時間はそのまま見せる。操作が sec に収まらなければ、その手順を「操作の時間＋少しの見せ時間」まで伸ばして続ける
 *      （伸ばした秒は timing.json の steps[].stretchSec。mux がその手順の声の後ろに無音を足して合わせる）。
 *      伸ばした結果、動画の長さが video.maxSec を超えるときだけ止める
 *   4. 手順の前後と待っているあいだ、hide に当たる全要素の computed visibility を確かめる。1 つでも見えたら止める
 *   5. 失敗したら .webm を残さない（隠したつもりで隠せていない動画が残るのが最悪）
 *   6. 最後の手順のあとで、最後の画面に出ている日付（例「10月14日」）と、clickFirst で選んだ候補（var）を控え、
 *      roles.<役>.nameRead を実行して会員名を読む（撮る範囲の外。mux の -t で切る）。最後に「録画の結果」の 1 行で出す
 *      （日付・会員名・押したボタンの名前は使う人に見せてよい値。hrefFrom・read の値は出さない）
 *   7. scrollTo の手順では、スクロールのあとにカーソルを対象へ動かす（押さないので、赤い枠と波紋は出さない）
 *   8. 押したあとは lib の runSteps が画面が落ち着くまで待つ（その時間は手順の操作の時間に入る）。押したときに書き込み
 *      （データを作る確定など）が出たら「確定を押しました: video.steps[N] の「…」（…）」の 1 行を出す。動画でも確定まで見せる
 *      （録画は保存したログイン状態を使わず、動画の手順の中でデモのログインをするので、撮影とは別の新しい利用者で 1 件）。確定を押したあとに retryOnText の言葉が出ても
 *      録り直さずに止める（録り直すと、もう 1 件できるため）。goto の直後の待ちの読み込み直し（shoot の保険）は録画ではしない
 *
 *   9. point の手順（0.2.4）は scrollTo と同じく押さない。カーソルを対象へ動かし、赤い枠だけを少し長めに出す（波紋は出さない）
 *      0.3.4: 枠を出してから POINT_HOLD_MS は手順を終えない（短い手順は伸ばす。次の手順のスクロールで枠が画面の外へ送られないように）
 *      0.3.5: その伸ばしには見せ時間（STRETCH_TAIL_MS）を足さない（pointStepSec）。対象が見えていない（lib の ensureVisible で
 *      直せない）ときは枠を出さず「注意:」の 1 行を出して先へ進む（timing.json の hiddenPoints）
 *  10. 録り終えたら「声の無い間」（声の 1 文が終わってから次の声まで）を測り、最長の秒を 1 行出す（timing.json の silentGaps）。
 *      3 秒を超えた所があれば「注意:」の行（scenario.md 9 章の並べ方の目安）
 *  11. 押した（click・clickFirst）あとの最初の waitFor（target）・waitText の対象が画面の外なら、画面に入れる（0.3.3。lib の
 *      runSteps に revealAfterClick を渡す。見出しは上に寄せ、固定の帯を避ける）。一覧の下の行を押すと、上に出た詳細が
 *      画面の外のまま写った（撮影の画像は正しかった）。point はもともと対象へスクロールする
 *  12. 0.4.0: goto のあとも lib の runSteps が画面が落ち着くまで待つ（その時間も手順の操作の時間に入る）。手順ごとに、見えている
 *      読み込み中の印（lib の loadingSigns）があれば「注意:」の 1 行を出す（録画は続けて撮るので、待たず・止めない。手順ごとに
 *      待つと声の無い間が戻るため）。台本の app.ignoreLoading: true で外せる。待ちが上限に当たったら、終わっていない通信を
 *      「注意:」の 1 行で出す（lib の quietTimeoutText）
 *
 * 書き出すもの: work/<slug>.webm・work/<slug>.timing.json
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CONST,
  EXIT,
  HIDE_ATTR,
  describeTarget,
  SCRIPTS_DIR,
  TorisetsuError,
  confirmLine,
  addConfirmRecord,
  confirmAgainMessage,
  confirmRecordFile,
  readConfirmRecord,
  recordedPress,
  stepsPressRecorded,
  fail,
  isConfirmPress,
  main,
  pressModeOf,
  parseArgs,
  studioDir,
  studioPaths,
  ensureStudioDirs,
  loadScenario,
  readSession,
  videoTimeline,
  launchBrowser,
  openRole,
  runSteps,
  settle,
  loadingSigns,
  quietTimeoutText,
  hideSelector,
  effectiveHide,
  toYmd,
  interpolate,
  selectVideos,
  videoFiles,
  quotePath,
  restorePendingLedger,
  holdLedgerLock,
  checkOpenGuard,
  endOpenGuard,
  restoreEntry,
  restoreLine,
  manualRestoreText,
  readSettingValue,
  readLedger,
  ledgerAdd,
  ledgerUpdate,
  ledgerRemove,
  newRunId,
  LEDGER_FILE,
  CLEANUP_TIMEOUT_MS,
  isAllowedConfirm,
  operatePressProblem,
  toggleKeyOf,
  sameKeyItems,
} from "./lib.mjs";

export const CURTAIN_ID = "ts-curtain";
export const CURTAIN_COLOR = "#7f7f7f";
/** カーテンを外したことを、同じタブの次のページへ伝える印（sessionStorage のキー） */
export const CURTAIN_FLAG = "__tsCurtainReleased";
export const CURSOR_ID = "ts-cursor";
const CURSOR_STYLE_ID = "ts-cursor-style";
const CURSOR_POS_KEY = "__tsCursorPos";
/** 矢印の先端（カーソルの左上からのずれ。下の SVG の先端の座標） */
export const CURSOR_TIP = Object.freeze({ x: 4, y: 2 });
/** 押す前に、枠と波紋を見せておく時間（ミリ秒） */
const FX_LEAD_MS = 120;
/** point（指すだけ）の赤い枠を出しておく時間（ミリ秒。押す枠より長め） */
export const POINT_FRAME_MS = 1800;
/**
 * point の赤い枠を出してから、手順を終えない時間（ミリ秒。0.3.4）。枠が消え始める（ts-fl の 75%）まで。
 * 短い手順（sleep 1 秒）では、カーソルを動かし終えて枠を出した直後に次の手順のスクロールで枠ごと画面の外へ送られ、
 * 枠がほとんど写らなかった（予行: 1 秒の point で枠が見えたのは約 0.1〜0.2 秒）
 */
export const POINT_HOLD_MS = Math.round(POINT_FRAME_MS * 0.75);

/**
 * 手順の操作の時間（伸ばすかを決める busyMs）に、point の枠を見せる時間を入れる（0.3.4）
 * @param {number} stepStartMs 手順の始まり @param {number} nowMs 手順の操作が終わった時刻
 * @param {number | null} pointAtMs その手順で point の枠を出した時刻（出していなければ null）
 */
export function pointHoldBusyMs(stepStartMs, nowMs, pointAtMs) {
  const busy = nowMs - stepStartMs;
  if (pointAtMs === null || pointAtMs === undefined) return busy;
  return Math.max(busy, pointAtMs - stepStartMs + POINT_HOLD_MS);
}
/** 「声の無い間」がこれを超えたら注意の行を出す（秒） */
export const SILENT_GAP_WARN_SEC = 3;
/** 待っているあいだに hide を確かめる間隔（ミリ秒） */
const HIDE_POLL_MS = 250;
/**
 * 録画で押したあとの待ち（lib の waitScreenQuiet に渡す）。書き込みの応答・出ている要求・画面の移動は shoot と同じく待つが、
 * 最低の待ちは置かず、静かな長さも短くする。録画の手順は声の長さ（最低の長さ）で進み、押したあとの画面はその残りの時間で
 * 見せるので、ここで長く待つと手順が伸びて声のあとに無音が増える（画面が移った先は次の手順の waitFor で待つ）
 */
export const RECORD_SETTLE = Object.freeze({ minMs: 0, quietMs: 250, maxMs: 10000 });
/** 操作が手順の秒に収まらず伸ばすとき、操作のあとに画面を見せておく時間（ミリ秒） */
export const STRETCH_TAIL_MS = 400;

/**
 * 手順の実際の長さ（秒）。sec は最低の長さで、操作が収まらなければ「操作の時間＋見せ時間」を 0.1 秒に切り上げる
 * @param {number} plannedSec 台本（narration.json）の長さ
 * @param {number} busyMs 手順の始めから操作が終わるまで（ミリ秒）
 * @param {number} [tailMs] 伸ばすときに足す見せ時間（0.3.5。既定 STRETCH_TAIL_MS）
 */
export function stepLengthSec(plannedSec, busyMs, tailMs = STRETCH_TAIL_MS) {
  if (busyMs <= plannedSec * 1000) return plannedSec;
  return Math.max(plannedSec, Math.ceil(Number(((busyMs + tailMs) / 100).toFixed(6))) / 10);
}

/**
 * point の手順の実際の長さ（秒。0.3.5）。枠を見せる時間（POINT_HOLD_MS）で伸ばすときは、見せ時間（STRETCH_TAIL_MS）を足さない
 * （枠を見せている時間そのものが見せ時間。0.3.4 は足していて、1 秒の point が 2.6 秒になり、声の無い間が 3 秒を超えた:
 * 予行の管理の動画で最長 3.2 → 5.9 秒・3 秒超 4 か所）。操作だけで伸びるときは stepLengthSec のまま
 * @param {number} plannedSec @param {number} busyMs pointHoldBusyMs の値 @param {boolean} heldForPoint 枠を見せる時間で伸ばしたか
 */
export function pointStepSec(plannedSec, busyMs, heldForPoint) {
  return stepLengthSec(plannedSec, busyMs, heldForPoint ? 0 : STRETCH_TAIL_MS);
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- ページの中で動くもの（init script）

/**
 * カーテン。document-start で html::before の不透明な板を入れ、消されたら入れ直す。
 * 外すのは window.__tsCurtainRelease() を呼んだときだけ。外したら sessionStorage に印を残し、
 * 同じタブの次のページでは張らない（動画の途中で板が出ないように。hide の CSS は lib が毎ページ入れる）
 * @param {{ id: string, color: string, flag: string }} arg
 */
export function curtainInit(arg) {
  try {
    if (window.sessionStorage.getItem(arg.flag) === "1") return;
  } catch {
    // sessionStorage が使えないときは毎ページ張る（record が外す）
  }
  const css = `html::before{content:"";position:fixed;inset:0;background:${arg.color};z-index:2147483647;pointer-events:none;}`;
  window.__tsCurtainReleased = false;
  const ensure = () => {
    if (window.__tsCurtainReleased) return;
    const root = document.documentElement;
    if (!root) return;
    if (document.getElementById(arg.id)) return;
    const s = document.createElement("style");
    s.id = arg.id;
    s.textContent = css;
    (document.head || root).appendChild(s);
  };
  ensure();
  const mo = new MutationObserver(() => {
    if (window.__tsCurtainReleased) {
      mo.disconnect();
      return;
    }
    ensure();
  });
  mo.observe(document, { childList: true, subtree: true });
  window.__tsCurtainRelease = () => {
    window.__tsCurtainReleased = true;
    mo.disconnect();
    try {
      window.sessionStorage.setItem(arg.flag, "1");
    } catch {
      // 印を残せなくても、次のページで record がもう一度外す
    }
    const el = document.getElementById(arg.id);
    if (el) el.remove();
  };
}

/**
 * 矢印カーソル・赤い枠・白い波紋の見た目を入れる。body ができたらカーソルを足し、消されたら足し直す。
 * 前のページの位置を sessionStorage から戻す（ページが移ってもカーソルが飛ばない）
 * @param {{ id: string, styleId: string, posKey: string, css: string, svg: string }} arg
 */
export function cursorInit(arg) {
  const ensure = () => {
    const root = document.documentElement;
    if (!root) return;
    if (!document.getElementById(arg.styleId)) {
      const s = document.createElement("style");
      s.id = arg.styleId;
      s.textContent = arg.css;
      (document.head || root).appendChild(s);
    }
    if (document.body && !document.getElementById(arg.id)) {
      const c = document.createElement("div");
      c.id = arg.id;
      c.setAttribute("aria-hidden", "true");
      c.innerHTML = arg.svg;
      let pos = null;
      try {
        pos = JSON.parse(window.sessionStorage.getItem(arg.posKey) || "null");
      } catch {
        pos = null;
      }
      if (pos && typeof pos.left === "number") {
        c.style.left = `${pos.left}px`;
        c.style.top = `${pos.top}px`;
        c.style.opacity = "1";
      } else {
        c.style.left = `${Math.round(window.innerWidth / 2)}px`;
        c.style.top = `${Math.round(window.innerHeight / 2)}px`;
      }
      document.body.appendChild(c);
    }
  };
  ensure();
  document.addEventListener("DOMContentLoaded", ensure);
  new MutationObserver(ensure).observe(document, { childList: true, subtree: true });
}

const CURSOR_SVG =
  '<svg width="30" height="38" viewBox="0 0 30 38">' +
  '<path d="M4 2 L4 27 L10.5 21 L14.5 30.5 L18.5 28.8 L14.7 19.6 L23 19.2 Z" fill="#fff" stroke="#1A1A18" stroke-width="2.2" stroke-linejoin="round"/>' +
  "</svg>";

/** カーソル・枠・波紋の CSS（アニメーションは止めない） */
export function fxCss() {
  return [
    `#${CURSOR_ID}{position:fixed;width:30px;height:38px;pointer-events:none;z-index:2147483646;opacity:0;`,
    `transition:left ${CONST.cursorMoveMs}ms cubic-bezier(.4,0,.2,1),top ${CONST.cursorMoveMs}ms cubic-bezier(.4,0,.2,1),opacity .2s;`,
    "filter:drop-shadow(0 2px 4px rgba(0,0,0,.45))}",
    `#${CURSOR_ID}.ts-press{transform:translate(1px,1px)}`,
    "@keyframes ts-rp{0%{width:12px;height:12px;opacity:1;border-width:6px}70%{opacity:.9}100%{width:96px;height:96px;opacity:0;border-width:2px}}",
    `.ts-ripple{position:absolute;border:6px solid ${CONST.rippleColor};border-radius:50%;transform:translate(-50%,-50%);pointer-events:none;`,
    "z-index:2147483645;box-shadow:0 0 0 2px rgba(0,0,0,.35),0 2px 10px rgba(0,0,0,.5);",
    `animation:ts-rp ${CONST.rippleMs}ms cubic-bezier(.2,.7,.4,1) forwards}`,
    "@keyframes ts-fl{0%{opacity:0}10%{opacity:1}75%{opacity:1}100%{opacity:0}}",
    `.ts-frame{position:absolute;pointer-events:none;z-index:2147483644;box-sizing:border-box;border:${CONST.markWidth}px solid ${CONST.markColor};`,
    `border-radius:${CONST.markRadius}px;animation:ts-fl ${CONST.rippleMs + 200}ms ease-out forwards}`,
    `.ts-frame.ts-point{animation-duration:${POINT_FRAME_MS}ms}`,
  ].join("");
}

export const curtainScript = { fn: curtainInit, arg: { id: CURTAIN_ID, color: CURTAIN_COLOR, flag: CURTAIN_FLAG } };
export const cursorScript = { fn: cursorInit, arg: { id: CURSOR_ID, styleId: CURSOR_STYLE_ID, posKey: CURSOR_POS_KEY, css: fxCss(), svg: CURSOR_SVG } };

// ---------------------------------------------------------------- ページの検査と演出（Node 側から呼ぶ）

/** 画面の切り替わりの最中に page.evaluate が受けるエラー（前のページの中身が消えた）か */
export function isNavigationRace(e) {
  const msg = e instanceof Error ? e.message : String(e);
  return /Execution context was destroyed|Cannot find context with specified id/.test(msg);
}

/** 切り替わりの最中だったときに、新しいページで測り直す回数と間隔 */
export const NAV_RETRY = Object.freeze({ tries: 60, waitMs: 50 });

/**
 * page.evaluate を、画面の切り替わり（押したあとに次のページへ移る途中）に耐える形で呼ぶ。
 * 切り替わりのエラーなら、新しいページの DOM ができるのを待って同じものをもう一度測る（結果を作り話にしない）。
 * それ以外のエラーはそのまま投げる。上限まで測れなければ録画を止める（測れないまま「隠れていた」とはしない）
 * @param {any} page
 * @param {Function} fn
 * @param {unknown} [arg]
 * @param {{ tries?: number, waitMs?: number }} [opts]
 */
export async function evaluateAcrossNav(page, fn, arg, opts = {}) {
  const tries = opts.tries ?? NAV_RETRY.tries;
  const waitMs = opts.waitMs ?? NAV_RETRY.waitMs;
  for (let i = 1; ; i++) {
    try {
      return await page.evaluate(fn, arg);
    } catch (e) {
      if (!isNavigationRace(e)) throw e;
      if (i >= tries) {
        fail(EXIT.FAIL, `画面の切り替わりが終わらず、ページの中を確かめられませんでした（${tries} 回）。動画は残していません`, "アプリの画面が切り替わるのに時間がかかっています。少し待ってから、同じ依頼をもう一度送ってください");
      }
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await sleepMs(waitMs);
    }
  }
}

/** カーテンが張られているか（<style> があり、html::before が画面全体を覆う形になっているか） */
export async function curtainIsUp(page) {
  return evaluateAcrossNav(page, (id) => {
    if (!document.getElementById(id)) return false;
    const cs = getComputedStyle(document.documentElement, "::before");
    return cs.position === "fixed" && cs.content !== "none" && cs.content !== "normal";
  }, CURTAIN_ID);
}

/** hide の <style>（lib が document-start で入れる）があるか */
export async function hideStylePresent(page) {
  return evaluateAcrossNav(page, (attr) => document.getElementsByTagName("style").length > 0 && Array.from(document.getElementsByTagName("style")).some((s) => s.hasAttribute(attr)), HIDE_ATTR);
}

/**
 * hide に当たる全要素（とその中身）の computed visibility が hidden かを数える
 * @returns {Promise<{ matched: number, hidden: number }>}
 */
export async function hideCheck(page, selector) {
  if (!selector) return { matched: 0, hidden: 0 };
  return evaluateAcrossNav(page, (sel) => {
    const els = Array.from(document.querySelectorAll(sel));
    let hidden = 0;
    for (const el of els) {
      const all = [el, ...Array.from(el.querySelectorAll("*"))];
      if (all.every((x) => getComputedStyle(x).visibility === "hidden")) hidden++;
    }
    return { matched: els.length, hidden };
  }, selector);
}

/** カーテンを外し、描画 2 コマを待つ */
async function releaseCurtain(page) {
  await evaluateAcrossNav(page, (id) => {
    if (typeof window.__tsCurtainRelease === "function") window.__tsCurtainRelease();
    const el = document.getElementById(id);
    if (el) el.remove();
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
  }, CURTAIN_ID);
}

/**
 * 矩形の右下の角（カーソルの矢印の先を置く場所。文字を隠さない）
 * @param {{ x: number, y: number, width: number, height: number }} box
 */
export function cornerOf(box) {
  return { x: box.x + box.width - 2, y: box.y + box.height - 2, width: 2, height: 2 };
}

/**
 * カーソルを矩形の中央へ動かし（矢印の先端が中央に来る）、動き終わったあとの先端の位置を返す
 * @param {any} page
 * @param {{ x: number, y: number, width: number, height: number }} box
 */
export async function moveCursorTo(page, box) {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await evaluateAcrossNav(
    page,
    ({ id, posKey, left, top }) => {
      const c = document.getElementById(id);
      if (!c) return;
      c.style.opacity = "1";
      c.style.left = `${left}px`;
      c.style.top = `${top}px`;
      try {
        window.sessionStorage.setItem(posKey, JSON.stringify({ left, top }));
      } catch {
        // 位置を残せなくても動かすことはできる
      }
    },
    { id: CURSOR_ID, posKey: CURSOR_POS_KEY, left: cx - CURSOR_TIP.x, top: cy - CURSOR_TIP.y },
  );
  await sleepMs(CONST.cursorMoveMs + 60);
  return evaluateAcrossNav(
    page,
    ({ id, tip }) => {
      const c = document.getElementById(id);
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { x: r.left + tip.x, y: r.top + tip.y };
    },
    { id: CURSOR_ID, tip: CURSOR_TIP },
  );
}

/** 押す場所に赤い枠と白い波紋を出す（実際に押すのは呼び出し側） */
export async function showClickFx(page, box) {
  await evaluateAcrossNav(
    page,
    ({ id, b, off, ms }) => {
      // 文書の座標に置く（押したあとにページがスクロールしても、枠と波紋が押した場所に付いていく）
      const host = document.documentElement;
      const sx = window.scrollX;
      const sy = window.scrollY;
      const fr = document.createElement("div");
      fr.className = "ts-frame";
      fr.style.left = `${b.x - off + sx}px`;
      fr.style.top = `${b.y - off + sy}px`;
      fr.style.width = `${b.width + off * 2}px`;
      fr.style.height = `${b.height + off * 2}px`;
      host.appendChild(fr);
      setTimeout(() => fr.remove(), ms + 300);
      const rp = document.createElement("div");
      rp.className = "ts-ripple";
      rp.style.left = `${b.x + b.width / 2 + sx}px`;
      rp.style.top = `${b.y + b.height / 2 + sy}px`;
      host.appendChild(rp);
      setTimeout(() => rp.remove(), ms + 100);
      const c = document.getElementById(id);
      if (c) {
        c.classList.add("ts-press");
        setTimeout(() => c.classList.remove("ts-press"), 240);
      }
    },
    { id: CURSOR_ID, b: box, off: CONST.markOffset, ms: CONST.rippleMs },
  );
  await sleepMs(FX_LEAD_MS);
}

/** 指す場所に赤い枠だけを出す（point。押さないので波紋もカーソルの押し込みも無い） */
export async function showPointFx(page, box) {
  await evaluateAcrossNav(
    page,
    ({ b, off, ms }) => {
      const host = document.documentElement;
      const fr = document.createElement("div");
      fr.className = "ts-frame ts-point";
      fr.style.left = `${b.x - off + window.scrollX}px`;
      fr.style.top = `${b.y - off + window.scrollY}px`;
      fr.style.width = `${b.width + off * 2}px`;
      fr.style.height = `${b.height + off * 2}px`;
      host.appendChild(fr);
      setTimeout(() => fr.remove(), ms + 300);
    },
    { b: box, off: CONST.markOffset, ms: POINT_FRAME_MS },
  );
}

/**
 * 声の無い間（声の手順の声が終わってから、次の声の手順が始まるまで）を、録画の手順の実際の長さから測る（0.2.4）。
 * 声の長さは narration.json の audioSec（無ければ sec − 0.6）。最後の声のあとの残り（動画の終わり）も 1 つに数える
 * @param {{ index: number, sec: number }[]} stepLog 録画の手順（実際の長さ）
 * @param {{ index: number, sec: number, audioSec?: number }[]} lines narration.json の lines
 * @returns {{ afterStep: number, sec: number }[]}
 */
export function silentGaps(stepLog, lines) {
  const byIndex = new Map(lines.map((l) => [l.index, l]));
  const out = [];
  /** @type {{ afterStep: number, sec: number } | null} */
  let cur = null;
  for (const st of stepLog) {
    const l = byIndex.get(st.index);
    if (l) {
      if (cur) out.push(cur);
      const audio = typeof l.audioSec === "number" ? l.audioSec : Math.max(0, l.sec - CONST.sayPadSec);
      cur = { afterStep: st.index, sec: Math.max(0, st.sec - audio) };
    } else if (cur) cur.sec += st.sec;
  }
  if (cur) out.push(cur);
  return out.map((g) => ({ afterStep: g.afterStep, sec: Number(g.sec.toFixed(2)) }));
}

/**
 * 矩形が止まるまで待って返す（80ms あけて 2 回同じなら止まったとみなす。最大 1 秒）
 * @param {any} locator
 */
export async function stableBox(locator) {
  const same = (a, b) => a && b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
  let prev = await locator.boundingBox().catch(() => null);
  const deadline = Date.now() + 1000;
  while (Date.now() < deadline) {
    await sleepMs(80);
    const cur = await locator.boundingBox().catch(() => null);
    if (same(prev, cur)) return cur;
    prev = cur;
  }
  return prev;
}

/**
 * 対象の中央に別の要素（固定のメニューなど）が重なっていたら、対象を画面の縦の中央へスクロールする
 * @param {any} locator
 * @returns {Promise<boolean>} スクロールしたか
 */
export async function uncover(locator) {
  return locator
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && (el === hit || el.contains(hit))) return false;
      el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      return true;
    })
    .catch(() => false);
}

/**
 * 録画の結果の 1 行（使う人に見せてよい値だけ: 最後の画面の日付・会員名・clickFirst で選んだボタンの名前）
 * @param {{ lastScreenDate: string | null, lastScreenDateText: string | null, memberName: string | null, picked: { var: string, value: string }[] }} r
 */
export function resultLine(r) {
  const parts = [];
  parts.push(r.lastScreenDate ? `最後の画面の日付 ${r.lastScreenDate}（画面の「${r.lastScreenDateText}」）` : "最後の画面の日付 なし（日付が出ていません）");
  if (r.memberName !== undefined) parts.push(`会員 ${r.memberName ?? "読めませんでした"}`); // 会員名を読まない役（管理者など）は undefined で、出さない
  if (r.picked.length) parts.push(`選んだ候補 ${r.picked.map((x) => `${x.var}＝${x.value}`).join("・")}`);
  return `録画の結果: ${parts.join("・")}`;
}

/**
 * 最後の画面の文字から最初の日付（「10月14日」「10/14」など）を取り出す。無ければ null
 * @param {string} text
 * @param {Date | number} [now]
 */
export function firstDateIn(text, now) {
  const s = String(text ?? "").normalize("NFKC");
  const m = /\d{4}\s*[-/年.]\s*\d{1,2}\s*[-/月.]\s*\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*日/.exec(s);
  if (!m) return null;
  const ymd = toYmd(m[0], now);
  return ymd ? { ymd, text: m[0].replace(/\s+/g, "") } : null;
}

/** カーソルの要素の数 */
async function cursorCount(page) {
  return page.evaluate((id) => document.querySelectorAll(`[id="${id}"]`).length, CURSOR_ID).catch(() => 0);
}

// ---------------------------------------------------------------- 原稿との照合

/**
 * narration.json の say が台本と 1 つでも違えば終了コード 5
 * @param {any} scenario
 * @param {any} narration
 * @param {string} studio
 * @param {any} [video] 照らす動画（省略は scenario.video。章ごとの動画は 1 本ずつ渡す）
 */
export function assertNarrationFresh(scenario, narration, studio, video = scenario.video) {
  const multi = scenario.videoMode === "multi";
  const hint = `node ${quotePath(path.join(SCRIPTS_DIR, "narrate.mjs"))} --studio ${quotePath(studio)}${multi ? ` --only ${video.slug}` : ""}`;
  const w0 = multi ? `videos[${video.slug}].steps` : "video.steps";
  const file = multi ? `work/${video.slug}.narration.json` : "work/narration.json";
  const lines = Array.isArray(narration?.lines) ? narration.lines : [];
  const want = video.steps.map((st, index) => ({ index, say: st.say })).filter((x) => typeof x.say === "string");
  const bad = [];
  if (lines.length !== want.length) bad.push(`文の数が違います（台本 ${want.length}・原稿 ${lines.length}）`);
  for (const w of want) {
    const l = lines.find((x) => x.index === w.index);
    if (!l) bad.push(`${w0}[${w.index}] の原稿がありません`);
    else if (l.say !== w.say) bad.push(`${w0}[${w.index}] の文が台本と違います`);
    else if (!(typeof l.sec === "number" && l.sec > 0)) bad.push(`${w0}[${w.index}] の長さ（sec）がありません`);
  }
  if (bad.length) fail(EXIT.STALE, `声の原稿（${file}）が台本と合っていません:\n  ${bad.join("\n  ")}`, `先に声を作り直してください: ${hint}`);
}

// ---------------------------------------------------------------- やり直し（retryOnText）

class RestartSignal extends Error {
  /** @param {number} index */
  constructor(index) {
    super("restart");
    this.index = index;
  }
}

const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const pickVar = (i) => `tsPick${i}`;

/**
 * 録画用の手順。retryOnText のある clickFirst に押した名前の変数を足し、前の回で押した名前を候補から外す
 * @param {any[]} steps
 * @param {Map<number, string[]>} excluded
 */
export function stepsForAttempt(steps, excluded) {
  return steps.map((st, i) => {
    if (st.do !== "clickFirst" || !st.retryOnText) return st;
    const out = { ...st, var: st.var ?? pickVar(i) };
    const ex = excluded.get(i) ?? [];
    if (ex.length) out.nameMatches = `^(?!(?:${ex.map(reEscape).join("|")})$)(?:${st.nameMatches ?? "[\\s\\S]*"})`;
    return out;
  });
}

// ---------------------------------------------------------------- 本体

/**
 * 前の回の確定をもう一度押す前に止めたときの「次にすること」（0.3.7。shoot の confirmAgainHint と同じ形）。
 * 記録のある動画が全部できていれば（work の .webm か output の .mp4）(a) を先に、(b) を後に書く。できていなければ (b) だけ
 * @param {string} studio @param {any} scenario @param {any[]} videos この回に録る動画 @param {string[]} slugs 記録のある動画
 */
function confirmAgainHint(studio, scenario, videos, slugs) {
  const files = (v) => videoFiles(studio, scenario, v);
  const made = (v) => fs.existsSync(files(v).webm) || fs.existsSync(files(v).mp4);
  const recFiles = slugs.map((slug) => quotePath(confirmRecordFile(studio, "record", slug))).join("・");
  const redo = `アプリで前の回に作られたデータ（予約など）を消してから、Finder／エクスプローラーで記録 ${recFiles} を削除して、同じ依頼文をもう一度送ってください`;
  const recorded = videos.filter((v) => slugs.includes(v.slug));
  if (!recorded.every(made)) return `記録のある動画（${slugs.join("・")}）がまだできていないので、録り直すしかありません: ${redo}`;
  const st = `--studio ${quotePath(studio)}`;
  const rest = videos.filter((v) => !slugs.includes(v.slug) && !made(v)).map((v) => `node ${quotePath(path.join(SCRIPTS_DIR, "record.mjs"))} ${st} --only ${v.slug}`);
  const next = rest.length
    ? `まだ無い動画だけを録ります: ${rest.join("・")}`
    : videos.every((v) => fs.existsSync(files(v).mp4))
      ? `次は node ${quotePath(path.join(SCRIPTS_DIR, "build.mjs"))} ${st}`
      : `次は node ${quotePath(path.join(SCRIPTS_DIR, "mux.mjs"))} ${st}`;
  return `(a) 前の回の動画をそのまま使うなら、記録のある動画（${slugs.join("・")}）は録り直さずに進みます。${next}／(b) 録り直すなら、${redo}`;
}

/** @param {string[]} argv */
export async function record(argv) {
  const { opts } = parseArgs(argv);
  const studio = studioDir(opts);
  const scenario = loadScenario(studio);
  if (!scenario.videos.length) fail(EXIT.USAGE, "台本に video がありません（動画を作らない台本です）");
  const videos = selectVideos(scenario, opts.only);
  const multi = scenario.videoMode === "multi";
  ensureStudioDirs(studio);
  // 1.35: 控え帳の鍵（work/created.lock）を、操作して見せるかどうかにかかわらず、走り始めてから終わりまで持つ（ほかの record・shoot・
  // explore が同じアプリを同時に動かして、この回の一時データを撮ったり、控えを前の回のものと取り違えて戻したりしないため）。
  // 控え戻しもこの鍵の中で行う。終わりと失敗のときに外す（プロセスの終わりにも外す）
  const releaseLock = holdLedgerLock(studio);
  try {
    return await recordLocked(scenario, studio, videos, multi);
  } finally {
    releaseLock();
  }
}

/** record の中身（鍵を持って呼ぶ） @param {any} scenario @param {string} studio @param {any[]} videos @param {boolean} multi */
async function recordLocked(scenario, studio, videos, multi) {
  // 0.4.0 E: 前の回の控え（強制終了などで戻せなかったもの）を、ほかの何よりも先に戻す（済むまで先に進まない）
  await restorePendingLedger(studio, scenario);
  // 声の原稿は、ブラウザを開く前に全部の動画ぶん確かめる（途中の動画で止まって、データだけできることが無いように）
  const prepared = videos.map((video) => ({ video, ...prepareVideo(scenario, video, studio) }));
  // 0.3.7: 前の回の確定の記録。台本から分かるものは、ブラウザを開く前に止める（録画・声はそのまま）
  for (const job of prepared) job.prevConfirm = readConfirmRecord(studio, "record", job.video.slug);
  const again = prepared.map((job) => ({ job, press: stepsPressRecorded(job.video.steps, job.prevConfirm) })).filter((x) => x.press);
  if (again.length) {
    fail(
      EXIT.FAIL,
      `${confirmAgainMessage(again[0].job.f.where, again[0].press)}\nブラウザは開いていません（録画と声はそのままです）\n確定はこの回では押していません（データは作っていません）`,
      confirmAgainHint(studio, scenario, videos, again.map((x) => x.job.video.slug)),
    );
  }

  const { browser } = await launchBrowser(studio);
  /** 確定を押した動画（作るデータは動画全体で 1 件にする決まり） */
  /** @type {string[]} */
  const confirmedIn = [];
  try {
    for (const job of prepared) {
      if (multi) console.log(`--- 動画 ${job.video.slug}（${job.video.title}・章 ${job.video.chapter}・役 ${job.video.role}）`);
      const confirmed = await recordOne(scenario, job, studio, browser);
      if (confirmed) {
        confirmedIn.push(job.video.slug);
        if (confirmedIn.length >= 2 && pressModeOf(scenario) !== "all") console.log(`警告: 確定を押した動画が ${confirmedIn.length} 本になりました（${confirmedIn.join("・")}）。データが動画全体で ${confirmedIn.length} 件できています。台本の確定を押す動画を 1 本にしてください`);
      }
    }
  } catch (e) {
    // 途中の動画で止まったとき: 前の動画はできている。前の動画で確定を押していれば、その 1 件はできている
    if (e instanceof TorisetsuError && multi && confirmedIn.length) e.message += `\nこれより前に録った動画（${confirmedIn.join("・")}）で確定を押しています（データが ${confirmedIn.length} 件できています）。録り直すときは止まった動画だけを --only で録ってください`;
    throw e;
  } finally {
    await browser.close().catch(() => {});
  }
  if (multi && prepared.length > 1) console.log(`録画した動画: ${prepared.map((j) => j.video.slug).join("・")}（${prepared.length} 本）・確定を押した動画: ${confirmedIn.length ? confirmedIn.join("・") : "なし"}`);
  console.log(`次: node ${quotePath(path.join(SCRIPTS_DIR, "mux.mjs"))} --studio ${quotePath(studio)}`);
  return EXIT.OK;
}

/**
 * 動画 1 本の声の原稿を読み、台本と照らし、手順の長さを決める（ブラウザは開かない）
 * @param {any} scenario @param {any} video @param {string} studio
 */
function prepareVideo(scenario, video, studio) {
  const f = videoFiles(studio, scenario, video);
  const narrateLine = `node ${quotePath(path.join(SCRIPTS_DIR, "narrate.mjs"))} --studio ${quotePath(studio)}${scenario.videoMode === "multi" ? ` --only ${video.slug}` : ""}`;
  if (!fs.existsSync(f.narration)) fail(EXIT.LOGIN, `声の原稿（${f.names.narration}）がありません`, `先に声を作ってください: ${narrateLine}`);
  let narration;
  try {
    narration = JSON.parse(fs.readFileSync(f.narration, "utf8"));
  } catch {
    fail(EXIT.STALE, `${f.names.narration} を読めません`, `声を作り直してください: ${narrateLine}`);
  }
  assertNarrationFresh(scenario, narration, studio, video);
  const timeline = videoTimeline({ ...scenario, video }, narration);
  if (timeline.some((t) => !(typeof t.sec === "number" && t.sec > 0))) fail(EXIT.STALE, "手順の長さが決まらないものがあります", `声を作り直してください: ${narrateLine}`);
  return { f, narration, timeline };
}

/**
 * 動画 1 本を録る（新しい context＝新しいログイン）。確定を押したら true
 * @param {any} scenario
 * @param {{ video: any, f: ReturnType<typeof videoFiles>, narration: any, timeline: { index: number, say: string | null, sec: number }[] }} job
 * @param {string} studio
 * @param {any} browser
 * @returns {Promise<boolean>}
 */
async function recordOne(scenario, job, studio, browser) {
  const { video, f, narration, timeline } = job;
  const W = f.where;
  const p = studioPaths(studio);
  const plannedTotal = timeline.reduce((a, t) => a + t.sec, 0);

  const vp = scenario.viewports[video.viewport];
  const size = { width: vp.width - (vp.width % 2), height: vp.height - (vp.height % 2) };
  const role = scenario.roles[video.role];
  const sel = hideSelector(effectiveHide(scenario));
  // 比べる相手（撮影のときの会員名）は録画の前に固定する。録画中に session.json が書き換わっても変わらない
  const baselineCustomerName = typeof readSession(studio).customerName === "string" ? readSession(studio).customerName : null;

  const webm = f.webm;
  const timingFile = f.timing;
  fs.rmSync(webm, { force: true });
  fs.rmSync(timingFile, { force: true });

  /** @type {Map<number, string[]>} */
  const excluded = new Map();
  /** 確定を押した（書き込みが出た）行。録り直すのは確定の前だけなので、最後の回のものがこの録画の全部 */
  /** @type {string[]} */
  let confirmsSoFar = [];
  /** 最後と止まったときに出す、確定を押したかどうかの行（shoot と同じ書き方） */
  const confirmSummary = () => (confirmsSoFar.length === 0 ? "確定はこの回では押していません（データは作っていません）" : confirmsSoFar.join("\n"));
  try {
    for (let attempt = 1; ; attempt++) {
      const recDir = path.join(p.work, `.rec-${process.pid}-${attempt}`);
      fs.mkdirSync(recDir, { recursive: true });
      let context = null;
      /** @type {Record<string, unknown> | null} */
      let attemptVars = null;
      // 0.4.0 E 操作して見せる: この回に控え帳へ書いた控えの key と、戻しに使うページ（成功・失敗とも、閉じる前に戻す）
      /** @type {string[]} */
      const opKeys = [];
      let pageRef = null;
      let cleanupRan = false;
      /** 控え帳に書いたこの回の控えを、同じページで新しい順に戻す（1 回だけ）。戻せたものは消し込む */
      const runCleanup = async () => {
        if (cleanupRan || !opKeys.length || !pageRef) return { results: [], failures: [] };
        cleanupRan = true;
        const results = [];
        const failures = [];
        for (const key of [...opKeys].reverse()) {
          const entry = readLedger(studio).find((x) => x.key === key);
          if (!entry) continue;
          const spec = video.cleanup[entry.cleanup];
          try {
            const r = await restoreEntry(pageRef, entry, spec, { scenario, studio, role: video.role, where: `${W}.cleanup[${entry.cleanup}]` });
            ledgerRemove(studio, key);
            const line = restoreLine(entry, r);
            results.push({ name: entry.name, kind: entry.kind, result: r, line });
            console.log(`戻しました: ${line}`);
          } catch (err) {
            failures.push({ line: `「${entry.name}」: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`, hint: manualRestoreText(studio, entry, spec) });
          }
        }
        return { results, failures };
      };
      /** 戻しの結果を、止まったときのメッセージに足す文 @param {{ results: any[], failures: any[] }} cl */
      const cleanupNote = (cl) => {
        const parts = [];
        if (cl.results.length) parts.push(`操作して見せたものは戻しました: ${cl.results.map((x) => x.line).join("・")}`);
        if (cl.failures.length) {
          parts.push(`操作して見せたものを戻せませんでした（${cl.failures.length} 件）: ${cl.failures.map((x) => x.line).join("・")}`);
          parts.push(`戻せなかったものは控え帳（work/${LEDGER_FILE}）に残しました。次に道具を動かすと、ほかの何よりも先に戻します。手で戻すとき: ${cl.failures.map((x) => x.hint).join("／")}`);
        }
        return parts.length ? `\n${parts.join("\n")}` : "";
      };
      try {
        const t0 = Date.now(); // 録画の始まりより少し前（firstPaintSec を多めに見積もる＝カーテンが残らない側）
        const opened = await openRole(video.role, {
          browser,
          scenario,
          studio,
          fresh: true,
          viewport: video.viewport,
          recordVideo: { dir: recDir, size },
          initScripts: [curtainScript, cursorScript],
        });
        context = opened.context;
        const page = opened.page;
        pageRef = page;
        const vid = page.video();
        const sec = (t) => Number(((t - t0) / 1000).toFixed(3));
        /** @type {number | null} */
        let tFirst = null;
        const stepLog = [];
        const actions = [];
        const hideChecks = [];
        let stepStart = 0;
        /** ここまでに伸ばした秒の合計 */
        let stretchTotal = 0;
        /** この手順で point の枠を出した時刻（0.3.4。出していなければ null） */
        let pointAt = null;
        /** 見えないので枠を出さなかった point の手順の番号（0.3.5） */
        const hiddenPoints = [];
        /** 注意を出した読み込み中の印（0.4.0。同じ印は 1 回だけ出す） */
        const loadingSeen = new Set();
        /** 0.4.0 E: この動画の戻し方（押す手順の番号 → cleanup の番号）と、回ごとの番号（目印の名前に入る） */
        const ops = new Map((Array.isArray(video.cleanup) ? video.cleanup : []).map((c, k) => [c.at, k]));
        const run = newRunId();
        const opKey = (k) => `${video.slug}:${k}:${run}`;

        const check = async (step, phase) => {
          const r = await hideCheck(page, sel);
          if (phase !== "wait") hideChecks.push({ step, phase, matched: r.matched, hidden: r.hidden });
          if (r.hidden !== r.matched) {
            fail(EXIT.FAIL, `${W}[${step}]: 写さない要素（hide）が ${r.matched - r.hidden} 件見えています。録画を止めました（動画は残していません）`, "台本の hide のセレクタと、アプリの画面を見直してください");
          }
        };
        const releaseHere = async (step) => {
          await settle(page);
          if (!(await curtainIsUp(page))) fail(EXIT.FAIL, `${W}[${step}]: カーテンが張られていません（素の画面が写るので止めました。動画は残していません）`, "録画の初めに画面を覆う幕（カーテン）が、このページに入りませんでした。スキルの版が 0.3.9 より前なら、新しいスキルを入れ直してから、同じ依頼文をもう一度送ってください（0.3.9 から、ページのセキュリティ設定（CSP）があっても入るようにしました）。0.3.9 以降でもう一度同じ表示が出たら、このアプリは動画にできません。依頼文から「動画つきで」を外して送り直し、画像のガイドだけを作ってください");
          if (!(await hideStylePresent(page))) fail(EXIT.FAIL, `${W}[${step}]: 写さない要素を隠す設定（hide）が入っていません。止めました`, "講師に知らせてください");
          await check(step, "curtain");
          await releaseCurtain(page);
        };

        /**
         * 0.4.0 E: 作ったあと、一意の印（URL から）と「作った」を控え帳に書き足す。確定の記録（work/confirmed/）には書かない
         * （戻せた組は次の回にもう一度押してよい。戻せなかった控えは次の回の最初に戻す）
         */
        const operatePressed = (index, name, settled) => {
          const k = ops.get(index);
          const spec = video.cleanup[k];
          /** @type {Record<string, unknown>} */
          const patch = { state: "made" };
          if (spec.kind === "created" && spec.mark) {
            let p = "";
            try {
              p = new URL(page.url()).pathname;
            } catch {
              p = "";
            }
            const m = new RegExp(spec.mark.url).exec(p);
            if (m && m[1]) patch.mark = m[1];
            else console.log(`注意: ${W}[${index}]: 作ったあとの画面（${p || "不明"}）から一意の印を読めませんでした。戻すときは目印の名前で探します（ちょうど 1 件のときだけ戻します）`);
          }
          ledgerUpdate(studio, opKey(k), patch);
          console.log(`  操作して見せました: ${W}[${index}] の「${name}」（${spec.name}。録画のあとで戻します${settled.writes.length ? "" : "。書き込みの要求は出ていません"}）`);
        };
        /** この回の録画で確定を押した（書き込みが出た）行 */
        const confirms = [];
        confirmsSoFar = confirms;
        const hooks = {
          onRetry: ({ index }) => {
            // 0.4.0 E: 操作して見せたあとも録り直さない（作ったもの・変えた設定を戻すのは、止まったときの戻しに任せる）
            if (opKeys.length) fail(EXIT.FAIL, `${W}[${index}]: 操作して見せたあとに「${video.steps[index].retryOnText}」が出ました。録り直すともう一度作る・変えることになるので、止めました（動画は残していません）`, "台本の操作して見せる手順より前で、その言葉が出ない候補を選ぶように直してください");
            if (confirms.length) {
              fail(
                EXIT.FAIL,
                `${W}[${index}]: 確定を押したあとに「${video.steps[index].retryOnText}」が出ました。録り直すとデータがもう 1 件できるので、止めました（動画は残していません）`,
                "台本の確定の手順より前で、その言葉が出ない候補を選ぶように直してください",
              );
            }
            throw new RestartSignal(index);
          },
          // 0.3.7: 台本から分からなかった（名前の無い対象の）確定も、押す直前に前の回の記録と照らす
          beforeClick: async ({ step, index, name }) => {
            const hit = recordedPress(job.prevConfirm ?? null, name);
            if (hit) fail(EXIT.FAIL, `${confirmAgainMessage(`${W}[${index}]`, hit)}（動画は残していません）`, confirmAgainHint(studio, scenario, [video], [video.slug]));
            // 0.4.0 E: 作る・変えるボタンは、押す前に控え帳へ「これから作る（変える）」を書く（押した直後に止まっても控えが残る）。
            // 設定は変える前の値を読んで控える。読めなければ押さない（元に戻せない操作はしない）
            const operating = scenario.app.operate !== null && typeof scenario.app.operate === "object";
            // 1.35 E: nameMatches で書いた手順も、実際の名前が押してよいボタンなら戻し方が要る（戻し方の無い手順では押さない）
            if (operating && !ops.has(index) && isAllowedConfirm(scenario, name)) {
              fail(EXIT.FAIL, `${W}[${index}]: 押してよいボタン「${name}」を、戻し方（cleanup）の無い手順で押そうとしたので、押す前に止めました（動画は残していません）`, `この動画の cleanup に { "at": ${index}, … } を書くか、押さずに point で説明してください`);
            }
            if (!ops.has(index)) return;
            const k = ops.get(index);
            const spec = video.cleanup[k];
            // 実際の名前で確かめる（押してよいボタンか・メールやお金・最初に戻す系でないか）。控え帳に書く前に止める
            if (!isAllowedConfirm(scenario, name)) fail(EXIT.FAIL, `${W}[${index}]: 押そうとした「${name}」は押してよいボタン（app.allowConfirm）ではないので、押す前に止めました`, "台本の押す手順の条件（nameMatches など）と app.allowConfirm を、押したいボタンに合わせてください");
            const problem = operatePressProblem(scenario, name);
            if (problem) fail(EXIT.FAIL, `${W}[${index}]: ${problem}。押す前に止めました`, "押さずに point で説明する形に直してください");
            const entry = { key: opKey(k), video: video.slug, role: video.role, cleanup: k, name: spec.name, kind: spec.kind, run, state: "pressing", at: new Date().toISOString() };
            if (spec.kind === "created") entry.marker = interpolate(spec.marker, vars);
            else if (spec.toggle) {
              // 押して切り替えるボタン: 押す前の実際の名前を元の値として控える。名前の変わらない部分（key）が同じボタンがちょうど 1 つのときだけ押す
              const key = toggleKeyOf(spec.toggle, name);
              if (!key) fail(EXIT.FAIL, `${W}[${index}]: 「${name}」から、名前の変わらない部分（cleanup[${k}].toggle.key）を取り出せないので、押す前に止めました（戻すときに同じボタンを探せないため）`, "toggle.key の正規表現を、押すボタンの名前に合わせてください");
              const same = await sameKeyItems(page, spec.toggle, key, `${W}.cleanup[${k}].toggle`, 0, () => true);
              if (same.length !== 1) fail(EXIT.FAIL, `${W}[${index}]: 「${key}」のボタンが画面に ${same.length} 件あります。戻すときに同じボタンを 1 つに決められないので、押す前に止めました`, "toggle.key を、押すボタン 1 つだけに当たるように直してください");
              entry.before = name;
              entry.toggleKey = key; // 控えの通し番号（entry.key）とは別の欄
              entry.pressed = name;
            } else {
              try {
                entry.before = await readSettingValue(page, spec.value, { scenario, studio, role: video.role, vars, where: `${W}.cleanup[${k}]` }, { open: false });
              } catch (e) {
                const why = e instanceof Error ? e.message.split("\n")[0] : String(e);
                fail(EXIT.FAIL, `${W}[${index}]: 「${spec.name}」の今の値を読めないので、押す前に止めました（元の値を控えられない設定は変えません。${why}）`, "この設定は押さずに point で説明する形に直してください（台本の cleanup からこの戻し方を消し、押す手順を point にする）");
              }
            }
            ledgerAdd(studio, entry);
            opKeys.push(entry.key);
            console.log(`  ${W}[${index}]: 控え帳（work/${LEDGER_FILE}）に「${spec.name}」を書いてから押します${entry.pressed ? `（押すボタン「${entry.pressed}」${step?.afterToday === true ? "。今日より後で条件に合う最初の 1 つを選びました" : ""}）` : ""}`);
          },
          afterClick: ({ index, name, settled }) => {
            if (ops.has(index)) return operatePressed(index, name, settled);
            if (!isConfirmPress(name, settled, scenario)) return;
            const line = confirmLine(`${W}[${index}]`, name, settled);
            confirms.push(line);
            console.log(`  ${line}`);
            // 0.3.7: その場で記録する（このあと止まっても、次の回に同じ確定を押さないように）
            addConfirmRecord(studio, "record", { slug: video.slug, role: video.role, button: name, line });
          },
          // 0.4.0: 待ちが上限に当たったら、終わっていない通信を 1 行で出す（止めない）
          onQuietTimeout: ({ index, settled }) => {
            const text = quietTimeoutText(settled);
            if (text) console.log(`注意: ${W}[${index}]: ${text}`);
          },
          beforeAction: async ({ index, locator, box: first }) => {
            if (tFirst === null) fail(EXIT.FAIL, `${W}[${index}]: 最初の画面が出る前に操作しようとしました（先頭の手順は goto にしてください）`);
            await check(index, "before");
            // 画面が動いている途中（スクロール・後から読み込まれる部分）の矩形は使わない。
            // 止まってからカーソルを動かし、動かしたあとに測り直す（ずれていたらもう一度動かす）
            // 下に固定のメニューなどが重なっていると、Playwright は押すときにスクロールし直す（カーソルが置き去りになる）。
            // 先に画面の中央へ出しておく
            await uncover(locator);
            let box = (await stableBox(locator)) ?? first;
            if (!box) fail(EXIT.FAIL, `${W}[${index}]: 押す場所の位置が取れません`);
            // 矢印の先を対象の右下の角に置く（文字の真ん中に置くと、矢印が文字を隠す）
            let tip = await moveCursorTo(page, cornerOf(box));
            const again = (await stableBox(locator)) ?? box;
            if (Math.abs(again.x - box.x) > 2 || Math.abs(again.y - box.y) > 2) {
              box = again;
              tip = await moveCursorTo(page, cornerOf(box));
            }
            await showClickFx(page, box);
            actions.push({ step: index, box, tip });
          },
          afterScroll: async ({ step, index, locator, visible, why }) => {
            if (tFirst === null) return;
            await check(index, "before");
            const isPoint = step?.do === "point";
            // 0.3.5: 見えていない対象（切れている・固定の帯に覆われている）には枠を出さない。カーソルも動かさず、止めずに先へ進む
            if (isPoint && visible === false) {
              hiddenPoints.push(index);
              console.log(`注意: ${W}[${index}]: ${describeTarget(step.target)}が見えないので、赤い枠を出しませんでした（${why ?? "見えません"}）。止めずに先へ進みます`);
              return;
            }
            // 押さない手順。スクロールが止まってから、カーソルだけを対象へ動かす（scrollTo は枠と波紋を出さない。
            // point は赤い枠だけを出す。どちらも押さない）
            const box = await stableBox(locator);
            if (!box) return;
            const tip = await moveCursorTo(page, cornerOf(box));
            if (isPoint) {
              await showPointFx(page, box);
              pointAt = Date.now();
            }
            actions.push({ step: index, box, tip, point: true, ...(isPoint ? { kind: "point" } : {}) });
          },
          afterStep: async ({ index }) => {
            if (tFirst === null) {
              await releaseHere(index);
              tFirst = Date.now();
              stepStart = tFirst;
            } else if (await curtainIsUp(page)) {
              await releaseHere(index);
            }
            await check(index, "after");
            const now = Date.now();
            // 0.4.0: 読み込み中の表示が写っていれば注意だけ出す（録画は続けて撮るので、待たない・止めない）。
            // 操作の時間（now まで）に数えない（確かめの時間で手順を伸ばさない。手順の残りの待ちの中で済ませる）
            // 同じ印は 1 回だけ出す（いつも出ている文で、手順ごとに同じ行が並ばないように）
            const signs = (await loadingSigns(page, scenario)).filter((s) => !loadingSeen.has(s));
            for (const s of signs) loadingSeen.add(s);
            if (signs.length) {
              console.log(`注意: ${W}[${index}]: 画面に読み込み中の表示（${signs.join("・")}）が写っています。録画は止めずに続けました。動画のこの場面を目で確かめ、気になるときは少し待ってから録り直してください（いつも出ている文なら、台本の app に "ignoreLoading": true を書くとこの注意を外せます）`);
            }
            // 0.3.4: point の手順は、枠を出してから POINT_HOLD_MS は終えない（次の手順のスクロールで枠が画面の外へ送られないように）
            const busyMs = pointHoldBusyMs(stepStart, now, pointAt);
            const heldForPoint = busyMs > now - stepStart;
            pointAt = null;
            const plannedSec = timeline[index].sec;
            // 0.3.5: 枠を見せる時間で伸ばすときは、見せ時間を足さない（声の無い間を 0.3.3 並みに戻す）
            const stepSec = pointStepSec(plannedSec, busyMs, heldForPoint);
            const stretchSec = Number((stepSec - plannedSec).toFixed(1));
            const end = stepStart + stepSec * 1000;
            if (stretchSec > 0) {
              stretchTotal = Number((stretchTotal + stretchSec).toFixed(1));
              const projected = plannedTotal + stretchTotal;
              const kind = timeline[index].say === null ? "sleep の手順" : "声の手順";
              console.log(
                `  ${W}[${index}]: ${heldForPoint ? `操作と赤い枠を見せる時間で ${(busyMs / 1000).toFixed(1)} 秒かかるので` : `操作が ${(busyMs / 1000).toFixed(1)} 秒かかったので`}、${plannedSec.toFixed(1)} 秒を ${stepSec.toFixed(1)} 秒に伸ばしました（+${stretchSec.toFixed(1)} 秒。${kind}の後ろに無音を足して声を合わせます）`,
              );
              if (projected > video.maxSec) {
                fail(
                  EXIT.FAIL,
                  `${W}[${index}] まで操作の時間で合計 ${stretchTotal.toFixed(1)} 秒伸びて、動画の長さが ${projected.toFixed(1)} 秒になり、上限 ${video.maxSec} 秒を超えます。動画は残していません`,
                  `画面が切り替わる操作は、押す前の見せ方 約 ${((CONST.cursorMoveMs + 60 + FX_LEAD_MS) / 1000).toFixed(1)} 秒と切り替わりの待ちがかかります。説明の手順は削らずに、maxSec を ${Math.ceil(projected) + 5} 秒ほどに上げるか（冒頭のタイトルの画面と合わせて 1 本 ${CONST.maxVideoSecCap} 秒まで）、章ごとに動画を分けてから、声を作り直して録り直してください`,
                );
              }
            }
            while (Date.now() < end - HIDE_POLL_MS) {
              await sleepMs(HIDE_POLL_MS);
              await check(index, "wait");
            }
            await sleepMs(Math.max(0, end - Date.now()));
            await check(index, "end");
            const busySec = Number((busyMs / 1000).toFixed(2));
            stepLog.push({ index, startSec: sec(stepStart), plannedSec, sec: stepSec, stretchSec, busySec, endSec: sec(end), cursor: await cursorCount(page) });
            if (stretchSec === 0) console.log(`  ${W}[${index}]: ${stepSec.toFixed(1)} 秒（操作 ${busySec.toFixed(2)} 秒）`);
            stepStart = end;
          },
        };

        const vars = { ...opened.vars, tsRun: run };
        attemptVars = vars;
        await runSteps(page, stepsForAttempt(video.steps, excluded), {
          scenario,
          studio,
          role: video.role,
          vars,
          where: W,
          hooks,
          reloadOnWait: false,
          settleAfterClick: RECORD_SETTLE,
          enforceWrites: true,
          revealAfterClick: true,
        });
        // 1.35: 録画の手順の終わりで、開くだけのボタンの書き込みの取り消しを確かめてから外す（取り消していれば止める。このあとの
        // 会員名の読み取りと戻しは、撮る範囲の外）
        await endOpenGuard(page, W);
        const lastStepEndSec = sec(Date.now());
        if (tFirst === null) fail(EXIT.FAIL, "最初の画面が出ませんでした（カーテンを外せていません）");
        const firstPaintSec = sec(tFirst);

        // 撮る範囲の外: 最後の画面の日付と、選んだ候補を控える（会員名を読む前。nameRead は別の画面へ移る）
        const lastText = await evaluateAcrossNav(page, () => (document.body ? document.body.innerText : "")).catch(() => "");
        const lastDate = firstDateIn(lastText);
        const picked = video.steps
          .map((st) => (st.do === "clickFirst" && typeof st.var === "string" && typeof vars[st.var] === "string" ? { var: st.var, value: vars[st.var] } : null))
          .filter((x) => x !== null);
        // 撮る範囲の外: 会員名を読む（mux の -t で切る）
        let memberName = null;
        if (role.nameRead) {
          try {
            const nv = await runSteps(page, role.nameRead, { scenario, studio, role: video.role, vars: {}, where: `roles.${video.role}.nameRead` });
            memberName = typeof nv.customerName === "string" ? nv.customerName : null;
          } catch (e) {
            if (!(e instanceof TorisetsuError)) throw e;
            console.log(`注意: 録画のあとで会員名を読めませんでした（${e.message.split("\n")[0]}）。動画はできています`);
          }
          await check(timeline.length, "after");
        }

        // 0.4.0 E: 撮る範囲の外（mux の -t で切る）で、操作して見せたものを戻す（ブラウザを閉じる前・動画の書き出しの前）
        const cl = await runCleanup();
        if (cl.failures.length) {
          fail(EXIT.FAIL, `操作して見せたものを戻せませんでした（${cl.failures.length} 件。動画は残していません）:\n  ${cl.failures.map((x) => x.line).join("\n  ")}\n戻せなかったものは控え帳（work/${LEDGER_FILE}）に残しました。次に道具を動かすと、ほかの何よりも先に戻します`, `手で戻すとき: ${cl.failures.map((x) => x.hint).join("／")}`);
        }
        await context.close();
        context = null;
        const src = await vid.path();
        if (!src || !fs.existsSync(src)) fail(EXIT.FAIL, "録画のファイルが書き出されませんでした");
        fs.copyFileSync(src, webm);
        const sameMember = memberName !== null && baselineCustomerName !== null && memberName === baselineCustomerName;
        const timing = {
          slug: video.slug,
          stretchSec: stretchTotal,
          viewport: size,
          firstPaintSec,
          lastStepEndSec,
          steps: stepLog,
          actions,
          hiddenPoints,
          hideChecks,
          loadingSigns: [...loadingSeen],
          memberName,
          lastScreenDate: lastDate ? lastDate.ymd : null,
          picked,
          baselineCustomerName,
          sameMember,
          attempts: attempt,
          cleanup: cl.results,
        };
        const gaps = silentGaps(stepLog, Array.isArray(narration?.lines) ? narration.lines : []);
        timing.silentGaps = gaps;
        fs.writeFileSync(timingFile, JSON.stringify(timing, null, 2) + "\n");
        console.log(`録画しました: work/${video.slug}.webm（画面が出たのは ${firstPaintSec.toFixed(2)} 秒・最後の手順の終わり ${lastStepEndSec.toFixed(2)} 秒・撮る長さ ${(lastStepEndSec - firstPaintSec).toFixed(2)} 秒）`);
        if (stretchTotal > 0) console.log(`手順の伸び: 合計 +${stretchTotal.toFixed(1)} 秒（台本どおりなら ${plannedTotal.toFixed(1)} 秒・上限 ${video.maxSec} 秒）。mux が声の位置を合わせます`);
        console.log(`写さない要素の確認: ${hideChecks.length} 回・最大 ${Math.max(0, ...hideChecks.map((h) => h.matched))} 件・全部隠れていました`);
        console.log(resultLine({ lastScreenDate: lastDate ? lastDate.ymd : null, lastScreenDateText: lastDate ? lastDate.text : null, memberName: role.nameRead ? memberName : undefined, picked }));
        if (sameMember) console.log(`警告: 同じ会員が割り当たりました（プールが一周）: ${memberName}`);
        else if (memberName) console.log(`録画の会員: ${memberName}（撮影の会員: ${baselineCustomerName ?? "記録なし"}）`);
        if (gaps.length) {
          const top = gaps.reduce((a, g) => (g.sec > a.sec ? g : a), gaps[0]);
          const over = gaps.filter((g) => g.sec > SILENT_GAP_WARN_SEC);
          console.log(`声の無い間: 最長 ${top.sec.toFixed(1)} 秒（${W}[${top.afterStep}] の声のあと）・${SILENT_GAP_WARN_SEC} 秒を超えた所 ${over.length} か所`);
          if (over.length) {
            console.log(`注意: 声の無い間が ${SILENT_GAP_WARN_SEC} 秒を超えた所があります（${over.map((g) => `${W}[${g.afterStep}] のあと ${g.sec.toFixed(1)} 秒`).join("・")}）。声と声のあいだの操作を 1 つにすると短くなります（references/scenario.md の 9 章）`);
          }
        }
        if (ops.size) console.log(`操作して見せたものの戻し: ${cl.results.length} 件を戻しました（${cl.results.map((x) => x.line).join("・") || "作ったものなし"}）・控え帳は空です`);
        console.log(confirmSummary());
        return confirmsSoFar.length > 0;
      } catch (e0) {
        let e = e0;
        // 1.35: 止まった（録り直しの合図も含む）ときは、取り消しを外す前に確かめる。取り消した書き込みがあれば、元の誤りより先に
        // それで止める（終了コード 3。録り直さない）。戻しはこのあと今までどおり行う
        if (pageRef) {
          try {
            await checkOpenGuard(pageRef, W);
          } catch (ge) {
            e = ge;
          }
        }
        // 0.4.0 E: 止まったときも、ブラウザを閉じる前・動画の後始末の前に、同じページで戻す（戻しの失敗で元の誤りを隠さない）
        if (opKeys.length && !cleanupRan) {
          // 1.35: 開くだけのボタンの書き込みの取り消しは、戻す前に外す（確かめは上で済ませた。戻しの書き込みを取り消さない）
          if (pageRef) await endOpenGuard(pageRef, W, { check: false });
          let cl;
          try {
            cl = await runCleanup();
          } catch (ce) {
            cl = { results: [], failures: [{ line: ce instanceof Error ? ce.message.split("\n")[0] : String(ce), hint: `控え帳（work/${LEDGER_FILE}）を見て、手で戻してください` }] };
          }
          const note = cleanupNote(cl);
          if (e instanceof TorisetsuError) e.message += note;
          else if (note) console.log(note.trim());
        }
        if (context) await context.close().catch(() => {});
        if (!(e instanceof RestartSignal)) throw e;
        const k = e.index;
        // 押した名前を次の回の候補から外して、新しい会員で最初から録り直す（新しい context＝新しい会員）
        const picked = attemptVars?.[video.steps[k].var ?? pickVar(k)];
        if (typeof picked === "string" && picked) excluded.set(k, [...(excluded.get(k) ?? []), picked]);
        if (attempt > CONST.retryOnTextMax) fail(EXIT.FAIL, `${W}[${k}]: 「${video.steps[k].retryOnText}」が ${attempt} 回続けて出たので止めました`, "別の日・別の候補になるよう台本を見直してください");
        console.log(`${W}[${k}]: 「${video.steps[k].retryOnText}」が出たので、別の候補で最初から録り直します（${attempt + 1} 回目）`);
      } finally {
        fs.rmSync(recDir, { recursive: true, force: true });
      }
    }
  } catch (e) {
    fs.rmSync(webm, { force: true });
    fs.rmSync(timingFile, { force: true });
    // 止まったときも、確定を押したかどうかを必ず出す（押していれば、データがもう 1 件できている）
    if (e instanceof TorisetsuError) {
      e.message += `\n${confirmSummary()}`;
      if (confirmsSoFar.length) e.message += "\n打ち直すと、もう 1 件できます";
    } else console.log(confirmSummary());
    throw e;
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
    return norm(process.argv[1]) === norm(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectRun()) main(() => record(process.argv.slice(2)));
