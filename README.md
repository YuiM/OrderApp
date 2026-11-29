# Trattoria Sole モバイルオーダー

イタリアンレストラン向けのモバイルオーダーシステムです。

- **お客様画面**（スマホ向け）：メニュー閲覧 → オプション選択 → カート → 注文 → 調理状況をリアルタイム表示
- **キッチン画面**（タブレット・PC向け、スマホでも利用可）：新しい注文を通知音つきでリアルタイム受信、調理状況の更新、品切れ管理、本日の売上集計
- **バックエンド**：Node.js + SQLite（Node 標準機能のみ使用。`npm install` は不要です）

## 必要なもの

- Node.js **22.13 以上**（推奨 24 以上）

```bash
node -v
```

## 起動方法

```bash
npm start
```

起動すると次のURLが表示されます。

| 画面 | URL |
| --- | --- |
| お客様画面 | http://localhost:3000/?table=1 |
| キッチン画面 | http://localhost:3000/kitchen（初期キー：`kitchen1234`） |

開発中は、ファイルを保存するとサーバーが自動で再起動する次のコマンドが便利です。

```bash
npm run dev
```

### 実際のスマホで試す

Mac とスマホを同じ Wi‑Fi に接続し、起動時に表示される「スマホから」のURL（例：`http://192.168.x.x:3000/?table=1`）をスマホのブラウザで開きます。
卓上QRコードには `?table=テーブル番号` 付きのURLを埋め込む想定です。

## 設定（環境変数）

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `PORT` | `3000` | 待ち受けポート |
| `HOST` | `0.0.0.0` | 待ち受けアドレス（`127.0.0.1` にすると自分のPCからのみ接続できます） |
| `KITCHEN_KEY` | `kitchen1234` | キッチン画面のログインキー（**必ず変更してください**） |
| `DB_FILE` | `data/orders.db` | SQLite データベースファイル |

```bash
KITCHEN_KEY=my-secret PORT=8080 npm start
```

## その他のコマンド

```bash
npm test
```

API のテスト（注文作成、価格の再計算、入力チェック、状態の変更、リアルタイム通知、品切れ、売上集計）を実行します。テスト用のDBはメモリ上に作るため、本番DBには影響しません。

```bash
npm run reset-db
```

DB を削除します。次回起動時に初期メニューで作り直されます。メニューを変更したときに使います。

## メニューの変更

[server/seed.js](server/seed.js) を編集して `npm run reset-db` → `npm start` を実行します。
店舗名・営業時間・テーブル数・税率も同じファイルで変更できます。

## 構成

```
server/
  index.js     起動スクリプト（ポート・DB・キーの設定）
  app.js       HTTPサーバー、APIの振り分け、リアルタイム通知（SSE）、静的ファイル配信
  service.js   メニュー・注文の処理（入力チェック、価格のサーバー側再計算、状態の変更）
  db.js        SQLite のテーブル定義と初期データ投入
  seed.js      店舗設定と初期メニュー
public/
  index.html / app.js / styles.css        お客様画面
  kitchen.html / kitchen.js / kitchen.css キッチン画面
test/
  api.test.js  APIテスト（node:test）
data/
  orders.db    実行時に作成（git管理外）
```

## API

| メソッド | パス | 説明 |
| --- | --- | --- |
| GET | `/api/menu` | メニュー・オプション・店舗情報 |
| POST | `/api/orders` | 注文作成（価格はサーバー側で再計算） |
| GET | `/api/orders/:publicId` | 注文状況の取得 |
| GET | `/api/orders/:publicId/events` | 注文状況のリアルタイム配信（SSE） |
| GET | `/api/kitchen/orders?scope=active\|all` | 本日の注文一覧 🔑 |
| PATCH | `/api/kitchen/orders/:id` | 状態変更 `{ "status": "cooking" }` 🔑 |
| PATCH | `/api/kitchen/items/:id` | 品切れの切り替え `{ "soldOut": true }` 🔑 |
| GET | `/api/kitchen/summary` | 本日の売上集計 🔑 |
| GET | `/api/kitchen/events?key=...` | 新しい注文・状態変更のリアルタイム配信（SSE） 🔑 |

🔑 はキッチン用キーが必要です（`X-Kitchen-Key` ヘッダー）。

注文の状態は `received`（受付）→ `cooking`（調理中）→ `ready`（提供待ち）→ `served`（提供済み）と進みます。`received` と `cooking` の注文は `cancelled`（取消）にもできます。

### 注文リクエストの例

```json
{
  "mode": "eatin",
  "tableNo": 5,
  "payment": "レジでお支払い",
  "customerName": "山田",
  "note": "取り皿を2枚",
  "lines": [
    { "itemId": "p1", "qty": 1, "options": { "pizzaSize": [1], "pizzaTopping": [1] } }
  ]
}
```

`options` は、オプショングループごとに選んだ選択肢の番号（0 から始まる）を配列で指定します。

## 本番運用前に必要なこと

これはローカル検証用の構成です。実際の店舗で使う場合は、次の対応を検討してください。

- **決済連携**：支払い方法は選択肢として記録するだけで、実際の決済は行いません
- **HTTPS 化**と、`KITCHEN_KEY` を推測されにくい値にすること
- **スタッフ認証の強化**：現在は共有キー1つでログインします
- 管理画面からのメニュー編集機能
