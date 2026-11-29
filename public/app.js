(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const yen = (n) => "¥" + n.toLocaleString("ja-JP");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");

  // ---------- API ----------
  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error || `通信エラー（${res.status}）`);
      err.status = res.status;
      throw err;
    }
    return body;
  }

  // 通信が切れたときに自動で再送する（サーバーは requestId で二重注文を防ぐ）
  async function apiWithRetry(path, opts, tries = 3) {
    for (let i = 1; ; i++) {
      try {
        return await api(path, opts);
      } catch (e) {
        const retryable = !e.status || e.status >= 500; // 通信エラー or サーバー側エラー
        if (!retryable || i >= tries) throw e.status ? e : Object.assign(new Error("通信できませんでした。電波の良い場所で再度お試しください"), { status: 0 });
        await new Promise((r) => setTimeout(r, 600 * i));
      }
    }
  }
  // http（非HTTPS）のLAN接続でも使えるID生成（crypto.randomUUID はHTTPS限定のため）
  function randomId() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  // ---------- 端末内の保存（失敗しても動作するように） ----------
  const store = {
    get(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  let D = null;          // サーバーから取得したメニュー
  let itemById = {};

  const state = {
    view: "menu",
    mode: store.get("ts_mode", "eatin"),
    cart: store.get("ts_cart", []),        // {key, id, qty, opts:{groupKey:[choiceIndex]}}
    history: store.get("ts_history", []),  // サーバーから返った注文（お客様用ビュー）
    query: "",
    excludeAllergens: store.get("ts_allergens", []), // アレルギーで非表示にする食材
    sheet: null,
    current: null,                         // 表示中の注文
    submitting: false,
  };
  const save = () => {
    store.set("ts_cart", state.cart);
    store.set("ts_mode", state.mode);
    store.set("ts_history", state.history.slice(0, 30));
  };

  const STATUS_LABEL = { received: "受付済み", cooking: "調理中", ready: "準備完了", served: "提供済み", cancelled: "キャンセル" };
  const STEP_ORDER = ["received", "cooking", "ready"];

  // ---------- 価格計算（表示用。確定金額はサーバーが再計算します） ----------
  function unitPrice(item, sel) {
    let sum = item.price;
    for (const g of item.options) for (const i of sel[g] || []) sum += D.optionGroups[g].choices[i].price;
    return sum;
  }
  function optionLabel(item, sel) {
    const parts = [];
    for (const g of item.options) {
      const grp = D.optionGroups[g];
      for (const i of sel[g] || []) {
        const c = grp.choices[i];
        if (c.default && c.price === 0) continue; // 既定値は省略して見やすく
        parts.push(c.name);
      }
    }
    return parts.join(" / ");
  }
  const lineTotal = (c) => unitPrice(itemById[c.id], c.opts) * c.qty;
  const cartTotal = () => state.cart.reduce((s, c) => s + lineTotal(c), 0);
  const cartCount = () => state.cart.reduce((s, c) => s + c.qty, 0);
  const countInCart = (id) => state.cart.filter((c) => c.id === id).reduce((s, c) => s + c.qty, 0);

  // ---------- メニュー ----------
  const TAG_CLASS = { 人気: "hot", 季節限定: "hot", 辛口: "hot", ヴィーガン: "green", ノンアル: "green" };
  const isSeasonal = (item) => item.seasons?.length > 0;
  function itemCard(item) {
    const n = countInCart(item.id);
    const seasonTag = isSeasonal(item) ? `<span class="tag season">${D.shop.season.emoji} ${esc(D.shop.season.name)}限定</span>` : "";
    const tags = seasonTag + item.tags.map((t) => `<span class="tag ${TAG_CLASS[t] || ""}">${esc(t)}</span>`).join("");
    return `
      <button class="menu-item ${item.soldOut ? "soldout" : ""}" data-item="${item.id}" ${item.soldOut ? 'aria-disabled="true"' : ""}>
        <div class="thumb" style="background:${item.color}">${item.emoji}${item.soldOut ? '<span class="soldout-label">本日終了</span>' : ""}</div>
        <div class="item-info">
          ${tags ? `<div class="tags">${tags}</div>` : ""}
          <div class="item-name">${esc(item.name)}</div>
          <div class="item-desc">${esc(item.desc)}</div>
          <div class="item-bottom">
            <span class="price">${yen(item.price)}<small>税込</small></span>
            ${item.soldOut ? "" : n ? `<span class="in-cart-count">×${n}</span>` : `<span class="add-circle" aria-hidden="true">＋</span>`}
          </div>
        </div>
      </button>`;
  }

  // アレルギーの絞り込みで非表示にする商品か
  const visible = (item) => !item.allergens?.some((a) => state.excludeAllergens.includes(a));
  const visibleItems = () => D.items.filter(visible);

  function sections() {
    const items = visibleItems();
    const reco = items.filter((i) => i.recommended && !i.soldOut);
    const seasonal = items.filter(isSeasonal);
    const s = D.shop.season;
    return [
      ...(seasonal.length ? [{ id: "season", name: `${s.emoji} ${s.name}の限定メニュー`, items: seasonal }] : []),
      ...(reco.length ? [{ id: "recommend", name: "シェフのおすすめ", items: reco, carousel: true }] : []),
      ...D.categories.map((c) => ({ ...c, items: items.filter((i) => i.cat === c.id) })),
    ].filter((sec) => sec.items.length > 0);
  }

  // ---------- アレルギーの絞り込み ----------
  function renderAllergenFilter() {
    if (!D) return;
    const ex = state.excludeAllergens;
    $("#allergenChips").innerHTML = D.allergens.map((a) =>
      `<button class="chip ${ex.includes(a) ? "on" : ""}" data-allergen="${esc(a)}" aria-pressed="${ex.includes(a)}">${ex.includes(a) ? "✕ " : ""}${esc(a)}</button>`).join("");
    const hidden = D.items.length - visibleItems().length;
    $("#allergenCount").textContent = ex.length ? `${ex.join("・")}を除外中（${hidden}品を非表示）` : "";
    $("#allergenBtn").classList.toggle("active", ex.length > 0);
  }
  function toggleAllergen(a) {
    const ex = state.excludeAllergens;
    state.excludeAllergens = ex.includes(a) ? ex.filter((x) => x !== a) : [...ex, a];
    store.set("ts_allergens", state.excludeAllergens);
    renderAllergenFilter();
    renderTabs();
    renderMenu();
  }

  function renderTabs() {
    $("#categoryTabs").innerHTML = sections()
      .map((c, i) => `<button class="cat-tab ${i === 0 ? "active" : ""}" data-cat="${c.id}">${esc(c.name)}</button>`)
      .join("");
  }

  function renderMenu() {
    if (!D) return;
    const q = state.query.trim().toLowerCase();
    const list = $("#menuList");
    $("#categoryTabs").hidden = !!q;

    if (q) {
      const hits = visibleItems().filter((i) => (i.name + i.desc + i.tags.join("")).toLowerCase().includes(q));
      list.innerHTML = hits.length
        ? `<h2 class="cat-heading">検索結果（${hits.length}件）</h2><div class="menu-grid">${hits.map(itemCard).join("")}</div>`
        : `<p class="no-result">「${esc(state.query)}」に一致するメニューはありません</p>`;
      return;
    }

    const s = D.shop.season;
    const banner = `<button class="season-banner" data-cat="season">
        <span class="sb-emoji" aria-hidden="true">${s.emoji}</span>
        <span class="sb-text"><strong>${esc(s.title)}</strong><small>${esc(s.subtitle)}</small></span>
        <span class="sb-arrow" aria-hidden="true">›</span>
      </button>`;
    list.innerHTML = banner + sections().map((s) => s.carousel
      ? `<section class="cat-section" id="cat-${s.id}">
          <h2 class="cat-heading">${esc(s.name)}</h2>
          <div class="reco-scroll">${s.items.map((i) => `
            <button class="reco-card" data-item="${i.id}">
              <div class="thumb" style="background:${i.color}">${i.emoji}</div>
              <div class="reco-body">
                <div class="item-name">${esc(i.name)}</div>
                <div class="price">${yen(i.price)}<small>税込</small></div>
              </div>
            </button>`).join("")}
          </div></section>`
      : `<section class="cat-section" id="cat-${s.id}">
          <h2 class="cat-heading">${esc(s.name)}</h2>
          <div class="menu-grid">${s.items.map(itemCard).join("")}</div></section>`).join("");
    observeSections();
  }

  let observer;
  function observeSections() {
    observer?.disconnect();
    observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActiveTab(e.target.id.replace("cat-", ""));
    }, { rootMargin: "-130px 0px -65% 0px" });
    $$(".cat-section").forEach((s) => observer.observe(s));
  }
  function setActiveTab(id) {
    $$(".cat-tab").forEach((t) => {
      const on = t.dataset.cat === id;
      t.classList.toggle("active", on);
      if (on) t.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    });
  }

  let lastMenuJson = "";
  async function loadMenu({ quiet = false } = {}) {
    try {
      const fresh = await api("/api/menu");
      const json = JSON.stringify(fresh);
      if (quiet && json === lastMenuJson) return true; // 変化なし：画面はそのまま
      lastMenuJson = json;
      D = fresh;
      itemById = Object.fromEntries(D.items.map((i) => [i.id, i]));
      // 消えた商品・売り切れ商品はカートから除外
      const before = state.cart.length;
      state.cart = state.cart.filter((c) => itemById[c.id] && !itemById[c.id].soldOut);
      if (state.cart.length !== before) { save(); toast("売り切れの商品をカートから外しました"); }
      setupShop();
      renderTabs();
      renderAllergenFilter();
      renderAll();
      return true;
    } catch (e) {
      if (quiet && D) return false; // 定期更新の失敗は、表示中のメニューを残して静かに無視
      $("#menuList").innerHTML = `<div class="error-box"><div class="empty-icon">📡</div>
        <p>メニューを読み込めませんでした<br><small>${esc(e.message)}</small></p>
        <button class="btn btn-outline" id="retryBtn">再読み込み</button></div>`;
      $("#retryBtn").onclick = () => {
        $("#menuList").innerHTML = `<div class="loading"><span class="spinner"></span>メニューを読み込み中…</div>`;
        loadMenu();
      };
      return false;
    }
  }

  function setupShop() {
    TITLES.menu = [D.shop.name, `${D.shop.subtitle} ・ ${D.shop.hours} ・ ${D.shop.season.emoji}${D.shop.season.name}メニュー`];
    document.documentElement.style.setProperty("--season", D.shop.season.color);
    document.documentElement.dataset.season = D.shop.season.id;
    document.title = `${D.shop.name} | モバイルオーダー`;
    const sel = $("#tableSelect");
    const prev = sel.value || new URLSearchParams(location.search).get("table") || "";
    sel.innerHTML = `<option value="">選択してください</option>` +
      Array.from({ length: D.shop.tables }, (_, i) => `<option value="${i + 1}">${i + 1}番テーブル</option>`).join("");
    if (+prev >= 1 && +prev <= D.shop.tables) sel.value = prev;
    $("#taxRate").textContent = D.shop.taxRate;
    if (state.view === "menu") { $("#headerTitle").textContent = TITLES.menu[0]; $("#headerSub").textContent = TITLES.menu[1]; $("#headerSub").hidden = false; }
  }

  // ---------- 商品詳細シート ----------
  function openSheet(id) {
    const item = itemById[id];
    if (!item || item.soldOut) return;
    const sel = {};
    for (const g of item.options) {
      const grp = D.optionGroups[g];
      const d = grp.choices.findIndex((c) => c.default);
      sel[g] = new Set(grp.type === "single" && d >= 0 ? [d] : []);
    }
    state.sheet = { item, qty: 1, sel };

    $("#sheetHero").style.background = item.color;
    $("#sheetHero").textContent = item.emoji;
    $("#sheetName").textContent = item.name;
    $("#sheetDesc").textContent = item.desc;
    $("#sheetMeta").innerHTML = `<span class="price">${yen(item.price)}</span>${item.kcal != null ? `<span>${item.kcal} kcal</span>` : ""}`;
    $("#sheetAllergens").innerHTML = item.allergens.length
      ? `<span class="al-label">アレルギー（特定原材料）</span>${item.allergens.map((a) => `<span class="al-chip">${esc(a)}</span>`).join("")}`
      : `<span class="al-label">アレルギー（特定原材料）</span><span class="al-none">8品目は使用していません</span>`;
    $("#sheetOptions").innerHTML = item.options.map((g) => {
      const grp = D.optionGroups[g];
      const multi = grp.type === "multi";
      return `<div class="opt-group">
        <div class="opt-head"><h3>${esc(grp.name)}</h3>
          <span class="opt-badge ${grp.required ? "req" : ""}">${grp.required ? "必須" : multi ? "複数選択可" : "任意"}</span></div>
        <div class="opt-list">${grp.choices.map((c, i) => `
          <label class="opt ${multi ? "multi" : ""}">
            <input type="${multi ? "checkbox" : "radio"}" name="opt-${g}" data-group="${g}" value="${i}" ${sel[g].has(i) ? "checked" : ""}>
            <span class="mark"></span>
            <span class="opt-name">${esc(c.name)}${c.allergens?.length ? `<small class="opt-al">（${c.allergens.map(esc).join("・")}を含む）</small>` : ""}</span>
            <span class="opt-price">${c.price ? "+" + yen(c.price) : ""}</span>
          </label>`).join("")}</div></div>`;
    }).join("");

    updateSheet();
    $("#sheetBackdrop").hidden = false;
    $("#itemSheet").hidden = false;
    $(".sheet-body").scrollTop = 0;
    document.body.style.overflow = "hidden";
    sheetReturnFocus = document.activeElement;
    $("#sheetClose").focus({ preventScroll: true });
  }
  let sheetReturnFocus = null;
  function closeSheet() {
    $("#sheetBackdrop").hidden = true;
    $("#itemSheet").hidden = true;
    document.body.style.overflow = "";
    state.sheet = null;
    if (sheetReturnFocus?.isConnected) sheetReturnFocus.focus({ preventScroll: true });
    sheetReturnFocus = null;
  }
  // シート表示中は Tab キーのフォーカスをシート内に閉じ込める（キーボード・読み上げ利用者向け）
  function trapFocus(e) {
    if (!state.sheet || e.key !== "Tab") return;
    const f = [...$("#itemSheet").querySelectorAll("button:not([disabled]), input:not([disabled])")].filter((el) => el.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  const selAsArrays = (sel) => Object.fromEntries(Object.entries(sel).map(([k, v]) => [k, [...v].sort((a, b) => a - b)]));
  function updateSheet() {
    const { item, qty, sel } = state.sheet;
    $("#qtyValue").textContent = qty;
    $("#qtyMinus").disabled = qty <= 1;
    $("#qtyPlus").disabled = qty >= 20;
    $("#sheetPrice").textContent = yen(unitPrice(item, selAsArrays(sel)) * qty);
    $$("#sheetOptions .opt").forEach((l) => l.classList.toggle("checked", l.querySelector("input").checked));
  }
  function addToCart(id, opts, qty) {
    const key = id + "|" + JSON.stringify(opts);
    const exist = state.cart.find((c) => c.key === key);
    if (exist) exist.qty = Math.min(99, exist.qty + qty);
    else state.cart.push({ key, id, qty, opts });
  }
  function addFromSheet() {
    const { item, qty, sel } = state.sheet;
    const missing = item.options.find((g) => D.optionGroups[g].required && sel[g].size === 0);
    if (missing) return toast(`${D.optionGroups[missing].name}を選択してください`);
    addToCart(item.id, selAsArrays(sel), qty);
    save();
    closeSheet();
    renderAll();
    const badge = $("#cartCount");
    badge.classList.remove("bump"); void badge.offsetWidth; badge.classList.add("bump");
    navigator.vibrate?.(15);
    toast(`${item.name}をカートに追加しました`);
  }

  // ---------- カート ----------
  function renderCart() {
    if (!D) return;
    const empty = state.cart.length === 0;
    $("#cartEmpty").hidden = !empty;
    $("#orderForm").hidden = empty;
    $("#summaryCard").hidden = empty;
    $("#cartList").innerHTML = state.cart.map((c, idx) => {
      const item = itemById[c.id];
      const label = optionLabel(item, c.opts);
      return `<div class="card cart-item">
        <div class="thumb" style="background:${item.color}">${item.emoji}</div>
        <div class="item-info">
          <div class="item-name">${esc(item.name)}</div>
          ${label ? `<div class="cart-opts">${esc(label)}</div>` : ""}
          <button class="remove-btn" data-remove="${idx}" style="align-self:flex-start">削除</button>
          <div class="cart-row">
            <span class="price">${yen(lineTotal(c))}</span>
            <div class="qty">
              <button class="qty-btn" data-dec="${idx}" aria-label="減らす">−</button>
              <span>${c.qty}</span>
              <button class="qty-btn" data-inc="${idx}" aria-label="増やす" ${c.qty >= 99 ? "disabled" : ""}>＋</button>
            </div>
          </div>
        </div></div>`;
    }).join("");

    const total = cartTotal();
    const tax = Math.floor((total * D.shop.taxRate) / (100 + D.shop.taxRate));
    $("#subtotal").textContent = yen(total - tax);
    $("#tax").textContent = yen(tax);
    $("#total").textContent = yen(total);

    const eatin = state.mode === "eatin";
    $("#tableField").hidden = !eatin;
    $("#timeField").hidden = eatin;
    $("#payNote").textContent = eatin ? "💴 お会計は、お帰りの際にレジでお願いします。" : "💴 お会計は、お受け取りの際にレジでお願いします。";
    if (!eatin) fillTimes();
  }

  function fillTimes() {
    const sel = $("#timeSelect");
    const prev = sel.value;
    const opts = [`<option value="できあがり次第">できあがり次第（約20分）</option>`];
    const t = new Date(Date.now() + 30 * 60000);
    t.setMinutes(Math.ceil(t.getMinutes() / 15) * 15, 0, 0);
    for (let i = 0; i < 16; i++) {
      if (t.getHours() >= D.shop.closeHour || t.getDate() !== new Date().getDate()) break;
      const v = `${t.getHours()}:${pad(t.getMinutes())}`;
      opts.push(`<option value="${v}">${v}</option>`);
      t.setMinutes(t.getMinutes() + 15);
    }
    sel.innerHTML = opts.join("");
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }

  async function placeOrder() {
    if (!state.cart.length || state.submitting) return;
    const eatin = state.mode === "eatin";
    const tableNo = $("#tableSelect").value;
    if (eatin && !tableNo) { toast("テーブル番号を選択してください"); $("#tableSelect").focus(); return; }

    state.submitting = true;
    renderBottomBar();
    const payload = {
      mode: state.mode,
      tableNo: eatin ? Number(tableNo) : undefined,
      pickupTime: eatin ? undefined : $("#timeSelect").value,
      customerName: $("#nameInput").value,
      note: $("#noteInput").value,
      lines: state.cart.map((c) => ({ itemId: c.id, qty: c.qty, options: c.opts })),
    };
    // 同じ内容での再送（応答が届かず再度タップした場合など）は同じIDを使い、二重注文を防ぐ
    const sig = JSON.stringify(payload);
    if (state.pending?.sig !== sig) state.pending = { sig, requestId: randomId() };
    try {
      const order = await apiWithRetry("/api/orders", {
        method: "POST",
        body: JSON.stringify({ ...payload, requestId: state.pending.requestId }),
      });
      state.pending = null;
      state.history = [order, ...state.history.filter((o) => o.publicId !== order.publicId)];
      state.cart = [];
      $("#noteInput").value = "";
      save();
      navigator.vibrate?.([20, 40, 20]);
      openOrder(order);
    } catch (e) {
      toast(e.message);
      if (e.status === 409) await loadMenu(); // 売り切れ → メニューを最新化
    } finally {
      state.submitting = false;
      renderBottomBar();
    }
  }

  // ---------- 注文状況 ----------
  // 取消、または「提供済みかつ会計済み」になったら、それ以上状態は変わらない（会計は提供後に行われることが多い）
  const isFinished = (o) => o.status === "cancelled" || (o.status === "served" && !!o.settledAt);
  let es = null;
  function stopLive() { es?.close(); es = null; }

  function openOrder(order, push = true) {
    state.current = order;
    renderOrder();
    go("done", push);
    stopLive();
    if (isFinished(order)) return;
    // サーバーから状態の変化をリアルタイム受信
    es = new EventSource(`/api/orders/${order.publicId}/events`);
    es.addEventListener("status", (ev) => {
      const o = JSON.parse(ev.data);
      const changed = state.current?.status !== o.status;
      if (state.current?.publicId === o.publicId) { state.current = o; renderOrder(); }
      state.history = state.history.map((h) => (h.publicId === o.publicId ? o : h));
      save();
      if (changed && o.status === "ready") { navigator.vibrate?.([100, 60, 100]); toast("🍽 お料理の準備ができました！"); }
      if (isFinished(o)) stopLive();
    });
    es.onopen = () => { $("#doneLive").innerHTML = `<span class="live-dot"></span>注文状況をリアルタイムで表示中`; };
    es.onerror = () => { $("#doneLive").textContent = "再接続しています…"; };
  }

  function renderOrder() {
    const o = state.current;
    if (!o) return;
    const cancelled = o.status === "cancelled";
    $(".done").classList.toggle("cancelled", cancelled);
    $("#doneOrderNo").textContent = pad(o.orderNo);
    const msg = {
      received: ["ご注文ありがとうございます", "キッチンで注文を確認しています"],
      cooking: ["ただいま調理中です", "できあがりまでもう少々お待ちください"],
      ready: ["お料理の準備ができました", o.mode === "eatin" ? "スタッフがお席までお持ちします" : "カウンターでこの画面をお見せください"],
      served: ["ごゆっくりお楽しみください", "Buon appetito!"],
      cancelled: ["ご注文はキャンセルされました", "ご不明な点はスタッフまでお声がけください"],
    }[o.status];
    $("#doneTitle").textContent = msg[0];
    $("#doneMessage").textContent = msg[1];
    const idx = o.status === "served" ? 3 : STEP_ORDER.indexOf(o.status);
    $$("#doneProgress .step").forEach((s, i) => s.classList.toggle("active", !cancelled && i <= idx));
    $("#doneProgress").hidden = cancelled;
    if (isFinished(o)) $("#doneLive").textContent = "";

    const created = new Date(o.createdAt);
    $("#doneDetail").innerHTML = `
      <div class="line"><span>${o.mode === "eatin" ? "🍽 店内飲食" : "🛍 テイクアウト"}</span><span>${o.mode === "eatin" ? `${o.tableNo}番テーブル` : `受け取り ${esc(o.pickupTime)}`}</span></div>
      <div class="line"><span>ご注文時刻</span><span>${created.getHours()}:${pad(created.getMinutes())}</span></div>
      <div class="line"><span>お会計</span><span>${o.settledAt ? "お会計済み ✓" : o.mode === "eatin" ? "お帰りの際にレジで" : "お受け取り時にレジで"}</span></div>
      ${o.customerName ? `<div class="line"><span>お名前</span><span>${esc(o.customerName)} 様</span></div>` : ""}
      ${o.note ? `<div class="line"><span>ご要望</span><span>${esc(o.note)}</span></div>` : ""}
      <hr style="border:0;border-top:1px dashed var(--line);margin:8px 0">
      ${o.lines.map((l) => `<div class="line"><span>${l.emoji || ""} ${esc(l.name)} ×${l.qty}${l.optionLabel ? `<br><small class="cart-opts">${esc(l.optionLabel)}</small>` : ""}</span><span>${yen(l.unitPrice * l.qty)}</span></div>`).join("")}
      <div class="line" style="font-weight:800;font-size:16px;margin-top:6px"><span>合計（税込）</span><span>${yen(o.total)}</span></div>`;
  }

  // ---------- 履歴 ----------
  function renderHistory() {
    $("#historyEmpty").hidden = state.history.length > 0;
    $("#historyList").innerHTML = state.history.map((o, idx) => {
      const d = new Date(o.createdAt);
      const date = `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad(d.getMinutes())}`;
      const names = o.lines.map((l) => `${l.name} ×${l.qty}`).join("、");
      return `<div class="card history-card" data-open="${idx}">
        <div class="h-top"><span class="h-no">No. ${pad(o.orderNo)} <span class="status-pill ${o.status}">${STATUS_LABEL[o.status]}</span></span><span class="h-date">${date}・${o.mode === "eatin" ? "店内" : "テイクアウト"}</span></div>
        <div class="h-items">${esc(names)}</div>
        <div class="h-bottom"><span class="price">${yen(o.total)}</span><button class="reorder-btn" data-reorder="${idx}">もう一度注文</button></div>
      </div>`;
    }).join("");
  }
  async function refreshHistory() {
    // 進行中の注文だけ最新の状態を取得
    const active = state.history.filter((o) => STEP_ORDER.includes(o.status)).slice(0, 10);
    const results = await Promise.allSettled(active.map((o) => api(`/api/orders/${o.publicId}`)));
    results.forEach((r) => {
      if (r.status === "fulfilled") state.history = state.history.map((h) => (h.publicId === r.value.publicId ? r.value : h));
    });
    save();
    if (state.view === "history") renderHistory();
  }
  function reorder(idx) {
    const o = state.history[idx];
    let skipped = 0;
    for (const l of o.lines) {
      const item = itemById[l.itemId];
      if (!item || item.soldOut) { skipped++; continue; }
      addToCart(l.itemId, l.options, l.qty);
    }
    save();
    go("cart");
    toast(skipped ? `提供できない${skipped}品を除いて追加しました` : "カートに追加しました");
  }

  // ---------- 画面遷移 ----------
  const TITLES = { menu: ["", ""], cart: ["カート", ""], done: ["注文状況", ""], history: ["注文履歴", ""] };
  function go(view, push = true) {
    if (view !== "done") stopLive();
    state.view = view;
    for (const v of ["menu", "cart", "done", "history"]) $(`#${v}View`).hidden = v !== view;
    const [t, s] = TITLES[view];
    $("#headerTitle").textContent = t;
    $("#headerSub").textContent = view === "cart" ? (state.mode === "eatin" ? "店内飲食" : "テイクアウト") : s;
    $("#headerSub").hidden = !$("#headerSub").textContent;
    $("#backBtn").hidden = view === "menu";
    $("#historyBtn").hidden = view !== "menu";
    if (push && history.state?.view !== view) history.pushState({ view }, "", location.pathname + location.search);
    window.scrollTo(0, 0);
    renderAll();
    if (view === "history") refreshHistory();
  }

  function renderBottomBar() {
    const n = cartCount();
    const btn = $("#cartBarBtn");
    const inCart = state.view === "cart";
    $("#bottomBar").hidden = state.view === "done" || state.view === "history" || (inCart && n === 0) || !D;
    $("#cartCount").textContent = n;
    $("#cartCount").hidden = inCart;
    $("#cartBarTotal").textContent = D ? yen(cartTotal()) : "";
    $("#cartBarTotal").hidden = inCart;
    btn.style.justifyContent = inCart ? "center" : "";
    const closed = inCart && D && !D.shop.ordering.open;
    btn.disabled = n === 0 || state.submitting || closed;
    $("#cartBarLabel").textContent = state.submitting ? "送信中…"
      : closed ? "現在ご注文を受け付けていません"
      : inCart ? `注文を確定する（${yen(cartTotal())}）` : "カートを見る";
  }

  function renderOrdering() {
    const o = D?.shop.ordering;
    const box = $("#orderingNotice");
    box.hidden = !o || o.open;
    if (o && !o.open) box.textContent = `${o.reason === "paused" ? "⏸" : "🕘"} ${o.message}`;
  }

  function renderAll() {
    renderOrdering();
    if (state.view === "menu") renderMenu();
    if (state.view === "cart") renderCart();
    if (state.view === "history") renderHistory();
    renderBottomBar();
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
  }

  // ---------- イベント ----------
  function bind() {
    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-item],[data-cat],[data-go],[data-inc],[data-dec],[data-remove],[data-reorder],[data-open],[data-mode]");
      if (!t) return;
      const ds = t.dataset;
      if (ds.item) openSheet(ds.item);
      else if (ds.cat) {
        document.getElementById("cat-" + ds.cat)?.scrollIntoView({ behavior: "smooth", block: "start" });
        setActiveTab(ds.cat);
      } else if (ds.go) go(ds.go);
      else if (ds.inc) { state.cart[+ds.inc].qty = Math.min(99, state.cart[+ds.inc].qty + 1); save(); renderAll(); }
      else if (ds.dec) {
        const c = state.cart[+ds.dec];
        if (c.qty > 1) c.qty--; else state.cart.splice(+ds.dec, 1);
        save(); renderAll();
      } else if (ds.remove) { state.cart.splice(+ds.remove, 1); save(); renderAll(); toast("削除しました"); }
      else if (ds.reorder) { e.stopPropagation(); reorder(+ds.reorder); }
      else if (ds.open) openOrder(state.history[+ds.open]);
      else if (ds.mode) {
        state.mode = ds.mode;
        $$(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === state.mode));
        save();
      }
    });

    $("#sheetOptions").addEventListener("change", (e) => {
      const inp = e.target;
      const set = state.sheet.sel[inp.dataset.group];
      if (inp.type === "radio") { set.clear(); set.add(+inp.value); }
      else inp.checked ? set.add(+inp.value) : set.delete(+inp.value);
      updateSheet();
    });
    $("#qtyMinus").onclick = () => { state.sheet.qty = Math.max(1, state.sheet.qty - 1); updateSheet(); };
    $("#qtyPlus").onclick = () => { state.sheet.qty = Math.min(20, state.sheet.qty + 1); updateSheet(); };
    $("#addToCartBtn").onclick = addFromSheet;
    $("#sheetClose").onclick = closeSheet;
    $("#sheetBackdrop").onclick = closeSheet;
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && state.sheet) closeSheet(); });

    // シートを下にスワイプして閉じる
    const sheet = $("#itemSheet");
    let startY = null, dy = 0;
    sheet.addEventListener("touchstart", (e) => {
      if ($(".sheet-body").scrollTop > 0 && !e.target.closest(".sheet-handle")) return;
      startY = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    sheet.addEventListener("touchmove", (e) => {
      if (startY == null) return;
      dy = Math.max(0, e.touches[0].clientY - startY);
      sheet.style.transform = `translateY(${dy}px)`;
    }, { passive: true });
    sheet.addEventListener("touchend", () => {
      if (startY == null) return;
      sheet.style.transform = "";
      if (dy > 110) closeSheet();
      startY = null;
    });

    $("#cartBarBtn").onclick = () => (state.view === "cart" ? placeOrder() : go("cart"));
    $("#backBtn").onclick = () => (history.length > 1 && history.state?.view !== "menu" ? history.back() : go("menu"));
    $("#historyBtn").onclick = () => go("history");
    $("#searchInput").addEventListener("input", (e) => { state.query = e.target.value; renderMenu(); });

    window.addEventListener("popstate", (e) => {
      if (state.sheet) closeSheet();
      const v = e.state?.view || "menu";
      if (v === "done" && state.current) openOrder(state.current, false);
      else go(v === "done" ? "menu" : v, false);
    });
    // スリープ復帰時と1分ごとに、売り切れ・受付状況を最新化（変化があったときだけ再描画）
    const refresh = () => { if (!document.hidden && !state.sheet && (state.view === "menu" || state.view === "cart")) loadMenu({ quiet: true }); };
    document.addEventListener("visibilitychange", refresh);
    setInterval(refresh, 60_000);

    $("#allergenBtn").addEventListener("click", () => {
      const panel = $("#allergenPanel");
      panel.hidden = !panel.hidden;
      $("#allergenBtn").setAttribute("aria-expanded", String(!panel.hidden));
    });
    $("#allergenChips").addEventListener("click", (e) => {
      const b = e.target.closest("[data-allergen]");
      if (b) toggleAllergen(b.dataset.allergen);
    });
    document.addEventListener("keydown", trapFocus);

    const online = () => { $("#offlineNotice").hidden = navigator.onLine; };
    window.addEventListener("online", () => { online(); loadMenu({ quiet: true }); });
    window.addEventListener("offline", online);
    online();
  }

  // ---------- 初期化 ----------
  function init() {
    // 卓上QRコード想定：?table=5 でテーブル番号を自動設定
    if (new URLSearchParams(location.search).get("table")) state.mode = "eatin";
    $$(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === state.mode));
    bind();
    history.replaceState({ view: "menu" }, "", location.pathname + location.search);
    go("menu", false);
    loadMenu();
  }

  init();
})();
