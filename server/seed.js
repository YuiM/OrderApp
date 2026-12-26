// 店舗設定と初期メニュー（DBが空のときに投入されます）
export const SHOP = {
  name: "Trattoria Sole",
  subtitle: "トラットリア・ソーレ 恵比寿店",
  hours: "11:30–22:00",
  openTime: "11:30",      // 注文受付の開始
  lastOrder: "21:30",     // ラストオーダー（これ以降は注文を受け付けません）
  closeTime: "22:00",     // 閉店（テイクアウトの受け取り時間の上限）
  closeHour: 22,
  // できあがり時間の目安（分）：注文に含まれる料理のうち最も時間がかかるもの + 混雑分
  prepMinutes: { antipasto: 6, pizza: 12, pasta: 12, secondo: 18, dolce: 6, drink: 3 },
  minutesPerQueuedOrder: 1.5, // 調理待ちの注文1件あたりの追加時間
  maxQueueMinutes: 30,
  taxRate: 10,
  tables: 16,
};

// 季節の定義（月は 1〜12）。季節は日付から自動判定し、キッチン画面から手動で切り替えることもできます
export const SEASONS = [
  { id: "spring", name: "春", emoji: "🌸", months: [3, 4, 5], title: "春の彩りフェア", subtitle: "旬の春野菜と苺を使った3〜5月限定メニュー", color: "#d9668a" },
  { id: "summer", name: "夏", emoji: "☀️", months: [6, 7, 8], title: "夏のさっぱりフェア", subtitle: "冷製パスタとフルーツの6〜8月限定メニュー", color: "#1f8fc4" },
  { id: "autumn", name: "秋", emoji: "🍁", months: [9, 10, 11], title: "秋の味覚フェア", subtitle: "きのこ・栗・新酒の9〜11月限定メニュー", color: "#c2602a" },
  { id: "winter", name: "冬", emoji: "❄️", months: [12, 1, 2], title: "冬のあったかフェア", subtitle: "煮込みと牡蠣、ホットワインの12〜2月限定メニュー", color: "#4767a3" },
];

// お客様の「スタッフを呼ぶ」の用件
export const CALL_REASONS = [
  { id: "water", name: "お水", en: "Water", emoji: "💧" },
  { id: "cutlery", name: "取り皿・カトラリー", en: "Plates & cutlery", emoji: "🍴" },
  // お子さま連れ（人数でお子さまを選んだテーブル）にだけ、先頭に出す（B-045）
  { id: "kids", name: "お子さま用の食器・いす", en: "Kids' plates & high chair", emoji: "🧒", kidsOnly: true },
  // 「含む可能性」は料理の画面だけでは確かめきれないので、注文の前にスタッフへ（B-044）
  { id: "allergy", name: "アレルギーの相談", en: "Allergy question", emoji: "⚠️" },
  { id: "order", name: "注文の相談", en: "Help with ordering", emoji: "💬" },
  { id: "bill", name: "お会計", en: "The bill", emoji: "🧾" },
  { id: "other", name: "その他", en: "Something else", emoji: "🙋" },
];

export const CATEGORIES = [
  { id: "antipasto", name: "アンティパスト" },
  { id: "pizza", name: "ピッツァ" },
  { id: "pasta", name: "パスタ" },
  { id: "secondo", name: "メイン" },
  { id: "dolce", name: "ドルチェ" },
  { id: "drink", name: "ドリンク" },
];

export const OPTION_GROUPS = {
  pizzaSize: {
    name: "サイズ", required: true, type: "single",
    choices: [
      { name: "レギュラー（24cm）", price: 0, default: true },
      { name: "ラージ（30cm）", price: 600 },
    ],
  },
  pizzaTopping: {
    name: "追加トッピング", required: false, type: "multi",
    choices: [
      { name: "モッツァレラ増量", price: 300, allergens: ["乳"] },
      { name: "生ハム", price: 400 },
      { name: "ルッコラ", price: 200 },
      { name: "半熟卵", price: 150, allergens: ["卵"] },
      { name: "辛味オイル", price: 0 },
    ],
  },
  pastaSize: {
    name: "量", required: true, type: "single",
    choices: [
      { name: "普通（100g）", price: 0, default: true },
      { name: "大盛り（150g）", price: 250 },
    ],
  },
  pastaTopping: {
    name: "トッピング", required: false, type: "multi",
    choices: [
      { name: "パルミジャーノ追加", price: 200, allergens: ["乳"] },
      { name: "ブラックペッパー増し", price: 0 },
      { name: "唐辛子", price: 0 },
    ],
  },
  doneness: {
    name: "焼き加減", required: true, type: "single",
    choices: [
      { name: "レア", price: 0 },
      { name: "ミディアムレア", price: 0, default: true },
      { name: "ミディアム", price: 0 },
      { name: "ウェルダン", price: 0 },
    ],
  },
  gelatoFlavor: {
    name: "フレーバー", required: true, type: "single",
    choices: [
      { name: "ピスタチオ", price: 0, default: true },
      { name: "バニラ", price: 0 },
      { name: "チョコラータ", price: 0 },
    ],
  },
  wineSize: {
    name: "量", required: true, type: "single",
    choices: [
      { name: "グラス", price: 0, default: true },
      { name: "デキャンタ（500ml）", price: 1600 },
    ],
  },
  coffeeTemp: {
    name: "温度", required: true, type: "single",
    choices: [
      { name: "ホット", price: 0, default: true },
      { name: "アイス", price: 50 },
    ],
  },
};

const ITEM_LIST = [
  // アンティパスト
  { id: "a1", cat: "antipasto", name: "カプレーゼ", price: 980, emoji: "🍅", color: "#fde3dc",
    desc: "フレッシュモッツァレラと完熟トマト、バジル、EXVオリーブオイル。", kcal: 280, tags: ["定番"], options: [] },
  { id: "a2", cat: "antipasto", name: "生ハムとサラミの盛り合わせ", price: 1480, emoji: "🥓", color: "#f8e1dd",
    desc: "パルマ産プロシュートとミラノサラミ、オリーブ添え。", kcal: 360, tags: ["人気"], options: [], recommended: true },
  { id: "a3", cat: "antipasto", name: "ブルスケッタ（3種）", price: 780, emoji: "🥖", color: "#f6ead6",
    desc: "トマト、きのこ、レバーペーストの3種盛り。", kcal: 310, tags: [], options: [] },
  { id: "a4", cat: "antipasto", name: "シーザーサラダ", price: 880, emoji: "🥗", color: "#e3f1d9",
    desc: "ロメインレタスとパルミジャーノ、自家製クルトン。", kcal: 260, tags: [], options: [] },
  { id: "a5", cat: "antipasto", name: "フリット・ミスト", price: 1180, emoji: "🍤", color: "#fdf1cf",
    desc: "海老・イカ・ズッキーニのカリッと軽いフリット。", kcal: 480, tags: [], options: [] },

  // ピッツァ
  { id: "p1", cat: "pizza", name: "マルゲリータ", price: 1380, emoji: "🍕", color: "#fde3dc",
    desc: "薪窯で焼き上げる王道。トマト・モッツァレラ・バジル。", kcal: 760, tags: ["人気", "定番"],
    options: ["pizzaSize", "pizzaTopping"], recommended: true },
  { id: "p2", cat: "pizza", name: "クアトロ・フォルマッジ", price: 1680, emoji: "🧀", color: "#fdf4d2",
    desc: "4種のチーズにはちみつを添えて。", kcal: 880, tags: ["人気"], options: ["pizzaSize", "pizzaTopping"], recommended: true },
  { id: "p3", cat: "pizza", name: "ディアボラ", price: 1580, emoji: "🌶️", color: "#fbd9d2",
    desc: "スパイシーサラミと唐辛子のピリ辛ピッツァ。", kcal: 820, tags: ["辛口"], options: ["pizzaSize", "pizzaTopping"] },
  { id: "p4", cat: "pizza", name: "ビスマルク", price: 1680, emoji: "🍳", color: "#fdf1cf",
    desc: "アスパラ、ベーコン、とろとろ半熟卵。", kcal: 840, tags: [], options: ["pizzaSize", "pizzaTopping"] },
  { id: "p5", cat: "pizza", name: "マリナーラ", price: 1180, emoji: "🧄", color: "#f3ebe1",
    desc: "トマト・にんにく・オレガノだけのシンプルな一枚。", kcal: 620, tags: ["ヴィーガン"], options: ["pizzaSize", "pizzaTopping"] },

  // パスタ
  { id: "s1", cat: "pasta", name: "カルボナーラ", price: 1480, emoji: "🥚", color: "#fdf4d2",
    desc: "グアンチャーレとペコリーノ、卵黄だけで仕上げるローマ風。", kcal: 830, tags: ["人気"],
    options: ["pastaSize", "pastaTopping"], recommended: true },
  { id: "s2", cat: "pasta", name: "ボロネーゼ", price: 1380, emoji: "🍝", color: "#fbe0d8",
    desc: "牛肉と香味野菜を赤ワインでじっくり煮込んだラグー。", kcal: 780, tags: ["定番"], options: ["pastaSize", "pastaTopping"] },
  { id: "s3", cat: "pasta", name: "ペスカトーレ", price: 1780, emoji: "🦐", color: "#dcebf6",
    desc: "海老・あさり・ムール貝・イカのトマトソース。", kcal: 720, tags: [], options: ["pastaSize", "pastaTopping"] },
  { id: "s4", cat: "pasta", name: "ジェノベーゼ", price: 1380, emoji: "🌿", color: "#e2efd5",
    desc: "自家製バジルペーストとじゃがいも、いんげん。", kcal: 740, tags: [], options: ["pastaSize", "pastaTopping"] },
  { id: "s5", cat: "pasta", name: "アラビアータ", price: 1180, emoji: "🌶️", color: "#fbd9d2",
    desc: "唐辛子とにんにくを効かせたトマトソースのペンネ。", kcal: 650, tags: ["辛口", "ヴィーガン"], options: ["pastaSize", "pastaTopping"] },

  // メイン
  { id: "m1", cat: "secondo", name: "タリアータ（牛ステーキ）", price: 2680, emoji: "🥩", color: "#f3dfd8",
    desc: "国産牛ランプのグリル、ルッコラとバルサミコ。", kcal: 620, tags: ["人気"], options: ["doneness"], recommended: true },
  { id: "m2", cat: "secondo", name: "鮮魚のアクアパッツァ", price: 2380, emoji: "🐟", color: "#dcebf6",
    desc: "本日の鮮魚とあさり、ミニトマトの白ワイン蒸し。", kcal: 450, tags: [], options: [] },
  { id: "m3", cat: "secondo", name: "若鶏のディアボラ風", price: 1880, emoji: "🍗", color: "#f6ead6",
    desc: "皮目をパリッと焼き上げた悪魔風グリル。", kcal: 680, tags: [], options: [] },

  // ドルチェ
  { id: "d1", cat: "dolce", name: "ティラミス", price: 680, emoji: "🍰", color: "#efe3d6",
    desc: "マスカルポーネとエスプレッソの自家製ティラミス。", kcal: 380, tags: ["人気"], options: [], recommended: true },
  { id: "d2", cat: "dolce", name: "パンナコッタ", price: 580, emoji: "🍮", color: "#fdf4d2",
    desc: "ベリーソースを添えたなめらかなパンナコッタ。", kcal: 290, tags: [], options: [] },
  { id: "d3", cat: "dolce", name: "ジェラート", price: 520, emoji: "🍨", color: "#e2efd5",
    desc: "シチリア仕込みの自家製ジェラート。", kcal: 220, tags: [], options: ["gelatoFlavor"] },
  { id: "d4", cat: "dolce", name: "カンノーロ", price: 620, emoji: "🥐", color: "#fcecd2",
    desc: "リコッタクリームを詰めたシチリアの伝統菓子。", kcal: 340, tags: [], options: [], soldOut: true },

  // ドリンク
  { id: "w1", cat: "drink", name: "ハウスワイン（赤）", price: 680, emoji: "🍷", color: "#f3dbe0",
    desc: "トスカーナ産サンジョヴェーゼ。", kcal: 90, tags: [], options: ["wineSize"] },
  { id: "w2", cat: "drink", name: "ハウスワイン（白）", price: 680, emoji: "🥂", color: "#fdf6d9",
    desc: "シチリア産グリッロ。", kcal: 90, tags: [], options: ["wineSize"] },
  { id: "w3", cat: "drink", name: "アペロール・スプリッツ", price: 880, emoji: "🍹", color: "#fde3cc",
    desc: "アペロールとプロセッコのイタリア定番食前酒。", kcal: 160, tags: ["人気"], options: [] },
  { id: "w4", cat: "drink", name: "ペローニ（瓶ビール）", price: 780, emoji: "🍺", color: "#fdf1cf",
    desc: "すっきり爽やかなイタリアンラガー。", kcal: 140, tags: [], options: [] },
  { id: "w5", cat: "drink", name: "サンペレグリノ", price: 550, emoji: "💧", color: "#e1eef5",
    desc: "スパークリングミネラルウォーター（500ml）。", kcal: 0, tags: [], options: [] },
  { id: "w6", cat: "drink", name: "自家製レモネード", price: 600, emoji: "🍋", color: "#fdf6c9",
    desc: "シチリアレモンの爽やかな自家製レモネード。", kcal: 120, tags: ["ノンアル"], options: [] },
  { id: "w7", cat: "drink", name: "エスプレッソ", price: 400, emoji: "☕️", color: "#efe3d6",
    desc: "食後の一杯に。", kcal: 5, tags: [], options: [] },
  { id: "w8", cat: "drink", name: "カフェラテ", price: 550, emoji: "🥛", color: "#f3ebe1",
    desc: "エスプレッソとスチームミルク。", kcal: 150, tags: [], options: ["coffeeTemp"] },

  // ---------------- 季節限定メニュー（seasons に提供する季節を指定。指定なしは通年） ----------------
  // 春
  { id: "sp1", cat: "antipasto", seasons: ["spring"], name: "春野菜のバーニャカウダ", price: 1280, emoji: "🥕", color: "#fde3ec",
    desc: "菜の花・スナップえんどう・新玉ねぎを温かいアンチョビソースで。", kcal: 290, tags: [], options: [] },
  { id: "sp2", cat: "pizza", seasons: ["spring"], name: "春キャベツとしらすのピッツァ", price: 1580, emoji: "🍕", color: "#eef6dc",
    desc: "甘い春キャベツと釜揚げしらす、レモンの香り。", kcal: 720, tags: [], options: ["pizzaSize", "pizzaTopping"] },
  { id: "sp3", cat: "pasta", seasons: ["spring"], name: "桜えびと菜の花のペペロンチーノ", price: 1580, emoji: "🦐", color: "#fde3ec",
    desc: "駿河湾産桜えびの香ばしさと菜の花のほろ苦さ。", kcal: 690, tags: ["人気"], options: ["pastaSize", "pastaTopping"], recommended: true },
  { id: "sp4", cat: "dolce", seasons: ["spring"], name: "苺のティラミス", price: 780, emoji: "🍓", color: "#fde3ec",
    desc: "あまおうとマスカルポーネの春色ティラミス。", kcal: 360, tags: [], options: [] },
  { id: "sp5", cat: "drink", seasons: ["spring"], name: "ロッシーニ（苺のスパークリング）", price: 980, emoji: "🍾", color: "#fde3ec",
    desc: "苺のピューレとプロセッコのカクテル。", kcal: 130, tags: [], options: [] },

  // 夏
  { id: "su1", cat: "antipasto", seasons: ["summer"], name: "桃とブッラータのカプレーゼ", price: 1480, emoji: "🍑", color: "#fde6dc",
    desc: "完熟白桃ととろけるブッラータ、ミントを添えて。", kcal: 320, tags: ["人気"], options: [] },
  { id: "su2", cat: "pasta", seasons: ["summer"], name: "フルーツトマトの冷製カッペリーニ", price: 1480, emoji: "🍅", color: "#dcebf6",
    desc: "高糖度トマトとバジルの冷たい極細パスタ。", kcal: 520, tags: [], options: ["pastaSize"], recommended: true },
  { id: "su3", cat: "secondo", seasons: ["summer"], name: "夏野菜のカポナータと若鶏のグリル", price: 1880, emoji: "🍆", color: "#ece1f3",
    desc: "なす・ズッキーニ・パプリカの甘酢煮込みを添えて。", kcal: 640, tags: [], options: [] },
  { id: "su4", cat: "dolce", seasons: ["summer"], name: "シチリアレモンのグラニータ", price: 580, emoji: "🍧", color: "#fdf6c9",
    desc: "シャリっと爽やかなシチリア風かき氷。", kcal: 140, tags: [], options: [] },
  { id: "su5", cat: "drink", seasons: ["summer"], name: "ベリーニ（白桃スパークリング）", price: 980, emoji: "🥂", color: "#fde6dc",
    desc: "白桃のピューレとプロセッコ。ヴェネツィア生まれの一杯。", kcal: 140, tags: [], options: [] },

  // 秋
  { id: "au1", cat: "antipasto", seasons: ["autumn"], name: "焼ききのこのマリネ", price: 880, emoji: "🍄", color: "#f1e4d6",
    desc: "香ばしく焼いた数種のきのこをバルサミコでマリネ。", kcal: 150, tags: ["ヴィーガン"], options: [] },
  { id: "au2", cat: "pizza", seasons: ["autumn"], name: "ポルチーニときのこのビアンカ", price: 1780, emoji: "🍕", color: "#f1e4d6",
    desc: "トマトを使わない白いピッツァ。トリュフオイルを添えて。", kcal: 790, tags: [], options: ["pizzaSize", "pizzaTopping"] },
  { id: "au3", cat: "pasta", seasons: ["autumn"], name: "ポルチーニのタリアテッレ", price: 1780, emoji: "🍝", color: "#f1e4d6",
    desc: "自家製手打ち麺に濃厚なポルチーニのクリームソース。", kcal: 820, tags: ["人気"], options: ["pastaSize", "pastaTopping"], recommended: true },
  { id: "au4", cat: "pasta", seasons: ["autumn"], name: "栗とかぼちゃのニョッキ", price: 1480, emoji: "🎃", color: "#fde9c9",
    desc: "かぼちゃのニョッキに焦がしバターとセージ、栗を散らして。", kcal: 680, tags: [], options: [] },
  { id: "au5", cat: "secondo", seasons: ["autumn"], name: "鴨胸肉のロースト 赤ワインソース", price: 2780, emoji: "🦆", color: "#f3dfd8",
    desc: "しっとり焼き上げた鴨に、いちじくと赤ワインのソース。", kcal: 590, tags: [], options: [] },
  { id: "au6", cat: "dolce", seasons: ["autumn"], name: "モンテビアンコ（マロンのデザート）", price: 780, emoji: "🌰", color: "#efe3d6",
    desc: "イタリア版モンブラン。栗のクリームとメレンゲ。", kcal: 420, tags: [], options: [] },
  { id: "au7", cat: "drink", seasons: ["autumn"], name: "ノヴェッロ（イタリア新酒）", price: 780, emoji: "🍷", color: "#f3dbe0",
    desc: "その年に収穫したぶどうで造るフレッシュな赤ワイン。", kcal: 90, tags: [], options: ["wineSize"] },

  // 冬
  { id: "wi1", cat: "antipasto", seasons: ["winter"], name: "具だくさんミネストローネ", price: 780, emoji: "🥣", color: "#fbe0d8",
    desc: "冬野菜と豆をじっくり煮込んだ温かいスープ。", kcal: 230, tags: ["ヴィーガン"], options: [] },
  { id: "wi2", cat: "pizza", seasons: ["winter"], name: "牡蠣とほうれん草のピッツァ", price: 1880, emoji: "🦪", color: "#e1eef5",
    desc: "広島産牡蠣とほうれん草、ガーリックバター。", kcal: 760, tags: [], options: ["pizzaSize", "pizzaTopping"] },
  { id: "wi3", cat: "pasta", seasons: ["winter"], name: "白トリュフ香るカルボナーラ", price: 2280, emoji: "🥚", color: "#fdf4d2",
    desc: "定番カルボナーラに白トリュフの香りをまとわせた冬の贅沢。", kcal: 880, tags: [], options: ["pastaSize", "pastaTopping"] },
  { id: "wi4", cat: "secondo", seasons: ["winter"], name: "牛ほほ肉の赤ワイン煮込み", price: 2680, emoji: "🍖", color: "#f3dfd8",
    desc: "バローロでとろとろに煮込んだブラザート。ポレンタ添え。", kcal: 710, tags: ["人気"], options: [], recommended: true },
  { id: "wi5", cat: "dolce", seasons: ["winter"], name: "パネットーネ", price: 680, emoji: "🍞", color: "#fcecd2",
    desc: "ミラノ伝統の発酵菓子。ドライフルーツたっぷり。", kcal: 380, tags: [], options: [] },
  { id: "wi6", cat: "drink", seasons: ["winter"], name: "ヴィン・ブリュレ（ホットワイン）", price: 880, emoji: "🍷", color: "#f3dbe0",
    desc: "スパイスとオレンジで温めた赤ワイン。", kcal: 160, tags: [], options: [] },
];

// アレルギー表示（食品表示法の特定原材料8品目）。
// ※ サンプルデータです。実際の店舗では必ずレシピと仕入れ先の情報で確認・修正してください。
export const ALLERGENS = ["卵", "乳", "小麦", "えび", "かに", "くるみ", "そば", "落花生"];
const ITEM_ALLERGENS = {
  a1: ["乳"], a2: [], a3: ["小麦"], a4: ["卵", "乳", "小麦"], a5: ["卵", "小麦", "えび"],
  p1: ["乳", "小麦"], p2: ["乳", "小麦"], p3: ["乳", "小麦"], p4: ["卵", "乳", "小麦"], p5: ["小麦"],
  s1: ["卵", "乳", "小麦"], s2: ["乳", "小麦"], s3: ["小麦", "えび"], s4: ["乳", "小麦"], s5: ["小麦"],
  m1: [], m2: [], m3: [],
  d1: ["卵", "乳", "小麦"], d2: ["乳"], d3: ["卵", "乳"], d4: ["卵", "乳", "小麦"],
  w1: [], w2: [], w3: [], w4: [], w5: [], w6: [], w7: [], w8: ["乳"],
  sp1: ["乳"], sp2: ["乳", "小麦"], sp3: ["小麦", "えび"], sp4: ["卵", "乳", "小麦"], sp5: [],
  su1: ["乳"], su2: ["小麦"], su3: [], su4: [], su5: [],
  au1: [], au2: ["乳", "小麦"], au3: ["卵", "乳", "小麦"], au4: ["乳", "小麦"], au5: [], au6: ["卵", "乳"], au7: [],
  wi1: [], wi2: ["乳", "小麦"], wi3: ["卵", "乳", "小麦"], wi4: ["乳"], wi5: ["卵", "乳", "小麦"], wi6: [],
};

// 「含む可能性」（同じ油・器具を使うなどで、混ざることがある食材。B-044）。例：a5: ["かに"]
// 書いていない料理は「お店で未確認」と表示する。確認して何もなかった料理は [] と書く。
// ※ お店が調理の手順を確かめるまで、推測で書かないこと（誤った表示は健康被害につながる）。
const ITEM_MAY_CONTAIN = {};

export const ITEMS = ITEM_LIST.map((it) => ({ ...it, allergens: ITEM_ALLERGENS[it.id] ?? [], mayContain: ITEM_MAY_CONTAIN[it.id] ?? null }));
