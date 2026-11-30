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

## 実施済みの検査結果（2026-11-30）

- Semgrep の公開ルール（JavaScript・Node.js・OWASP Top 10・秘密情報）と自作ルール：**アプリのコードに指摘なし**
- 自作ルールの初回実行で、絵文字を `esc()` を通さずにHTMLへ埋め込んでいた箇所が見つかり、修正しました（データはサーバー側のメニューなので危険度は低いものの、データが改ざんされた場合に XSS になり得るため）
- 残っている指摘：GitHub Actions を SHA で固定していない（13件）。判断待ち（下記）

## 判断が必要な事項

1. **GitHub Actions の SHA 固定**：タグは後から別のコードに差し替えられるため、乗っ取りの経路になります。Semgrep のルール説明でも trivy-action の乗っ取り事例が挙げられています。少なくとも外部の Action（trivy-action・ZAP）は SHA 固定を推奨します（Dependabot が SHA の更新も提案します）。
2. **CodeQL の有効化**：GitHub の設定（Settings → Code security → CodeQL analysis → Default）。公開リポジトリなので無料です。Semgrep と見つけ方が違うため併用を推奨します。
3. **Dependabot アラートの有効化**：GitHub の設定（Settings → Code security）。
4. **PRのマージを止める条件**：今は上表のとおりです。main ブランチの保護ルールで、この Security ワークフローの成功を必須にするかを決めます。
5. **外部の専門家による診断**：本番公開前に、ペネトレーションテスト（認証・権限・業務ロジックを含めた手動診断）を推奨します。自動検査では、業務ロジックの不備（例：他人の注文を操作できる）は見つけにくいためです。

## ローカルで実行する

```bash
brew install semgrep
semgrep scan --config .semgrep/ --config p/javascript --config p/nodejs --config p/owasp-top-ten --config p/secrets --exclude test .
```

ZAP と Trivy は Docker が必要です。Docker がない環境では CI の結果を見てください。
