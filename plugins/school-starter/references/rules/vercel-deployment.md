---
paths:
  - "**/vercel.json"
  - "**/next.config.*"
  - "**/.vercel/**"
  - "**/*vercel*"
---

# Vercel デプロイ・CLI 方針（2期生の道: Next.js＋Supabase＋Vercel のアーカイブで作るとき）

> 3期生の道（Cloudflare）の公開は `~/.claude/rules/cloudflare-workers.md` を見ます。

このルールは Vercel 関連ファイル（vercel.json / next.config.* / .vercel/）を編集するときだけ自動でロードされます。

## デプロイの基本フロー

GitHub に push → Vercel 自動デプロイ（Vercel ダッシュボードで GitHub リポジトリ連携）。

カリキュラム第8回（Vercelデプロイ回）で詳しく扱います。

## Vercel CLI の使い方

### ✅ 読み取り系コマンドは Claude に使わせて OK

```bash
vercel logs <url>      # 本番エラーのデバッグ
vercel inspect <url>   # デプロイ詳細
vercel ls              # デプロイ一覧
vercel whoami          # ログインユーザー確認
```

→ デプロイ後にエラーが出たとき、Claude にログを見て原因を調べてもらえます。

### 🔴 破壊系・機密系コマンドはブロック済み

以下のコマンドは `settings.json` の deny リストでブロックされています:

```bash
vercel --prod              # 本番デプロイ
vercel deploy --prod
vercel env add|rm|pull     # .env 漏洩防止
vercel rollback
vercel rm
```

**理由:** 本番デプロイの誤発射と `.env` 漏洩を防止するためです。本番デプロイは GitHub の main ブランチへの push をトリガーにするのが安全です。

## 🔴 実行場所を東京に固定する（Vercel を使う構成のとき・必須）

Vercel のサーバー側の処理（API ルートなど）は、何も書かないと**アメリカ東部（`iad1`）**で動きます。Supabase を東京（`ap-northeast-1`）に作っていると、1 回の処理の中で日本とアメリカを何往復もして、**画面の表示に数秒かかる**ことがあります。

プロジェクトの一番上の `vercel.json` に次を書くと、東京で動くようになります（ほかの設定がすでにあれば `regions` の行を足す）:

```json
{ "regions": ["hnd1"] }
```

- コードは1行も変えずに、数秒かかっていた処理が 0.3 秒ほどになった例があります
- **この `regions` を消すと、何の警告もなくアメリカに戻ります**。`vercel.json` を整理するときに消さないこと
- 反映は、コミットして GitHub に push したときの自動デプロイで行われます
- **確認のしかた**: ブラウザの開発者ツール（Network タブ）で自分のサイトの通信を1つ選び、応答ヘッダーの `x-vercel-id` を見る。`hnd1::iad1::…` のように **`iad1` が入っていたらアメリカで動いています**
- 送信元の場所が変わるので、メール送信の機能があるアプリは、変更後に1通届くかを確かめる
- 「サイトが遅い」と言われたら、まずここを疑う
- Supabase がアメリカにある場合は、どちらに寄せるかを先に決める。大事なのは**サーバーと DB が同じ地域にあること**

## 環境変数の扱い

- **シークレット系（API key / token / DB credential 等）は Vercel ダッシュボードで必ず "Sensitive" フラグ ON**
- "Sensitive" 化漏れがあると、Vercel 側のセキュリティインシデント時に値が読み取られるリスクがあります（2026年4月実例あり）
- ローカル `.env*` ファイルは決してコミットしない（`.gitignore` でコミット防止 + `permissions.deny` の `Read(./.env*)`／`Bash(* .env*)` で Claude の読み取りを防止）

## 関連ルール

- `~/.claude/rules/env-security.md`: .env / シークレット情報の取り扱い全般
