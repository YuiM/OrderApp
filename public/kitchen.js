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

  const state = {
    key: store.get("ts_kitchen_key", ""),
    sound: store.get("ts_kitchen_sound", "on") === "on",
    tab: "board",
    orders: new Map(), // id -> order (進行中のみ)
    fresh: new Set(),  // 新着ハイライト
    menu: null,
  };
  let es = null;

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { "Content-Type": "application/json", "X-Kitchen-Key": state.key, ...(opts.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) { logout("キーが正しくありません"); throw new Error(body.error); }
    if (!res.ok) throw new Error(body.error || `通信エラー（${res.status}）`);
    return body;
  }

  // ---------- ログイン ----------
  async function login(key) {
    state.key = key;
    try {
      await api("/api/kitchen/summary");
    } catch {
      return false;
    }
    store.set("ts_kitchen_key", key);
    $("#loginView").hidden = true;
    $("#kitchenView").hidden = false;
    await loadActive();
    connect();
    return true;
  }
  function logout(msg = "") {
    es?.close(); es = null;
    state.key = "";
    store.set("ts_kitchen_key", null);
    $("#kitchenView").hidden = true;
    $("#loginView").hidden = false;
    $("#loginError").textContent = msg;
    $("#keyInput").value = "";
    $("#keyInput").focus();
  }

  // ---------- リアルタイム接続 ----------
  function connect() {
    es?.close();
    setConn("wait");
    es = new EventSource(`/api/kitchen/events?key=${encodeURIComponent(state.key)}`);
    es.onopen = () => { setConn("ok"); loadActive(); }; // 再接続時に取りこぼしを補完
    es.onerror = () => setConn("ng");
    es.addEventListener("created", (ev) => {
      const o = JSON.parse(ev.data);
      state.orders.set(o.id, o);
      state.fresh.add(o.id);
      setTimeout(() => { state.fresh.delete(o.id); }, 4000);
      renderBoard();
      chime();
      toast(`🆕 新規注文 No.${pad(o.orderNo)}（${o.mode === "eatin" ? `${o.tableNo}番テーブル` : "テイクアウト"}）`);
      if (state.tab === "history") loadHistory();
    });
    es.addEventListener("updated", (ev) => {
      const o = JSON.parse(ev.data);
      if (["received", "cooking", "ready"].includes(o.status)) state.orders.set(o.id, o);
      else state.orders.delete(o.id);
      renderBoard();
      if (state.tab === "history") loadHistory();
    });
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

  // ---------- 注文ボード ----------
  async function loadActive() {
    try {
      const list = await api("/api/kitchen/orders?scope=active");
      state.orders = new Map(list.map((o) => [o.id, o]));
      renderBoard();
    } catch (e) { toast(e.message); }
  }

  const NEXT = {
    received: { to: "cooking", label: "調理開始", cls: "go-cooking" },
    cooking: { to: "ready", label: "できあがり", cls: "go-ready" },
    ready: { to: "served", label: "提供済み", cls: "go-served" },
  };
  const BACK = { cooking: "received", ready: "cooking" };

  function ticket(o) {
    const mins = Math.floor((Date.now() - new Date(o.createdAt)) / 60000);
    const late = o.status !== "ready" && mins >= 15;
    const where = o.mode === "eatin"
      ? `<span class="t-where">🍽 ${o.tableNo}番</span>`
      : `<span class="t-where takeout">🛍 ${esc(o.pickupTime)}</span>`;
    const next = NEXT[o.status];
    return `<article class="ticket ${o.status} ${state.fresh.has(o.id) ? "new" : ""} ${late ? "late" : ""}">
      <div class="t-head"><span class="t-no">${pad(o.orderNo)}</span>${where}<span class="elapsed">${hm(o.createdAt)}・${mins}分経過</span></div>
      ${o.customerName ? `<div class="t-meta">${esc(o.customerName)} 様</div>` : ""}
      <ul class="t-lines">${o.lines.map((l) => `<li><span class="q">×${l.qty}</span><span>${esc(l.name)}${l.optionLabel ? `<span class="o">${esc(l.optionLabel)}</span>` : ""}</span></li>`).join("")}</ul>
      ${o.note ? `<div class="t-note">📝 ${esc(o.note)}</div>` : ""}
      <div class="t-actions">
        ${BACK[o.status] ? `<button class="kbtn link" data-id="${o.id}" data-to="${BACK[o.status]}">戻す</button>` : ""}
        ${o.status !== "ready" ? `<button class="kbtn link" data-id="${o.id}" data-to="cancelled" data-confirm="1">取消</button>` : ""}
        <button class="kbtn ${next.cls}" data-id="${o.id}" data-to="${next.to}">${next.label}</button>
      </div>
    </article>`;
  }

  function renderBoard() {
    const groups = { received: [], cooking: [], ready: [] };
    for (const o of state.orders.values()) groups[o.status]?.push(o);
    for (const [s, list] of Object.entries(groups)) {
      list.sort((a, b) => a.id - b.id);
      $(`#col-${s}`).innerHTML = list.length ? list.map(ticket).join("") : `<div class="col-empty">なし</div>`;
      $(`#cnt-${s}`).textContent = list.length;
    }
    const active = groups.received.length + groups.cooking.length;
    $("#activeCount").textContent = active;
    document.title = (groups.received.length ? `(${groups.received.length}) ` : "") + "キッチン | Trattoria Sole";
  }

  async function changeStatus(btn) {
    const id = Number(btn.dataset.id);
    const to = btn.dataset.to;
    const o = state.orders.get(id);
    if (btn.dataset.confirm && !confirm(`No.${pad(o?.orderNo ?? 0)} の注文を取り消しますか？\nお客様の画面にも「キャンセル」と表示されます。`)) return;
    btn.disabled = true;
    try {
      const updated = await api(`/api/kitchen/orders/${id}`, { method: "PATCH", body: JSON.stringify({ status: to }) });
      if (["received", "cooking", "ready"].includes(updated.status)) state.orders.set(id, updated);
      else state.orders.delete(id);
      renderBoard();
    } catch (e) {
      toast(e.message);
      btn.disabled = false;
    }
  }

  // ---------- 品切れ管理 ----------
  async function loadItems() {
    try {
      state.menu = await api("/api/kitchen/menu");
      renderItems();
    } catch (e) { toast("メニューを取得できませんでした"); }
  }
  function renderItems() {
    const m = state.menu;
    const cur = m.shop.season;
    const byId = Object.fromEntries(m.seasons.map((s) => [s.id, s]));
    $("#seasonNow").textContent = cur.mode === "auto"
      ? `日付から自動判定中：現在は ${cur.emoji}${cur.name}メニュー`
      : `手動で ${cur.emoji}${cur.name}メニューに固定中（自動なら ${byId[cur.auto].emoji}${byId[cur.auto].name}）`;
    $("#seasonSwitch").innerHTML = [{ id: "auto", emoji: "🗓", name: "自動" }, ...m.seasons].map((s) =>
      `<button role="radio" aria-checked="${cur.mode === s.id}" class="${cur.mode === s.id ? "active" : ""}" data-season="${s.id}">${s.emoji} ${esc(s.name)}</button>`).join("");
    const badges = (i) => i.seasons.map((id) => `<span class="s-badge">${byId[id].emoji}${esc(byId[id].name)}</span>`).join("");
    const out = (i) => i.seasons.length > 0 && !i.seasons.includes(cur.id);
    $("#itemsList").innerHTML = m.categories.map((c) => `
      <h3 class="cat-title">${esc(c.name)}</h3>
      ${m.items.filter((i) => i.cat === c.id).map((i) => `
        <label class="item-row ${i.soldOut ? "off" : ""} ${out(i) ? "out" : ""}">
          <span class="em">${i.emoji}</span>
          <span class="nm">${esc(i.name)}${badges(i)}<small>${yen(i.price)}・${i.soldOut ? "品切れ中" : "販売中"}</small></span>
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
      toast(e.message);
    }
  }

  // ---------- 本日の注文 ----------
  const STATUS_LABEL = { received: "受付", cooking: "調理中", ready: "提供待ち", served: "提供済み", cancelled: "取消" };
  async function loadHistory() {
    try {
      const [list, sum] = await Promise.all([api("/api/kitchen/orders?scope=all"), api("/api/kitchen/summary")]);
      $("#stats").innerHTML = `
        <div class="stat"><small>本日の売上（税込）</small><strong>${yen(sum.sales)}</strong></div>
        <div class="stat"><small>注文数</small><strong>${sum.orders - sum.cancelled}</strong> <small style="display:inline">件（取消 ${sum.cancelled}）</small></div>
        <div class="stat"><small>客単価</small><strong>${yen(sum.orders - sum.cancelled ? Math.round(sum.sales / (sum.orders - sum.cancelled)) : 0)}</strong></div>
        <div class="stat"><small>人気メニュー</small><ol>${sum.topItems.map((t) => `<li>${esc(t.name)}（${t.qty}）</li>`).join("") || "<li>—</li>"}</ol></div>`;
      $("#historyBody").innerHTML = list.map((o) => `<tr>
        <td><b>${pad(o.orderNo)}</b></td>
        <td>${hm(o.createdAt)}</td>
        <td>${o.mode === "eatin" ? `${o.tableNo}番テーブル` : `テイクアウト ${esc(o.pickupTime)}`}</td>
        <td>${o.lines.map((l) => `${esc(l.name)} ×${l.qty}`).join("<br>")}</td>
        <td class="num">${yen(o.total)}</td>
        <td><span class="pill ${o.status}">${STATUS_LABEL[o.status]}</span></td>
      </tr>`).join("") || `<tr><td colspan="6" style="text-align:center;color:var(--muted)">本日の注文はまだありません</td></tr>`;
    } catch (e) { toast(e.message); }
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
  function chime() {
    if (!state.sound || !initAudio()) return;
    try {
      const t = audio.currentTime;
      [880, 1175, 1568].forEach((f, i) => {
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
    $$(".k-tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
    $("#boardTab").hidden = tab !== "board";
    $("#itemsTab").hidden = tab !== "items";
    $("#historyTab").hidden = tab !== "history";
    if (tab === "items") loadItems();
    if (tab === "history") loadHistory();
  }

  // ---------- 初期化 ----------
  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#loginError").textContent = "";
    initAudio(); // ブラウザの制約上、ユーザー操作時に音声を有効化しておく
    if (!(await login($("#keyInput").value))) $("#loginError").textContent = "キーが正しくありません";
  });
  $("#logoutBtn").onclick = () => logout();
  $("#soundBtn").onclick = () => {
    state.sound = !state.sound;
    store.set("ts_kitchen_sound", state.sound ? "on" : "off");
    $("#soundBtn").textContent = state.sound ? "🔔 ON" : "🔕 OFF";
    if (state.sound) chime();
  };
  $("#soundBtn").textContent = state.sound ? "🔔 ON" : "🔕 OFF";
  $$(".k-tab").forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-to]");
    if (b) changeStatus(b);
  });
  $("#itemsList").addEventListener("change", (e) => { if (e.target.dataset.item) toggleItem(e.target); });
  $("#seasonSwitch").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-season]");
    if (!b || b.classList.contains("active")) return;
    try {
      const { season } = await api("/api/kitchen/settings", { method: "PATCH", body: JSON.stringify({ seasonMode: b.dataset.season }) });
      state.menu.shop.season = season;
      renderItems();
      toast(season.mode === "auto" ? `季節を自動判定に戻しました（${season.emoji}${season.name}）` : `${season.emoji}${season.name}メニューに切り替えました`);
    } catch (err) { toast(err.message); }
  });

  const tick = () => { const d = new Date(); $("#clock").textContent = `${d.getHours()}:${pad(d.getMinutes())}`; };
  tick();
  setInterval(tick, 10000);
  setInterval(() => { if (state.tab === "board" && state.orders.size) renderBoard(); }, 30000); // 経過時間の更新

  if (state.key) login(state.key).then((ok) => { if (!ok) logout(); });
  else $("#keyInput").focus();
})();
