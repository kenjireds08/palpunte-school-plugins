---
description: 新規アプリ開発プロジェクトの初期セットアップ。基礎構造を作成し、project-flowスキルへ引き継ぐ
allowed-tools: Bash, Read, Write, Edit, AskUserQuestion, Glob
---

新規アプリ開発プロジェクトを開始する。フォルダを作って Claude Code を起動した直後に、このコマンドを実行する。

このコマンドは「基礎構造の作成」と「案件状態の確認」までを担当する。
それ以降のフェーズ進行は **project-flow スキル** が自動的に引き継ぐ。

**配置されるファイルの種類（受講生への案内・重要）**:

| ファイル | 種別 | 編集対象か |
|---------|------|----------|
| `CLAUDE.md` | **ヒアリング結果から生成**（AI が案件情報を反映） | ✅ 案件固有情報なので受講生が編集 |
| `docs/000_PROJECT_STATUS.md` | **テンプレートから生成**（進捗を記録） | ✅ 進捗に合わせて更新 |
| `.gitignore` | **テンプレートからコピー配置** | ⚠ 既に存在すれば上書きしない |
| `.claude/rules/README.md` | **グローバル `~/.claude/rules/` の同内容を複製配置** | プロジェクト側の追加ルールだけ編集（グローバル版は触らない） |

受講生には「グローバル `~/.claude/rules/` とプロジェクト `.claude/rules/` は同じ内容の2箇所配置で、プロジェクト側が優先される」ことを明示する（「自動生成」と呼ぶと「AI が賢く案件に合わせて作った」と誤解されるため、**配置方法を具体的に伝える**）。

---

## Step 1: 環境チェック（軽量）

以下のコマンドで Codex CLI が入っているか確認:

```bash
which codex || echo "Codex CLI: 未インストール"
```

未インストールの場合は警告を表示:

```
⚠ 手元の Codex（Codex CLI）は見つかりませんでした。

Codex の点検（別の AI の目で見てもらう作業）は、Claude の中から Codex の公式プラグインで頼みます。
このプラグインは手元の Codex を使って動きます。入力欄に /codex:setup と打つと、
入れ方とログインを案内してくれます（ChatGPT の無料アカウントでもつなげます）。
つなぐ前でも作業は続けられます（点検は Claude の別の点検役が代わりにやります）。
ターミナルで Codex CLI を使う人（2期生の道）は、/school-starter:setup をもう一度実行してください。
```

Codex の公式プラグインが入っているか分からないときだけ、ユーザーに「続けますか？」と AskUserQuestion で確認。

## Step 2: 既存プロジェクトの確認

`/new-project` の初期化対象は「`CLAUDE.md` または `docs/000_PROJECT_STATUS.md` がまだ無いフォルダ」。
`package.json` だけがある状態（例: `create-next-app` 直後）は **既存コードあり初期化モード** として続行する。

### 判定ロジック

カレントディレクトリに以下のいずれかが存在するかチェック:
- `CLAUDE.md`
- `docs/000_PROJECT_STATUS.md`

**どちらかが存在する場合（= 既に初期化済み）**:
「このフォルダは既に `/new-project` で初期化済みのようです。
project-flow スキルが現在のフェーズを判定して次のアクションを提案します。
新しい案件を始めたい場合は別フォルダで `/new-project` を実行してください。」
と伝えて終了。

**どちらも無い場合**: 次のステップへ進む。
- `package.json` などが既に存在する場合は **既存コードあり初期化モード** として動作:
  - `.gitignore` が既にあれば**上書きしない**（既存内容を尊重）
  - その他の生成ファイルは通常通り作成
  - Step 5 のメッセージで「既存のコードベースに追加する形で初期化しました」と一言添える

## Step 3: 案件情報のヒアリング

AskUserQuestion で以下を順番に聞く（一度に全部ではなく、対話形式で）:

### 質問1: 案件の状態
```
question: この案件の現在の状況を教えてください
options:
  - label: "受注確定"
    description: クライアントから正式に依頼を受け、契約済み。本実装の準備に入る
  - label: "相談段階"
    description: まだ相談・見積もり段階。受注獲得を目指してモックアップや見積もりを作る
  - label: "自分用・学習用"
    description: 個人プロジェクトや学習用。商談フェーズはスキップして直接実装準備へ
```

### 質問2: 案件の概要（自由記述）
```
「どんなアプリを作る案件ですか？分かっている範囲で教えてください。
（業種・主な機能・ターゲットユーザーなど。曖昧でもOK）」
```

ユーザーの自由回答を受ける。

### 質問3: クライアント名（任意）
```
「クライアント名（または案件名）を教えてください。
※ 個人情報なので適宜「○○様」「A社」などに置き換えてもOK。
※ 不要なら「なし」と答えてください」
```

### 質問4: 技術スタック（v1.33.0〜 2本立て）
```
question: どの作り方で作りますか？
options:
  - label: "3期生の標準（推奨）"
    description: HTML + Cloudflare（Workers・D1・R2）。Claude アプリで作り、Cloudflare に公開
  - label: "2期生のアーカイブと同じ"
    description: Next.js + Supabase + Tailwind + shadcn/ui + Vercel。2期生のアーカイブ動画を見ながら作る人はこちら
  - label: "そのほか"
    description: 別の組み合わせを使いたい（後で詳細を聞きます）
```

- 「そのほか」を選んだら、自由記述で何を使いたいか聞く
- 答えをもとに、プロジェクトの CLAUDE.md に**決まった1行**「`公開先: cloudflare`」か「`公開先: vercel`」を書く（見張りやスキルはこの1行を読んで道を決める。自由な文だと読み方が割れるので、この形から変えない）。「そのほか」で Cloudflare も Vercel も使わないときは「`公開先: そのほか（<公開先の名前>）`」と書く
- 以下では、1番目を **3期生の道**、2番目を **2期生の道** と呼ぶ

## Step 4: 基礎構造の作成

ヒアリング内容をもとに、以下のファイル・ディレクトリを作成:

### 4-1. ルートファイル

**注意**: `.gitignore` は **既にファイルが存在する場合は上書きしない**。
既存コードあり初期化モード（例: `create-next-app` 後）では、雛形が既に正しい内容を持っているため。
`CLAUDE.md` も既存があればスキップ（普通は Step 2 で弾かれるが念のため）。

#### `CLAUDE.md`（プロジェクト基本情報）
ヒアリング内容から生成:

```markdown
# CLAUDE.md - {案件名}

## 概要

{ヒアリングした案件概要を3-5行で}

## プロジェクト情報

| 項目 | 内容 |
|------|------|
| クライアント | {クライアント名 or "個人プロジェクト"} |
| 案件状態 | {受注確定 / 相談段階 / 自分用} |
| 開始日 | {今日の日付 YYYY-MM-DD} |
| 担当 | （あなたの名前） |

## 技術スタック

公開先: {cloudflare / vercel / そのほか（名前）}

{選択したスタックを記載}

## 決まりごと

- いつも日本語で答える（途中の報告・質問・最後のまとめも日本語）
- 本物の鍵でつながる台本（スクリプト）のテストは、鍵を外して動かす（テストで本番や外のサービスに触らない）

## 重要な決定事項

（プロジェクトが進むにつれて追記）

## 開発フロー

このプロジェクトは **project-flow スキル** によってフェーズ管理されます。
「次は何をすればいい？」と聞けば、現在のフェーズに応じた次のアクションを提案します。

哲学:
- いきなりコードを書かない
- 要件定義 → DB設計 → タスク管理 を整えてから実装開始
- 節目で Codex による第三者レビューを入れる
```

> **機密ファイルを Claude に読ませない設定について**: かつてここで `.claudeignore` を作成していたが、**`.claudeignore` は Claude Code の公式機能ではなく、置いても完全に無視される**（公式 `.claude` ディレクトリ構成表に存在しない）。機密ファイルの読み取り防止は `/school-starter:setup` が `~/.claude/settings.json` に配置する `permissions.deny`（`Read(./.env*)` ＋ `Bash(* .env*)`）が担う。`.env*` はこの後の `.gitignore` で git 管理からも除外する。

#### `.gitignore`
```
# dependencies
node_modules
.pnp
.pnp.js

# testing
coverage

# next.js
.next/
out/
build

# misc
.DS_Store
*.pem

# debug
npm-debug.log*
yarn-debug.log*
yarn-error.log*

# local env files
.env*
!.env.example

# Cloudflare（3期生の道）の手元の秘密の値と作業用フォルダ
.dev.vars
.dev.vars.*
!.dev.vars.example
.wrangler/

# vercel
.vercel

# Claude Code の自分だけの設定（承認したコマンドがそのまま保存されるため）
.claude/settings.local.json

# typescript
*.tsbuildinfo
next-env.d.ts
```

#### `vercel.json`（技術スタックに Vercel を使う場合のみ）

Vercel のサーバー側の処理を東京で動かすための設定。何も書かないとアメリカで動き、東京の Supabase とのやり取りで画面表示に数秒かかることがある。

- ファイルが無ければ、次の内容で作る:
```json
{ "regions": ["hnd1"] }
```
- すでにある場合は上書きせず、`regions` が無いときだけ `"regions": ["hnd1"]` を足す
- Vercel を使わない構成（Cloudflare など）では作らない

#### `wrangler.jsonc`（3期生の道・Cloudflare を使う場合のみ）

Cloudflare Workers の設定。**試し用の環境（`test`）と本番の環境（名前は `prod` に固定）を分ける**。`/school-starter:setup` の止める設定（deny）が `--env prod` の名前で効くので、本番の環境名は変えない。

- ファイルが無ければ、次の形で作る（`<…>` は案件に合わせて埋める。D1・R2 を使わないなら、その行は消す）。すでにある場合は上書きしない
```jsonc
{
  "name": "<案件名>",
  "main": "src/index.js",
  "compatibility_date": "<今日の日付 YYYY-MM-DD>",
  "workers_dev": true,
  "observability": { "enabled": true },
  "env": {
    "test": {
      "workers_dev": true,
      "observability": { "enabled": true },
      "d1_databases": [{ "binding": "DB", "database_name": "<案件名>-test", "database_id": "<試し用の D1 の ID>" }]
    },
    "prod": {
      "workers_dev": true,
      "preview_urls": false,
      "observability": { "enabled": true },
      "d1_databases": [{ "binding": "DB", "database_name": "<案件名>-prod", "database_id": "<本番の D1 の ID>" }]
    }
  }
}
```
- `vars` には秘密の値を書かない（秘密は `.dev.vars` と Cloudflare の Secrets。`~/.claude/rules/cloudflare-workers.md`）
- D1 の作成・本番への公開は、手順を案内して人が打つ（Claude は試し用の `--env test` までを打つ）

### 4-2. docs/ ディレクトリと初期ファイル

`docs/` ディレクトリを作成し、以下のファイルを配置:

#### `docs/000_PROJECT_STATUS.md`（初期版）

**重要**: フロントマターは project-flow スキルがフェーズ判定に使う。Step 3 のヒアリング結果に応じて `mode` を書き換える:
- 「受注確定」を選んだ → `mode: order_won`、`current_phase: phase_b1`
- 「相談段階」を選んだ → `mode: consultation`、`current_phase: phase_a1`
- 「自分用・学習用」を選んだ → `mode: personal`、`current_phase: phase_b2`
- 何も選ばれていない場合 → `mode: undecided`、`current_phase: phase_0`

```markdown
---
mode: {undecided | order_won | consultation | personal}
current_phase: {phase_0 | phase_a1 | phase_b1 | phase_b2}
phase_status: in_progress
last_updated: {YYYY-MM-DD}
---

# プロジェクトステータス

**現在のフェーズ**: （Claudeがフロントマターから読み取り、人間向けに表示）

---

## 進捗

- [x] プロジェクト初期化（`/new-project` 実行）
- [ ] 案件状態に応じた次のステップ

---

## 次のアクション

project-flow スキルが現在のフェーズを判定して提案します。
「次は何をすればいい？」と聞いてください。

---

## フェーズ管理について

このファイルの冒頭にあるフロントマター（`mode` / `current_phase` / `phase_status`）は
project-flow スキルが読み取って使います。手動で書き換える必要はありません。
Claude Code がフェーズ進行のたびに自動更新します。
```

#### `docs/001_requirements.md`（空の雛形）
```markdown
# 要件定義

**最終更新**: {YYYY-MM-DD}
**ステータス**: 作成中

---

## 概要

{Step 3 で聞いた案件概要をここに入れる}

## 機能要件

（ヒアリングを進めながら追記）

## 非機能要件

（パフォーマンス・セキュリティ・運用要件など）

## 制約事項

（予算・スケジュール・使用技術の制約など）
```

#### `docs/002_meeting_notes.md`（議事録置き場）
```markdown
# 議事録

打ち合わせ内容や録音文字起こしをここに記録する。

---

## YYYY-MM-DD 第N回打ち合わせ

**参加者**:
**場所**:
**議題**:

### 内容

（議事録本文）

### 決定事項

（決まったこと）

### 宿題

（持ち帰り事項）
```

#### `docs/003_client_request.md`（クライアント一次情報）
```markdown
# クライアント一次情報

クライアントからもらった最初の相談メッセージ・要望を原文で残す場所。

---

## 最初の相談内容

（クライアントからのメッセージや、ちーけんさんへの説明をそのまま貼り付け）

## クライアント情報

- 名前/会社名:
- 業種:
- 連絡手段:
- 予算感:
- 希望納期:
```

### 4-3. `.claude/rules/` の配置（案件特化ルール置き場）

**案件固有のビジネスロジック・コーディング規約を置く場所**を用意する。グローバル（`~/.claude/rules/`）とは分離。最初は README だけ配置し、受講生が必要になったときに `.md` ファイルを追加する運用。

1. `.claude/rules/` ディレクトリを作成
2. `${CLAUDE_PLUGIN_ROOT}/references/docs/project-rules-readme.md` を Read し、`.claude/rules/README.md` として Write

README には以下が含まれる:
- `.claude/rules/` の用途（案件特化ルール置き場）
- `paths:` フロントマターの書き方（Context 消費を節約しながら特定ファイルに絞れる）
- ファイル名の目安（booking-rules.md / client-style.md / compliance.md 等）
- 優先度（`.claude/rules/` > `~/.claude/rules/` > プラグイン配布ルール）
- 公式リファレンスへのリンク

この README は**受講生が後から読んで自分でルールを書き出す際のガイド**として機能する。最初は `.md` ルールファイルは配置しない（上級機能なので必要になるまで空のまま）。

### 4-4. 秘密の値のファイルの案内（重要・道と OS を判定して出す）

**道で作るファイルが違う**:
- **3期生の道（Cloudflare）**: `.dev.vars`（実際の値・git に上がらない）と `.dev.vars.example`（ダミー値・git にコミット）。下の .env の案内の `.env.local` → `.dev.vars`、`.env.example` → `.dev.vars.example` に読み替え、中身の変数名は案件で使うもの（例: `SESSION_SECRET=`）にする。最初に使う秘密が決まっていなければ、作るのは使い始めるときでよい
- **2期生の道（Vercel・Supabase）**: 今までどおり下の `.env.local` / `.env.example`


Claude Code は `.env*` ファイルを作成できないため、受講生が別ターミナルで作る。**YOU MUST: 受講生の OS を判定し、その OS で動くコマンドだけを表示する。** bash の heredoc（`cat > ... << 'EOF'`）は **Windows の PowerShell では動かない**（`>>` で固まる）ため、Windows には PowerShell 用の1行コマンドを出す。OS が不明なら 1 問だけ「Windows ですか？Mac ですか？」と確認する。

**Mac / Linux の場合**（VS Code のターミナルにそのまま貼り付け）:

```
🔐 .env.local と .env.example を作ります。下を別ターミナルに貼り付けてください。

----ここから----
cat > .env.local << 'EOF'
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
EOF

cat > .env.example << 'EOF'
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key
EOF
----ここまで----
```

**Windows の場合**（PowerShell に**1行ずつ**貼り付け。heredoc は使わない）:

```
🔐 .env.local と .env.example を作ります。下を PowerShell に 1 行ずつ貼り付けてください。

----ここから----
Set-Content .env.local -Encoding utf8 -Value "# Supabase`nNEXT_PUBLIC_SUPABASE_URL=`nNEXT_PUBLIC_SUPABASE_ANON_KEY=`nSUPABASE_SERVICE_ROLE_KEY="
----ここまで----

----ここから----
Set-Content .env.example -Encoding utf8 -Value "NEXT_PUBLIC_SUPABASE_URL=your_supabase_url`nNEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key`nSUPABASE_SERVICE_ROLE_KEY=your_service_role_key"
----ここまで----
```

**共通の注意**:
- 上のコマンドは空の欄を作るだけ。**実際の値は、画面に出ない形のコマンドで1つずつ入れてもらう**（形は `~/.claude/rules/env-security.md`「鍵やパスワードを入れてもらうとき」。値をコマンドの文字に書かせない・チャット欄に貼らせない）
- `.env.local` = 実際の値（git に上がらない）/ `.env.example` = ダミー値（git にコミット・引き継ぎ用の変数一覧）
- 確認: Mac/Linux は `ls -la .env*` / Windows は `Get-ChildItem -Force -Filter ".env*" | Select-Object Name`。2 ファイル出れば成功（中身は表示しない）
- **Windows で誤って bash heredoc を貼り `>>` が出て止まったら**: `Ctrl+C` で抜けてから、上の PowerShell コマンドを実行し直す（`` `n `` は PowerShell の改行記号）

### 4-4b. 環境変数の 3 箇所同期ルール（IMPORTANT・v1.16.0〜）

新しい環境変数を追加するときは、**必ず以下 3 箇所を同時に更新**する。1 箇所でも漏れると引き継ぎや本番デプロイで詰まる。

| 同期先 | 何を入れるか | 役割 |
|--------|-----------|------|
| **`.env.local`** | 実際の値（API キー本物） | 開発者本人のローカル開発用・git 管理外 |
| **`.env.example`** | ダミー値・プレースホルダー | git にコミット・引き継ぎ時の「変数一覧」 |
| **本番の秘密の置き場**（3期生の道: Cloudflare の Secrets／2期生の道: Vercel ダッシュボード → Settings → Environment Variables） | 本番用の実値（Vercel は Sensitive ON） | 本番の公開で参照される |

**Claude が変数を追加するとき必ず案内すること**:
```
新しい環境変数 `XXX_YYY` を追加します。以下 3 箇所を順に更新してください:
1. ローカル: ターミナルで .env.local（3期生の道は .dev.vars）に追記（実値。Claude が出す、画面に出ない形のコマンドで入れる）
2. リポジトリ: .env.example に追記（ダミー値・git にコミット）
3. 本番: 3期生の道は Cloudflare の Secrets に登録（`wrangler secret put` は受講生が打つ）／2期生の道は Vercel ダッシュボード → Settings → Environment Variables で登録（Sensitive 化を忘れずに）
```

**「自分が踏んだ地雷をルール化する」原則**: `.env.example` 漏れは引き継ぎ・別 PC 環境構築・pre-delivery-check のすべてで再発する構造的問題。新しい変数を追加する瞬間に 3 箇所同期を案内するのが唯一の予防策。

## Step 5: project-flow スキルへ引き継ぎ

すべての基礎構造を作成したら、以下のメッセージを表示:

```
✅ プロジェクト初期化が完了しました！

【作成したファイル】
- CLAUDE.md（プロジェクト基本情報）
- .gitignore
- docs/000_PROJECT_STATUS.md
- docs/001_requirements.md
- docs/002_meeting_notes.md
- docs/003_client_request.md

【次のステップ】
案件状態: {選択した状態}

{案件状態に応じた次の提案を表示}
```

### 案件状態別の次の提案

#### 「受注確定」を選んだ場合:
```
受注確定とのことなので、本実装の準備モードで進めます。

次は要件定義を固めていきましょう。

質問1: 打ち合わせの録音や議事録、クライアントからの資料はありますか？
       あれば docs/002_meeting_notes.md に貼り付けてください。

質問2: 無い場合は、私から詳細をヒアリングしていきます。
       「ヒアリング開始」と言ってください。
```

#### 「相談段階」を選んだ場合:
```
相談段階とのことなので、受注獲得モードで進めます。

次のステップ:
1. クライアント情報・要望を docs/003_client_request.md にまとめる（/interview-light で要件をざっくり固める）
2. デザインの設計図（DESIGN.md）を先に作る（awesome カタログから3案 or 雰囲気の直接指定）
3. モックアップを HTML で作成（クライアント提示用）
4. 見積もりドラフトを作成
5. HTML 御見積書として清書 → ブラウザで PDF 保存してクライアントへ提示

まずは、クライアントから受け取った最初のメッセージや会話内容を
そのまま貼り付けてください。docs/003_client_request.md にまとめます。
（特に追加のメッセージが無ければ、そのまま /interview-light で要件を固めます）
```

#### 「自分用・学習用」を選んだ場合:
```
個人プロジェクトとして進めます。商談フェーズはスキップして、
直接「要件定義 → DB設計 → 実装準備」の流れに入ります。

次のステップ:
作りたいアプリの詳細を教えてください。私が要件定義を docs/001_requirements.md に
まとめていきます。

何でも構いません。「こんな機能が欲しい」「こんなユーザーが使う」など、
思いついたことから教えてください。
```

## 完了

以降は project-flow スキルが自動発動して、フェーズに応じた提案を続ける。
ユーザーは「次は何すればいい？」と聞けば、いつでも現在地と次のアクションが分かる。
