# 料理写真のプロンプト集（Gemini アプリ用）

Gemini アプリ（gemini.google.com）で料理の写真を作るためのプロンプトです。`npm run images:photos -- --dry-run` と同じ文に、横長の指定を足しています。

## 作り方

1. 下の「まとめ」ごとに、**上から順に**1品ずつ、プロンプトを Gemini アプリに貼って画像を作る
2. できた画像を、作った順に「ダウンロード」フォルダへ保存する（別の画像を間にはさまない）
3. まとめが終わったら、その見出しにあるコマンドで取り込む（新しく保存した画像から、ID の数だけを順番に割り当てる）
4. `npm run dev` などで画面を開き、料理と写真が合っているか確かめる。違う写真は、その料理だけ作り直して `--ids=<ID>` で取り込む

AI の画像は実物と違うことがあります。お店の料理と大きく違うものは、撮影した写真に差し替えてください（`public/images/photos/<ID>.webp`）。

## まとめ1（3品）：まず試す3品

取り込み：`npm run images:import -- --from=~/Downloads --ids=p1,s1,d1`

### p1 マルゲリータ

```text
Professional restaurant menu photograph of "Margherita" — Our wood-fired classic: tomato, mozzarella and basil. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### s1 カルボナーラ

```text
Professional restaurant menu photograph of "Carbonara" — Roman style with guanciale, pecorino and egg yolk only. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### d1 ティラミス

```text
Professional restaurant menu photograph of "Tiramisù" — House-made with mascarpone and espresso. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

## まとめ2（10品）

取り込み：`npm run images:import -- --from=~/Downloads --ids=a1,a2,a3,a4,a5,p2,p3,p4,p5,s2`

### a1 カプレーゼ

```text
Professional restaurant menu photograph of "Caprese" — Fresh mozzarella, ripe tomatoes, basil and extra virgin olive oil. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### a2 生ハムとサラミの盛り合わせ

```text
Professional restaurant menu photograph of "Prosciutto & Salami Platter" — Prosciutto di Parma and Milano salami with olives. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### a3 ブルスケッタ（3種）

```text
Professional restaurant menu photograph of "Bruschetta Trio" — Tomato, mushroom and chicken liver toppings. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### a4 シーザーサラダ

```text
Professional restaurant menu photograph of "Caesar Salad" — Romaine, Parmigiano and house-made croutons. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### a5 フリット・ミスト

```text
Professional restaurant menu photograph of "Fritto Misto" — Light, crispy fried shrimp, squid and zucchini. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### p2 クアトロ・フォルマッジ

```text
Professional restaurant menu photograph of "Quattro Formaggi" — Four cheeses, served with honey. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### p3 ディアボラ

```text
Professional restaurant menu photograph of "Diavola" — Spicy salami and chili. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### p4 ビスマルク

```text
Professional restaurant menu photograph of "Bismarck" — Asparagus, bacon and a runny egg. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### p5 マリナーラ

```text
Professional restaurant menu photograph of "Marinara" — Just tomato, garlic and oregano. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### s2 ボロネーゼ

```text
Professional restaurant menu photograph of "Bolognese" — Beef and vegetable ragù slow-cooked in red wine. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

## まとめ3（10品）

取り込み：`npm run images:import -- --from=~/Downloads --ids=s3,s4,s5,m1,m2,m3,d2,d3,d4,w1`

### s3 ペスカトーレ

```text
Professional restaurant menu photograph of "Pescatore" — Shrimp, clams, mussels and squid in tomato sauce. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### s4 ジェノベーゼ

```text
Professional restaurant menu photograph of "Genovese" — House-made basil pesto with potato and green beans. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### s5 アラビアータ

```text
Professional restaurant menu photograph of "Arrabbiata" — Penne in a garlicky, spicy tomato sauce. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### m1 タリアータ（牛ステーキ）

```text
Professional restaurant menu photograph of "Tagliata (Beef Steak)" — Grilled Japanese beef rump with arugula and balsamic. Served on a warm white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No cheese, cream or butter anywhere in the picture. No bread or pasta anywhere in the picture. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### m2 鮮魚のアクアパッツァ

```text
Professional restaurant menu photograph of "Acqua Pazza" — Today's fish steamed with clams, cherry tomatoes and white wine. Served on a warm white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### m3 若鶏のディアボラ風

```text
Professional restaurant menu photograph of "Chicken alla Diavola" — Devil-style grilled chicken with crispy skin. Served on a warm white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### d2 パンナコッタ

```text
Professional restaurant menu photograph of "Panna Cotta" — Silky panna cotta with berry sauce. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### d3 ジェラート

```text
Professional restaurant menu photograph of "Gelato" — House-made Sicilian-style gelato. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### d4 カンノーロ

```text
Professional restaurant menu photograph of "Cannolo" — Traditional Sicilian pastry filled with ricotta cream. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w1 ハウスワイン（赤）

```text
Professional restaurant menu photograph of "House Red Wine" — Sangiovese from Tuscany. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

## まとめ4（10品）

取り込み：`npm run images:import -- --from=~/Downloads --ids=w2,w3,w4,w5,w6,w7,w8,sp1,sp2,sp3`

### w2 ハウスワイン（白）

```text
Professional restaurant menu photograph of "House White Wine" — Grillo from Sicily. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w3 アペロール・スプリッツ

```text
Professional restaurant menu photograph of "Aperol Spritz" — Aperol and prosecco, the Italian aperitivo. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w4 ペローニ（瓶ビール）

```text
Professional restaurant menu photograph of "Peroni (bottle)" — Crisp, refreshing Italian lager. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w5 サンペレグリノ

```text
Professional restaurant menu photograph of "San Pellegrino" — Sparkling mineral water (500ml). A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w6 自家製レモネード

```text
Professional restaurant menu photograph of "House Lemonade" — Refreshing lemonade made with Sicilian lemons. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w7 エスプレッソ

```text
Professional restaurant menu photograph of "Espresso" — The perfect finish to your meal. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### w8 カフェラテ

```text
Professional restaurant menu photograph of "Caffè Latte" — Espresso with steamed milk. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### sp1 春野菜のバーニャカウダ

```text
Professional restaurant menu photograph of "Spring Bagna Càuda" — Rapeseed blossoms, snap peas and new onions with warm anchovy sauce. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### sp2 春キャベツとしらすのピッツァ

```text
Professional restaurant menu photograph of "Spring Cabbage & Whitebait Pizza" — Sweet spring cabbage, whitebait and a hint of lemon. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### sp3 桜えびと菜の花のペペロンチーノ

```text
Professional restaurant menu photograph of "Sakura Shrimp & Rapeseed Peperoncino" — Toasty Suruga Bay sakura shrimp with bittersweet rapeseed blossoms. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

## まとめ5（10品）

取り込み：`npm run images:import -- --from=~/Downloads --ids=sp4,sp5,su1,su2,su3,su4,su5,au1,au2,au3`

### sp4 苺のティラミス

```text
Professional restaurant menu photograph of "Strawberry Tiramisù" — Spring-colored tiramisù with Amaou strawberries. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### sp5 ロッシーニ（苺のスパークリング）

```text
Professional restaurant menu photograph of "Rossini" — Strawberry purée topped with prosecco. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### su1 桃とブッラータのカプレーゼ

```text
Professional restaurant menu photograph of "Peach & Burrata Caprese" — Ripe white peach and creamy burrata with mint. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### su2 フルーツトマトの冷製カッペリーニ

```text
Professional restaurant menu photograph of "Chilled Fruit-Tomato Capellini" — Cold angel-hair pasta with sweet tomatoes and basil. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### su3 夏野菜のカポナータと若鶏のグリル

```text
Professional restaurant menu photograph of "Caponata & Grilled Chicken" — Sweet-and-sour eggplant, zucchini and pepper stew with chicken. Served on a warm white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### su4 シチリアレモンのグラニータ

```text
Professional restaurant menu photograph of "Sicilian Lemon Granita" — Icy, refreshing Sicilian-style shaved ice. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### su5 ベリーニ（白桃スパークリング）

```text
Professional restaurant menu photograph of "Bellini" — White peach purée and prosecco, born in Venice. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### au1 焼ききのこのマリネ

```text
Professional restaurant menu photograph of "Grilled Mushroom Marinade" — Assorted grilled mushrooms marinated in balsamic. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### au2 ポルチーニときのこのビアンカ

```text
Professional restaurant menu photograph of "Porcini Bianca Pizza" — A white pizza without tomato, finished with truffle oil. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### au3 ポルチーニのタリアテッレ

```text
Professional restaurant menu photograph of "Porcini Tagliatelle" — Hand-cut pasta in a rich porcini cream sauce. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

## まとめ6（10品）

取り込み：`npm run images:import -- --from=~/Downloads --ids=au4,au5,au6,au7,wi1,wi2,wi3,wi4,wi5,wi6`

### au4 栗とかぼちゃのニョッキ

```text
Professional restaurant menu photograph of "Chestnut & Pumpkin Gnocchi" — Pumpkin gnocchi with brown butter, sage and chestnuts. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### au5 鴨胸肉のロースト 赤ワインソース

```text
Professional restaurant menu photograph of "Roast Duck Breast" — Tender duck with fig and red wine sauce. Served on a warm white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### au6 モンテビアンコ（マロンのデザート）

```text
Professional restaurant menu photograph of "Monte Bianco" — Italy's chestnut cream and meringue dessert. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### au7 ノヴェッロ（イタリア新酒）

```text
Professional restaurant menu photograph of "Novello (New Wine)" — Fresh red wine from this year's harvest. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### wi1 具だくさんミネストローネ

```text
Professional restaurant menu photograph of "Hearty Minestrone" — Winter vegetables and beans, slowly simmered. Served on a white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No cheese, cream or butter anywhere in the picture. No bread or pasta anywhere in the picture. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### wi2 牡蠣とほうれん草のピッツァ

```text
Professional restaurant menu photograph of "Oyster & Spinach Pizza" — Hiroshima oysters, spinach and garlic butter. A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### wi3 白トリュフ香るカルボナーラ

```text
Professional restaurant menu photograph of "White Truffle Carbonara" — Our carbonara with the aroma of white truffle. Served in a shallow white pasta bowl, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### wi4 牛ほほ肉の赤ワイン煮込み

```text
Professional restaurant menu photograph of "Red Wine Braised Beef Cheek" — Brasato slow-cooked in Barolo, with polenta. Served on a warm white ceramic plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### wi5 パネットーネ

```text
Professional restaurant menu photograph of "Panettone" — Milan's traditional fruit-filled sweet bread. A single dessert portion on a small white plate, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a rustic warm wooden table, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```

### wi6 ヴィン・ブリュレ（ホットワイン）

```text
Professional restaurant menu photograph of "Vin Brûlé (Mulled Wine)" — Red wine warmed with spices and orange. A single drink in the appropriate glass, at a cozy Italian trattoria. Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field, on a light marble bar counter, appetizing and realistic, true-to-life portion size. No text, no logos, no watermark, no people, no hands, no cutlery clutter. Landscape 4:3 aspect ratio, photorealistic.
```
