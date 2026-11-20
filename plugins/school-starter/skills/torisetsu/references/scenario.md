# 台本 `scenario.json` の書き方（Torisetsu）

台本は作業フォルダ（いま開いているフォルダの下の `torisetsu/`。0.2.x の `guide-studio/` を開いているときはそのフォルダ）の直下に `scenario.json` として置く。アプリごとに違うこと（入り方・撮る画面・押さないボタン・写さない部分・動画の原稿）は、すべてこの 1 枚に書く。道具（`scripts/` の 7 本。探索の `explore.mjs` は台本が無くても動く）は台本を**実行の前に検証**し、1 か所でも違っていれば 1 つも操作せずに終了コード 1 で止まる。

台本は、探索の道具（`explore.mjs`）が `work/explore/` に残した画面の事実（`summary.json` と `pages/` の `.json`）を読んでから書く（SKILL.md の STEP 1）。ボタン・リンク・入力欄の名前は、そこに出ている名前を写す。

台本を書いたら、次の 1 行で検証だけを先に行える（ブラウザは開かない）。

```
node <torisetsu>/scripts/lib.mjs validate --studio <作業フォルダの絶対パス>
```

`--scenario <ファイル>` を付けると別の台本ファイルを検証する。OK なら「台本 OK」と出て終了コード 0、NG なら「場所 キー — 理由」の行を全部出して終了コード 1。

## 1. 全体の形

| キー | 必須 | 中身 |
|---|---|---|
| `app` | 必須 | `name`（店名・アプリ名）・`baseUrl`（`https://…/` か `http://localhost…`）・`practice`（必ず `true`）・`allowConfirm`（任意。押してよい書き換えのボタンの名前。8 章）・`press`（任意。押す・押さないの 3 択 `none`・`main`・`all`。8 章）・`allowNamed`（任意。依頼文が名前をそのまま書いて押してよいと言ったボタン。8 章） |
| `viewports` | 任意 | 画面の大きさ。書かなければ既定の 3 つ（下の表） |
| `roles` | 必須 | 役（お客さん・管理者など）ごとの入り方 |
| `hide` | 任意 | 撮影・録画のどの画面でも隠す要素 |
| `forbid` | 任意 | 押さないボタン・開かないページ |
| `cuts` | 必須 | 撮る画面（1 枚 = 1 カット） |
| `video` | 任意 | 動画（1 本）。9 章 |
| `videos` | 任意 | 章ごとの動画（0.2.4。`video` と一緒には書けない）。9 章 |
| `guide` | 必須 | ガイドの題名・章立て |

すべての入れ物（オブジェクト）に、メモ用の `_note`（文字列）を書いてよい。道具は読まない。**それ以外の知らないキーは NG**。

### 練習用の宣言と、使えるアプリ

- `app.practice` が無い・`true` でない台本は NG。「練習用・デモ・自分のテスト環境です」という宣言。
- さらに `app.baseUrl` のホスト名が、スキルの `references/practice-hosts.json`（`localhost`・`127.0.0.1` だけ。書き換えない）と、作業フォルダの `practice-hosts.json` の `hosts` のどちらにも無いと NG。本物のお客さんの実データがあるアプリには使わない。
- 作業フォルダの `practice-hosts.json` は `{ "_note": "…", "hosts": ["ホスト名"] }` の形（ホスト名は英数字・`.`・`-` だけ。`https://` や `/` は書かない）。依頼主に「このURLはテスト・デモ用ですか」と聞き、「はい」と答えたホストだけを書き、`_note` にその答えと日付を書く。形が違うと道具は終了コード 1 で止まる。

## 2. `viewports`（既定）

| 名前 | 幅 | 高さ | `scale` |
|---|---|---|---|
| `mobile` | 390 | 844 | 2 |
| `desktop` | 1280 | 800 | 1 |
| `video` | 1024 | 576 | 1 |

書くときは `{ "mobile": { "width": 390, "height": 844, "scale": 2 } }` の形。既定と同じ名前を書くと上書きする。

## 3. `roles`（役ごとの入り方）

```json
"roles": {
  "customer": {
    "viewport": "mobile",
    "login": [ 手順, … ],
    "nameRead": [ 手順, … ]
  }
}
```

| キー | 必須 | 中身 |
|---|---|---|
| `viewport` | 必須 | `viewports` の名前 |
| `login` | 必須 | ログインの手順。先頭は `goto` か `hrefFrom` |
| `nameRead` | 任意 | ログインのあとに表示名を読む手順。`read` で変数 `customerName` に入れる |
| `state` | 任意 | `false` にするとログイン状態を保存しない（既定 `true`） |

- ログイン済みの状態は `state/<役>.json` に保存する。**shoot で全部のカットを撮るとき（`--only` なし）は、保存した状態と `session.json` を最初に捨てて、どの役も毎回新しくログインする**（デモのログインなら毎回別の利用者になる。同じ利用者の作ったデータが溜まって撮れなくなったり、前の回の値とずれたりしない）。保存した状態でログインを飛ばすのは `--only` で一部のカットを撮り直すときだけ。**24 時間を過ぎた状態は使わずにログインし直す**。動画（record）は、もとから毎回新しくログインして撮る（`video.fresh`）。
- **ログインする前の画面（会員登録・ログインの画面）を撮るときは、ログインしない役を 1 つ足す**。役ごとにブラウザが別なので、ほかの役がログインしていても、この役はまっさらな状態で開く。`login` は最初に開く画面の `goto` 1 つだけ、`state` は `false`、`nameRead` は書かない。カットでは入力も送信もしない（送信のボタンは `forbid.buttons` に書いておく）。

```json
"guest": { "viewport": "mobile", "state": false, "login": [ { "do": "goto", "path": "/login" } ] }
```
- 状態のファイルと `state/session.json` は秘密。公開（Netlify）するのは `output/` だけ。

## 4. 手順（step）の語彙 — これが全部

手順は `{ "do": "<動詞>", …引数 }` の形。動詞はこの 11 個だけ。

| `do` | 引数 | すること |
|---|---|---|
| `goto` | `path`（`/` で始まる） | `baseUrl` から見たそのページを開く |
| `click` | `target` | 対象を 1 つ押す |
| `clickFirst` | `target`・`enabled`・`nameMatches`・`nameGte`・`retryOnText`・`var` | 条件に合う最初の要素を押す（下の説明） |
| `fill` | `target`・`value` | 入力欄に文字を入れる |
| `waitText` | `text` | その文字が画面に出るまで待つ |
| `waitFor` | `target` か `path`（どちらか一方） | 対象が出るまで／URL がその `path` で始まるまで待つ |
| `scrollTo` | `target` | 対象を**画面の上に寄せて**スクロールする（0.3.1。見出しへ移ると、その節が画面の上から写る。上に固定の帯（ヘッダーなど）があれば、その下に出す。ページの一番下でそれ以上進めないときは、進める所まで）。動画（`video.steps`）では、スクロールのあとカーソルが対象へ動く（押さないので枠と波紋は出ない） |
| `point` | `target` | 対象を**指すだけ**（0.2.4。押さない）。見える位置まで出し（はみ出している・隠れているときは画面の縦の中央へ）、動画ではカーソルが対象へ動いて赤い枠が約 2 秒出る（波紋は出ない。0.3.4: 枠を出してから約 1.4 秒は次の手順へ進まない。0.3.5: そのために伸ばすときは、操作のあとの見せ時間を足さない。1 秒の point は約 2.2 秒になる。0.3.5: 対象が本当に見えているか（高さや幅の決まった枠の中で切れていない・上や下に固定された帯に隠れていない）を確かめ、見えていなければ中のスクロールの枠を動かす・帯の分ずらす。それでも見えなければ枠を出さず `注意: <手順>: <対象>が見えないので、赤い枠を出しませんでした（…）` を出して先へ進む）。押さないボタン（`forbid.buttons`）を指してもよく、見るだけのページ（`forbid.viewOnly`）でも使える。押さないボタンの「ここを押すと…」を動画で見せるときに使う |
| `read` | `target`・`var`・`pattern`（任意）・`format`（任意） | 対象の文字を変数に入れる |
| `hrefFrom` | `role`・`path`・`target` | 別の役の画面でリンクの href を取り、この役で開く。**`login` の中でだけ使える** |
| `sleep` | `sec` | 何もせず待つ。**`video.steps` の中でだけ使える**（下の 7 章） |

### `clickFirst` の条件

| 引数 | 中身 |
|---|---|
| `target` | 候補の集まり（例 `{ "role": "button" }`） |
| `enabled` | `true` なら押せない（disabled）ものを除く |
| `nameMatches` | 名前（`aria-label` か画面の文字）がこの正規表現に合うものだけ |
| `nameGte` | 名前の数字がこの値以上のものだけ（例 `"{{today+2:D}}"`） |
| `retryOnText` | 押したあと、同じ手順の並びのどこかでこの文字が出たら、並びを最初からやり直し、**次の候補**を押す。やり直しは 2 回まで |
| `var` | 任意。押した要素の名前（例 `16`・`10:00`）を変数に入れる。あとの `marks` で `{ "role": "button", "name": "{{var.pickedDay}}" }` のように使う |

### `read` の取り出し

| 引数 | 中身 |
|---|---|
| `var` | 入れる変数の名前（英数字。例 `customerName` `reservationDate` `reservationCode`） |
| `pattern` | 任意。対象の文字からこの正規表現の**最初のかっこ**の中を取り出す（例 `"予約番号\\s*[:：]?\\s*([A-Z0-9-]+)"`） |
| `format` | 任意。`"ymd"` なら「10月16日」「10/16」を `YYYY-MM-DD` にする（年は今日から見て次に来るその日） |

読んだ変数は `state/session.json` に保存され、あとの手順の `{{var.名前}}` で使える。

## 5. 対象（target）の書き方

| 形 | 例 | 探し方 |
|---|---|---|
| 役割と名前 | `{ "role": "button", "name": "予約する" }` | `getByRole`（既定はこれを使う） |
| 文字 | `{ "text": "予約は完了しています" }` | `getByText` |
| 入力欄の薄い文字 | `{ "placeholder": "氏名・電話番号で検索" }` | `getByPlaceholder` |
| 入力欄のラベル | `{ "label": "メールアドレス" }` | `getByLabel` |
| CSS（補助） | `{ "css": "body" }` | `locator`（下の決まりのとおり、材料に書かれた場所か `body` だけ） |

- 名前と文字は**既定で完全一致**（前後の空白は無視）。部分一致にしたいときだけ `"exact": false` を書く。
- **画面に見えている 1 件**だけを相手にする。0 件・2 件以上なら止まる（終了コード 3）。先頭の 1 件でよいときは `"first": true`。ただし枠（`marks`）は押さないので、2 件以上見えていても止めず、見えている最初の 1 つに枠を付けて「注意:」を 1 行出す（0.2.3）。枠の対象が 0 件のときも止めず、その枠を外して撮る（0.3.1。8 章）。
- **探索で `count` が 2 以上の名前は `first` を付ける**（0.2.3）: 探索の `links`・`buttons` に `"count": 2` のように出ている名前は、同じ名前が画面に 2 つ以上見えている（例 本文の「予約する」と、画面の下に固定した「予約する」）。その名前を `click` の対象にするときは `"first": true` を付ける（先頭のものでなく別のものを押すなら `hasText` で絞る）。付けないと shoot・record が「2 件あり、どれか決められません」で止まり、`lib.mjs validate` が「注意:」の行を出す。
- 同じ形の要素がいくつも並ぶとき（一覧の項目など）は、`"hasText"` で**中に含む文字**で絞る（部分一致・差し込みも使える）。例 `{ "role": "listitem", "hasText": "{{var.reservationCode}}" }` は、いま読んだ予約番号を含む項目。並び順が変わっても（前に作った予約が先に並んでも）外れないので、「いま作ったもの」を指すときは `first` より `hasText` を使う。
- `role` は `button` `link` `textbox` `heading` `row` `cell` `tab` `checkbox` `radio` `combobox` `option` `listitem` `img` `dialog` `region` `navigation` `main`、ほかに `switch` `listbox` `menuitem` `menu` `tablist` `searchbox` `spinbutton` `slider` `treeitem` `table` `list` `grid` など ARIA の役割（`lib.mjs` の `ROLES_ARIA`）。`name` は省略できる（`clickFirst` の候補など）。
- **探索の `controls`（ボタンではない操作）に出た名前は、その `role` で書く**（0.3.0）。見た目はボタンでも、`combobox`（月や人を選ぶ欄）・`switch`・`tab`・`checkbox` などは `getByRole("button")` では見つからない。例 探索に `{ "role": "combobox", "name": "表示する月" }` と出たら `{ "role": "combobox", "name": "表示する月" }`。`button` で書くと `lib.mjs validate` が「注意:」を出す
- **選択欄の枠は、探索の controls に出た名前で書く（選んでいる値で書かない）**（0.3.1。`combobox`・`listbox` など。`name` で書き、`value` で書かない）。選択欄の名前は、そのそばのラベル（`<label>`・`aria-label`）の文字で、中に見えている選んでいる値は名前にならない（Playwright の `getByRole` と同じ）。探索は選んでいる値を `value` に分けて出す。`name` が空（`「（名前なし）」`）の選択欄は `{ "role": "combobox", "hasText": "<value の文字>" }` で指す

### 画面の作りが分からないときの決まり

- **画面の作り（HTML のタグ・CSS のクラス・表か一覧か）は推測で書かない。** 依頼文の材料に画面の事実（ボタンの名前・行の形・読む場所など）が書いてあれば、そのとおりに書く。材料に無いことは、推測の CSS より、**役割（`role`）と画面に見えている文字（`name`・`text`・`label`・`placeholder`）**で探す
- **`<main>` が無いアプリがある**（お客さんの画面には無く、管理画面にだけある、など）。`read` で文字を読むときは、材料に場所の指定が無ければ `{ "css": "body" }` を読み、`pattern` で要る部分だけ取り出す。`main` で始まる CSS を前提にしない
- CSS は、材料に書いてある場所（例「内容の欄は dl」）か、`body` だけに使う。`main dl`・`[data-slot=card]`・`*:has(…)` のような組み立ては書かない
- 表に見える一覧でも、行が `row` とは限らない（行全体が 1 つのリンク `link` のこともある）。材料に書かれた形に従う

## 6. 文字の差し込み

| 書き方 | 入るもの |
|---|---|
| `{{var.customerName}}` | `read` で保存した変数（そのまま差すだけ） |
| `{{today:YMD}}` | 今日（日本時間）の `YYYY-MM-DD` |
| `{{today+N:D}}` | 今日から N 日後の「日」の数字（例 `16`） |
| `{{today+N:YMD}}` | 今日から N 日後の `YYYY-MM-DD` |

- **変数の日付計算（`{{var.reservationDate+1:D}}`）は無い**（v0.1）。別の日にしたいときは `today+N` の N を変える。
- **`today+N` が来月にまたがる日は選べない**（v0.1。カレンダーの月送りが要るため止まる）。
- 差し込めるのは `path` `value` `text` `name` `hasText` `nameGte` `retryOnText` `label`（marks）`caption` と `guide` の文字。

## 7. `hide`（写さない要素）と `forbid`（押さない・開かない）

```json
"hide": [ { "hrefStartsWith": "/staff/pair" }, { "css": ".debug-panel" } ],
"forbid": { "buttons": ["新規会員登録", "キャンセル"], "paths": ["/signup"], "viewOnly": ["/admin/settings"] }
```

- **書かなくても隠すもの（0.3.1・どのアプリでも）**: ログインの合鍵になりうるリンク。`/auth/` の下のリンク（ログイン・会員登録・パスワードを忘れたときの画面へのリンク＝`/auth/login`・`/auth/sign-up`・`/auth/forgot…` などは除く）と、URL に `token=`・`access_token`・`magic` が入ったリンク。撮影と録画の画面で隠す（探索では隠さないので、`links` に名前は出る。`hrefFrom` は隠れていても読める）。ほかの合鍵（`/staff/pair` のような形）は台本の `hide` に書く
- ユーザーの名前・メールアドレスが並ぶ一覧は、デモのデータなら写してよい（既定）。依頼文で「写さない」「隠して」と言われたときだけ、`hide` に書ける場所があれば隠し、無ければその画面をカットにしない

- `hide` は **CSS か `hrefStartsWith`（`a[href^="…"]` になる）だけ**。`role` や `text` は書けない（ページが出る前に CSS で隠すため）。
- `forbid.buttons` は「空白と括弧を無視した部分一致」。「保存する」を書けば「保存する（デモ）」も止まる。台本の `click` が当たっていれば検証で NG、実行中に当たれば押す前に止まる（終了コード 3）。リンク（台本の `role` が `link`・実行時は実 DOM で `a[href]` の中。押すと画面を移るだけ）には当てない（0.3.4。「承認」を書いても、メニューのリンク「承認管理」は押せる）。リンクの行き先が `forbid.paths` に当たれば押す前に止まる。ただし、名前に壊す語（ログアウト・サインアウト・退会・解約・削除・logout・log out・sign out・delete・unsubscribe など。探索が辿らないリンクと同じ一覧 `LINK_FORBID_NAME_WORDS`）が入ったリンクは、`forbid.buttons` に書いていなくても、検証でも実行中でも止まる。
- **`forbid.buttons` に必ず入れるもの**: `"キャンセル"`（画面に見えていなくても書く）・`"削除"`・`"ログアウト"`・送信のボタンの名前（例 `"登録する"`）。ほかに、押さずに説明するボタンの名前。ログアウト・削除がリンク（`a[href]`）のアプリでは、その行き先の path を `forbid.paths` にも書く（0.3.4。リンクには `forbid.buttons` を当てないため）。**`app.allowConfirm` に書いたボタンは書かない**（書くと検証で NG。部分一致なので、そのボタンの名前の一部になる語も書かない）。
- `forbid.buttons` に書かなくても、データを書き換える語（確定・予約する・申込・購入・送信・登録・保存・追加・更新・変更・作成・削除・申請・打刻・出勤・退勤・承認・却下・提出・キャンセル・save・add・delete・submit・apply・approve など。英語は語の切れ目で見る）の入ったボタンは、`app.allowConfirm` に無ければ押さない（8 章）。
- `forbid.paths` は URL のパスの前方一致。`goto` で NG、画面が移ってそこへ来ても止まる。
- `forbid.viewOnly` は「**開いて撮るだけ**で、押す・入れるをしないページ」（URL のパスの前方一致）。設定の画面・詳細の画面など、開くのはよいが押すとデータが変わるページに書く。**探索の結果から決める**（0.3.1）: その画面の `fields` に入力欄があり、`buttons` に保存・更新などの書き換えのボタンがあれば、見るだけのカットのその path を入れる（探索の `/admin/customers/:id` は `/admin/customers/` と、`:id` の前までを書く）。見本の値を `fill` で入れて撮る画面は入れない（入れると `fill` が止まる）。`lib.mjs validate` は、探索の結果がそういう画面で、押す・入れる手順の無いカットが viewOnly に入っていなければ「注意:」を出す（0.3.3: そのページでほかのカットや動画が `click`・`clickFirst`・`fill`（一覧の行・リンク・タブなど）をするときは勧めない。足すとそのカット・動画が止まるため。書き換えのボタンは `app.allowConfirm` の門がもともと止める）。そのページで `click` `clickFirst` `fill` をしようとすると、押す前に止まる（終了コード 3）。台本の中で `goto`・`waitFor`（path）のあとに押す手順があれば、検証で NG。そのページへは、前のページのリンクを押して入るか `goto` で開き、枠を付けて撮るだけにする（`scrollTo` は使える）

## 8. `cuts`（撮る画面）

```json
{ "slug": "01-list", "role": "customer", "title": "一覧の画面",
  "steps": [ { "do": "goto", "path": "/items" } ],
  "marks": [ { "n": 1, "target": { … }, "label": "…" }, { "n": 2, "target": { … }, "label": "…" } ],
  "caption": "…" }
```

| キー | 必須 | 中身 |
|---|---|---|
| `slug` | 必須 | 英小文字・数字・`-`。画像の名前 `output/<slug>.png` になる。重複不可 |
| `role` | 必須 | `roles` の名前 |
| `title` | 必須 | 画面の名前（画像の alt と見出し） |
| `steps` | 必須 | **先頭は `goto`**。前のカットに頼らない（1 枚ずつ撮り直せるように） |
| `marks` | 任意 | 枠。1 つなら `n` を書かない（番号なし）。2 つ以上なら全部に `n` を 1 から順に書く |
| `caption` | 任意 | 画像の下の短い説明 |

`marks` の 1 つ: `{ "n": 1, "target": 対象, "label": "その場所でできること（1〜2 文）" }`。

- **メニューは一通り入れる**（0.3.6。既定）: 探索の `summary.json` の `menus`（`[{ name, path, opened }]`。その役のナビゲーションのリンク）を、役ごとに全部カットにする。説明の順に並べたあと、説明に無かったメニューは、その役の章の後ろに「そのほかのメニュー」として 1 画面 1 カット（`goto` でそのメニューの path を開く・枠は 1〜2 個・`caption` 1 文）で足す。**1 役のカットは 15 枚まで**（`CONST.maxCutsPerRole`。超えると `lib.mjs validate` が NG）。入らない分と、`forbid.paths`・`forbid.buttons` に当たるメニューは入れず、報告の「入れなかったメニュー」に名前を書く。ログアウト・退会など壊す語のリンクと、フッターの中だけのリンク（利用規約・プライバシーポリシーなど）は、探索が `menus` に入れない。依頼文に「〇〇だけ」「ざっとでいい」など範囲が書かれていれば、その範囲だけにする
- `lib.mjs validate` は、探索のフォルダ（`work/explore/<役>/`）の名前が台本の役と同じとき、どのカットの `goto` の画面にも無いメニュー（ほかの役のカットにある画面は入っているとみなす）を「注意: cuts（役 <役>）: 役 <役> の探索のメニュー N 件のうち M 件がガイドにありません（…）」の 1 行で出す（NG ではない。15 枚に入らない分は「入れなかったメニュー」に書くよう添える）。探索で開いていないメニュー（`opened: false`。ページ数の上限で打ち切ったとき）は、`--start` とその path で探索してからカットにする

- `marks` の対象は押さないので、`forbid.buttons` のボタン（キャンセル・削除など）にも枠を付けてよい。説明文の「キャンセルもできます」は、この枠と `label` で説明する（押すカットにしない）
- `marks` の対象は、撮る前に画面に出るまで待つ。**出なければ、その枠だけ外して撮る**（0.3.1。止めない）: shoot が `注意: <slug> の枠 N（<対象>）が見つからないので外しました（…）` を出し、最後に `外した枠: …` の 1 行をまとめる。外した枠は画像に描かず、build はその枠の説明（`label`）もガイドに載せない（番号は台本のまま。残った枠が 1 つなら番号の丸を付けない）。**見えていない枠も外して撮る**（0.3.5）: 撮る前の最後の位置で、枠の対象が本当に見えているか（高さや幅の決まった枠（overflow）の中で切れていない・上や下に固定された帯（ヘッダーなど）に隠れていない）を確かめる。切れていれば中のスクロールの枠を動かし、帯に隠れていれば全部の枠が帯のあいだに入る位置へずらす。それでも見えなければ `注意: <slug> の枠 N（<対象>）が見えないので外しました（…）` を出し、外した枠に数える（見つからない枠と同じ扱い）。押す手順（`click` など）・`waitFor`・`waitText` の対象が出ないときは、今までどおり終了コード 3。`lib.mjs validate` は、カットの画面（最後の `goto` の画面）の探索の `links`・`buttons`・`controls` に無い名前を、枠か最初の押す手順で指していると「注意:」を出す（今いる画面のメニューの項目は、リンクではなく文字になっていることが多い）。押して画面が変わるカットでは、押した先にだけ出るものに枠を付けるか、`waitFor` で待つ。どちらも無いと、`lib.mjs validate` が「注意:」の行を出す（NG ではない）
- `marks` の対象が 2 件以上見えているときは、止めずに見えている最初の 1 つ（ページの並び＝HTML の順で先のもの。下に固定したボタンは、ふつう本文より後ろ）に枠を付け、shoot が `注意: <slug>: 枠 N（…）の … が 2 件見えているので、見えている最初の 1 つに枠を付けました…` を出す（0.2.3。終了コードは 0）。枠を別のものに付けたいときだけ、対象を `hasText` などで絞る
- shoot が `注意: <slug>: 枠 N が 1 画面に入りきりません` を出したら、その枠は画像の外にはみ出している。その枠を `marks` から外すか、その枠の対象だけのカットに分けて（`slug` を新しくし、`guide.chapters` にも足す）、検証してから撮り直す

### 押して次の段に進む画面（ボタンで進む・URL が同じままのことがある）

リンクを辿る探索には出ない。**探索の `--press` で押した先を見てから書く**（SKILL の「探索の打ち方と読み方」）。押した先の事実は、`work/explore/<役>-press-<path>/summary.json` の `press.stages`（押した順に `headings`・`buttons`・`fields`）にある。

- 押したあとは、**押した先にだけ出る**見出しかボタン（`press.stages` のその段にあって、前の段に無い名前）を `{ "do": "waitFor", "target": { "role": "heading", "name": "…" } }` で待つ。押す前の画面にもある名前では待てない（すぐ通ってしまう）
- `--press` で押せなかった（`pressed: false`）・その画面が出なかったときは、そのカットを作らず「見つからなかったもの」に入れる
- 選択肢（日付・コース・時間など）は名前を決め打ちしない（`clickFirst` で条件に合う最初のものを押す）。カレンダーの日の選び方の例は `patterns.md` の 1 章

### 押してよいボタン（`app.allowConfirm`・0.3.0）

既定では、データを書き換えるボタンは 1 つも押さない（7 章の語の入ったボタン。押さずに枠と `label` で「ここを押すと…できます」と説明する）。押すかどうかは、最初の質問の**押す・押さないの 3 択**（依頼文に書いてあれば聞かない）の答えで `app.press` に書く（0.3.1）。

| `app.press` | 答え | 押すもの |
|---|---|---|
| `"none"` | 押さない（枠と説明だけ） | 書き換えのボタンは 1 つも押さない（`allowConfirm` は `[]`） |
| `"main"`（書かなければこれ） | テスト用のデータを作る（中心の流れだけ。画像と動画で 1 件ずつ） | 中心の流れの最後のボタン 1 つを `allowConfirm` に書いて押す。押すカットは 1 つ・押す動画は 1 本（作るデータは最大 2 件） |
| `"all"` | テスト環境なので保存・追加などの操作も押して、切り替わった画面まで見せる | 押すボタンを全部 `allowConfirm` に書く（数の上限なし）。押すカットはいくつでもよい |

```json
"app": { "name": "…", "baseUrl": "https://…/", "practice": true, "press": "main", "allowConfirm": ["<確定のボタンの名前>"] }
```

- 名前は探索の `buttons`（`--press` の段の `buttons`）を 1 文字も変えずに写す。**完全一致**で押す（その手順に `"exact": false` を書くと検証で NG）。`press` が `all` でなければ 3 つまで（`allowNamed` と合わせて数える）
- 購入・決済・支払・注文・退会・解約・削除・purchase・pay・checkout・buy・order・delete の入った名前は、`press` が `all` でも `allowConfirm` に書けない。**依頼文がそのボタンの名前をそのまま書いて押してよいと言ったときだけ**、その名前を `app.allowNamed` に書く（`allowConfirm` と同じく押してよいボタンになる）。`forbid.buttons` と重なる名前はどちらにも書けない
- `press` が `main` のとき、**押すカットは台本に 1 つだけ**（2 つ以上は検証で NG）。動画で押すのも 1 本まで（2 本以上は「注意:」）。その 1 本では確定まで押し、完了の画面と確かめの画面（履歴など）まで見せる（0.3.1。旧=動画では `point`）。作るデータは撮影の 1 件と動画の 1 件の最大 2 件。`all` なら押すカット・押す動画の数は問わない（押すたびにデータができる）
- 確定の前の段（日付・時間など）は、そのカットの中で選び直す（前のカットに頼らない）。探索の `--press` は書き換えのボタンを押さないので、名前は前の段まで `--press` で進めて写す
- ログインの手順（`roles.<役>.login`）とログインのボタン（名前に「ログイン」「login」「sign in」が入る・`login` の中で押すボタン）は、`allowConfirm` に書かなくても押せる
- **道具が守ること**: ① `role: button` で書き換えの語が入り `allowConfirm` に無い押す手順は検証で NG（`text`・`label` などで書いた手順は「注意:」。実行のときに画面でボタンなら押す前に止まる。画面でリンク（`a[href]`）・タブ・選ぶだけの部品なら押す）。② shoot・record は、宣言の無いボタンを押したあとに書き込み（GET 以外の要求）が出たら、そこで止まる（終了コード 3）。③ 書き込みのあとに `retryOnText` の言葉が出ても、やり直さずに止まる
- **押したあとは道具が待つ**（0.2.2）: 書き込みの返事が返り、画面が移り終わる（出ている要求が 0・画面が 0.5 秒変わらない）まで待ってから次の手順へ進む（上限 10 秒）。だからすぐあとに `goto` を書いてよい。shoot は `確定を押しました: <slug> の「<ボタンの名前>」（アプリが受け付けました。データが 1 件できています）` の行を出す
- 押したあとの待ち（上から順に選ぶ）: 1. 完了の画面にだけ出る見出しか言葉（押す前の段の ARIA に無いもの）を `waitFor`・`waitText` で待つ。2. それが無ければ、できたデータが並ぶ一覧の画面を `goto` で開き、そこにだけ出るボタンか項目を `waitFor` で待って枠を付ける（例は `patterns.md` の 3 章）。`goto` のすぐあとの `waitFor`・`waitText` は、見つからないまま 15 秒（待ちの上限の 1/3 が短ければそちら）たつと、道具がその画面を 1 回だけ開き直して（GET）待ち直す
- `--only` でそのカットを撮り直さない（同じ利用者で入るので 2 件目ができる）。撮り直すときは `shoot.mjs` を `--only` なしで打つ

### 送信しない入力のフォーム

入力欄に見本の値を `fill` で入れて撮り、**送信しない**（送信のボタンの名前を `forbid.buttons` に書く）。そのページは `forbid.viewOnly` に**入れない**（入れると `fill` が止まる）。入力欄は、探索の `fields`（`label`・`placeholder`・`type`）のとおりに `{ "label": "…" }` か `{ "placeholder": "…" }` で指す。本名・本物のメールアドレス・電話番号は入れない。見本の値の表は `patterns.md` の 2 章。

## 9. `video`（動画 1 本）と `videos`（章ごとの動画）

**どちらを書くか（0.2.4 の既定）**: 依頼文で「動画を作って」と言われ、ガイドの章（`guide.chapters`）が 2 つ以上あるときは、**章ごとに 1 本ずつ**の `videos` を書く（お客さんの章にお客さんの流れ、管理者の章に管理画面の流れ）。章が 1 つのとき・依頼文に「1 本にまとめて」とあるときは、今までどおり `video`（1 本）を書く。動画を作らない章（画面の外の説明だけの章など）には書かなくてよい。


```json
"video": {
  "slug": "flow", "role": "customer", "fresh": true, "maxSec": 45,
  "voice": { "character": "ずんだもん", "style": "ノーマル" },
  "steps": [
    { "say": "1 文目", "do": "goto", "path": "<章の 1 枚目のカットの最初の goto と同じ path>" },
    { "sleep": 1.2, "do": "click", "target": { … } },
    { "say": "2 文目" }
  ]
}
```

| キー | 必須 | 中身 |
|---|---|---|
| `slug` | 必須 | `output/<slug>.mp4` の名前 |
| `role` | 必須 | `roles` の名前 |
| `fresh` | 任意 | `true`（既定）なら保存したログイン状態を使わず、ログインも動画の手順の中で撮る |
| `voice` | 必須 | `character`（キャラ名）と `style`（スタイル名）。声のアプリの一覧の表示どおりに書く。`engine` は任意で `"voicevox"`（既定）か `"aivisspeech"` |
| `viewport` | 任意 | 既定 `video` |
| `maxSec` | 任意 | 本編（録画と声）の長さの上限（既定 45 秒）。冒頭のタイトルの画面（2.5 秒）と合わせて **1 本 150 秒まで**（0.3.6。旧=120 秒まで） |
| `titleCard` | 任意 | `false` で冒頭のタイトルの画面を出さない（0.3.6。書かなければ出す） |
| `steps` | 必須 | 1 つ以上。**先頭は `goto` を含む** |

- **冒頭のタイトルの画面**（0.3.6）: mux が動画の頭に、白い画面に題名を大きく（章ごとの動画は `title`、1 本の `video` は `guide.title`）・その下に小さくガイドの名前（1 本の `video` はアプリの名前）を出した約 2.5 秒の画面を足す（最後の 0.4 秒で文字が消える）。声と操作はそのあとから始まる（タイトルの間は無音。record の「声の無い間」には入らない）。文字は Playwright でシステムの日本語フォントで描いた画像（ffmpeg の drawtext は使わない）。poster は今までどおり本編の 1 コマ。長さの上限（1 本 150 秒・合計 300 秒）と mp4 の大きさにはタイトルの分も入る。要らないと言われたときだけ `"titleCard": false`
- **動画もその役のメニューを一通り巡る**（0.3.6。既定）: 主要な流れは今までどおり操作して見せ、そのほかのメニューは、メニューのリンクを `click` で開いて 1 文で説明する（1 つのメニューに `say` の手順 1 つ。押して開いた画面の見出しを `point` で指してもよい）。原稿は主要な流れ 5 文まで＋そのほかのメニュー 1 つにつき 1 文。依頼文に範囲が書かれていれば、その範囲だけ

動画の手順 1 つ = **`say`（原稿 1 文）か `sleep`（秒）のどちらか 1 つ** ＋ 任意で操作 1 つ（`do` と引数）。

| キー（手順 1 つ） | 必須 | 中身 |
|---|---|---|
| `say` | `sleep` と一方 | 原稿 1 文（字幕・原稿の照合に使う） |
| `sleep` | `say` と一方 | 何も話さずに見せる秒（0 より大きく 30 以下） |
| `sayReading` | 任意 | 読み上げ用の別表記（声のアプリにはこちらを送る。原稿の照合は `say` で行う）。空でない `say` がある手順にだけ書ける |
| `do` と引数 | 任意 | 操作 1 つ（4 章の語彙） |

よく読み違える語は narrate が自動で直し、直したことを 1 行出す。それでも直らない語は `sayReading` に書く。

- `say` も `sleep` も無い手順は NG。両方ある手順も NG。
- 手順の長さ: `say` の手順は「その文の声の長さ＋0.6 秒（0.1 秒単位で切り上げ）」、`sleep` の手順は `sleep` の秒。操作はその手順の始めに行い、残りの時間はそのまま見せる。
- この長さは**最低の長さ**。操作がはみ出したら、record がその手順を「操作にかかった時間＋0.4 秒」（0.1 秒単位で切り上げ）まで伸ばして続け、伸ばした秒を 1 行出す。声はその手順の始めに合ったままで、mux が伸ばした秒の無音を声の後ろに足す（後ろの手順の声もずれない）。止めるのは、伸ばした結果が `maxSec` を超えるときだけ。
- 操作にかかる時間の目安: 押す操作（`click`・`clickFirst`・`fill`）は、**押す前の見せ方（カーソルの移動と赤い枠・白い波紋）に約 0.8 秒**かかる。**画面が切り替わる操作**（ログインのボタン・次の画面へ進むボタン・予約の確定など）は、それに**切り替わりの待ち**（アプリの返事。1〜3 秒かかることがある）が足される。押しても画面が変わらない操作（日・コース・時間などの選択肢を押す）は、押したあとの待ちを入れて 1.1〜1.3 秒くらい。押したあとは、道具がアプリの返事（書き込みの応答）と、出ている要求が終わって画面が 0.25 秒変わらなくなるまでを待ち、その時間も操作の時間に入る（撮影より短い待ち方。予約の確定のように返事が 1〜2 秒かかるボタンは、その分を手順の秒に見込む）。
- 動画で書き換えのボタンを押してよいのは、`app.allowConfirm`・`app.allowNamed`（8 章）に書いたボタンだけ（`app.press` が `main` なら 1 本だけで、確定のあと完了の画面と確かめの画面まで見せる。`all` なら何本でも）。録画は動画の手順の中でデモのログインをするので、押すと**撮影とは別の新しい利用者で 1 件**できる。押すと record も `確定を押しました: video.steps[N] の「…」（…）` の行を出す。書き込みのあとに `retryOnText` の言葉が出ても録り直さずに終了コード 3 で止める（録り直すと、もう 1 件できるため）。宣言の無いボタンを押して書き込みが出たときも止める。録画では、`goto` のすぐあとの待ちの開き直し（8 章）はしない（動画の途中で画面が消えるため）
- **声も無く画面も動かない間（無音の止まり）を 2 秒より短くする目安**（0.2.3）: 予行では `sleep 3`・`sleep 2` を並べた 36 秒の動画で、4〜6 秒の無音の止まりが 4 回出た（ログインの画面のまま約 6 秒など）。`sleep` の手順は、その秒のあいだずっと無音で、操作（カーソルが動いて押す。約 1 秒）が終わった残りは画面も止まる。録画の道具は、声の手順を声の長さより短くしない・操作がはみ出した手順だけ伸ばす、の 2 つだけをするので、止まりの長さは台本の `sleep` の秒で決まる
  0. **最初の手順は 0.3 秒の無言の `goto`**（`{ "sleep": 0.3, "do": "goto", "path": "<章の 1 枚目のカットの最初の goto と同じ path>" }`）にして、**1 文目の声にログインへ進む操作を載せる**（0.2.4。章がログインの画面から始まるならログインのボタン、ログインの前のトップから始まるならログインの画面へのリンク。0.3.2）。ログインはアプリの返事で 4〜5 秒かかるので、1 文目を話しているあいだに済ませる。1 文目を `goto` に載せると、ログインが 2 文目の後ろにはみ出して 4 秒ほど無音になる（0.2.4 の予行で実測 4.4 秒 → 並べ替えて 1.3 秒）
  1. **画面が切り替わる操作（ログイン・次へ・確定など）は、なるべく声の手順に載せる**（`say` と `do: "click"` を同じ手順に書く）。**アプリの返事を待つ操作（ログイン・予約の確定・送信）は `sleep` の手順に置かない**（声が終わってから押すと、カーソルの動きと返事の待ちの 2〜3 秒がそのまま無音になる。0.2.4 の予行で 4.0 秒）。その文を話しているあいだにカーソルが動いて押し、次の画面が出る。載せる文は、その操作か、押した先の画面を話す文（例「ログインすると、カレンダーが表示されます。」の手順で、デモのログインのボタンを押す）
  2. **`sleep` の手順は 1.0 秒**にする（0.2.4。旧 1.2 秒）。押す操作はどれも、カーソルの移動と押したあとの待ちで 1.3〜1.7 秒かかり、足りない分は道具が伸ばす。`sleep` の秒は「最低の長さ」なので、長く書いた分だけ止まりが増える。**2 秒以上の `sleep` は書かない**
  3. **声と声のあいだの `sleep` の手順は 1 つまで**（0.2.4。旧 2 つまで）。そのあいだの無音は、前の声の後ろの約 0.6 秒＋その操作の 1.3〜1.7 秒で、約 2〜2.5 秒になる。0.2.3 の予行（`sleep 1.2` を 2 つ続けた所）では、声の無い間が最長 4.5 秒になった。押す操作が文より多いときは、操作を声の手順に載せる（文を話しているあいだに押す）。載せきれないときは、その操作を説明する文を 1 つ足す（依頼文の原稿があるときは文を足さずに、前後の文の手順へ載せ替える）
  4. 押した先を待つためだけの手順（`sleep`＋`waitFor`）は足さない。押したあとは道具が画面が落ち着くまで待ち、次の手順の対象も出るまで待ってから押す
  5. 原稿を自分で書くとき（依頼文に原稿が無いとき）は、画面が切り替わる操作 1 つに文を 1 つ当てる。依頼文の原稿は変えない（手順の並べ方だけで合わせる）
  6. **声の無い手順を 2 つ続けない**（0.3.5→0.3.6）。`point` の赤い枠は 1 つずつ 1 秒以上見せ、押す・開く操作もカーソルの動きと待ちで 1〜2 秒かかるので、声の無い手順が 2 つ続くと声の無い間が 3 秒を超える（0.3.4 の予行: 声の無い point が 2 つで 5.9 秒・0.3.5 の予行: 声の無い goto → 声の無い point で 3.9 秒）。続く手順の説明を 1 つの `say` にまとめるか、片方に `say` を付ける。`lib.mjs validate` は、声の無い手順（say の無い goto・click・point・sleep など）が 2 つ以上続くと「注意:」を出す（NG ではない。最初の無言の `goto` と、待つだけの `waitFor`・`waitText` は数えない。0.3.5 は point が続くときだけ見ていた）
  7. record は録り終えたあと「声の無い間: 最長 N 秒（…の声のあと）」の 1 行を出し、3 秒を超えた所があれば「注意:」の行を出す（`timing.json` の `silentGaps`）。注意が出たら、報告にその行を写す（録り直さない）
- 並べ方の例（お客さんの動画の 5 文）は `patterns.md` の 5 章
- 録画の最後に、record が「録画の結果」の 1 行を出す（最後の画面に出ている日付・会員名・`clickFirst` の `var` に入った候補の名前）。報告に要る日付はこの行から写す（`timing.json` を開かない）。
- `do: "sleep"`（`sec`）は「操作の代わりに待つ」書き方で、`sleep` 属性の手順と同じ意味になる。

### `videos`（章ごとの動画・0.2.4）

```json
"videos": [
  { "id": "customer", "chapter": 1, "title": "お客さんの使い方の流れ", "role": "customer", "maxSec": 45,
    "voice": { "character": "ずんだもん", "style": "ノーマル" },
    "steps": [ { "say": "1 文目", "do": "goto", "path": "<章 1 の 1 枚目のカットと同じ path>" }, … ] },
  { "id": "admin", "chapter": 2, "title": "管理画面の見方", "role": "admin", "maxSec": 40,
    "voice": { "character": "ずんだもん", "style": "ノーマル" },
    "steps": [ { "say": "1 文目", "do": "goto", "path": "<章 2 の 1 枚目のカットと同じ path>" }, … ] }
]
```

| キー（1 本ごと） | 必須 | 中身 |
|---|---|---|
| `id` | 必須 | 英小文字・数字・`-`。`output/<id>.mp4` の名前。同じ `id` は 2 つ書けない（`slug` は書かない） |
| `chapter` | 必須 | 埋め込む章の番号（`guide.chapters` の 1 から数えた何番目か）。**1 つの章に動画は 1 本** |
| `title` | 必須 | 動画の題名（ガイドの動画の下に「<title>の動画（音声つき・約 N 秒）」と出る） |
| `role`・`fresh`・`voice`・`viewport`・`maxSec`・`steps` | — | `video` と同じ（上の表）。`maxSec`（省略は 45 秒で数える）と冒頭のタイトルの画面（1 本 2.5 秒）の合計は **300 秒まで**（0.3.6。旧=`maxSec` の合計 90 秒まで）。`titleCard` も書ける |

- **動画ごとに新しいログインで録る**。`steps` の中で（章がログインの前の画面から始まるなら、その画面を見せたあとで）、その役のデモのログインを手順として書く（お客さんの動画はお客さんのデモ、管理画面の動画は管理者のデモのログインのボタン）。録画は保存したログイン状態を使わない
- **動画はその章の 1 枚目の画面から始める**（0.3.0→0.3.2）。動画の最初の `goto` は、その章の 1 枚目のカットの最初の `goto` と同じ path にする。ログインの要る役でも、章がログインの前の画面（トップなど）から始まるなら、その画面から始めて、ログインの画面へ移る操作とデモのログインのボタンも動画の手順に入れる（録画は新しいブラウザで、ログインしていない状態から始まる）。役の `login` の最初の画面から始めてよいのは、章の 1 枚目がログインの後に着く画面（`login` の最後の `waitFor` の path）のときだけ。食い違うと `lib.mjs validate` が「注意:」を出す（0.3.2: 旧=役の `login` の最初の画面から始まれば、章の 1 枚目と違っても注意しなかった）
- **書き換えのボタン（`app.allowConfirm`）を押す動画は 1 本まで**（`app.press` が `main` のとき。作るデータは動画全体で 1 件＝撮影の 1 件と合わせて最大 2 件）。管理画面の動画はそこでできたデータを見せる。`lib.mjs validate` は、`app.allowConfirm` のボタンを押す動画が 2 本以上あると「注意:」を出す。record も 2 本目で書き込みが出たら「警告:」の行を出す
- **管理画面の動画で押すかは `app.press` のとおり**（0.3.4。管理だから一律に見るだけ、ではない）: 一覧を開く・詳細を開く（リンクを押して画面を移るだけ）・設定の画面を開いて見せるは、どの答えでもしてよい。保存・キャンセル・切り替えのボタンは、`none` なら押さない（`forbid` のとおり。押さないボタンは `point` で指して「ここを押すと…できます」と話す）・`main` は中心の流れの最後のボタンだけ押す・`all` は `allowConfirm` に書いたボタンを押す（削除・退会などは押さない）。ほかの人も使う共有のデモでは、ほかの人のデータを変える操作はしない（作るのは自分の見本のデータだけ）。見るだけのページ（`forbid.viewOnly`）では `point` と `scrollTo` だけを使う
- **見るだけのページは動画の最後に置く**（0.3.2）: 見るだけのページを `goto`（か押した先の `waitFor` の path）で開いたあとに `click`・`clickFirst`・`fill`・`goto` を書くと、`lib.mjs validate` が「動画 <id>: 見るだけのページ <path> の後に操作があります。見るだけのページは動画の最後に置くか、その前で動画を分けてください」で NG にする。続きを見せたいときは、そこで動画を分ける
- **押して出てくる中身は `point` か `waitFor` で示す**（0.3.3）: 一覧の行・タブなどを押すと、中身（詳細の欄など）が画面の外に出ることがある。record は、押した後の最初の `point`・`waitFor`（target）・`waitText` の対象が画面の外なら画面に入れる（見出しは上に寄せる）。対象の無い手順（`sleep`・話すだけ）のまま中身について話すと、`lib.mjs validate` が「注意: … 動画 <id> の steps[N] の click の後に、押して出てくる中身を point か waitFor で示してください」を出す。押した後の手順を、出てくる中身の見出しかボタンの `waitFor`（か `point`）にして、その手順で話す
- 道具は 1 本ずつ作る: narrate・record・mux は `videos` の全部を順に作り、`--only <id>` を付けるとその 1 本だけを作る。作業ファイルは動画ごと（`work/<id>.narration.json`・`work/<id>.credit.json`・`work/tts/<id>/NN.wav`・`work/<id>.wav`・`work/<id>.webm`・`work/<id>.timing.json`）。`video`（1 本）の台本は 0.2.3 までと同じ名前（`work/narration.json`・`work/credit.json`）
- build は、それぞれの動画を `chapter` の章の**先頭**（章の説明 `lead` のすぐ後・最初の画像の前）に入れる。先に流れを通しで見てから 1 画面ずつの説明を読む順にするため（章の最後に置くと、画像を読み終えるまで動画があることに気づかない）。poster とクレジットは動画ごと（同じ声ならクレジットは 1 つにまとめる）。mp4 がまだ無い動画は入れずに「まだ作っていない動画:」の行を出す

管理画面の動画の並べ方の例は `patterns.md` の 4 章。

## 10. `guide`（ガイドの組み立て）

| キー | 必須 | 中身 |
|---|---|---|
| `title` | 必須 | ガイドの題名（1 ファイル版の `<title>` は `app.name` を含める） |
| `about` | 任意 | 冒頭の紹介文（文字列か、文字列の配列。表紙の説明 `lead` の前に出る）。下の型で 1〜2 文 |
| `lead` | 任意 | 表紙の説明（文字列か、文字列の配列） |
| `chapters` | 必須 | `[{ "title", "lead"（任意）, "cuts": ["slug", …] }]`。`cuts` は `cuts` の slug か、文だけの項目 `{ "title", "body" }`（下） |
| `contact` | 任意 | 締めの「お問い合わせ」欄。`{ "lead", "name", "email", "phone", "url", "note" }`（どれも任意・空でない文字。知らないキーは NG。`{}` も可）か、文字（0.1.6 の形） |
| `closing` | 任意 | 締めの文（ガイドの最後に 1 段落）。書かなければ決まりの文「以上で、`<app.name>`の動作確認ガイドとなります。」（0.3.4: `app.name` が「…ガイド」「…マニュアル」「…説明書」「…手順書」で終わるときは「以上で、`<app.name>`となります。」） |
| `issuedOn` | 任意 | 発行日（`YYYY-MM-DD` か `{{today:YMD}}`。既定は今日） |

- **`about` の型**: 「こちらの資料は、`<app.name>` で、`<役 1>` が `<章 1 の流れ（説明文の言葉で）>` までの流れと、`<役 2>` の `<章 2 のできること>` を説明した資料です。」。説明文と探索の結果から書く。説明文が無ければ章の題名から。見つからなかったものは書かない
- **`closing`** は、依頼文で言い回しを指定されたときだけ書く。ふだんは省略して決まりの文に任せる
- **`contact.name` には名前だけを書く**（例 `"菊池"`・`"まちの図書室 受付"`）。「担当」は道具が見出しとして付けるので書かない（`"担当 菊池"` と書かない。書いても道具は「担当」を重ねないが、見出しの位置がずれることがある）
- **`contact` は説明文・依頼文と、最初の質問の答えに書かれたものだけを写す。作らない**（0.3.1: 依頼文に連絡先が無ければ、最初の質問で聞く。答えが無ければ空のまま）。`lead` を省くと「ご不明な点がありましたら、以下までご連絡ください。」が入る。`name`・`email`・`phone`・`url` も `note` も無ければ（`{}`・空）、「お問い合わせ」の節も目次の行も出さない（締めの文は残る。0.3.2: 旧=「ここに連絡先を書きます」の仮置きの枠が公開ページに残った）。連絡先が無く `note` だけなら、決まりの前置きは付けずに `note` だけを出す。連絡先が書かれていなければ `"contact": {}` にして、報告の「見つからなかったもの」に「連絡先」を 1 行で出す

```json
"contact": { "name": "見本の窓口", "email": "sample@example.com", "note": "受付は平日 10 時から 17 時です。" }
```

### 文だけの項目（画面の外: 確認のメールなど）

メール・SMS・ほかのサービスの画面は撮れない。章の `cuts` に `{ "title": "…", "body": "…" }` を入れると、画像の無い項目として「画面の外（メールなど）」の印つきで描く（どちらも空でない文字・ほかのキーは NG。slug と混ぜてよい）。**画面の文言（探索の見出し・ARIA）か説明文に根拠があるときだけ**書く（例 登録の画面に「確認のメールが届きます」と出ているとき）。

```json
"cuts": ["02-register", { "title": "確認のメールが届きます", "body": "登録のあと、入力したメールアドレスに確認のメールが届きます。メールの中のリンクを開くと登録が終わります。" }, "03-login"]
```

## 11. 入れていないもの（v0.1）

- `eval` や JavaScript を書く欄は無い。
- `/login?error=` でのやり直し、合鍵リンクの期限切れでの取り直しは無い。止まったら同じ依頼をもう一度送る。
- 変数の日付計算、月をまたぐ日付の選択は無い。

---

## 付録: 道具の作り手向け — `lib.mjs` の公開関数（2026-10-11 凍結・0.3.0 で足したものは（0.3.0）の印）

> ここから下は道具（`scripts/*.mjs`）を作る人向け。台本を書く人は読まなくてよい。名前・引数の順・戻り値の形は凍結。変えるときは T-S1 担当に戻す。

### 終了コードとエラー

| 名前 | 値 | 使う場面 |
|---|---|---|
| `EXIT.OK` | 0 | 成功 |
| `EXIT.USAGE` | 1 | 使い方・台本の誤り |
| `EXIT.LOGIN` | 2 | ログインできない・成果物が足りない |
| `EXIT.FAIL` | 3 | 操作・撮影・録画の失敗（対象 0/複数・forbid・待ちの時間切れ） |
| `EXIT.TOOL` | 4 | 道具が無い（Playwright・ffmpeg-static・声のアプリ） |
| `EXIT.STALE` | 5 | 原稿が古い |

- `class TorisetsuError extends Error { code: number; hint?: string }` — lib の関数は失敗するとこれを投げる（`process.exit` しない）。
- `fail(code, message, hint?) : never` — `TorisetsuError` を投げる。
- `main(async () => { … })` — 道具の入口。`TorisetsuError` は「message」と「次にすること: hint」を出して `code` で終了。その他の例外は終了コード 3。

### 定数

- `CONST` = `{ markColor: "#E5484D", markWidth: 4, markRadius: 8, markOffset: 4, badgeSize: 28, cursorMoveMs: 600, rippleMs: 800, rippleColor: "#ffffff", durationToleranceSec: 2.5, defaultTimeoutMs: 45000, navTimeoutMs: 60000, pollMs: 200, stateMaxAgeHours: 24, maxVideoSec: 45, maxVideoSecCap: 150, maxVideosTotalSec: 300, titleCardSec: 2.5, titleCardFadeSec: 0.4, maxCutsPerRole: 15, sayPadSec: 0.6, ttsSampleRate: 24000, crf: 28, crfRetry: 32, maxMp4Bytes: 10485760, singleMaxBytes: 10485760, retryOnTextMax: 2, loginRetryWaitMs: 30000, settleMaxMs: 5000, nodeMin: [20, 6, 0], playwrightVersion: "1.61.1", exploreMaxPages: 24, exploreDepth: 3, exploreBudgetSec: 120, exploreAriaMaxBytes: 8192 }`（`explore` の 4 キー: 探索の既定のページ数・深さ・秒と、ページごとの ARIA スナップショットの上限バイト。0.3.6: 旧=15 ページ・90 秒（メニューを一通り見るため）。`maxVideoSecCap`・`maxVideosTotalSec`（旧=90）・`titleCardSec`・`titleCardFadeSec`・`maxCutsPerRole` は 0.3.6）
- `OUTPUT_EXTS` = `[".html", ".css", ".png", ".jpg", ".mp4"]`
- `NPM_INSTALL_LINE(dir)` → `npm install --prefix "<dir>" --save-dev --save-exact playwright@1.61.1 ffmpeg-static`（0.3.0 から道具は `toolsDir(studio)` を渡して呼ぶ。0.3.7 からパスは二重引用符つき）
- `quotePath(p)`（0.3.7）→ `"<p>"`。道具が「次にすること」などに出すコマンドのパス（スクリプトの場所・`--prefix`・`--studio` の後ろ）は全部これで囲む（ユーザー名に空白がある PC でも PowerShell・cmd・bash・zsh でそのまま打てる）。`chromiumInstallLine(studio)`（0.3.7）→ `node "<道具の置き場>/node_modules/playwright/cli.js" install chromium`
- `SCRIPTS_DIR`（この `scripts/`）・`SKILL_DIR`（その 1 つ上 = `<torisetsu>` の実体）・`TOOL_NAMES` = `["check","explore","shoot","build","narrate","record","mux"]`（7 本。check.mjs は check 以外の 6 本をこの順に「このあと Claude が使う道具:」の下へ印字する）
- `skillVersion()` → `VERSION` の中身（無ければ `null`）
- `HIDE_ATTR` = `"data-ts-hide"`（`hide` の `<style>` に付く属性。record のカーテン外しはこの `<style>` の存在を確かめる）
- `MARK_ATTR` = `"data-ts-mark"`（shoot が足す注釈要素に付ける属性）

### 声のエンジン（ここ 1 か所だけ）

- `ENGINES` = `{ voicevox: { id, engineName: "VOICEVOX", host: "127.0.0.1", port: 50021, creditPrefix: "VOICEVOX", startHint, policyUrl }, aivisspeech: { id, engineName: "AivisSpeech", host: "127.0.0.1", port: 10101, creditPrefix: "AivisSpeech", startHint, policyUrl } }`
- `DEFAULT_ENGINE` = `"voicevox"`
- `voiceEngine(scenarioOrVoice?)` → `{ id, engineName, host, port, baseUrl, creditPrefix, startHint, policyUrl }`。台本の `video.voice.engine` で選ぶ。環境変数 `TORISETSU_VOICE_BASE_URL` があれば `baseUrl` だけ置き換える（テストの偽サーバ用）。
- `creditFor(engine, character)` → `"VOICEVOX:ずんだもん"` の形
- 話者 ID は持たない。narrate が `/speakers` からキャラ名＋スタイル名の完全一致で引く。

### 作業フォルダ

- `studioDir(opts, cwd?)`（0.3.0）→ `opts.studio`（`--studio`）があればその絶対パス。無ければ `<cwd>/torisetsu`（`WORK_DIR_NAME`）があればそこ、cwd が 0.2.x の作業フォルダ（`isLegacyStudio`: 直下に `scenario.json` と `state/` か `work/`）ならそのフォルダ、cwd がホームかルートなら `EXIT.USAGE`、それ以外は `<cwd>/torisetsu`
- `toolsDir(studio, name = "playwright")`（0.3.0）→ 道具の置き場。`<studio>/node_modules/<name>` があれば studio、無ければ環境変数 `TORISETSU_TOOLS`、それも無ければ `defaultToolsDir()`（ホームの `claude-code-projects/guide-studio`）。案件のフォルダの `node_modules` は見ない
- `studioPaths(studio)` → `{ root, scenario, state, work, output, single, session }`（`session` = `state/session.json`）
- `ensureStudioDirs(studio)` → `state` `work` `output` `single` を作る（`state` は 0o700）。`.gitignore`（`STUDIO_GITIGNORE` = `state/`・`work/`・`single/`）が無ければ置く（0.3.0）
- `writeSecretJson(file, obj)` → 0o600 で書く（既存ファイルも chmod）
- `readSession(studio)` → `state/session.json` の中身（無ければ `{}`）
- `writeSession(studio, patch)` → 既存とマージして 0o600 で書く。**`baselineCustomerName` は patch に明示したときだけ書き換わる**
- `checkOutputPublic(studio)` → `{ ok, problems: [{ file, reason }] }`。`output/` に `OUTPUT_EXTS` 以外のファイル・`state/` のファイルと同じ名前・同じ中身のファイル・ログイン状態の値（cookie・localStorage の値）を含む `.html` `.css` があれば問題として返す（build が公開前に呼ぶ）

### 依存の解決

- `loadPlaywright(studio)` → Playwright モジュール。`toolsDir(studio)` の `node_modules` から `createRequire` で解決。無ければ `EXIT.TOOL`＋`NPM_INSTALL_LINE(toolsDir(studio))`
- `launchBrowser(studio)` → `{ pw, browser }`（chromium・画面なし）。起動できなければ `EXIT.TOOL`（chromium の入れ方を hint に）
- `ffmpegPath(studio)` → ffmpeg-static の実行ファイルの絶対パス（`toolsDir(studio, "ffmpeg-static")` から）。無ければ `EXIT.TOOL`

### 台本

- `VERBS`（11 個の動詞。0.2.4 で `point` を足した）・`ROLES_ARIA`（target.role に書ける値）・`DEFAULT_VIEWPORTS`
- `validateScenario(obj)` → 誤りの配列 `[{ where, key, message }]`（空なら OK）。`where` は `cuts[02-time].steps[3]` の形
- `formatErrors(errors)` → 1 行ずつの文字列
- `scenarioWarnings(obj)`（0.2.1）→ 警告の配列 `[{ where, message }]`（NG ではない）。押す手順（`click`・`clickFirst`）の後に `waitFor`・`waitText` も `marks` も無いカット／前のカットと同じ `goto` で `marks` が 0 のカット。`lib.mjs validate` は「台本 OK」の後に `注意: <where>: <message>` を 1 行ずつと件数を出す（終了コードは 0 のまま）
- `scenarioWarnings(obj, { exploreDups })`（0.2.3）: `exploreDups`（`[{ kind: "link" | "button", name, count, where }]`）を渡すと、その名前を `click` の対象にしていて `first`・`hasText` の無い手順（`cuts[].steps`・`video.steps`・`roles.<役>.login`）も警告する（`clickFirst` と `marks` は見ない）。渡さなければ今までどおり
- `exploreDups(studio)`（0.2.3）→ `<studio>/work/explore/<役>/summary.json` の `pages[]` と `press.stages[]` で `count` が 2 以上の `links`・`buttons`（同じ kind と名前は 1 つにまとめ、数は多いほう）。探索をしていない・読めないファイルは飛ばす。`lib.mjs validate` は台本と同じフォルダを studio として読み、`scenarioWarnings` に渡す
- `loadScenario(fileOrStudio)` → 正規化した台本（`viewports` に既定を補う・`video.fresh` 既定 `true`・`video.viewport` 既定 `"video"`・`video.maxSec` 既定 45）。読めない・誤りがあれば `EXIT.USAGE`（全行を message に）
- `practiceHosts(studio?)`（0.3.0）→ `references/practice-hosts.json` の `hosts` に、`<studio>/practice-hosts.json`（`STUDIO_HOSTS_FILE`）の `hosts` を足したもの（小文字）。ホスト名が英数字・`.`・`-` 以外・形が違う・読めないと `EXIT.USAGE`。`practiceHostHint(studio)` は一覧に無いときの「次にすること」（依頼主に聞く文）。`validateScenario(obj, { hosts })` はこの一覧で見る（`loadScenario` は台本のフォルダを studio にして渡す）
- `loadScenario` の動画（0.2.4）: **`out.videos` が正本**（`video` の台本は `[video]`、`videos` の台本は各要素に既定を補い `slug = id`）。互換で `out.video` は `videos[0]`（`video` の台本では元の `video`）。足した側（`video` の台本の `videos`・`videos` の台本の `video`）と `out.videoMode`（`"single"` `"multi"` `null`）は数えない形（enumerable でない）で置く。`scenarioWarnings` は台本に書いたほうだけを見る
- `selectVideos(scenario, only?)`（0.2.4）→ 作る動画の配列。`only`（`--only <id>`）があればその 1 本。知らない id・値の無い `--only` は `EXIT.USAGE`（台本の id の一覧つき）
- `videoFiles(studio, scenario, video)`（0.2.4）→ `{ narration, credit, tts, ttsRel, wav, webm, timing, first, mp4, poster, names: { narration, credit }, where }`。`videoMode` が `"single"` なら 0.2.3 と同じ名前（`work/narration.json`・`work/credit.json`・`work/tts/`・`where` は `video.steps`）、`"multi"` なら `work/<id>.narration.json`・`work/<id>.credit.json`・`work/tts/<id>/`・`where` は `videos[<id>].steps`。narrate・record・mux・build はこれだけを見る
- `videoWarnings(obj)`（0.2.4・0.3.0）→ `[{ where, message }]`。`app.allowConfirm` のボタンを `click`・`clickFirst` で押す動画が 2 本以上なら 1 件（`where: "videos"`）。`videos` の 1 本ごとに、最初の `goto` がその章の 1 枚目のカットの `goto` とも、役の `login[0]` の `goto` とも違えば 1 件（`where: "videos[<id>].steps"`。`login[0]` が `hrefFrom` の役は見ない）。`lib.mjs validate` は `scenarioWarnings` の後に出す
- 押してよいボタン（0.3.0）: `CONFIRM_GATE_WORDS`（書き換えのボタンの語。日本語は部分一致、英語は語の切れ目）・`NEVER_ALLOW_WORDS`（`allowConfirm` に書けない語）・`ALLOW_CONFIRM_MAX` = 3・`gateWord(name)`（当たった語。ログインのボタンは ""）・`neverAllowWord(name)`・`loginButtonNames(sc)`・`isLoginPress(sc, name)`・`isAllowedConfirm(sc, name)`（正規化して完全一致。0.3.1 から `allowNamed` も見る）
- 押す・押さない（0.3.1）: `PRESS_MODES` = `["none","main","all"]`・`pressModeOf(sc)`（`app.press`。無ければ `"main"`）・`allowedButtonNames(sc)`（`allowConfirm` と `allowNamed` を並べたもの）。`all` は `ALLOW_CONFIRM_MAX`・押すカット 1 つ・押す動画 1 本の決まりを外す
- 探索のメニュー（0.3.6）: `exploreMenus(studio)` → `work/explore/*/summary.json` の `menus` から `[{ dir, menus[{ name, path, opened }], cutOff[] }]`（`menus` の無い summary は飛ばす）。`menuWarnings(obj, exploreMenus の戻り値)` → `[{ where: "cuts（役 <役>）", message }]`（探索のフォルダの名前が役の名前と同じとき、どの役のカットの `goto` にも無いメニューを 1 件にまとめる。壊す語・`forbid.paths`・`forbid.buttons` に当たるメニューは数えない。`CONST.maxCutsPerRole` に入らない分は「入れなかったメニュー」に書くよう添える）。`lib.mjs validate` は `videoWarnings` の後に出す。`titleSecOf(video)` → 冒頭のタイトルの画面の秒（`titleCard: false` なら 0・ほかは `CONST.titleCardSec`。validate の長さの上限と mux が使う）
- 探索の事実（0.3.1）: `exploreScreens(studio)` → `work/explore/*/summary.json` の `pages[]` から `[{ dir, path, links[], buttons[], controls[{ role, name }], headings[], fields: 件数 }]`（`press.stages` は入れない）。`samePagePath(探索の path, goto の path)`（`:id` は何にでも合う）・`viewOnlyPrefix(path)`（`:id` の前まで）。`scenarioWarnings(obj, { exploreScreens })` は、カットの最後の `goto` の画面に無い名前（`role` が `link`・`button`・controls の role で、名前に差し込みも `hasText` も無い対象）を、枠（押す手順の無いカット）か `goto` のあとの最初の `click` で指すと警告し、入力欄と書き換えのボタンがある画面を押す・入れる手順の無いカットが `forbid.viewOnly` に入れていなければ警告する。`lib.mjs validate` は台本のフォルダを studio にして渡す
- `scenarioWarnings(obj, { exploreControls })`（0.3.0）: `role` が `button`・`link`・選ぶだけの役割以外で書き換えの語に当たる押す手順と、探索で `controls`（ボタンではない操作）だった名前を `role: button` で指す対象（同じ名前のボタンもあれば出さない）を警告する。`exploreControls(studio)` → `work/explore/*/summary.json` の `pages[]`・`press.stages[]` の `controls` から `[{ name, role, where, alsoButton }]`
- `videoTimeline(scenario, narration?)` → `[{ index, say, sec }]`。`say` の手順は narration の `sec`（無ければ `null`）、`sleep`（属性か `do: "sleep"` の `sec`）は秒
- `work/narration.json` の形（narrate が書き、record・mux・videoTimeline が読む）: `{ "voice": { "engine", "character", "style", "styleId" }, "lines": [{ "index": <video.steps の番号>, "say": "…", "sec": <長さ＋0.6 を 0.1 秒切り上げ>, "wav": "work/tts/NN.wav" }] }`。`NN` は say の通し番号（01 から）
- `work/credit.json` の形: `{ "credit": creditFor(engine, character) }`（`videos` の台本は動画ごとに `work/<id>.narration.json`・`work/<id>.credit.json`。形は同じで、`wav` は `work/tts/<id>/NN.wav`）
- `work/<slug>.timing.json` の `silentGaps`（0.2.4）: `[{ afterStep, sec }]`。声の手順の声（`audioSec`）が終わってから次の声の手順が始まるまでの秒（record の `silentGaps(stepLog, lines)`）。最後の声のあとの残りも 1 つ
- `state/session.json` のキー（台本を書く人は開かない。値の名前は shoot の最後の行に出る）: `read` の変数そのまま＋ `baselineCustomerName`（撮影側のログインで読んだ会員名。record の録画後の `nameRead` はここを上書きしない＝別会員の比較元）
- `state/<役>.json` の形: `{ "savedAt": ISO 時刻, "storageState": Playwright の storageState }`（0o600）

### 探索（explore）のために足した export（0.2.0）

- `pathnameOf(pathOrUrl)` → pathname だけ（クエリと # を落とす）
- `sameOriginHref(baseUrl, href, where)` → `baseUrl` と同じオリジンの URL。外なら終了コード 3（台本の無い explore も使う。`sameOriginUrl(scenario, …)` はこれを呼ぶ）
- `assertPathAllowed(scenario, pathOrUrl, where)` → `forbid.paths` に当たれば終了コード 3
- `hideInitScript` → `hide` の `<style>` を document-start で入れる関数（`addInitScript(hideInitScript, { css: toHideCss(scenario.hide), attr: HIDE_ATTR })`）
- `newPlainContext(browser, viewport, { serviceWorkers })` → 役を持たない素の context（state を読まない・書かない・login しない）。explore は `serviceWorkers: "block"` で呼ぶ
- `isTextItem(item)`（`guide.chapters[].cuts` の要素が文だけの項目か）・`CONTACT_KEYS` = `["lead","name","email","phone","url","note"]`

### 探索の出力（`work/explore/<役>/`）

- 役の名前: 段階 1（`--url`）は `guest`、`--role` はその役、`--login-button` は `--as` の名前
- `summary.json`（オブジェクト）: `{ tool: "explore", role, stage, origin, start, limits: { maxPages, depth, budgetSec }, cutOff[], sec, loginRequests[{ method, path }], blockedWrites, skipped[], pages[], menus[{ name, path, opened }] }`（`menus` は 0.3.6。`--press` のときは無い。explore の `menusOf(ページごとのリンク, 開いた path)` が決める: 辿れるリンクのうち、nav・header・aside の中にあるもの、またはフッターの外で開いたページの半分以上（2 ページ以上）に出るもの。同じ行き先は 1 つ。名前は nav の中のリンクを優先）。`--login-button` のときは `loginPress: { path, button, landed }` も。`--press` のとき（0.2.1）は `press: { from, buttons[], stopped, stages[] }` も（`stages[]` の 1 つ: `{ n, button, pressed, reason?, path, samePath, title, headings[], links[{ name }], buttons[], fields[], aborted[{ method, path }], file, shots }`。押せなかった段は `pressed: false` と `reason`。`stopped` は押すのをやめた理由（最後まで押せたら `""`））。`--press` の結果のフォルダは `work/explore/<役>-press-<slugOf(開いた path)>/`（`pages[]` は開いた 1 ページだけ・ファイルは `pages/press-NN-<slug>.json`・`.desktop.jpg`・`.mobile.jpg`）
- `pages[]` の 1 つ: `{ n, path, title, depth, headings[], links[{ name, count?, role? }], buttons[{ name, disabled, count? }], controls[{ role, name, disabled, count? }], fields[{ type, label?, placeholder?, name? }], aborted[{ method, path }], skipped[{ name, path?, reason }], file, shots }`。`path` は pathname だけで、長いランダムな区間は `:id`。`buttons` は role の無いボタン（`button`・`role=button`・`input[type=submit]` など）だけ。role の付いた要素（`combobox`・`tab`・`switch`・`checkbox` など。`CONTROL_ROLES`）と、role 属性の無い `select`（`combobox`／`listbox`）・チェック・ラジオは `controls` に role 付きで出す（0.3.0）。リンクは、名前は `LINK_FORBID_NAME_WORDS`（ログアウト・退会・削除の類）だけで止め、href の path は `FORBID_WORDS`・`FORBID_PATH_WORDS` で止める（`linkForbiddenWord`）
- `links`・`buttons` の数（0.2.3）: 名前の同じものは 1 つにまとめる（ボタンの `disabled` は全部が押せないときだけ `true`）。同じ名前が 2 つ以上見えていれば `count`（1 つなら付けない）。数えるのは shoot の対象と同じもの（幅と高さが 0 より大きい・`visibility` が見える・`aria-hidden="true"` の中でない）で、desktop と mobile の幅で数えた多いほう。`--press` の `stages[]` の `links`・`buttons` も同じ。explore は `nameCounts(lists)`・`groupLinks(links, counts)`・`groupButtons(buttons, counts)` を export する。報告には「同じ名前が 2 つ以上見えているもの N 件」と、その名前を 1 行ずつ出す
- `pages/NN-<slug>.json`: `{ n, path, title, aria, ariaBytes, truncated, ariaNote?, headings, links, buttons, controls, fields }`（`aria` は `ariaSnapshot()`。`CONST.exploreAriaMaxBytes` で打ち切り、`truncated: true`。0.3.1: 打ち切ったときは `ariaNote`（`ARIA_NOTE`。切れたのは aria だけで、一覧は全部ある）を付け、`summary.json` の `pages[]` に `ariaTruncated: true`、報告に「注意: <path> の aria（…）…」の 1 行）
- `controls` の選択欄（0.3.1）: `combobox`・`listbox`・`searchbox`・`slider`・`spinbutton`・`textbox` の `name` は `aria-label`・`aria-labelledby`・`<label>`・`title` だけから取る（中の文字から取らない。Playwright の `getByRole` と同じ）。選んでいる値（中の文字・`select` の選んでいる項目）は `value` に出す
- `pages/NN-<slug>.desktop.jpg`・`.mobile.jpg`（1 画面分・quality 60）。Claude は Read しない
- 起動: `node <torisetsu>/scripts/explore.mjs (--url <URL> | --role <役> [--start <path>] | --login-path <path> --login-button <名前> --as <名前> [--url <URL>] [--start <path>]) [--press <ボタンの名前>]… [--studio <dir>] [--max-pages 24] [--depth 3] [--budget-sec 120]`（`--press` は最大 3 回・書いた順に押す。`PRESS_MAX` = 3。押さない語は `PRESS_FORBID_WORDS`（`FORBID_WORDS` に確定・登録・申込・購入・注文・支払・決済・予約する・送る・変更・更新・追加・作成・submit・confirm・register・signup・purchase・order・checkout・pay・save・send・update を足したもの）と台本の `forbid.buttons`。押したあとは、出ている途中の要求が 0 で画面が 0.8 秒変わらなくなるまで待つ（最低 1.2 秒・上限 10 秒））（`--login-path` で `--url` が無いとき: 台本があれば台本の `baseUrl`、台本が無ければ段階 1 の `work/explore/guest/summary.json` の `origin`（0.3.1）。どちらも無ければ終了コード 1）

### 差し込み・照合

- `todayJst(now?)` → `{ y, m, d }`（`now` は `Date` か epoch ms。既定は現在）
- `interpolate(text, vars, now?)` → 差し込み後の文字列。知らない変数・月またぎの `D` は `EXIT.USAGE`
- `toYmd(text, now?)` → 「10月16日」「10/16」「2026-10-16」を `YYYY-MM-DD` に（年が無ければ今日から見て次に来るその日）。読めなければ `null`（`read` の `format: "ymd"` が使う）
- `normalizeForMatch(s)` → 空白（全角・半角）と括弧類を除いた文字列
- `forbidCheck(scenario, action)` → `{ blocked: boolean, reason: string }`。`action` は `{ kind: "click", name }` か `{ kind: "goto", path }`（`path` は URL でも可）
- `toHideCss(hideList)` → `"a[href^=\"/staff/pair\"], .x { visibility: hidden !important; }"`（空なら `""`）
- `hideSelector(hideList)` → セレクタだけ（record の computed style 検査用）
- `DEFAULT_HIDE`（0.3.1）→ どの台本にも足す hide（`/auth/` の下のリンク（ログイン・登録の画面へのリンクを除く）・`token=` などの鍵を持つリンク。`css` の形）。`effectiveHide(scenario)` → `[...DEFAULT_HIDE, ...scenario.hide]`。`openRole`（shoot・record）と record の検査はこれを使う。explore は台本の `hide` だけ

### ブラウザ

- `resolveTarget(page, target, vars?, now?, { includeHidden? })` → Locator（まだ待たない）。`includeHidden: true` は hide で隠れた要素も role で探す（`getByRole` は既定で visibility:hidden を除くため。`waitVisibleOne` の `attached: true` が使う）
- `describeTarget(target)` → メッセージ用の短い文
- `waitVisibleOne(page, target, { vars, timeoutMs, where, watchText, onMany })` → 見えている 1 件の Locator（`first: true` なら先頭）。0 件のまま時間切れ・2 件以上は `EXIT.FAIL`。`watchText` が見えたら `RetrySignal` を投げる。`onMany`（0.2.3）を渡すと、2 件以上のまま落ち着いたとき止めずに `onMany(件数)` を呼んで見えている先頭の 1 件を返す（`markBoxes` だけが渡す。押す手順には渡さない）
- `openRole(roleName, { browser, scenario, studio, fresh = false, recordVideo, viewport, initScripts = [], now, loginRetryWaitMs })` → `{ context, page, vars, how }`（`how` は `"state"` `"login"` `"none"`）
  - `newContext`（viewport・`deviceScaleFactor`・`locale: "ja-JP"`・`timezoneId: "Asia/Tokyo"`・`recordVideo`）→ `hide` の init script → `initScripts` を順に `addInitScript` → `newPage()`。**context を作るのはここだけ**
  - `fresh: false`: 24 時間以内の `state/<役>.json` があれば読む（login しない）。無ければ `login` → `nameRead` → 状態を 0o600 で保存 → 変数を `writeSession`（`customerName` を読んだときは `baselineCustomerName` も同じ値で書く）
  - `fresh: true`: 状態を読まない・`login` も `nameRead` もしない・`session.json` に書かない
  - 呼び出し例: shoot `openRole("customer", { browser, scenario, studio })` ／ record `openRole(video.role, { browser, scenario, studio, fresh: true, viewport: "video", recordVideo: { dir, size: { width: 1024, height: 576 } }, initScripts: [curtainScript, cursorScript] })`
  - `initScripts` の 1 つは `{ fn, arg }`（`context.addInitScript(fn, arg)` に渡す）か文字列
- `runSteps(page, steps, ctx)` → `vars`。`ctx` = `{ scenario, studio, role, vars, where, now, hooks: { beforeAction({ step, index, locator, box }), afterStep({ step, index }) }, inLogin, browser, noWaitAfter, enforceWrites }`（`noWaitAfter: true` で `click` が押したあとの画面の移り変わりを待たない。既定は待つ。`enforceWrites: true`（0.3.0。shoot・record だけが渡す）で、`allowConfirm` でもログインのボタンでもないボタンを押したあとに書き込みが出たら `EXIT.FAIL`。書き込みが出たら `ctx._confirmed` が立ち、そのあとの `retryOnText` のやり直しは `EXIT.FAIL`）
  - 押す前（0.3.0）: `forbid.buttons`（0.3.4: 実 DOM で `a[href]` の中の要素には当てず、リンクの行き先を `forbid.paths` で、名前を `LINK_FORBID_NAME_WORDS` で確かめる）→ 門（`gateWord` に当たり `allowConfirm` に無い名前。`inLogin`・ログインのボタン・実 DOM で `a[href]` の中・`select`／`option`／ラジオ・role が `tab` `radio` `option` `combobox` `treeitem` `menuitemradio` の要素には当てない）。当たれば `EXIT.FAIL`（`forbid: true`）
  - 各手順の前に `forbid` を照合（`click` は押す要素の実際の名前でも照合）、各手順の後に URL を `forbid.paths` と照合
  - `onRetry({ index, attempt })` は `retryOnText` で並びを最初からやり直す直前に呼ばれる。**やり直しは手順の並びを 0 から実行し直す**ので、record は `video.steps` 全体を 1 回の `runSteps` で回し（1 手順ずつ呼ぶとやり直しが成立しない）、`onRetry` が来たらその録画を捨てて撮り直す（timeline と合わなくなるため）
  - `beforeClick({ step, index, name })`（0.3.7）は `click` `clickFirst` で、押す前の確かめ（forbid・門）を通ったあと、`beforeAction` と押す操作より前に呼ばれる（`name` は押す要素の名前。throw すれば押さない。shoot・record が前の回の確定の記録と照らす）
  - `beforeAction` は `click` `clickFirst` `fill` の直前に呼ばれる（`box` は `scrollIntoViewIfNeeded()` 後の `boundingBox()`）。record はここでカーソル・枠・波紋を描く
  - `read` の変数は `ctx.vars` に入れて返す（`session.json` に書くかは呼び出し側。shoot は `writeSession`、record は書かない）
  - 0.2.2 で足した `ctx`: `settleAfterClick`（`false` か `{ minMs, quietMs, maxMs }`。既定 `AFTER_CLICK_SETTLE`。record は `RECORD_SETTLE` = `{ minMs: 0, quietMs: 250, maxMs: 10000 }`、explore の `--press` は `{ minMs: 1200, quietMs: 800, maxMs: 10000 }`）・`reloadOnWait`（既定 `true`。record は `false`）・`hooks.afterClick({ step, index, name, settled })`（`click`・`clickFirst` で押して待ったあと。`settled` は `waitScreenQuiet` の戻り値。shoot・record は `isConfirmPress(name, settled)` が真なら `confirmLine` の行を出す）
  - `click`・`clickFirst` で押したあとは `waitScreenQuiet` で待つ。`goto` のすぐあとの `waitFor`（`target`）・`waitText` は、見つからないまま `RELOAD_AFTER_MS`（15000）と待ちの上限の 1/3 の短いほうがたったら、その `goto` の URL を 1 回だけ `page.goto` で開き直して（GET）残りの時間を待つ。出なければ「N 秒待っても見つかりません（途中で <path> を 1 回読み込み直しました・画面: …）」（N は待ちの全体）
- `AFTER_CLICK_SETTLE` = `{ minMs: 300, quietMs: 500, maxMs: 10000 }`（0.2.2。押したあとの待ちの既定。押してから最低 300ms・画面と要求の出入りが 500ms 止まる・上限 10 秒）
- `waitScreenQuiet(page, { since, minMs, quietMs, maxMs })` → `{ ms, timedOut, writes: [{ method, host, path, status, done, failed }] }`（0.2.2）。`since`（押す直前の時刻）以降に出た要求だけを見る。戻るのは、`since` から `minMs` 以上たち、その要求（WebSocket・EventSource・media を除く）が全部終わり、画面（URL・題名・文字・`readyState` が complete）と要求の出入りが `quietMs` 止まったとき。上限 `maxMs` で止めずに戻る（`timedOut: true`）。`writes` は `isWriteRequest` に当たった要求（`path` は pathname だけ。クエリは持たない）
- `isWriteRequest({ method, resourceType, url })` → 書き込みか（GET・HEAD・OPTIONS でない・ping/beacon/WebSocket/EventSource でない・計測の送り先（`/_vercel/`・`/cdn-cgi/`・sentry.io・google-analytics.com など）でない。送り先のオリジンは問わない）
- `confirmLine(where, name, settled, maxMs?)` → `確定を押しました: <where> の「<name>」（アプリが受け付けました。データが 1 件できています）`。返事が 400 以上・応答なしなら「アプリの返事がエラー（…）でした。データはできていないかもしれません」、返事が来ないまま上限なら「アプリの返事を N 秒待ちきれませんでした…」
- `isLoginButtonName(name)` → 名前に「ログイン」「login」「sign in」が入っているか（0.2.2 で explore から移した。explore からも同じものを export）
- `isConfirmPress(name, settled, scenario?)` → 書き込みを出した押す操作か（`settled.writes` が 1 件以上で、ログインのボタンでない。`scenario` を渡すと `roles.*.login` で押す名前も外す）。shoot・record はこれが真のときだけ `confirmLine` の行を出す
- `RELOAD_AFTER_MS` = 15000（読み込み直しの保険の時間）
- `waitVisibleOne` の 0 件の時間切れの誤りには `notFound: true` が付く（0.2.2。2 件以上の誤りには付かない）。`opts.messageMs`・`opts.messageNote` は誤りの文に出す秒と注記
- shoot・record の出力（0.2.2。record はその場の行の頭に空白 2 つ）: 書き込みを出した押す操作ごとにその場で `confirmLine` の 1 行。最後に、押していればその行を並べ直し、押していなければ `確定はこの回では押していません（データは作っていません）`。止まったときも同じ行を誤りの文の後ろに足し、押していれば `打ち直すと、もう 1 件できます` も足す
- `markBoxes(page, marks, vars, { where, timeoutMs, now, onMany, onMissing, skip })` → `[{ j, n, label, box, l }]`（`scrollIntoViewIfNeeded()` 後の矩形。`l` は対象の Locator（0.3.5。shoot が見えているかを確かめる。記録の JSON には書かない）。shoot が枠を描く元。`j` は台本の `marks` の番号）。枠の対象が 2 件以上見えていても止めず、見えている先頭の 1 件に付ける（0.2.3）。そのとき `onMany(枠の番号 j, 件数)` を呼ぶ（shoot が「注意:」の行にする）。`onMissing(j, 誤り)`（0.3.1）を渡すと、0 件のまま時間切れ・位置が取れない枠を外して呼ぶ（渡さなければ今までどおり `EXIT.FAIL`）。`skip` の番号は探さない。2 件目からの待ちの上限は `MARK_LATER_TIMEOUT_MS`（10000）。残った枠が 1 つなら `n` は `null`
- `CONFIRMED_DIR` = `"confirmed"`・`confirmRecordFile(studio, tool, slug)`・`readConfirmRecord(studio, tool, slug)`・`addConfirmRecord(studio, tool, { slug, role, button, line })`・`recordedPress(record, name)`・`stepsPressRecorded(steps, record)`・`confirmAgainMessage(where, press)`（0.3.7）→ `work/confirmed/<shoot か record>-<slug>.json`（`{ tool, slug, role, presses: [{ button, at, line }] }`）。shoot・record は確定を押して書き込みが出たら（`isConfirmPress`）その場で 1 件足す。次の回は、ブラウザを開く前に台本の `click`・`clickFirst` の対象の名前（`name`・`text`・`hasText`・`nameMatches`）と記録を照らし、押す直前にも `hooks.beforeClick` で押す要素の名前と照らす。同じカット（動画）で同じボタンなら押さずに終了コード 3（原因は「前の回で「…」を押してデータを作っています。もう一度押すと同じデータが増えます。押す前に止めました（…に押しました）」）。次にすることは、記録のあるカットの画像（動画は work の .webm か output の .mp4）があれば (a) そのまま使って先へ進む（まだ無いものだけ `--only`、無ければ build・mux）を先に、(b) アプリで作られたデータと記録のファイルを使う人が消してから撮り直す を後に。無ければ (b) だけ。記録は shoot・record が消さない（全部撮るときも残す）。同じ回の中で同じボタンを続けて押すのは止めない（記録は回の初めに読んだものと照らす）。読めない記録は押したか分からないので終了コード 3
- `MARKS_DIR` = `"marks"`・`writeMarksRecord(studio, slug, dropped)`・`readMarksRecord(studio, slug)`（0.3.1）→ `work/marks/<slug>.json`（`{ slug, dropped: [j…] }`）。shoot がカットを撮るたびに書き（全部撮るときは最初にフォルダごと捨てる）、build が読んで外した枠の説明を載せない
- `alignTop(locator)`・`SCROLL_TOP_MARGIN` = 16（0.3.1）→ `scrollTo` が対象を画面の上に寄せる（上の固定・sticky の帯の下まで戻す）
- `probeVisible(locator)`（0.3.5）→ `{ visible, reason, ratio, scrollable, coverTop, coverBottom, other }`。祖先の overflow の見える範囲との重なり（`VISIBLE_RATIO_MIN` = 0.8 未満なら `reason: "clipped"`）と、見える部分の中央＋4 点の `elementFromPoint`（中央を含む 4 点以上が対象かその子孫でなければ `"covered"`。透明な層（行全体のリンクの覆いなど）は剥がして下を見る。固定・sticky の帯なら `coverTop`・`coverBottom` にその高さ）。`ensureVisible(locator)` は直して確かめ直す（`scrollInnerToShow`＝祖先の auto・scroll の枠の中だけを動かす・`scrollNearestBy`＋`bandShift`＝帯の分ずらす。`BAND_MARGIN` = 12）。`invisibleReasonText(p)` は「注意:」のかっこの中の文。shoot は全部の枠を最後の位置で確かめ、record・shoot の `point` は `runSteps` の `afterScroll` に `visible`・`why` を渡す
- `settle(page, { timeoutMs? })` → `{ timedOut, ms }`。Web フォント・読み込み済み画像の `decode()`・描画 2 コマを待つ。**遅延読み込みで未読み込みの画像（`loading="lazy"` かつ `complete` でない）は待たない**（移植元 manual-capture の settle はこれを待って永久に止まる）。待ち全体に上限（既定 `CONST.settleMaxMs` = 5000）を付け、上限に達しても止めずに戻る。shoot は撮る直前、record はカーテンを外す前と各手順のあとに呼ぶ

### 起動

- `node <torisetsu>/scripts/lib.mjs validate [--studio <dir>] [--scenario <file>]` — 台本の検証だけ（終了コード 0 / 1）。0 のときも、`scenarioWarnings` の「注意:」の行が出ることがある
- `parseArgs(argv)` → `{ opts, rest }`（`--key value` / `--flag`）

### テスト（作り手向け）

- 共通の道具は `test/torisetsu/helpers.js`（`SKILL` `SCRIPTS` `FIXTURES` `LIB_URL` `PW_ROOT` `PW_SKIP` `tmpDir` `studioWithPw` `run` `writeScenario` `readJson` `startTestApp` `exampleScenario`）。新しく helpers を作らず、足りないものはここに足す
- `startTestApp()` は 127.0.0.1 に架空の「まちの図書室」（`templates/scenario.example.json` と同じ文言）を立てる。`counts.login` がログイン回数、`secret` が合鍵リンクの値、`taken` が「同じ日のご予約は1件までです」になる日
- Playwright を使うテストは環境変数 `TORISETSU_PW_ROOT`（playwright@1.61.1 と ffmpeg-static を入れたフォルダ）があるときだけ動かし、無ければ `PW_SKIP` の理由で skip
- T-S1 のテスト: `test/torisetsu/scenario.test.js`（ブラウザ無し）・`test/torisetsu/lib.test.js`（Playwright）。負例は `test/torisetsu/fixtures/scenario.bad/*.json`
