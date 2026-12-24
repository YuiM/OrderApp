// アレルギーの「含む可能性」と、キッチンへの伝達（B-044）。画面の組み立ては app.js・kitchen.js（esc() を通す）。
// ここは判定だけの純粋な関数なので、node のテストからも読み込める。
(function (root) {
  "use strict";

  const list = (v) => (Array.isArray(v) ? v : []);

  /**
   * 料理の「含む可能性（同じ油・器具）」の状態。
   * mayContain が配列でなければ "unknown"（お店がまだ確認していない）。空の配列だけを "none"（確認済み・なし）とする。
   * 未確認を「なし」と見せないための区別
   */
  function mayState(item) {
    if (!item || !Array.isArray(item.mayContain)) return "unknown";
    return item.mayContain.length ? "listed" : "none";
  }

  /**
   * 料理（＋選んだオプション）と、お客様が除外中のアレルギーの重なり。
   * 戻り値：{ contains: 使っている, may: 使っていないが含む可能性がある }
   */
  function hits(item, opts, groups, excluded) {
    const used = new Set(list(item?.allergens));
    for (const g of list(item?.options)) {
      for (const i of list(opts?.[g])) for (const a of list(groups?.[g]?.choices?.[i]?.allergens)) used.add(a);
    }
    const ex = list(excluded);
    return { contains: ex.filter((a) => used.has(a)), may: ex.filter((a) => !used.has(a) && list(item?.mayContain).includes(a)) };
  }

  /** 「伝えない」を選んだときに残す印。食材の組み合わせごとなので、除外する食材を変えたら、もう一度「伝える」に戻る */
  const offKey = (excluded) => [...list(excluded)].sort().join(",");
  const tells = (excluded, off) => list(excluded).length > 0 && off !== offKey(excluded);

  /** 注文に付けて送る形。伝えないとき・除外中の食材がないときは undefined */
  function forOrder(excluded, off, known) {
    const as = tells(excluded, off) ? list(known).filter((a) => excluded.includes(a)) : [];
    return as.length ? as : undefined;
  }

  /** 「スタッフを呼ぶ」の用件。アレルギーの食材を選んでいるお客様には「アレルギーの相談」を先頭に出す */
  function sortReasons(reasons, excluded) {
    const rs = list(reasons);
    return list(excluded).length ? [...rs.filter((r) => r.id === "allergy"), ...rs.filter((r) => r.id !== "allergy")] : rs;
  }

  root.allergyNote = { mayState, hits, offKey, tells, forOrder, sortReasons };
})(globalThis);
