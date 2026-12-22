// 通信（B-035・B-060）。失敗の扱いだけをまとめる。文言と画面は app.js。node のテストからも読み込める。
(function (root) {
  "use strict";

  /**
   * JSON の API を1回呼ぶ。
   * o.fetch：通信する関数。o.failedText()：通信できなかったときの文（表示中の言語）。
   * o.errorText(body, status)：サーバーがエラーを返したときの文
   * つながらない・応答が途中で切れたときは status 0 のエラーにする（ブラウザの英語の文を画面に出さない）
   */
  async function request(o, path, opts = {}) {
    const failed = () => Object.assign(new Error(o.failedText()), { status: 0 });
    let res;
    try {
      res = await o.fetch(path, { ...opts, headers: { "Content-Type": "application/json", ...(opts.headers || {}) } });
    } catch { throw failed(); }
    let body;
    try { body = await res.json(); } catch {
      if (res.ok) throw failed(); // 途中で切れた応答を成功と扱わない
      body = {};
    }
    if (!res.ok) throw Object.assign(new Error(o.errorText(body, res.status)), { status: res.status, code: body.code });
    return body;
  }

  /** 通信の失敗とサーバーの不調（5xx）だけ、間を空けてやり直す。お客様の操作が原因のエラー（4xx）はすぐ返す */
  async function withRetry(run, { tries = 3, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    for (let i = 1; ; i++) {
      try { return await run(); } catch (e) {
        if ((e.status && e.status < 500) || i >= tries) throw e;
        await wait(600 * i);
      }
    }
  }

  /**
   * 常時つなぐ接続（EventSource）を、want にあるものだけにそろえる（B-041・B-056）。
   * いらない接続は閉じ、切れたもの（CLOSED）は開き直し、つながっているものはそのまま（二重に開かない）。
   * conns：名前 → 接続の Map。create(name)：新しい接続を作る関数
   */
  const CLOSED = 2; // EventSource.CLOSED
  function keepLive(conns, want, create) {
    for (const [name, src] of conns) if (!want.includes(name)) { src.close(); conns.delete(name); }
    for (const name of want) {
      const old = conns.get(name);
      if (old && old.readyState !== CLOSED) continue;
      old?.close();
      conns.set(name, create(name));
    }
  }

  root.net = { request, withRetry, keepLive };
})(typeof window !== "undefined" ? window : globalThis);
