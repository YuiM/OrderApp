// メニュー検索の文字の揃え方と、英単語を「語の先頭」から当てる判定（B-039・B-042）。
// 全角/半角・大文字/小文字・カタカナ/ひらがな・アクセント記号・区切り記号の違いを無視する。
// 画面の組み立ては app.js（esc() を通す）。node のテストからも読み込める。
(function (root) {
  "use strict";

  const SEP = /[\s・･\-‐－()（）「」]+/g;
  const fold = (str) => String(str ?? "").normalize("NFKC").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
    .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const normalize = (str) => fold(str).replace(SEP, "");

  /** 区切りを除いた文字列（text）と、元の語の始まりの位置（starts）。「House Lemonade」の「lemonade」も語の先頭 */
  function wordsText(str) {
    const starts = new Set();
    let flat = "";
    for (const w of fold(str).split(SEP).filter(Boolean)) { starts.add(flat.length); flat += w; }
    return { text: flat, starts, includes: (x) => flat.includes(x) };
  }

  /** 英字の語は語の先頭から当てる（「tea」が「steamed」に当たらないように）。日本語は部分一致 */
  function hasWord(t, word) {
    const text = t.text;
    if (!/^[a-z0-9]/.test(word)) return text.includes(word);
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
      if (at === 0 || !/[a-z0-9]/.test(text[at - 1]) || t.starts.has(at)) return true;
    }
    return false;
  }

  const api = { normalize, wordsText, hasWord };
  if (typeof module === "object" && module.exports) module.exports = api;
  root.searchText = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
