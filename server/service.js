import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transaction } from "./db.js";
import { SHOP, SEASONS, ALLERGENS, CALL_REASONS } from "./seed.js";
import { EN } from "./content-en.js";

const PUBLIC_DIR = path.resolve(fileURLToPath(new URL("../public", import.meta.url)));

/**
 * APIのエラー。code はお客様の画面で言語ごとの文言に置き換えるための識別子、
 * details は文言に差し込む値（商品IDなど）。
 */
export class HttpError extends Error {
  constructor(status, message, code, details) {
    super(message);
    this.status = status;
    if (code) this.code = code;
    if (details) this.details = details;
  }
}

export const STATUSES = ["received", "cooking", "ready", "served", "cancelled"];
export const ACTIVE_STATUSES = ["received", "cooking", "ready"];
// キッチンが行える状態遷移（1つ戻すのは操作ミスの訂正用）
const TRANSITIONS = {
  received: ["cooking", "cancelled"],
  cooking: ["ready", "received", "cancelled"],
  ready: ["served", "cooking"],
  served: ["ready"],
  cancelled: [],
};
// このアプリには決済機能はありません。お会計はすべてレジで行います
const PAYMENT = "レジでお支払い";
const MAX_LINES = 50;
const MAX_QTY = 99;

const pad = (n) => String(n).padStart(2, "0");
export function businessDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const taxOf = (total, rate = SHOP.taxRate) => Math.floor((total * rate) / (100 + rate));

// ---------------- 季節 ----------------
export const SEASON_IDS = SEASONS.map((s) => s.id);
export const seasonForDate = (d = new Date()) => SEASONS.find((s) => s.months.includes(d.getMonth() + 1)).id;

export function getSeasonMode(db) {
  return db.prepare("SELECT value FROM settings WHERE key = 'season_mode'").get()?.value || "auto";
}
export function setSeasonMode(db, mode) {
  if (mode !== "auto" && !SEASON_IDS.includes(mode)) throw new HttpError(400, "季節の指定が不正です");
  db.prepare("INSERT INTO settings (key, value) VALUES ('season_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(mode);
  return getSeasonInfo(db);
}
/** 現在の季節（手動指定があればそちらを優先） */
export function getSeasonInfo(db, now = new Date()) {
  const mode = getSeasonMode(db);
  const id = mode === "auto" ? seasonForDate(now) : mode;
  const { months, ...season } = SEASONS.find((s) => s.id === id);
  return { ...season, mode, auto: seasonForDate(now) };
}
const inSeason = (seasons, seasonId) => seasons.length === 0 || seasons.includes(seasonId);

// ---------------- 注文の受付状況（営業時間・一時停止） ----------------
const minutesOf = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const nowMinutes = (d) => d.getHours() * 60 + d.getMinutes();
const getSetting = (db, key, fb = "") => db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? fb;
const putSetting = (db, key, value) =>
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);

/**
 * 今、注文を受け付けているか。
 * reason: "open" | "paused"（キッチンが一時停止中）| "before_open" | "after_last_order"
 * hoursEnforced=false の場合は営業時間を見ない（開発・デモ用）。
 */
export function getOrdering(db, now = new Date(), { hoursEnforced = true } = {}) {
  const paused = getSetting(db, "ordering", "open") === "paused";
  const t = nowMinutes(now);
  let reason = "open";
  if (paused) reason = "paused";
  else if (hoursEnforced && t < minutesOf(SHOP.openTime)) reason = "before_open";
  else if (hoursEnforced && t >= minutesOf(SHOP.lastOrder)) reason = "after_last_order";
  const message = {
    open: "",
    paused: getSetting(db, "pause_message") || "ただいま混み合っているため、ご注文を一時停止しています。しばらくお待ちください。",
    before_open: `ご注文は ${SHOP.openTime} から承ります。`,
    after_last_order: `本日のご注文は終了しました（ラストオーダー ${SHOP.lastOrder}）。`,
  }[reason];
  return {
    open: reason === "open", reason, message, paused,
    pauseMessage: getSetting(db, "pause_message"),
    openTime: SHOP.openTime, lastOrder: SHOP.lastOrder, closeTime: SHOP.closeTime, hoursEnforced,
  };
}

export function setOrdering(db, { paused, message } = {}, now, opts) {
  if (typeof paused !== "boolean") throw new HttpError(400, "paused は true/false で指定してください");
  putSetting(db, "ordering", paused ? "paused" : "open");
  if (message !== undefined) putSetting(db, "pause_message", cleanText(message, 100));
  return getOrdering(db, now, opts);
}

// ---------------- 画像 ----------------
/** 写真（AI生成または店舗撮影）があれば写真を、なければイラストを使う */
function imageFor(id) {
  const photo = path.join(PUBLIC_DIR, "images", "photos", `${id}.webp`);
  if (fs.existsSync(photo)) return { image: `/images/photos/${id}.webp`, imageKind: "photo" };
  const art = path.join(PUBLIC_DIR, "images", "dishes", `${id}.svg`);
  if (fs.existsSync(art)) return { image: `/images/dishes/${id}.svg`, imageKind: "illustration" };
  return { image: null, imageKind: null };
}

// ---------------- できあがり時間の目安 ----------------
const roundUp5 = (n) => Math.max(5, Math.ceil(n / 5) * 5);
/** 調理待ちの注文の数から、混雑による追加時間（分）を出す */
export function queueMinutes(db, date) {
  const { n } = db.prepare("SELECT COUNT(*) n FROM orders WHERE business_date = ? AND status IN ('received', 'cooking')").get(date);
  return Math.min(SHOP.maxQueueMinutes, Math.round(n * SHOP.minutesPerQueuedOrder));
}
/**
 * 料理の種類の一覧と混雑から、できあがりまでの目安（5分単位で切り上げ）。
 * ドリンクはホールで用意し厨房の列に並ばないので、ドリンクだけの注文には混雑の時間を足さない
 */
export function estimateMinutes(categories, queue) {
  const prep = Math.max(0, ...categories.map((c) => SHOP.prepMinutes[c] ?? 10));
  const drinksOnly = categories.length > 0 && categories.every((c) => c === "drink");
  return roundUp5(prep + (drinksOnly ? 0 : queue));
}

// ---------------- メニュー ----------------
/**
 * メニューを返す。お客様向けは現在の季節に提供する商品だけ、
 * キッチン向け（all: true）は全商品を返す。
 */
export function getMenu(db, { all = false, now = new Date(), hoursEnforced = true } = {}) {
  const season = getSeasonInfo(db, now);
  const categories = db.prepare("SELECT id, name FROM categories ORDER BY sort").all();
  const optionGroups = {};
  for (const g of db.prepare("SELECT * FROM option_groups").all()) {
    optionGroups[g.key] = { name: g.name, required: !!g.required, type: g.type, choices: JSON.parse(g.choices) };
  }
  const items = db.prepare("SELECT * FROM items ORDER BY sort").all().map((r) => ({
    id: r.id,
    cat: r.category_id,
    name: r.name,
    desc: r.description,
    price: r.price,
    emoji: r.emoji,
    color: r.color,
    kcal: r.kcal,
    tags: JSON.parse(r.tags),
    options: JSON.parse(r.options),
    recommended: !!r.recommended,
    soldOut: !!r.sold_out,
    seasons: JSON.parse(r.seasons),
    allergens: JSON.parse(r.allergens),
    mayContain: r.may_contain == null ? null : JSON.parse(r.may_contain), // null はお店が未確認（B-044）
    ...imageFor(r.id),
    en: EN.items[r.id] ? { name: EN.items[r.id][0], desc: EN.items[r.id][1] } : null,
  })).filter((i) => all || inSeason(i.seasons, season.id));
  for (const c of categories) c.en = EN.categories[c.id] ?? null;
  for (const [key, g] of Object.entries(optionGroups)) g.en = EN.optionGroups[key] ?? null;
  const seasons = SEASONS.map(({ months, ...s }) => ({ ...s, en: EN.seasons[s.id] }));
  const ordering = getOrdering(db, now, { hoursEnforced });
  const queue = queueMinutes(db, businessDate(now));
  return {
    shop: { ...SHOP, season: { ...season, en: EN.seasons[season.id] }, ordering, queueMinutes: queue, en: EN.shop },
    seasons, allergens: ALLERGENS, categories, optionGroups, items,
    callReasons: CALL_REASONS,
    i18n: { en: { allergens: EN.allergens, tags: EN.tags } },
  };
}

export function setSoldOut(db, itemId, soldOut) {
  const res = db.prepare("UPDATE items SET sold_out = ? WHERE id = ?").run(soldOut ? 1 : 0, itemId);
  if (res.changes === 0) throw new HttpError(404, "商品が見つかりません");
  return { id: itemId, soldOut: !!soldOut };
}

// ---------------- 注文 ----------------
const isPlainObject = (v) => v && typeof v === "object" && !Array.isArray(v);
const cleanText = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

/**
 * クライアントから受け取った注文内容を検証し、価格をサーバー側で再計算する。
 * クライアントが送ってきた価格は一切信用しない。
 */
export function priceOrder(db, input, now = new Date(), { hoursEnforced = true } = {}) {
  if (!isPlainObject(input)) throw new HttpError(400, "リクエスト形式が不正です");

  const ordering = getOrdering(db, now, { hoursEnforced });
  if (!ordering.open) throw new HttpError(409, ordering.message, "ordering_closed", {
    reason: ordering.reason,
    // 一時停止中は、キッチンが入力したお知らせ文もそのまま返す（クライアントの手元の情報は古いことがあるため）
    ...(ordering.reason === "paused" ? { message: ordering.message } : {}),
  });

  const mode = input.mode;
  if (mode !== "eatin" && mode !== "takeout") throw new HttpError(400, "受け取り方法が不正です");

  let tableNo = null;
  let pickupTime = null;
  let party = null;
  if (mode === "eatin") {
    tableNo = Number(input.tableNo);
    if (!Number.isInteger(tableNo) || tableNo < 1 || tableNo > SHOP.tables) {
      throw new HttpError(400, "テーブル番号を選択してください", "table_required");
    }
    party = parseParty(input.party);
  } else {
    pickupTime = cleanText(input.pickupTime, 20) || "できあがり次第";
    if (pickupTime !== "できあがり次第") {
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(pickupTime)) throw new HttpError(400, "受け取り時間が不正です", "pickup_time");
      const t = minutesOf(pickupTime);
      if (hoursEnforced && (t < nowMinutes(now) || t > minutesOf(SHOP.closeTime))) {
        throw new HttpError(400, `受け取り時間は現在から閉店（${SHOP.closeTime}）までの間で選んでください`, "pickup_time");
      }
    }
  }


  const allergies = parseAllergies(input.allergies);
  const lines = input.lines;
  if (!Array.isArray(lines) || lines.length === 0) throw new HttpError(400, "カートが空です", "cart_empty");
  if (lines.length > MAX_LINES) throw new HttpError(400, "一度に注文できる品数を超えています");

  const itemStmt = db.prepare("SELECT * FROM items WHERE id = ?");
  const groups = getMenu(db, { all: true, now }).optionGroups;
  const season = getSeasonInfo(db, now);

  const priced = lines.map((line) => {
    if (!isPlainObject(line)) throw new HttpError(400, "注文明細が不正です");
    const item = itemStmt.get(String(line.itemId));
    if (!item) throw new HttpError(400, "存在しない商品が含まれています");
    if (item.sold_out) throw new HttpError(409, `「${item.name}」は売り切れました`, "sold_out", { itemId: item.id });
    if (!inSeason(JSON.parse(item.seasons), season.id)) {
      throw new HttpError(409, `「${item.name}」は現在の季節（${season.name}）には提供していません`, "out_of_season", { itemId: item.id });
    }

    const qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new HttpError(400, "数量が不正です");

    const { normalized, optionPrice, labels } = normalizeOptions(item, line.options, groups);

    return {
      itemId: item.id,
      category: item.category_id,
      name: item.name,
      emoji: item.emoji,
      options: normalized,
      optionLabel: labels.join(" / "),
      allergyHits: allergyHits(item, normalized, groups, allergies),
      unitPrice: item.price + optionPrice,
      qty,
    };
  });

  const total = priced.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  const estimatedMinutes = estimateMinutes(priced.map((l) => l.category), queueMinutes(db, businessDate(now)));
  return {
    estimatedMinutes,
    mode,
    tableNo,
    pickupTime,
    party,
    allergies,
    customerName: cleanText(input.customerName, 20),
    note: cleanText(input.note, 200),
    payment: PAYMENT,
    lines: priced,
    total,
    tax: taxOf(total),
  };
}

/**
 * 料理のオプションの選択を検証し、選択肢の番号を並べ直す（注文とテーブルのカートで共通）。
 * requireRequired=false のときは、必須の選択がなくても受け付ける（カートから減らすとき）
 */
function normalizeOptions(item, rawOpts, groups, { requireRequired = true } = {}) {
  const allowed = JSON.parse(item.options);
  const opts = isPlainObject(rawOpts) ? rawOpts : {};
  for (const key of Object.keys(opts)) {
    if (!allowed.includes(key)) throw new HttpError(400, `「${item.name}」に指定できないオプションです`);
  }

  let optionPrice = 0;
  const labels = [];
  const normalized = {};
  for (const key of allowed) {
    const g = groups[key];
    const raw = opts[key] ?? [];
    if (!Array.isArray(raw)) throw new HttpError(400, "オプション形式が不正です");
    const picks = [...new Set(raw.map(Number))].sort((a, b) => a - b);
    if (picks.some((i) => !Number.isInteger(i) || i < 0 || i >= g.choices.length)) {
      throw new HttpError(400, "オプションの選択肢が不正です");
    }
    if (g.type === "single" && picks.length > 1) throw new HttpError(400, `${g.name}は1つだけ選択できます`);
    if (requireRequired && g.required && picks.length === 0) throw new HttpError(400, `「${item.name}」の${g.name}を選択してください`, "option_required", { itemId: item.id });
    normalized[key] = picks;
    for (const i of picks) {
      optionPrice += g.choices[i].price;
      labels.push(g.choices[i].name);
    }
  }
  return { normalized, optionPrice, labels };
}

/** お客様がキッチンに伝えるアレルギー（B-044）。特定原材料の名前だけを受け付け、表示の順に並べる */
function parseAllergies(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > ALLERGENS.length || !raw.every((a) => ALLERGENS.includes(a))) {
    throw new HttpError(400, "アレルギーの指定が不正です", "allergies_invalid");
  }
  return ALLERGENS.filter((a) => raw.includes(a));
}
/**
 * 注文した料理（＋オプション）と、伝えたアレルギーの重なり。
 * unknown は、使っていない食材について「含む可能性」をお店が未確認（may_contain が NULL）。どれもなければ null
 */
function allergyHits(item, options, groups, allergies) {
  if (!allergies.length) return null;
  const used = new Set(JSON.parse(item.allergens));
  for (const [g, picks] of Object.entries(options)) for (const i of picks) for (const a of groups[g].choices[i].allergens || []) used.add(a);
  const possible = item.may_contain == null ? [] : JSON.parse(item.may_contain);
  const contains = allergies.filter((a) => used.has(a));
  const may = allergies.filter((a) => !used.has(a) && possible.includes(a));
  const unknown = item.may_contain == null && contains.length < allergies.length;
  return contains.length || may.length || unknown ? { contains, may, unknown } : null;
}

export const PARTY_MAX = 20;
/**
 * 店内飲食の人数（B-045）。選ばなかったとき（undefined・null）は null。
 * 大人 1〜20・お子さま 0〜20 の整数だけを受け付ける
 */
function parseParty(raw) {
  if (raw === undefined || raw === null) return null;
  if (!isPlainObject(raw)) throw new HttpError(400, "人数が不正です", "party_invalid");
  const adults = raw.adults;
  const children = raw.children ?? 0;
  const ok = (n, min) => Number.isInteger(n) && n >= min && n <= PARTY_MAX;
  if (!ok(adults, 1) || !ok(children, 0)) throw new HttpError(400, "人数が不正です", "party_invalid");
  return { adults, children };
}

/**
 * 注文を作成する。同じ requestId で再送された場合は、新しく作らず最初の注文を返す
 * （電波が不安定なときの再送や連打で二重注文にならないように）。
 * 戻り値: { order, created }
 */
export function createOrder(db, input, now = new Date(), opts = {}) {
  const requestId = typeof input?.requestId === "string" && /^[\w-]{8,64}$/.test(input.requestId) ? input.requestId : null;
  if (requestId) {
    const existing = db.prepare("SELECT id FROM orders WHERE request_id = ?").get(requestId);
    if (existing) return { order: getOrderById(db, existing.id), created: false };
  }
  const o = priceOrder(db, input, now, opts);
  const date = businessDate(now);
  const ts = now.toISOString();
  const publicId = crypto.randomUUID();

  const id = transaction(db, () => {
    const { next } = db.prepare(
      "SELECT COALESCE(MAX(order_no), 0) + 1 AS next FROM orders WHERE business_date = ?",
    ).get(date);
    const res = db.prepare(`INSERT INTO orders
      (public_id, request_id, order_no, business_date, mode, table_no, pickup_time, party_adults, party_children, allergies, customer_name, note, payment, status, total, tax, estimated_minutes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?, ?)`).run(
      publicId, requestId, next, date, o.mode, o.tableNo, o.pickupTime, o.party?.adults ?? null, o.party?.children ?? null,
      JSON.stringify(o.allergies),
      o.customerName, o.note, o.payment, o.total, o.tax, o.estimatedMinutes, ts, ts,
    );
    const orderId = Number(res.lastInsertRowid);
    const lineStmt = db.prepare(`INSERT INTO order_lines
      (order_id, item_id, name, emoji, options, option_label, unit_price, qty, allergy_hits) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const l of o.lines) {
      lineStmt.run(orderId, l.itemId, l.name, l.emoji, JSON.stringify(l.options), l.optionLabel, l.unitPrice, l.qty,
        l.allergyHits ? JSON.stringify(l.allergyHits) : null);
    }
    // テーブルのカートから注文する（B-043）：注文する数がカートに残っていなければ断る（注文ごと取り消す）。
    // 同じテーブルのほかのスマホが先に同じ料理を注文した・減らしたときに、二重に注文されないように
    if (input.sharedCart === true && o.mode === "eatin") {
      applyTableCart(db, o.tableNo, o.lines.map((l) => ({ itemId: l.itemId, options: l.options, delta: -l.qty })), now, { fromOrder: true, device: deviceId(input.device) });
    }
    return orderId;
  });
  return { order: getOrderById(db, id), created: true, sharedCart: input.sharedCart === true && o.mode === "eatin" };
}

function hydrate(db, row) {
  if (!row) return null;
  const lines = db.prepare("SELECT * FROM order_lines WHERE order_id = ? ORDER BY id").all(row.id).map((l) => ({
    id: l.id,
    itemId: l.item_id,
    name: l.name,
    emoji: l.emoji,
    options: JSON.parse(l.options),
    optionLabel: l.option_label,
    unitPrice: l.unit_price,
    qty: l.qty,
    doneAt: l.done_at ?? null,
    allergyHits: l.allergy_hits ? JSON.parse(l.allergy_hits) : null,
  }));
  return {
    id: row.id,
    publicId: row.public_id,
    orderNo: row.order_no,
    businessDate: row.business_date,
    mode: row.mode,
    tableNo: row.table_no,
    pickupTime: row.pickup_time,
    party: row.party_adults == null ? null : { adults: row.party_adults, children: row.party_children ?? 0 },
    allergies: JSON.parse(row.allergies),
    customerName: row.customer_name,
    note: row.note,
    payment: row.payment,
    status: row.status,
    total: row.total,
    tax: row.tax,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    settledAt: row.settled_at,
    estimatedMinutes: row.estimated_minutes,
    lines,
  };
}

export const getOrderById = (db, id) => hydrate(db, db.prepare("SELECT * FROM orders WHERE id = ?").get(id));
export const getOrderByPublicId = (db, pid) =>
  hydrate(db, db.prepare("SELECT * FROM orders WHERE public_id = ?").get(String(pid)));

/** お客様に返す情報（内部IDは含めない） */
export function toCustomerView(order) {
  const { id, lines, ...rest } = order;
  // 品目の内部IDと、できあがりの時刻は返さない。品目ごとに「できたか」だけを返す（B-040）
  return { ...rest, lines: lines.map(({ id: _lineId, doneAt, ...l }) => ({ ...l, done: !!doneAt })) };
}

export function listOrders(db, { date = businessDate(), scope = "active" } = {}) {
  const sql = scope === "active"
    ? `SELECT * FROM orders WHERE business_date = ? AND status IN (${ACTIVE_STATUSES.map(() => "?").join(",")}) ORDER BY id`
    : "SELECT * FROM orders WHERE business_date = ? ORDER BY id DESC";
  const params = scope === "active" ? [date, ...ACTIVE_STATUSES] : [date];
  return db.prepare(sql).all(...params).map((r) => hydrate(db, r));
}

export function updateStatus(db, id, status, now = new Date()) {
  if (!STATUSES.includes(status)) throw new HttpError(400, "ステータスが不正です");
  const order = getOrderById(db, id);
  if (!order) throw new HttpError(404, "注文が見つかりません");
  if (order.status === status) return order;
  if (!TRANSITIONS[order.status].includes(status)) {
    throw new HttpError(409, `「${order.status}」から「${status}」へは変更できません`);
  }
  if (status === "cancelled" && order.settledAt) {
    throw new HttpError(409, "会計済みの注文は取り消せません。先にレジで返金のうえ、会計を取り消してください");
  }
  transaction(db, () => {
    db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(status, now.toISOString(), id);
    // 品目ごとのできあがり（B-009）を注文の状態とそろえる：まとめて「できあがり」なら全品目できた、
    // 「戻す」でできあがりから調理中に戻したら、品目の印も外す（もう一度1品ずつ付けられるように）
    if (status === "ready") db.prepare("UPDATE order_lines SET done_at = ? WHERE order_id = ? AND done_at IS NULL").run(now.toISOString(), id);
    if (order.status === "ready" && status === "cooking") db.prepare("UPDATE order_lines SET done_at = NULL WHERE order_id = ?").run(id);
  });
  return getOrderById(db, id);
}

/**
 * キッチンが品目ごとに「できた」を付ける・外す（B-009 段階2）。
 * - 新規受付の注文で1品でも「できた」にしたら、注文を調理中にする（調理開始を押し忘れても数が合う）
 * - 全部の品目が「できた」になったら、注文をできあがりにする（お客様の画面にも届く）
 * - できあがりの注文で1品を戻したら、調理中に戻す
 * 提供済み・取り消しの注文は変えられない。
 */
export function setLineDone(db, orderId, lineId, done, now = new Date()) {
  if (typeof done !== "boolean") throw new HttpError(400, "done は true/false で指定してください", "invalid_done");
  const order = getOrderById(db, orderId);
  if (!order) throw new HttpError(404, "注文が見つかりません", "order_not_found");
  const line = order.lines.find((l) => l.id === lineId);
  if (!line) throw new HttpError(404, "品目が見つかりません", "line_not_found");
  if (!ACTIVE_STATUSES.includes(order.status)) {
    throw new HttpError(409, "提供済み・取り消しの注文は変更できません", "order_not_active");
  }
  const at = now.toISOString();
  return transaction(db, () => {
    db.prepare("UPDATE order_lines SET done_at = ? WHERE id = ? AND order_id = ?").run(done ? at : null, lineId, orderId);
    const remaining = db.prepare("SELECT COUNT(*) n FROM order_lines WHERE order_id = ? AND done_at IS NULL").get(orderId).n;
    let status = order.status;
    if (done && remaining === 0) status = "ready";
    else if (done && status === "received") status = "cooking";
    else if (!done && status === "ready") status = "cooking";
    db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(status, at, orderId);
    return getOrderById(db, orderId);
  });
}

/**
 * お客様による取り消し（B-017）。調理が始まる前（受付済み）だけ取り消せる。
 * 注文の publicId（推測できない UUID）を持っている人＝注文した端末だけが呼べる。
 * すでに取り消し済みなら、そのまま返す（通信が切れて再送したときも同じ結果にする）。
 */
export function cancelByCustomer(db, publicId, now = new Date()) {
  const order = getOrderByPublicId(db, publicId);
  if (!order) throw new HttpError(404, "注文が見つかりません", "order_not_found");
  if (order.status === "cancelled") return { order, changed: false };
  if (order.status !== "received" || order.settledAt) {
    throw new HttpError(409, "調理が始まったため、この注文は取り消せません。スタッフにお声がけください", "order_not_cancellable");
  }
  db.prepare("UPDATE orders SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'received'").run(now.toISOString(), order.id);
  return { order: getOrderById(db, order.id), changed: true };
}

export function summary(db, date = businessDate()) {
  const row = db.prepare(`SELECT
      COUNT(*) AS orders,
      COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total END), 0) AS sales,
      COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled,
      COALESCE(SUM(CASE WHEN status != 'cancelled' AND settled_at IS NOT NULL THEN total END), 0) AS settledSales,
      COALESCE(SUM(CASE WHEN status != 'cancelled' AND settled_at IS NULL THEN total END), 0) AS unsettledSales,
      COALESCE(SUM(CASE WHEN status != 'cancelled' AND settled_at IS NULL THEN 1 ELSE 0 END), 0) AS unsettled
    FROM orders WHERE business_date = ?`).get(date);
  const top = db.prepare(`SELECT l.name, SUM(l.qty) AS qty
    FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE o.business_date = ? AND o.status != 'cancelled'
    GROUP BY l.item_id ORDER BY qty DESC, l.name LIMIT 5`).all(date);
  return {
    date, orders: row.orders, sales: row.sales, cancelled: row.cancelled,
    settledSales: row.settledSales, unsettledSales: row.unsettledSales, unsettled: row.unsettled, topItems: top,
  };
}

// ---------------- レジでのお会計 ----------------
/**
 * 未会計の注文を、店内飲食はテーブルごと、テイクアウトは注文ごとにまとめて返す。
 */
export function listBills(db, date = businessDate()) {
  const rows = db.prepare(`SELECT * FROM orders
    WHERE business_date = ? AND status != 'cancelled' AND settled_at IS NULL ORDER BY id`).all(date);
  const bills = new Map();
  for (const r of rows) {
    const o = hydrate(db, r);
    const key = o.mode === "eatin" ? `table-${o.tableNo}` : `takeout-${o.id}`;
    if (!bills.has(key)) {
      bills.set(key, {
        key, mode: o.mode, tableNo: o.tableNo, pickupTime: o.pickupTime,
        customerName: o.customerName, orders: [], total: 0, tax: 0, firstAt: o.createdAt, allServed: true,
      });
    }
    const b = bills.get(key);
    b.orders.push(o);
    b.total += o.total;
    if (o.status !== "served") b.allServed = false;
    if (!b.customerName && o.customerName) b.customerName = o.customerName;
  }
  return [...bills.values()].map((b) => ({ ...b, tax: taxOf(b.total), orderIds: b.orders.map((o) => o.id) }))
    .sort((a, b) => (a.mode === b.mode ? (a.tableNo ?? 0) - (b.tableNo ?? 0) || a.firstAt.localeCompare(b.firstAt) : a.mode === "eatin" ? -1 : 1));
}

/** 指定した注文をまとめて会計済みにする（取り消すときは settled=false） */
export function settleOrders(db, orderIds, settled = true, now = new Date()) {
  if (!Array.isArray(orderIds) || orderIds.length === 0 || orderIds.length > 200 || !orderIds.every(Number.isInteger)) {
    throw new HttpError(400, "orderIds は注文IDの配列で指定してください");
  }
  return transaction(db, () => {
    const get = db.prepare("SELECT id, status, settled_at FROM orders WHERE id = ?");
    for (const id of orderIds) {
      const o = get.get(id);
      if (!o) throw new HttpError(404, `注文 ${id} が見つかりません`);
      if (o.status === "cancelled") throw new HttpError(409, "取り消し済みの注文は会計できません");
    }
    const ts = now.toISOString();
    const upd = db.prepare("UPDATE orders SET settled_at = ?, updated_at = ? WHERE id = ?");
    for (const id of orderIds) upd.run(settled ? ts : null, ts, id);
    return orderIds.map((id) => getOrderById(db, id));
  });
}

// ---------------- テーブルのカート（B-043） ----------------
// 同じテーブルの QR を読んだスマホ数台で、1つのカートを作る。品目は「料理＋オプションの選択」ごとに1行。
// 変更は「数をいくつ増やす・減らすか」で受け取るので、2台が同時に足しても片方が消えない。
// 金額はここでは決めない（注文のときに priceOrder がサーバーの値で計算する）。
export const TABLE_CART_IDLE_MS = 90 * 60_000; // 最後の変更から90分たったカートは、次のお客様のために空にする

/** 1〜テーブル数の整数ならその番号、でなければ null */
export function tableNoOf(v) {
  const n = typeof v === "string" && /^\d{1,3}$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= 1 && n <= SHOP.tables ? n : null;
}
function requireTable(v) {
  const n = tableNoOf(v);
  if (!n) throw new HttpError(400, "テーブル番号を選択してください", "table_required");
  return n;
}
/** 端末ID（16進数8〜64文字）ならその値、でなければ空（だれが入れたか分からない扱い） */
export const deviceId = (v) => (typeof v === "string" && /^[0-9a-f]{8,64}$/.test(v) ? v : "");
/** カートの行の比べ方をそろえる：選んだ番号がないグループは省き、グループ名の順に並べる */
function cartOptionsKey(normalized) {
  return JSON.stringify(Object.fromEntries(Object.keys(normalized).sort().filter((k) => normalized[k].length).map((k) => [k, normalized[k]])));
}
function expireTableCart(db, n, now) {
  const last = db.prepare("SELECT MAX(updated_at) AS t FROM table_cart_lines WHERE table_no = ?").get(n)?.t;
  if (last && now.getTime() - new Date(last).getTime() > TABLE_CART_IDLE_MS) {
    db.prepare("DELETE FROM table_cart_lines WHERE table_no = ?").run(n);
  }
}
/**
 * device（読んだスマホ）があれば、各行に mine（そのスマホが入れた数）と others（ほかのスマホが入れた数）を付ける（B-072）。
 * ほかのスマホの端末IDや台数は返さない。mine + others が qty より少なければ、残りは入れたスマホが分からない分
 */
function readTableCart(db, n, device = "") {
  const rows = db.prepare("SELECT item_id, options, qty, owners FROM table_cart_lines WHERE table_no = ? ORDER BY id").all(n);
  return {
    tableNo: n,
    lines: rows.map((r) => {
      const line = { itemId: r.item_id, options: JSON.parse(r.options), qty: r.qty };
      if (!device) return line;
      let mine = 0, others = 0;
      for (const [id, q] of Object.entries(JSON.parse(r.owners))) id === device ? (mine += q) : (others += q);
      return { ...line, mine, others };
    }),
  };
}
/**
 * 行の数が from → to に変わったあとの「どのスマホがいくつ入れたか」。
 * 増えた分は変えたスマホのもの。減った分は、変えたスマホの分 → 分からない分 → ほかのスマホの分（多い順）から引く
 * （同じ引き方を、送る前の表示のために public/table-cart.js の split でも行う）
 */
export function nextOwners(owners, from, to, device) {
  const m = new Map(Object.entries(owners));
  if (to > from) {
    if (device) m.set(device, (m.get(device) || 0) + to - from);
  } else {
    let left = from - to;
    const take = (id) => {
      const q = Math.min(left, m.get(id) || 0);
      if (!q) return;
      left -= q;
      if (m.get(id) === q) m.delete(id); else m.set(id, m.get(id) - q);
    };
    const unknown = from - [...m.values()].reduce((s, q) => s + q, 0);
    if (device) take(device);
    left -= Math.min(left, unknown);
    for (const [id] of [...m].sort((a, b) => b[1] - a[1])) take(id);
  }
  return Object.fromEntries(m);
}

export function getTableCart(db, tableNo, now = new Date(), device = "") {
  const n = requireTable(tableNo);
  expireTableCart(db, n, now);
  return readTableCart(db, n, device);
}

/**
 * テーブルのカートを変える。changes: [{ itemId, options, delta }]（delta は増やす数。マイナスで減らす）。
 * 0 以下になった行は消す。増やすときは売り切れ・季節外・必須の選択を確かめる（注文から差し引くときは確かめない）
 */
export function changeTableCart(db, tableNo, changes, now = new Date(), device = "") {
  return transaction(db, () => applyTableCart(db, tableNo, changes, now, { device }));
}
/** カートの変更の形を確かめる（回数制限で数える前に、壊れた要求を断るため） */
export function checkTableCartRequest(tableNo, changes) {
  const n = requireTable(tableNo);
  if (!Array.isArray(changes) || changes.length === 0 || changes.length > MAX_LINES) {
    throw new HttpError(400, "カートの変更が不正です", "cart_invalid");
  }
  return n;
}
/**
 * changeTableCart の中身（トランザクションの中で呼ぶ）。fromOrder のときは注文から差し引く：
 * 注文する数がカートに残っていなければ 409 cart_changed（ほかのスマホが先に注文した・減らした）
 */
function applyTableCart(db, tableNo, changes, now, { fromOrder = false, device = "" } = {}) {
  const n = checkTableCartRequest(tableNo, changes);
  const itemStmt = db.prepare("SELECT * FROM items WHERE id = ?");
  const groups = getMenu(db, { all: true, now }).optionGroups;
  const season = getSeasonInfo(db, now);
  const ts = now.toISOString();
  expireTableCart(db, n, now);
  const find = db.prepare("SELECT id, qty, owners FROM table_cart_lines WHERE table_no = ? AND item_id = ? AND options = ?");
  for (const c of changes) {
    if (!isPlainObject(c)) throw new HttpError(400, "カートの変更が不正です", "cart_invalid");
    const delta = c.delta;
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_QTY) throw new HttpError(400, "数量が不正です", "cart_invalid");
    const item = itemStmt.get(String(c.itemId));
    if (!item) {
      if (delta < 0) continue; // メニューから消えた料理を減らす：もう行がないので何もしない
      throw new HttpError(400, "存在しない商品が含まれています", "cart_invalid");
    }
    if (delta > 0 && !fromOrder) {
      if (item.sold_out) throw new HttpError(409, `「${item.name}」は売り切れました`, "sold_out", { itemId: item.id });
      if (!inSeason(JSON.parse(item.seasons), season.id)) {
        throw new HttpError(409, `「${item.name}」は現在の季節（${season.name}）には提供していません`, "out_of_season", { itemId: item.id });
      }
    }
    const { normalized } = normalizeOptions(item, c.options, groups, { requireRequired: delta > 0 && !fromOrder });
    const key = cartOptionsKey(normalized);
    const row = find.get(n, item.id, key);
    if (fromOrder && (row?.qty ?? 0) < -delta) {
      throw new HttpError(409, "同じテーブルのほかのスマホで、カートが変わりました。内容を確かめてから、もう一度お送りください", "cart_changed");
    }
    const qty = Math.min(MAX_QTY, (row?.qty ?? 0) + delta);
    const owners = JSON.stringify(nextOwners(row ? JSON.parse(row.owners) : {}, row?.qty ?? 0, Math.max(0, qty), device));
    if (row && qty <= 0) db.prepare("DELETE FROM table_cart_lines WHERE id = ?").run(row.id);
    else if (row) db.prepare("UPDATE table_cart_lines SET qty = ?, owners = ?, updated_at = ? WHERE id = ?").run(qty, owners, ts, row.id);
    else if (qty > 0) {
      const { count } = db.prepare("SELECT COUNT(*) AS count FROM table_cart_lines WHERE table_no = ?").get(n);
      if (count >= MAX_LINES) throw new HttpError(400, "一度に注文できる品数を超えています", "cart_full");
      db.prepare("INSERT INTO table_cart_lines (table_no, item_id, options, qty, owners, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(n, item.id, key, qty, owners, ts, ts);
    }
  }
  return readTableCart(db, n, device);
}

/** テーブルのカートを空にする（レジで会計が済んだとき。次のお客様に前の料理が残らないように） */
export function clearTableCart(db, tableNo) {
  const n = requireTable(tableNo);
  return db.prepare("DELETE FROM table_cart_lines WHERE table_no = ?").run(n).changes > 0;
}

// ---------------- スタッフのログインセッション ----------------
const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");
export function createSession(db, ttlMs, now = new Date()) {
  const token = crypto.randomBytes(32).toString("base64url");
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(now.toISOString());
  db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)").run(sha256(token), new Date(now.getTime() + ttlMs).toISOString());
  return token;
}
export function checkSession(db, token, now = new Date()) {
  if (!token || token.length > 100) return false;
  const row = db.prepare("SELECT expires_at FROM sessions WHERE token_hash = ?").get(sha256(token));
  return !!row && row.expires_at > now.toISOString();
}
export function deleteSession(db, token) {
  if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
}

// ---------------- スタッフ呼び出し ----------------
const MAX_OPEN_CALLS_PER_TABLE = 3;
const callView = (r) => {
  const reason = CALL_REASONS.find((x) => x.id === r.reason);
  return { id: r.id, tableNo: r.table_no, reason: r.reason, reasonName: reason?.name ?? r.reason, emoji: reason?.emoji ?? "🙋", createdAt: r.created_at, handledAt: r.handled_at };
};

/** お客様がスタッフを呼ぶ。同じテーブル・同じ用件の未対応の呼び出しがあれば、新しく作らずそれを返す */
export function createCall(db, input, now = new Date()) {
  const tableNo = Number(input?.tableNo);
  if (!Number.isInteger(tableNo) || tableNo < 1 || tableNo > SHOP.tables) {
    throw new HttpError(400, "テーブル番号を選択してください", "table_required");
  }
  if (!CALL_REASONS.some((x) => x.id === input?.reason)) throw new HttpError(400, "用件が不正です", "bad_reason");
  const open = db.prepare("SELECT * FROM calls WHERE table_no = ? AND handled_at IS NULL ORDER BY id").all(tableNo);
  const same = open.find((c) => c.reason === input.reason);
  if (same) return { call: callView(same), created: false };
  if (open.length >= MAX_OPEN_CALLS_PER_TABLE) {
    throw new HttpError(429, "スタッフがまもなく伺います。少々お待ちください", "call_pending");
  }
  const res = db.prepare("INSERT INTO calls (table_no, reason, created_at) VALUES (?, ?, ?)").run(tableNo, input.reason, now.toISOString());
  return { call: callView(db.prepare("SELECT * FROM calls WHERE id = ?").get(Number(res.lastInsertRowid))), created: true };
}

/** 未対応の呼び出し（古い順）。前日以前の取り残しは含めない */
export function listOpenCalls(db, now = new Date()) {
  const since = new Date(now.getTime() - 12 * 3600 * 1000).toISOString();
  return db.prepare("SELECT * FROM calls WHERE handled_at IS NULL AND created_at >= ? ORDER BY id").all(since).map(callView);
}

export function handleCall(db, id, now = new Date()) {
  const row = db.prepare("SELECT * FROM calls WHERE id = ?").get(id);
  if (!row) throw new HttpError(404, "呼び出しが見つかりません");
  if (!row.handled_at) db.prepare("UPDATE calls SET handled_at = ? WHERE id = ?").run(now.toISOString(), id);
  return callView(db.prepare("SELECT * FROM calls WHERE id = ?").get(id));
}
