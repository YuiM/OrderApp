// 人数（大人・お子さま）の選択（B-045）。卓上の QR コードで来たお客様に、最初に「何名様ですか？」を聞く。
// ・選んだ人数は端末に残し、同じテーブルで3時間以内なら聞き直さない（「あとで」も同じ）
// ・お子さまがいれば、おすすめにお酒を出さず、「スタッフを呼ぶ」の先頭に「お子さま用の食器・いす」を出す
// ・注文と一緒にサーバーへ送り、キッチンの注文カードにも出す
// ここは計算だけの純粋な関数。画面の組み立ては app.js（esc() を通す）。node のテストからも読み込める。
(function (root) {
  "use strict";

  const KEEP_MS = 3 * 60 * 60 * 1000; // 3時間（食事が終わるまで）
  const MAX = 20;                     // サーバーの PARTY_MAX と同じ
  const DEFAULT = { adults: 2, children: 0 };

  const int = (v) => (Number.isInteger(v) ? v : NaN);

  /**
   * 保存してある人数のうち、このテーブルで今も使えるもの。
   * 戻り値：{ adults, children } ／ { skipped: true }（「あとで」を選んだ）／ null（まだ聞いていない）
   */
  function current(saved, table, now) {
    if (!saved || typeof saved !== "object" || !table) return null;
    if (String(saved.table) !== String(table)) return null;
    const age = Number(now) - Number(saved.at);
    if (!(age >= 0 && age < KEEP_MS)) return null;
    if (saved.skipped) return { skipped: true };
    const p = normalize(saved);
    return p;
  }

  /** 大人 1〜20・お子さま 0〜20 の整数ならその値、でなければ null */
  function normalize(p) {
    if (!p || typeof p !== "object") return null;
    const adults = int(p.adults);
    const children = p.children === undefined ? 0 : int(p.children);
    if (!(adults >= 1 && adults <= MAX && children >= 0 && children <= MAX)) return null;
    return { adults, children };
  }

  /** −／＋ を押したあとの人数（範囲の外には出さない） */
  function step(p, who, delta) {
    const base = normalize(p) || { ...DEFAULT };
    const min = who === "children" ? 0 : 1;
    const next = { ...base };
    if (who === "adults" || who === "children") next[who] = Math.min(MAX, Math.max(min, base[who] + delta));
    return next;
  }

  /** 注文に付けて送る形（店内飲食で人数を選んだときだけ） */
  function forOrder(p, eatin) {
    const n = eatin ? normalize(p) : null;
    return n ? { adults: n.adults, children: n.children } : undefined;
  }

  const hasKids = (p) => !!normalize(p) && normalize(p).children > 0;

  /** 「スタッフを呼ぶ」の用件。お子さま連れだけの用件（kidsOnly）は、お子さま連れのときだけ先頭に出す */
  function callReasons(reasons, kids) {
    const list = (reasons || []).filter((r) => !r.kidsOnly || kids);
    return [...list.filter((r) => r.kidsOnly), ...list.filter((r) => !r.kidsOnly)];
  }

  /** キッチンの注文カードの人数。{ adults, children } の数（壊れた値なら null） */
  function kitchenCounts(p) {
    const n = normalize(p);
    return n ? { adults: n.adults, children: n.children } : null;
  }

  const api = { current, normalize, step, forOrder, hasKids, callReasons, kitchenCounts, KEEP_MS, MAX, DEFAULT };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.party = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
