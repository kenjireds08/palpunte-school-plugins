# 納品前チェック — Cloudflare 版（3期生の道）

SKILL.md の「公開先と DB を見分ける」で **Cloudflare** と決まったときに、SKILL.md の項目 1〜10・実機検証の代わりに、このファイルの項目で進める。進め方（1 項目ずつ・コピペ先を最初に言う・PASS / FAIL / 要確認 / N/A の 4 状態・高校生でも分かる言葉）は SKILL.md と同じ。

数は SKILL.md と同じ **「10 項目＋実機検証 5 項目」**。C2-b・C4-b は枝番で、集計の分母は 10 のまま。

## 先に守ること（この版の決まり）

- **Vercel や Supabase の画面を開かせる指示を出さない**。この版は Cloudflare に公開するアプリのためのもの。DB が Supabase のときだけ、下の「DB が Supabase のとき」に従う
- **本番の実データは Claude が読まない**。本番の D1・本番の画面のお客さんの情報・本番のログの中身は、受講生が画面で見て「あった／なかった」だけを返してもらう。Claude が本番あての命令（`--env prod` が付く命令・本番の D1 を読む命令）を打つことはしない
- **`.dev.vars` は開かない**（Read も `cat` もしない）。見てよいのは「ファイルが有るか無いか」と `.gitignore` の行だけ
- **秘密の値（鍵・合言葉・トークン）をチャットにもコマンドにも書かない**。見るのは名前だけ
- Cloudflare のダッシュボードは「開いて、左の一覧からたどる」で案内する（画面の道順は変わることがあるので、奥のページへの直リンクは書かない）。鍵やトークンが映る画面の手前で「ここは録画・スクショに撮らない／チャットに貼らない」と先に伝える
- `curl` などの確かめの命令は、**受講生が自分のターミナル**（Claude アプリの人はアプリの中のターミナル）で打ち、出てきた文字を全部コピーしてチャットに返してもらう。判定は Claude がする

## 起動時の質問（個人開発／クライアント案件）の読み替え

SKILL.md の「起動時の意図確認」の質問はそのまま使う。分かれ方は、Cloudflare の道では次のように読む:

| 選んだもの | Cloudflare の道での意味 |
|---|---|
| 個人開発 | C4 の CSP は推奨。C4-b は「どの URL が開いているか説明できる」で PASS。C10 は「上限を超えたら何が起きるか説明できる」が必須 |
| クライアント案件 | C4 の CSP は必須。C4-b は「使わない URL を止めるか、Cloudflare Access で守る」。C8 の引き渡しパッケージを厳しめに見る。C10 は有料プランを提案したか（金額はその時点の公式の料金ページで確かめて伝える） |

SKILL.md の「項目 10 は N/A（Pro プラン契約済み）」は Supabase の話なので、この版では使わない。

## DB の違い

| アプリの形 | 使う項目 |
|---|---|
| DB なし（画面のファイルを配るだけ） | C5・C6 は N/A。C10 は Workers の部分だけ |
| DB が D1（wrangler 設定に `d1_databases` がある） | このファイルの C5・C6・C10 |
| DB が Supabase（`package.json` の依存に `@supabase/…`） | 枠 5・6 と、枠 10 の DB の部分だけ SKILL.md の項目 5・6・10 を使う（そこだけ Supabase の画面を開く）。ほかはこのファイル |

---

## 10 項目チェックリスト（Cloudflare 版）

### 項目 C1: 鍵の置き場（Secrets）

- **一言で言うと**: 鍵（API キー・合言葉）は Cloudflare の「Secrets」という金庫に入れ、設定ファイルや GitHub には書かない
- **コピペ先**: Claude が設定ファイルを読む（受講生の作業なし）→ Cloudflare のダッシュボード（受講生が目で見る）
- **確認方法**:
  1. Claude が wrangler 設定（`wrangler.jsonc`・`wrangler.json`・`wrangler.toml`）を Read し、`vars` の中に、名前が `*_SECRET`・`*_KEY`・`*_TOKEN`・`*_PASSWORD` や合言葉にあたるものが無いかを見る（値は読み上げない。環境ごとの `env` の中の `vars` も見る）
  2. Claude が `.dev.vars` の**有る・無し**と、`.gitignore` に `.dev.vars` の行があるかを見る（**`.dev.vars` は開かない**）
  3. 受講生に、Cloudflare のダッシュボードで本番の Worker を開き、設定の中の「変数とシークレット」にあたる所で、必要な鍵の**名前**がそろっているかを見てもらう（値は表示しない・読み上げない）。必要な名前の一覧は `.dev.vars.example` を Claude が読んで出す
- **PASS の条件**: 1〜3 をすべて満たす
- **FAIL の対処**: `vars` に鍵があれば、その鍵を作り直す（もう GitHub に上がっているため）。新しい値は受講生が `wrangler secret put <名前>` で入れる（**この命令は人が打つ**。値は画面の問いに打ち込み、コマンドの文字には書かない）。`.gitignore` に無ければ足す
- **N/A になるケース**: 鍵を1つも使わないアプリ（画面のファイルを配るだけ）。それでも 1・2 は見る

### 項目 C2: `.env*` と `.dev.vars` が過去に git に入っていないか

- **一言で言うと**: 今は消してあっても、昔の記録（履歴）に鍵のファイルが残っていないかを見る
- **コピペ先**: ターミナル（Claude が打ってよい。出るのはファイル名だけ）
- **確認方法**: SKILL.md の項目 2 のコマンドをそのまま使い、さらに次の 1 本を打つ:

```bash
git log --all --diff-filter=A --name-only --format="" -- ".dev.vars*" ":(exclude).dev.vars.example"
```

- **PASS の条件**: 出力が空
- **FAIL の対処**: SKILL.md の項目 2 と同じ（そのファイルに入っていた鍵を全部作り直す。履歴から消すのは後でよい。先に鍵を止める）。`.dev.vars.example`（見本）が出るのは正常
- **N/A になるケース**: git を使っていないプロジェクト（ふつうは無い）

### 項目 C2-b: `.claude/settings.local.json` が git に乗っていないか

SKILL.md の項目 2-b をそのまま使う（公開先によらない）。

### 項目 C3: `npm audit` の Critical / High が 0 か

SKILL.md の項目 3 をそのまま使う。**`package.json` が無いアプリ（画面のファイルを配るだけ）は N/A**。

### 項目 C4: 本番 URL のセキュリティヘッダー

- **一言で言うと**: 本番のページが「守りの札（ヘッダー）」を付けて返しているかを、素の返事で確かめる
- **コピペ先**: 受講生のターミナル（見る札の行だけが出る形にしてあるので、出てきた文字をそのまま返してもらう。`Set-Cookie` など、ログインの合札が入りうる行は出さない。札の行以外が出ていたら、その行は消してから返してもらう）
- **確認方法**: 2 本の URL で見る。**画面の URL**（トップページ）と、**Worker が答える URL**（API やログインのあとの画面など、プログラムが返すもの）。Worker が答える URL が無いアプリ（画面のファイルを配るだけ）は 1 本でよい

```bash
curl -sI https://<本番のURL>/ | grep -iE '^(HTTP/|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|content-security-policy)'
curl -sI https://<本番のURL>/<Workerが答えるURL> | grep -iE '^(HTTP/|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|content-security-policy)'
```

  Windows の PowerShell では次の形で打つ（`curl` だけだと別の命令が動くので `curl.exe`）:

```powershell
curl.exe -sI https://<本番のURL>/ | Select-String -Pattern '^(HTTP/|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|content-security-policy)'
curl.exe -sI https://<本番のURL>/<Workerが答えるURL> | Select-String -Pattern '^(HTTP/|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|content-security-policy)'
```

  見る札（SKILL.md の項目 4 と同じ表）: `Strict-Transport-Security`・`X-Frame-Options`（または CSP の `frame-ancestors`）・`X-Content-Type-Options: nosniff`・`Referrer-Policy`、それと `Content-Security-Policy`（個人開発は推奨・クライアント案件は必須）
- **PASS の条件**: 2 本とも表の札がそろっている
- **FAIL の対処**: 画面のファイル（静的なファイル）の札は、置き場のフォルダの `_headers` ファイルで付ける。**Worker が作る返事には `_headers` は付かない**ので、Worker のコードの中で付ける。**`_headers` だけ直して、API の返事が素のまま、が一番多い落とし穴**
- **N/A になるケース**: なし（本番の URL があるなら必ず見る）

### 項目 C4-b: 公開している URL の棚卸し

- **一言で言うと**: 本番のほかに、知らないうちに開いている URL（お試しの URL・古い版の URL）が無いかを見る
- **コピペ先**: Claude が wrangler 設定を読む → Cloudflare のダッシュボード（受講生が目で見る）
- **確認方法**:
  1. 本番として渡す URL はどれか（`workers.dev` の URL か、独自のドメインか）を受講生に聞く
  2. 独自のドメインで渡すなら、`workers.dev` を止めたか。止めるのは**設定ファイルに `"workers_dev": false`** と書く（ダッシュボードだけで切ると、次の公開で元に戻る）
  3. Claude が設定ファイルの `preview_urls` を見る。**書いていないと、既定で `workers_dev` と同じになり、版ごとの URL が開いたままになる**。版ごとの URL（Version URL）は、**古い版のプログラムが本番の D1 にそのままつながる**（分かれた環境は作られない）
  4. 受講生に、ダッシュボードで本番の Worker の設定を開き、`workers.dev` と「プレビューの URL」がオンかオフかを見てもらう
- **PASS の条件**: 個人開発 = 渡す URL が決まっていて、開いている URL を説明できる／クライアント案件 = 使わない URL を止めている（`"preview_urls": false` など）か、Cloudflare Access でログインを求めている
- **FAIL の対処**: 本番の環境に `"preview_urls": false` を書き、使わないなら `"workers_dev": false` も書いて、もう一度公開する（本番の公開の流れで。Claude は `--env prod` を打たない）
- **N/A になるケース**: なし

### 項目 C5: D1 で本人以外のデータが見えないか・書き換えられないか

- **一言で言うと**: D1 には Supabase の RLS のような「行ごとの鍵」が無い。守りは Worker のコードだけなので、読む・書く・消すの全部で本人かどうかを確かめているかを見る
- **コピペ先**: Claude がコードを読む → 受講生が**別々のブラウザ**で試す
- **確認方法**:
  1. **読む（Claude）**: D1 を呼んでいる所を全部挙げ、次の表を作る

     | 場所（ファイル:行） | 読む／書く／消す | 「誰のデータか」をどこから決めているか | 値は `bind()` で渡しているか | 前のリクエストの利用者の情報を、外の変数に置いていないか |
     |---|---|---|---|---|

     「誰のデータか」は、ログイン中の本人の情報（セッション）から決めているのが正しい。**URL や画面から送られてきた番号をそのまま信じている所**は穴
  2. **試す（受講生）**: テスト用のデモの人を 2 人（A と B）用意する（**実在のお客さんでは試さない**）
     - A でログインし、URL やリクエストの番号を B のものに変えて開く → 見えない
     - **ログインせずに**同じ URL を開く → 見えない
     - スタッフ用の画面をお客さんで開く → 見えない
     - 書き換え・削除のボタンがある画面は、A のまま B の番号で保存・削除を試す → 断られる（B のデータは変わらない）
  3. **A と B は別のブラウザで開く**（Chrome と Safari など）。シークレットウィンドウ同士はログインの状態を分け合うことがあり、片方が前の人のままになる
- **PASS の条件**: 1 で「番号をそのまま信じる」が 0 件、2 がすべて「見えない／断られる」
- **FAIL の対処**: 直し方の設計は `@agent-security-auditor` に頼む。頼むときは「D1 で RLS が無い。本人以外が読めない・書けないかを見て」と添える（このスキルは表にする＋試すまで）
- **N/A になるケース**: DB を使わないアプリ。DB が Supabase のときは SKILL.md の項目 5

### 項目 C6: 外の窓口（メール送信など）の合言葉

- **一言で言うと**: アプリが外の仕組み（例: Google Apps Script のメール送信）を呼ぶとき、合言葉が無い呼び出しは断られるかを見る
- **コピペ先**: Claude がコードを読む → 受講生のターミナル（合言葉を**付けない**呼び出しを 1 回だけ）
- **確認方法**:
  1. 合言葉が、Cloudflare 側は Secrets、外の仕組みの側はその仕組みの「設定の値」（Apps Script ならスクリプトのプロパティ）にあり、どちらのコードにも直接書かれていない（Claude がコードを読む）
  2. 合言葉を付けずに窓口を呼ぶと、メールが送られない（受講生がターミナルで 1 回試す。**試すのは「付けない」側だけ**。合言葉の値はコマンドにもチャットにも書かない）:

```bash
curl -i -X POST "https://<外の窓口のURL>" -H "Content-Type: application/json" -d '{"to":"<自分のテスト用アドレス>"}'
```

  3. ログインの数字のコード（6 桁など）を使うアプリなら、Claude がコードで次を表にする: コードは Cloudflare 側で作って照合しているか（外の仕組みは送るだけか）／乱数は `crypto.getRandomValues` か `crypto.randomUUID` か（`Math.random()` は使わない）／期限があるか／一度使ったら使えなくなるか／打ち間違いの回数に上限があるか
- **PASS の条件**: 1・2 を満たし、3 で「無い」が残っていない（残っていれば「要確認」）
- **FAIL の対処**: 合言葉の比べ方は `crypto.subtle.timingSafeEqual`（両方を SHA-256 にしてから）にする。直し方の設計は `@agent-security-auditor` に頼む
- **N/A になるケース**: 外の窓口を使わないアプリ

### 項目 C7: プライバシーポリシー / 利用規約 URL

SKILL.md の項目 7 をそのまま使う（公開先によらない）。

### 項目 C8: クライアント引き渡しパッケージ（Cloudflare 版）

- **一言で言うと**: お客さんが困らないように、運用に要るものを書面でそろえる
- **コピペ先**: Claude が README・`docs/` を読む（受講生と一緒に足りない所を書く）
- **確認方法**: 次がそろっているか

  | 書くもの | 中身 |
  |---|---|
  | 必要な鍵の**名前**の一覧 | 値は書かない。置き場は Cloudflare の Secrets |
  | 公開の手順 | main の自動チェック（CI）が緑になってから本番へ出す流れ。誰が本番を出すか |
  | データの控えの取り方 | D1 の Time Travel で戻せるのは無料なら 7 日・有料なら 30 日まで。それより前に戻せるよう、月 1 回 `npx wrangler d1 export <DB の名前> --remote --output=<控えのファイル>` で書き出して別の場所に置く。**この命令は本番のデータを書き出すので人が打つ**。書き出したファイルは Claude が開かない・暗号化してから別の場所に置き、暗号化する前のファイルは消す |
  | 外の仕組みの持ち主 | メール送信などの外の仕組みを、どのアカウントで動かしているか・1 日に送れる数の上限（その仕組みの公式で確かめた数） |
  | Cloudflare のアカウント | 誰の名義か（お客さんか、作った人か）・メンバー |
  | 無料プランの上限 | 項目 C10 の中身 |
  | 緊急連絡先 | 止まったときに誰へ連絡するか |
  | 操作の説明書 | 画面の使い方（`torisetsu` スキルで作れる） |

- **PASS の条件**: 当てはまるものが全部書かれている
- **FAIL の対処**: 足りないものを Claude と一緒に書く。**ログイン情報・鍵を README に書かない**（GitHub に上がるため）
- **N/A になるケース**: 自分だけで使うアプリ（個人開発で引き渡し先が無い）

### 項目 C9: 連携の棚卸し

- **一言で言うと**: アプリやアカウントにつないだ外の仕組みで、もう使っていないもの・広すぎる権限のものを外す
- **コピペ先**: ブラウザ（受講生が目で見る）
- **確認方法**: GitHub と Google は SKILL.md の項目 9 と同じ。加えて:
  - Cloudflare の API トークン（ダッシュボードの自分のプロフィールからたどる）: 使っていないもの・権限が広すぎるものが無いか
  - Cloudflare のアカウントのメンバー: 心当たりのない人がいないか
  - 外の仕組み（Apps Script など）を許可した Google アカウント: `https://myaccount.google.com/permissions` に出る一覧
- **PASS の条件**: 心当たりのないものが 0 件
- **FAIL の対処**: 消す。トークンを消したら、それを使っていた所（GitHub の自動公開など）が動くかを確かめる
- **N/A になるケース**: なし

### 項目 C10: 無料プランの上限

- **一言で言うと**: 無料のまま使うと、どこで止まるかを知っておく
- **コピペ先**: 説明だけ（受講生の作業なし）
- **確認方法**: 次を伝え、アプリの 1 日の利用がどのくらいかを一緒に見積もる
  - Workers 無料: 1 日 10 万リクエストまで（日本時間の朝 9 時に戻る）。超えるとエラー（Error 1027）になる。**画面のファイル（静的なファイル）へのリクエストは数えない**
  - D1 無料: 読み 1 日 500 万行・書き 1 日 10 万行まで。保存は合計 5GB・1 つの DB は 500MB まで。超えると D1 への問い合わせがエラーになる
  - 外の仕組み（メール送信など）の 1 日の上限は、その仕組みの公式で確かめて伝える
- **PASS の条件**: 個人開発 = 超えたときに何が起きるかを説明できる／クライアント案件 = 有料プランを提案した（金額はその時点の公式の料金ページで確かめる）か、N/A
- **FAIL の対処**: 見積もりが上限に近いなら、有料プランか、利用を減らす作りを相談する
- **N/A になるケース**: お客さんがすでに有料プランを契約している

---

## 実機検証 5 項目（Cloudflare 版）

SKILL.md の「第 4 のレビュー段階『実機検証』」と同じ考えで、本番の URL で人が確かめる。

#### C 版 4-1. 本番 URL で主要な流れを 1 周通す
本番の URL で、お客さんの主な操作（見る・申し込む・ログインする など）を最後まで通す。データを入れる操作は**デモの人**で行う。

#### C 版 4-2. ブラウザの開発者ツールのコンソールを開く
赤いエラーが 0 件か。CSP で止まった読み込み（フォント・画像・外の窓口）が出ていないか。

#### C 版 4-3. Workers のログ（と Sentry）を見る
Claude が wrangler 設定で `observability` が有効になっているかを見る。受講生にダッシュボードで本番の Worker のログを開いてもらい、4-1 の間に赤いエラーが無いかを見てもらう（**ログの中身は Claude に貼らない**。「エラーがあった／なかった」と、あればその行の種類だけを伝えてもらう）。Sentry を入れている案件なら、わざとエラーを起こす確かめの操作をして、Sentry に知らせが届くかも見る（入れていない案件は Sentry の部分は N/A）。

#### C 版 4-4. メールが実際に届くか
メールを送るアプリなら、自分のテスト用アドレスに届くか・迷惑メールに入っていないかを見る。ログインのコードをメールで送るアプリなら、**コードが画面や URL に出ていないか**（試作のときの「画面に表示して見せる」形が本番に残っていないか）も見る。メールを送らないアプリは N/A。

#### C 版 4-5. 「環境で変わる設計」の最終目視
試し用と本番で違う設定（URL・環境の名前・自動の処理の時刻・Secrets の名前）が、本番の値になっているかを、受講生が画面と設定ファイルで見る。

PASS の条件・FAIL の対処は SKILL.md の実機検証と同じ（直したら本番の URL で 4-1〜4-5 をやり直すまでを 1 セットにする）。

---

## 最終レポート（Cloudflare 版）

SKILL.md の「最終レポート出力フォーマット」の形で出し、表だけ次に差し替える。

````markdown
| # | 項目 | 状態 | メモ |
|---|------|------|------|
| 1 | 鍵の置き場（Secrets・設定ファイルの vars・.dev.vars の .gitignore） | ✅ PASS / ❌ FAIL / ⚠️ 要確認 / ➖ N/A | |
| 2 | .env* と .dev.vars の git 履歴 | ✅ / ❌ / ⚠️ / ➖ | |
| 2-b | settings.local.json の追跡・直書き | ✅ / ❌ / ⚠️ / ➖ | |
| 3 | npm audit (Critical/High) | ✅ / ❌ / ⚠️ / ➖ | package.json が無いアプリは N/A |
| 4 | 本番のセキュリティヘッダー（画面と Worker の 2 本） | ✅ / ❌ / ⚠️ / ➖ | |
| 4-b | 公開している URL の棚卸し（workers.dev・プレビューの URL） | ✅ / ❌ / ⚠️ / ➖ | |
| 5 | D1 で本人以外のデータが見えない・書き換えられない | ✅ / ❌ / ⚠️ / ➖ | DB なしは N/A |
| 6 | 外の窓口の合言葉 | ✅ / ❌ / ⚠️ / ➖ | 外の窓口なしは N/A |
| 7 | プライバシーポリシー/利用規約 URL | ✅ / ❌ / ⚠️ / ➖ | |
| 8 | 引き渡しパッケージ（Cloudflare 版） | ✅ / ❌ / ⚠️ / ➖ | |
| 9 | 連携の棚卸し（GitHub・Google・Cloudflare のトークンとメンバー） | ✅ / ❌ / ⚠️ / ➖ | |
| 10 | 無料プランの上限（Workers・D1・外の仕組み） | ✅ / ❌ / ⚠️ / ➖ | |

### 🚨 第 4 のレビュー段階「実機検証」結果
| # | 項目 | 状態 | メモ |
|---|------|------|------|
| 4-1 | 本番 URL で主要な流れを 1 周通す | ✅ / ❌ / ⚠️ | |
| 4-2 | ブラウザのコンソールのエラー 0 件 | ✅ / ❌ / ⚠️ | |
| 4-3 | Workers のログのエラー 0 件（Sentry を入れていれば知らせが届く） | ✅ / ❌ / ⚠️ | |
| 4-4 | メールが届く・コードが画面や URL に出ていない（該当時のみ） | ✅ / ❌ / ⚠️ / ➖ | |
| 4-5 | 環境で変わる設計の最終目視 | ✅ / ❌ / ⚠️ | |
````

集計・判定・残作業・並行確認・最終案内は SKILL.md と同じ（分母は 10）。

---

## 出典（確認日 2026-11-20）

- 鍵は `vars` に書かず Secrets に置く・手元は `.dev.vars`: https://developers.cloudflare.com/workers/configuration/secrets/ ・ https://developers.cloudflare.com/workers/best-practices/workers-best-practices/
- `wrangler secret put` / `delete`: https://developers.cloudflare.com/workers/wrangler/commands/
- `_headers` は静的なファイルにだけ付く: https://developers.cloudflare.com/workers/static-assets/headers/
- `workers_dev` の既定・ダッシュボードだけで切ると戻る: https://developers.cloudflare.com/workers/configuration/routing/workers-dev/
- プレビューの URL・`preview_urls` を書かないときの既定: https://developers.cloudflare.com/workers/previews/ ・ https://developers.cloudflare.com/workers/wrangler/configuration/
- 版ごとの URL は本番の資源を使う: https://developers.cloudflare.com/workers/previews/compare-workflows/
- Workers の無料の上限・Error 1027・静的なファイルは数えない: https://developers.cloudflare.com/workers/platform/limits/ ・ https://developers.cloudflare.com/workers/platform/pricing/
- D1 の無料の上限: https://developers.cloudflare.com/d1/platform/pricing/ ・ https://developers.cloudflare.com/d1/platform/limits/
- D1 の Time Travel（無料 7 日・有料 30 日）: https://developers.cloudflare.com/d1/reference/time-travel/
- D1 の書き出し（`wrangler d1 export … --remote`）: https://developers.cloudflare.com/d1/best-practices/import-export-data/
- D1 は `prepare().bind()` で値を渡す: https://developers.cloudflare.com/d1/worker-api/prepared-statements/
- 乱数と、秘密の値の比べ方（`timingSafeEqual`）・ログ（`observability`）: https://developers.cloudflare.com/workers/best-practices/workers-best-practices/
