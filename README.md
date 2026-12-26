# Trattoria Sole モバイルオーダー

イタリアンレストラン向けのモバイルオーダーシステムです。お客様が自分のスマホで注文し、キッチンとレジがリアルタイムに受け取ります。

- **お客様画面**（スマホ向け）：メニュー → オプション選択 → カート → 注文 → 調理状況をリアルタイム表示
  - 料理画像、季節メニュー、アレルギー（特定原材料8品目）での絞り込み
  - **検索**：日本語・英語のどちらでも、ひらがな・カタカナ・全角半角の違いを気にせず探せる。「卵なし」「egg free」のようなアレルギーの言葉で、その食材を使っていない料理を出す。「おすすめ」「お酒」でも探せる
  - **日本語 / English**、**スタッフを呼ぶ**、**できあがり時間の目安**、**文字を大きく**、スクリーンリーダーの読み上げで注文を最後まで進められる
  - 「一緒にいかが？」の提案：時間帯・店内かテイクアウトか・カートの料理で選び、理由を添える（テイクアウトと昼はノンアルコールだけ、夜の店内は料理に合うお酒など）
  - 数量を1タップで選べる（大人数のまとめ注文向け）。注文履歴から品目ごとに「もう一度」で追加注文
  - **調理が始まる前なら、お客様が自分で注文を取り消せる**
  - 注文状況の画面を離れてメニューを見ている間も、「できあがり」を画面の下の帯で知らせる
  - 売り切れ・注文受付の一時停止は、開いているメニュー画面にすぐ届く
- **キッチン・レジ画面**（タブレット・PC向け）：新しい注文と**スタッフ呼び出し**を通知音つきで受信、調理状況の更新、**「いま作るもの」（料理ごとの合計）**、**品目ごとの「できた」**、お客様の取り消しのお知らせ、**テーブルごとのお会計**、品切れ、**注文受付の一時停止**、季節の切り替え、本日の売上
- **バックエンド**：Node.js + SQLite。Node 標準機能だけで動くため `npm install` は不要です

国内外の類似サービスを調べて取り入れた改善と、その根拠は [docs/research.md](docs/research.md) にまとめています。これから何をするかは [docs/roadmap.md](docs/roadmap.md)（今週・次の1か月）と [docs/backlog.md](docs/backlog.md) にあります。

**決済機能はありません。** お会計はレジで行います（店内飲食はお帰りの際、テイクアウトはお受け取りの際）。レジでは、キッチン画面の「お会計」タブでテーブルごとの合計を確認し、「会計済みにする」を押します。

## 目次

- [すぐに試す](#すぐに試す)
- [お店での使い方](#お店での使い方)
- [本番環境での運用](#本番環境での運用)
- [設定（環境変数）](#設定環境変数)
- [セキュリティ](#セキュリティ)
- [季節メニュー](#季節メニュー)
- [料理画像](#料理画像)
- [英語対応](#英語対応)
- [アレルギー表示](#アレルギー表示)
- [想定規模と性能](#想定規模と性能)
- [開発](#開発)
- [API](#api)
- [導入前チェックリスト](#導入前チェックリスト)

## すぐに試す

Node.js **22.13 以上**（推奨 24）が必要です。

```bash
npm start
```

| 画面 | URL |
| --- | --- |
| お客様画面 | http://localhost:3000/?table=1 |
| キッチン・レジ画面 | http://localhost:3000/kitchen（開発用の初期キー：`kitchen1234`） |
| 死活監視 | http://localhost:3000/healthz |

開発中は営業時間のチェックがオフになっているので、夜でも注文を試せます。

**実際のスマホで試す**：Mac とスマホを同じ Wi‑Fi につなぎ、起動時に表示される「スマホから」のURLを開きます。卓上のQRコードには、`?table=テーブル番号` を付けたURLを埋め込みます。

## お店での使い方

| 場面 | 操作 |
| --- | --- |
| 開店前 | キッチン画面にログイン（ログインは12時間有効）。品切れの商品を「メニュー管理」でオフにする |
| 注文が入る | 通知音が鳴り「新規受付」に表示される →「調理開始」→「できあがり」→「提供済み」。お客様に伝えた「目安」を過ぎると赤く表示される |
| 何を作るか | 画面上部の「いま作るもの」で、新規受付と調理中の注文を料理ごとに合計して見られる。基本（普通・レギュラーなど）と違う注文だけオレンジ色で出る。注文が多いときは「詰めて表示」で1画面に多く出せる（アレルギーとご要望は詰めても出る。取消・戻すは番号を押す）。品目ごとに「できた」を付けられ、全部できると注文ごと「できあがり」になる |
| お客様が取り消した | 調理開始の前なら、お客様が自分の画面から取り消せる。取り消されるとキッチン画面にお知らせが出る |
| スタッフ呼び出し | 画面上部に「💧 5番 お水」のように表示され、通知音が鳴る。席に伺ったら「対応済み」 |
| 厨房が混雑 | 画面上部の「🟢 注文受付中」を押すと受付を一時停止。お客様の画面に、入力したメッセージが表示される |
| お会計 | 「お会計」タブで、テーブルごとの合計（追加注文もまとめて表示）を確認し、レジで精算したら「会計済みにする」 |
| 打ち間違い | 「本日の注文」タブで、会計を「取消」して未会計に戻せる。状態も「戻す」で1つ前に戻せる |
| 閉店後 | 「本日の注文」タブで、売上・会計済み/未会計・人気メニューを確認 |

- 品切れ・受付停止の切り替えは、お客様が開いているメニュー画面にすぐ反映されます（カートに入っていた料理が売り切れたら、カートから外してお知らせします）。
- ラストオーダー（21:30）を過ぎると、お客様の画面に案内が出て、注文できなくなります。
- 会計済みの注文は取り消せません。返金するときは、先に会計を取り消してください。

## 本番環境での運用

### Docker で動かす（推奨）

```bash
KITCHEN_KEY='推測されにくい長い文字列' docker compose up -d
```

- DB とバックアップは `order-data` ボリュームの `/data` に保存されます。
- タイムゾーンは `Asia/Tokyo` に設定済みです（日付の切り替わりと営業時間の判定に使います）。
- コンテナは root 以外のユーザーで動き、`/healthz` で死活監視されます。

### HTTPS について

お客様のスマホは、インターネットや店内 Wi‑Fi を通じて接続します。**本番では必ず HTTPS で公開してください。** nginx や Caddy などのリバースプロキシで HTTPS を終端し、このアプリには `TRUST_PROXY=true` を設定します。

店内LANだけで HTTP のまま動かす場合は、`SECURE_COOKIES=false` を設定してください。設定しないと、キッチン画面にログインできません（ログイン用の Cookie が HTTPS 専用になるため）。

### Docker を使わない場合

```bash
NODE_ENV=production KITCHEN_KEY='推測されにくい長い文字列' npm start
```

本番モード（`NODE_ENV=production`）では、次のように動作が変わります。
- `KITCHEN_KEY` が未設定、または12文字未満の場合は**起動しません**。
- 営業時間のチェック、Cookie の Secure 属性、JSON形式のログが有効になります。

### バックアップ

- 起動時と、その後24時間ごとに、自動で `data/backups/orders-日時.db` を作成します。古いものから削除し、14件を残します。
- 手動でバックアップするには `npm run backup` を実行します。サーバーの稼働中でも安全に実行できます。
  Docker で動かしている場合は、`docker compose exec app node scripts/backup.js` を実行します（イメージには npm を入れていないため）。
- 復元するときは、サーバーを止めてからバックアップファイルを `data/orders.db` にコピーします。
- バックアップは同じディスク上に作られます。ディスクの故障に備えて、定期的に別の場所（クラウドストレージなど）にもコピーしてください。

### ログと監視

- ログは標準出力に出ます。本番では1行1件のJSON形式です。注文・状態変更・会計・ログイン失敗・エラー、APIへのリクエスト（処理時間つき）を記録します。
- `GET /healthz` で、DBが応答するかとアプリのバージョンを確認できます。外形監視サービスに登録してください。

## 設定（環境変数）

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `NODE_ENV` | — | `production` にすると本番モード |
| `KITCHEN_KEY` | `kitchen1234`（開発時のみ） | キッチン・レジ画面のログインキー。本番では12文字以上が必須 |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | 待ち受けポートとアドレス |
| `DATA_DIR` | `data` | DB とバックアップの保存先 |
| `DB_FILE` | `$DATA_DIR/orders.db` | DBファイル |
| `BACKUP_DIR` | `$DATA_DIR/backups` | バックアップの保存先 |
| `BACKUP_INTERVAL_HOURS` | `24` | 自動バックアップの間隔（`0` で無効） |
| `BACKUP_KEEP` | `14` | 残すバックアップの数 |
| `ORDER_HOURS` | 本番: `on` / 開発: `off` | 営業時間外・ラストオーダー後の注文を断る |
| `SECURE_COOKIES` | 本番: `true` / 開発: `false` | ログイン Cookie を HTTPS 専用にし、HSTS を送る |
| `TRUST_PROXY` | `false` | リバースプロキシの `X-Forwarded-For` を信用する（回数制限をお客様ごとに数えるため） |
| `SESSION_HOURS` | `12` | スタッフのログインの有効時間 |
| `LOG_FORMAT` | 本番: `json` / 開発: `pretty` | ログの形式 |
| `RATE_LIMIT_SCALE` | `1` | 脆弱性スキャン専用。回数制限を何倍に緩めるか（1〜1000）。本番では使用不可 |

営業時間・ラストオーダー・テーブル数・税率は [server/seed.js](server/seed.js) の `SHOP` で設定します。

## セキュリティ

| 対策 | 内容 |
| --- | --- |
| 金額の改ざん防止 | 金額はすべてサーバーで計算し直します。お客様の端末から送られた金額は使いません |
| スタッフ認証 | キーでログインすると、HttpOnly・SameSite=Strict の Cookie を発行します。キーはブラウザに保存せず、URLにも載せません。DBにはトークンのハッシュだけを保存します |
| 総当たり対策 | ログインは、1つのIPアドレスから10分間に10回まで |
| CSRF対策 | Cookie で認証する更新操作は、別サイトからのリクエストを拒否します |
| いたずら注文対策 | 注文数を制限します（1テーブル10分20件、1つのIPアドレスから10分120件）。同じ店内Wi‑Fiから多くのお客様が注文しても足りるように設定しています |
| 接続数の上限 | リアルタイム接続の総数と、1つのIPアドレスからの数に上限があります |
| ブラウザの保護 | CSP、X-Frame-Options、nosniff、Referrer-Policy、Permissions-Policy、HSTS（HTTPS時）を送ります |
| 入力チェック | 商品・オプション・数量・テーブル番号・受け取り時間・文字数をサーバーで検証します。表示時はすべてエスケープします |
| 誤操作の防止 | 会計済みの注文は取り消せません。注文の状態は決められた順にしか変わりません |

### セキュリティ検査（SAST・DAST）

GitHub Actions で、Semgrep（SAST）・Trivy（コンテナ）・OWASP ZAP（DAST）を自動実行します。対象・CI を止める条件・対応期限・誤検知の扱いは [docs/security-testing.md](docs/security-testing.md) を見てください。API の仕様は [docs/openapi.yaml](docs/openapi.yaml) です。

`RATE_LIMIT_SCALE` は**脆弱性スキャン専用**の設定です（回数制限を緩めます）。本番モードでは設定すると起動しません。

## 季節メニュー

| 季節 | 期間 | フェア名 | 限定メニュー |
| --- | --- | --- | --- |
| 🌸 春 | 3〜5月 | 春の彩りフェア | 桜えびと菜の花のペペロンチーノ、苺のティラミス ほか 5品 |
| ☀️ 夏 | 6〜8月 | 夏のさっぱりフェア | フルーツトマトの冷製カッペリーニ、桃とブッラータ ほか 5品 |
| 🍁 秋 | 9〜11月 | 秋の味覚フェア | ポルチーニのタリアテッレ、モンテビアンコ、ノヴェッロ ほか 7品 |
| ❄️ 冬 | 12〜2月 | 冬のあったかフェア | 牛ほほ肉の赤ワイン煮込み、牡蠣のピッツァ、ホットワイン ほか 6品 |

- 季節は日付から自動で判定します。通年メニュー（30品）は一年中表示されます。
- フェアを早めに始めたいときは、「メニュー管理」→「季節メニュー」で季節を固定できます。
- 期間外の季節メニューはお客様に表示されず、注文もできません。

## 料理画像

- 今は、全53品のイラスト（SVG）を表示しています。料理の種類ごとに描き方を決めて作ったものです（`npm run images:illustrations`）。
- 写真風の画像は、画像生成AI（Google Gemini または OpenAI）で作れます。生成には1枚ごとに API の利用料金がかかります。
  ```bash
  npm run images:photos -- --dry-run              # プロンプトの確認だけ（APIは呼ばない・無料）
  GEMINI_API_KEY=... npm run images:photos        # Gemini で、まだ写真がない料理を生成
  GEMINI_API_KEY=... npm run images:photos -- --only=p1,s1
  OPENAI_API_KEY=sk-... npm run images:photos     # OpenAI で生成
  ```
- キーは、リポジトリ直下の `.env` に `GEMINI_API_KEY=...` と書いておくこともできます（`.env` は Git と Docker イメージに入りません）。
- Gemini の画像は、macOS の `sips` で中央を4:3に切り抜き、`cwebp`（`brew install webp`）で WebP にします。モデルは `IMAGE_MODEL` で変えられます。
- API を使わずに、Gemini アプリなどで作った画像を取り込むこともできます。[docs/photo-prompts.md](docs/photo-prompts.md) のプロンプトを順に使って画像を保存し、まとめて取り込みます（4:3に切り抜いて WebP にします。元の画像は変えません）。
  ```bash
  npm run images:import -- --from=~/Downloads --ids=p1,s1,d1
  ```
- 写真は `public/images/photos/<商品ID>.webp` に保存され、イラストより優先して表示されます。お店で撮った写真を同じ名前で置いても反映されます。
- AIの画像は実物と異なることがあるため、メニューに「写真・イラストはイメージです」と表示しています。実物と大きく違う画像は差し替えてください。

## 英語対応

- 端末の言語が日本語以外なら、自動で英語になります。画面上の「🌐 English」ボタンや、URLの `?lang=en` でも切り替えられます。
- 英語の料理名・説明・オプション名は [server/content-en.js](server/content-en.js) にあります。メニューを追加したら、ここにも英語を足してください。
- キッチン画面と伝票は、英語で注文されても日本語で表示されます。

## アレルギー表示

- 全メニューと有料トッピングに、特定原材料8品目（卵・乳・小麦・えび・かに・くるみ・そば・落花生）の情報を持たせています。
- お客様は「アレルギーで絞り込む」で食材を選ぶと、その食材を含むメニューを非表示にできます。商品の詳細画面にも表示します。
- 選んだ食材は、カートで「アレルギーをキッチンに伝える」にしておくと（既定）、注文に付いてキッチンの注文カードに「⚠️ アレルギー：卵・乳」と出ます。送る前の確認画面にも出ます。
- 「含む可能性（同じ油・器具）」は、`server/seed.js` の `ITEM_MAY_CONTAIN` に料理ごとに書けます。書いていない料理は「お店で確認中」と表示します（「なし」とは表示しません）。既に使っている DB には、書き足しただけでは反映されません（`ITEM_ALLERGENS` と同じ）。

> ⚠️ **同梱のアレルギー情報はサンプルです。** お店で使う前に、必ず実際のレシピと仕入れ先の規格書で確認し、[server/seed.js](server/seed.js) の `ITEM_ALLERGENS` を修正してください。誤った表示は健康被害につながります。

## 想定規模と性能

1日200名（ランチのピーク時に数十名が同時に注文）を想定しています。以下はテストでの実測値です（Apple Silicon の Mac）。

| 状況 | 結果 |
| --- | --- |
| 200名が同時に注文 | 全件受け付け、二重注文・注文番号の欠番なし（約0.2秒） |
| 50名が同時に注文 | 1件あたり約20ms |
| メニューの転送量 | 14.6KB → 3.5KB（Brotli 圧縮） |

- お客様の端末は、注文ごとにIDを付けて送ります。通信が切れても自動で再送し、サーバーは同じIDの注文を1件として扱うので、二重注文になりません。
- 画面のファイルは圧縮して ETag 付きで配信します。変更がなければ再送しません。
- 1日数千件や複数店舗の規模になったら、PostgreSQL などのデータベースサーバーへの移行を検討してください。

### お昼の繁忙期の負荷試験

ペルソナ10人（[docs/personas.md](docs/personas.md) の5人×2組）とほかのお客様が同時に注文し、キッチンが調理を進める場面を、時間を早送りして再現します。途中で売り切れと注文の受付停止も起こします。**テスト用の DB で動かしたサーバーにだけ実行してください。**

```bash
npm run load:lunch -- --url=http://localhost:3117 --key=<KITCHEN_KEY> --crowd=30 --speed=30
```

`--crowd` はペルソナ以外のお客様の人数、`--speed` は早送りの倍率（30なら90分を3分）、`--ip=mobile` は一人ずつ別のIP（サーバーを `TRUST_PROXY=true` で起動）、`--ip=wifi` は全員が店の Wi‑Fi（同じIP）です。2026-12-06 の結果（Apple Silicon の Mac）：

| 場面 | 注文 | 同時に調理中（最大） | 注文の応答 p95 | 状態の通知 p95 | 5xx・二重注文・欠番 |
| --- | --- | --- | --- | --- | --- |
| 通常のランチ（10人＋30人、店の Wi‑Fi） | 67件 | 45件 | 10ms | 8ms | なし |
| 3倍の混雑（10人＋90人、別々のIP） | 157件 | 124件 | 8ms | 8ms | なし |

- 時間を早送りしても、回数制限（10分あたり1IP 120件）は実時間で数えます。早送りの倍率を上げて店の Wi‑Fi で試すと、実際より早く制限に達します。実際のランチ（16卓、90分で70件前後）では、1つのIPからの注文は10分あたり十数件です。

## 開発

```bash
npm run dev      # ファイルを保存すると自動で再起動
npm test         # テスト（DBはメモリ上に作るので、実データには影響しません）
npm run check    # 構文チェック + テスト（push の前に必ず。CI と同じ）
npm run persona:run -- --url=http://localhost:3117 --key=<KITCHEN_KEY>   # ペルソナ5人の台本を API で流す（テスト用サーバーにだけ）
npm run backup   # 手動バックアップ
npm run reset-db # DBを削除（次回起動時に初期メニューで作り直す）
```

**CI（GitHub 上での自動テスト）**：GitHub に push すると、GitHub Actions が Node 22・24・26（26 は本番の Docker イメージと同じ版）でのテスト、Docker イメージのビルド、起動確認を自動で行います（[.github/workflows/ci.yml](.github/workflows/ci.yml)）。あわせて Semgrep・Trivy・OWASP ZAP・CodeQL のセキュリティ検査も走ります（[.github/workflows/security.yml](.github/workflows/security.yml)）。手元で Semgrep を CI と同じ条件で動かすには次のとおりです。

```bash
semgrep scan --metrics=off --exclude test --config .semgrep/ --config p/secrets --error --quiet
```

**毎日の改善**：ペルソナでのテスト → バックログ → 改善 → PR → CI 合格 → マージを毎日1回まわしています。進め方は [CLAUDE.md](CLAUDE.md) と `.claude/skills/` にあります。

**メニューの変更**：[server/seed.js](server/seed.js) を編集して `npm run reset-db` を実行します。既存のDBは起動時に自動で新しい形式へ移行されます。注文履歴、変更した価格、品切れの状態は残ります。

```
server/
  index.js       起動・設定の検証・自動バックアップ・停止処理
  app.js         HTTPサーバー、API、認証、回数制限、リアルタイム通知（SSE）、静的ファイル配信
  service.js     メニュー・注文・会計・受付状況・セッションの処理
  db.js          テーブル定義と自動移行
  seed.js        店舗設定・初期メニュー・アレルギー情報・スタッフ呼び出しの用件
  content-en.js  メニューの英語表記
  config.js      環境変数の読み込みと検証
  http-utils.js  セキュリティヘッダー、回数制限、圧縮
  logger.js      構造化ログ
  backup.js      バックアップ
public/
  index.html, app.js, styles.css   お客様画面
  i18n.js                          お客様画面の文言（日本語・英語）
  search-text.js                   メニュー検索の文字の揃え方・英単語の語頭の判定
  allergy-search.js                アレルギーの言葉（「卵なし」「egg free」）での検索
  allergy-note.js                  「含む可能性」の判定と、キッチンに伝えるアレルギー
  upsell.js                        「一緒にいかが？」のおすすめと理由
  order-watch.js                   注文状況を離れたときの「できあがり」の帯
  net.js                           通信（失敗の扱い・再送・常時接続）
  nav.js                           「戻る」で重ねた画面だけを閉じる
  kitchen.html, kitchen.js, kitchen.css   キッチン画面
  kitchen-tally.js                 キッチンの「いま作るもの」（料理ごとの合計）
  manifest.webmanifest, icon.svg   PWA設定
  images/dishes/                   料理のイラスト（SVG）
  images/photos/                   料理の写真（置くとイラストより優先）
test/
  api.test.js         注文・季節・負荷・取り消し・品目ごとの「できた」
  production.test.js  セキュリティ・運用
  insights.test.js    料理画像・英語表記・できあがり目安・スタッフ呼び出し・検索・おすすめ・キッチンの合計
scripts/
  backup.js             手動バックアップ（npm run backup）
  make-illustrations.js 料理のイラストを作る（npm run images:illustrations）
  generate-photos.js    画像生成AI（Gemini・OpenAI）で料理の写真を作る（npm run images:photos、APIキーが必要）
  import-photos.js      保存した画像を料理の写真として取り込む（npm run images:import）
  load-lunch.js         お昼の繁忙期の負荷試験（npm run load:lunch、テスト用サーバーにだけ実行）
  persona-run.js        ペルソナ5人の台本（npm run persona:run、テスト用サーバーにだけ実行）
  kitchen-fill.js       キッチンの見やすさを測るための決まった50件の注文（テスト用サーバーにだけ実行）
  scan-spec.rb          ZAP の API スキャン用に docs/openapi.yaml を加工する（CI で使用）
docs/
  openapi.yaml          API の仕様
  security-testing.md   セキュリティ検査（SAST・DAST）の説明
  research.md           国内外のモバイルオーダーの調査と改善点
  personas.md           テストに使うお客様のペルソナ（5人）
  roadmap.md            製品ロードマップ（毎週土曜に見直す）
  backlog.md            改善のバックログ（完了したものは backlog-done.md）
  photo-prompts.md      料理写真を作るためのプロンプト
.github/workflows/      CI（ci.yml）とセキュリティ検査（security.yml）
.semgrep/, .zap/        Semgrep の自作ルールと ZAP の判定ルール
CLAUDE.md               Claude Code 向けのプロジェクトのルールと作業手順
```

## API

🔑 はスタッフ認証が必要です。ログイン Cookie か `X-Kitchen-Key` ヘッダー（外部システム連携用）で認証します。

| メソッド | パス | 説明 |
| --- | --- | --- |
| GET | `/healthz` | 死活監視 |
| GET | `/api/menu` | メニュー・オプション・アレルギー・季節・受付状況 |
| GET | `/api/menu/events` | 品切れ・受付状況・季節が変わったことのリアルタイム配信（SSE。受けたら `/api/menu` を読み直す） |
| POST | `/api/orders` | 注文作成（金額はサーバーで計算。同じ `requestId` の再送は既存の注文を返す） |
| GET | `/api/orders/:publicId` | 注文状況 |
| GET | `/api/orders/:publicId/events` | 注文状況のリアルタイム配信（SSE） |
| POST | `/api/orders/:publicId/cancel` | お客様による取り消し（`received` のうち、会計前の注文だけ。調理が始まっていたら 409） |
| POST | `/api/calls` | スタッフ呼び出し `{ "tableNo": 5, "reason": "water" }` |
| POST | `/api/kitchen/login` / `logout` | スタッフのログイン `{ "key": "..." }` / ログアウト |
| GET | `/api/kitchen/me` | ログイン中かの確認 🔑 |
| GET | `/api/kitchen/events` | 新しい注文・状態変更・会計・受付状況のリアルタイム配信（SSE） 🔑 |
| GET | `/api/kitchen/orders?scope=active\|all` | 本日の注文 🔑 |
| PATCH | `/api/kitchen/orders/:id` | 状態変更 `{ "status": "cooking" }` 🔑 |
| PATCH | `/api/kitchen/orders/:id/lines/:lineId` | 品目ごとの「できた」 `{ "done": true }`（全部できると注文が `ready` になる） 🔑 |
| GET | `/api/kitchen/calls` | 未対応のスタッフ呼び出し 🔑 |
| POST | `/api/kitchen/calls/:id/handle` | 呼び出しを対応済みにする 🔑 |
| GET | `/api/kitchen/bills` | 未会計の注文（テーブルごと） 🔑 |
| POST | `/api/kitchen/bills/settle` | 会計済みにする `{ "orderIds": [1,2] }`（取り消しは `"settled": false`） 🔑 |
| GET / PATCH | `/api/kitchen/ordering` | 受付状況の取得 / 一時停止 `{ "paused": true, "message": "..." }` 🔑 |
| PATCH | `/api/kitchen/items/:id` | 品切れ `{ "soldOut": true }` 🔑 |
| GET | `/api/kitchen/menu` | 全季節の全メニュー 🔑 |
| PATCH | `/api/kitchen/settings` | 季節 `{ "seasonMode": "auto" \| "spring" \| "summer" \| "autumn" \| "winter" }` 🔑 |
| GET | `/api/kitchen/summary` | 本日の売上・会計済み/未会計・人気メニュー 🔑 |

注文の状態は `received`（受付）→ `cooking`（調理中）→ `ready`（提供待ち）→ `served`（提供済み）と進みます。`received` と `cooking` の注文は `cancelled`（取消）にもできます。

```json
{
  "mode": "eatin",
  "tableNo": 5,
  "customerName": "山田",
  "note": "取り皿を2枚",
  "requestId": "3f9c2a7e5b1d4c8e9a0b6d2f4e8c1a7b",
  "lines": [{ "itemId": "p1", "qty": 1, "options": { "pizzaSize": [1], "pizzaTopping": [1] } }]
}
```

`options` には、オプションごとに選んだ選択肢の番号（0から数える）を配列で指定します。

## 導入前チェックリスト

コードでは対応しきれない、お店側で必要な準備です。

- [ ] **アレルギー情報**を実際のレシピで確認・修正した
- [ ] **料理画像**を実物と見比べた（写真生成をした場合、または店舗の写真に差し替えた場合も）
- [ ] **英語の料理名・説明**をネイティブの方に確認してもらった
- [ ] **メニュー・価格・営業時間・テーブル数**を実際のものに変えた（[server/seed.js](server/seed.js)）
- [ ] **HTTPS** で公開し、`KITCHEN_KEY` を推測されにくい値にした
- [ ] 卓上の**QRコード**（`?table=番号` 付きのURL）を印刷した
- [ ] **バックアップ**を別の場所にも保存する仕組みを作った
- [ ] `/healthz` を**外形監視**に登録した
- [ ] お客様の個人情報（お名前・ご要望）の扱いについて、**プライバシーポリシー**を用意した
- [ ] 主要な機種（iPhone / Android）の**実機**で、注文から会計まで試した
- [ ] スタッフに、受付停止・お会計・取消の**操作**を説明した
