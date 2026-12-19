// 「一緒にいかが？」のおすすめ（B-004）：カートの中身・時間帯・店内かテイクアウトかで、勧める料理と「なぜ勧めるか」を決める。
// ・テイクアウトと昼（17時まで）はお酒を勧めない（子ども連れ・お昼休みの人にワインを出さない）
// ・人数でお子さまを選んだテーブル（B-045）は、夜でもお酒を勧めない（「お子さまにも」のノンアルコール）
// ・夜の店内は、料理に合うお酒を理由付きで（辛い料理 → ビール、魚介 → 白ワイン、お肉 → 赤ワイン、ピッツァ → ビール）
// ・料理があってドルチェがなければドルチェ、ドルチェがあればエスプレッソ、料理がなければ前菜
// ここは「何を・なぜ」を決めるだけの純粋な関数。画面の組み立ては app.js（esc() を通す）。node のテストからも読み込める。
(function (root) {
  "use strict";

  const FOOD = ["antipasto", "pizza", "pasta", "secondo"];
  const DINNER_FROM = 17; // 17時から夜（お酒を勧める）
  const MAX = 4;

  const enText = (i) => `${(i.en && i.en.name) || ""} ${(i.en && i.en.desc) || ""}`;
  // 名前・説明（英語）で判定する。季節のカクテル（ロッシーニ・ベリーニ）は説明の「prosecco」で分かる
  const isAlcohol = (i) => !!i && i.cat === "drink" && /\b(wine|beer|lager|spritz|aperol|peroni|prosecco|novello)\b/i.test(enText(i));
  const isCoffee = (i) => !!i && i.cat === "drink" && /\b(espresso|latte|coffee)\b/i.test(enText(i));
  const isSoft = (i) => !!i && i.cat === "drink" && !isAlcohol(i) && !isCoffee(i);
  const isSpicy = (i) => (i.tags || []).includes("辛口");
  const isSeafood = (i) => /\b(seafood|fish|oysters?|clams?|mussels?|shrimp|prawns?|squid|pescatore|acqua pazza)\b/i.test(enText(i));
  const isMeat = (i) => i.cat === "secondo" && /\b(beef|chicken|duck|lamb|pork|steak|cheek)\b/i.test(enText(i));
  const isWhiteWine = (i) => isAlcohol(i) && /white wine/i.test((i.en && i.en.name) || "");
  const isRedWine = (i) => isAlcohol(i) && /red wine|novello|mulled/i.test(`${(i.en && i.en.name) || ""}`);
  const isBeer = (i) => isAlcohol(i) && /beer|lager|peroni/i.test(enText(i));

  const rank = (a, b) => (!!b.recommended - !!a.recommended)
    || ((b.seasons || []).length > 0) - ((a.seasons || []).length > 0)
    || ((b.tags || []).includes("人気") - (a.tags || []).includes("人気"));

  /**
   * 勧める料理と理由（最大4件）。
   * items: メニュー（今出ている料理）。cartItems: カートの料理（重複可）。
   * opts.hour: 今の時（0〜23）。opts.takeout: テイクアウトなら true。opts.kids: お子さま連れなら true。opts.ok(item): 勧めてよいか（売り切れ・アレルギーの除外は呼び出し側で）
   * 戻り値：[{ id, reason }]。reason は i18n のキーの後ろ（`upsell.why.<reason>`）
   */
  function suggest(items, cartItems, opts) {
    const o = opts || {};
    const cart = (cartItems || []).filter(Boolean);
    const inCart = new Set(cart.map((i) => i.id));
    const has = (pred) => cart.some(pred);
    const night = !o.takeout && !o.kids && Number(o.hour) >= DINNER_FROM;
    const usable = (items || []).filter((i) => !inCart.has(i.id) && (!o.ok || o.ok(i)));
    const out = [];
    const taken = new Set();
    const push = (pred, n, reason) => {
      for (const i of usable.filter((x) => !taken.has(x.id) && pred(x)).sort(rank).slice(0, n)) {
        taken.add(i.id);
        out.push({ id: i.id, reason: typeof reason === "function" ? reason(i) : reason });
      }
    };
    const hasFood = has((i) => FOOD.includes(i.cat));
    const hasDrink = has((i) => i.cat === "drink" && !isCoffee(i));

    if (!hasDrink) {
      if (night) {
        // 料理に合うお酒（いちばん合うものを1つ）→ 季節・人気のお酒 → ノンアルコールも1つ（飲まない人に）
        if (has(isSpicy)) push(isBeer, 1, "spicy");
        if (has(isSeafood)) push(isWhiteWine, 1, "seafood");
        if (has(isMeat)) push(isRedWine, 1, "meat");
        if (has((i) => i.cat === "pizza")) push(isBeer, 1, "pizza");
        // 理由は選ばれたお酒そのものから（季節限定なら「季節のお酒」、それ以外は「人気のお酒」）
        if (out.length === 0) push(isAlcohol, 1, (i) => ((i.seasons || []).length ? "season" : "popular"));
        push(isSoft, 1, "soft");
      } else {
        push(isSoft, 2, o.takeout ? "takeout" : o.kids ? "kids" : "lunch");
      }
    }
    if (hasFood && !has((i) => i.cat === "dolce")) push((i) => i.cat === "dolce", 2, "dessert");
    if (has((i) => i.cat === "dolce") && !has(isCoffee)) push((i) => isCoffee(i) && /espresso/i.test(enText(i)), 1, "coffee");
    if (!hasFood) push((i) => i.cat === "antipasto", 2, has(isAlcohol) ? "snack" : "starter");
    return out.slice(0, MAX);
  }

  const api = { suggest, isAlcohol, isSoft, isCoffee, DINNER_FROM };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.upsell = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
