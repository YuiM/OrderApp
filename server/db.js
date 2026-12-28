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
  sort        INTEGER NOT NULL,
  seasons     TEXT NOT NULL DEFAULT '[]',   -- JSON: 提供する季節。空なら通年
  allergens   TEXT NOT NULL DEFAULT '[]',   -- JSON: 特定原材料
  may_contain TEXT                          -- JSON: 含む可能性（同じ油・器具）。NULL はお店が未確認、'[]' は確認済みでなし（B-044、v9）
);

CREATE TABLE IF NOT EXISTS calls (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  table_no   INTEGER NOT NULL,              -- スタッフ呼び出し
  reason     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  handled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_calls_open ON calls (handled_at, table_no);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,               -- スタッフのログインセッション（トークンはハッシュで保存）
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT NOT NULL UNIQUE,       -- お客様側URLで使う推測困難なID
  request_id    TEXT,                       -- 再送時の二重注文防止用（クライアントが生成）
  settled_at    TEXT,                       -- レジでの会計が済んだ日時
  estimated_minutes INTEGER,                -- 注文時に計算した、できあがりまでの目安（分）
  party_adults  INTEGER,                    -- 店内飲食の人数（大人）。選ばなかったときは NULL（B-045）
  party_children INTEGER,                   -- 店内飲食の人数（お子さま）
  allergies     TEXT NOT NULL DEFAULT '[]', -- JSON: お客様がキッチンに伝えたアレルギー（B-044、v9）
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
  qty          INTEGER NOT NULL CHECK (qty > 0),
  done_at      TEXT,              -- キッチンがこの品目を作り終えた日時（B-009 段階2）
  allergy_hits TEXT               -- JSON: 注文時点での、伝えたアレルギーとの重なり {contains, may, unknown}（B-044、v9）
);
CREATE INDEX IF NOT EXISTS idx_lines_order ON order_lines (order_id);

CREATE TABLE IF NOT EXISTS table_cart_lines (
  id         INTEGER PRIMARY KEY AUTOINCREMENT, -- 同じテーブルのスマホ数台で作るカート（B-043、v8）
  table_no   INTEGER NOT NULL,
  item_id    TEXT NOT NULL,
  options    TEXT NOT NULL,                     -- JSON: {groupKey: [choiceIndex]}（空のグループは省く・キーの順）
  qty        INTEGER NOT NULL CHECK (qty > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  owners     TEXT NOT NULL DEFAULT '{}',         -- JSON: {端末ID: 入れた数}。合計が qty より少ない分は、入れた端末が分からない（B-072、v10）
  UNIQUE (table_no, item_id, options)
);
`;

// DBの版。メニューや列を追加したら上げると、既存DBにも起動時に反映されます
const DB_VERSION = 10; // v10: テーブルのカートに、どのスマホが入れたか（列の追加だけ）

export function openDb(file) {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL;");   // 読み取りと書き込みを並行できる
    db.exec("PRAGMA synchronous = NORMAL;"); // WALでは安全かつ高速
  }
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

function migrate(db) {
  const { user_version: version } = db.prepare("PRAGMA user_version").get();
  transaction(db, () => {
    // 列の追加は毎回確認する（途中のバージョンで作られたDBも自動で補修される）
    const cols = (t) => db.prepare("SELECT name FROM pragma_table_info(?)").all(t).map((c) => c.name);
    if (!cols("items").includes("seasons")) db.exec("ALTER TABLE items ADD COLUMN seasons TEXT NOT NULL DEFAULT '[]'");   // v2: 季節メニュー
    if (!cols("orders").includes("request_id")) db.exec("ALTER TABLE orders ADD COLUMN request_id TEXT");                 // v2: 二重注文防止
    if (!cols("orders").includes("settled_at")) db.exec("ALTER TABLE orders ADD COLUMN settled_at TEXT");                 // v3: レジ会計
    if (!cols("orders").includes("estimated_minutes")) db.exec("ALTER TABLE orders ADD COLUMN estimated_minutes INTEGER"); // v4: できあがり目安
    if (!cols("orders").includes("party_adults")) db.exec("ALTER TABLE orders ADD COLUMN party_adults INTEGER");         // v7: 人数（大人）
    if (!cols("orders").includes("party_children")) db.exec("ALTER TABLE orders ADD COLUMN party_children INTEGER");     // v7: 人数（お子さま）
    if (!cols("order_lines").includes("done_at")) db.exec("ALTER TABLE order_lines ADD COLUMN done_at TEXT");          // v6: 品目ごとのできあがり
    if (!cols("orders").includes("allergies")) db.exec("ALTER TABLE orders ADD COLUMN allergies TEXT NOT NULL DEFAULT '[]'"); // v9: 伝えたアレルギー
    if (!cols("order_lines").includes("allergy_hits")) db.exec("ALTER TABLE order_lines ADD COLUMN allergy_hits TEXT");   // v9: 品目ごとの重なり
    if (!cols("items").includes("may_contain")) {                                                                          // v9: 含む可能性（未確認は NULL のまま）
      db.exec("ALTER TABLE items ADD COLUMN may_contain TEXT");
      const upd = db.prepare("UPDATE items SET may_contain = ? WHERE id = ?");
      for (const it of ITEMS) if (it.mayContain) upd.run(JSON.stringify(it.mayContain), it.id);
    }
    if (!cols("table_cart_lines").includes("owners")) db.exec("ALTER TABLE table_cart_lines ADD COLUMN owners TEXT NOT NULL DEFAULT '{}'"); // v10: 入れた端末
    const addAllergens = !cols("items").includes("allergens");
    if (addAllergens) db.exec("ALTER TABLE items ADD COLUMN allergens TEXT NOT NULL DEFAULT '[]'");                        // v3: アレルギー表示
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_request ON orders (request_id)");
    if (addAllergens) {
      const upd = db.prepare("UPDATE items SET allergens = ? WHERE id = ?");
      for (const it of ITEMS) upd.run(JSON.stringify(it.allergens || []), it.id);
    }
    if (version < 3) mergeChoiceAllergens(db);
    // v5: 通年のカンノーロに付いていた「季節限定」の札を外す（お店が札を変えていたら触らない）
    if (version < 5) db.prepare("UPDATE items SET tags = '[]' WHERE id = ? AND tags = ?").run("d4", JSON.stringify(["季節限定"]));
    // 初期メニューの追加分は、版が上がったときだけ投入する
    if (version < DB_VERSION) {
      seed(db);
      // PRAGMA の値はプレースホルダで渡せないので、整数であることを確かめてから文字列にする
      if (!Number.isSafeInteger(DB_VERSION)) throw new Error("DB_VERSION must be an integer");
      db.exec("PRAGMA user_version = " + DB_VERSION);
    }
  });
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

/**
 * 初期データを投入する。既にあるデータ（価格変更・品切れ状態など）は上書きせず、
 * 足りないカテゴリ・オプション・商品だけを追加する。
 */
function seed(db) {
  const cat = db.prepare("INSERT OR IGNORE INTO categories (id, name, sort) VALUES (?, ?, ?)");
  CATEGORIES.forEach((c, i) => cat.run(c.id, c.name, i));

  const grp = db.prepare("INSERT OR IGNORE INTO option_groups (key, name, required, type, choices) VALUES (?, ?, ?, ?, ?)");
  for (const [key, g] of Object.entries(OPTION_GROUPS)) {
    grp.run(key, g.name, g.required ? 1 : 0, g.type, JSON.stringify(g.choices));
  }

  const item = db.prepare(`INSERT OR IGNORE INTO items
    (id, category_id, name, description, price, emoji, color, kcal, tags, options, recommended, sold_out, sort, seasons, allergens, may_contain)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  ITEMS.forEach((it, i) => item.run(
    it.id, it.cat, it.name, it.desc, it.price, it.emoji, it.color, it.kcal,
    JSON.stringify(it.tags || []), JSON.stringify(it.options || []),
    it.recommended ? 1 : 0, it.soldOut ? 1 : 0, i, JSON.stringify(it.seasons || []), JSON.stringify(it.allergens || []),
    it.mayContain ? JSON.stringify(it.mayContain) : null,
  ));

  const setting = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  setting.run("season_mode", "auto");
  setting.run("ordering", "open");       // open | paused（キッチンから一時停止できる）
  setting.run("pause_message", "");
}

/** 既存DBのオプション選択肢に、同じ名前の選択肢のアレルギー情報だけを書き足す（価格などは変更しない） */
function mergeChoiceAllergens(db) {
  const get = db.prepare("SELECT choices FROM option_groups WHERE key = ?");
  const upd = db.prepare("UPDATE option_groups SET choices = ? WHERE key = ?");
  for (const [key, g] of Object.entries(OPTION_GROUPS)) {
    const row = get.get(key);
    if (!row) continue;
    const choices = JSON.parse(row.choices).map((c) => {
      const src = g.choices.find((x) => x.name === c.name);
      return src?.allergens ? { ...c, allergens: src.allergens } : c;
    });
    upd.run(JSON.stringify(choices), key);
  }
}
