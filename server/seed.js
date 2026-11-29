// 店舗設定と初期メニュー（DBが空のときに投入されます）
export const SHOP = {
  name: "Trattoria Sole",
  subtitle: "トラットリア・ソーレ 恵比寿店",
  hours: "11:30–22:00",
  closeHour: 22,
  taxRate: 10,
  tables: 16,
};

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
      { name: "モッツァレラ増量", price: 300 },
      { name: "生ハム", price: 400 },
      { name: "ルッコラ", price: 200 },
      { name: "半熟卵", price: 150 },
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
      { name: "パルミジャーノ追加", price: 200 },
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

export const ITEMS = [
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
    desc: "リコッタクリームを詰めたシチリアの伝統菓子。", kcal: 340, tags: ["季節限定"], options: [], soldOut: true },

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
];
