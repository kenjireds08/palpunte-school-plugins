# タスクバックログ

> 各タスクの**目的・依存・作業手順・完了条件**をまとめた作業手順書。
> 全体俯瞰は [000_PROJECT_STATUS.md](000_PROJECT_STATUS.md) を見る。

**最終更新**: YYYY-MM-DD
**要件定義**: [001_requirements.md](001_requirements.md)
**プロジェクトステータス**: [000_PROJECT_STATUS.md](000_PROJECT_STATUS.md)

---

## 📐 タスク完了の定義（DoD 共通ルール・v1.16.0〜）

**YOU MUST: 各 T-XX の「完了条件 (DoD)」には必ず以下を含める**。書き漏れがあると AI が「テスト通った = 完了」と判断して納品事故に直結する。

### 共通完了条件テンプレート（コピペ用）

```markdown
**完了条件 (DoD)**:
- [ ] 機能要件: <要件定義書の該当項目>
- [ ] 動作確認: <ローカル / dev サーバーで手動操作が成立>
- [ ] テスト: `npm run lint` / `npm run build` が pass（既存テストがあれば `npm test` も）
- [ ] 3 段階レビュー実施（**Phase B5 以降は必須・Phase B3-B4 は規模に応じて**）:
  - [ ] ① `@agent-security-auditor`（OWASP / RLS / 認証観点）
  - [ ] ② `/school-starter:review`（feature-dev:code-reviewer 内部レビュー → 5 回ループ）
  - [ ] ③ Codex 独立レビュー（Claude の中から Codex の公式プラグインで点検・最大3往復・残りはユーザーに見せる）
- [ ] 実機検証（**第 4 のレビュー段階・本番デプロイを伴うタスクは必須**）: ブラウザコンソール / 公開先のログ（3期生の道: Workers のログ／2期生の道: Vercel Function Logs）/ 実環境での体感品質
- [ ] ドキュメント更新: [000_PROJECT_STATUS.md](000_PROJECT_STATUS.md) のチェックボックス + このファイルの状態列を ✅ に
```

### 3 段階レビューを必須化する理由

- **AI 単体の出力は自己評価バイアスがかかる**（同じモデル系統では盲点が残る）
- **「テスト通った」と「動作正しい」は別物**（型は通るが意味は壊れているケースを Codex 軸が独立検出する）
- **環境依存バグ（CSP / フォント / DNS）は静的解析では見えない** → 第 4 のレビュー段階「実機検証」で初発見される

### スキップ判断（タスク規模で簡略化可・ただし Phase B5 以降は不可）

| タスク規模 | 3 段階レビュー | 実機検証 |
|---------|------------|---------|
| **typo / 1 行修正** | ②のみ（review スキル）でよい | 不要 |
| **1-2 ファイル変更** | ②＋③（security-auditor は規模次第） | 必要 |
| **3 ファイル以上 / 認証・RLS・DB スキーマ変更** | **①②③ 全部必須** | 必須 |
| **本番デプロイを伴う / Vercel 環境変数変更（3期生の道は Cloudflare の Secrets の変更）** | **①②③ 全部必須** | **必須**（Vercel Function Logs または Workers のログ + ブラウザコンソール） |

**Codex 軸予測不能性は文脈単位で発現する** — 触っていないコードでも集約レビューで Medium 級指摘が出ることを実証済み（v1.15.x 開発時の Phase B5 9 タスク連続蓄積）。**「Codex は前タスクで OK だったから今回スキップ」は禁止**。

---

## 🛣️ どちらの道で作るか（v1.33.0〜 2本立て）

T-10・T-11・T-61 は、案件の公開先で中身が変わる。**プロジェクトの CLAUDE.md の「公開先:」の1行**（`/new-project` の技術スタックの質問で書いたもの）を見て、**使わない方の道のタスクはこのファイルと 000_PROJECT_STATUS.md から消す**。

| 公開先 | 使うタスク |
|---|---|
| `公開先: cloudflare`（3期生の道・スクールの標準） | 「3期生の道」の札が付いた T-10・T-11・T-61 |
| `公開先: vercel`（2期生の道・アーカイブ） | 「2期生の道」の札が付いた T-10・T-11・T-12・T-61（今までどおり） |

DB を使わない案件（例: 3期生の1本目のヘアカタログ）は、T-11・T-12 も消す。T-61（3期生の道）の「本番の D1 に表を作る」手順も入れない。

---

## 📋 全タスク一覧

| ID | Phase | タスク名 | 状態 | 関連ファイル |
|----|-------|---------|------|------------|
| T-10 | B3 | 【3期生の道】Cloudflare Workers の土台づくり | ⬜ | - |
| T-11 | B3 | 【3期生の道】D1（データベース）の作成 | ⬜ | [DB 設計]({NNN}_db_schema.md) |
| T-10 | B3 | 【2期生の道】Next.js セットアップ | ⬜ | - |
| T-11 | B3 | 【2期生の道】Supabase プロジェクト作成 | ⬜ | [DB 設計]({NNN}_db_schema.md) |
| T-12 | B3 | 【2期生の道】マイグレーション実行 | ⬜ | [DB 設計]({NNN}_db_schema.md) |
| T-20 | B4 | LP 実装 | ⬜ | - |
| T-21 | B4 | 認証画面 | ⬜ | [セキュリティ]({NNN}_security_design.md) |
| T-50 | B6 | 予約完了メール送信 | ⬜ | [API 設計]({NNN}_api_design.md) |
| T-60 | B7 | DoD チェックリスト消化 | ⬜ | - |
| T-61 | B7 | 【3期生の道】Cloudflare で本番公開 | ⬜ | - |
| T-61 | B7 | 【2期生の道】Vercel デプロイ | ⬜ | - |
| ... | ... | ... | ... | ... |

---

## Phase B3: 環境構築

### T-10: Cloudflare Workers の土台づくり（3期生の道）

**目的**: モックアップ（HTML・CSS・JavaScript）を Cloudflare Workers で配る土台を作る

**依存**: なし

**作業手順**:
1. `/new-project` が作った `wrangler.jsonc` を確かめる（試し用の環境 `test` と本番の環境 `prod` が分かれている・`prod` は `"preview_urls": false`。**本番の環境名 `prod` は変えない**）
2. wrangler を入れる（`npm install -D wrangler`）
3. 手元で動かす（`npx wrangler dev`）。ブラウザで画面が出るか確かめる
4. 秘密の値が要るときは `.dev.vars`（git に入れない）に置き、見本の `.dev.vars.example`（ダミーの値）を git に入れる

**完了条件 (DoD)**:
- [ ] `npx wrangler dev` でブラウザにモックアップの画面が表示される
- [ ] `mockups/` `CLAUDE.md` 等の既存ファイルが残っている
- [ ] `.gitignore` に `.dev.vars`・`.dev.vars.*`・`.wrangler/` が入っている（`!.dev.vars.example` で見本だけは入れる）
- [ ] 設定ファイルの `vars` に秘密の値が書かれていない

**関連リンク**:
- PROJECT_STATUS: [Phase B3](000_PROJECT_STATUS.md#phase-b3-環境構築)
- 決まり: `~/.claude/rules/cloudflare-workers.md`

---

### T-11: D1（データベース）の作成（3期生の道）

**目的**: データを置く D1 を、試し用と本番用に分けて用意する

**依存**: T-10 完了

**作業手順**:
1. D1 を2つ作る（試し用 `<案件名>-test`・本番用 `<案件名>-prod`）。作る命令は Claude が手順を案内して**人が打つ**。作ったときに出る番号（database_id）を `wrangler.jsonc` のそれぞれの環境に書く
2. 表を作る SQL を、プロジェクト直下の `migrations/` に番号つきのファイルで置く（[DB 設計]({NNN}_db_schema.md) を参照）
3. 手元の D1 に流して確かめる（`--local`）。試し用の D1 には `--env test --remote` で流す（確認の画面が出る）
4. **本番の D1（`--env prod`）に流すのは人が打つ**（`/school-starter:setup` の止める設定で Claude からは止めてある）

**完了条件 (DoD)**:
- [ ] 手元の D1 に全部の表がある
- [ ] SQL は `prepare("... ?").bind(値)` の形で値を渡している（文字のつなぎ合わせをしない）
- [ ] D1 には Supabase の RLS のような見張りが**無い**ので、「別の人でログインして、他人のデータが見えないか」を Worker のコードで確かめる手順を [セキュリティ]({NNN}_security_design.md) に書いた

**関連リンク**:
- PROJECT_STATUS: [Phase B3](000_PROJECT_STATUS.md#phase-b3-環境構築)
- DB 設計: [{NNN}_db_schema.md]({NNN}_db_schema.md)

---

### T-10: Next.js プロジェクトセットアップ

**道**: 2期生の道（アーカイブ: Next.js＋Supabase＋Vercel で作るとき）

**目的**: モックアップを Next.js 16 に移植する土台作り

**依存**: なし

**作業手順**:
1. 既存ファイル退避（`mkdir _next_init_temp` + `mv mockups CLAUDE.md _next_init_temp/`）
2. `npx create-next-app@latest .` 実行（TypeScript / Tailwind / App Router / src-dir / Turbopack）
3. 退避ファイル復元（`mv _next_init_temp/* .` + `rmdir _next_init_temp`）
4. `npm run dev` で localhost:3000（or 3001）起動確認

**完了条件 (DoD)**:
- [ ] `npm run dev` でブラウザに Next.js デフォルト画面が表示される
- [ ] `mockups/` `CLAUDE.md` 等の既存ファイルが残っている
- [ ] `npm run build` が通る

**関連リンク**:
- PROJECT_STATUS: [Phase B3](000_PROJECT_STATUS.md#phase-b3-環境構築)

---

### T-11: Supabase プロジェクト作成

**道**: 2期生の道（アーカイブ）

**目的**: DB と認証の土台を準備

**依存**: T-10 完了

**作業手順**:
1. https://supabase.com で新規プロジェクト作成
2. プロジェクト URL と anon key を取得
3. `.env.local` に `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY` を設定
4. `npm install @supabase/supabase-js @supabase/ssr`
5. `lib/supabase/client.ts` と `lib/supabase/server.ts` を作成

**完了条件 (DoD)**:
- [ ] Supabase ダッシュボードにアクセスできる
- [ ] アプリから Supabase クライアントが初期化できる

**関連リンク**:
- PROJECT_STATUS: [Phase B3](000_PROJECT_STATUS.md#phase-b3-環境構築)
- DB 設計: [{NNN}_db_schema.md]({NNN}_db_schema.md)

---

### T-12: マイグレーション実行

**道**: 2期生の道（アーカイブ）。3期生の道では T-11 の中で D1 に表を作る

**目的**: 要件定義通りのテーブル群を作成

**依存**: T-11 完了

**作業手順**:
1. `supabase/migrations/` に DDL ファイルを配置（[DB 設計]({NNN}_db_schema.md) を参照）
2. RLS ポリシーを有効化
3. ローカルテストデータを投入

**完了条件 (DoD)**:
- [ ] 全テーブルが Supabase 上に存在
- [ ] RLS が有効（無効なテーブルは無いこと）

**関連リンク**:
- DB 設計: [{NNN}_db_schema.md]({NNN}_db_schema.md)
- セキュリティ: [{NNN}_security_design.md]({NNN}_security_design.md)

---

## Phase B4: 顧客側機能

### T-20: LP 実装

**目的**: ランディングページを Next.js で実装

**依存**: T-10 完了

**作業手順**:
1. HTML モックを `src/app/(customer)/page.tsx` に移植
2. Tailwind v4 トークンを DESIGN.md と同期
3. 共通コンポーネント切り出し

**完了条件 (DoD)**:
- [ ] localhost で LP が表示される
- [ ] DESIGN.md のトーンと一致

**関連リンク**:
- DESIGN.md: [DESIGN.md](DESIGN.md)

---

### T-21: 認証画面

**目的**: signup / login / 認証メール認証完了の動線を実装

**依存**: T-11 完了

**作業手順**:
1. signup フロー（[セキュリティ]({NNN}_security_design.md) の方案 A 参照）
2. login フォーム
3. メール認証完了画面
4. パスワード再設定

**完了条件 (DoD)**:
- [ ] signup で確認メールが届く
- [ ] メール内リンクで認証完了 → アプリにログイン状態で戻る

**関連リンク**:
- セキュリティ: [{NNN}_security_design.md]({NNN}_security_design.md)
- API: [{NNN}_api_design.md]({NNN}_api_design.md)

---

## Phase B5: 管理側機能

### T-40: 管理ダッシュボード

（フォーマット同上）

---

## Phase B6: メール + Cron

### T-50: 予約完了メール送信

**目的**: 予約成立後に Resend 経由で確認メールを送信

**依存**: T-11, T-12, T-21 完了

**作業手順**:
1. `RESEND_API_KEY` を Vercel 環境変数に設定（Sensitive ON）（3期生の道は Cloudflare の Secrets に置く。`wrangler secret put` は人が打つ）
2. Server Action から outbox テーブルに INSERT
3. Resend SDK で送信 → outbox status を `sent` に
4. リトライ処理（送信失敗時は `failed` で再キュー）

**完了条件 (DoD)**:
- [ ] 予約成立 → 確認メールが届く
- [ ] outbox に履歴が残る（べき等性）

**関連リンク**:
- API 設計: [{NNN}_api_design.md]({NNN}_api_design.md)（outbox パターン）

---

## Phase B7: 受入 + デプロイ

### T-60: DoD チェックリスト消化

**目的**: 受入テスト全項目を消化

**依存**: 全実装タスク完了

**作業手順**:
1. 要件定義書の DoD セクションを参照
2. 各項目を順に手動テスト
3. 不具合は別タスクとして起票

**完了条件 (DoD)**:
- [ ] 全 DoD 項目に ✅
- [ ] クリティカル不具合ゼロ

---

### T-61: Cloudflare で本番公開（3期生の道）

**目的**: 本番の環境（`prod`）で公開する

**依存**: T-60 完了

**作業手順**:
1. Cloudflare の画面で、Worker と GitHub のリポジトリをつなぐ（**トークンや鍵が映る画面の手前で「録画・スクショに撮らない／チャットに貼らない」**）。つないだら、本番の枝（設定 → ビルド → プロダクション ブランチ）を `release` にする（つなぐ画面にはこの欄が無く、最初の公開が main から出ることがある）
2. 本番の秘密の値を Cloudflare の Secrets に置く（`wrangler secret put` は**人が打つ**。設定ファイルの `vars` には書かない）
3. 本番の D1 に表を作る（`--env prod` の `d1 migrations apply` は**人が打つ**）。DB を使う案件だけ
4. 本番の公開: main に送って **main の CI が緑（✅）になってから**、人が入力欄で先に `!` だけを手で打ち、bash の印が出てから `git push origin main:release` を貼って送る。release の枝が動くと Cloudflare の自動公開が本番に出す（Claude は打たない）
   - 自動公開を使わない案件だけの代わりの道: 人が自分のターミナルで `npx wrangler deploy --env prod` を打つ（Claude からは止めてある）

**完了条件 (DoD)**:
- [ ] 本番 URL でアプリが動く
- [ ] Cloudflare の本番の枝が `release` で、本番が release から出ている（ビルドの一覧のいちばん上の行の枝で確かめる）
- [ ] 秘密の値は Cloudflare の Secrets にあり、設定ファイルの `vars` に無い
- [ ] 本番の環境は `"preview_urls": false`（試しの URL から本番のデータに触れない）
- [ ] 試し用の環境（`test`）も動く

**関連リンク**:
- セキュリティ: [{NNN}_security_design.md]({NNN}_security_design.md)（秘密の置き場）
- 決まり: `~/.claude/rules/cloudflare-workers.md`

---

### T-61: Vercel デプロイ

**道**: 2期生の道（アーカイブ）

**目的**: 本番環境へデプロイ

**依存**: T-60 完了

**作業手順**:
1. Vercel プロジェクト作成
2. GitHub 連携 + 自動デプロイ設定
3. 環境変数設定（Sensitive フラグ厳守）
4. 本番ビルド成功確認

**完了条件 (DoD)**:
- [ ] 本番 URL でアプリが動く
- [ ] 環境変数 Sensitive フラグ ON
- [ ] preview デプロイも動く

**関連リンク**:
- セキュリティ: [{NNN}_security_design.md]({NNN}_security_design.md)（環境変数管理）

---

## 運用ルール

- **タスク完了時**: 「全タスク一覧」テーブルの状態列を `⬜ → ✅` に + 000_PROJECT_STATUS.md のチェックボックスも `[x]` に
- **新タスク追加時**: 一覧テーブルと詳細セクションの両方に追加 + 000_PROJECT_STATUS.md にも追加
- **タスク粒度**: 1 タスク = 半日〜2-3 日 / 機能単位（実装単位ではない）
