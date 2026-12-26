(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const yen = (n) => "¥" + n.toLocaleString("ja-JP");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const hm = (iso) => { const d = new Date(iso); return `${d.getHours()}:${pad(d.getMinutes())}`; };

  const store = {
    get(k, fb) { try { const v = localStorage.getItem(k); return v ?? fb; } catch { return fb; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
  };
  store.set("ts_kitchen_key", null); // 旧バージョンが端末に保存していたキーを消す（現在はCookieで認証）

  const state = {
    sound: store.get("ts_kitchen_sound", "on") === "on",
    tab: "board",
    orders: new Map(), // id -> order (進行中のみ)
    fresh: new Set(),  // 新着ハイライト
    menu: null,
    ordering: null,
    bills: [],
    calls: [],
    cancels: [], // お客様が取り消した注文の知らせ（スタッフが「確認」を押すまで残す。B-033）
    groups: null, // 選択肢の一覧（基本の選択を省くため。読めないうちは省かずに全部書く。B-070）
    dense: store.get("ts_kitchen_dense", "off") === "on", // 注文カードを詰めて表示する（この端末だけの設定）
    open: new Set(), // 詰めて表示のとき、くわしく開いている注文の id
    focus: null, // 「いま作るもの」で選んだ料理（itemId）。その料理を含む注文だけを目立たせる
  };
  let es = null;

  class AuthError extends Error {}
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== "/api/kitchen/login") {
      showLogin("ログインの有効期限が切れました。もう一度ログインしてください");
      throw new AuthError(body.error);
    }
    if (!res.ok) throw new Error(body.error || `通信エラー（${res.status}）`);
    return body;
  }
  const report = (e) => { if (!(e instanceof AuthError)) toast(e.message); };

  // ---------- ログイン ----------
  async function login(key) {
    try {
      await api("/api/kitchen/login", { method: "POST", body: JSON.stringify({ key }) });
    } catch (e) {
      $("#loginError").textContent = e.message;
      return false;
    }
    await enterApp();
    return true;
  }
  async function enterApp() {
    $("#loginView").hidden = true;
    $("#kitchenView").hidden = false;
    $("#keyInput").value = "";
    await Promise.all([loadGroups(), loadActive(), loadOrdering(), loadBills(), loadCalls()]);
    connect();
  }
  function showLogin(msg = "") {
    es?.close(); es = null;
    $("#kitchenView").hidden = true;
    $("#loginView").hidden = false;
    $("#loginError").textContent = msg;
    $("#keyInput").focus();
  }
  async function logout() {
    try { await fetch("/api/kitchen/logout", { method: "POST", credentials: "same-origin" }); } catch {}
    showLogin();
  }

  // ---------- リアルタイム接続 ----------
  function connect() {
    es?.close();
    setConn("wait");
    es = new EventSource("/api/kitchen/events"); // ログインCookieで認証（URLにキーを載せない）
    es.onopen = () => { setConn("ok"); loadActive(); loadOrdering(); loadBills(); loadCalls(); }; // 再接続時に取りこぼしを補完
    es.onerror = async () => {
      setConn("ng");
      // ログイン切れで接続できないのか、単なる通信断かを確認する
      try { await api("/api/kitchen/me"); } catch { /* showLogin 済み、または通信断（自動再接続を待つ） */ }
    };
    es.addEventListener("created", (ev) => {
      const o = JSON.parse(ev.data);
      state.orders.set(o.id, o);
      state.fresh.add(o.id);
      setTimeout(() => { state.fresh.delete(o.id); }, 4000);
      renderBoard();
      chime();
      toast(`🆕 新規注文 No.${pad(o.orderNo)}（${o.mode === "eatin" ? `${o.tableNo}番テーブル` : "テイクアウト"}）${o.allergies?.length ? `⚠️ アレルギー：${o.allergies.join("・")}` : ""}`);
      loadBills();
      if (state.tab === "history") loadHistory();
    });
    es.addEventListener("updated", (ev) => {
      const o = JSON.parse(ev.data);
      if (["received", "cooking", "ready"].includes(o.status)) state.orders.set(o.id, o);
      else state.orders.delete(o.id);
      renderBoard();
      loadBills();
      if (state.tab === "history") loadHistory();
    });
    // お客様が調理前に取り消した注文（B-017）。ボードからは "updated" で消えるので、気づけるように知らせる
    es.addEventListener("customerCancelled", (ev) => {
      const c = JSON.parse(ev.data);
      const where = c.mode === "eatin" ? `${Number(c.tableNo)}番テーブル` : "テイクアウト";
      chime();
      toast(`↩️ No.${pad(c.orderNo)}（${where}）をお客様が取り消しました`);
      // トーストを見逃しても分かるように、「確認」を押すまで盤面の上に残す
      state.cancels.push({ key: `${Date.now()}-${c.orderNo}`, orderNo: Number(c.orderNo), where, at: new Date().toISOString() });
      renderCancels();
    });
    es.addEventListener("bills", () => loadBills());
    es.addEventListener("call", (ev) => {
      const c = JSON.parse(ev.data);
      if (!state.calls.some((x) => x.id === c.id)) state.calls.push(c);
      renderCalls();
      chime([660, 990, 660, 990]);
      toast(`🙋 ${c.tableNo}番テーブル：${c.reasonName}`);
    });
    es.addEventListener("callHandled", (ev) => {
      const c = JSON.parse(ev.data);
      state.calls = state.calls.filter((x) => x.id !== c.id);
      renderCalls();
    });
    es.addEventListener("ordering", (ev) => { state.ordering = JSON.parse(ev.data); renderOrdering(); });
    es.addEventListener("season", (ev) => {
      if (!state.menu) return;
      state.menu.shop.season = JSON.parse(ev.data);
      if (state.tab === "items") renderItems();
    });
    es.addEventListener("item", (ev) => {
      const { id, soldOut } = JSON.parse(ev.data);
      const it = state.menu?.items.find((i) => i.id === id);
      if (it) { it.soldOut = soldOut; if (state.tab === "items") renderItems(); }
    });
  }
  function setConn(s) {
    const c = $("#conn");
    c.className = "conn " + (s === "ok" ? "ok" : s === "ng" ? "ng" : "");
    c.querySelector("span").textContent = s === "ok" ? "リアルタイム" : s === "ng" ? "再接続中…" : "接続中";
  }

  // ---------- 注文の受付（一時停止） ----------
  async function loadOrdering() {
    try { state.ordering = await api("/api/kitchen/ordering"); renderOrdering(); } catch (e) { report(e); }
  }
  function renderOrdering() {
    const o = state.ordering;
    if (!o) return;
    const btn = $("#orderingBtn");
    btn.classList.toggle("paused", !o.open);
    btn.textContent = o.paused ? "⏸ 受付停止中" : o.open ? "🟢 注文受付中" : "🕘 営業時間外";
    btn.title = o.open ? "クリックで注文の受付を一時停止" : o.message;
    $("#pausedBanner").hidden = !o.paused;
    $("#pausedBanner").textContent = o.paused ? `⏸ 注文の受付を一時停止しています（お客様への表示：「${o.message}」）` : "";
  }
  async function toggleOrdering() {
    const pausing = !state.ordering?.paused;
    let message;
    if (pausing) {
      message = prompt("注文の受付を一時停止します。\nお客様の画面に表示するメッセージ（空欄なら標準の文言）:", state.ordering?.pauseMessage || "");
      if (message === null) return; // キャンセル
    } else if (!confirm("注文の受付を再開しますか？")) {
      return;
    }
    try {
      state.ordering = await api("/api/kitchen/ordering", { method: "PATCH", body: JSON.stringify({ paused: pausing, message }) });
      renderOrdering();
      toast(pausing ? "注文の受付を一時停止しました" : "注文の受付を再開しました");
    } catch (e) { report(e); }
  }

  // ---------- スタッフ呼び出し ----------
  async function loadCalls() {
    try { state.calls = await api("/api/kitchen/calls"); renderCalls(); } catch (e) { report(e); }
  }
  function renderCalls() {
    const bar = $("#callsBar");
    bar.hidden = state.calls.length === 0;
    const ago = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso)) / 60000));
    bar.innerHTML = state.calls.map((c) => `
      <div class="call-chip ${ago(c.createdAt) >= 3 ? "late" : ""}">
        <span class="call-what">${esc(c.emoji)} <b>${c.tableNo}番</b> ${esc(c.reasonName)}</span>
        <span class="call-ago">${ago(c.createdAt)}分前</span>
        <button class="kbtn small go-ready" data-call="${c.id}">対応済み</button>
      </div>`).join("");
  }
  function renderCancels() {
    const bar = $("#cancelsBar");
    bar.hidden = state.cancels.length === 0;
    bar.innerHTML = state.cancels.map((c) => `
      <div class="cancel-chip">
        <span class="call-what">↩️ <b>No.${pad(c.orderNo)}</b>（${esc(c.where)}）をお客様が取り消しました。作らないでください</span>
        <span class="call-ago">${hm(c.at)}</span>
        <button class="kbtn small" data-cancel-ack="${esc(c.key)}">確認</button>
      </div>`).join("");
  }

  async function handleCall(btn) {
    btn.disabled = true;
    try {
      await api(`/api/kitchen/calls/${btn.dataset.call}/handle`, { method: "POST" });
      state.calls = state.calls.filter((x) => x.id !== Number(btn.dataset.call));
      renderCalls();
    } catch (e) { report(e); btn.disabled = false; }
  }

  // ---------- 注文ボード ----------
  async function loadActive() {
    try {
      const list = await api("/api/kitchen/orders?scope=active");
      state.orders = new Map(list.map((o) => [o.id, o]));
      renderBoard();
    } catch (e) { report(e); }
  }

  async function loadGroups() {
    try {
      state.groups = (await api("/api/kitchen/menu")).optionGroups;
      renderBoard();
    } catch (e) { report(e); }
  }

  const NEXT = {
    received: { to: "cooking", label: "調理開始", cls: "go-cooking" },
    cooking: { to: "ready", label: "できあがり", cls: "go-ready" },
    ready: { to: "served", label: "提供済み", cls: "go-served" },
  };
  const BACK = { cooking: "received", ready: "cooking" };

  // お客様が伝えたアレルギー（B-044）と、その料理との重なり
  const alJoin = (as) => (as || []).map(esc).join("・");
  function hitText(l) {
    const h = l.allergyHits;
    return [h?.contains?.length ? `${alJoin(h.contains)}を使う料理` : "", h?.may?.length ? `${alJoin(h.may)}を含む可能性` : ""].filter(Boolean).join("／");
  }

  // 「含む可能性」をお店が確認していない料理。問題なしと見せないよう、カードに1回まとめて出す
  function unknownText(o) {
    const un = o.lines.filter((l) => l.allergyHits?.unknown);
    if (!un.length) return "";
    const which = un.length === o.lines.length ? "全品" : [...new Set(un.map((l) => esc(l.name)))].join("、");
    return `<small>含む可能性（同じ油・器具）は未確認：${which}</small>`;
  }

  // 品目の1行。新規受付・調理中のあいだは、押すとその品目だけ「できた」になる（B-009 段階2）
  // short：詰めて表示。基本の選択を省く（読み上げの名前には全部入れる）
  function lineRow(o, l, short = false) {
    const hit = state.focus != null && (l.itemId || l.name) === state.focus ? "hit" : "";
    const hitNote = hitText(l); // 中の文字は esc() 済み
    const opt = short ? window.kitchenShortOptions(l, state.groups) : l.optionLabel;
    const body = `<span class="q">×${l.qty}</span><span class="l-name">${esc(l.name)}${opt ? `<span class="o">${esc(opt)}</span>` : ""}${hitNote ? `<span class="l-allergy">⚠️ ${hitNote}</span>` : ""}</span>`;
    const done = !!l.doneAt;
    if (o.status === "ready" || l.id == null) return `<li class="${hit} ${done ? "done" : ""}">${body}</li>`;
    const label = esc(l.name) + (l.optionLabel ? `（${esc(l.optionLabel)}）` : "") + ` ×${Number(l.qty)}` + (hitNote ? `、注意：${hitNote}` : "");
    return `<li class="${hit} ${done ? "done" : ""}"><button type="button" class="line-btn" data-line="${Number(l.id)}" data-order="${Number(o.id)}"
      aria-pressed="${done}" aria-label="${label}：${done ? "できた（押すと戻す）" : "押すとできた"}">
      <span class="check" aria-hidden="true">${done ? "✓" : ""}</span>${body}</button></li>`;
  }

  // 何品のうち何品できたか（1品でもできたときだけ出す）
  function progress(o) {
    if (o.status === "ready") return "";
    const done = o.lines.filter((l) => l.doneAt).length;
    return done ? `<span class="t-progress">${done}/${o.lines.length}品できた</span>` : "";
  }

  async function toggleLine(btn) {
    const id = Number(btn.dataset.order);
    const o = state.orders.get(id);
    const line = o?.lines.find((l) => l.id === Number(btn.dataset.line));
    if (!line) return;
    btn.disabled = true;
    try {
      const updated = await api(`/api/kitchen/orders/${id}/lines/${line.id}`, { method: "PATCH", body: JSON.stringify({ done: !line.doneAt }) });
      if (["received", "cooking", "ready"].includes(updated.status)) state.orders.set(id, updated);
      else state.orders.delete(id);
      renderBoard();
      if (updated.status === "ready" && o.status !== "ready") toast(`✅ No.${pad(updated.orderNo)} は全品できあがりました`);
    } catch (e) {
      report(e);
      btn.disabled = false;
    }
  }

  // 人数（B-045）。お子さまがいれば目立たせる（取り皿・いす・お酒の確認のため）
  function partyLabel(p) {
    const n = window.party.kitchenCounts(p);
    if (!n) return "";
    const a = Number(n.adults);
    const c = Number(n.children);
    return ` <span class="t-party${c ? " kids" : ""}">👥 大人${a}${c ? `・<b>子ども${c}</b>` : ""}</span>`;
  }

  // 詰めて表示の1件（B-070）。間違えると困るもの（アレルギー・ご要望・お子さま・お名前）は隠さない。
  // 取消・戻す・大人の人数・注文の時刻は、番号を押して開くと出る
  function denseTicket(o, { cls, mins, target, next }) {
    const where = o.mode === "eatin"
      ? `<span class="t-where">${Number(o.tableNo)}番</span>`
      : `<span class="t-where takeout">🛍 ${esc(o.pickupTime)}</span>`;
    const kids = Number(window.party.kitchenCounts(o.party)?.children) || 0;
    const doneCount = o.status === "ready" ? 0 : o.lines.filter((l) => l.doneAt).length;
    const meta = [o.customerName ? `${esc(o.customerName)} 様` : "", kids ? partyLabel(o.party) : ""].filter(Boolean).join(" ");
    return `<article class="ticket dense ${cls}" aria-label="注文 ${pad(o.orderNo)}">
      <div class="t-head"><button type="button" class="t-open" data-open="${Number(o.id)}" aria-expanded="false" aria-label="注文 ${pad(o.orderNo)} をくわしく見る（取消・戻す）"><span class="t-no">${pad(o.orderNo)}</span><span aria-hidden="true">▾</span></button>${where}
        <span class="elapsed" title="目安${target}分">${mins}分</span>${doneCount ? `<span class="t-progress">${doneCount}/${o.lines.length}品</span>` : ""}
        <button class="kbtn ${next.cls}" data-id="${o.id}" data-to="${next.to}">${next.label}</button></div>
      ${meta ? `<div class="t-meta">${meta}</div>` : ""}
      ${allergyBox(o)}
      <ul class="t-lines">${o.lines.map((l) => lineRow(o, l, true)).join("")}</ul>
      ${o.note ? `<div class="t-note">📝 ${esc(o.note)}</div>` : ""}
    </article>`;
  }
  const allergyBox = (o) => (o.allergies?.length ? `<div class="t-allergy" role="note">⚠️ アレルギー：<b>${alJoin(o.allergies)}</b>${unknownText(o)}</div>` : "");

  function ticket(o) {
    const mins = Math.floor((Date.now() - new Date(o.createdAt)) / 60000);
    const target = o.estimatedMinutes ?? 15; // 注文時にお客様へ伝えた目安を過ぎたら強調
    const late = o.status !== "ready" && mins >= target;
    const where = o.mode === "eatin"
      ? `<span class="t-where">🍽 ${o.tableNo}番</span>`
      : `<span class="t-where takeout">🛍 ${esc(o.pickupTime)}</span>`;
    const next = NEXT[o.status];
    const hasFocus = state.focus != null && o.lines.some((l) => (l.itemId || l.name) === state.focus);
    const focusCls = state.focus == null ? "" : hasFocus ? "match" : "dim";
    const cls = `${o.status} ${state.fresh.has(o.id) ? "new" : ""} ${late ? "late" : ""} ${focusCls}`;
    if (state.dense && !state.open.has(o.id)) return denseTicket(o, { cls, mins, target, next });
    return `<article class="ticket ${cls}" aria-label="注文 ${pad(o.orderNo)}">
      <div class="t-head"><span class="t-no">${pad(o.orderNo)}</span>${where}${progress(o)}<span class="elapsed">${hm(o.createdAt)}・${mins}分経過<small>（目安${target}分）</small></span></div>
      ${o.customerName || o.party ? `<div class="t-meta">${o.customerName ? `${esc(o.customerName)} 様` : ""}${partyLabel(o.party)}</div>` : ""}
      ${allergyBox(o)}
      <ul class="t-lines">${o.lines.map((l) => lineRow(o, l)).join("")}</ul>
      ${o.note ? `<div class="t-note">📝 ${esc(o.note)}</div>` : ""}
      <div class="t-actions">
        ${state.dense ? `<button type="button" class="kbtn link" data-open="${Number(o.id)}" aria-expanded="true">閉じる</button>` : ""}
        ${BACK[o.status] ? `<button class="kbtn link" data-id="${o.id}" data-to="${BACK[o.status]}">戻す</button>` : ""}
        ${o.status !== "ready" && !o.settledAt ? `<button class="kbtn link" data-id="${o.id}" data-to="cancelled" data-confirm="1">取消</button>` : ""}
        <button class="kbtn ${next.cls}" data-id="${o.id}" data-to="${next.to}">${next.label}</button>
      </div>
    </article>`;
  }

  // 「いま作るもの」：新規受付と調理中を料理ごとに合計する（B-009）。数えるのは kitchen-tally.js
  function renderTally() {
    const list = window.kitchenTally ? window.kitchenTally([...state.orders.values()], state.groups) : [];
    if (state.focus != null && !list.some((t) => t.itemId === state.focus)) state.focus = null; // その料理が無くなったら解除
    $("#tally").hidden = list.length === 0;
    $("#tallyList").innerHTML = list.map((t) => {
      const on = t.itemId === state.focus;
      const opts = t.options.length ? `<span class="tally-opt">${t.options.map((x) => `${esc(x.label)} ×${x.qty}`).join("／")}</span>` : "";
      return `<button type="button" class="tally-chip ${on ? "on" : ""}" data-tally="${esc(t.itemId)}" aria-pressed="${on}">
        <b class="tally-qty">×${t.total}</b><span class="tally-name">${esc(t.name)}</span>${opts}${t.allergyNos.length ? `<span class="tally-allergy">⚠️ アレルギー No.${t.allergyNos.map((n) => esc(pad(n))).join("・")}</span>` : ""}</button>`;
    }).join("");
    $("#tallyCount").textContent = `${list.length}品`; // 全部見えていないときに気づけるように
    // 見出しの横：ふだんは読み方、料理を選んだら新規と調理中の内訳
    const f = list.find((t) => t.itemId === state.focus);
    $("#tallySub").textContent = f
      ? `${f.name}：新規受付 ${f.received}・調理中 ${f.cooking}（もう一度押すと解除）`
      : "オレンジ色は、基本（普通・レギュラー・ホットなど）と違う注文。料理を押すと、その注文だけを目立たせます";
  }

  function renderBoard() {
    $("#denseBtn").setAttribute("aria-pressed", String(state.dense));
    $("#boardTab").classList.toggle("is-dense", state.dense);
    renderTally();
    const groups = { received: [], cooking: [], ready: [] };
    for (const o of state.orders.values()) groups[o.status]?.push(o);
    for (const [s, list] of Object.entries(groups)) {
      list.sort((a, b) => a.id - b.id);
      $(`#col-${s}`).innerHTML = list.length ? list.map(ticket).join("") : `<div class="col-empty">なし</div>`;
      $(`#cnt-${s}`).textContent = list.length;
    }
    $("#activeCount").textContent = groups.received.length + groups.cooking.length;
    document.title = (groups.received.length ? `(${groups.received.length}) ` : "") + "キッチン | Trattoria Sole";
  }

  async function changeStatus(btn) {
    const id = Number(btn.dataset.id);
    const to = btn.dataset.to;
    const o = state.orders.get(id);
    if (btn.dataset.confirm && !confirm(`No.${pad(o?.orderNo ?? 0)} の注文を取り消しますか？\nお客様の画面にも「取り消されました」と表示されます。`)) return;
    btn.disabled = true;
    try {
      const updated = await api(`/api/kitchen/orders/${id}`, { method: "PATCH", body: JSON.stringify({ status: to }) });
      if (["received", "cooking", "ready"].includes(updated.status)) state.orders.set(id, updated);
      else state.orders.delete(id);
      renderBoard();
    } catch (e) {
      report(e);
      btn.disabled = false;
    }
  }

  // ---------- お会計（レジ） ----------
  async function loadBills() {
    try {
      state.bills = await api("/api/kitchen/bills");
      $("#billCount").textContent = state.bills.length;
      if (state.tab === "bills") renderBills();
    } catch (e) { report(e); }
  }
  function renderBills() {
    const list = state.bills;
    $("#billsList").innerHTML = list.length ? list.map((b) => {
      // 見出しと読み上げ（aria-label）に同じ文を使う。お客様の名前は esc() 済みで、タグは含まない
      const label = b.mode === "eatin"
        ? `${b.tableNo}番テーブル`
        : `テイクアウト No.${pad(b.orders[0].orderNo)}${b.customerName ? `（${esc(b.customerName)} 様）` : ""}`;
      const title = `${b.mode === "eatin" ? "🍽" : "🛍"} ${label}`;
      const lines = b.orders.flatMap((o) => o.lines);
      return `<article class="bill" aria-label="${label}">
        <header class="bill-head">
          <h3>${title}</h3>
          <span class="bill-meta">${b.orders.length}件の注文・${hm(b.firstAt)}〜${b.pickupTime ? `・受取 ${esc(b.pickupTime)}` : ""}</span>
          ${b.allServed ? "" : `<span class="bill-warn">提供前の料理あり</span>`}
        </header>
        <ul class="bill-lines">${lines.map((l) => `
          <li><span class="bl-name">${esc(l.name)}${l.optionLabel ? `<small>${esc(l.optionLabel)}</small>` : ""}</span><span class="bl-qty">×${l.qty}</span><span class="bl-sum">${yen(l.unitPrice * l.qty)}</span></li>`).join("")}
        </ul>
        <footer class="bill-foot">
          <div class="bill-total"><small>合計（税込・うち消費税 ${yen(b.tax)}）</small><strong>${yen(b.total)}</strong></div>
          <button class="kbtn go-ready settle" data-settle="${b.orderIds.join(",")}" data-title="${label}" data-total="${b.total}">会計済みにする</button>
        </footer>
      </article>`;
    }).join("") : `<div class="col-empty">未会計の注文はありません</div>`;
  }
  async function settle(btn, settled = true) {
    const ids = btn.dataset.settle.split(",").map(Number);
    const msg = settled
      ? `${btn.dataset.title}\n合計 ${yen(Number(btn.dataset.total))} を会計済みにしますか？`
      : "この注文の会計を取り消して、未会計に戻しますか？";
    if (!confirm(msg)) return;
    btn.disabled = true;
    try {
      await api("/api/kitchen/bills/settle", { method: "POST", body: JSON.stringify({ orderIds: ids, settled }) });
      toast(settled ? "会計済みにしました" : "未会計に戻しました");
      await loadBills();
      if (state.tab === "history") loadHistory();
    } catch (e) {
      report(e);
      btn.disabled = false;
    }
  }

  // ---------- メニュー管理（品切れ・季節） ----------
  async function loadItems() {
    try {
      state.menu = await api("/api/kitchen/menu");
      renderItems();
    } catch (e) { report(e); }
  }
  function renderItems() {
    const m = state.menu;
    const cur = m.shop.season;
    const byId = Object.fromEntries(m.seasons.map((s) => [s.id, s]));
    $("#seasonNow").textContent = cur.mode === "auto"
      ? `日付から自動判定中：現在は ${esc(cur.emoji)}${cur.name}メニュー`
      : `手動で ${esc(cur.emoji)}${cur.name}メニューに固定中（自動なら ${esc(byId[cur.auto].emoji)}${byId[cur.auto].name}）`;
    $("#seasonSwitch").innerHTML = [{ id: "auto", emoji: "🗓", name: "自動" }, ...m.seasons].map((s) =>
      `<button role="radio" aria-checked="${cur.mode === s.id}" class="${cur.mode === s.id ? "active" : ""}" data-season="${s.id}">${esc(s.emoji)} ${esc(s.name)}</button>`).join("");
    const badges = (i) => i.seasons.map((id) => `<span class="s-badge">${esc(byId[id].emoji)}${esc(byId[id].name)}</span>`).join("");
    const out = (i) => i.seasons.length > 0 && !i.seasons.includes(cur.id);
    $("#itemsList").innerHTML = m.categories.map((c) => `
      <h3 class="cat-title">${esc(c.name)}</h3>
      ${m.items.filter((i) => i.cat === c.id).map((i) => `
        <label class="item-row ${i.soldOut ? "off" : ""} ${out(i) ? "out" : ""}">
          <span class="em" aria-hidden="true">${esc(i.emoji)}</span>
          <span class="nm">${esc(i.name)}${badges(i)}<small>${yen(i.price)}・${i.soldOut ? "品切れ中" : "販売中"}${i.allergens.length ? `・${i.allergens.map(esc).join("/")}` : ""}</small></span>
          <span class="switch"><input type="checkbox" data-item="${i.id}" ${i.soldOut ? "" : "checked"} aria-label="${esc(i.name)}を販売"><span></span></span>
        </label>`).join("")}`).join("");
  }
  async function toggleItem(input) {
    const id = input.dataset.item;
    const soldOut = !input.checked;
    input.disabled = true;
    try {
      await api(`/api/kitchen/items/${id}`, { method: "PATCH", body: JSON.stringify({ soldOut }) });
      const it = state.menu.items.find((i) => i.id === id);
      it.soldOut = soldOut;
      renderItems();
      toast(`${it.name}を${soldOut ? "品切れ" : "販売中"}にしました`);
    } catch (e) {
      input.checked = !input.checked;
      input.disabled = false;
      report(e);
    }
  }

  // ---------- 本日の注文・売上 ----------
  const STATUS_LABEL = { received: "受付", cooking: "調理中", ready: "提供待ち", served: "提供済み", cancelled: "取消" };
  async function loadHistory() {
    try {
      const [list, sum] = await Promise.all([api("/api/kitchen/orders?scope=all"), api("/api/kitchen/summary")]);
      const valid = sum.orders - sum.cancelled;
      $("#stats").innerHTML = `
        <div class="stat"><small>本日の売上（税込）</small><strong>${yen(sum.sales)}</strong></div>
        <div class="stat"><small>会計済み / 未会計</small><strong>${yen(sum.settledSales)}</strong> <small style="display:inline">/ ${yen(sum.unsettledSales)}（${sum.unsettled}件）</small></div>
        <div class="stat"><small>注文数</small><strong>${valid}</strong> <small style="display:inline">件（取消 ${sum.cancelled}）</small></div>
        <div class="stat"><small>客単価（注文あたり）</small><strong>${yen(valid ? Math.round(sum.sales / valid) : 0)}</strong></div>
        <div class="stat"><small>人気メニュー</small><ol>${sum.topItems.map((t) => `<li>${esc(t.name)}（${t.qty}）</li>`).join("") || "<li>—</li>"}</ol></div>`;
      $("#historyBody").innerHTML = list.map((o) => `<tr>
        <td><b>${pad(o.orderNo)}</b></td>
        <td>${hm(o.createdAt)}</td>
        <td>${o.mode === "eatin" ? `${o.tableNo}番テーブル` : `テイクアウト ${esc(o.pickupTime)}`}</td>
        <td>${o.lines.map((l) => `${esc(l.name)} ×${l.qty}`).join("<br>")}</td>
        <td class="num">${yen(o.total)}</td>
        <td><span class="pill ${o.status}">${STATUS_LABEL[o.status]}</span></td>
        <td>${o.status === "cancelled" ? "—" : o.settledAt
          ? `<span class="pill ready">済 ${hm(o.settledAt)}</span> <button class="kbtn link" data-settle="${o.id}" data-unsettle="1">取消</button>`
          : `<span class="pill received">未</span>`}</td>
      </tr>`).join("") || `<tr><td colspan="7" style="text-align:center;color:var(--muted)">本日の注文はまだありません</td></tr>`;
    } catch (e) { report(e); }
  }

  // ---------- 通知音 ----------
  let audio;
  function initAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audio ??= new Ctx();
      audio?.resume?.();
    } catch {}
    return audio;
  }
  function chime(notes = [880, 1175, 1568]) {
    if (!state.sound || !initAudio()) return;
    try {
      const t = audio.currentTime;
      notes.forEach((f, i) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; o.type = "sine";
        g.gain.setValueAtTime(0.0001, t + i * 0.15);
        g.gain.exponentialRampToValueAtTime(0.3, t + i * 0.15 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.15 + 0.4);
        o.connect(g).connect(audio.destination);
        o.start(t + i * 0.15); o.stop(t + i * 0.15 + 0.45);
      });
    } catch {}
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
  }

  function switchTab(tab) {
    state.tab = tab;
    $$(".k-tab").forEach((t) => {
      const on = t.dataset.tab === tab;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    for (const id of ["board", "bills", "items", "history"]) $(`#${id}Tab`).hidden = tab !== id;
    $("#denseBtn").hidden = tab !== "board"; // 注文の画面だけの操作
    if (tab === "bills") { renderBills(); loadBills(); }
    if (tab === "items") loadItems();
    if (tab === "history") loadHistory();
  }

  // ---------- 初期化 ----------
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginError").textContent = "";
    initAudio(); // ブラウザの制約上、ユーザー操作時に音声を有効化しておく
    const btn = e.submitter;
    if (btn) btn.disabled = true;
    await login($("#keyInput").value);
    if (btn) btn.disabled = false;
  });
  $("#logoutBtn").onclick = () => logout();
  $("#orderingBtn").onclick = () => toggleOrdering();
  $("#soundBtn").onclick = () => {
    state.sound = !state.sound;
    store.set("ts_kitchen_sound", state.sound ? "on" : "off");
    $("#soundBtn").textContent = state.sound ? "🔔 ON" : "🔕 OFF";
    if (state.sound) chime();
  };
  $("#soundBtn").textContent = state.sound ? "🔔 ON" : "🔕 OFF";
  $("#denseBtn").onclick = () => {
    state.dense = !state.dense;
    state.open.clear();
    store.set("ts_kitchen_dense", state.dense ? "on" : "off");
    renderBoard();
  };
  $$(".k-tab").forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));
  document.addEventListener("click", (e) => {
    const ln = e.target.closest("button[data-line]");
    if (ln) return toggleLine(ln);
    const b = e.target.closest("button[data-to]");
    if (b) return changeStatus(b);
    const s = e.target.closest("button[data-settle]");
    if (s) return settle(s, !s.dataset.unsettle);
    const c = e.target.closest("button[data-call]");
    if (c) return handleCall(c);
    const t = e.target.closest("button[data-tally]");
    if (t) { state.focus = state.focus === t.dataset.tally ? null : t.dataset.tally; return renderBoard(); }
    const op = e.target.closest("button[data-open]");
    if (op) {
      const id = Number(op.dataset.open);
      state.open.has(id) ? state.open.delete(id) : state.open.add(id);
      renderBoard();
      return document.querySelector(`button[data-open="${id}"]`)?.focus(); // 描き直しでフォーカスを失わないように
    }
    const a = e.target.closest("button[data-cancel-ack]");
    if (a) { state.cancels = state.cancels.filter((x) => x.key !== a.dataset.cancelAck); return renderCancels(); }
  });
  $("#itemsList").addEventListener("change", (e) => { if (e.target.dataset.item) toggleItem(e.target); });
  $("#seasonSwitch").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-season]");
    if (!b || b.classList.contains("active")) return;
    try {
      const { season } = await api("/api/kitchen/settings", { method: "PATCH", body: JSON.stringify({ seasonMode: b.dataset.season }) });
      state.menu.shop.season = season;
      renderItems();
      toast(season.mode === "auto" ? `季節を自動判定に戻しました（${esc(season.emoji)}${season.name}）` : `${esc(season.emoji)}${season.name}メニューに切り替えました`);
    } catch (err) { report(err); }
  });

  const tick = () => { const d = new Date(); $("#clock").textContent = `${d.getHours()}:${pad(d.getMinutes())}`; };
  tick();
  setInterval(tick, 10000);
  setInterval(() => { if (state.tab === "board" && state.orders.size) renderBoard(); if (state.calls.length) renderCalls(); }, 30000); // 経過時間の更新
  setInterval(() => { if (!$("#kitchenView").hidden) loadOrdering(); }, 60000); // 営業時間の切り替わりを反映

  // すでにログイン済み（Cookieが有効）ならそのまま開く
  fetch("/api/kitchen/me", { credentials: "same-origin" })
    .then((r) => (r.ok ? enterApp() : showLogin()))
    .catch(() => showLogin("サーバーに接続できません"));
})();
