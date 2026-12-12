# CLAUDE.md

イタリアンレストラン「Trattoria Sole」のモバイルオーダー。お客様画面（スマホ）、キッチン画面（タブレット）、API を1つの Node.js サーバーで動かす。仕様は [README.md](README.md)、API は [docs/openapi.yaml](docs/openapi.yaml)、セキュリティ検査は [docs/security-testing.md](docs/security-testing.md)。

ユーザーとのやり取りは日本語で行う。

## 構成

- `server/`：`index.js`（起動）、`app.js`（HTTP・API・認証・回数制限・SSE）、`service.js`（メニュー・注文・会計の処理）、`db.js`（テーブル定義と自動移行、`DB_VERSION`）、`seed.js`（店舗設定・メニュー・アレルギー）、`content-en.js`（英語のメニュー表記）、`config.js`（環境変数）
- `public/`：お客様画面 `index.html` / `app.js` / `i18n.js` / `styles.css`、キッチン画面 `kitchen.*`。ビルドなしの素の JavaScript
- `test/`：`node --test`。DB はメモリ上に作るので実データに触れない
- `.github/workflows/`：`ci.yml`（Node 22/24/26 のテスト、Docker）、`security.yml`（Semgrep、Trivy、OWASP ZAP）

## コマンド

```bash
npm run dev      # 開発サーバー（http://localhost:3000、保存で再起動）
npm test         # テスト
npm run check    # 全ファイルの構文チェック + テスト
npm run reset-db # data/ の DB を削除（seed.js を変えたとき）
```

## 守ること

- **npm の依存を増やさない**。Node.js の標準機能（`node:http`、`node:sqlite` など）だけで作る
- **画面に入れる文字は必ず `esc()` を通す**（料理名・絵文字・お客様の入力・サーバーのエラー文も）。Semgrep の自作ルールが CI で検査する
- **金額・在庫・受付可否はサーバーで決める**。クライアントから来た価格は使わない（`service.js` の `priceOrder`）
- **SQL はプレースホルダを使う**。どうしても検査の除外が必要なときは `// nosemgrep: ルールID -- 理由` と理由を書く
- **お客様向けの文言は日本語と英語の両方を `public/i18n.js` に足す**。メニューの英語は `server/content-en.js`
- **テーブルや列を変えたら `db.js` の移行処理を足し、`DB_VERSION` を上げる**。既存の DB が起動時に移行できること
- 新しい API のエラーには `code` を付け、お客様画面では `err.<code>` の文言で出す
- 本番の安全装置（既定の `KITCHEN_KEY` で起動しない、`RATE_LIMIT_SCALE` は本番で使えない など）を弱めない
- GitHub Actions は SHA で固定する（`uses: owner/action@<SHA> # vX.Y.Z`）

## 手元での動作確認

- テスト用サーバーは**一時フォルダの DB と 3117 番ポート**で動かし、`data/` の DB は使わない。3100 番はこの Mac の別アプリが使っている
  ```bash
  PORT=3117 DATA_DIR=<一時フォルダ> KITCHEN_KEY=<テスト用のキー> BACKUP_INTERVAL_HOURS=0 node server/index.js
  ```
- 内蔵ブラウザで `http://localhost:3117/?table=5`（QR から来たお客様）と `/`（テイクアウトも選べる）の両方を確かめる。キッチンの操作は `X-Kitchen-Key` か `/api/kitchen/login` の Cookie で API を呼ぶ
- 終わったら、自分が起動したプロセスだけを止め、一時フォルダを消す

## 変更の進め方（ブランチから マージまで）

1. **ブランチを作る**：`git switch main && git pull --ff-only` のあと、`feature/…`（機能）、`fix/…`（不具合）、`docs/…`（文書）などで新しいブランチを切る。`main` に直接コミットしない
2. **実装する**：上の「守ること」に沿って変更し、サーバーの振る舞いを変えたら `test/` にテストを足す
3. **確かめる**：`npm run check` が通ること。画面を変えたら、上の手順でブラウザでも確かめる（日本語と英語、スマホ幅）
4. **ユーザーに報告する**：何を変えたか、何を確かめたか、確かめていないことを伝える
5. **コミット・プッシュ**：**ユーザーが「コミット＆プッシュ」と言ってから**行う。メッセージは英語で、1行目に要約、本文に変更点
6. **プルリクエスト**：**ユーザーが「PR作成」と言ってから**、`main` 向けに作る。本文に「What changed / Why / Testing / Notes for reviewers」を書く
7. **CI を確認する**：テスト（Node 22/24/26）、Docker、Semgrep、Trivy、ZAP、CodeQL がすべて通ること。落ちたら原因を直して同じブランチにプッシュする。CI を待つためにポーリングはしない（アプリの Auto-fix が知らせる）
8. **マージ**：**ユーザーが「マージ」と言ってから**、CI が通っていることを確かめて `gh pr merge <番号> --merge --delete-branch --match-head-commit <完全なSHA>`。そのあと手元の `main` を更新し、作業ブランチを消す

GitHub の設定（ブランチ保護など）の変更や、費用がかかる判断はユーザーが決める。勝手に変えない。

## 定期作業

- 毎週月曜 3:00（日本時間）：GitHub Actions で ZAP の本格スキャン（`security.yml`）
- 毎日1回：4アプリ共通の定期タスク `gitapp-daily-improve` が、共通スキル `daily-improve`（`/Users/yuichiromori/GitApp/.claude/skills/daily-improve/`）で毎日の改善を1周回す。土曜の回は週の振り返り（5人全員のテスト、`product-roadmap` でのロードマップ更新、`lunch-rush-test`、スキルの改善）。日程は共通 CLAUDE.md
- 4アプリ共通の決まりは `/Users/yuichiromori/GitApp/CLAUDE.md`

## 自動改善（スキル）

- [docs/personas.md](docs/personas.md)：お客様ペルソナ5人（20代〜50代、男女）
- [docs/backlog.md](docs/backlog.md)：改善バックログ（未着手・PR中）。直った項目と古い根拠は [docs/backlog-done.md](docs/backlog-done.md) に移して、毎回読む量を抑える
- [docs/roadmap.md](docs/roadmap.md)：製品ロードマップ（今週／次の1か月／その先、決めてほしいこと）
- `.claude/skills/persona-test`：ペルソナになりきって注文し、バックログを更新する（コードは変えない）。手で触るのは各ペルソナ1〜2件で、残りは `scripts/persona-run.js`（`npm run persona:run`）の台本で流す。画面は文字で読み、スクリーンショットは見た目を確かめるときだけ縮小して撮る
- `.claude/skills/backlog-sprint`：バックログを整理し、上位を実装して PR を作る
- `.claude/skills/daily-improvement`：その日のペルソナ2人でテストし、ロードマップの「今週」から1〜2件を実装して PR を作る（毎日の入口）
- `.claude/skills/product-roadmap`：5人全員でテストし、1週間をふり返ってロードマップとバックログの順番を見直す（コードは変えない）
- `.claude/skills/lunch-rush-test`：お昼の繁忙期の負荷試験（`scripts/load-lunch.js`、ペルソナ10人＋ほかのお客様）。週1回、土曜の週の振り返りで行う（コードは変えない）
- `.claude/skills/iphone-safari-test`：iOS シミュレータ（iPhone 17 Pro、他のセッションと共有）の Safari で確かめる。終わったら日本語・店内飲食に戻す（コードは変えない）

**ユーザーが「Go」と言ったら**、共通スキル `daily-improve` を OrderApp で1周回す（テストの中身は `daily-improvement` の「Go」の流れ）。流れは「ペルソナ5人のテスト → バックログ整理 → 直して PR を作る → シミュレータテスト（`iphone-safari-test`）→ PR を仕上げる」。負荷試験は Go では行わず、週1回だけ。

**自動改善（毎日の改善と週1のロードマップ）に限り**、上の「変更の進め方」の 5（コミット・プッシュ）と 6（PR 作成）はユーザーに確かめずに進めてよい（2026-12-04・12-05 のユーザーの指示）。**毎日の改善の `daily/` の PR は、CI がすべて合格したら確認なしでマージしてよい**（2026-12-07 のユーザーの指示「毎日改善してマージするまでがタスク」）。土曜の週の振り返りの `weekly/` の PR も同じ（共通 CLAUDE.md の「マージの決まり」）。それ以外の PR は上の「変更の進め方」の 8 のとおりユーザーに聞く。結果は `/Users/yuichiromori/GitApp/daily-reports/` に書く。
