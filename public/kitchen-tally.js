// キッチンの「いま作るもの」：新規受付と調理中の注文を、料理ごとに合計する（B-009）。
// 画面の組み立ては kitchen.js（esc() を通す）。ここは数えるだけの純粋な関数なので、node のテストからも読み込める。
(function (root) {
  "use strict";

  const ACTIVE = ["received", "cooking"];

  // orders: [{ id, status, lines: [{ itemId, name, emoji, optionLabel, qty, doneAt }] }]
  // 品目ごとに「できた」を付けたもの（doneAt あり、B-009 段階2）は、もう作らないので数えない
  // 戻り値: 数の多い順。[{ itemId, name, emoji, total, received, cooking, options: [{ label, qty }], orderIds: [], allergyNos: [] }]
  // allergyNos：アレルギーを伝えた注文の番号。まとめて作るときに見落とさないように（B-044）
  function kitchenTally(orders) {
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
        const label = l.optionLabel || "";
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
})(globalThis);
