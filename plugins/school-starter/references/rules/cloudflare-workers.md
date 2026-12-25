---
paths:
  - "**/wrangler.toml"
  - "**/wrangler.jsonc"
  - "**/wrangler.json"
  - "migrations/**"
---

# Cloudflare Workers・D1・R2 の決まり（3期生の道）

このルールは、Cloudflare の設定ファイル（`wrangler.toml`・`wrangler.jsonc`・`wrangler.json`）と、プロジェクト直下の `migrations/`（D1 の表を作る・変える SQL）を編集するときだけ自動で読み込まれます。
（`src/**` は Next.js の案件にも当たるので、読み込みの条件に入れていません。）

2期生の道（Next.js＋Supabase＋Vercel）の案件では、`~/.claude/rules/supabase-security.md`・`vercel-deployment.md` を見ます。

## 1. 秘密の値は `vars` に書かない

- 設定ファイルの `vars` は**誰でも読める設定**として扱われ、git にも入る。API キー・合言葉・パスワードは書かない
- 秘密の値は、手元は `.dev.vars`（git に入れない・Claude は中身を開かない）、本番は **Cloudflare の Secrets** に置く
- 見本は `.dev.vars.example`（ダミーの値だけ）にして git に入れる
- 手元の `.dev.vars` に鍵を入れてもらうときは、**打っても画面に出ない形のコマンド**を出す（アプリの中のターミナルに出た文字は Claude が読むことがある。コマンドの形は `~/.claude/rules/env-security.md`「鍵やパスワードを入れてもらうとき」）
- `wrangler secret put` などの秘密を書き込む命令は**人が打つ**（`/school-starter:setup` の deny で Claude からは止めてある）

## 2. D1 の SQL は `bind()` で値を渡す

- 受け取った値を SQL の文字に直接つなげない（`"... WHERE id = " + id` は禁止）。必ず `prepare("... WHERE id = ?").bind(id)` の形にする
- 表を作る・変える SQL は `migrations/` に番号つきのファイルで置き、手で D1 の画面から直さない

## 3. 「本人か」はセッションで確かめる

- D1 には Supabase の RLS のような「表ごとの見張り」が**無い**。本人以外のデータが見えないかは、**Worker のコードで毎回確かめる**
- ログイン中の本人は、サーバー側のセッション（Cookie に入れた番号を D1 で引く等）から決める。画面から送られてきた「利用者の番号」をそのまま信じない
- データを読む・書く API を足したら、「別の人でログインして、他人のデータが見えないか」を確かめる

## 4. 試し用と本番の環境を分ける

- 設定ファイルで、試し用の環境（例: `test`）と本番の環境（**名前は `prod` に固定**）を分け、D1・R2 もそれぞれ別のものにする
- 本番の環境では `"preview_urls": false` にする（試しの URL から本番のデータに触れられないように）。`preview_urls` は書かないと `workers_dev` の設定に従う
- 試し用の公開（`wrangler deploy --env test` など）は Claude が打ってよい
- **本番あて（`--env prod`）の公開・D1 への SQL・マイグレーションは人が打つ**か、GitHub の release の枝に入れたときの自動公開に任せる。`--env` を付けない `wrangler d1 execute --remote` などは既定の DB に当たるので、確認の画面が出る

## 5. wrangler の危険な命令は人が打つ

次の命令は `/school-starter:setup` が配る deny で Claude からは止めてあります。必要なときは、受講生が自分で打ちます:

- `wrangler login`・`wrangler logout`
- 消す命令: `wrangler delete`・`d1 delete`・`r2 bucket delete`・`r2 object delete`・`kv namespace delete`・`kv key delete`・`pages project delete`
- 戻す命令: `wrangler rollback`・`d1 time-travel restore`
- 秘密を書く・消す命令: `secret put`・`secret bulk`・`secret delete`
- 本番の環境（`--env prod`）への `deploy`・`d1 execute`・`d1 migrations apply`

止める設定は**命令の文字全体**で照合されます。表・列・ファイル・スクリプトの名前や、コミットの文に `wrangler delete` のような言葉が入ると、それだけで止まることがあります。止まったら名前や文を変えてください。

## 6. 画面を見せるとき

- Cloudflare の画面へ進む手順を案内するときは、**API トークン・鍵が映る画面の手前で「ここは録画・スクショに撮らない／チャットに貼らない」を先に伝える**
