import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { CATEGORIES, OPTION_GROUPS, ITEMS } from "./seed.js";

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS categories (
  id   TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS option_groups (
  key      TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  required INTEGER NOT NULL,
  type     TEXT NOT NULL CHECK (type IN ('single', 'multi')),
  choices  TEXT NOT NULL            -- JSON: [{name, price, default?}]
);

CREATE TABLE IF NOT EXISTS items (
  id          TEXT PRIMARY KEY,
  category_id TEXT NOT NULL REFERENCES categories(id),
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL CHECK (price >= 0),
  emoji       TEXT,
  color       TEXT,
  kcal        INTEGER,
  tags        TEXT NOT NULL DEFAULT '[]',   -- JSON
  options     TEXT NOT NULL DEFAULT '[]',   -- JSON: option_groups.key[]
  recommended INTEGER NOT NULL DEFAULT 0,
  sold_out    INTEGER NOT NULL DEFAULT 0,
  sort        INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT NOT NULL UNIQUE,       -- お客様側URLで使う推測困難なID
  order_no      INTEGER NOT NULL,           -- 当日の通し番号
  business_date TEXT NOT NULL,              -- YYYY-MM-DD
  mode          TEXT NOT NULL CHECK (mode IN ('eatin', 'takeout')),
  table_no      INTEGER,
  pickup_time   TEXT,
  customer_name TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  payment       TEXT NOT NULL,
  status        TEXT NOT NULL,
  total         INTEGER NOT NULL,
  tax           INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  UNIQUE (business_date, order_no)
);
CREATE INDEX IF NOT EXISTS idx_orders_date_status ON orders (business_date, status);

CREATE TABLE IF NOT EXISTS order_lines (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id      TEXT NOT NULL,
  name         TEXT NOT NULL,     -- 注文時点の商品名（スナップショット）
  emoji        TEXT,
  options      TEXT NOT NULL,     -- JSON: {groupKey: [choiceIndex]}
  option_label TEXT NOT NULL,
  unit_price   INTEGER NOT NULL,
  qty          INTEGER NOT NULL CHECK (qty > 0)
);
CREATE INDEX IF NOT EXISTS idx_lines_order ON order_lines (order_id);
`;

export function openDb(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL;");
  db.exec(SCHEMA);
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM items").get();
  if (n === 0) seed(db);
  return db;
}

export function transaction(db, fn) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

function seed(db) {
  transaction(db, () => {
    const cat = db.prepare("INSERT INTO categories (id, name, sort) VALUES (?, ?, ?)");
    CATEGORIES.forEach((c, i) => cat.run(c.id, c.name, i));

    const grp = db.prepare("INSERT INTO option_groups (key, name, required, type, choices) VALUES (?, ?, ?, ?, ?)");
    for (const [key, g] of Object.entries(OPTION_GROUPS)) {
      grp.run(key, g.name, g.required ? 1 : 0, g.type, JSON.stringify(g.choices));
    }

    const item = db.prepare(`INSERT INTO items
      (id, category_id, name, description, price, emoji, color, kcal, tags, options, recommended, sold_out, sort)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    ITEMS.forEach((it, i) => item.run(
      it.id, it.cat, it.name, it.desc, it.price, it.emoji, it.color, it.kcal,
      JSON.stringify(it.tags || []), JSON.stringify(it.options || []),
      it.recommended ? 1 : 0, it.soldOut ? 1 : 0, i,
    ));
  });
}
