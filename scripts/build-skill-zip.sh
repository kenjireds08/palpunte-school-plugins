#!/usr/bin/env bash
# スキル 1 本を、~/.claude/skills/ に展開して使う単体配布の zip にする（build-tools-zip.sh の兄弟）。
#
# 使い方:
#   bash scripts/build-skill-zip.sh [--plugin <プラグイン名>] [--skill <スキル名>] [--plugin-root] [--src <フォルダ>] [出力先のフォルダ]
#
#   --plugin <名前>   plugins/<名前>/ の下のスキルを使う（既定 school-starter）
#   --skill <名前>    plugins/<プラグイン>/skills/<名前>/ を固める（既定 torisetsu）
#   --plugin-root     SKILL.md と references/*.md の「<スキル名>」の書き方（例 node <torisetsu>/scripts/x.mjs）を
#                     ${CLAUDE_PLUGIN_ROOT}/skills/<スキル名> に置き換えて固める（プラグイン同梱用。既定は置き換えない）。
#                     出力の名前は <スキル名>-skill-<版>-plugin.zip（単体配布の zip を上書きしない）
#   --src <フォルダ>  スキルのフォルダを直接指定する（試し実行用。指定すると --plugin/--skill の場所は使わない。
#                     スキル名はフォルダ名から取る）
#   出力先のフォルダ  省くと $TMPDIR
#
# zip の中身（展開先が ~/.claude/skills/ なので、スキル名のフォルダを 1 段含める）:
#   <スキル名>/SKILL.md
#   <スキル名>/VERSION              スキルの VERSION ファイル（plugin.json の版とは別に持つ）
#   <スキル名>/scripts/*.mjs
#   <スキル名>/templates/**         （隠しファイル・node_modules・test・fixtures は入れない）
#   <スキル名>/references/**        （同上）
# 上の 5 種類以外（test/ fixtures/ など）は入れない。入れなかったものは最後に一覧で出す。
#
# 止まる条件（今ある zip には触らない）: SKILL.md・VERSION・scripts/lib.mjs・scripts/check.mjs が無い／
# VERSION が x.y.z でない／node --check か JSON の読み込みに失敗／既定の形で CLAUDE_PLUGIN_ROOT が入っている／
# ファイル名に password secret credential token .key が入っている／zip の中身が想定と違う
set -euo pipefail

for cmd in node zip unzip; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "$cmd コマンドが見つかりません。入れてからもう一度実行してください（今ある zip はそのままです）" >&2
    exit 1
  fi
done

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PLUGIN="school-starter"
SKILL_NAME="torisetsu"
PLUGIN_ROOT_MODE=0
SRC=""
OUT_ARG=""

while [ $# -gt 0 ]; do
  case "$1" in
    --plugin)
      [ $# -ge 2 ] || { echo "--plugin のあとにプラグイン名を書いてください" >&2; exit 1; }
      PLUGIN="$2"; shift 2 ;;
    --skill)
      [ $# -ge 2 ] || { echo "--skill のあとにスキル名を書いてください" >&2; exit 1; }
      SKILL_NAME="$2"; shift 2 ;;
    --plugin-root)
      PLUGIN_ROOT_MODE=1; shift ;;
    --src)
      [ $# -ge 2 ] || { echo "--src のあとにスキルのフォルダを書いてください" >&2; exit 1; }
      SRC="$2"; shift 2 ;;
    -*)
      echo "知らないオプションです: $1" >&2; exit 1 ;;
    *)
      [ -z "$OUT_ARG" ] || { echo "出力先は 1 つだけ書いてください: $1" >&2; exit 1; }
      OUT_ARG="$1"; shift ;;
  esac
done

for v in "$PLUGIN" "$SKILL_NAME"; do
  if ! printf '%s' "$v" | grep -Eq '^[a-z0-9][a-z0-9-]*$'; then
    echo "プラグイン名・スキル名は英小文字・数字・- だけにしてください: $v" >&2
    exit 1
  fi
done

if [ -n "$SRC" ]; then
  [ -d "$SRC" ] || { echo "--src のフォルダがありません: $SRC" >&2; exit 1; }
  SKILL_DIR="$(cd "$SRC" && pwd)"
  SKILL_NAME="$(basename "$SKILL_DIR")"
else
  SKILL_DIR="$ROOT/plugins/$PLUGIN/skills/$SKILL_NAME"
  [ -d "$SKILL_DIR" ] || { echo "スキルのフォルダがありません: $SKILL_DIR" >&2; exit 1; }
fi

# ───── 1. 必ず要るものがそろっているか（SKILL.md を最初に見る） ─────
missing=0
for f in SKILL.md VERSION scripts/lib.mjs scripts/check.mjs; do
  if [ ! -f "$SKILL_DIR/$f" ]; then
    echo "必要なファイルがありません: $SKILL_DIR/$f" >&2
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  echo "zip は作りませんでした（今ある zip はそのままです）" >&2
  exit 1
fi

VERSION="$(tr -d '\r\n' < "$SKILL_DIR/VERSION")"
if ! printf '%s' "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$'; then
  echo "VERSION が x.y.z の形ではありません: ${VERSION}（今ある zip はそのままです）" >&2
  exit 1
fi

if [ "$PLUGIN_ROOT_MODE" -eq 1 ]; then
  NAME="$SKILL_NAME-skill-$VERSION-plugin.zip"
else
  NAME="$SKILL_NAME-skill-$VERSION.zip"
fi

OUT_DIR="${OUT_ARG:-${TMPDIR:-/tmp}}"
mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

# ───── 2. 入れるファイルを集める（5 種類だけ・隠しファイルと test/fixtures/node_modules を除く） ─────
# 除く名前: 先頭が . のもの・node_modules・test・tests・fixtures・__tests__・*.test.* ・*.spec.*
is_excluded() {
  case "$1" in
    */.*|.*) return 0 ;;
    */node_modules/*|node_modules/*|*/node_modules) return 0 ;;
    */test/*|test/*|*/tests/*|tests/*|*/fixtures/*|fixtures/*|*/__tests__/*|__tests__/*) return 0 ;;
    *.test.*|*.spec.*) return 0 ;;
  esac
  return 1
}

INCLUDE_LIST=()
SKIPPED_LIST=()
while IFS= read -r rel; do
  rel="${rel#./}"
  keep=0
  case "$rel" in
    SKILL.md|VERSION) keep=1 ;;
    scripts/*.mjs)
      # scripts/ は直下の .mjs だけ
      case "${rel#scripts/}" in */*) keep=0 ;; *) keep=1 ;; esac ;;
    templates/*|references/*) keep=1 ;;
  esac
  if [ "$keep" -eq 1 ] && is_excluded "$rel"; then keep=0; fi
  if [ "$keep" -eq 1 ]; then INCLUDE_LIST+=("$rel"); else SKIPPED_LIST+=("$rel"); fi
done < <(cd "$SKILL_DIR" && find . -type f | LC_ALL=C sort)

# ファイル名・フォルダ名に秘密を思わせる語を使わない（受講生の deny に当たる）
for rel in "${INCLUDE_LIST[@]}"; do
  if printf '%s' "$rel" | grep -Eiq 'password|secret|credential|token|\.key$'; then
    echo "ファイル名に使えない語が入っています: ${rel}（今ある zip はそのままです）" >&2
    exit 1
  fi
done

# ───── 3. 中身の検査 ─────
mjs_count=0
for rel in "${INCLUDE_LIST[@]}"; do
  case "$rel" in
    *.mjs)
      node --check "$SKILL_DIR/$rel"
      mjs_count=$((mjs_count + 1)) ;;
    *.json)
      node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$SKILL_DIR/$rel" ;;
  esac
done

if [ "$PLUGIN_ROOT_MODE" -eq 0 ]; then
  for rel in "${INCLUDE_LIST[@]}"; do
    if grep -q 'CLAUDE_PLUGIN_ROOT' "$SKILL_DIR/$rel"; then
      echo "単体配布の zip に CLAUDE_PLUGIN_ROOT が入っています: ${rel}（--plugin-root のときだけ置き換えで入れます）" >&2
      exit 1
    fi
  done
fi

# ───── 4. 一時フォルダに並べて固める ─────
WORK="$(mktemp -d "${TMPDIR:-/tmp}/$SKILL_NAME-skill-zip.XXXXXX")"
cleanup() {
  # mktemp で作ったフォルダの中だけを片付ける
  case "$WORK" in
    */"$SKILL_NAME"-skill-zip.*) find "$WORK" -depth -delete 2>/dev/null || true ;;
  esac
}
trap cleanup EXIT

STAGE="$WORK/stage"
mkdir -p "$STAGE/$SKILL_NAME"
for rel in "${INCLUDE_LIST[@]}"; do
  mkdir -p "$STAGE/$SKILL_NAME/$(dirname "$rel")"
  cp "$SKILL_DIR/$rel" "$STAGE/$SKILL_NAME/$rel"
done
# VERSION は改行 1 つにそろえる
printf '%s\n' "$VERSION" > "$STAGE/$SKILL_NAME/VERSION"

if [ "$PLUGIN_ROOT_MODE" -eq 1 ]; then
  # <スキル名> → ${CLAUDE_PLUGIN_ROOT}/skills/<スキル名>（SKILL.md と references/*.md だけ。scripts/ は触らない）
  for rel in "${INCLUDE_LIST[@]}"; do
    case "$rel" in
      SKILL.md|references/*.md)
        node -e '
          const fs = require("fs");
          const [file, name] = process.argv.slice(1);
          const from = "<" + name + ">";
          const to = "${CLAUDE_PLUGIN_ROOT}/skills/" + name;
          const src = fs.readFileSync(file, "utf8");
          fs.writeFileSync(file, src.split(from).join(to));
        ' "$STAGE/$SKILL_NAME/$rel" "$SKILL_NAME" ;;
    esac
  done
  if grep -q "<$SKILL_NAME>" "$STAGE/$SKILL_NAME/SKILL.md"; then
    echo "SKILL.md に <$SKILL_NAME> が残っています（置き換えに失敗）" >&2
    exit 1
  fi
fi

TMP_ZIP="$WORK/$NAME"
# -X: 余計な属性を入れない / -D: フォルダだけの項目を入れない
(cd "$STAGE" && zip -X -D -q -r "$TMP_ZIP" "$SKILL_NAME")

EXPECTED="$(cd "$STAGE" && find . -type f | sed 's#^\./##' | LC_ALL=C sort)"
ACTUAL="$(unzip -Z1 "$TMP_ZIP" | LC_ALL=C sort)"
if [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "zip の中身が想定と違います（今ある zip はそのままです）" >&2
  diff <(printf '%s\n' "$EXPECTED") <(printf '%s\n' "$ACTUAL") >&2 || true
  exit 1
fi
if printf '%s\n' "$ACTUAL" | grep -v "^$SKILL_NAME/" >/dev/null; then
  echo "zip の中に $SKILL_NAME/ の外のファイルがあります（今ある zip はそのままです）" >&2
  exit 1
fi
if printf '%s\n' "$ACTUAL" | grep -E '(^|/)node_modules/|(^|/)(test|tests|fixtures)/' >/dev/null; then
  echo "zip の中に node_modules・test・fixtures が入っています（今ある zip はそのままです）" >&2
  exit 1
fi
if [ "$(unzip -p "$TMP_ZIP" "$SKILL_NAME/VERSION" | tr -d '\r\n')" != "$VERSION" ]; then
  echo "zip の中の VERSION が $VERSION ではありません（今ある zip はそのままです）" >&2
  exit 1
fi
unzip -tq "$TMP_ZIP" >/dev/null

# 同じフォルダに一時の名前で移してから名前を変える（置き換えの途中で壊れた zip が見えないように）
cp "$TMP_ZIP" "$OUT_DIR/.$NAME.tmp"
mv -f "$OUT_DIR/.$NAME.tmp" "$OUT_DIR/$NAME"

echo "$OUT_DIR/$NAME"
echo "版: $VERSION ／ scripts の .mjs: $mjs_count 本"
if [ "${#SKIPPED_LIST[@]}" -gt 0 ]; then
  echo "入れなかったもの:"
  for rel in "${SKIPPED_LIST[@]}"; do echo "  $rel"; done
fi
unzip -l "$OUT_DIR/$NAME"
