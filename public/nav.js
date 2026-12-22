// 「戻る」の扱い（B-066）。料理・スタッフ呼び出し・注文確認のように上に重ねて開く画面を、ブラウザの履歴に1つ足して、
// Android の「戻る」やスワイプで「その画面だけ」閉じられるようにする。
// ×などで閉じたときは history.back() を呼ばず（あとの画面の移動と競合するため）、足した履歴を次の移動で使い回す。
// 履歴に入れるもの：view＝画面、n＝何番目か、sheet＝重ねた画面のために足したものか
(function (root) {
  "use strict";

  function create(history, url) {
    let cur = { view: "menu", n: 0, sheet: false }; // 今いる履歴
    const replace = (view, sheet) => { cur = { view, n: cur.n, sheet }; history.replaceState(cur, "", url()); };
    const add = (view, sheet) => {
      if (cur.sheet) return replace(view, sheet);
      cur = { view, n: cur.n + 1, sheet };
      history.pushState(cur, "", url());
    };
    return {
      // 読み込んだとき。再読み込みなら、前の番号と印を引き継ぐ
      start(view) {
        const s = history.state;
        cur = { view, n: s?.n || 0, sheet: !!s?.sheet };
        history.replaceState(cur, "", url());
      },
      // 重ねる画面を開いた
      open(view) { add(view, true); },
      // メニュー → カートなど、画面そのものを移る
      move(view) { if (cur.view !== view) add(view, false); },
      // 「戻る」「進む」のあと。view：見えている画面、isOpen：重ねた画面が開いているか、close・go：閉じる・移る処理
      pop(state, { view, isOpen, close, go }) {
        const was = cur;
        cur = { view: state?.view || "menu", n: state?.n || 0, sheet: !!state?.sheet };
        if (isOpen) close();
        if (cur.view !== view) go(cur.view);
        // ×で閉じて使い終わった履歴から1つ戻っただけなら、見た目が変わらないので、もう1つ戻る
        else if (!isOpen && was.sheet && !cur.sheet && cur.n === was.n - 1) history.back();
      },
    };
  }

  root.nav = { create };
})(typeof window !== "undefined" ? window : globalThis);
