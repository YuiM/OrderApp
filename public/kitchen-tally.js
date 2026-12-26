// キッチンの「いま作るもの」：新規受付と調理中の注文を、料理ごとに合計する（B-009）。
// 画面の組み立ては kitchen.js（esc() を通す）。ここは数えるだけの純粋な関数なので、node のテストからも読み込める。
(function (root) {
  "use strict";

  const ACTIVE = ["received", "cooking"];

  // 選択肢の短い書き方（B-070）。「普通」「レギュラー」「ホット」のような基本（既定・追加料金なしで、ほかに値段の違う選択肢がある）は省き、
  // 違うものだけを残す。味や焼き加減は、どれも同じ値段なので既定でも残す（お客様のカートの optionLabel と同じ決まり）。
  // 注文時の名前と今の基本の名前が同じときだけ省くので、選択肢が分からない・名前が変わったときは、書いたまま残る
  function shortOptions(line, groups) {
    const label = line.optionLabel || "";
    if (!label || !groups) return label;
    const base = new Set();
    for (const key of Object.keys(line.options || {})) {
      const choices = groups[key]?.choices || [];
      if (!choices.some((c) => c.price > 0)) continue;
      for (const c of choices) if (c.default && c.price === 0) base.add(c.name);
    }
    return label.split(" / ").filter((x) => !base.has(x)).join(" / ");
  }

  // orders: [{ id, status, lines: [{ itemId, name, emoji, optionLabel, qty, doneAt }] }]
  // 品目ごとに「できた」を付けたもの（doneAt あり、B-009 段階2）は、もう作らないので数えない
  // 戻り値: 数の多い順。[{ itemId, name, emoji, total, received, cooking, options: [{ label, qty }], orderIds: [], allergyNos: [] }]
  // allergyNos：アレルギーを伝えた注文の番号。まとめて作るときに見落とさないように（B-044）
  // groups（メニューの optionGroups）を渡すと、options には基本でない選択だけを入れる
  function kitchenTally(orders, groups) {
    const byItem = new Map();
    for (const o of orders || []) {
      if (!ACTIVE.includes(o.status)) continue;
      for (const l of o.lines || []) {
        const qty = Number(l.qty) || 0;
        if (qty <= 0 || l.doneAt) continue;
        const key = l.itemId || l.name;
        let t = byItem.get(key);
        if (!t) {
          t = { itemId: key, name: l.name, emoji: l.emoji || "", total: 0, received: 0, cooking: 0, optionMap: new Map(), orderIds: [], allergyNos: [] };
          byItem.set(key, t);
        }
        t.total += qty;
        t[o.status] += qty;
        const label = shortOptions(l, groups);
        if (label) t.optionMap.set(label, (t.optionMap.get(label) || 0) + qty);
        if (!t.orderIds.includes(o.id)) t.orderIds.push(o.id);
        if (o.allergies?.length && !t.allergyNos.includes(o.orderNo)) t.allergyNos.push(o.orderNo);
      }
    }
    return [...byItem.values()]
      .map(({ optionMap, ...t }) => ({
        ...t,
        options: [...optionMap].map(([label, qty]) => ({ label, qty })).sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label, "ja")),
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "ja"));
  }

  root.kitchenTally = kitchenTally;
  root.kitchenShortOptions = shortOptions;
})(globalThis);
