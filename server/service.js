import crypto from "node:crypto";
import { transaction } from "./db.js";
import { SHOP, SEASONS } from "./seed.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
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

// ---------------- メニュー ----------------
/**
 * メニューを返す。お客様向けは現在の季節に提供する商品だけ、
 * キッチン向け（all: true）は全商品を返す。
 */
export function getMenu(db, { all = false, now = new Date() } = {}) {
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
  })).filter((i) => all || inSeason(i.seasons, season.id));
  const seasons = SEASONS.map(({ months, ...s }) => s);
  return { shop: { ...SHOP, season }, seasons, categories, optionGroups, items };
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
export function priceOrder(db, input) {
  if (!isPlainObject(input)) throw new HttpError(400, "リクエスト形式が不正です");

  const mode = input.mode;
  if (mode !== "eatin" && mode !== "takeout") throw new HttpError(400, "受け取り方法が不正です");

  let tableNo = null;
  let pickupTime = null;
  if (mode === "eatin") {
    tableNo = Number(input.tableNo);
    if (!Number.isInteger(tableNo) || tableNo < 1 || tableNo > SHOP.tables) {
      throw new HttpError(400, "テーブル番号を選択してください");
    }
  } else {
    pickupTime = cleanText(input.pickupTime, 20) || "できあがり次第";
    if (pickupTime !== "できあがり次第" && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(pickupTime)) {
      throw new HttpError(400, "受け取り時間が不正です");
    }
  }


  const lines = input.lines;
  if (!Array.isArray(lines) || lines.length === 0) throw new HttpError(400, "カートが空です");
  if (lines.length > MAX_LINES) throw new HttpError(400, "一度に注文できる品数を超えています");

  const itemStmt = db.prepare("SELECT * FROM items WHERE id = ?");
  const groups = getMenu(db, { all: true }).optionGroups;
  const season = getSeasonInfo(db);

  const priced = lines.map((line) => {
    if (!isPlainObject(line)) throw new HttpError(400, "注文明細が不正です");
    const item = itemStmt.get(String(line.itemId));
    if (!item) throw new HttpError(400, "存在しない商品が含まれています");
    if (item.sold_out) throw new HttpError(409, `「${item.name}」は売り切れました`);
    if (!inSeason(JSON.parse(item.seasons), season.id)) {
      throw new HttpError(409, `「${item.name}」は現在の季節（${season.name}）には提供していません`);
    }

    const qty = Number(line.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_QTY) throw new HttpError(400, "数量が不正です");

    const allowed = JSON.parse(item.options);
    const opts = isPlainObject(line.options) ? line.options : {};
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
      if (g.required && picks.length === 0) throw new HttpError(400, `「${item.name}」の${g.name}を選択してください`);
      normalized[key] = picks;
      for (const i of picks) {
        optionPrice += g.choices[i].price;
        labels.push(g.choices[i].name);
      }
    }

    return {
      itemId: item.id,
      name: item.name,
      emoji: item.emoji,
      options: normalized,
      optionLabel: labels.join(" / "),
      unitPrice: item.price + optionPrice,
      qty,
    };
  });

  const total = priced.reduce((s, l) => s + l.unitPrice * l.qty, 0);
  return {
    mode,
    tableNo,
    pickupTime,
    customerName: cleanText(input.customerName, 20),
    note: cleanText(input.note, 200),
    payment: PAYMENT,
    lines: priced,
    total,
    tax: taxOf(total),
  };
}

/**
 * 注文を作成する。同じ requestId で再送された場合は、新しく作らず最初の注文を返す
 * （電波が不安定なときの再送や連打で二重注文にならないように）。
 * 戻り値: { order, created }
 */
export function createOrder(db, input, now = new Date()) {
  const requestId = typeof input?.requestId === "string" && /^[\w-]{8,64}$/.test(input.requestId) ? input.requestId : null;
  if (requestId) {
    const existing = db.prepare("SELECT id FROM orders WHERE request_id = ?").get(requestId);
    if (existing) return { order: getOrderById(db, existing.id), created: false };
  }
  const o = priceOrder(db, input);
  const date = businessDate(now);
  const ts = now.toISOString();
  const publicId = crypto.randomUUID();

  const id = transaction(db, () => {
    const { next } = db.prepare(
      "SELECT COALESCE(MAX(order_no), 0) + 1 AS next FROM orders WHERE business_date = ?",
    ).get(date);
    const res = db.prepare(`INSERT INTO orders
      (public_id, request_id, order_no, business_date, mode, table_no, pickup_time, customer_name, note, payment, status, total, tax, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?, ?)`).run(
      publicId, requestId, next, date, o.mode, o.tableNo, o.pickupTime, o.customerName, o.note, o.payment, o.total, o.tax, ts, ts,
    );
    const orderId = Number(res.lastInsertRowid);
    const lineStmt = db.prepare(`INSERT INTO order_lines
      (order_id, item_id, name, emoji, options, option_label, unit_price, qty) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const l of o.lines) {
      lineStmt.run(orderId, l.itemId, l.name, l.emoji, JSON.stringify(l.options), l.optionLabel, l.unitPrice, l.qty);
    }
    return orderId;
  });
  return { order: getOrderById(db, id), created: true };
}

function hydrate(db, row) {
  if (!row) return null;
  const lines = db.prepare("SELECT * FROM order_lines WHERE order_id = ? ORDER BY id").all(row.id).map((l) => ({
    itemId: l.item_id,
    name: l.name,
    emoji: l.emoji,
    options: JSON.parse(l.options),
    optionLabel: l.option_label,
    unitPrice: l.unit_price,
    qty: l.qty,
  }));
  return {
    id: row.id,
    publicId: row.public_id,
    orderNo: row.order_no,
    businessDate: row.business_date,
    mode: row.mode,
    tableNo: row.table_no,
    pickupTime: row.pickup_time,
    customerName: row.customer_name,
    note: row.note,
    payment: row.payment,
    status: row.status,
    total: row.total,
    tax: row.tax,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lines,
  };
}

export const getOrderById = (db, id) => hydrate(db, db.prepare("SELECT * FROM orders WHERE id = ?").get(id));
export const getOrderByPublicId = (db, pid) =>
  hydrate(db, db.prepare("SELECT * FROM orders WHERE public_id = ?").get(String(pid)));

/** お客様に返す情報（内部IDは含めない） */
export function toCustomerView(order) {
  const { id, ...rest } = order;
  return rest;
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
  db.prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?").run(status, now.toISOString(), id);
  return getOrderById(db, id);
}

export function summary(db, date = businessDate()) {
  const row = db.prepare(`SELECT
      COUNT(*) AS orders,
      COALESCE(SUM(CASE WHEN status != 'cancelled' THEN total END), 0) AS sales,
      COALESCE(SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled
    FROM orders WHERE business_date = ?`).get(date);
  const top = db.prepare(`SELECT l.name, SUM(l.qty) AS qty
    FROM order_lines l JOIN orders o ON o.id = l.order_id
    WHERE o.business_date = ? AND o.status != 'cancelled'
    GROUP BY l.item_id ORDER BY qty DESC, l.name LIMIT 5`).all(date);
  return { date, orders: row.orders, sales: row.sales, cancelled: row.cancelled, topItems: top };
}
