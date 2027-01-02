(() => {
  "use strict";

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const yen = (n) => "¥" + n.toLocaleString("ja-JP");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pad = (n) => String(n).padStart(2, "0");
  const hm = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;
  // 画面に触れる前の振動はブラウザに拒否される（コンソールにエラーが出る）ので、操作後だけ振動させる
  const vibrate = (p) => { if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(p); };

  // ---------- 端末内の保存（失敗しても動作するように） ----------
  const store = {
    get(k, fb) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };

  // ---------- 言語 ----------
  // ?lang=en → 前回の選択 → 端末の言語（日本語以外なら英語）
  const params = new URLSearchParams(location.search);
  let lang = ["ja", "en"].includes(params.get("lang")) ? params.get("lang")
    : store.get("ts_lang", null) ?? (/^ja\b/i.test(navigator.language || "ja") ? "ja" : "en");
  const EN = () => lang === "en";
  /** 画面の文言。{name} に vars の値を入れる */
  function t(key, vars = {}) {
    const s = window.I18N[lang]?.[key] ?? window.I18N.ja[key] ?? key;
    // {n|dish|dishes}：n が1なら前、それ以外は後ろ（英語の単数・複数。B-059）
    return s.replace(/\{(\w+)\|([^|{}]*)\|([^|{}]*)\}/g, (_, k, one, many) => (Number(vars[k]) === 1 ? one : many)).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
  }
  function applyStatic() {
    document.documentElement.lang = lang;
    for (const el of $$("[data-i18n]")) el.textContent = t(el.dataset.i18n);
    for (const el of $$("[data-i18n-ph]")) el.placeholder = t(el.dataset.i18nPh);
    for (const el of $$("[data-i18n-aria]")) el.setAttribute("aria-label", t(el.dataset.i18nAria));
    $("#langBtn").textContent = t("tools.lang");
    $("#langBtn").lang = EN() ? "ja" : "en";
    renderTextBtn();
  }

  // メニューの表示名（英語があれば英語）
  const nm = (item) => (EN() && item?.en?.name) || item?.name || "";
  const ds = (item) => (EN() && item?.en?.desc) || item?.desc || "";
  const catName = (c) => (EN() && c.en) || c.name;
  const grpName = (key) => (EN() && D.optionGroups[key].en?.name) || D.optionGroups[key].name;
  const choiceName = (key, i) => (EN() && D.optionGroups[key].en?.choices[i]) || D.optionGroups[key].choices[i].name;
  const alName = (a) => (EN() && D.i18n?.en.allergens[a]) || a;
  const tagName = (x) => (EN() && D.i18n?.en.tags[x]) || x;
  const season = () => ({ ...D.shop.season, ...(EN() ? D.shop.season.en : {}) });

  // ---------- API ----------
  // 失敗の扱いは net.js（単体テスト付き）
  const api = (path, opts) => window.net.request({ fetch: (...a) => fetch(...a), failedText: () => t("net.failed"), errorText }, path, opts);
  /** サーバーのエラーを、表示中の言語の文言にする */
  function errorText(body, status) {
    const item = body.details?.itemId ? nm(itemById[body.details.itemId]) : "";
    if (body.code === "ordering_closed") return closedText(body.details?.reason, body.details?.message);
    if (body.code && window.I18N[lang][`err.${body.code}`]) return t(`err.${body.code}`, { item });
    if (!EN() && body.error) return body.error;
    return status ? t("err.generic") : t("net.failed");
  }
  function closedText(reason, message) {
    const o = D?.shop.ordering;
    const custom = message || o?.pauseMessage;
    if (reason === "paused" && !EN() && custom) return custom;
    return t(`closed.${reason}`, { open: o?.openTime ?? "", last: o?.lastOrder ?? "" });
  }

  // 通信が切れたときに自動で再送する（サーバーは requestId で二重注文を防ぐ）
  const apiWithRetry = (path, opts) => window.net.withRetry(() => api(path, opts));
  // http（非HTTPS）のLAN接続でも使えるID生成（crypto.randomUUID はHTTPS限定のため）
  function randomId() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return [...a].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  let D = null;          // サーバーから取得したメニュー
  let itemById = {};

  const state = {
    view: "menu",
    mode: store.get("ts_mode", "eatin"),
    // {key, id, qty, opts:{groupKey:[choiceIndex]}}。行の見分け方（key）は table-cart.js の keyOf にそろえる
    cart: window.tableCart.apply(store.get("ts_cart", []), []),
    history: store.get("ts_history", []),  // サーバーから返った注文（お客様用ビュー）
    query: "",
    excludeAllergens: store.get("ts_allergens", []),
    largeText: store.get("ts_large_text", false),
    sheet: null,
    callOpen: false,
    confirmOpen: false,
    current: null,
    submitting: false,
  };
  const save = () => {
    store.set("ts_cart", state.cart);
    store.set("ts_mode", state.mode);
    store.set("ts_history", state.history.slice(0, 30));
    scheduleCartSync(); // 同じテーブルのスマホと共有しているときは、変えた分をサーバーへ（B-043）
  };
  const STEP_ORDER = ["received", "cooking", "ready"];

  // ---------- 価格計算（表示用。確定金額はサーバーが再計算します） ----------
  function unitPrice(item, sel) {
    let sum = item.price;
    for (const g of item.options) for (const i of sel[g] || []) sum += D.optionGroups[g].choices[i].price;
    return sum;
  }
  function optionLabel(item, sel, { all = false } = {}) {
    const parts = [];
    for (const g of item.options) {
      for (const i of sel[g] || []) {
        const c = D.optionGroups[g].choices[i];
        // 「レギュラー」「普通」のような基本の量は省いて見やすく（確認シートでは全部出す）。
        // 味や焼き加減のように、どれを選んでも同じ値段の選択肢は、既定でも何を選んだか分かるように出す
        const isBase = c.default && c.price === 0 && D.optionGroups[g].choices.some((x) => x.price > 0);
        if (!all && isBase) continue;
        parts.push(choiceName(g, i));
      }
    }
    return parts.join(" / ");
  }
  const lineTotal = (c) => unitPrice(itemById[c.id], c.opts) * c.qty;
  const cartTotal = () => state.cart.reduce((s, c) => s + lineTotal(c), 0);
  const cartCount = () => state.cart.reduce((s, c) => s + c.qty, 0);
  const countInCart = (id) => state.cart.filter((c) => c.id === id).reduce((s, c) => s + c.qty, 0);

  // ---------- できあがり時間の目安 ----------
  // サーバーの estimateMinutes と同じ計算。ドリンクだけの注文は厨房の混雑を足さない
  function etaMinutes(categories) {
    const prep = Math.max(0, ...categories.map((c) => D.shop.prepMinutes[c] ?? 10));
    const drinksOnly = categories.length > 0 && categories.every((c) => c === "drink");
    const queue = drinksOnly ? 0 : D.shop.queueMinutes || 0;
    return Math.max(5, Math.ceil((prep + queue) / 5) * 5);
  }

  // ---------- 画像 ----------
  // 画像が読めないときは絵文字を表示する（CSPでインラインの onerror は使えないため、まとめて監視）
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (img.tagName !== "IMG" || !img.classList.contains("dish-img")) return;
    const span = document.createElement("span");
    span.className = "dish-emoji";
    span.textContent = img.dataset.emoji || "🍽";
    img.replaceWith(span);
  }, true);
  const dishImg = (item, eager = false) => item.image
    ? `<img class="dish-img" src="${esc(item.image)}" alt="" width="400" height="300" ${eager ? "" : 'loading="lazy"'} decoding="async" data-emoji="${esc(item.emoji)}">`
    : `<span class="dish-emoji">${esc(item.emoji)}</span>`;

  // ---------- メニュー ----------
  const TAG_CLASS = { 人気: "hot", 季節限定: "hot", 辛口: "hot", ヴィーガン: "green", ノンアル: "green" };
  const isSeasonal = (item) => item.seasons?.length > 0;
  // 除外中のアレルギーと料理の重なり（使っている／含む可能性）。判定は allergy-note.js（B-044）
  const hitsOf = (item, opts) => window.allergyNote.hits(item, opts, D.optionGroups, state.excludeAllergens);
  const mayWarn = (as, cls, key = "may.warn") => (as.length ? `<div class="${cls}">${esc(t(key, { list: alList(as) }))}</div>` : "");
  // searched：アレルギーの言葉で検索した食材（除外していなくても「含む可能性」を出す）
  function itemCard(item, searched = []) {
    const may = searched.length
      ? window.allergyNote.hits(item, {}, D.optionGroups, [...new Set([...state.excludeAllergens, ...searched])]).may : hitsOf(item, {}).may;
    const n = countInCart(item.id);
    const s = season();
    const seasonTag = isSeasonal(item) ? `<span class="tag season">${esc(s.emoji)} ${esc(t("tag.seasonOnly", { name: s.name }))}</span>` : "";
    const tags = seasonTag + item.tags.map((x) => `<span class="tag ${TAG_CLASS[x] || ""}">${esc(tagName(x))}</span>`).join("");
    // オプションのない料理は、カードの「＋」1回でカートに入る（詳細はカードを押すと開く）
    const quick = !item.soldOut && item.options.length === 0;
    const card = `
      <button class="menu-item ${item.soldOut ? "soldout" : ""} ${quick ? "has-quick" : ""}" data-item="${item.id}" ${item.soldOut ? 'aria-disabled="true"' : ""}>
        <div class="thumb" style="background:${item.color}">${dishImg(item)}${item.soldOut ? `<span class="soldout-label">${t("soldout")}</span>` : ""}</div>
        <div class="item-info">
          ${tags ? `<div class="tags">${tags}</div>` : ""}
          <div class="item-name">${esc(nm(item))}</div>
          <div class="item-desc">${esc(ds(item))}</div>
          ${mayWarn(may, "item-may", searched.length ? "may.warnSearch" : "may.warn")}
          <div class="item-bottom">
            <span class="price">${yen(item.price)}<small>${t("price.taxIn")}</small></span>
            ${item.soldOut ? "" : n ? `<span class="in-cart-count"><span aria-hidden="true">×${n}</span><span class="sr-only">${esc(t("card.inCart", { n }))}</span></span>` : quick ? "" : `<span class="add-circle" aria-hidden="true">＋</span>`}
          </div>
        </div>
      </button>`;
    if (!quick) return card;
    return `<div class="menu-cell">${card}
      <button class="add-circle quick-add" data-quick="${item.id}" aria-label="${esc(t("quick.add", { name: nm(item) }))}">＋</button></div>`;
  }

  const visible = (item) => !item.allergens?.some((a) => state.excludeAllergens.includes(a));
  const visibleItems = () => D.items.filter(visible);

  function sections() {
    const items = visibleItems();
    const reco = items.filter((i) => i.recommended && !i.soldOut);
    const seasonal = items.filter(isSeasonal);
    const s = season();
    return [
      ...(seasonal.length ? [{ id: "season", name: t("sec.season", { emoji: s.emoji, name: s.name }), items: seasonal }] : []),
      ...(reco.length ? [{ id: "recommend", name: t("sec.recommend"), items: reco, carousel: true }] : []),
      // 季節限定は上にまとめて出すので、ここでは繰り返さず、件数と上へのリンクだけを出す（B-006）
      ...D.categories.map((c) => {
        const all = items.filter((i) => i.cat === c.id);
        const own = all.filter((i) => !isSeasonal(i));
        return { id: c.id, name: catName(c), items: own, seasonal: all.length - own.length };
      }),
    ].filter((sec) => sec.items.length > 0 || sec.seasonal > 0);
  }

  // ---------- アレルギーの絞り込み ----------
  function renderAllergenFilter() {
    if (!D) return;
    const ex = state.excludeAllergens;
    $("#allergenChips").innerHTML = D.allergens.map((a) =>
      `<button class="chip ${ex.includes(a) ? "on" : ""}" data-allergen="${esc(a)}" aria-pressed="${ex.includes(a)}">${ex.includes(a) ? "✕ " : ""}${esc(alName(a))}</button>`).join("");
    const hidden = D.items.length - visibleItems().length;
    $("#allergenCount").textContent = ex.length ? t("allergen.active", { list: ex.map(alName).join(EN() ? ", " : "・"), n: hidden }) : "";
    $("#allergenBtn").classList.toggle("active", ex.length > 0);
  }
  function toggleAllergen(a) {
    const ex = state.excludeAllergens;
    state.excludeAllergens = ex.includes(a) ? ex.filter((x) => x !== a) : [...ex, a];
    store.set("ts_allergens", state.excludeAllergens);
    store.set("ts_allergy_off", ""); // 食材を変えたら、もう一度「伝える」に戻す
    renderAllergenFilter();
    renderTabs();
    renderMenu();
  }

  // 検索の「いつも隠す」から、まとめて除外に足す（B-037）
  function excludeAllergens(as) {
    const add = as.filter((a) => D.allergens.includes(a) && !state.excludeAllergens.includes(a));
    if (!add.length) return;
    state.excludeAllergens = [...state.excludeAllergens, ...add];
    store.set("ts_allergens", state.excludeAllergens);
    store.set("ts_allergy_off", ""); // 食材を変えたら、もう一度「伝える」に戻す
    renderAllergenFilter();
    renderTabs();
    renderMenu();
    toast(t("asearch.done", { list: add.map(alName).join(EN() ? ", " : "・") }));
  }

  function renderTabs() {
    $("#categoryTabs").innerHTML = sections()
      .map((c, i) => `<button class="cat-tab ${i === 0 ? "active" : ""}" data-cat="${c.id}">${esc(c.name)}</button>`)
      .join("");
  }

  // ---------- 検索 ----------
  // 全角/半角・大文字/小文字・カタカナ/ひらがな・アクセント記号・区切り記号の違いを無視する
  // 文字の揃え方と語の先頭の判定は search-text.js（単体テスト付き）
  const { normalize, wordsText, hasWord } = window.searchText;
  // よくある言い換え（検索語 → 一緒に探す語）
  const SEAFOOD = ["シーフード", "魚介", "海鮮", "えび", "海老", "牡蠣", "鮮魚", "seafood", "shrimp", "prawn", "oyster", "fish", "pescatore"];
  const CHEESE = ["チーズ", "モッツァレラ", "フォルマッジ", "パルミジャーノ", "ペコリーノ", "マスカルポーネ", "リコッタ", "ブッラータ",
    "cheese", "mozzarella", "formaggi", "parmigiano", "parmesan", "pecorino", "mascarpone", "ricotta", "burrata"];
  const WARM = ["温か", "温め", "煮込", "スープ", "ホットワイン", "warm", "stew", "braise", "soup", "mulled"];
  const PORK = ["サラミ", "生ハム", "ベーコン", "グアンチャーレ", "パンチェッタ", "salami", "prosciutto", "bacon", "guanciale", "pancetta", "pork"];
  const MEAT = ["肉", "牛", "鶏", "ラグー", "ステーキ", ...PORK, "beef", "chicken", "steak", "ragu", "meat"];
  const SYNONYM_LIST = {
    ピザ: ["ピッツァ", "pizza"], pizza: ["ピッツァ"],
    ビール: ["beer"], beer: ["ビール"],
    ワイン: ["wine"], wine: ["ワイン"],
    コーヒー: ["エスプレッソ", "カフェ", "coffee", "espresso"], coffee: ["エスプレッソ", "カフェ", "espresso"],
    からい: ["辛", "spicy"], 辛い: ["辛", "spicy"], spicy: ["辛"], hot: ["辛", "ホット"],
    あまい: ["ドルチェ", "dessert"], 甘い: ["ドルチェ", "dessert"], sweet: ["ドルチェ", "dessert"],
    スイーツ: ["ドルチェ", "dessert"], デザート: ["ドルチェ", "dessert"], dessert: ["ドルチェ"],
    サラダ: ["salad"], salad: ["サラダ"], ステーキ: ["steak"], steak: ["ステーキ"],
    ベジタリアン: ["ヴィーガン", "vegan"], vegan: ["ヴィーガン"], vegetarian: ["ヴィーガン", "vegan"], veggie: ["ヴィーガン", "vegan"],
    // チーズの名前（モッツァレラ・パルミジャーノなど）で書かれている料理も見つける
    チーズ: CHEESE, ちーず: CHEESE, cheese: CHEESE, cheesy: CHEESE,
    // 寒い日に「温まるもの」を探す
    あったかい: WARM, あたたかい: WARM, 温かい: WARM, 暖かい: WARM, 温まる: WARM, あったまる: WARM, ホット: WARM, warm: WARM,
    // 料理名の語順が逆（「ハウスワイン（白）」）でも見つける
    白ワイン: ["ワイン白", "white wine"], 赤ワイン: ["ワイン赤", "red wine"], "white wine": ["ワイン白"], "red wine": ["ワイン赤"],
    シーフード: SEAFOOD, 魚介: SEAFOOD, 海鮮: SEAFOOD, seafood: SEAFOOD, 魚: ["鮮魚", "魚介", "fish"],
    // かな入力で変換する前の読み（iPhone では変換前の文字で検索が走る）
    ぎょかい: SEAFOOD, かいせん: SEAFOOD, さかな: ["鮮魚", "魚介", "fish"], あわ: ["スパークリング", "プロセッコ", "sparkling", "prosecco"],
    スープ: ["soup", "ミネストローネ"], soup: ["スープ", "minestrone"],
    泡: ["スパークリング", "プロセッコ", "sparkling", "prosecco"], スパークリング: ["プロセッコ", "sparkling"], sparkling: ["スパークリング", "prosecco"],
    カクテル: ["スプリッツ", "spritz"], cocktail: ["spritz"],
    // 「肉」「meat」：料理名・説明に出てくる肉の言い方で探す（B-030）
    // 「noodles」「麺」：パスタを探している（B-038、2026-12-11 Daniel）
    麺: ["パスタ", "pasta"], めん: ["パスタ", "pasta"], noodle: ["pasta"], noodles: ["pasta"], spaghetti: ["pasta"], penne: ["pasta"],
    肉: MEAT, にく: MEAT, お肉: MEAT, meat: MEAT, 豚: PORK, ぶた: PORK, 豚肉: PORK, pork: PORK,
  };
  // 「お酒」「ノンアルコール」のように、言葉ではなく飲み物の種類で探すもの。
  // 「alcohol」がレモネードの「Non-alcoholic」に当たるのを防ぐため、文字の一致ではなく判定で選ぶ
  // 判定は「一緒にいかが？」と同じ（upsell.js）。季節のカクテル（ロッシーニ・ベリーニ）も説明の「prosecco」でお酒に入る
  const isAlcohol = (i) => window.upsell.isAlcohol(i);
  const isSoftDrink = (i) => window.upsell.isSoft(i);
  const isStarter = (i) => i.cat === "antipasto";
  const isRecommended = (i) => !!i.recommended;
  const INTENT_LIST = {
    お酒: isAlcohol, 酒: isAlcohol, おさけ: isAlcohol, さけ: isAlcohol, アルコール: isAlcohol, alcohol: isAlcohol, alcoholic: isAlcohol, booze: isAlcohol, 飲み放題: isAlcohol,
    // 「おつまみ」「starter」：前菜（アンティパスト）を探している（B-030）
    おつまみ: isStarter, つまみ: isStarter, 前菜: isStarter, ぜんさい: isStarter, 小皿: isStarter,
    starter: isStarter, starters: isStarter, appetizer: isStarter, appetizers: isStarter, snack: isStarter, snacks: isStarter,
    // 「おすすめ」：メニューの「シェフのおすすめ」の段と同じ料理（B-039）
    おすすめ: isRecommended, オススメ: isRecommended, お勧め: isRecommended, お薦め: isRecommended, シェフのおすすめ: isRecommended,
    recommended: isRecommended, recommend: isRecommended, recommendation: isRecommended, recommendations: isRecommended, "chef's pick": isRecommended,
    ノンアルコール: isSoftDrink, ノンアル: isSoftDrink, ソフトドリンク: isSoftDrink, "non-alcoholic": isSoftDrink, "soft drink": isSoftDrink, "no alcohol": isSoftDrink,
  };
  const SYNONYMS = Object.fromEntries(Object.entries(SYNONYM_LIST).map(([k, v]) => [normalize(k), v.map(normalize)]));
  const INTENTS = Object.fromEntries(Object.entries(INTENT_LIST).map(([k, f]) => [normalize(k), f]));
  // 今の季節の限定メニューは「季節限定」「冬」「winter」「期間限定」でも見つかるようにする
  const seasonWords = () => {
    const s = D.shop.season || {};
    return ["季節限定", "期間限定", "限定", "seasonal", "limited", s.name, s.en?.name];
  };
  const searchText = (i) => wordsText([i.name, i.desc, i.en?.name, i.en?.desc, ...i.tags,
    ...i.tags.map((x) => D.i18n?.en.tags[x]), D.categories.find((c) => c.id === i.cat)?.name,
    D.categories.find((c) => c.id === i.cat)?.en, ...(isSeasonal(i) ? seasonWords() : [])].join(" "));
  function matchesQuery(item, query) {
    const text = searchText(item);
    const whole = normalize(query);
    if (INTENTS[whole]) return INTENTS[whole](item); // 「soft drink」のように空白を含む言い方も1語として扱う
    if (SYNONYMS[whole] && query.trim().includes(" ")) return [whole, ...SYNONYMS[whole]].some((a) => a && text.includes(a));
    // 空白区切りの語はすべて含む（AND）
    return query.split(/\s+/).filter(Boolean).every((word) => {
      // 「甘いもの」「辛い物」は「甘い」「辛い」として探す
      const w = SYNONYMS[normalize(word)] || INTENTS[normalize(word)] ? normalize(word) : normalize(word).replace(/(もの|物)$/, "");
      if (INTENTS[w]) return INTENTS[w](item);
      const alts = [w, ...(SYNONYMS[w] || [])];
      return alts.some((a) => a && hasWord(text, a));
    });
  }

  // ---------- アレルギーの言葉での検索（B-037） ----------
  const alList = (as) => as.map(alName).join(EN() ? ", " : "・");
  // トッピングなどの選択肢に含まれるか（料理そのものには使っていなくても、選ぶと入る）
  const optionHas = (item, as) => item.options.some((g) => D.optionGroups[g].choices.some((c) => c.allergens?.some((a) => as.includes(a))));
  // 8品目の表示では分からないが、名前・説明・選択肢から避けたほうがよいと分かる料理（グルテンのビール、ナッツのピスタチオなど。B-050）
  const cautionTexts = (i) => [i.name, i.desc, i.en?.name, i.en?.desc,
    ...i.options.flatMap((g) => [...D.optionGroups[g].choices.map((c) => c.name), ...(D.optionGroups[g].en?.choices || [])])];
  function allergyFreeResult(as, cautions = []) {
    const hits = visibleItems().filter((i) => !i.allergens?.some((a) => as.includes(a))
      && !cautions.some((c) => window.allergyCautionHit(c, cautionTexts(i))));
    const already = as.every((a) => state.excludeAllergens.includes(a));
    const anyOpt = hits.some((i) => optionHas(i, as));
    return `<section class="asearch" aria-labelledby="asearchHead">
        <h2 class="cat-heading" id="asearchHead">${esc(t("asearch.free", { list: alList(as), n: hits.length }))}</h2>
        <div class="asearch-box">
          ${cautions.map((c) => `<p class="asearch-caution">${esc(t(`asearch.caution.${c}`))}</p>`).join("")}
          ${already
            ? `<p class="asearch-on">${esc(t("asearch.already", { list: alList(as) }))}</p>`
            : `<button class="asearch-btn" data-aexclude="${esc(as.join(","))}">${esc(t("asearch.always", { list: alList(as) }))}</button>`}
          ${anyOpt && !already ? `<p class="asearch-note">${esc(t("asearch.opt", { list: alList(as) }))}</p>` : ""}
          ${hits.some((i) => window.allergyNote.mayState(i) === "unknown") ? `<p class="asearch-note">${esc(t("may.unknownSearch"))}</p>` : ""}
          <p class="asearch-note">${esc(t("allergen.note"))}</p>
        </div>
        ${hits.length ? `<div class="menu-grid">${hits.map((i) => itemCard(i, as)).join("")}</div>` : `<p class="no-result">${esc(t("asearch.none"))}</p>`}
      </section>`;
  }
  function allergyHelp() {
    return `<div class="asearch-box asearch-help">
        <p>${esc(t("asearch.help"))}</p>
        <button class="asearch-btn" data-aopen="1">${esc(t("tools.allergen"))}</button>
      </div>`;
  }
  function openAllergenPanel() {
    $("#allergenPanel").hidden = false;
    $("#allergenBtn").setAttribute("aria-expanded", "true");
    // カートの「食物アレルギーのある方はこちら」から来たときは、画面の切り替えと重ならないよう、すぐその位置を出す
    const moved = state.view !== "menu";
    if (moved) go("menu");
    $("#allergenBtn").scrollIntoView({ behavior: moved ? "auto" : "smooth", block: "start" });
  }

  function renderMenu() {
    if (!D) return;
    const q = state.query.trim().toLowerCase();
    const list = $("#menuList");
    $("#categoryTabs").hidden = !!q;

    if (q) {
      // 日本語・英語のどちらでも、表記ゆれ（ピザ/ピッツァ、ひらがな、半角、アクセント記号）も検索できる
      // 「卵なし」「egg free」のようにアレルギーの言葉で探したら、その食材を使っていない料理を出す（B-037）
      const aq = window.allergyQuery?.(state.query, D.allergens);
      if (aq?.help) { list.innerHTML = allergyHelp(); return; }
      if (aq?.mode === "free") { list.innerHTML = allergyFreeResult(aq.allergens, aq.cautions); return; }
      const hits = visibleItems().filter((i) => matchesQuery(i, q)
        || (aq?.mode === "contains" && i.allergens?.some((a) => aq.allergens.includes(a))));
      list.innerHTML = hits.length
        ? `<h2 class="cat-heading">${esc(t("search.result", { n: hits.length }))}</h2><div class="menu-grid">${hits.map((i) => itemCard(i)).join("")}</div>`
        : `<p class="no-result">${esc(t("search.none", { q: state.query }))}</p>`;
      return;
    }

    const s = season();
    const banner = `<button class="season-banner" data-cat="season">
        <span class="sb-emoji" aria-hidden="true">${esc(s.emoji)}</span>
        <span class="sb-text"><strong>${esc(s.title)}</strong><small>${esc(s.subtitle)}</small></span>
        <span class="sb-arrow" aria-hidden="true">›</span>
      </button>`;
    list.innerHTML = banner + sections().map((sec) => sec.carousel
      ? `<section class="cat-section" id="cat-${sec.id}">
          <h2 class="cat-heading">${esc(sec.name)}</h2>
          <div class="reco-scroll">${sec.items.map((i) => `
            <button class="reco-card" data-item="${i.id}">
              <div class="thumb" style="background:${i.color}">${dishImg(i)}</div>
              <div class="reco-body">
                <div class="item-name">${esc(nm(i))}</div>
                <div class="price">${yen(i.price)}<small>${t("price.taxIn")}</small></div>
              </div>
            </button>`).join("")}
          </div></section>`
      : `<section class="cat-section" id="cat-${sec.id}">
          <h2 class="cat-heading">${esc(sec.name)}</h2>
          <div class="menu-grid">${sec.items.map(itemCard).join("")}</div>
          ${sec.seasonal ? `<button class="season-more" data-cat="season">${esc(t("sec.seasonMore", { emoji: s.emoji, name: s.name, cat: sec.name, n: sec.seasonal }))} <span aria-hidden="true">↑</span></button>` : ""}</section>`).join("");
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
    $$(".cat-tab").forEach((x) => {
      const on = x.dataset.cat === id;
      x.classList.toggle("active", on);
      if (on) x.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
    });
  }

  let lastMenuJson = "";
  /** メニューを再取得する。売り切れでカートから外した商品の名前は state.dropped に残す */
  async function loadMenu({ quiet = false, dropToast = true } = {}) {
    try {
      // 開いた直後の一瞬の通信切れでは、エラーを出す前に自動で読み直す（B-035）
      const fresh = await (quiet ? api("/api/menu") : apiWithRetry("/api/menu"));
      const json = JSON.stringify(fresh);
      if (quiet && json === lastMenuJson) return true; // 変化なし：画面はそのまま
      lastMenuJson = json;
      D = fresh;
      const oldItems = itemById;
      itemById = Object.fromEntries(D.items.map((i) => [i.id, i]));
      const gone = state.cart.filter((c) => !itemById[c.id] || itemById[c.id].soldOut);
      // 外す前の名前（メニューから消えた商品は、手元に残っている名前を使う）
      state.dropped = [...new Set(gone.map((c) => nm(itemById[c.id] || oldItems[c.id]) || c.id))];
      if (gone.length) {
        state.cart = state.cart.filter((c) => !gone.includes(c));
        save();
        if (dropToast) toast(t("cart.droppedSoldOut", { items: state.dropped.join(EN() ? ", " : "」「") }));
      }
      setupShop();
      renderTabs();
      renderAllergenFilter();
      renderMissed(); // 読み込み直しても、押すまで残す（B-044）
      renderAll();
      startShared(); // 「再読み込み」やオンライン復帰で初めて読めたときも、テーブルのカートを始める（始まっていれば何もしない）
      return true;
    } catch (e) {
      if (quiet && D) return false; // 定期更新の失敗は、表示中のメニューを残して静かに無視
      $("#menuList").innerHTML = `<div class="error-box"><div class="empty-icon">📡</div>
        <p>${esc(t("loadFailed"))}<br><small>${esc(e.message)}</small></p>
        <button class="btn btn-outline" id="retryBtn">${esc(t("retry"))}</button></div>`;
      $("#retryBtn").onclick = () => {
        $("#menuList").innerHTML = `<div class="loading"><span class="spinner"></span>${esc(t("loading"))}</div>`;
        loadMenu();
      };
      return false;
    }
  }

  // ---------- メニューの変化をすぐ反映する（B-023） ----------
  // 売り切れ・受付の停止と再開は、キッチンが操作した時点でサーバーから知らせが届く（/api/menu/events）。
  // 料理の画面・呼び出し・確認の画面を開いている間や、注文状況の画面では読み直さず、閉じたとき・戻ったときに読み直す
  let menuPending = false;
  function refreshMenu() {
    const ok = !document.hidden && !state.sheet && !state.callOpen && !state.confirmOpen && (state.view === "menu" || state.view === "cart");
    if (!ok) {
      menuPending = true;
      if (state.confirmOpen && !document.hidden) checkOrderingInConfirm();
      return;
    }
    menuPending = false;
    const wasOpen = D?.shop.ordering.open;
    loadMenu({ quiet: true }).then(() => {
      const o = D?.shop.ordering;
      if (!o || wasOpen === undefined || wasOpen === o.open) return;
      // 受付が止まった・再開したことを、画面のどこにいても分かるように知らせる
      const msg = o.open ? t("ordering.resumed") : `${closedText(o.reason)}`;
      toast(msg);
      announce(msg);
    });
  }
  function refreshIfPending() { if (menuPending) refreshMenu(); }
  // 常時つなぐ接続は、画面が見えている間だけ開く。HTTP/1.1 ではブラウザが同じ相手に同時に張れる接続は6本までで、
  // QR を何度か読んで残った裏のタブが握り続けると、新しく開いた画面が真っ白のまま止まる（B-056）
  const menuLive = new Map();
  function syncMenuLive() {
    if (!("EventSource" in window)) return; // 古いブラウザは1分ごとの読み直しだけ
    window.net.keepLive(menuLive, document.hidden ? [] : ["menu"], openMenuLive);
  }
  function openMenuLive() {
    const table = qrTable();
    const live = new EventSource("/api/menu/events" + (table ? `?table=${encodeURIComponent(table)}` : ""));
    // 同じテーブルのほかのスマホがカートを変えた（B-043）。つなぎ直したときは、切れている間の変化を読み直す
    live.addEventListener("cart", (ev) => { try { onRemoteCart(JSON.parse(ev.data)); } catch { /* 壊れた知らせは無視 */ } });
    live.addEventListener("open", () => fetchSharedCart());
    live.addEventListener("menu", (ev) => {
      let data = {};
      try { data = JSON.parse(ev.data); } catch { /* 種類が分からなくても読み直す */ }
      // 開いている料理の画面の料理が売り切れたら、選び終わる前に閉じて知らせる
      if (data.type === "item" && data.soldOut && state.sheet?.item.id === data.id) {
        const name = nm(state.sheet.item);
        closeSheet();
        toast(t("sheet.soldOutNow", { name }));
      }
      // 大勢のお客様が同時に読み直さないよう、少しずらす
      setTimeout(refreshMenu, Math.floor(Math.random() * 800));
    });
    return live;
  }

  const tableFromUrl = () => params.get("table") || "";
  /** 卓上QRコード（?table=5）で来た場合の有効なテーブル番号。無いか範囲外なら "" */
  const qrTable = () => {
    const n = Number(tableFromUrl());
    return Number.isInteger(n) && n >= 1 && (!D || n <= D.shop.tables) ? String(n) : "";
  };
  function renderTableLock() {
    const n = D ? qrTable() : "";
    // テーブルが決まっているお客様には、店内/テイクアウトの切り替えと、テーブルの選択欄を出さない
    $("#tableBanner").hidden = !n;
    $("#modeSwitch").hidden = !!n;
    $("#tableSelect").hidden = !!n;
    $("#tableFixed").hidden = !n;
    if (n) {
      $("#tableFixed").textContent = `${t("form.tableN", { n })} ${t("table.fixedNote")}`;
      $("#tableSelect").value = n;
    }
    renderParty();
  }

  // ---------- 人数（B-045）：QR で来たら最初に「何名様ですか？」 ----------
  // どれを使うか・範囲は party.js（単体テスト付き）。端末に残し、同じテーブルで3時間は聞き直さない
  const partyNow = () => window.party.current(store.get("ts_party", null), qrTable(), Date.now());
  const partyChosen = () => { const p = partyNow(); return p && !p.skipped ? p : null; };
  const hasKids = () => state.mode === "eatin" && window.party.hasKids(partyChosen());
  const partyText = (p) => t("party.savedWho", { a: p.adults }) + (p.children ? t("party.savedKids", { c: p.children }) : "");
  function renderParty() {
    const table = D ? qrTable() : "";
    const card = $("#partyCard");
    const p = partyNow();
    const editing = !!table && (state.partyEdit || !p);
    card.hidden = !editing;
    if (!table) { state.partyEdit = false; return; }
    const chosen = partyChosen();
    const sum = chosen ? t("party.summary", { a: chosen.adults }) + (chosen.children ? t("party.summaryKids", { c: chosen.children }) : "") : "";
    $("#tableBanner").innerHTML = `<span>${esc(t("table.banner", { n: table }))}</span>` + (editing ? ""
      : `<span class="party-sum">${esc(sum)}<button class="party-change" data-party="edit">${esc(t(chosen ? "party.change" : "party.choose"))}</button></span>`);
    if (!editing) return;
    const d = state.partyDraft || (state.partyDraft = window.party.normalize(chosen) || { ...window.party.DEFAULT });
    const row = (who) => {
      const name = t(`party.${who}`);
      const min = who === "adults" ? 1 : 0;
      return `<div class="party-row" role="group" aria-labelledby="party-${who}">
        <span class="party-who" id="party-${who}">${esc(name)}</span>
        <button class="qty-btn" data-party="${who}:-1" aria-label="${esc(t("party.dec", { who: name }))}" ${d[who] <= min ? "disabled" : ""}>−</button>
        <b class="party-n">${esc(t("party.unit", { n: d[who] }))}</b>
        <button class="qty-btn" data-party="${who}:1" aria-label="${esc(t("party.inc", { who: name }))}" ${d[who] >= window.party.MAX ? "disabled" : ""}>＋</button>
      </div>`;
    };
    card.innerHTML = `<h2 class="section-title" id="partyTitle">${esc(t("party.title"))}</h2>
      <p class="party-lead">${esc(t("party.lead"))}</p>
      ${row("adults")}${row("children")}
      <div class="party-actions">
        <button class="btn btn-primary grow" data-party="ok">${esc(t("party.ok"))}</button>
        <button class="btn btn-ghost" data-party="later">${esc(t("party.later"))}</button>
      </div>`;
  }
  function partyAction(a) {
    if (a === "edit") {
      state.partyEdit = true;
      state.partyDraft = null;
      renderParty();
      $("#partyTitle")?.setAttribute("tabindex", "-1");
      $("#partyTitle")?.focus();
      return;
    }
    if (a === "ok" || a === "later") {
      const table = qrTable();
      if (a === "ok" && state.partyDraft) store.set("ts_party", { table, ...window.party.normalize(state.partyDraft), at: Date.now() });
      else if (a === "later" && !partyChosen()) store.set("ts_party", { table, skipped: true, at: Date.now() });
      state.partyEdit = false;
      state.partyDraft = null;
      renderParty();
      if (state.view === "menu") renderUpsell();
      const chosen = partyChosen();
      if (a === "ok" && chosen) { vibrate(15); toast(t("party.saved", { who: partyText(chosen) })); }
      $("#tableBanner .party-change")?.focus({ preventScroll: true });
      return;
    }
    const [who, delta] = a.split(":");
    state.partyDraft = window.party.step(state.partyDraft, who, Number(delta));
    renderParty();
    // 押したボタンが使えなくなったら（0人・20人）、反対のボタンへ
    const same = $(`#partyCard [data-party="${who}:${delta}"]`);
    const other = $(`#partyCard [data-party="${who}:${-Number(delta)}"]`);
    (same && !same.disabled ? same : other)?.focus({ preventScroll: true });
    announce(t("party.now", { who: t(`party.${who}`), n: t("party.unit", { n: state.partyDraft[who] }) }));
  }
  function setupShop() {
    const s = season();
    const sub = EN() ? D.shop.en?.subtitle || D.shop.subtitle : D.shop.subtitle;
    TITLES.menu = [D.shop.name, `${sub} ・ ${D.shop.hours} ・ ${esc(s.emoji)}${s.name}`];
    document.documentElement.style.setProperty("--season", D.shop.season.color);
    document.documentElement.dataset.season = D.shop.season.id;
    document.title = `${D.shop.name} | ${t("app.title")}`;
    for (const sel of [$("#tableSelect"), $("#callTable")]) {
      const prev = sel.value || tableFromUrl();
      sel.innerHTML = `<option value="">${esc(t("form.tableSelect"))}</option>` +
        Array.from({ length: D.shop.tables }, (_, i) => `<option value="${i + 1}">${esc(t("form.tableN", { n: i + 1 }))}</option>`).join("");
      if (+prev >= 1 && +prev <= D.shop.tables) sel.value = prev;
    }
    renderTableLock();
    if (state.view === "menu") { $("#headerTitle").textContent = TITLES.menu[0]; $("#headerSub").textContent = TITLES.menu[1]; $("#headerSub").hidden = false; }
  }

  // ---------- 商品詳細シート ----------
  /** そのオプションに含まれる、お客様が除外中のアレルギー */
  const blockedBy = (g, i) => (D.optionGroups[g].choices[i].allergens || []).filter((a) => state.excludeAllergens.includes(a));
  /** カートの1行（料理＋選んだオプション）の注意：除外中のアレルギーを使っている／含む可能性がある */
  function lineWarn(item, opts) {
    const h = hitsOf(item, opts);
    return (h.contains.length ? `<div class="cart-warn" role="note">${esc(t("cart.allergenWarn", { list: alList(h.contains) }))}</div>` : "") + mayWarn(h.may, "cart-warn");
  }
  /** 料理の画面の「含む可能性（同じ油・器具）」。お店が未確認なら「なし」と見せず、スタッフへ案内する（B-044） */
  function renderSheetMay(item) {
    const s = window.allergyNote.mayState(item);
    $("#sheetMay").innerHTML = `<div class="may-row"><span class="al-label">${esc(t("may.label"))}</span>${s === "listed"
      ? item.mayContain.map((a) => `<span class="may-chip">${esc(alName(a))}</span>`).join("")
      : `<span class="al-none">${esc(t(`may.${s}`))}</span>`}</div>
      ${mayWarn(hitsOf(item, {}).may, "may-warn")}
      ${state.excludeAllergens.length && currentTable() ? `<button class="btn btn-outline block" type="button" data-askstaff="1">${esc(t("tell.ask"))}</button>` : ""}`;
  }
  function defaultSel(item) {
    const sel = {};
    for (const g of item.options) {
      const grp = D.optionGroups[g];
      const d = grp.choices.findIndex((c) => c.default);
      sel[g] = new Set(grp.type === "single" && d >= 0 ? [d] : []);
      // 既定の選択肢が除外中のアレルギーを含むなら、含まない最初の選択肢にする
      if (grp.type === "single" && d >= 0 && blockedBy(g, d).length) {
        const alt = grp.choices.findIndex((_, j) => !blockedBy(g, j).length);
        sel[g] = new Set(alt >= 0 ? [alt] : []);
      }
    }
    return sel;
  }
  function openSheet(id) {
    const item = itemById[id];
    if (!item || item.soldOut) return;
    const sel = defaultSel(item);
    state.sheet = { item, qty: 1, sel };

    $("#sheetHero").style.background = item.color;
    $("#sheetHero").innerHTML = dishImg(item, true);
    $("#sheetName").textContent = nm(item);
    $("#sheetDesc").textContent = ds(item);
    $("#sheetMeta").innerHTML = `<span class="price">${yen(item.price)}</span>${item.kcal != null ? `<span>${item.kcal} kcal</span>` : ""}`;
    $("#sheetAllergens").innerHTML = `<span class="al-label">${esc(t("allergen.label"))}</span>` + (item.allergens.length
      ? item.allergens.map((a) => `<span class="al-chip">${esc(alName(a))}</span>`).join("")
      : `<span class="al-none">${esc(t("allergen.none"))}</span>`);
    renderSheetMay(item);
    $("#sheetOptions").innerHTML = item.options.map((g) => {
      const grp = D.optionGroups[g];
      const multi = grp.type === "multi";
      return `<div class="opt-group">
        <div class="opt-head"><h3>${esc(grpName(g))}</h3>
          <span class="opt-badge ${grp.required ? "req" : ""}">${t(grp.required ? "opt.required" : multi ? "opt.multi" : "opt.optional")}</span></div>
        <div class="opt-list">${grp.choices.map((c, i) => {
          // 除外中のアレルギーを含む選択肢は選べなくし、理由を書く
          const blocked = blockedBy(g, i);
          const note = blocked.length ? t("allergen.blockedOpt", { list: blocked.map(alName).join(EN() ? ", " : "・") })
            : c.allergens?.length ? t("allergen.contains", { list: c.allergens.map(alName).join(EN() ? ", " : "・") }) : "";
          return `
          <label class="opt ${multi ? "multi" : ""} ${blocked.length ? "blocked" : ""}">
            <input type="${multi ? "checkbox" : "radio"}" name="opt-${g}" data-group="${g}" value="${i}" ${sel[g].has(i) ? "checked" : ""} ${blocked.length ? "disabled" : ""}>
            <span class="mark"></span>
            <span class="opt-name">${esc(choiceName(g, i))}${note ? `<small class="opt-al">${EN() ? ` (${esc(note)})` : `（${esc(note)}）`}</small>` : ""}</span>
            <span class="opt-price">${c.price ? "+" + yen(c.price) : ""}</span>
          </label>`;
        }).join("")}</div></div>`;
    }).join("");

    updateSheet();
    showSheet("#itemSheet");
  }
  let sheetReturnFocus = null;
  const trail = nav.create(history, () => location.pathname + location.search); // 「戻る」で重ねた画面だけを閉じる（B-066）
  function showSheet(sel) {
    $("#sheetBackdrop").hidden = false;
    $(sel).hidden = false;
    $(`${sel} .sheet-body`).scrollTop = 0;
    document.body.style.overflow = "hidden";
    sheetReturnFocus = document.activeElement;
    $(sel).querySelector("button")?.focus({ preventScroll: true });
    trail.open(state.view);
  }
  function closeSheet() {
    $("#sheetBackdrop").hidden = true;
    $("#itemSheet").hidden = true;
    $("#callSheet").hidden = true;
    $("#confirmSheet").hidden = true;
    document.body.style.overflow = "";
    state.sheet = null;
    state.callOpen = false;
    state.confirmOpen = false;
    if (sheetReturnFocus?.isConnected) sheetReturnFocus.focus({ preventScroll: true });
    sheetReturnFocus = null;
    refreshIfPending(); // 開いている間に届いたメニューの変化を反映する（B-023）
    if (shared.pendingRemote && !state.submitting) fetchSharedCart(); // 確認の画面の間に届いたカートの変化（B-043）
  }
  // シート表示中は Tab キーのフォーカスをシート内に閉じ込める（キーボード・読み上げ利用者向け）
  function trapFocus(e) {
    if (e.key !== "Tab") return;
    const sheet = ["#itemSheet", "#callSheet", "#confirmSheet"].map((s) => $(s)).find((el) => !el.hidden);
    if (!sheet) return;
    const f = [...sheet.querySelectorAll("button:not([disabled]), input:not([disabled]), select")].filter((el) => el.offsetParent !== null);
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
    $$("#qtyQuick [data-pick]").forEach((b) => {
      b.setAttribute("aria-pressed", String(+b.dataset.pick === qty));
      b.setAttribute("aria-label", t("qty.pickN", { n: b.dataset.pick }));
    });
    $("#sheetPrice").textContent = yen(unitPrice(item, selAsArrays(sel)) * qty);
    $$("#sheetOptions .opt").forEach((l) => l.classList.toggle("checked", l.querySelector("input").checked));
  }
  function addToCart(id, opts, qty) {
    const key = window.tableCart.keyOf(id, opts);
    const exist = state.cart.find((c) => c.key === key);
    if (exist) exist.qty = Math.min(99, exist.qty + qty);
    else state.cart.push({ key, id, qty, opts: window.tableCart.canonical(opts) });
  }
  function bumpBadge() {
    const badge = $("#cartCount");
    badge.classList.remove("bump"); void badge.offsetWidth; badge.classList.add("bump");
    vibrate(15);
  }
  function addFromSheet() {
    const { item, qty, sel } = state.sheet;
    const missing = item.options.find((g) => D.optionGroups[g].required && sel[g].size === 0);
    if (missing) return toast(t("sheet.selectRequired", { name: grpName(missing) }));
    addToCart(item.id, selAsArrays(sel), qty);
    save();
    closeSheet();
    renderAll();
    bumpBadge();
    toast(t("cart.added", { name: nm(item) }));
  }

  // ---------- 「一緒にいかが？」のおすすめ（B-004） ----------
  /** カートの中身・時間帯・店内かテイクアウトかで、勧める料理と理由を決める（判定は upsell.js） */
  function suggestions() {
    const cartItems = state.cart.map((c) => itemById[c.id]).filter(Boolean);
    return window.upsell.suggest(D.items, cartItems, {
      hour: new Date().getHours(),
      takeout: state.mode !== "eatin",
      kids: hasKids(), // お子さま連れ（人数で選んだ）なら、夜でもお酒を勧めない（B-045）
      ok: (i) => !i.soldOut && visible(i),
    }).map((s) => ({ item: itemById[s.id], reason: s.reason })).filter((s) => s.item);
  }
  function renderUpsell() {
    const list = state.cart.length ? suggestions() : [];
    $("#upsell").hidden = list.length === 0;
    $("#upsellList").innerHTML = list.map(({ item: i, reason }) => `
      <div class="upsell-card">
        <button class="upsell-open" data-item="${i.id}">
          <div class="thumb" style="background:${i.color}">${dishImg(i)}</div>
          <div class="upsell-why">${esc(t(`upsell.why.${reason}`))}</div>
          <div class="upsell-name">${esc(nm(i))}</div>
        </button>
        <div class="upsell-foot"><span class="price">${yen(i.price)}</span>
          <button class="upsell-add" data-quick="${i.id}" aria-label="${esc(nm(i))} ${esc(t("upsell.add"))}, ${esc(t(`upsell.why.${reason}`))}">＋</button></div>
      </div>`).join("");
  }
  /** オプションが既定値で足りる商品はそのまま追加し、選択が必要な商品は詳細を開く */
  function quickAdd(id) {
    const item = itemById[id];
    const sel = defaultSel(item);
    if (item.options.some((g) => D.optionGroups[g].required && sel[g].size === 0)) return openSheet(id);
    addToCart(id, selAsArrays(sel), 1);
    save();
    renderAll();
    bumpBadge();
    toast(t("cart.added", { name: nm(item) }));
  }

  // ---------- カート ----------
  // カートの数は一覧から直接選べる（＋を何回も押さなくてよい。B-014）。iPhone では回転式の選択が出る
  const QTY_CHOICES = 20;
  function qtyOptions(now) {
    const max = Math.max(QTY_CHOICES, now);
    let html = "";
    for (let n = 1; n <= max; n++) html += `<option value="${n}"${n === now ? " selected" : ""}>${n}</option>`;
    return html;
  }
  // キッチンに伝えるアレルギー（B-044）。「伝えない」は、選んだ食材の組み合わせごとに端末に残す
  const allergiesToTell = () => window.allergyNote.forOrder(state.excludeAllergens, store.get("ts_allergy_off", ""), D.allergens);
  function renderAllergyCard() {
    const ex = state.excludeAllergens;
    $("#allergyCard").hidden = state.cart.length === 0;
    $("#allergyOn").hidden = ex.length === 0;
    $("#allergyOpen").hidden = ex.length > 0;
    $("#allergyTell").checked = !!allergiesToTell();
    $("#allergyTellText").textContent = t("tell.text", { list: alList(ex) });
    $("#allergyAsk").hidden = !currentTable();
    $("#allergyShared").hidden = !shared.table;
    const unknown = unknownInCart();
    $("#allergyUnknown").hidden = !unknown;
    $("#allergyUnknown").textContent = unknown;
  }
  /** カートのうち「含む可能性」をお店が未確認の料理。1品ずつでなく、まとめて1回だけ出す */
  function unknownInCart() {
    const un = state.cart.filter((c) => hitsOf(itemById[c.id], c.opts).unknown);
    if (!un.length) return "";
    const names = [...new Set(un.map((c) => nm(itemById[c.id])))].join(EN() ? ", " : "、");
    return t("may.unknownIn", { items: un.length === state.cart.length ? t("may.allItems") : names });
  }
  // ほかのスマホが注文を送り、このスマホのアレルギーが付かなかったときの知らせ。スタッフを呼ぶか「伝えました」を押すまで残す
  function setMissed(no) {
    if (!allergiesToTell()) return;
    const old = store.get("ts_allergy_missed", null);
    if (no == null && old && String(old.table) === shared.table) return; // 注文番号の分かる知らせを、あいまいな文で上書きしない
    store.set("ts_allergy_missed", { table: shared.table, no: no ?? null, list: allergiesToTell(), at: Date.now() });
    renderMissed();
  }
  function clearMissed() { store.set("ts_allergy_missed", null); renderMissed(); }
  function renderMissed() {
    const m = store.get("ts_allergy_missed", null);
    const show = !!D && !!m && Array.isArray(m.list) && String(m.table) === qrTable() && Date.now() - m.at < CART_KEEP_MS;
    $("#allergyMissed").hidden = !show;
    if (!show) return;
    $("#allergyMissedText").textContent = t(m.no == null ? "missed.maybe" : "missed.ordered", { no: m.no == null ? "" : pad(m.no), list: alList(m.list) });
    $("#allergyMissedAsk").hidden = !currentTable();
  }
  // だれが入れた料理か（B-072）：ほかのスマホが入れた料理が1つでもあるときだけ出す（1人のときは出さない）
  const lineSplit = (c) => TC.split(shared.seen.get(c.key), c.qty);
  const cartMixed = () => !!shared.table && state.cart.some((c) => lineSplit(c).others > 0);
  /** カートの1行に付ける「あなた」「ほかのスマホ」。両方が入れた行だけ数も書く */
  function ownerTags(c) {
    const s = lineSplit(c);
    const parts = [["me", s.mine], ["others", s.others]].filter(([, n]) => n > 0);
    if (!parts.length) return ""; // 入れたスマホが分からない
    const label = ([who, n]) => (n === c.qty ? t(`share.${who}`) : t("share.part", { who: t(`share.${who}`), n }));
    return `<div class="owner-tags"><span class="sr-only">${esc(t("share.who", { list: parts.map(label).join(EN() ? ", " : "、") }))}</span>${parts.map((p) => `<span class="owner-tag ${p[0]}" aria-hidden="true">${esc(label(p))}</span>`).join("")}</div>`;
  }
  /** 合計の下の内訳（両方が入れたときだけ）。入れたスマホが分からない分があるときは、足しても合計にならないので出さない */
  function renderShareSum() {
    const sum = { me: { n: 0, yen: 0 }, others: { n: 0, yen: 0 } };
    let unknown = 0;
    for (const c of state.cart) {
      const s = lineSplit(c);
      const unit = unitPrice(itemById[c.id], c.opts);
      sum.me.n += s.mine; sum.me.yen += s.mine * unit;
      sum.others.n += s.others; sum.others.yen += s.others * unit;
      unknown += s.unknown;
    }
    const box = $("#shareSum");
    box.hidden = !cartMixed() || !sum.me.n || unknown > 0;
    box.innerHTML = box.hidden ? "" : `<h3>${esc(t("share.sumTitle"))}</h3>${["me", "others"].map((who) =>
      `<div class="sum-row"><span>${esc(t("share.sumLine", { who: t(`share.${who}`), n: sum[who].n }))}</span><span>${yen(sum[who].yen)}</span></div>`).join("")}`;
  }
  function renderCart() {
    if (!D) return;
    const mixed = cartMixed();
    const empty = state.cart.length === 0;
    $("#cartEmpty").hidden = !empty;
    // 同じテーブルのスマホと共有していることを伝える（B-043）
    $("#cartShareNote").hidden = !shared.table;
    if (shared.table) $("#cartShareNote").textContent = t("share.note", { n: shared.table });
    $("#orderForm").hidden = empty;
    $("#summaryCard").hidden = empty;
    // ご要望の例は、持ち帰りでは「取り皿」ではなく持ち帰りで頼むことにする（B-061）
    $("#noteInput").dataset.i18nPh = state.mode === "takeout" ? "form.notePhTakeout" : "form.notePh";
    $("#noteInput").placeholder = t($("#noteInput").dataset.i18nPh);
    $("#cartList").innerHTML = state.cart.map((c, idx) => {
      const item = itemById[c.id];
      const label = optionLabel(item, c.opts);
      // 除外中のアレルギーを含む行（フィルターを付ける前に入れた、履歴から再注文した など）に注意を出す
      return `<div class="card cart-item">
        <div class="thumb" style="background:${item.color}">${dishImg(item)}</div>
        <div class="item-info">
          <div class="item-name">${esc(nm(item))}</div>
          ${label ? `<div class="cart-opts">${esc(label)}</div>` : ""}
          ${mixed ? ownerTags(c) : ""}
          ${lineWarn(item, c.opts)}
          <button class="remove-btn" data-remove="${idx}" aria-label="${esc(t("cart.removeItem", { name: nm(item) }))}" style="align-self:flex-start">${esc(t("cart.remove"))}</button>
          <div class="cart-row">
            <span class="price">${yen(lineTotal(c))}</span>
            <div class="qty">
              <button class="qty-btn" data-dec="${idx}" aria-label="${esc(t("qty.minusItem", { name: nm(item) }))}">−</button>
              <select class="qty-select" data-qty="${idx}" aria-label="${esc(t("qty.select", { name: nm(item) }))}">${qtyOptions(c.qty)}</select>
              <button class="qty-btn" data-inc="${idx}" aria-label="${esc(t("qty.plusItem", { name: nm(item) }))}" ${c.qty >= 99 ? "disabled" : ""}>＋</button>
            </div>
          </div>
        </div></div>`;
    }).join("");
    renderUpsell();
    renderAllergyCard();

    const total = cartTotal();
    const tax = Math.floor((total * D.shop.taxRate) / (100 + D.shop.taxRate));
    $("#subtotal").textContent = yen(total - tax);
    $("#taxLabel").textContent = t("sum.tax", { rate: D.shop.taxRate });
    $("#tax").textContent = yen(tax);
    $("#total").textContent = yen(total);
    renderShareSum();
    const eta = etaMinutes(state.cart.map((c) => itemById[c.id].cat));
    $("#etaValue").textContent = t("eta.min", { n: eta });

    const eatin = state.mode === "eatin";
    $("#tableField").hidden = !eatin;
    $("#timeField").hidden = eatin;
    $("#payNote").textContent = t(eatin ? "pay.eatin" : "pay.takeout");
    if (!eatin) fillTimes(eta);
  }

  function fillTimes(eta) {
    const sel = $("#timeSelect");
    const prev = sel.value;
    const opts = [`<option value="できあがり次第">${esc(t("form.asap", { n: eta }))}</option>`];
    const tm = new Date(Date.now() + Math.max(30, eta + 10) * 60000);
    tm.setMinutes(Math.ceil(tm.getMinutes() / 15) * 15, 0, 0);
    for (let i = 0; i < 16; i++) {
      if (tm.getHours() >= D.shop.closeHour || tm.getDate() !== new Date().getDate()) break;
      opts.push(`<option value="${hm(tm)}">${hm(tm)}</option>`);
      tm.setMinutes(tm.getMinutes() + 15);
    }
    sel.innerHTML = opts.join("");
    if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  }

  // 送る前に、内容・受け取り方・合計を1枚で確かめてもらう（B-002）
  function openConfirm() {
    if (!state.cart.length || state.submitting || !D.shop.ordering.open) return;
    const eatin = state.mode === "eatin";
    const tableNo = qrTable() || $("#tableSelect").value;
    if (eatin && !tableNo) { toast(t("table.required")); $("#tableSelect").focus(); return; }
    const time = $("#timeSelect").selectedOptions[0]?.textContent || "";
    const name = $("#nameInput").value.trim();
    const note = $("#noteInput").value.trim();
    const mixed = cartMixed();
    $("#confirmDetail").innerHTML = `
      <div class="line"><span>${esc(t(eatin ? "d.eatin" : "d.takeout"))}</span><span>${esc(eatin ? t("d.table", { n: tableNo }) : t("d.pickup", { t: time }))}</span></div>
      ${name ? `<div class="line"><span>${esc(t("d.name"))}</span><span>${esc(t("d.honorific", { name }))}</span></div>` : ""}
      ${note ? `<div class="line"><span>${esc(t("d.note"))}</span><span>${esc(note)}</span></div>` : ""}
      ${state.excludeAllergens.length ? `<div class="line allergy-line"><span>${esc(t("tell.label"))}</span><span>${esc(t(allergiesToTell() ? "tell.on" : "tell.off", { list: alList(state.excludeAllergens) }))}</span></div>` : ""}
      ${unknownInCart() ? `<p class="may-warn">${esc(unknownInCart())}</p>` : ""}
      ${state.cart.some((c) => window.upsell.isAlcohol(itemById[c.id])) ? `<p class="alcohol-note">${esc(t("confirm.alcohol"))}</p>` : ""}
      <hr>
      ${state.cart.map((c) => {
        const item = itemById[c.id];
        const op = optionLabel(item, c.opts, { all: true });
        return `<div class="line"><span>${esc(nm(item))} <strong>×${c.qty}</strong>${op ? `<br><small class="cart-opts">${esc(op)}</small>` : ""}${mixed ? ownerTags(c) : ""}${lineWarn(item, c.opts)}</span><span>${yen(lineTotal(c))}</span></div>`;
      }).join("")}
      <div class="line confirm-count"><span>${esc(t("confirm.count", { n: cartCount() }))}</span><span></span></div>
      <div class="line confirm-total"><span>${esc(t("d.total"))}</span><span>${yen(cartTotal())}</span></div>`;
    $("#confirmSend").textContent = t("confirm.send", { total: yen(cartTotal()) });
    $("#toast").classList.remove("show"); // 「カートに追加しました」が確認の内容に重ならないように
    state.confirmOpen = true;
    renderConfirmClosed();
    showSheet("#confirmSheet");
  }

  /** 確認の画面を開いている間に受付が止まったら、その場で送れなくして理由を出す。再開したら戻す（B-073） */
  function renderConfirmClosed() {
    const o = D.shop.ordering;
    const box = $("#confirmClosed");
    const text = o.open ? "" : `${o.reason === "paused" ? "⏸" : "🕘"} ${closedText(o.reason)}`;
    box.hidden = o.open;
    if (box.textContent !== text) box.textContent = text;
    // 押せなくなったボタンに読み上げの位置が残らないように、「戻って直す」へ移す
    if (!o.open && document.activeElement === $("#confirmSend")) $("#confirmBack").focus({ preventScroll: true });
    $("#confirmSend").disabled = !o.open;
    $("#confirmSend").textContent = o.open ? t("confirm.send", { total: yen(cartTotal()) }) : t("bar.closed");
  }
  let orderingCheck = 0;
  async function checkOrderingInConfirm() {
    const seq = ++orderingCheck;
    try {
      const { shop } = await api("/api/menu");
      if (seq !== orderingCheck || !state.confirmOpen) return; // 閉じたあとは refreshMenu が読み直す
      const was = D.shop.ordering.open;
      D.shop.ordering = shop.ordering;
      lastMenuJson = ""; // D の一部だけ変えたので、閉じたあとの読み直しを「変化なし」で飛ばさない
      renderConfirmClosed();
      if (was !== shop.ordering.open) {
        renderOrdering();
        renderBottomBar();
        if (shop.ordering.open) announce(t("ordering.resumed")); // 止まったときは role=alert が読む
      }
    } catch { /* 読めなくても、送ったときにサーバーが確かめる */ }
  }

  async function placeOrder() {
    if (!state.cart.length || state.submitting) return;
    const eatin = state.mode === "eatin";
    const tableNo = qrTable() || $("#tableSelect").value;
    if (eatin && !tableNo) { toast(t("table.required")); $("#tableSelect").focus(); return; }

    state.submitting = true;
    renderBottomBar();
    // 共有のカートは、送る前にまだ送っていない変更をサーバーへ（注文した分をサーバーが差し引くため。B-043）
    if (shared.table) { clearTimeout(shared.timer); await syncCart(); }
    const payload = {
      sharedCart: !!shared.table || undefined,
      device: shared.table ? DEVICE : undefined,
      mode: state.mode,
      tableNo: eatin ? Number(tableNo) : undefined,
      party: window.party.forOrder(partyChosen(), eatin), // 人数（選んだときだけ。B-045）
      allergies: allergiesToTell(), // 除外中のアレルギー（確認の画面に出したもの。B-044）
      pickupTime: eatin ? undefined : $("#timeSelect").value,
      customerName: $("#nameInput").value,
      note: $("#noteInput").value,
      lines: state.cart.map((c) => ({ itemId: c.id, qty: c.qty, options: c.opts })),
    };
    // 同じ内容での再送（応答が届かず再度タップした場合など）は同じIDを使い、二重注文を防ぐ
    const sig = JSON.stringify(payload);
    if (state.pending?.sig !== sig) state.pending = { sig, requestId: randomId() };
    try {
      const order = await apiWithRetry("/api/orders", { method: "POST", body: JSON.stringify({ ...payload, tag: shared.table ? newTag() : undefined, requestId: state.pending.requestId }) });
      state.pending = null;
      state.history = [order, ...state.history.filter((o) => o.publicId !== order.publicId)];
      state.cart = [];
      if (shared.table) { shared.base = []; shared.seen = new Map(); saveBase(); shared.pendingRemote = true; } // サーバーは注文した分だけ差し引き済み
      $("#noteInput").value = "";
      store.set("ts_allergy_off", ""); // 「伝えない」はこの注文だけ。次の注文・次の来店に残さない
      if (eatin) state.table = tableNo;
      save();
      vibrate([20, 40, 20]);
      if (state.sheet || state.callOpen) closeSheet(); // 送信中に開いた料理などが、注文状況の上に残らないように（B-066）
      openOrder(order);
    } catch (e) {
      if (e.code === "cart_changed") {
        // 同じテーブルのほかのスマホが先に注文した・減らした（B-043）：確認の画面を閉じて、今のカートを見せる
        shared.pendingRemote = true;
        state.submitting = false;
        closeSheet();
        go("cart");
        toast(t("err.cart_changed"));
        announce(t("err.cart_changed"));
        return;
      }
      if (e.status !== 409) { toast(e.message); return; }
      // 売り切れ・受付停止など：最新のメニューに更新し、何が起きたかを1つのメッセージで伝える
      await loadMenu({ dropToast: false });
      toast(state.dropped?.length
        ? t("cart.droppedRetry", { items: state.dropped.join(EN() ? ", " : "」「") })
        : e.message);
    } finally {
      state.submitting = false;
      renderBottomBar();
      if (shared.pendingRemote) fetchSharedCart(); // 送っている間に、ほかのスマホが足した・変えた分
    }
  }

  // ---------- テーブルのカート（B-043）：同じテーブルのスマホ数台で1つのカート ----------
  // 卓上の QR（?table=5）で来たスマホどうしで共有する。サーバーへは「何をいくつ増やす・減らすか」だけを送るので、
  // 2台が同時に足しても両方残る。計算は table-cart.js（単体テスト付き）。金額はサーバーが注文のときに決める。
  // 確認の画面を開いている間・送っている間は、ほかのスマホの変更を手元に入れない（見た内容と違うものを送らないため）
  const TC = window.tableCart;
  const DEVICE = store.get("ts_device", null) || (() => { const id = randomId(); store.set("ts_device", id); return id; })();
  // 知らせ（SSE）が自分の変更かどうかは、送るたびに変える使い捨ての値で見分ける。端末IDは「だれが入れたか」の
  // 身元なので、ほかのスマホに流さない（B-072）
  const sentTags = [];
  const newTag = () => { const tag = randomId(); sentTags.push(tag); if (sentTags.length > 50) sentTags.shift(); return tag; };
  const shared = { table: "", base: [], seen: new Map(), timer: 0, inflight: null, pendingRemote: false, req: null, at: 0 };
  const saveBase = () => { shared.at = Date.now(); store.set("ts_cart_base", { table: shared.table, lines: shared.base, at: shared.at }); };
  const CART_KEEP_MS = 90 * 60_000; // サーバーがテーブルのカートを残す時間（service.js の TABLE_CART_IDLE_MS）と同じ
  const holdRemote = () => state.confirmOpen || state.submitting;
  function scheduleCartSync(ms = 250) {
    if (!shared.table) return;
    clearTimeout(shared.timer);
    shared.timer = setTimeout(syncCart, ms); // 「＋」の連打は1回にまとめて送る
  }
  /** まだ送っていない変更（手元のカートと base の差）をサーバーへ送る */
  async function syncCart() {
    if (!shared.table) return;
    if (shared.inflight) { await shared.inflight; return syncCart(); }
    const changes = TC.diff(shared.base, state.cart);
    if (!changes.length) return;
    const sent = TC.apply(state.cart, []);
    // 同じ変更の送り直し（応答が届かなかった）は同じ requestId にする。サーバーは2回目を足さない
    const sig = JSON.stringify(changes);
    if (shared.req?.sig !== sig) shared.req = { sig, id: randomId() };
    let retry = false;
    let later = 0;
    shared.inflight = (async () => {
      try {
        const res = await api(`/api/tables/${shared.table}/cart`, { method: "POST", body: JSON.stringify({ changes, device: DEVICE, tag: newTag(), requestId: shared.req.id }) });
        shared.req = null;
        if (holdRemote()) { shared.base = sent; shared.pendingRemote = true; } // 送った分は届いた。ほかのスマホの分はあとで
        else {
          checkMissed(sent, res.lines);
          adoptServer(res.lines, TC.diff(sent, state.cart), false);
        }
        saveBase();
        retry = true;
      } catch (e) {
        if (e.code === "sold_out" || e.code === "out_of_season") {
          // 売り切れ：メニューを読み直すと、手元のカートから外れる（外した分はもう一度送る）
          shared.inflight = null;
          await loadMenu();
          retry = true;
        } else if (!e.status || e.status === 429 || e.status >= 500) {
          // 通信の失敗・混雑（429）・サーバーの不調：手元のカートはそのまま残し、少し待って送り直す
          later = e.status === 429 ? 30_000 : 10_000;
        } else {
          // 受け付けられない変更は捨てて、サーバーのカートに合わせる
          toast(e.message);
          shared.base = TC.apply(state.cart, []);
          shared.pendingRemote = true;
        }
      }
    })();
    try { await shared.inflight; } finally { shared.inflight = null; }
    if (later) scheduleCartSync(later);
    else if (shared.pendingRemote && !holdRemote()) fetchSharedCart();
    else if (retry && TC.diff(shared.base, state.cart).length) scheduleCartSync();
  }
  /** サーバーのカートに、まだ送っていない変更（pending）を重ねて手元のカートにする */
  function adoptServer(lines, pending, notify) {
    const before = state.cart;
    shared.seen = new Map(lines.map((l) => [TC.keyOf(l.itemId, l.options), l])); // だれが入れたか（B-072）
    shared.base = TC.fromServer(lines);
    state.cart = TC.apply(shared.base, pending);
    store.set("ts_cart", state.cart);
    const plus = notify ? TC.added(before, state.cart).filter((p) => itemById[p.id]) : [];
    if (plus.length) {
      const msg = t("share.added", { items: plus.map((p) => `${nm(itemById[p.id])} ×${p.qty}`).join(EN() ? ", " : "、") });
      toast(msg);
      announce(msg);
    }
    if (D) renderAll();
    if (pending.length) scheduleCartSync();
  }
  /** 画面を消していた間は注文の知らせが届かない。最後に見たカートより減っていたら、注文されたかもしれないと知らせる（B-044） */
  function checkMissed(before, lines) {
    if (Date.now() - shared.at < CART_KEEP_MS && window.allergyNote.decreased(before, TC.fromServer(lines))) setMissed(null);
  }
  /** サーバーのテーブルのカートを読み直す（ほかのスマホが変えたとき・画面に戻ったとき・つなぎ直したとき） */
  async function fetchSharedCart({ notify = false, known = false } = {}) {
    if (!shared.table) return;
    if (holdRemote()) { shared.pendingRemote = true; return; }
    if (shared.inflight) await shared.inflight;
    shared.pendingRemote = false;
    try {
      const res = await api(`/api/tables/${shared.table}/cart`, { headers: { "X-Device-Id": DEVICE } });
      if (holdRemote()) { shared.pendingRemote = true; return; }
      if (!known) checkMissed(shared.base, res.lines);
      adoptServer(res.lines, TC.diff(shared.base, state.cart), notify);
      saveBase();
    } catch { /* 読めなくても、手元のカートで注文を続けられる */ }
  }
  /** QR で来たお客様のカートを共有にする。前に保存した base より増えた分（この端末で入れた分）はサーバーへ足す */
  function startShared() {
    const table = qrTable();
    if (!table || shared.table === table) return;
    shared.table = table;
    const saved = store.get("ts_cart_base", null);
    shared.base = TC.savedBase(saved, table);
    shared.at = Number(saved?.at) || 0;
    // 前に別のテーブルで共有していた分は、そのテーブルのもの。このテーブルのカートには入れない（B-051）
    const kept = TC.carryOver(saved, table, state.cart);
    if (kept.dropped) {
      state.cart = kept.cart;
      store.set("ts_cart", state.cart);
      saveBase(); // 次に開いたときに、もう一度引かないように
      renderAll();
      toast(t("share.notCarried", { n: table }));
    }
    fetchSharedCart();
  }
  function onRemoteCart(data) {
    if (!shared.table || String(data.tableNo) !== shared.table || sentTags.includes(data.tag)) return;
    if (data.type === "ordered" && Number.isInteger(data.orderNo)) {
      const msg = t("share.ordered", { no: pad(data.orderNo) });
      // 確認の画面を開いていたら閉じる（同じ料理を二重に送らないように。送ってもサーバーが cart_changed で断る）
      if (state.confirmOpen && !state.submitting) { shared.pendingRemote = true; closeSheet(); }
      toast(msg);
      announce(msg);
      setMissed(data.orderNo);
    }
    fetchSharedCart({ notify: data.type === "changed", known: true });
  }

  // ---------- 注文状況 ----------
  // 取消、または「提供済みかつ会計済み」になったら、それ以上状態は変わらない（会計は提供後に行われることが多い）
  const isFinished = (o) => o.status === "cancelled" || (o.status === "served" && !!o.settledAt);
  // ---------- 注文の見守り（B-041） ----------
  // 注文状況の画面を離れても（メニューで追加を探す・カートを見る）、調理中の注文を見守り、
  // できあがったら下の帯・振動・読み上げで知らせる。どれを見守るかは order-watch.js
  const watchers = new Map(); // publicId → EventSource
  // できあがりのあとに注文状況の画面で見た注文（帯から外す）。読み込み直しても、見た帯がまた出ないように端末に残す（B-052）
  const seenReady = [].concat(store.get("ts_seen_ready", []) || []).filter((x) => typeof x === "string");
  const markSeen = (id) => {
    if (seenReady.includes(id)) return;
    seenReady.push(id);
    store.set("ts_seen_ready", seenReady.slice(-30));
  };
  const viewingOrder = (id) => state.view === "done" && state.current?.publicId === id;
  const setDoneLive = (open) => {
    if (open) $("#doneLive").innerHTML = `<span class="live-dot"></span>${esc(t("done.live"))}`;
    else $("#doneLive").textContent = t("done.reconnect");
  };
  function syncWatch() {
    const current = state.view === "done" ? state.current : null;
    // 裏のタブでは見守りの接続も閉じる（B-056）。戻ったときに、つないだ時点の状況がすぐ届く
    const want = document.hidden ? [] : window.orderWatch.watchTargets(state.history, Date.now(), current, seenReady);
    window.net.keepLive(watchers, "EventSource" in window ? want : [], (id) => {
      const src = new EventSource(`/api/orders/${id}/events`);
      src.addEventListener("status", (ev) => onStatus(JSON.parse(ev.data)));
      src.onopen = () => { if (viewingOrder(id)) setDoneLive(true); };
      src.onerror = () => { if (viewingOrder(id)) setDoneLive(false); };
      return src;
    });
    if (current && watchers.get(current.publicId)?.readyState === EventSource.OPEN) setDoneLive(true);
    renderWatch();
  }
  function onStatus(o) {
    const before = state.history.find((h) => h.publicId === o.publicId) || (state.current?.publicId === o.publicId ? state.current : null);
    const changed = !!before && before.status !== o.status;
    const viewing = viewingOrder(o.publicId);
    // 1品できたら読み上げでも知らせる（B-040）
    if (viewing && o.status === "cooking") {
      const prev = state.current.lines || [];
      const newly = o.lines.filter((l, i) => l.done && !prev[i]?.done);
      if (newly.length) announce(t("done.lineAnnounce", { names: newly.map(lineName).join(EN() ? ", " : "、") }));
    }
    if (state.current?.publicId === o.publicId) { state.current = o; if (viewing) renderOrder(); }
    state.history = state.history.map((h) => (h.publicId === o.publicId ? o : h));
    save();
    if (changed && o.status === "ready") {
      vibrate([100, 60, 100]);
      if (viewing) toast(t("done.readyToast"));
      // 別の画面にいるときは、すぐ消えるお知らせでなく下の帯に残し、読み上げでも知らせる
      else announce(t("watch.readyA11y", { no: pad(o.orderNo), msg: t(o.mode === "eatin" ? "done.readyEatin" : "done.readyTakeout") }));
    }
    if (viewing && o.status === "ready") markSeen(o.publicId);
    if (state.view === "history") renderHistory();
    syncWatch();
  }
  // 下の帯：いちばん大事な注文を1つ（できあがり＞いちばん新しい調理中・受付）。押すと注文状況の画面へ
  function renderWatch() {
    const btn = $("#orderWatch");
    const s = state.view === "menu" || state.view === "cart" ? window.orderWatch.watchSummary(state.history, Date.now(), seenReady) : null;
    const was = !btn.hidden;
    btn.hidden = !s;
    document.body.classList.toggle("has-watch", !!s);
    if (s) {
      const o = s.order;
      btn.dataset.watch = o.publicId;
      btn.className = `order-watch ${s.kind}`;
      $("#orderWatchIcon").textContent = s.kind === "ready" ? "🍽" : s.kind === "cooking" ? "🍳" : "🧾";
      $("#orderWatchTitle").textContent = t(`watch.${s.kind}`, { no: pad(o.orderNo) });
      const sub = s.kind === "ready" ? t(o.mode === "eatin" ? "done.readyEatin" : "done.readyTakeout")
        : s.done > 0 ? t("watch.progress", { done: s.done, all: s.all }) : t("watch.open");
      $("#orderWatchSub").textContent = sub + (s.others > 0 ? t("watch.others", { n: s.others }) : "");
      btn.setAttribute("aria-label", `${$("#orderWatchTitle").textContent}${EN() ? ". " : "。"}${$("#orderWatchSub").textContent}`);
    }
    if (was !== !btn.hidden) renderBottomBar();
  }

  function openOrder(order, push = true) {
    state.current = order;
    if (order?.status === "ready") markSeen(order.publicId);
    renderOrder();
    if (isFinished(order)) $("#doneLive").textContent = "";
    go("done", push);
  }

  // 注文時点の日本語名の代わりに、表示中の言語の名前を使う
  const lineName = (l) => nm(itemById[l.itemId]) || l.name;
  const lineOpts = (l) => (itemById[l.itemId] && D ? optionLabel(itemById[l.itemId], l.options) : l.optionLabel);

  function renderOrder() {
    const o = state.current;
    if (!o) return;
    const cancelled = o.status === "cancelled";
    $(".done").classList.toggle("cancelled", cancelled);
    // 取り消しのときは ✓ ではなく ✕ を出す（完了に見えないように。B-031）
    $("#doneIcon path").setAttribute("d", cancelled ? "M18 18l16 16M34 18L18 34" : "M15 27l7 7 15-16");
    $("#doneOrderNo").textContent = pad(o.orderNo);
    const msg = {
      received: ["done.thanks", "done.confirming"],
      cooking: ["done.cooking", "done.cookingMsg"],
      ready: ["done.ready", o.mode === "eatin" ? "done.readyEatin" : "done.readyTakeout"],
      served: ["done.served", null],
      cancelled: ["done.cancelled", "done.cancelledMsg"],
    }[o.status];
    $("#doneTitle").textContent = t(msg[0]);
    $("#doneMessage").textContent = msg[1] ? t(msg[1]) : "Buon appetito!";
    const idx = o.status === "served" ? 3 : STEP_ORDER.indexOf(o.status);
    $$("#doneProgress .step").forEach((s, i) => s.classList.toggle("active", !cancelled && i <= idx));
    $("#doneProgress").hidden = cancelled;
    if (isFinished(o)) $("#doneLive").textContent = "";

    const created = new Date(o.createdAt);
    const showEta = o.estimatedMinutes && (o.status === "received" || o.status === "cooking");
    $("#doneEta").hidden = !showEta;
    if (showEta) $("#doneEta").textContent = t("done.eta", { n: o.estimatedMinutes, time: hm(new Date(created.getTime() + o.estimatedMinutes * 60000)) });

    // 調理中は、キッチンで1品ずつ付けた「できた」をお客様にも見せる（B-040）
    const showDone = o.status === "received" || o.status === "cooking";
    const doneN = showDone ? o.lines.filter((l) => l.done).length : 0;
    if (doneN > 0) $("#doneMessage").textContent = t("done.linesProgress", { done: doneN, all: o.lines.length });

    renderCancel();
    $("#doneDetail").innerHTML = `
      <div class="line info"><span>${t(o.mode === "eatin" ? "d.eatin" : "d.takeout")}</span><span>${o.mode === "eatin" ? esc(t("d.table", { n: o.tableNo })) : esc(t("d.pickup", { t: o.pickupTime === "できあがり次第" && EN() ? "ASAP" : o.pickupTime }))}</span></div>
      <div class="line info"><span>${t("d.time")}</span><span>${hm(created)}</span></div>
      <div class="line info"><span>${t("d.bill")}</span><span>${t(cancelled ? "d.billCancelled" : o.settledAt ? "d.settled" : o.mode === "eatin" ? "d.billEatin" : "d.billTakeout")}</span></div>
      ${o.customerName ? `<div class="line info"><span>${t("d.name")}</span><span>${esc(t("d.honorific", { name: o.customerName }))}</span></div>` : ""}
      ${o.allergies?.length ? `<div class="line info allergy-line"><span>${esc(t("tell.label"))}</span><span>${esc(t("tell.done", { list: alList(o.allergies) }))}</span></div>` : ""}
      ${o.note ? `<div class="line info"><span>${t("d.note")}</span><span>${esc(o.note)}</span></div>` : ""}
      <hr style="border:0;border-top:1px dashed var(--line);margin:8px 0">
      ${o.lines.map((l, i) => { const op = lineOpts(l); const ok = showDone && l.done; return `<div class="line${ok ? " line-done" : ""}"><span>${l.emoji || ""} ${esc(lineName(l))} ×${l.qty}${ok ? ` <span class="done-badge">${esc(t("done.lineDone"))}</span>` : ""}${op ? `<br><small class="cart-opts">${esc(op)}</small>` : ""}${canAgain(l) ? `<br><button class="again-btn" type="button" data-again="${i}" aria-label="${esc(t("again.a11y", { name: lineName(l), n: l.qty }))}">${esc(t("again.btn"))}</button>` : ""}</span><span>${yen(l.unitPrice * l.qty)}</span></div>`; }).join("")}
      <div class="line" style="font-weight:800;font-size:16px;margin-top:6px"><span>${t("d.total")}</span><span${cancelled ? ' style="text-decoration:line-through;opacity:.6"' : ""}>${yen(o.total)}</span></div>`;
  }

  // ---------- 品目ごとの「もう一度」（B-014 段階2） ----------
  // 追加注文（「ビールをあと6本」など）を、メニューを探し直さずに1タップでカートへ。数と選択（サイズ・大盛り）も前と同じ
  const canAgain = (l) => { const item = itemById[l.itemId]; return !!item && !item.soldOut; };
  function againLine(i) {
    const l = state.current?.lines[i];
    if (!l || !canAgain(l)) return toast(t("reorder.skipped", { n: 1 }));
    addToCart(l.itemId, l.options, l.qty);
    save();
    renderAll();
    bumpBadge();
    toast(t("again.added", { name: lineName(l), n: l.qty })); // お知らせ欄は読み上げにも届く（role=status）
  }

  // ---------- お客様による取り消し（B-017） ----------
  // 調理が始まる前（受付済み）だけ出す。1回目のタップでは送らず、注文番号と金額を見せてもう一度確かめる
  const cancelState = { askingFor: null, sending: false };
  function renderCancel() {
    const o = state.current;
    const can = !!o && o.status === "received" && !o.settledAt;
    if (!can || cancelState.askingFor !== o.publicId) cancelState.askingFor = null;
    $("#doneCancel").hidden = !can;
    const asking = !!cancelState.askingFor;
    $("#doneCancelBtn").hidden = asking;
    $("#doneCancelConfirm").hidden = !asking;
    if (asking) $("#doneCancelAsk").textContent = t("cancel.ask", { no: pad(o.orderNo), total: yen(o.total) });
    $("#doneCancelYes").disabled = cancelState.sending;
    $("#doneCancelYes").textContent = t(cancelState.sending ? "cancel.sending" : "cancel.yes");
  }
  async function cancelOrder() {
    const o = state.current;
    if (!o || cancelState.sending) return;
    cancelState.sending = true;
    renderCancel();
    try {
      const updated = await api(`/api/orders/${encodeURIComponent(o.publicId)}/cancel`, { method: "POST" });
      state.history = state.history.map((h) => (h.publicId === updated.publicId ? updated : h));
      save();
      if (state.current?.publicId === updated.publicId) state.current = updated;
      cancelState.askingFor = null;
      vibrate(30);
      toast(t("cancel.done"));
    } catch (e) {
      cancelState.askingFor = null;
      toast(e.message);
      // 調理が始まっていた場合などは、最新の状態を取り直して表示する
      try { const latest = await api(`/api/orders/${encodeURIComponent(o.publicId)}`); if (state.current?.publicId === latest.publicId) state.current = latest; } catch { /* 表示はそのまま */ }
    } finally {
      cancelState.sending = false;
      renderOrder();
    }
  }

  // ---------- 履歴 ----------
  /** その日のテーブルごとの合計（この端末からの注文のうち、取り消し・会計済みを除く） */
  function tableTotals() {
    const today = state.history[0]?.businessDate;
    const byTable = new Map();
    for (const o of state.history) {
      if (o.mode !== "eatin" || o.businessDate !== today || o.status === "cancelled" || o.settledAt) continue;
      const s = byTable.get(o.tableNo) || { tableNo: o.tableNo, count: 0, total: 0 };
      s.count++; s.total += o.total;
      byTable.set(o.tableNo, s);
    }
    return [...byTable.values()];
  }
  function renderHistory() {
    $("#historyEmpty").hidden = state.history.length > 0;
    const sums = tableTotals().map((s) => `<div class="card history-sum" role="status">
        <div class="h-sum-title">${esc(t("hist.sum.title", { n: s.tableNo }))}</div>
        <div class="h-sum-row"><span>${esc(t("hist.sum.count", { n: s.count }))}</span><span class="price">${yen(s.total)}</span></div>
        <div class="h-sum-note">${esc(t("hist.sum.note"))}</div>
      </div>`).join("");
    $("#historyList").innerHTML = sums + state.history.map((o, idx) => {
      const d = new Date(o.createdAt);
      const date = `${d.getMonth() + 1}/${d.getDate()} ${hm(d)}`;
      const names = o.lines.map((l) => `${lineName(l)} ×${l.qty}`).join(EN() ? ", " : "、");
      return `<div class="card history-card" data-open="${idx}" role="button" tabindex="0" aria-label="${esc(t("hist.status"))} ${pad(o.orderNo)}">
        <div class="h-top"><span class="h-no">No. ${pad(o.orderNo)} <span class="status-pill ${o.status}">${esc(t(`status.${o.status}`))}</span></span><span class="h-date">${date}・${esc(t(o.mode === "eatin" ? "hist.eatin" : "hist.takeout"))}</span></div>
        <div class="h-items">${esc(names)}</div>
        <div class="h-bottom"><span class="price">${yen(o.total)}</span><button class="reorder-btn" data-reorder="${idx}">${esc(t("hist.reorder"))}</button></div>
      </div>`;
    }).join("");
  }
  async function refreshHistory() {
    const active = state.history.filter((o) => !isFinished(o)).slice(0, 10);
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
    toast(skipped ? t("reorder.skipped", { n: skipped }) : t("reorder.added"));
  }

  // ---------- スタッフ呼び出し ----------
  const currentTable = () => (state.mode === "eatin" ? qrTable() || $("#tableSelect").value || state.table || "" : "");
  // 呼んだことを画面を移っても分かるように、15分間は「呼び出し済み（N分前）」と出す
  const CALL_SHOW_MS = 15 * 60_000;
  function lastCall() {
    const c = store.get("ts_call", null);
    return c && String(c.table) === String(currentTable()) && Date.now() - c.at < CALL_SHOW_MS ? c : null;
  }
  const callWhen = (c) => {
    const min = Math.floor((Date.now() - c.at) / 60_000);
    return min < 1 ? t("call.justNow") : t("call.minAgo", { n: min });
  };
  function renderCallBtn() {
    // 店内飲食で、テーブルが分かっているときに表示（QRコードの ?table= か、選択済み）
    const btn = $("#callBtn");
    btn.hidden = !D || state.mode !== "eatin" || !currentTable();
    const c = D ? lastCall() : null;
    btn.classList.toggle("called", !!c);
    btn.querySelector("[aria-hidden]").textContent = c ? "📣" : "🙋";
    const label = c ? t("call.status", { when: callWhen(c) }) : t("nav.call");
    btn.querySelector(".call-label").textContent = label;
    // 「文字を大きく」のときは短い文字で出す（店名が切れないように。読み上げは aria-label の長い文）
    btn.querySelector(".call-short").textContent = t(c ? "call.shortDone" : "call.short");
    btn.setAttribute("aria-label", label);
  }
  function openCall() {
    const table = currentTable();
    $("#callTable").value = table;
    $("#callTableField").hidden = !!table && !!$("#callTable").value;
    const c = lastCall();
    $("#callPending").hidden = !c;
    if (c) $("#callPending").textContent = t("call.pendingNote", { when: callWhen(c) });
    // お子さま連れのテーブルだけ「お子さま用の食器・いす」を先頭に出す（B-045）
    const kids = hasKids();
    const reasons = window.allergyNote.sortReasons(window.party.callReasons(D.callReasons, kids), state.excludeAllergens);
    $("#callReasons").innerHTML = reasons.map((r) =>
      `<button class="call-reason" data-reason="${r.id}"><span aria-hidden="true">${esc(r.emoji)}</span>${esc(EN() ? r.en : r.name)}</button>`).join("");
    state.callOpen = true;
    showSheet("#callSheet");
  }
  async function sendCall(reason, btn) {
    const tableNo = Number($("#callTable").value);
    if (!tableNo) { toast(t("table.required")); $("#callTableField").hidden = false; $("#callTable").focus(); return; }
    btn.disabled = true;
    try {
      const res = await fetch("/api/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tableNo, reason }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw Object.assign(new Error(errorText(body, res.status)), { status: res.status });
      // 新しく呼んだときだけ時刻を残す（「すでに呼んでいます」のときは最初に呼んだ時刻のまま）
      if (res.status === 201 || !lastCall()) store.set("ts_call", { table: tableNo, at: Date.now() });
      closeSheet();
      if (reason === "allergy") clearMissed();
      vibrate(20);
      toast(t(res.status === 201 ? "call.sent" : "call.again"));
      renderCallBtn();
    } catch (e) {
      toast(e.status ? e.message : t("net.failed"));
      btn.disabled = false;
    }
  }

  // ---------- 文字サイズ・言語 ----------
  function renderTextBtn() {
    document.documentElement.dataset.text = state.largeText ? "large" : "normal";
    $("#textBtn").textContent = t(state.largeText ? "tools.textOn" : "tools.text");
    $("#textBtn").setAttribute("aria-pressed", String(state.largeText));
  }
  function setLang(next) {
    lang = next;
    store.set("ts_lang", lang);
    applyStatic();
    if (D) { setupShop(); renderTabs(); renderAllergenFilter(); }
    if (state.view === "done") renderOrder();
    go(state.view, false);
  }

  // ---------- 画面遷移 ----------
  const TITLES = { menu: ["", ""] };
  let keyboardUsed = false; // 読み込んでから一度でも、文字入力のキーボードを出したか（以後は1px 動かす。見た目の差はない）
  function go(view, push = true) {
    // 前の画面のお知らせ（「カートに追加しました」など）を次の画面に持ち越さない
    const changed = view !== state.view;
    if (changed) { clearTimeout(toastTimer); $("#toast").classList.remove("show"); }
    state.view = view;
    for (const v of ["menu", "cart", "done", "history"]) $(`#${v}View`).hidden = v !== view;
    const title = view === "menu" ? TITLES.menu[0] : t({ cart: "cart.title", done: "hist.status", history: "hist.title" }[view]);
    $("#headerTitle").textContent = title;
    $("#headerSub").textContent = view === "menu" ? TITLES.menu[1] : view === "cart" ? t(state.mode === "eatin" ? "mode.eatin" : "mode.takeout") : "";
    $("#headerSub").hidden = !$("#headerSub").textContent;
    $("#backBtn").hidden = view === "menu";
    $("#historyBtn").hidden = view !== "menu";
    if (push) trail.move(view);
    // iPhone の Safari は、キーボードを使ったあとの「0 へ」だけを画面に反映せず、上端が隠れたまま開く（B-057）。1px なら効く
    window.scrollTo(0, keyboardUsed ? 1 : 0);
    renderAll();
    // 画面が変わったら、読み上げの位置を新しい画面の見出しに移す（押したボタンが隠れて位置を見失わないように）。B-018
    if (changed) $("#headerTitle").focus({ preventScroll: true });
    renderMissed();
    syncWatch(); // 注文状況の画面を離れても、調理中の注文は見守り続ける（B-041）
    if (view === "history") refreshHistory();
    if (view === "menu" || view === "cart") refreshIfPending(); // 注文状況の画面にいる間に届いた変化（B-023）
  }

  function renderBottomBar() {
    const n = cartCount();
    const btn = $("#cartBarBtn");
    const inCart = state.view === "cart";
    // 注文状況でも、「もう一度」でカートに入れたらそのままカートへ進めるようにする（B-014 段階2）
    const hideCart = (state.view === "done" && n === 0) || state.view === "history" || (inCart && n === 0) || !D;
    btn.hidden = hideCart;
    // 注文の見守りの帯（B-041）があれば、カートが空でもバーごとは隠さない
    $("#bottomBar").hidden = hideCart && $("#orderWatch").hidden;
    $("#cartCount").textContent = n;
    $("#cartCount").hidden = inCart;
    $("#cartBarTotal").textContent = D ? yen(cartTotal()) : "";
    $("#cartBarTotal").hidden = inCart;
    btn.style.justifyContent = inCart ? "center" : "";
    const closed = inCart && D && !D.shop.ordering.open;
    btn.disabled = n === 0 || state.submitting || closed;
    $("#cartBarLabel").textContent = state.submitting ? t("bar.sending")
      : closed ? t("bar.closed")
      : inCart ? t("bar.review", { total: yen(cartTotal()) }) : t("bar.view");
    // 読み上げでは「2 カートを見る ¥2,000」でなく、個数と合計の意味が分かる文にする。B-018
    if (!inCart && !state.submitting && D) btn.setAttribute("aria-label", t("bar.viewA11y", { n, total: yen(cartTotal()) }));
    else btn.removeAttribute("aria-label");
  }

  function renderOrdering() {
    const o = D?.shop.ordering;
    // メニュー画面とカート画面の両方に出す（カートで「注文する」が押せない理由が分かるように）
    for (const box of [$("#orderingNotice"), $("#cartOrderingNotice")]) {
      box.hidden = !o || o.open;
      if (o && !o.open) box.textContent = `${o.reason === "paused" ? "⏸" : "🕘"} ${closedText(o.reason)}`;
    }
  }

  function renderAll() {
    renderOrdering();
    renderCallBtn();
    if (state.view === "menu") renderMenu();
    if (state.view === "cart") renderCart();
    if (state.view === "history") renderHistory();
    renderBottomBar();
  }

  // 読み上げだけに知らせる（画面の文字は変えない）。同じ文が続いても読まれるように一度空にする
  function announce(msg) {
    const el = $("#srStatus");
    el.textContent = "";
    setTimeout(() => { el.textContent = msg; }, 50);
  }
  // カートの数量を変えたあと：作り直したボタンにフォーカスを戻し（読み上げの位置を保つ）、新しい数を知らせる。B-018
  function afterQty(selector, msg) {
    const el = selector && $(`#cartList ${selector}`);
    if (el && !el.disabled) el.focus({ preventScroll: true });
    else $("#headerTitle").focus({ preventScroll: true });
    announce(msg);
  }

  let toastTimer;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    // 長い文は読み終わるまで表示する（最大7秒）
    toastTimer = setTimeout(() => el.classList.remove("show"), Math.min(7000, 2600 + String(msg).length * 60));
  }

  // ---------- イベント ----------
  function bind() {
    document.addEventListener("click", (e) => {
      const el = e.target.closest("[data-quick],[data-item],[data-cat],[data-go],[data-inc],[data-dec],[data-remove],[data-reorder],[data-again],[data-open],[data-mode],[data-reason],[data-aexclude],[data-aopen],[data-askstaff],[data-party]");
      if (!el) return;
      const d = el.dataset;
      if (d.party) partyAction(d.party);
      else if (d.aexclude) excludeAllergens(d.aexclude.split(","));
      else if (d.aopen) openAllergenPanel();
      else if (d.askstaff) { closeSheet(); openCall(); } // 用件の先頭に「アレルギーの相談」（B-044）
      else if (d.quick) quickAdd(d.quick);
      else if (d.item) openSheet(d.item);
      else if (d.cat) {
        document.getElementById("cat-" + d.cat)?.scrollIntoView({ behavior: "smooth", block: "start" });
        setActiveTab(d.cat);
      } else if (d.go) go(d.go);
      else if (d.inc) {
        const c = state.cart[+d.inc];
        c.qty = Math.min(99, c.qty + 1); save(); renderAll();
        afterQty(c.qty >= 99 ? `[data-dec="${d.inc}"]` : `[data-inc="${d.inc}"]`, t("qty.now", { name: nm(itemById[c.id]), n: c.qty }));
      } else if (d.dec) {
        const c = state.cart[+d.dec];
        const name = nm(itemById[c.id]);
        if (c.qty > 1) c.qty--; else state.cart.splice(+d.dec, 1);
        save(); renderAll();
        afterQty(c.qty > 0 && state.cart.includes(c) ? `[data-dec="${d.dec}"]` : null,
          state.cart.includes(c) ? t("qty.now", { name, n: c.qty }) : t("qty.removed", { name }));
      } else if (d.remove) { state.cart.splice(+d.remove, 1); save(); renderAll(); toast(t("cart.removed")); }
      else if (d.reorder) { e.stopPropagation(); reorder(+d.reorder); }
      else if (d.again) againLine(+d.again);
      else if (d.open) openOrder(state.history[+d.open]);
      else if (d.reason) sendCall(d.reason, el);
      else if (d.mode) {
        state.mode = d.mode;
        $$(".mode-btn").forEach((b) => { b.classList.toggle("active", b.dataset.mode === state.mode); b.setAttribute("aria-selected", String(b.dataset.mode === state.mode)); });
        save();
        renderCallBtn();
      }
    });
    document.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".history-card")) { e.preventDefault(); openOrder(state.history[+e.target.dataset.open]); }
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
    $("#qtyQuick").onclick = (e) => {
      const b = e.target.closest("[data-pick]");
      if (!b || !state.sheet) return;
      state.sheet.qty = +b.dataset.pick;
      updateSheet();
    };
    document.addEventListener("change", (e) => {
      const sel = e.target.closest?.("select[data-qty]");
      if (!sel) return;
      const idx = +sel.dataset.qty;
      const c = state.cart[idx];
      const n = Number(sel.value);
      if (!c || !Number.isInteger(n) || n < 1 || n > 99) return;
      c.qty = n; save(); renderAll();
      afterQty(`[data-qty="${idx}"]`, t("qty.now", { name: nm(itemById[c.id]), n }));
    });
    $("#addToCartBtn").onclick = addFromSheet;
    $("#sheetClose").onclick = closeSheet;
    $("#callClose").onclick = closeSheet;
    $("#sheetBackdrop").onclick = closeSheet;
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (state.sheet || state.callOpen || state.confirmOpen)) closeSheet(); });
    document.addEventListener("keydown", trapFocus);

    // シートを下にスワイプして閉じる
    for (const sheet of [$("#itemSheet"), $("#callSheet"), $("#confirmSheet")]) {
      let startY = null, dy = 0;
      sheet.addEventListener("touchstart", (e) => {
        if (sheet.querySelector(".sheet-body").scrollTop > 0 && !e.target.closest(".sheet-handle")) return;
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
    }

    $("#cartBarBtn").onclick = () => (state.view === "cart" ? openConfirm() : go("cart"));
    $("#confirmBack").onclick = closeSheet;
    $("#doneCancelBtn").onclick = () => { cancelState.askingFor = state.current?.publicId || null; renderCancel(); $("#doneCancelNo").focus(); };
    $("#doneCancelNo").onclick = () => { cancelState.askingFor = null; renderCancel(); $("#doneCancelBtn").focus(); };
    $("#doneCancelYes").onclick = cancelOrder;
    $("#confirmSend").onclick = () => { closeSheet(); placeOrder(); };
    $("#backBtn").onclick = () => (history.length > 1 && history.state?.view !== "menu" ? history.back() : go("menu"));
    $("#historyBtn").onclick = () => go("history");
    $("#orderWatch").onclick = () => {
      const o = state.history.find((h) => h.publicId === $("#orderWatch").dataset.watch);
      if (o) openOrder(o);
    };
    $("#callBtn").onclick = openCall;
    $("#allergyMissedOk").onclick = clearMissed;
    $("#tableSelect").addEventListener("change", () => { renderCallBtn(); if (D) renderAllergyCard(); });
    $("#allergyTell").addEventListener("change", (e) => store.set("ts_allergy_off", e.target.checked ? "" : window.allergyNote.offKey(state.excludeAllergens)));
    $("#searchInput").addEventListener("input", (e) => { state.query = e.target.value; renderMenu(); });
    // 改行（検索）キーでキーボードを閉じ、結果を見えるようにする。日本語の変換を確定する改行では閉じない（B-053）
    $("#searchInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) e.target.blur();
    });
    // 検索のキーボードが出ている間だけ下のバーを隠す。Android の「戻る」のように、入力欄を選んだまま閉じても戻す（B-053）
    const vv = window.visualViewport;
    const syncSearchKb = () => {
      const open = !!vv && window.innerHeight - vv.height * vv.scale > 150;
      if (open) keyboardUsed = true;
      document.body.classList.toggle("search-kb", open && document.activeElement === $("#searchInput"));
    };
    vv?.addEventListener("resize", syncSearchKb);
    $("#searchInput").addEventListener("focus", syncSearchKb);
    $("#searchInput").addEventListener("blur", syncSearchKb);
    $("#langBtn").onclick = () => setLang(EN() ? "ja" : "en");
    $("#textBtn").onclick = () => { state.largeText = !state.largeText; store.set("ts_large_text", state.largeText); renderTextBtn(); };

    window.addEventListener("popstate", (e) => {
      trail.pop(e.state, {
        view: state.view,
        isOpen: !!(state.sheet || state.callOpen || state.confirmOpen),
        close: closeSheet,
        go: (v) => { if (v === "done" && state.current) openOrder(state.current, false); else go(v === "done" ? "menu" : v, false); },
      });
    });
    // スリープ復帰時と1分ごとに、売り切れ・受付状況・混雑を最新化（変化があったときだけ再描画）
    const refresh = refreshMenu;
    document.addEventListener("visibilitychange", refresh);
    // 画面が隠れたら常時接続を閉じ、戻ったらつなぎ直す（つないだ時点の状況がすぐ届く）。B-041・B-056
    const syncLive = () => {
      syncMenuLive();
      if (!document.hidden) fetchSharedCart();
      syncWatch();
    };
    document.addEventListener("visibilitychange", syncLive);
    window.addEventListener("pageshow", (e) => { if (e.persisted) syncLive(); }); // 「戻る」で復元された画面
    syncMenuLive();
    // 受付停止中は15秒ごと（再開をすぐ反映）、通常は1分ごと
    let ticks = 0;
    setInterval(() => { ticks++; renderCallBtn(); if (ticks % 4 === 0) syncWatch(); if ((D && !D.shop.ordering.open) || ticks % 4 === 0) refresh(); }, 15_000);

    $("#allergenBtn").addEventListener("click", () => {
      const panel = $("#allergenPanel");
      panel.hidden = !panel.hidden;
      $("#allergenBtn").setAttribute("aria-expanded", String(!panel.hidden));
    });
    $("#allergenChips").addEventListener("click", (e) => {
      const b = e.target.closest("[data-allergen]");
      if (b) toggleAllergen(b.dataset.allergen);
    });

    const online = () => { $("#offlineNotice").hidden = navigator.onLine; };
    window.addEventListener("online", () => { online(); loadMenu({ quiet: true }); });
    window.addEventListener("offline", online);
    online();
  }

  // ---------- 初期化 ----------
  function init() {
    if (tableFromUrl()) { state.mode = "eatin"; save(); } // 卓上QRコード：?table=5
    $$(".mode-btn").forEach((b) => { b.classList.toggle("active", b.dataset.mode === state.mode); b.setAttribute("aria-selected", String(b.dataset.mode === state.mode)); });
    applyStatic();
    bind();
    // ヘッダーの実際の高さ（説明が2行・文字を大きく など）に、カテゴリーの列やメッセージの位置を合わせる
    const header = $(".app-header");
    const setHeaderH = () => document.documentElement.style.setProperty("--header-full", `${header.offsetHeight}px`);
    if ("ResizeObserver" in window) new ResizeObserver(setHeaderH).observe(header);
    setHeaderH();
    trail.start("menu");
    go("menu", false);
    loadMenu();
  }

  init();
})();
