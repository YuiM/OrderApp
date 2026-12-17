// 注文の見守り（B-041）：注文状況の画面を離れても（メニューで追加を探している間・カートを見ている間）、
// 調理中の注文の状況を見守り、「できあがり」を画面の下にずっと出しておく。
// ここは「どの注文を見守るか」「下の帯に何を出すか」を決めるだけの純粋な関数。画面の組み立ては app.js（esc() を通す）。
// node のテストからも読み込める。
(function (root) {
  "use strict";

  const WATCH = ["received", "cooking", "ready"]; // お客様に知らせる変化がまだある状態
  const MAX_AGE_MS = 3 * 60 * 60 * 1000; // 3時間より前の注文は見守らない（提供済みの印が付かないまま残ったもの）
  const MAX_WATCH = 3; // 同時に開くリアルタイム接続の上限（ブラウザの同時接続数を使い切らないように）

  const recent = (o, now) => {
    const t = Date.parse(o && o.createdAt);
    return Number.isFinite(t) && now - t <= MAX_AGE_MS && t - now <= 60_000;
  };
  const isWatchable = (o, now) => !!o && WATCH.includes(o.status) && recent(o, now);
  // 帯に出す候補：受付・調理中と、まだ注文状況の画面で見ていないできあがり（新しい順のまま）
  const shown = (history, now, seenReady) => (history || []).filter((o) => isWatchable(o, now) && !(o.status === "ready" && (seenReady || []).includes(o.publicId)));

  /**
   * 見守る注文の publicId（最大3件。開いている注文 → まだ見ていないできあがり → 新しい順の受付・調理中）。
   * history: この端末の注文（新しい順）。now: 今の時刻（ミリ秒）。seenReady: 見たできあがりの publicId
   * current: 注文状況の画面で開いている注文（あれば必ず含める。提供済みで未会計のものも、会計の反映のため）
   */
  function watchTargets(history, now, current, seenReady) {
    const ids = [];
    if (current && current.publicId && current.status !== "cancelled" && !(current.status === "served" && current.settledAt)) ids.push(current.publicId);
    // 帯に出す注文（まだ見ていないできあがり → 新しい順の受付・調理中）を先に見守る。提供済みになったら帯から外すため
    const list = shown(history, now, seenReady);
    for (const o of [...list.filter((x) => x.status === "ready"), ...list.filter((x) => x.status !== "ready")]) {
      if (ids.length >= MAX_WATCH) break;
      if (!ids.includes(o.publicId)) ids.push(o.publicId);
    }
    return ids;
  }

  /**
   * 下の帯に出す注文。できあがりの注文があればそれを最優先（いちばん新しいもの）、なければいちばん新しい受付・調理中の注文。
   * seenReady: できあがりのあとに注文状況の画面で見た注文の publicId（帯から外す）
   * 戻り値: null または { order, kind: "ready" | "cooking" | "received", done, all, others }
   *   done/all: 品目ごとの「できました」の数と品目の数。others: ほかに見守っている注文の数
   */
  function watchSummary(history, now, seenReady) {
    const list = shown(history, now, seenReady);
    if (!list.length) return null;
    const order = list.find((o) => o.status === "ready") || list[0];
    const lines = order.lines || [];
    return {
      order,
      kind: order.status,
      done: order.status === "ready" ? lines.length : lines.filter((l) => l.done).length,
      all: lines.length,
      others: list.length - 1,
    };
  }

  root.orderWatch = { watchTargets, watchSummary, MAX_WATCH };
})(typeof window !== "undefined" ? window : globalThis);
