# セキュリティ検査（SAST・DAST）の運用ルール

このアプリでは、ソースコードの静的検査（SAST）、Docker イメージの検査、動いているアプリへの検査（DAST）を GitHub Actions で自動実行します。設定は [.github/workflows/security.yml](../.github/workflows/security.yml) にあります。

## 検査の一覧

| 種類 | ツール | 何を調べるか | いつ動くか | CI を止める条件 |
| --- | --- | --- | --- | --- |
| SAST | Semgrep（公開ルール） | JavaScript・Node.js の脆弱性パターン、OWASP Top 10、秘密情報の混入 | PR・main への push・週1回 | 秘密情報（p/secrets） |
| SAST | Semgrep（自作ルール） | このアプリ特有の危険な書き方（下記） | 同上 | 1件でも見つかったら |
| コンテナ | Trivy | Docker イメージ（node:24-alpine）の既知の脆弱性 | 同上 | 修正版のある CRITICAL |
| DAST（受動） | OWASP ZAP ベースライン | ヘッダー・Cookie・情報の露出など。通信を観察するだけで攻撃はしない | 同上 | [.zap/rules.tsv](../.zap/rules.tsv) で FAIL にした項目 |
| DAST（能動） | OWASP ZAP API スキャン | XSS・SQLインジェクション・パストラバーサルなどを実際に試す。スタッフ用APIも認証して検査 | 週1回（月曜3:00）・手動 | 同上 |
| 依存関係 | Dependabot | GitHub Actions と Docker の元イメージの更新 | 週1回（公開から7日後に提案） | — |
| 秘密情報 | GitHub シークレットスキャン | キーやトークンの push を防ぐ | push のたび | push を拒否 |

結果は、GitHub の **Security タブ → Code scanning** に表示されます（Semgrep と Trivy）。ZAP のレポートは、ワークフロー実行ページの **Artifacts**（`zap-baseline-report`・`zap-api-report`）からダウンロードできます。

## 自作ルール（[.semgrep/app-rules.yml](../.semgrep/app-rules.yml)）

| ルール | 内容 |
| --- | --- |
| `unescaped-text-in-html-template` | 画面のHTMLを組み立てるテンプレート文字列に、`esc()` を通さずに名前・説明・メモなどを埋め込んでいないか。このアプリで最も起きやすい XSS の原因 |
| `dangerous-html-sink` | `insertAdjacentHTML`・`outerHTML`・`document.write`・`eval` などの使用 |
| `sql-built-with-template` | SQL を `${...}` で組み立てていないか（値はプレースホルダ `?` で渡す） |
| `response-without-security-headers-bypass` | `app.js` 以外で HTTP サーバーを作っていないか（ヘッダー・認証・回数制限を通らなくなるため） |

ルールが正しく動くことは、危険な書き方と安全な書き方を混ぜたサンプルで確認しています（危険な5件を検出、安全な3件は検出しない）。

## 見つかったときの対応期限

| 重大度 | 例 | 対応期限 |
| --- | --- | --- |
| Critical | 認証の回避、SQLインジェクション、秘密情報の漏えい | 24時間以内に修正またはサービス停止を判断 |
| High | XSS、権限のない操作ができる | 7日以内 |
| Medium | セキュリティヘッダーの不備、情報の露出 | 30日以内 |
| Low / 情報 | ベストプラクティスとの差 | 次の改善のときに検討 |

## 誤検知・受け入れの扱い

- **Semgrep**：該当行の上に `// nosemgrep: ルールID -- 理由` を書きます。**理由のない除外は禁止**です。
- **ZAP**：[.zap/rules.tsv](../.zap/rules.tsv) に `ルールID<TAB>IGNORE または WARN<TAB>理由` を書きます。
- **Trivy**：修正版がないものは表示しない設定です（`ignore-unfixed`）。受け入れる場合は `.trivyignore` に CVE 番号と理由を書きます。
- 除外の追加は、必ずPRのレビューで確認します。

## 実施済みの検査結果（2026-11-30、手元の Docker で実行）

| 検査 | 結果 | 対応 |
| --- | --- | --- |
| Semgrep（公開ルール＋自作ルール） | アプリのコードに指摘なし。Actions の SHA 固定後は、全ルールで指摘 0 件 | 初回に、絵文字をエスケープせずにHTMLへ埋め込んでいた8箇所を検出して修正済み |
| Trivy（Docker イメージ） | 初回：HIGH 6件 → 対応後：HIGH・CRITICAL 0件（Alpine の MEDIUM 7・LOW 4 は報告のみ） | HIGH はすべて、元イメージに同梱の npm 内部のライブラリ（undici・brace-expansion）。アプリは npm を使わないため、npm・yarn・corepack をイメージから削除 |
| ZAP ベースライン（本番モード） | FAIL 0・WARN 1（受け入れ済みの CSP `unsafe-inline`）・PASS 67 | 初回の指摘を受けて Cross-Origin-Embedder-Policy ヘッダーを追加 |
| ZAP API スキャン 1/2（お客様向け） | FAIL 0・サーバーエラー 0。注文625件を実際に作成、攻撃を含む804件は入力チェックで拒否 | — |
| ZAP API スキャン 2/2（全API・スタッフ認証あり） | FAIL 0・サーバーエラー 0 | — |
| 保存型XSSの確認（ブラウザ） | ZAP が保存した攻撃文字列（`<scrIpt>alert(1)</scRipt>`、`<svg onload=alert(1)>` など191件）を含む625件をキッチン画面に表示 → スクリプトの実行 0件、要素の埋め込み 0件、文字として表示 | — |

### スキャンを「浅く」しないための工夫

初回の API スキャンは FAIL 0 でしたが、ログを確認すると**注文が1件も作られていない**ことが分かりました。原因と対策は次のとおりです。

1. **ZAP が「注文受付の一時停止」API を実行し、以降の注文がすべて断られていた** → お客様向けAPIと全APIの2回に分け、それぞれ新しいDBのアプリで検査
2. **ZAP は仕様書の例（example）を使わず値を自作するため、商品IDが存在せず、すべて入力チェックで弾かれていた** → [scripts/scan-spec.rb](../scripts/scan-spec.rb) で、スキャン用に商品IDやテーブル番号を実在する値に絞る
3. **ZAP が同じ requestId を使い回し、二重注文防止で既存の注文が返っていた** → スキャン用の仕様書では requestId を外す
4. **仕様書に足した項目で、また注文が0件になっていた（2026-12-27）**：ZAP は真偽値をいつも true で送り（`sharedCart` → 409）、本文を ISO-8859-1 で送るので日本語が「?」になる（`allergies` → 400）→ この2つもスキャン用の仕様書から外す。外した項目は ZAP では検査されないので、単体テストで確かめる

仕様書の注文の項目を変えたときは、`test/scan-spec.test.js` が ZAP と同じ決め方の注文を送り、断られるようになっていないかを PR ごとに確かめます。

CI でも、スキャン中に注文が50件以上作られたか（検査の深さ）と、サーバーエラーが0件かを自動で確認します。**「FAIL 0」だけで安心せず、攻撃が奥まで届いたかを確かめる**ことが重要です。

## 判断が必要な事項

1. ~~**GitHub Actions の SHA 固定**~~ → **対応済み（2026-11-30）**。すべての Action をコミットの SHA で固定しました（`uses: 名前@SHA # 版`）。Dependabot が版の更新を、SHA ごと提案します。
2. **CodeQL の有効化**：GitHub の設定（Settings → Code security → CodeQL analysis → Default）。公開リポジトリなので無料です。Semgrep と見つけ方が違うため併用を推奨します。
3. **Dependabot アラートの有効化**：GitHub の設定（Settings → Code security）。
4. **PRのマージを止める条件**：今は上表のとおりです。main ブランチの保護ルールで、この Security ワークフローの成功を必須にするかを決めます。
5. **外部の専門家による診断**：本番公開前に、ペネトレーションテスト（認証・権限・業務ロジックを含めた手動診断）を推奨します。自動検査では、業務ロジックの不備（例：他人の注文を操作できる）は見つけにくいためです。

## ローカルで実行する

```bash
brew install semgrep
semgrep scan --config .semgrep/ --config p/javascript --config p/nodejs --config p/owasp-top-ten --config p/secrets --exclude test .
```

ZAP と Trivy は Docker が必要です（Mac では `brew install colima docker && colima start` で使えます）。

```bash
docker build -t order-app:scan .
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy image --severity HIGH,CRITICAL order-app:scan
```
