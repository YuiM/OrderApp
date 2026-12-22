// 「戻る」の扱い（B-066）。料理・スタッフ呼び出し・注文確認のように上に重ねて開く画面を、ブラウザの履歴に1つ足して、
// Android の「戻る」やスワイプで「その画面だけ」閉じられるようにする。
// ×などで閉じたときは history.back() を呼ばず（あとの画面の移動と競合するため）、足した履歴を次の移動で使い回す。
(function (root) {
  "use strict";

  function create(history, url) {
    let onSheet = false; // 今いる履歴が、重ねて開いた画面のために足したものか
    return {
      // 重ねる画面を開いた
      open(view) {
        if (onSheet) history.replaceState({ view, sheet: true }, "", url());
        else history.pushState({ view, sheet: true }, "", url());
        onSheet = true;
      },
      // メニュー → カートなど、画面そのものを移る
      move(view) {
        if (history.state?.view === view) return;
        if (onSheet) history.replaceState({ view }, "", url());
        else history.pushState({ view }, "", url());
        onSheet = false;
      },
      // 「戻る」「進む」のあと、何をするか。view：今見えている画面、isOpen：重ねた画面が開いているか
      //   close：重ねた画面だけ閉じる ／ skip：使い終わった履歴だったので、もう1つ戻る ／ stay：何もしない ／ go：to へ移る
      pop(state, { view, isOpen }) {
        const was = onSheet;
        onSheet = !!state?.sheet;
        const to = state?.view || "menu";
        if (to !== view) return { action: "go", to };
        if (isOpen) return { action: "close", to };
        return { action: was && !onSheet ? "skip" : "stay", to };
      },
    };
  }

  root.nav = { create };
})(typeof window !== "undefined" ? window : globalThis);
