import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
import { loadConfig } from "../server/config.js";
import { backupDb } from "../server/backup.js";

const KEY = "test-key-123456";
const at = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d; };

/** テストごとに独立したサーバーを起動する */
async function start(options = {}) {
  const db = openDb(":memory:");
  let now = options.now ?? at(12);
  const server = createApp({ db, kitchenKey: KEY, clock: () => now, hoursEnforced: true, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (p, { method = "GET", body, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 本文がJSONでない */ }
    return { status: res.status, headers: res.headers, body: json, text };
  };
  const close = () => new Promise((r) => { server.closeStreams(); server.closeAllConnections?.(); server.close(r); });
  return { db, base, req, close, setNow: (d) => { now = d; } };
}

const order = (over = {}) => ({ mode: "eatin", tableNo: 3, lines: [{ itemId: "p1", qty: 1, options: { pizzaSize: [0] } }], ...over });
const staff = { "X-Kitchen-Key": KEY };

// ---------------- セキュリティ ----------------
test("すべての応答にセキュリティヘッダーが付く", async (t) => {
  const s = await start(); t.after(s.close);
  for (const p of ["/", "/api/menu", "/kitchen"]) {
    const r = await s.req(p);
    assert.match(r.headers.get("content-security-policy"), /default-src 'self'.*frame-ancestors 'none'/);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff");
    assert.equal(r.headers.get("x-frame-options"), "DENY");
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
    assert.equal(r.headers.get("cross-origin-embedder-policy"), "require-corp");
  }
  assert.equal((await s.req("/")).headers.get("strict-transport-security"), null, "HTTPでは HSTS を送らない");
});

test("壊れたURLでもサーバーエラーにならない", async (t) => {
  const s = await start(); t.after(s.close);
  assert.equal((await s.req("/%E0%A4%A")).status, 400);
  assert.equal((await s.req("/%00")).status, 400);
});

test("スタッフはキーでログインし、HttpOnly Cookie で認証される", async (t) => {
  const s = await start(); t.after(s.close);
  assert.equal((await s.req("/api/kitchen/me")).status, 401);
  assert.equal((await s.req("/api/kitchen/login", { method: "POST", body: { key: "wrong" } })).status, 401);

  const login = await s.req("/api/kitchen/login", { method: "POST", body: { key: KEY } });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie");
  assert.match(cookie, /ts_staff=[\w-]{20,}/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Strict/);
  assert.doesNotMatch(cookie, /Secure/, "HTTPの開発環境では Secure を付けない");
  const jar = cookie.split(";")[0];

  assert.equal((await s.req("/api/kitchen/me", { headers: { Cookie: jar } })).status, 200);
  // URLにキーを載せる方式は廃止（ログに残るため）
  assert.equal((await s.req(`/api/kitchen/me?key=${KEY}`)).status, 401);

  // DBにはトークンそのものではなくハッシュを保存
  const stored = s.db.prepare("SELECT token_hash FROM sessions").all().map((r) => r.token_hash);
  assert.ok(!stored.includes(jar.split("=")[1]));

  await s.req("/api/kitchen/logout", { method: "POST", headers: { Cookie: jar } });
  assert.equal((await s.req("/api/kitchen/me", { headers: { Cookie: jar } })).status, 401, "ログアウト後は使えない");
});

test("ログインの総当たりを回数制限で防ぐ", async (t) => {
  const s = await start({ limits: { loginPerIp: 3 } }); t.after(s.close);
  for (let i = 0; i < 3; i++) assert.equal((await s.req("/api/kitchen/login", { method: "POST", body: { key: "x" } })).status, 401);
  const r = await s.req("/api/kitchen/login", { method: "POST", body: { key: KEY } });
  assert.equal(r.status, 429, "正しいキーでも制限中は拒否");
  assert.ok(Number(r.headers.get("retry-after")) > 0);
});

test("Cookie認証の更新操作は、別サイトからのリクエストを拒否する（CSRF対策）", async (t) => {
  const s = await start(); t.after(s.close);
  const jar = (await s.req("/api/kitchen/login", { method: "POST", body: { key: KEY } })).headers.get("set-cookie").split(";")[0];
  const host = new URL(s.base).host;
  const evil = await s.req("/api/kitchen/items/p1", { method: "PATCH", body: { soldOut: true }, headers: { Cookie: jar, Origin: "https://evil.example" } });
  assert.equal(evil.status, 403);
  const ok = await s.req("/api/kitchen/items/p1", { method: "PATCH", body: { soldOut: true }, headers: { Cookie: jar, Origin: `http://${host}` } });
  assert.equal(ok.status, 200);
});

test("いたずらの連続注文を回数制限で防ぐ", async (t) => {
  const s = await start({ limits: { ordersPerTable: 2 } }); t.after(s.close);
  assert.equal((await s.req("/api/orders", { method: "POST", body: order() })).status, 201);
  assert.equal((await s.req("/api/orders", { method: "POST", body: order() })).status, 201);
  const r = await s.req("/api/orders", { method: "POST", body: order() });
  assert.equal(r.status, 429);
  assert.match(r.body.error, /スタッフ/);
  assert.equal((await s.req("/api/orders", { method: "POST", body: order({ tableNo: 4 }) })).status, 201, "他のテーブルは影響を受けない");
});

test("リアルタイム接続の数を制限する", async (t) => {
  const s = await start({ limits: { ssePerIp: 1 } }); t.after(s.close);
  const created = (await s.req("/api/orders", { method: "POST", body: order() })).body;
  const ac = new AbortController();
  t.after(() => ac.abort());
  const first = await fetch(`${s.base}/api/orders/${created.publicId}/events`, { signal: ac.signal });
  assert.equal(first.status, 200);
  assert.equal((await s.req(`/api/orders/${created.publicId}/events`)).status, 503);
});

// ---------------- 注文の受付管理 ----------------
test("キッチンで注文受付を一時停止・再開できる", async (t) => {
  const s = await start(); t.after(s.close);
  let r = await s.req("/api/kitchen/ordering", { method: "PATCH", body: { paused: true, message: "厨房が混雑中です" }, headers: staff });
  assert.equal(r.body.open, false);
  const menu = (await s.req("/api/menu")).body;
  assert.equal(menu.shop.ordering.open, false);
  assert.equal(menu.shop.ordering.message, "厨房が混雑中です");
  r = await s.req("/api/orders", { method: "POST", body: order() });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /混雑/);
  // お客様の画面が古い情報を持っていても、キッチンのお知らせ文をそのまま出せるように返す
  assert.equal(r.body.details.message, "厨房が混雑中です");

  await s.req("/api/kitchen/ordering", { method: "PATCH", body: { paused: false }, headers: staff });
  assert.equal((await s.req("/api/orders", { method: "POST", body: order() })).status, 201);
});

test("営業時間外・ラストオーダー後は注文できない", async (t) => {
  const s = await start(); t.after(s.close);
  s.setNow(at(10, 0));
  let r = await s.req("/api/orders", { method: "POST", body: order() });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /11:30 から/);
  assert.equal((await s.req("/api/menu")).body.shop.ordering.reason, "before_open");

  s.setNow(at(21, 30));
  r = await s.req("/api/orders", { method: "POST", body: order() });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /ラストオーダー/);

  s.setNow(at(21, 29));
  assert.equal((await s.req("/api/orders", { method: "POST", body: order() })).status, 201);
});

test("営業時間のチェックは無効にもできる（開発・デモ用）", async (t) => {
  const s = await start({ hoursEnforced: false, now: at(23, 30) }); t.after(s.close);
  assert.equal((await s.req("/api/orders", { method: "POST", body: order() })).status, 201);
});

test("テイクアウトの受け取り時間は、現在から閉店までに限る", async (t) => {
  const s = await start({ now: at(18, 0) }); t.after(s.close);
  const take = (pickupTime) => s.req("/api/orders", { method: "POST", body: order({ mode: "takeout", tableNo: undefined, pickupTime }) });
  assert.equal((await take("17:00")).status, 400, "過去の時刻");
  assert.equal((await take("22:30")).status, 400, "閉店後");
  assert.equal((await take("19:15")).status, 201);
});

// ---------------- レジでのお会計 ----------------
test("未会計の注文をテーブルごとにまとめ、会計済みにできる", async (t) => {
  const s = await start(); t.after(s.close);
  const a = (await s.req("/api/orders", { method: "POST", body: order({ tableNo: 5 }) })).body;
  const b = (await s.req("/api/orders", { method: "POST", body: order({ tableNo: 5, lines: [{ itemId: "w7", qty: 2 }] }) })).body;
  await s.req("/api/orders", { method: "POST", body: order({ mode: "takeout", tableNo: undefined, customerName: "佐藤" }) });

  let bills = (await s.req("/api/kitchen/bills", { headers: staff })).body;
  assert.equal(bills.length, 2);
  const t5 = bills.find((x) => x.tableNo === 5);
  assert.equal(t5.orders.length, 2, "同じテーブルの追加注文は1つの会計にまとまる");
  assert.equal(t5.total, a.total + b.total);
  assert.equal(t5.tax, Math.floor(t5.total * 10 / 110));
  assert.equal(bills.find((x) => x.mode === "takeout").customerName, "佐藤");

  const settled = await s.req("/api/kitchen/bills/settle", { method: "POST", body: { orderIds: t5.orderIds }, headers: staff });
  assert.equal(settled.status, 200);
  assert.ok(settled.body.orders.every((o) => o.settledAt));
  bills = (await s.req("/api/kitchen/bills", { headers: staff })).body;
  assert.equal(bills.length, 1, "会計済みは一覧から消える");

  // お客様側にも会計済みが反映される
  assert.ok((await s.req(`/api/orders/${a.publicId}`)).body.settledAt);

  const sum = (await s.req("/api/kitchen/summary", { headers: staff })).body;
  assert.equal(sum.settledSales, t5.total);
  assert.equal(sum.unsettled, 1);

  // 会計済みの注文は取り消せない
  const cancel = await s.req(`/api/kitchen/orders/${t5.orderIds[0]}`, { method: "PATCH", body: { status: "cancelled" }, headers: staff });
  assert.equal(cancel.status, 409);
  assert.match(cancel.body.error, /会計済み/);

  // 会計の取り消し（打ち間違いの訂正）
  await s.req("/api/kitchen/bills/settle", { method: "POST", body: { orderIds: t5.orderIds, settled: false }, headers: staff });
  assert.equal((await s.req("/api/kitchen/bills", { headers: staff })).body.length, 2);
});

test("取り消した注文は会計できず、不正な指定は拒否する", async (t) => {
  const s = await start(); t.after(s.close);
  const o = (await s.req("/api/orders", { method: "POST", body: order() })).body;
  const id = (await s.req("/api/kitchen/orders", { headers: staff })).body[0].id;
  await s.req(`/api/kitchen/orders/${id}`, { method: "PATCH", body: { status: "cancelled" }, headers: staff });
  assert.equal((await s.req("/api/kitchen/bills/settle", { method: "POST", body: { orderIds: [id] }, headers: staff })).status, 409);
  assert.equal((await s.req("/api/kitchen/bills/settle", { method: "POST", body: { orderIds: "1" }, headers: staff })).status, 400);
  assert.equal((await s.req("/api/kitchen/bills/settle", { method: "POST", body: { orderIds: [99999] }, headers: staff })).status, 404);
  assert.ok(o.publicId);
});

// ---------------- アレルギー表示 ----------------
test("メニューに特定原材料8品目のアレルギー情報が含まれる", async (t) => {
  const s = await start(); t.after(s.close);
  const m = (await s.req("/api/menu")).body;
  assert.deepEqual(m.allergens, ["卵", "乳", "小麦", "えび", "かに", "くるみ", "そば", "落花生"]);
  assert.deepEqual(m.items.find((i) => i.id === "s1").allergens, ["卵", "乳", "小麦"]);
  assert.ok(m.items.every((i) => Array.isArray(i.allergens) && i.allergens.every((a) => m.allergens.includes(a))));
  assert.deepEqual(m.optionGroups.pizzaTopping.choices.find((c) => c.name === "半熟卵").allergens, ["卵"]);
});

// ---------------- 通信の効率化 ----------------
test("APIと静的ファイルを圧縮し、変更のないファイルは再送しない", async (t) => {
  const s = await start(); t.after(s.close);
  const raw = await fetch(`${s.base}/api/menu`, { headers: { "Accept-Encoding": "gzip" }, decompress: false });
  // Node の fetch は自動で展開するため、ヘッダーで圧縮されたことを確認する
  assert.equal(raw.headers.get("content-encoding"), "gzip");
  assert.ok((await raw.json()).items.length > 0);

  const js = await fetch(`${s.base}/app.js`, { headers: { "Accept-Encoding": "br" } });
  assert.equal(js.headers.get("content-encoding"), "br");
  const etag = js.headers.get("etag");
  assert.ok(etag);
  const again = await fetch(`${s.base}/app.js`, { headers: { "If-None-Match": etag } });
  assert.equal(again.status, 304);

  // 圧縮後のサイズ（参考）
  const body = fs.readFileSync(new URL("../public/app.js", import.meta.url));
  const br = zlib.brotliCompressSync(body);
  assert.ok(br.length < body.length / 2);
});

test("死活監視用のエンドポイントがある", async (t) => {
  const s = await start(); t.after(s.close);
  const r = await s.req("/healthz");
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "ok");
  assert.match(r.body.version, /^\d+\.\d+\.\d+$/);
});

// ---------------- 運用 ----------------
test("DBのバックアップを作成し、古いものは指定件数だけ残す", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "order-bk-"));
  try {
    const db = openDb(":memory:");
    for (let i = 0; i < 4; i++) backupDb(db, dir, { keep: 2, now: new Date(2026, 0, 1, 10, 0, i) });
    const files = fs.readdirSync(dir).sort();
    assert.deepEqual(files, ["orders-20260101-100002.db", "orders-20260101-100003.db"]);
    const copy = openDb(path.join(dir, files[1]));
    assert.ok(copy.prepare("SELECT COUNT(*) n FROM items").get().n > 0, "バックアップから読み出せる");
    copy.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("本番環境では危険な設定のまま起動しない", () => {
  assert.match(loadConfig({ NODE_ENV: "production" }).errors.join(), /KITCHEN_KEY/);
  assert.match(loadConfig({ NODE_ENV: "production", KITCHEN_KEY: "short" }).errors.join(), /12文字/);
  const ok = loadConfig({ NODE_ENV: "production", KITCHEN_KEY: "a-long-enough-key" });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.config.secureCookies, true);
  assert.equal(ok.config.hoursEnforced, true);
  assert.equal(ok.config.logFormat, "json");

  const dev = loadConfig({});
  assert.deepEqual(dev.errors, []);
  assert.equal(dev.config.hoursEnforced, false, "開発中は夜でも試せる");
  assert.match(loadConfig({ PORT: "abc" }).errors.join(), /PORT/);
});

// ---------------- 脆弱性スキャン用の設定 ----------------
test("回数制限を緩める設定は、スキャン環境でだけ使え、本番では起動を止める", () => {
  assert.equal(loadConfig({}).config.rateLimitScale, 1, "既定は1倍（緩めない）");
  assert.deepEqual(loadConfig({ RATE_LIMIT_SCALE: "50" }).errors, []);
  assert.equal(loadConfig({ RATE_LIMIT_SCALE: "50" }).config.rateLimitScale, 50);
  assert.match(loadConfig({ RATE_LIMIT_SCALE: "0.5" }).errors.join(), /1〜1000/);
  assert.match(loadConfig({ RATE_LIMIT_SCALE: "abc" }).errors.join(), /1〜1000/);
  const prod = loadConfig({ NODE_ENV: "production", KITCHEN_KEY: "a-long-enough-key", RATE_LIMIT_SCALE: "50" });
  assert.match(prod.errors.join(), /本番環境では設定しないでください/);
});

test("回数制限を緩めると、その倍数まで受け付ける", async (t) => {
  const s = await start({ limitScale: 3, limits: {} });
  t.after(s.close);
  // ログインの既定は10回 → 3倍で30回まで
  for (let i = 0; i < 30; i++) assert.equal((await s.req("/api/kitchen/login", { method: "POST", body: { key: "x" } })).status, 401);
  assert.equal((await s.req("/api/kitchen/login", { method: "POST", body: { key: "x" } })).status, 429);
});
