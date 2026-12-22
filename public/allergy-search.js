// アレルギーの言葉での検索（目玉 B-037）：「卵なし」「乳製品抜き」「egg free」「no dairy」「gluten」のように、
// 食べられない食材の言い方で探したら、その食材（特定原材料）を使っていない料理を出す。
// 「卵」「egg」だけなら、その食材を使っている料理も見つける。
// 画面の組み立ては app.js（esc() を通す）。ここは言葉を読むだけの純粋な関数なので、node のテストからも読み込める。
(function (root) {
  "use strict";

  // 全角/半角・大文字/小文字・カタカナ/ひらがな・アクセント記号の違いを無視する（app.js の normalize と同じ考え方。空白は残す）
  const norm = (s) => String(s ?? "").normalize("NFKC").toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC")
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

  // 特定原材料（server/seed.js の ALLERGENS）ごとの言い方
  const WORDS = {
    卵: ["卵", "たまご", "玉子", "egg", "eggs"],
    乳: ["乳", "乳製品", "牛乳", "みるく", "milk", "dairy", "lactose"],
    小麦: ["小麦", "こむぎ", "ぐるてん", "wheat", "gluten"],
    えび: ["えび", "海老", "shrimp", "shrimps", "prawn", "prawns"],
    かに: ["かに", "蟹", "crab", "crabs"],
    くるみ: ["くるみ", "胡桃", "walnut", "walnuts"],
    そば: ["そば", "蕎麦", "buckwheat", "soba"],
    落花生: ["落花生", "らっかせい", "ぴーなっつ", "ぴーなつ", "peanut", "peanuts"],
  };
  // まとめた言い方（ナッツ類・甲殻類）
  const GROUPS = {
    ぴーなっつ類: ["くるみ", "落花生"], なっつ: ["くるみ", "落花生"], なっつ類: ["くるみ", "落花生"], 木の実: ["くるみ", "落花生"],
    nut: ["くるみ", "落花生"], nuts: ["くるみ", "落花生"], treenut: ["くるみ"], treenuts: ["くるみ"],
    甲殻類: ["えび", "かに"], こうかくるい: ["えび", "かに"], shellfish: ["えび", "かに"], crustacean: ["えび", "かに"], crustaceans: ["えび", "かに"],
  };
  const LOOKUP = new Map();
  for (const [a, ws] of Object.entries(WORDS)) for (const w of ws) LOOKUP.set(norm(w), [a]);
  for (const [w, as] of Object.entries(GROUPS)) LOOKUP.set(norm(w), as);
  // それだけで「避けたい」と分かる言葉（「gluten」「lactose」で探す人は、ほぼ含まない料理を探している）
  const AVOID_BY_ITSELF = new Set(["ぐるてん", "gluten", "lactose"].map(norm));

  // 特定原材料8品目だけでは確かめきれない言葉（B-050）。小麦以外のグルテン（大麦・ライ麦）、くるみ・落花生以外のナッツ
  const CAUTION = new Map([
    ...["ぐるてん", "gluten"].map((w) => [norm(w), "gluten"]),
    ...["なっつ", "なっつ類", "木の実", "nut", "nuts", "treenut", "treenuts"].map((w) => [norm(w), "nuts"]),
  ]);
  // 名前・説明・選択肢から、その食材を使うと分かるもの（グルテン：大麦のビール、ナッツ：ピスタチオ・松の実など）
  const CAUTION_FOODS = {
    gluten: /ビール|大麦|ライ麦|\b(beers?|lagers?|ales?|barley|rye|malt)\b/i,
    nuts: /ナッツ|ピスタチオ|アーモンド|松の実|カシュー|ペカン|マカダミア|栗|マロン|ジェノベーゼ|\b(pistachios?|almonds?|hazelnuts?|pine nuts?|cashews?|pecans?|macadamias?|chestnuts?|nuts?|pesto|genovese)\b/i,
  };
  /** 8品目の表示では「使っていない」でも、caution の食材を使うと分かる料理か。texts：名前・説明・選択肢の名前 */
  const cautionHit = (caution, texts) => !!CAUTION_FOODS[caution] && (texts || []).some((x) => CAUTION_FOODS[caution].test(String(x ?? "").normalize("NFKC")));

  // 「避けたい」の言い方（日本語は語のうしろ、英語は前かうしろ）
  const AVOID_JA = /(を?使っていない|を?使ってない|を?つかっていない|を?つかってない|が?入っていない|が?入ってない|が?はいっていない|が?はいってない|不使用|除去|抜き|ぬき|無し|なし|ふりー|あれるぎー|が?だめ|が?ダメ|が?苦手|が?にがて|が?食べられない|が?たべられない)/g;
  const AVOID_EN = /\b(free|no|non|without|allergy|allergies|allergic|intolerance|intolerant|avoid)\b/g;
  const ALLERGY_ONLY = new Set(["あれるぎー", "allergy", "allergies", "allergen", "allergens", "allergic", "あれるぎー対応", "食物あれるぎー"].map(norm));

  // query: お客様が入れた検索語、known: 店の特定原材料（D.allergens）
  // 戻り値: null（ふつうの検索）／{ help: true }（「アレルギー」だけ）／{ mode: "free" | "contains", allergens: [...], cautions? }
  // cautions（"gluten"・"nuts"）は、8品目の表示だけでは確かめきれないとき（避けたいときだけ）
  function allergyQuery(query, known) {
    const q = norm(query).trim();
    if (!q) return null;
    if (ALLERGY_ONLY.has(q.replace(/\s+/g, ""))) return { help: true };
    let avoid = false;
    const rest = q
      .replace(/-/g, " ")
      .replace(/([a-z])free\b/g, "$1 free") // 「eggfree」「glutenfree」
      .replace(AVOID_JA, () => { avoid = true; return " "; })
      .replace(AVOID_EN, () => { avoid = true; return " "; })
      .replace(/\b(and|or|to|with|food|foods|dish|dishes|please)\b/g, " ");
    // 区切り：空白・読点・中黒・スラッシュ・「と」「や」「、」
    const tokens = rest.split(/[\s,、・/&+＋と や]+/).filter(Boolean);
    if (!tokens.length) return null;
    const found = [];
    const cautions = new Set();
    for (const tok of tokens) {
      const as = LOOKUP.get(tok) || LOOKUP.get(tok.replace(/s$/, ""));
      if (!as) return null; // アレルギー以外の言葉が混じっていたら、ふつうの検索にまかせる
      if (AVOID_BY_ITSELF.has(tok)) avoid = true;
      if (CAUTION.has(tok)) cautions.add(CAUTION.get(tok));
      for (const a of as) if (!found.includes(a)) found.push(a);
    }
    const allergens = known ? found.filter((a) => known.includes(a)) : found;
    if (!allergens.length) return null;
    return { mode: avoid ? "free" : "contains", allergens, ...(avoid && cautions.size ? { cautions: [...cautions] } : {}) };
  }

  root.allergyQuery = allergyQuery;
  root.allergyCautionHit = cautionHit;
})(globalThis);
