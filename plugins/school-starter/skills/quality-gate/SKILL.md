---
name: quality-gate
description: "プロジェクトに『決定論的な品質ゲート』（AIのクセを止める lint ルール・GitHub Actions の自動チェック・秘密情報の見張り・部品の自動更新）を導入するスキル。公開先で雛形を分ける（3期生の道＝Cloudflare の動く Worker 用・画面のファイルだけの静的用／2期生の道＝Next.js＋Vercel）。発火タイミング: (1) project-flow の実装開始前（Phase B6 完了時）に『品質ゲート入りで始めますか』と必ず提案 (2) プロジェクトを初めて GitHub に push する・デプロイの話が出た時点で未導入なら提案 (3) 『セキュリティ大丈夫？』『品質チェックしたい』『CI 入れたい』『APIキー漏れが心配』等の発話 (4) warn-non-null-assertion Hook から『lint 未導入なら quality-gate を提案』と言われたとき。既存・新規どちらのプロジェクトにも後付けできる。Use proactively — 受講生が言い出すのを待たず、Claude 側から提案する。"
---

# quality-gate — 決定論的な品質ゲートの導入

## このスキルが何をするか（受講生に最初に説明すること）

AI にコードを書かせると、書く量が人の確認できる量を超える。そこで「人が気をつける」のではなく、**機械が毎回かならず止める**仕組みを最初に入れる。これを「決定論的（＝毎回必ず同じ結果になる）な品質ゲート」と呼ぶ。

導入するものは4つ。**受講生が新しいコマンドを覚える必要はない**。入れたあとは勝手に働く。

| # | 入れるもの | 何を守るか |
|---|-----------|-----------|
| 1 | ESLint ルール1行 | AI が多用する危険な書き方（`値!`）を書いた時点で止める |
| 2 | GitHub Actions の自動チェック（CI） | push するたびに 型→lint→テスト→ビルド→秘密情報スキャン を全部やり直す。**最終防衛ライン** |
| 3 | コミット前の秘密情報チェック | APIキー・パスワードを **GitHub に送る前に** 止める（送った後では取り消せないため、これだけは CI より手前に置く） |
| 4 | Dependabot（部品の見張り） | 使っているパッケージの弱点を教えてくれて、更新の PR を自動で作る |

**道によって入れるものが変わる（v1.34.0〜）**: 3期生の道（Cloudflare）で、画面のファイルをそのまま配るだけのアプリ（`package.json` が無い）は、部品も型もコードの lint も無いので **2（CI）だけ**を入れる。中身は「秘密情報スキャン」と「Cloudflare の設定が読めるかの確かめ」。決め方は下の STEP 0。

**言い方の原則**: 「あとから入れると大変」ではなく「**最初から入れておけば0件**」。受講生はこれから作る側なので、予防の話として前向きに伝える。

## 2層構造（このプラグインの中での位置づけ）

- **Hook（warn-non-null-assertion）** = プラグイン更新だけで全プロジェクトに即日効く「網」。`値!` を書いた瞬間に問い返す
- **このスキルで入れる lint + CI** = 導入したプロジェクトでの決定論的ゲート。網をすり抜けても機械が必ず止める

Hook は補助、lint + CI が本体。両方あって初めて「人の注意力に依存しない」状態になる。

## 提案の仕方

ユーザーが何も言わなくても、発火タイミングが来たら AskUserQuestion で聞く:

> **品質ゲート（自動チェック）を入れてから進めますか？**
> - **入れる（推奨）** — 最初から入れておけば直すものは0件。これから書く全部のコードに効きます
> - **今回は入れない** — あとからでも入れられます（そのぶん直す箇所が溜まります）

「入れる」なら以下を順に実行。**すべて Claude が作業する**。受講生に GitHub CLI（gh）の認証や新しいツールの操作は求めない。push は受講生に、入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push` を貼って送ってもらう（`!` とまとめて貼ると、アプリではただの文として届く。Claude アプリでもターミナルでも同じ手。v1.33.0〜）。

## STEP 0: どちらの道かを決める（v1.34.0〜）

雛形は公開先で変わる。Claude が Glob と Read でプロジェクトのファイルを見て決める（`.env*`・`.dev.vars` は開かない）。決め方は pre-delivery-check の「公開先と DB を見分ける」と同じ。

1. **いちばん先に、プロジェクトの CLAUDE.md の「公開先:」の1行を見る**（`/new-project` で受講生が決めた答え）。形は3つ: `公開先: cloudflare`／`公開先: vercel`／`公開先: そのほか（<名前>）`
   - 1行があり、下の目印と食い違わない → その道で進む（聞かない）
   - 1行があるのに、目印と食い違う（「公開先: vercel」なのに `wrangler.jsonc` がある など）→ **1行に従わずに聞く**。答えが1行と違えば、1行を書き直してよいかも確かめる
   - 1行が無い → 2. の目印で決める
2. **ファイルの目印**: 強い目印は、Cloudflare＝ルートの `wrangler.toml`／`wrangler.jsonc`／`wrangler.json`／`cloudflare.config.ts`、Vercel＝`vercel.json`／`.vercel/` フォルダ
   - 片方だけある → その道
   - 両方ある → **聞く**（乗り換えの途中かもしれない）
   - どちらも無い → `package.json` の依存を見る。`wrangler`・`@cloudflare/…` だけ当たれば Cloudflare、`next` だけ当たれば Vercel。両方当たる・どちらも当たらないときは**聞く**
   - 聞くときの選択肢は「Cloudflare／Vercel／そのほか」。1行が無かったときは、答えを「公開先:」の1行として CLAUDE.md に書いてよいかも同じ質問で聞く
3. **Cloudflare の道は、さらに `package.json` があるかで2つに分ける**:

| 道 | 見分け方 | 入れるもの |
|---|---|---|
| 3期生の道・動く Worker | `package.json` がある（プログラムが動く・D1 などを使う） | STEP 1〜6 を全部。雛形は「3期生の道（動く Worker）」の札が付いたもの |
| 3期生の道・静的だけ | `package.json` が無い（`public/` と wrangler の設定だけ。画面のファイルをそのまま配る） | STEP 3 の「静的だけ」の CI と、STEP 6 の「静的だけ」の確かめだけ。lint・コミット前の見張り・Dependabot は入れない（部品を使っていないので、見張るものが無い） |
| 2期生の道（アーカイブ: Next.js＋Supabase＋Vercel） | 「公開先: vercel」か Vercel の目印 | 今までどおり。雛形は「2期生の道」の札が付いたもの |

- 「公開先: そのほか（<名前>）」のときは、雛形をそのまま使わない。STEP 3 の秘密情報スキャン（`secret-scan` の job）だけを入れ、残りは「その公開先に合わせて相談しながら作る」と伝える
- 決めた道は受講生に1行で伝える（例:「Cloudflare に置く、画面のファイルだけのアプリとして入れます」）。違っていたら言い直せると1文添える

## STEP 1: 現状確認

**3期生の道・静的だけのときは 3. だけ見て STEP 3 へ進む**（`package.json` が無いので 1・2・4 は無い）。

1. `package.json` を読み、`typecheck` / `lint` / `test` / `build` スクリプトの有無を確認
   - `typecheck` が無ければ `"typecheck": "tsc --noEmit"` を追加（TypeScript プロジェクトの場合）
   - `test` が無ければ CI からテストのステップを外す（コメントで「テストを書いたらこの行を有効化」と残す）
   - 3期生の道（動く Worker）では `build` は無くてよい（CI では代わりに `npx wrangler deploy --dry-run` で公開できる形かを確かめる）
2. `eslint.config.mjs`（または `.eslintrc*`）の有無と、`no-non-null-assertion` の設定状況を確認
3. `.github/` の有無を確認（既に CI がある場合は上書きせず差分提案にする）
4. **既存プロジェクトの場合**: まず `npx eslint` を試し、現在のエラー・警告件数を把握してから入れる（大量に出る場合は下の「既存プロジェクトへの後付け」へ）

## STEP 2: ESLint ルール（AI のクセ止め）

**2期生の道（Next.js）**: `eslint.config.mjs` に以下を追加する。**FlatCompat（@eslint/eslintrc）経由で eslint-config-next を読む書き方は使わない**（eslint-config-next 16 系で lint 自体が起動しなくなる既知の問題がある。直接 import する）:

```js
import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypeScript from 'eslint-config-next/typescript';

const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypeScript,
  {
    rules: {
      // AI が多用しがちで、型チェック・ビルド・テストをすべてすり抜けて
      // 実行時エラーになる書き方。機械的に禁止する。
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
  {
    ignores: ['node_modules/**', '.next/**', 'out/**', 'build/**', 'next-env.d.ts'],
  },
];

export default eslintConfig;
```

**3期生の道（動く Worker）**: Next.js 用の設定（`eslint-config-next`）は使わない。部品を入れて（`npm install -D eslint @eslint/js typescript-eslint typescript`）、`eslint.config.mjs` をこの形で作る（すでにあれば、`rules` の1行だけを足す）:

```js
import { defineConfig } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    // public/ は画面のファイルをそのまま配る物。直すと決めたときに外す
    ignores: ['node_modules/**', '.wrangler/**', 'public/**', 'worker-configuration.d.ts'],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    rules: {
      // AI が多用しがちで、型チェック・テストをすべてすり抜けて
      // 実行時エラーになる書き方。機械的に禁止する。
      '@typescript-eslint/no-non-null-assertion': 'error',
    },
  },
);
```

受講生への説明はこう言い換える: 「`値!` は『ここは絶対に値が入っているから心配しないで』という**宣言だけ**の書き方。本当かどうかを誰も確かめていない。型チェックもビルドもテストも通ってしまい、**実際に画面を触ったときに初めて落ちる**。だから機械で禁止する」

## STEP 3: GitHub Actions の自動チェック（CI・最終防衛ライン）

`.github/workflows/ci.yml` を作る。**gitleaks（秘密情報スキャン）は GitHub のサーバー上で動くので、受講生のパソコンに何かをインストールする必要はない**。雛形は STEP 0 で決めた道のものを使う。

### 2期生の道（Next.js＋Supabase＋Vercel）

```yaml
name: CI

# 品質ゲート。人が手元でコマンドを打つのを忘れても、ここで必ず止まる。
on:
  push:
    branches: [main]
  pull_request:
  workflow_dispatch:

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  check:
    name: 型・lint・テスト・ビルド
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: '24' # プロジェクトの Node バージョンに合わせる
          cache: npm

      - name: 依存関係のインストール
        run: npm ci

      - name: 型チェック
        run: npm run typecheck

      - name: lint（警告も許さない）
        run: npx eslint --max-warnings=0

      # テストを書いたら有効化する
      # - name: テスト
      #   run: npm test

      # ビルドに必要な公開系の環境変数（NEXT_PUBLIC_*）はダミー値でよい。
      # 本物の値はデプロイ先（Vercel）が持っており、CI には置かない。
      - name: ビルド
        run: npm run build
        env:
          NEXT_PUBLIC_SUPABASE_URL: https://dummy.supabase.co
          NEXT_PUBLIC_SUPABASE_ANON_KEY: dummy-anon-key-for-build

  secret-scan:
    name: 秘密情報スキャン（全履歴）
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0 # 過去の履歴もすべて調べる

      - name: gitleaks のインストール
        env:
          GITLEAKS_VERSION: 8.30.1
        run: |
          curl -sSL "https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}/gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz" \
            | tar -xz -C /usr/local/bin gitleaks
          gitleaks version

      - name: スキャン
        run: gitleaks git --no-banner --redact .
```

調整ポイント（2期生の道）:
- `test` スクリプトが実在するならテストのステップを有効にする
- ビルドに他の `NEXT_PUBLIC_*` が必要ならダミー値を足す（**本物の値は絶対に書かない**）
- Supabase を使っていないプロジェクトなら env ごと外す

### 3期生の道（動く Worker・package.json あり）

本番の公開は Cloudflare の自動公開（GitHub とつないだもの）が行う。CI は**鍵を持たず、何も公開しない**見張り役。`main` と `release` の両方で動く（流れは下の「本番に出す流れ」）。

```yaml
name: CI

# 品質ゲート。人が手元でコマンドを打つのを忘れても、ここで必ず止まる。
# Cloudflare の鍵や secrets は、ここには一切置かない（本番の公開は Cloudflare の自動公開が行う）。
on:
  push:
    branches: [main, release]
  pull_request:
  workflow_dispatch:

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  check:
    name: 型・lint・テスト・公開の形の確かめ
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: '24' # プロジェクトの Node バージョンに合わせる
          cache: npm

      # 開発用の部品も入れる（--omit=dev を付けない）
      - name: 依存関係のインストール
        run: npm ci

      - name: 型チェック
        run: npm run typecheck

      - name: lint（警告も許さない）
        run: npx eslint --max-warnings=0

      # 手元のまねっこ（Miniflare など）の中だけで動く。Cloudflare にはつながない。
      # test スクリプトが無ければ、この2行を消して「テストを書いたら有効化」とコメントで残す
      - name: テスト
        run: npm test

      # 公開できる形になっているかの確かめ。--env を付けない（一番上の設定で見る）・鍵なし。
      # --dry-run なので Cloudflare にはつながず、何も公開しない。
      - name: 公開の形の確かめ
        env:
          WRANGLER_SEND_METRICS: 'false' # wrangler の使い方の統計を送らない
        run: npx wrangler deploy --dry-run

  secret-scan:
    name: 秘密情報スキャン（全履歴）
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0 # 過去の履歴もすべて調べる

      - name: gitleaks のインストール
        env:
          GITLEAKS_VERSION: 8.30.1
        # 同じ版の checksums.txt と照らしてから展開する（取れない・行が無い・合わないときは止める）
        run: |
          set -euo pipefail
          base="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}"
          file="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
          work="$(mktemp -d)"
          curl -fsSL -o "${work}/${file}" "${base}/${file}"
          curl -fsSL -o "${work}/checksums.txt" "${base}/gitleaks_${GITLEAKS_VERSION}_checksums.txt"
          grep -E "  ${file}\$" "${work}/checksums.txt" > "${work}/want.txt"
          test "$(wc -l < "${work}/want.txt")" -eq 1
          (cd "${work}" && sha256sum -c want.txt)
          tar -xzf "${work}/${file}" -C /usr/local/bin gitleaks
          gitleaks version

      - name: スキャン
        run: gitleaks git --no-banner --redact .
```

調整ポイント（動く Worker）:
- 試し用・本番用の DB の番号やアプリの名前は CI に書かない（wrangler の設定ファイルにあるものを読むだけ）
- ビルドに秘密の値が要る形にしない。秘密の値は Cloudflare の Secrets（本番）と `.dev.vars`（手元・git に入れない）に置く

### 3期生の道（静的だけ・package.json なし）

`package.json` も `package-lock.json` も無いので、`npm ci`・型・lint・テストは入れない（入れると必ず落ちる）。見るのは2つだけ: 秘密情報が入っていないか／Cloudflare の設定ファイルが読めて、公開できる形か。

```yaml
name: CI

# 品質ゲート（画面のファイルをそのまま配るアプリ用）。
# package.json が無いので、部品のインストール・型・lint・テストは無い。
# Cloudflare の鍵や secrets は、ここには一切置かない（本番の公開は Cloudflare の自動公開が行う）。
on:
  push:
    branches: [main, release]
  pull_request:
  workflow_dispatch:

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  check:
    name: 公開の形の確かめ
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v5
      # package-lock.json が無いので cache: npm は付けない（付けると lock ファイルが無いと言われて止まる）
      - uses: actions/setup-node@v5
        with:
          node-version: '24'

      # wrangler の設定と public/ を読んで、公開できる形かだけを確かめる。
      # --dry-run なので Cloudflare にはつながず、何も公開しない。鍵も置かない。
      - name: 公開の形の確かめ
        env:
          WRANGLER_SEND_METRICS: 'false' # wrangler の使い方の統計を送らない
        run: npx --yes wrangler@4 deploy --dry-run

  secret-scan:
    name: 秘密情報スキャン（全履歴）
    runs-on: ubuntu-latest
    timeout-minutes: 15
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0 # 過去の履歴もすべて調べる

      - name: gitleaks のインストール
        env:
          GITLEAKS_VERSION: 8.30.1
        # 同じ版の checksums.txt と照らしてから展開する（取れない・行が無い・合わないときは止める）
        run: |
          set -euo pipefail
          base="https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS_VERSION}"
          file="gitleaks_${GITLEAKS_VERSION}_linux_x64.tar.gz"
          work="$(mktemp -d)"
          curl -fsSL -o "${work}/${file}" "${base}/${file}"
          curl -fsSL -o "${work}/checksums.txt" "${base}/gitleaks_${GITLEAKS_VERSION}_checksums.txt"
          grep -E "  ${file}\$" "${work}/checksums.txt" > "${work}/want.txt"
          test "$(wc -l < "${work}/want.txt")" -eq 1
          (cd "${work}" && sha256sum -c want.txt)
          tar -xzf "${work}/${file}" -C /usr/local/bin gitleaks
          gitleaks version

      - name: スキャン
        run: gitleaks git --no-banner --redact .
```

調整ポイント（静的だけ）:
- あとで `package.json` を足して部品やテストを使うようになったら、「動く Worker」の雛形に入れ替える
- `wrangler@4` は版の大きな番号だけを決めている。決めないと、大きく変わった版が出た日に何もしていないのに落ちることがある

受講生への説明: 「これは GitHub 側に置く**最終防衛ライン**。あなたが手元でチェックを忘れても、push のたびに GitHub が全部やり直して、問題があれば ❌ を付けて止めてくれる」

### 本番に出す流れ（3期生の道）

CI は鍵を持たないので、本番には何も出さない。本番に出すのは Cloudflare の自動公開で、**どの枝（ブランチ）につなぐか**で流れが決まる。

**動く Worker（本番の枝を `release` にする）**:
1. いつもの作業は main に送る（入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push`）。main で CI が動く
2. GitHub の Actions タブで、main の CI に ✅ が付いたのを見る。❌ なら本番には出さず、Claude に「CI が落ちた理由を調べて直して」と頼む
3. ✅ を見てから、受講生が入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push origin main:release` を貼って送る。release の枝が動いた時点で、Cloudflare が本番に公開する（CI も release でもう一度動く）

- Cloudflare の画面で、本番の枝（設定 → ビルド → プロダクション ブランチ）を `release` にしておく。リポジトリをつなぐ画面にはこの欄が無く、最初の公開が main から出ることがある。つないだらすぐ設定を見る。画面の名前が違ったら、画面の写真を Claude に送って場所を聞く
- release への送り出しは、受講生の指で打つ（本番に出すかどうかを人が決める）。Claude は打たない
- 自動公開を使わない案件だけ、代わりの道として、受講生が自分のターミナルで `npx wrangler deploy --env prod` を打つ（本番あての公開は setup の止める設定で Claude からは打てない）

**静的だけ**: 自動公開を main につないでいることが多い（main に送ると、CI と同時に本番に出る）。CI が ❌ になったら直してもう一度送る。本番の前で止めたいときは、動く Worker と同じく本番の枝を `release` にして、上の 1〜3 の流れにする

## STEP 4: コミット前の秘密情報チェック（ローカル側）

**`package.json` がある道（2期生の道・3期生の道の動く Worker）だけ**で入れる。静的だけの道は飛ばす（npm の部品を入れる場所が無い。秘密情報は STEP 3 の gitleaks が全履歴で見る）。

APIキーは**一度 GitHub に push すると取り消しがほぼ不可能**（削除しても履歴に残り、拾われて課金される事故が実際にある）。だから CI（push 後）では間に合わず、**コミットの時点で止める**。ここだけが「原則は CI から」の例外。

受講生環境は Windows もいるため、追加インストール不要の **npm で入る secretlint** を使う（gitleaks の CLI は brew が必要なので CI 側だけで使う）:

```bash
npm install -D husky secretlint @secretlint/secretlint-rule-preset-recommend
npx husky init
```

`.husky/pre-commit` を以下の内容で**作成する**。

> ⚠️ **ここで必ず「許可を求める確認」が出る。事前にユーザーへ予告しておくこと。**
>
> `.husky/` は **Claude Code 本体が「センシティブなファイル」として扱う場所**で、
> 書き込もうとすると次のような確認が出る（2026-08-24 受講生環境の実測で確認）:
>
> ```
> Claude requested permissions to edit ... /.husky/pre-commit which is a sensitive file.
> ```
>
> これは**異常ではなく、正しく働いている安全機能**。git のフックは「コミットのたびに自動実行される
> 場所」なので、AI が黙って書き換えられないようになっている。
>
> **やること**: 書き込む前に、ユーザーにこう伝えてから進める。
> 「次に `.husky/pre-commit` を作ります。**『許可しますか』という確認が出るので、許可してください。**
> ここは *コミットのたびに自動で動く場所* なので、勝手に書き換えられない仕組みになっています。
> 今回は見張りを**増やす**作業なので進めて問題ありません」
>
> **許可が得られない／確認が出ない環境だった場合は、黙って諦めない。** 下の内容を
> コピペ用ブロックで提示し、ユーザー自身に作ってもらうこと（VS Code のファイル一覧や Finder（Windows はエクスプローラー）で
> プロジェクト直下に `.husky` フォルダ →その中に `pre-commit` という名前・拡張子なしで作成）。
> **この1ファイルが無いと「コミット前に止める」層がまるごと欠ける**ので、
> 作成できたかどうかを必ず確認してから次の STEP へ進む。

```bash
# コミット前の秘密情報チェック。
# push した後では取り消せないため、この確認だけは省略できない。
# lint や型チェックはここでは回さない（CI の担当。コミットを軽く保つ）。
files=$(git diff --cached --name-only --diff-filter=ACM)
[ -z "$files" ] && exit 0
if ! echo "$files" | xargs npx secretlint; then
  echo ""
  echo "❌ コミットしようとしている変更に、秘密情報の可能性がある文字列が含まれています。"
  echo "   本物なら: 値を .env.local へ移し、コードからは環境変数で読む"
  echo "   誤検知なら: 調査したうえで .secretlintrc.json に理由つきで除外設定を追記"
  exit 1
fi
```

3期生の道（動く Worker）では、上のメッセージの「`.env.local`」を「`.dev.vars`」に変えて書く（手元の秘密の値の置き場所が違うため）。

`.secretlintrc.json`:

```json
{
  "rules": [{ "id": "@secretlint/secretlint-rule-preset-recommend" }]
}
```

`package.json` に `"prepare": "husky"` があることを確認（`husky init` が自動で入れる）。

⚠️ 検出が出たときの鉄則: **無視リストに入れる前に「その値がまだ生きているか」を確認する**。生きている秘密が出たら、無視ではなく**ローテーション（キーの作り直し）**が正解。

## STEP 5: Dependabot（部品の見張り）

**`package.json` がある道（2期生の道・3期生の道の動く Worker）だけ**で入れる。静的だけの道は飛ばす（見張る部品が無い）。

アプリは他人が作った部品（パッケージ）を何十個も組み合わせて動いている。部品にあとから弱点が見つかることがあるので、見張りを置く。`.github/dependabot.yml`:

```yaml
version: 2

updates:
  - package-ecosystem: npm
    directory: /
    schedule:
      interval: weekly
      day: monday
      time: "09:00"
      timezone: Asia/Tokyo

    # 新しい版が出ても数日待ってから採用する。
    # パッケージ作者のアカウントが乗っ取られて悪意あるコードが混入した場合、
    # 多くは数日以内に発覚して回収されるため、公開直後に飛びつかなければ避けられる。
    cooldown:
      default-days: 3
      semver-patch-days: 3
      semver-minor-days: 5
      semver-major-days: 7

    # PR が大量に開くと確認が追いつかず放置される。まとめて1本にし、同時に開く数も絞る。
    groups:
      production:
        dependency-type: production
        update-types: [minor, patch]
      development:
        dependency-type: development
        update-types: [minor, patch]
    open-pull-requests-limit: 5

    commit-message:
      prefix: "chore(deps)"
      prefix-development: "chore(deps-dev)"

  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
      day: monday
      time: "09:00"
      timezone: Asia/Tokyo
    cooldown:
      default-days: 3
    groups:
      actions:
        patterns: ["*"]
    open-pull-requests-limit: 3
    commit-message:
      prefix: "ci(deps)"
```

あわせて GitHub の画面での設定を1つ案内する（Claude からは操作できないため受講生の1回だけの手作業）:

> **アカウント全体で1回だけ**設定します（プロジェクトごとにやり直す必要はありません）。
>
> 1. `https://github.com/settings/security_analysis` を開く
> 2. `Dependabot alerts` の右の **`Enable all`** を押す
> 3. ダイアログの **`Enable by default for new repositories`** にチェックを入れる
> 4. **`Enable Dependabot alerts`** を押して確定
>
> これで、いま持っているリポジトリと**これから作るもの全部**で、使っている部品に弱点が見つかったときに教えてくれるようになります。

**リポジトリごとに設定する道もある**（そのリポジトリのページ → Settings → Advanced Security → `Dependabot alerts` を Enable）が、**受講生にはアカウント全体のほうを案内する**。作るアプリの数だけ同じ操作を繰り返すことになるため。すでに `Disable` と表示されている場合は、それは「有効になっている」という意味なので押さない。

⚠️ `Dependabot security updates` の `Enable all` は**この場では押さない**。全リポジトリで更新 PR が一斉に開き、そのぶん Vercel の Preview（3期生の道では Cloudflare の試しの版）が積み上がる。届いた PR に慣れてから、必要なら個別に有効化する。

※ Secret scanning（GitHub 純正の秘密情報スキャン）はプライベートリポジトリでは有料プランが必要。**無効にできなくて詰まる必要はない**。その役割は STEP 3 の gitleaks と STEP 4 の secretlint が担っている。

## STEP 6: わざと壊して、ちゃんと止まることを確認する（省略禁止）

入れただけでは「本当に効いているか」が分からない。**必ず3つとも確認する**（`package.json` がある道。静的だけの道は、この下の「静的だけのとき」の2つ）:

1. **lint が止めるか**: 適当な .tsx（3期生の道の動く Worker は .ts）に `user!.name` のような `値!` をわざと書く → `npx eslint` が error を出すことを確認 → 元に戻す
2. **秘密情報チェックが止めるか**: まず `.husky/pre-commit` が**実在するか**を確認する（作成がスキップされていると、この検証は必ず「素通り」になる）。そのうえで適当なファイルにダミーの秘密をわざと書く → `git add` して `git commit` → pre-commit が ❌ で止めることを確認 → 変更を取り消す（**このコミットは絶対に完了させない**）
   ⚠️ **ダミーの値は、次の1行をそのままコピーして使うこと**（自分で考えて作らない）:

   ```
   const t = "ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
   ```

   理由は2つあり、どちらも**実測で確認済み**:
   - **AWS 公式ドキュメントの例のキー**（`AKIAIOSFODNN7EXAMPLE` 等）は secretlint が意図的に無視する。使うと素通りする
   - GitHub トークンの検出は **`ghp_` のあとがちょうど36文字のときだけ**成立する。35文字でも37文字でも素通りする（2026-08-29 実測）。自分でランダムな文字列を作ると、まず文字数がずれて「効いていない」と誤解する

   万一これで止まらなかったら、`npx secretlint <そのファイル>` を単体で実行し、`✖ 1 problem` が出るかを先に確認する。単体で検出できているのにコミットが通る場合は、フックが呼ばれていない（`git config core.hooksPath` が `.husky/_` になっているかを見る）
3. **CI が動くか**: 正常な状態で push（入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push`）→ GitHub の Actions タブに ✅ が付くことを確認

3つとも確認できたら受講生に伝える: 「**今日入れたものは、これから書く全部のコードに効きます**」

**静的だけのとき（3期生の道・package.json なし）** は、lint とコミット前の見張りが無いので、次の2つを確かめる:

1. **設定の確かめが止めるか**: Claude が `wrangler.jsonc` の `assets` の `"directory"`（例: `"./public"`）を、無いフォルダ（例: `"./public-x"`）にわざと書き換える → 手元で `npx --yes wrangler@4 deploy --dry-run` を打ち、エラーで止まることを確かめる → 元に戻して、もう一度打って通ることを確かめる（`--dry-run` なので Cloudflare にはつながず、何も公開しない）
2. **CI が動くか**: 正常な状態で push（入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push`）→ GitHub の Actions タブに ✅ が付くことを確認

- 秘密情報スキャンを確かめるために、ダミーの鍵をコミットして push しない。全履歴を調べるので、あとで消しても CI が ❌ のままになる

2つとも確認できたら受講生に伝える: 「**今日入れたものは、これから送る全部の変更に効きます**」

## Dependabot の PR が来たらどうするか（受講生向けの運用）

> 📎 **PR が実際に届いたときは `dependency-pr` スキルが担当する**（1件ずつの判断・CI 赤の切り分け・コメントの残し方・マージ後の本番確認まで伴走）。ここでは導入時に伝えておく要点だけを扱う。

導入すると毎週月曜に「部品を更新しませんか」という PR が届くことがある。慌てなくてよい:

1. **CI が ✅ か見る** — ❌ なら、その更新は今のコードと相性が悪い。マージせず Claude に「この PR で CI が落ちた理由を調べて」と頼む
2. **✅ でも、何が変わるかを Claude に確認させてからマージする** — 「この PR の更新内容と影響を確認して、判断の根拠もコメントで残して」と頼む。**AI に作業させるときは、なぜそう判断したかを残させる**のがコツ（「やりました」だけだと後から検証できない）
3. 特に **0.x 系（バージョンが 1.0 未満）の部品**は小さな更新でも壊れることがあるので、必ず 2. を通す

## 既存プロジェクトへの後付け

既に書いたコードがあるプロジェクトに lint ルールを入れると、既存の違反が検出されることがある。その場合:

1. まず件数を把握（`npx eslint` を実行）
2. **危険な層（画面・API に近いコード）から順に是正**する。運用スクリプトは後回しでよい
3. 全件是正して エラー0・警告0 になってから CI を有効化する（汚れたまま CI を入れると「常に赤い CI」になり、誰も見なくなる）

件数が多くても「これから書く分は最初から0件」なので、直すのは一度だけ。

## このスキルがやらないこと

- コードの中身の脆弱性診断 → `@agent-security-auditor` の担当
- 納品直前の環境・運用チェック（公開先の設定・本人以外のデータが見えないか等） → `pre-delivery-check` スキルの担当
- Vercel CLI の操作（受講生環境では使わない方針）
- 本番への公開（3期生の道は Cloudflare の自動公開と、受講生が自分で打つ `git push origin main:release` が担当。CI には鍵を置かない）
- `gh` コマンドによるリポジトリ作成・操作（push は受講生が入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push` を貼って送る）
