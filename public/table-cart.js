// テーブルのカート（B-043）。同じテーブルの QR を読んだスマホ数台で、1つのカートを作る。
// ・サーバーには「どの料理（＋オプション）をいくつ増やす・減らすか」だけを送る。2台が同時に足しても両方残る
// ・手元のカート（local）と、最後にサーバーから受け取ったカート（base）の差が「まだ送っていない変更」
// ・サーバーから新しいカートが届いたら、それに「まだ送っていない変更」を重ねたものを手元のカートにする
// ここは計算だけの純粋な関数。画面の組み立ては app.js（esc() を通す）。node のテストからも読み込める。
(function (root) {
  "use strict";

  const MAX_QTY = 99; // サーバーの MAX_QTY と同じ

  /** オプションの選択をそろえる：番号は重複なしの昇順、選んでいないグループは省き、グループ名の順に並べる */
  function canonical(opts) {
    const out = {};
    if (!opts || typeof opts !== "object") return out;
    for (const k of Object.keys(opts).sort()) {
      const v = Array.isArray(opts[k]) ? [...new Set(opts[k].map(Number))].filter(Number.isInteger).sort((a, b) => a - b) : [];
      if (v.length) out[k] = v;
    }
    return out;
  }
  /** カートの行の見分け方（料理＋そろえたオプション）。サーバーの行の比べ方と同じ */
  const keyOf = (id, opts) => `${id}|${JSON.stringify(canonical(opts))}`;

  /** カートの行 [{id, opts, qty}] を key → {id, opts, qty} にまとめる（同じ行が2つあれば足す） */
  function toMap(cart) {
    const m = new Map();
    for (const c of cart || []) {
      if (!c || !(c.qty > 0)) continue;
      const k = keyOf(c.id, c.opts);
      const prev = m.get(k);
      m.set(k, { id: c.id, opts: canonical(c.opts), qty: (prev?.qty || 0) + c.qty });
    }
    return m;
  }

  /** base から local への変更。[{ itemId, options, delta }]（サーバーに送る形） */
  function diff(base, local) {
    const a = toMap(base);
    const b = toMap(local);
    const out = [];
    for (const [k, l] of b) {
      const d = l.qty - (a.get(k)?.qty || 0);
      if (d) out.push({ itemId: l.id, options: l.opts, delta: d });
    }
    for (const [k, l] of a) if (!b.has(k)) out.push({ itemId: l.id, options: l.opts, delta: -l.qty });
    return out;
  }

  /** カートに変更を重ねる（0 以下の行は消す、99 まで）。行の順は元のまま、新しい行は後ろに足す */
  function apply(cart, changes) {
    const m = toMap(cart);
    for (const c of changes || []) {
      const k = keyOf(c.itemId, c.options);
      const qty = Math.min(MAX_QTY, (m.get(k)?.qty || 0) + c.delta);
      if (qty > 0) m.set(k, { id: c.itemId, opts: canonical(c.options), qty });
      else m.delete(k);
    }
    return [...m].map(([key, l]) => ({ key, id: l.id, qty: l.qty, opts: l.opts }));
  }

  /** サーバーのカート [{itemId, options, qty}] を手元の形 [{key, id, qty, opts}] にする */
  const fromServer = (lines) => apply([], (lines || []).map((l) => ({ itemId: l.itemId, options: l.options, delta: l.qty })));

  /**
   * サーバーから新しいカートが届いたとき。pending（まだ送っていない変更）を重ねて、手元のカートを作り直す。
   * 戻り値：{ cart: 新しい手元のカート, base: 新しい base, pending: まだ送っていない変更 }
   */
  function rebase(serverLines, base, local) {
    const pending = diff(base, local);
    const nextBase = fromServer(serverLines);
    return { cart: apply(nextBase, pending), base: nextBase, pending };
  }

  /** 前のカートから新しいカートで、増えた料理 [{id, qty}]（ほかのスマホが足したものを知らせるため） */
  function added(before, after) {
    const a = toMap(before);
    const out = [];
    for (const [k, l] of toMap(after)) {
      const d = l.qty - (a.get(k)?.qty || 0);
      if (d > 0) out.push({ id: l.id, qty: d });
    }
    return out;
  }

  /**
   * 1行のうち、このスマホ（mine）とほかのスマホ（others）が入れた数（B-072）。
   * seen はサーバーから最後に受け取った { qty, mine, others }、qty は今の手元の数。まだ送っていない分は、
   * サーバー（service.js の nextOwners）と同じ引き方で先に見せる：増やした分は自分、減らした分は 自分 → 分からない分 → ほか
   */
  function split(seen, qty) {
    let mine = seen?.mine || 0;
    let others = seen?.others || 0;
    let unknown = Math.max(0, (seen?.qty || 0) - mine - others);
    let left = mine + others + unknown - qty;
    if (left < 0) return { mine: mine - left, others, unknown };
    const cut = (n) => { const q = Math.min(left, n); left -= q; return n - q; };
    mine = cut(mine);
    unknown = cut(unknown);
    others = cut(others);
    return { mine, others, unknown };
  }

  /** 保存してある base が、このテーブルのものなら使う（別のテーブル・壊れた値なら空） */
  function savedBase(saved, table) {
    if (!saved || typeof saved !== "object" || String(saved.table) !== String(table) || !Array.isArray(saved.lines)) return [];
    return saved.lines.filter((c) => c && typeof c.id === "string" && Number.isInteger(c.qty) && c.qty > 0);
  }

  /**
   * 別のテーブルの QR を開いたとき、手元のカートのうち新しいテーブルに持っていくもの。
   * 前のテーブルのサーバーに届いている分（saved.lines）は前のテーブルのものなので外し、まだ送っていない分だけ残す
   * 戻り値：{ cart, dropped }（dropped：外したものがあるか）
   */
  function carryOver(saved, table, cart) {
    if (!saved || typeof saved !== "object" || !saved.table || String(saved.table) === String(table)) return { cart, dropped: false };
    const old = savedBase(saved, saved.table);
    const unsent = diff(old, cart).filter((c) => c.delta > 0);
    const kept = apply([], unsent);
    const count = (list) => (list || []).reduce((n, c) => n + c.qty, 0);
    return { cart: kept, dropped: count(kept) < count(cart) };
  }

  const api = { canonical, keyOf, diff, apply, fromServer, rebase, added, savedBase, carryOver, split, MAX_QTY };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.tableCart = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
