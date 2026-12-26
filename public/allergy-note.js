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
   * 戻り値：{ contains: 使っている, may: 使っていないが含む可能性がある, unknown: 使っていない食材があり、含む可能性をお店が未確認 }
   * 判定は server/service.js の allergyHits とそろえる
   */
  function hits(item, opts, groups, excluded) {
    const used = new Set(list(item?.allergens));
    for (const g of list(item?.options)) {
      for (const i of list(opts?.[g])) for (const a of list(groups?.[g]?.choices?.[i]?.allergens)) used.add(a);
    }
    const contains = list(excluded).filter((a) => used.has(a));
    const rest = list(excluded).filter((a) => !used.has(a));
    return { contains, may: rest.filter((a) => list(item?.mayContain).includes(a)), unknown: rest.length > 0 && mayState(item) === "unknown" };
  }

  /** 「伝えない」を選んだときに残す印。食材を変えたとき・注文を送ったあとは app.js が消し、もう一度「伝える」に戻す */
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

  /**
   * 知らないうちに（画面を消していた間など）、テーブルのカートの料理が減ったか。
   * before：この端末が最後に知っていたカート、after：サーバーの今のカート（どちらも [{ key, qty }]）
   */
  function decreased(before, after) {
    const now = new Map(list(after).map((c) => [c.key, c.qty]));
    return list(before).some((c) => (now.get(c.key) || 0) < c.qty);
  }

  root.allergyNote = { decreased, mayState, hits, offKey, tells, forOrder, sortReasons };
})(globalThis);
