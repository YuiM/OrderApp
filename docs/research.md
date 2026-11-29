# 他社のモバイルオーダーから得た気づきと改善

国内外のQRコード・テーブルオーダー（モバイルオーダー）のサービスや調査を参考に、改善点を決めました。
調査では、各社の機能紹介ページ、来店客アンケート、業界記事を読みました。

> 注意：数値の多くは、サービス提供会社が自社で行ったアンケートや宣伝の数字です。独立した研究で確かめられたものではありません。

## 気づきと、このアプリでの対応

| # | 気づき | 根拠 | このアプリでの対応 |
| --- | --- | --- | --- |
| 1 | **料理の写真があると選びやすい** | 来店客の66%が写真付きのメニューを好む（Toast社のアンケート）。写真は初めての料理を選ぶ助けになる（Lightspeed社）。一方で、画像が多いと読み込みが重くなる | 全53品に画像を追加。今は軽いイラスト（1品 約2.6KB）を表示し、画像生成AIで作った写真に差し替えられる。画像は必要になってから読み込む |
| 2 | **文字が小さいことが最大の不満** | 「スマホでは文字が小さくて読みにくい」が26%で最多（Toast社）。QRメニューは「読みにくい」が55%、「面倒」が57%（Technomic社の調査） | 「文字を大きく」ボタンを追加（約15%拡大、設定は端末に保存）。料理の説明文も 12.5px → 13.5px に拡大 |
| 3 | **スタッフを呼べる機能は標準的** | 多くのQRオーダーが、お客様のスマホからスタッフを呼ぶ機能を持つ | 「スタッフを呼ぶ」を追加。用件（お水・取り皿・注文の相談・お会計・その他）を選ぶと、キッチン画面に通知音つきで表示される。同じ用件の連打は1件にまとめる |
| 4 | **追加の注文・ついで買いをその場で勧める** | 画面内でサイドメニューや追加品を提案すると、1回の注文額が上がるとされる（宣伝上の数字） | カートに「一緒にいかがですか？」を追加。飲み物がなければ飲み物、料理があればデザート、デザートがあればエスプレッソを提案し、ワンタップで追加できる |
| 5 | **訪日客には多言語のメニューが必要** | 日本のテーブルオーダーは、多言語対応で言葉の壁と人手不足を補っている。英語表記はPOS各社の比較でも重視されている | 英語に対応。画面の文言、全メニュー、オプション、アレルギー、エラーを翻訳。端末の言語で自動的に切り替わり、ボタンでも切り替えられる。キッチン画面と伝票は日本語のまま |
| 6 | **注文状況の表示は一般的、待ち時間の目安は少ない** | 状況の表示（受付・調理中・完成）は多くのサービスにあるが、待ち時間の目安を出すものは少ない | 料理の種類と厨房の混み具合から、できあがり時間の目安を計算。カートと注文状況の画面に表示し、キッチン画面では目安を過ぎた注文を強調する |
| 7 | **アプリのダウンロードは不要に** | 多くのサービスが「ブラウザで動き、アプリ不要」を強みにしている。QRメニューは不便さから、お店への愛着を下げるという研究もある | 対応済み（ブラウザで動き、ログインも不要）。今回の改善で、迷う場面をさらに減らした |
| 8 | **POSやキッチン機器との連携** | 主要サービスは POS・キッチンモニター・伝票プリンターと連携している | 今回は見送り（専用の機器が必要なため）。キッチン画面は、キッチンモニターとして使える |

## 画像の扱い

- **イラスト**：`npm run images:illustrations` で53品分のSVGを作ります（[scripts/make-illustrations.js](../scripts/make-illustrations.js)）。料理の種類ごとに描き方を決めています。
- **写真風の画像**：`OPENAI_API_KEY=... npm run images:photos` で、画像生成AI（OpenAI Images API）を使って作ります（[scripts/generate-photos.js](../scripts/generate-photos.js)）。
  - 写真があればイラストより優先して表示します。
  - 生成には1枚ごとに API の利用料金がかかります。
  - `--dry-run` を付けると、APIを呼ばずにプロンプトだけ確認できます。
- AIの画像は実物と異なることがあるため、お客様の画面に「写真・イラストはイメージです」と表示しています。実際の料理と大きく違う画像は、お店で撮った写真に差し替えてください（`public/images/photos/<商品ID>.webp` に置くと反映されます）。

## 出典

- [How Guests Really Feel About QR Code Menus（Toast）](https://pos.toasttab.com/blog/on-the-line/qr-code-menu-insights)
- [Customers really don't like QR code menus（Restaurant Business）](https://www.restaurantbusinessonline.com/technology/customers-really-dont-qr-code-menus)
- [New research suggests you want QR menus replaced by AR（Gizmodo）](https://gizmodo.com/new-research-suggests-you-actually-want-qr-code-menus-replaced-by-augmented-reality-2000724318)
- [Restaurateur's guide to digital menus（Lightspeed）](https://www.lightspeedhq.com/uk/blog/restaurateurs-guide-digital-menus/)
- [Table ordering system（Lightspeed）](https://www.lightspeedhq.com/au/pos/restaurant/table-ordering-system/)
- [QR code ordering（ChowNow）](https://get.chownow.com/blog/qr-code/)
- [Orders to table（ChoiceQR）](https://choiceqr.com/products-en/orders-to-table)
- [Self-serve ordering（Square）](https://squareup.com/gb/en/online-store/restaurants/self-serve-ordering)
- [Digital menu design best practices（Spotmenus）](https://spotmenusbmi.zendesk.com/hc/en-us/articles/360057465611-Digital-Menu-Design-Best-Practices)
- [QR code design best practices（Adobe）](https://www.adobe.com/express/discover/tips/qr-code/design-best-practices)
- [Japan's tabletop ordering model eases language barriers（EIN Presswire）](https://www.einpresswire.com/article/779696037/japan-s-tabletop-ordering-model-eases-language-barriers-and-labor-shortages-boosting-tourism-dining-experience)
- [鳥貴族 テーブルオーダー案内](https://welcome.torikizoku.co.jp/?p=214)
- [モバイルオーダーの比較（Square）](https://squareup.com/jp/ja/townsquare/mobile-order)
- [モバイルオーダーシステム比較（ショップオーナーサポート）](https://www.shopowner-support.net/attracting_customers/foodanddrink/mobile-order-system/)
- [Advanced ways of placing orders at restaurants（Petpooja）](https://blog.petpooja.com/operations-workflows/advanced-ways-of-placing-orders-at-restaurant/)
