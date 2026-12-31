import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";

const KEY = "test-key";
let server, base, db;
const NOON = new Date();
NOON.setHours(12, 0, 0, 0);

before(async () => {
  db = openDb(":memory:");
  // 時刻を「今日の12:00」に固定し、営業時間内として動かす（実行時刻によって結果が変わらないように）
  server = createApp({ db, kitchenKey: KEY, clock: () => NOON, hoursEnforced: true, limits: { ordersPerIp: 10_000, ordersPerTable: 10_000 } });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => { server.closeStreams(); server.closeAllConnections?.(); server.close(r); }));

const req = async (path, { method = "GET", body, key } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(key ? { "X-Kitchen-Key": key } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};

const validOrder = (over = {}) => ({
  mode: "eatin",
  tableNo: 3,
  customerName: "テスト",
  lines: [
    // マルゲリータ ラージ(+600) + 生ハム(+400) ×2 = (1380+1000)×2 = 4760
    { itemId: "p1", qty: 2, options: { pizzaSize: [1], pizzaTopping: [1] } },
    // カルボナーラ 普通 ×1 = 1480
    { itemId: "s1", qty: 1, options: { pastaSize: [0] } },
  ],
  ...over,
});

test("メニューを取得できる", async () => {
  const { status, body } = await req("/api/menu");
  assert.equal(status, 200);
  assert.equal(body.shop.name, "Trattoria Sole");
  assert.ok(body.items.length >= 20);
  assert.ok(body.optionGroups.pizzaSize);
  assert.ok(body.items.some((i) => i.soldOut));
});

test("注文を作成すると価格がサーバー側で計算される", async () => {
  const { status, body } = await req("/api/orders", { method: "POST", body: { ...validOrder(), total: 1 } });
  assert.equal(status, 201);
  assert.equal(body.total, 6240);
  assert.equal(body.tax, Math.floor(6240 * 10 / 110));
  assert.equal(body.status, "received");
  assert.equal(body.orderNo, 1);
  assert.equal(body.id, undefined, "内部IDはお客様に返さない");
  assert.match(body.publicId, /^[0-9a-f-]{36}$/);
  assert.equal(body.lines[0].optionLabel, "ラージ（30cm） / 生ハム");
  assert.equal(body.payment, "レジでお支払い", "決済機能はなく、お会計は常にレジ");

  const again = await req(`/api/orders/${body.publicId}`);
  assert.equal(again.status, 200);
  assert.equal(again.body.total, 6240);
});

test("注文番号は当日連番になる", async () => {
  const { body } = await req("/api/orders", { method: "POST", body: validOrder() });
  assert.equal(body.orderNo, 2);
});

test("不正な注文は拒否される", async () => {
  const cases = [
    [validOrder({ tableNo: 0 }), 400, /テーブル番号/],
    [validOrder({ mode: "delivery" }), 400, /受け取り方法/],
    [validOrder({ lines: [] }), 400, /カート/],
    [validOrder({ lines: [{ itemId: "nope", qty: 1 }] }), 400, /存在しない/],
    [validOrder({ lines: [{ itemId: "p1", qty: 0 }] }), 400, /数量/],
    [validOrder({ lines: [{ itemId: "p1", qty: 1, options: { pizzaSize: [0, 1] } }] }), 400, /1つだけ/],
    [validOrder({ lines: [{ itemId: "p1", qty: 1, options: { pizzaSize: [9] } }] }), 400, /選択肢/],
    [validOrder({ lines: [{ itemId: "m1", qty: 1, options: {} }] }), 400, /焼き加減/],
    [validOrder({ lines: [{ itemId: "a1", qty: 1, options: { pizzaSize: [0] } }] }), 400, /指定できない/],
    [validOrder({ lines: [{ itemId: "d4", qty: 1 }] }), 409, /売り切れ/],
    [validOrder({ mode: "takeout", tableNo: undefined, pickupTime: "25:99" }), 400, /受け取り時間/],
  ];
  for (const [body, status, msg] of cases) {
    const res = await req("/api/orders", { method: "POST", body });
    assert.equal(res.status, status, JSON.stringify(body.lines ?? body));
    assert.match(res.body.error, msg);
  }
});

test("支払い方法を送ってきても無視し、レジでのお会計として受け付ける", async () => {
  const { status, body } = await req("/api/orders", { method: "POST", body: validOrder({ payment: "クレジットカード" }) });
  assert.equal(status, 201);
  assert.equal(body.payment, "レジでお支払い");
});

test("テイクアウト注文ができる", async () => {
  const { status, body } = await req("/api/orders", {
    method: "POST",
    body: validOrder({ mode: "takeout", tableNo: undefined, pickupTime: "18:30" }),
  });
  assert.equal(status, 201);
  assert.equal(body.tableNo, null);
  assert.equal(body.pickupTime, "18:30");
});

test("店内飲食の人数（大人・お子さま）を注文に付けられ、キッチンにも届く（B-045）", async () => {
  const created = await req("/api/orders", { method: "POST", body: validOrder({ party: { adults: 3, children: 2 } }) });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.party, { adults: 3, children: 2 });
  const k = (await req("/api/kitchen/orders", { key: KEY })).body.find((o) => o.publicId === created.body.publicId);
  assert.deepEqual(k.party, { adults: 3, children: 2 });
  // 選ばなかったとき・お子さまを省いたとき
  assert.equal((await req("/api/orders", { method: "POST", body: validOrder() })).body.party, null);
  assert.deepEqual((await req("/api/orders", { method: "POST", body: validOrder({ party: { adults: 1 } }) })).body.party, { adults: 1, children: 0 });
  // テイクアウトには付けない（送られてきても無視）
  const take = await req("/api/orders", { method: "POST", body: validOrder({ mode: "takeout", tableNo: undefined, party: { adults: 2, children: 1 } }) });
  assert.equal(take.status, 201);
  assert.equal(take.body.party, null);
  // 範囲外・整数でない・形が違うものは code 付きで断る
  for (const party of [{ adults: 0 }, { adults: 21 }, { adults: 2, children: -1 }, { adults: 2, children: 21 }, { adults: "2" }, { adults: 1.5 }, [2, 1], "2", {}]) {
    const r = await req("/api/orders", { method: "POST", body: validOrder({ party }) });
    assert.equal(r.status, 400, JSON.stringify(party));
    assert.equal(r.body.code, "party_invalid", JSON.stringify(party));
  }
});

test("キッチンAPIはキーが必要", async () => {
  assert.equal((await req("/api/kitchen/orders")).status, 401);
  assert.equal((await req("/api/kitchen/orders", { key: "wrong" })).status, 401);
  assert.equal((await req("/api/kitchen/orders", { key: KEY })).status, 200);
});

test("キッチンで状態を進めるとお客様側に反映される", async () => {
  const created = (await req("/api/orders", { method: "POST", body: validOrder() })).body;
  const list = (await req("/api/kitchen/orders", { key: KEY })).body;
  const target = list.find((o) => o.publicId === created.publicId);
  assert.ok(target);

  // SSEで状態変化を受け取る
  const ac = new AbortController();
  const sse = await fetch(`${base}/api/orders/${created.publicId}/events`, { signal: ac.signal });
  const reader = sse.body.getReader();
  const received = [];
  const reading = (async () => {
    let buf = "";
    const dec = new TextDecoder();
    while (received.length < 2) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      for (const m of buf.matchAll(/event: status\ndata: (.+)\n\n/g)) received.push(JSON.parse(m[1]).status);
      buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
    }
  })();

  // 不正な遷移
  const bad = await req(`/api/kitchen/orders/${target.id}`, { method: "PATCH", key: KEY, body: { status: "served" } });
  assert.equal(bad.status, 409);

  const ok = await req(`/api/kitchen/orders/${target.id}`, { method: "PATCH", key: KEY, body: { status: "cooking" } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.status, "cooking");

  await Promise.race([reading, new Promise((r) => setTimeout(r, 2000))]);
  ac.abort();
  assert.deepEqual(received, ["received", "cooking"]);

  const view = (await req(`/api/orders/${created.publicId}`)).body;
  assert.equal(view.status, "cooking");
});

test("キッチンは品目ごとに「できた」を付けられ、全部できたら注文ができあがりになる（B-009 段階2）", async () => {
  const created = (await req("/api/orders", { method: "POST", body: validOrder({ tableNo: 9 }) })).body;
  assert.equal(created.lines[0].id, undefined, "品目の内部IDはお客様に返さない");
  assert.equal(created.lines[0].doneAt, undefined, "できあがりの時刻はお客様に返さない");
  assert.equal(created.lines[0].done, false);
  const order = (await req("/api/kitchen/orders", { key: KEY })).body.find((o) => o.publicId === created.publicId);
  const [a, b] = order.lines;
  assert.ok(Number.isInteger(a.id) && a.doneAt === null);
  const url = (line) => `/api/kitchen/orders/${order.id}/lines/${line.id}`;

  assert.equal((await req(url(a), { method: "PATCH", body: { done: true } })).status, 401, "キーが必要");
  assert.equal((await req(url(a), { method: "PATCH", key: KEY, body: { done: "yes" } })).status, 400);
  assert.equal((await req(`/api/kitchen/orders/${order.id}/lines/999999`, { method: "PATCH", key: KEY, body: { done: true } })).status, 404);

  // 1品できた → 新規受付から調理中へ
  let r = await req(url(a), { method: "PATCH", key: KEY, body: { done: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, "cooking");
  assert.ok(r.body.lines[0].doneAt);
  assert.equal(r.body.lines[1].doneAt, null);
  // お客様の注文状況にも、品目ごとの「できた」が届く（B-040）
  const mine = (await req(`/api/orders/${created.publicId}`)).body;
  assert.deepEqual(mine.lines.map((l) => l.done), [true, false]);
  assert.equal(mine.lines[0].doneAt, undefined);
  // 全部できた → できあがり（お客様の画面にも届く）
  r = await req(url(b), { method: "PATCH", key: KEY, body: { done: true } });
  assert.equal(r.body.status, "ready");
  assert.equal((await req(`/api/orders/${created.publicId}`)).body.status, "ready");
  // 1品戻す → 調理中に戻る
  r = await req(url(b), { method: "PATCH", key: KEY, body: { done: false } });
  assert.equal(r.body.status, "cooking");
  assert.equal(r.body.lines[1].doneAt, null);
  // まとめて「できあがり」→ 全品目に印。「戻す」で調理中にしたら印も外れる
  r = await req(`/api/kitchen/orders/${order.id}`, { method: "PATCH", key: KEY, body: { status: "ready" } });
  assert.ok(r.body.lines.every((l) => l.doneAt));
  r = await req(`/api/kitchen/orders/${order.id}`, { method: "PATCH", key: KEY, body: { status: "cooking" } });
  assert.ok(r.body.lines.every((l) => l.doneAt === null));
  // 提供済みの注文は変えられない
  await req(`/api/kitchen/orders/${order.id}`, { method: "PATCH", key: KEY, body: { status: "ready" } });
  await req(`/api/kitchen/orders/${order.id}`, { method: "PATCH", key: KEY, body: { status: "served" } });
  r = await req(url(a), { method: "PATCH", key: KEY, body: { done: false } });
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "order_not_active");
});

test("お客様は調理が始まる前なら注文を取り消せる（B-017）", async () => {
  const created = (await req("/api/orders", { method: "POST", body: validOrder({ tableNo: 7 }) })).body;
  const before = (await req("/api/kitchen/summary", { key: KEY })).body;

  const res = await req(`/api/orders/${created.publicId}/cancel`, { method: "POST" });
  assert.equal(res.status, 200);
  assert.equal(res.body.status, "cancelled");
  assert.equal(res.body.id, undefined, "内部IDは返さない");

  // もう一度送っても同じ結果（通信が切れて再送したとき）
  const again = await req(`/api/orders/${created.publicId}/cancel`, { method: "POST" });
  assert.equal(again.status, 200);
  assert.equal(again.body.status, "cancelled");

  // キッチンの進行中の一覧から消え、売上にも入らない
  const active = (await req("/api/kitchen/orders", { key: KEY })).body;
  assert.ok(!active.some((o) => o.publicId === created.publicId));
  const after = (await req("/api/kitchen/summary", { key: KEY })).body;
  assert.equal(after.cancelled, before.cancelled + 1);
  assert.equal(after.sales, before.sales - created.total);
});

test("調理が始まった注文・存在しない注文は、お客様からは取り消せない（B-017）", async () => {
  const created = (await req("/api/orders", { method: "POST", body: validOrder({ tableNo: 9 }) })).body;
  const target = (await req("/api/kitchen/orders", { key: KEY })).body.find((o) => o.publicId === created.publicId);
  await req(`/api/kitchen/orders/${target.id}`, { method: "PATCH", key: KEY, body: { status: "cooking" } });

  const res = await req(`/api/orders/${created.publicId}/cancel`, { method: "POST" });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "order_not_cancellable");
  assert.equal((await req(`/api/orders/${created.publicId}`)).body.status, "cooking");

  const missing = await req("/api/orders/00000000-0000-4000-8000-000000000000/cancel", { method: "POST" });
  assert.equal(missing.status, 404);
  const wrongMethod = await req(`/api/orders/${created.publicId}/cancel`);
  assert.equal(wrongMethod.status, 404);
});

test("お客様が取り消すと、キッチンに知らせが届く（B-017）", async () => {
  const created = (await req("/api/orders", { method: "POST", body: validOrder({ tableNo: 11 }) })).body;
  const ac = new AbortController();
  const sse = await fetch(`${base}/api/kitchen/events`, { headers: { "X-Kitchen-Key": KEY }, signal: ac.signal });
  const reader = sse.body.getReader();
  const got = (async () => {
    let buf = "";
    const dec = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buf += dec.decode(value);
      const m = buf.match(/event: customerCancelled\ndata: (.+)\n\n/);
      if (m) return JSON.parse(m[1]);
    }
  })();
  await new Promise((r) => setTimeout(r, 50));
  await req(`/api/orders/${created.publicId}/cancel`, { method: "POST" });
  const ev = await Promise.race([got, new Promise((r) => setTimeout(() => r(null), 2000))]);
  ac.abort();
  assert.deepEqual(ev, { orderNo: created.orderNo, mode: "eatin", tableNo: 11 });
});

test("品切れにすると注文できなくなり、戻すと注文できる", async () => {
  let r = await req("/api/kitchen/items/s1", { method: "PATCH", key: KEY, body: { soldOut: true } });
  assert.equal(r.status, 200);
  r = await req("/api/orders", { method: "POST", body: validOrder() });
  assert.equal(r.status, 409);
  await req("/api/kitchen/items/s1", { method: "PATCH", key: KEY, body: { soldOut: false } });
  r = await req("/api/orders", { method: "POST", body: validOrder() });
  assert.equal(r.status, 201);
});

test("売上集計からキャンセル分は除外される", async () => {
  const before = (await req("/api/kitchen/summary", { key: KEY })).body;
  const created = (await req("/api/orders", { method: "POST", body: validOrder() })).body;
  const id = (await req("/api/kitchen/orders", { key: KEY })).body.find((o) => o.publicId === created.publicId).id;
  await req(`/api/kitchen/orders/${id}`, { method: "PATCH", key: KEY, body: { status: "cancelled" } });
  const after = (await req("/api/kitchen/summary", { key: KEY })).body;
  assert.equal(after.sales, before.sales);
  assert.equal(after.cancelled, before.cancelled + 1);
});

test("静的ファイルを配信し、ディレクトリ外は読めない", async () => {
  const home = await fetch(base + "/");
  assert.equal(home.status, 200);
  assert.match(await home.text(), /モバイルオーダー/);
  const kitchen = await fetch(base + "/kitchen");
  assert.equal(kitchen.status, 200);
  const trav = await fetch(base + "/%2e%2e/server/index.js");
  assert.equal(trav.status, 404);
});

// ---------------- 季節メニュー ----------------
import { seasonForDate } from "../server/service.js";

test("日付から季節を判定する（3-5春 / 6-8夏 / 9-11秋 / 12-2冬）", () => {
  const at = (m) => seasonForDate(new Date(2026, m - 1, 15));
  assert.deepEqual([1, 2, 3, 5, 6, 8, 9, 11, 12].map(at),
    ["winter", "winter", "spring", "spring", "summer", "summer", "autumn", "autumn", "winter"]);
});

test("季節を切り替えると、お客様のメニューと注文可能な商品が変わる", async () => {
  try {
    let r = await req("/api/kitchen/settings", { method: "PATCH", key: KEY, body: { seasonMode: "winter" } });
    assert.equal(r.status, 200);
    assert.equal(r.body.season.id, "winter");

    const menu = (await req("/api/menu")).body;
    const ids = menu.items.map((i) => i.id);
    assert.equal(menu.shop.season.id, "winter");
    assert.ok(ids.includes("wi4"), "冬メニューが出る");
    assert.ok(ids.includes("p1"), "通年メニューも出る");
    assert.ok(!ids.includes("au3") && !ids.includes("sp3") && !ids.includes("su2"), "他の季節は出ない");

    // 他の季節の商品は注文できない
    r = await req("/api/orders", { method: "POST", body: validOrder({ lines: [{ itemId: "au3", qty: 1, options: { pastaSize: [0] } }] }) });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /提供していません/);
    r = await req("/api/orders", { method: "POST", body: validOrder({ lines: [{ itemId: "wi4", qty: 1 }] }) });
    assert.equal(r.status, 201);

    // キッチン用メニューには全季節の商品が含まれる
    const all = (await req("/api/kitchen/menu", { key: KEY })).body;
    assert.ok(all.items.some((i) => i.id === "au3"));
    assert.equal(all.seasons.length, 4);

    r = await req("/api/kitchen/settings", { method: "PATCH", key: KEY, body: { seasonMode: "rainy" } });
    assert.equal(r.status, 400);
    assert.equal((await req("/api/kitchen/settings", { method: "PATCH", body: { seasonMode: "summer" } })).status, 401);
  } finally {
    await req("/api/kitchen/settings", { method: "PATCH", key: KEY, body: { seasonMode: "auto" } });
  }
  const menu = (await req("/api/menu")).body;
  assert.equal(menu.shop.season.mode, "auto");
  assert.equal(menu.shop.season.id, seasonForDate());
});

test("旧バージョンのDBは、注文データを残したまま季節メニューに移行される", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "order-mig-"));
  const file = path.join(dir, "orders.db");
  try {
    // v1相当のDBを作る：seasons列なし・季節商品なし・注文あり・価格を独自に変更済み
    let old = openDb(file);
    old.exec("DELETE FROM items WHERE seasons != '[]'");
    old.exec("ALTER TABLE items DROP COLUMN seasons");
    old.exec("ALTER TABLE items DROP COLUMN allergens");
    old.exec("DROP INDEX idx_orders_request");
    old.exec("ALTER TABLE orders DROP COLUMN request_id");
    old.exec("ALTER TABLE orders DROP COLUMN settled_at");
    old.exec("ALTER TABLE orders DROP COLUMN estimated_minutes");
    old.exec("ALTER TABLE order_lines DROP COLUMN done_at");
    old.exec("ALTER TABLE orders DROP COLUMN party_adults");
    old.exec("ALTER TABLE orders DROP COLUMN party_children");
    old.exec("DROP TABLE table_cart_lines");
    old.exec("ALTER TABLE orders DROP COLUMN allergies");
    old.exec("ALTER TABLE order_lines DROP COLUMN allergy_hits");
    old.exec("ALTER TABLE items DROP COLUMN may_contain");
    old.exec("UPDATE items SET price = 1500 WHERE id = 'p1'");
    old.exec(`UPDATE items SET tags = '["季節限定"]' WHERE id = 'd4'`);
    old.exec(`INSERT INTO orders (public_id, order_no, business_date, mode, table_no, payment, status, total, tax, created_at, updated_at)
              VALUES ('x', 1, '2026-01-01', 'eatin', 1, 'レジでお支払い', 'served', 1000, 90, 'now', 'now')`);
    old.exec("PRAGMA user_version = 0");
    old.close();

    const db2 = openDb(file);
    const cols = db2.prepare("PRAGMA table_info(items)").all().map((c) => c.name);
    assert.ok(cols.includes("seasons"));
    assert.equal(db2.prepare("SELECT COUNT(*) n FROM items WHERE seasons != '[]'").get().n, 23);
    assert.equal(db2.prepare("SELECT price FROM items WHERE id = 'p1'").get().price, 1500, "変更済みの価格は上書きしない");
    assert.equal(db2.prepare("SELECT COUNT(*) n FROM orders").get().n, 1, "注文データは残る");
    assert.equal(db2.prepare("PRAGMA user_version").get().user_version, 10);
    assert.equal(db2.prepare("SELECT allergies FROM orders").get().allergies, "[]", "v9: 既存の注文のアレルギーは空");
    assert.ok(db2.prepare("PRAGMA table_info(order_lines)").all().some((c) => c.name === "allergy_hits"), "v9: 品目ごとの重なりの列");
    assert.equal(db2.prepare("SELECT may_contain FROM items WHERE id = 'a5'").get().may_contain, null, "v9: 含む可能性は、未確認（NULL）のまま");
    assert.ok(db2.prepare("PRAGMA table_info(table_cart_lines)").all().some((c) => c.name === "qty"), "v8: テーブルのカート");
    assert.ok(db2.prepare("PRAGMA table_info(order_lines)").all().some((c) => c.name === "done_at"), "v6: 品目ごとのできあがりの列");
    assert.equal(db2.prepare("SELECT tags FROM items WHERE id = 'd4'").get().tags, "[]", "通年のカンノーロから「季節限定」の札を外す");
    const orderCols = db2.prepare("PRAGMA table_info(orders)").all().map((c) => c.name);
    assert.ok(orderCols.includes("request_id") && orderCols.includes("settled_at") && orderCols.includes("estimated_minutes"));
    assert.ok(orderCols.includes("party_adults") && orderCols.includes("party_children"), "v7: 人数の列");
    assert.equal(db2.prepare("SELECT party_adults FROM orders").get().party_adults, null, "既存の注文の人数は空のまま");
    assert.equal(db2.prepare("SELECT allergens FROM items WHERE id = 's1'").get().allergens, '["卵","乳","小麦"]', "既存商品にもアレルギー情報が入る");
    const topping = JSON.parse(db2.prepare("SELECT choices FROM option_groups WHERE key = 'pizzaTopping'").get().choices);
    assert.deepEqual(topping.find((c) => c.name === "半熟卵").allergens, ["卵"]);
    assert.ok(db2.prepare("PRAGMA table_info(table_cart_lines)").all().some((c) => c.name === "owners"), "v10: 入れたスマホの列");
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------- アレルギーをキッチンに伝える（B-044） ----------------
test("伝えたアレルギーが注文に付き、キッチンの品目に重なりが出る", async () => {
  const lines = [
    { itemId: "s1", qty: 1, options: { pastaSize: [0] } }, // 卵・乳・小麦
    { itemId: "p5", qty: 1, options: { pizzaSize: [0], pizzaTopping: [3] } }, // 小麦＋半熟卵（オプション）
    { itemId: "a5", qty: 1 }, // 卵・小麦・えび
    { itemId: "m1", qty: 1, options: { doneness: [1] } },
  ];
  const itemRow = db.prepare("SELECT may_contain FROM items WHERE id = 'm1'").get();
  db.prepare("UPDATE items SET may_contain = ? WHERE id = 'm1'").run('["乳","かに"]');
  try {
    const { status, body } = await req("/api/orders", { method: "POST", body: validOrder({ allergies: ["乳", "卵", "乳"], lines }) });
    assert.equal(status, 201, JSON.stringify(body));
    assert.deepEqual(body.allergies, ["卵", "乳"], "表示の順にそろえ、重複を除く");
    const k = (await req("/api/kitchen/orders?scope=active", { key: KEY })).body.find((o) => o.publicId === body.publicId);
    assert.deepEqual(k.allergies, ["卵", "乳"]);
    assert.deepEqual(k.lines.map((l) => l.allergyHits), [
      { contains: ["卵", "乳"], may: [], unknown: false }, // 伝えた食材をどれも使っている
      { contains: ["卵"], may: [], unknown: true }, // 乳は使っていないが、含む可能性は未確認
      { contains: ["卵"], may: [], unknown: true },
      { contains: [], may: ["乳"], unknown: false }, // お店が確認済み
    ]);
    // 未確認（NULL）と、確認済みでなし（[]）を区別する
    const steak = [{ itemId: "m1", qty: 1, options: { doneness: [1] } }];
    const hit = async () => (await req("/api/orders", { method: "POST", body: validOrder({ allergies: ["卵"], lines: steak }) })).body.lines[0].allergyHits;
    db.prepare("UPDATE items SET may_contain = NULL WHERE id = 'm1'").run();
    assert.deepEqual(await hit(), { contains: [], may: [], unknown: true });
    db.prepare("UPDATE items SET may_contain = '[]' WHERE id = 'm1'").run();
    assert.equal(await hit(), null);
  } finally {
    db.prepare("UPDATE items SET may_contain = ? WHERE id = 'm1'").run(itemRow.may_contain);
  }
});

test("アレルギーを付けない注文は空、テイクアウトでも伝えられ、知らない食材は断る", async () => {
  const none = await req("/api/orders", { method: "POST", body: validOrder() });
  assert.deepEqual(none.body.allergies, []);
  assert.ok(none.body.lines.every((l) => l.allergyHits === null));
  const take = await req("/api/orders", { method: "POST", body: validOrder({ mode: "takeout", tableNo: undefined, allergies: ["卵"] }) });
  assert.equal(take.status, 201);
  assert.deepEqual(take.body.allergies, ["卵"]);
  for (const allergies of ["卵", ["<b>"], [1], { 0: "卵" }, Array(9).fill("卵")]) {
    const r = await req("/api/orders", { method: "POST", body: validOrder({ allergies }) });
    assert.equal(r.status, 400, JSON.stringify(allergies));
    assert.equal(r.body.code, "allergies_invalid");
  }
});

// ---------------- 二重注文の防止 ----------------
test("同じ requestId で再送しても注文は1件だけ作られる", async () => {
  const body = validOrder({ requestId: "retry-test-0001" });
  const first = await req("/api/orders", { method: "POST", body });
  const second = await req("/api/orders", { method: "POST", body });
  assert.equal(first.status, 201);
  assert.equal(second.status, 200, "2回目は既存の注文を返す");
  assert.equal(second.body.publicId, first.body.publicId);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM orders WHERE request_id = ?").get("retry-test-0001").n, 1);
});

// ---------------- 負荷（1日200名の利用を想定） ----------------
// お客様アプリと同じく、requestId を付けて通信エラー時は再送する
async function placeLikeApp(body, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      const r = await req("/api/orders", { method: "POST", body });
      if (r.status < 500) return r;
    } catch (e) {
      if (i >= tries) throw e;
    }
    await new Promise((r) => setTimeout(r, 100 * i));
  }
}

test("200名が同時に注文しても、二重注文・欠番なく全件受け付けられる", async () => {
  const N = 200;
  const before = db.prepare("SELECT COUNT(*) n FROM orders").get().n;
  const start = performance.now();
  const results = await Promise.all(Array.from({ length: N }, (_, i) =>
    placeLikeApp(validOrder({ tableNo: (i % 16) + 1, requestId: `load-${i}-${Date.now()}` }))));
  const ms = performance.now() - start;

  assert.ok(results.every((r) => r.status === 201 || r.status === 200), "全件成功");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM orders").get().n - before, N, "ちょうど200件（二重注文なし）");
  const nos = results.map((r) => r.body.orderNo).sort((a, b) => a - b);
  assert.equal(new Set(nos).size, N, "注文番号の重複なし");
  assert.equal(nos.at(-1) - nos[0], N - 1, "注文番号に欠番なし");
  console.log(`    200件の同時注文: ${Math.round(ms)}ms（平均 ${(ms / N).toFixed(1)}ms/件）`);
});

test("ランチのピーク（50名が同時に注文）を想定した応答時間", async () => {
  const N = 50;
  const times = await Promise.all(Array.from({ length: N }, async (_, i) => {
    const t = performance.now();
    const r = await placeLikeApp(validOrder({ requestId: `peak-${i}-${Date.now()}` }));
    assert.equal(r.status, 201);
    return performance.now() - t;
  }));
  times.sort((a, b) => a - b);
  const p95 = times[Math.floor(N * 0.95) - 1];
  console.log(`    50件同時: 中央値 ${times[N / 2].toFixed(0)}ms / 95% ${p95.toFixed(0)}ms`);
  assert.ok(p95 < 2000, "95%の注文が2秒以内に完了");
});

test("/favicon.ico にお店のアイコンを返す（404にしない）", async () => {
  const res = await fetch(base + "/favicon.ico");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/svg+xml");
  await res.arrayBuffer();
});

test("料理の写真（.webp）は image/webp で返す", async () => {
  const menu = await req("/api/menu");
  const photo = menu.body.items.find((i) => i.image?.endsWith(".webp"));
  assert.ok(photo, "webp の写真がある料理");
  const res = await fetch(base + photo.image);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/webp");
  await res.arrayBuffer();
});

test("売り切れ・受付停止をメニューを開いているお客様にすぐ知らせる（B-023）", async () => {
  // EventSource 以外（Accept が text/event-stream でない）はすぐ断り、接続を残さない
  const plain = await fetch(`${base}/api/menu/events`);
  assert.equal(plain.status, 406);
  assert.equal((await plain.json()).code, "sse_only");

  const ac = new AbortController();
  const sse = await fetch(`${base}/api/menu/events`, { headers: { Accept: "text/event-stream" }, signal: ac.signal });
  assert.equal(sse.status, 200);
  const reader = sse.body.getReader();
  const got = [];
  const reading = (async () => {
    let buf = "";
    const dec = new TextDecoder();
    while (got.length < 3) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
      for (const m of buf.matchAll(/event: menu\ndata: (.+)\n\n/g)) got.push(JSON.parse(m[1]));
      buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
    }
  })();
  await new Promise((r) => setTimeout(r, 50));
  await req("/api/kitchen/items/a1", { method: "PATCH", key: KEY, body: { soldOut: true } });
  await req("/api/kitchen/ordering", { method: "PATCH", key: KEY, body: { paused: true } });
  await req("/api/kitchen/ordering", { method: "PATCH", key: KEY, body: { paused: false } });
  await Promise.race([reading, new Promise((r) => setTimeout(r, 2000))]);
  ac.abort();
  await req("/api/kitchen/items/a1", { method: "PATCH", key: KEY, body: { soldOut: false } });
  assert.deepEqual(got, [{ type: "item", id: "a1", soldOut: true }, { type: "ordering" }, { type: "ordering" }]);
});

// ---------- テーブルのカート（B-043） ----------
test("v9 の DB：途中のカートは残り、入れたスマホは分からない扱いになる（B-072）", async () => {
  const { getTableCart, changeTableCart } = await import("../server/service.js");
  const [fs, os, path] = (await Promise.all(["node:fs", "node:os", "node:path"].map((m) => import(m)))).map((m) => m.default);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "order-app-v9-"));
  try {
    const file = path.join(dir, "orders.db");
    const old = openDb(file);
    old.exec("ALTER TABLE table_cart_lines DROP COLUMN owners");
    old.prepare("INSERT INTO table_cart_lines (table_no, item_id, options, qty, created_at, updated_at) VALUES (5, 'a2', '{}', 2, ?, ?)").run(NOON.toISOString(), NOON.toISOString());
    old.exec("PRAGMA user_version = 9");
    old.close();
    const db2 = openDb(file);
    const A = "aaaaaaaaaaaaaaaa";
    assert.deepEqual(getTableCart(db2, 5, NOON, A).lines, [{ itemId: "a2", options: {}, qty: 2, mine: 0, others: 0 }]);
    changeTableCart(db2, 5, [{ itemId: "a2", options: {}, delta: 1 }], NOON, A);
    assert.deepEqual(getTableCart(db2, 5, NOON, A).lines, [{ itemId: "a2", options: {}, qty: 3, mine: 1, others: 0 }]);
    db2.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("テーブルのカート：2台が同時に足しても両方残り、注文した分だけ差し引かれる", async () => {
  const cart = (n) => req(`/api/tables/${n}/cart`);
  const change = (n, changes, device = "aaaaaaaa") => req(`/api/tables/${n}/cart`, { method: "POST", body: { changes, device } });
  assert.deepEqual((await cart(7)).body, { tableNo: 7, lines: [] });

  // 1台目：カルボナーラ（普通）×1、2台目：同じものを ×2 と、マルゲリータ ラージ×1。選択肢の並びが違っても同じ行
  await change(7, [{ itemId: "s1", options: { pastaSize: [0] }, delta: 1 }]);
  await change(7, [{ itemId: "s1", options: { pastaSize: ["0", 0] }, delta: 2 }, { itemId: "p1", options: { pizzaTopping: [], pizzaSize: [1] }, delta: 1 }], "bbbbbbbb");
  let body = (await cart(7)).body;
  assert.deepEqual(body.lines, [
    { itemId: "s1", options: { pastaSize: [0] }, qty: 3 },
    { itemId: "p1", options: { pizzaSize: [1] }, qty: 1 },
  ]);
  assert.equal((await cart(8)).body.lines.length, 0, "ほかのテーブルには出ない");

  // 減らす：0 になった行は消える。ない行を減らしても何も起きない
  await change(7, [{ itemId: "p1", options: { pizzaSize: [1] }, delta: -5 }, { itemId: "a2", options: {}, delta: -1 }]);
  assert.deepEqual((await cart(7)).body.lines.map((l) => l.itemId), ["s1"]);

  // 注文（sharedCart）：カルボナーラ×2 を頼むと、残りの ×1 だけがカートに残る
  const r = await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 7, sharedCart: true, lines: [{ itemId: "s1", qty: 2, options: { pastaSize: [0] } }] } });
  assert.equal(r.status, 201);
  assert.deepEqual((await cart(7)).body.lines, [{ itemId: "s1", options: { pastaSize: [0] }, qty: 1 }]);
  // sharedCart を付けない注文（テーブルを選んだお客様）はカートに触らない
  await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 7, lines: [{ itemId: "s1", qty: 1, options: { pastaSize: [0] } }] } });
  assert.equal((await cart(7)).body.lines[0].qty, 1);

  // 会計が済むと、そのテーブルのカートは空になる
  await req("/api/kitchen/bills/settle", { method: "POST", key: KEY, body: { orderIds: [r.body.orderNo].map(() => db.prepare("SELECT id FROM orders WHERE public_id = ?").get(r.body.publicId).id) } });
  assert.deepEqual((await cart(7)).body.lines, []);
});

test("テーブルのカート：不正な変更・売り切れ・範囲外のテーブルは断る", async () => {
  const change = (n, changes) => req(`/api/tables/${n}/cart`, { method: "POST", body: { changes } });
  assert.equal((await change(0, [{ itemId: "s1", options: { pastaSize: [0] }, delta: 1 }])).body.code, "table_required");
  assert.equal((await change(999, [{ itemId: "s1", options: { pastaSize: [0] }, delta: 1 }])).body.code, "table_required");
  assert.equal((await req("/api/tables/999/cart")).body.code, "table_required");
  assert.equal((await change(6, [])).body.code, "cart_invalid");
  assert.equal((await change(6, "x")).body.code, "cart_invalid");
  assert.equal((await change(6, [{ itemId: "s1", options: { pastaSize: [0] }, delta: 1.5 }])).body.code, "cart_invalid");
  assert.equal((await change(6, [{ itemId: "s1", options: { pastaSize: [0] }, delta: 0 }])).body.code, "cart_invalid");
  assert.equal((await change(6, [{ itemId: "nope", options: {}, delta: 1 }])).body.code, "cart_invalid");
  assert.equal((await change(6, [{ itemId: "s1", options: {}, delta: 1 }])).body.code, "option_required");
  assert.equal((await change(6, [{ itemId: "s1", options: { pastaSize: [99] }, delta: 1 }])).status, 400);
  assert.equal((await change(6, [{ itemId: "s1", options: { nope: [0] }, delta: 1 }])).status, 400);
  const soldOut = db.prepare("SELECT id FROM items WHERE sold_out = 1 LIMIT 1").get().id;
  assert.equal((await change(6, [{ itemId: soldOut, options: {}, delta: 1 }])).body.code, "sold_out");
  // 失敗した変更は途中まで反映しない
  const mixed = await change(6, [{ itemId: "a2", options: {}, delta: 1 }, { itemId: soldOut, options: {}, delta: 1 }]);
  assert.equal(mixed.status, 409);
  assert.deepEqual((await req("/api/tables/6/cart")).body.lines, []);
  // 1行の数は 99 まで
  await change(6, [{ itemId: "a2", options: {}, delta: 99 }]);
  await change(6, [{ itemId: "a2", options: {}, delta: 5 }]);
  assert.equal((await req("/api/tables/6/cart")).body.lines[0].qty, 99);
  await change(6, [{ itemId: "a2", options: {}, delta: -99 }]);
});

test("テーブルのカート：最後の変更から90分たつと空になる", async () => {
  const { changeTableCart, getTableCart, TABLE_CART_IDLE_MS } = await import("../server/service.js");
  const t0 = new Date(NOON);
  changeTableCart(db, 9, [{ itemId: "a2", options: {}, delta: 2 }], t0);
  assert.equal(getTableCart(db, 9, new Date(t0.getTime() + TABLE_CART_IDLE_MS - 1000)).lines.length, 1);
  assert.equal(getTableCart(db, 9, new Date(t0.getTime() + TABLE_CART_IDLE_MS + 1000)).lines.length, 0);
});

test("テーブルのカート：同じテーブルでメニューを開いているスマホにだけ、変わったことが届く", async () => {
  const open = async (q) => {
    const ac = new AbortController();
    const res = await fetch(`${base}/api/menu/events${q}`, { headers: { Accept: "text/event-stream" }, signal: ac.signal });
    const reader = res.body.getReader();
    const got = [];
    (async () => {
      let buf = "";
      const dec = new TextDecoder();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value);
          for (const m of buf.matchAll(/event: cart\ndata: (.+)\n\n/g)) got.push(JSON.parse(m[1]));
          buf = buf.slice(buf.lastIndexOf("\n\n") + 2);
        }
      } catch { /* 閉じた */ }
    })();
    return { got, close: () => ac.abort() };
  };
  const t4 = await open("?table=4");
  const t5 = await open("?table=5");
  const none = await open("");
  await new Promise((r) => setTimeout(r, 50));
  await req("/api/tables/4/cart", { method: "POST", body: { changes: [{ itemId: "a2", options: {}, delta: 1 }], device: "abcdef12", tag: "11111111" } });
  await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 4, sharedCart: true, device: "abcdef12", tag: "22222222", requestId: "sse-order-0001", lines: [{ itemId: "a2", qty: 1, options: {} }] } });
  await new Promise((r) => setTimeout(r, 150));
  for (const s of [t4, t5, none]) s.close();
  assert.equal(t4.got.length, 2);
  assert.deepEqual(t4.got[0], { tableNo: 4, type: "changed", tag: "11111111" });
  assert.equal(t4.got[1].tag, "22222222");
  // 端末IDは「だれが入れたか」の身元、注文の requestId は送り直すと注文の内容が返る値なので、ほかのスマホに流さない（B-072）
  assert.ok(!/abcdef12|sse-order-0001/.test(JSON.stringify(t4.got)));
  assert.equal(t4.got[1].type, "ordered");
  assert.equal(typeof t4.got[1].orderNo, "number");
  assert.equal(t4.got[1].publicId, undefined, "注文の公開IDは同じテーブルのほかのスマホにも送らない");
  assert.deepEqual(t5.got, []);
  assert.deepEqual(none.got, []);
  assert.deepEqual((await req("/api/tables/4/cart")).body.lines, []);
});

test("テーブルのカート：アレルギーは送ったスマホの分だけが注文に付く（選んだスマホには別に知らせる。B-044）", async () => {
  const pasta = { itemId: "s1", options: { pastaSize: [0] } };
  await req("/api/tables/11/cart", { method: "POST", body: { changes: [{ ...pasta, delta: 2 }], device: "phoneaaa" } });
  const send = (over) => req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 11, sharedCart: true, lines: [{ ...pasta, qty: 1 }], ...over } });
  assert.deepEqual((await send({ device: "phonebbb" })).body.allergies, [], "除外のないスマホから送ると付かない");
  assert.deepEqual((await send({ device: "phoneaaa", allergies: ["卵"] })).body.allergies, ["卵"]);
});

test("テーブルのカート：2台が同じカートを注文しても、2回目は cart_changed で断り二重に注文しない", async () => {
  const pasta = { itemId: "s1", qty: 2, options: { pastaSize: [0] } };
  await req("/api/tables/10/cart", { method: "POST", body: { changes: [{ itemId: "s1", options: { pastaSize: [0] }, delta: 2 }] } });
  const count = () => db.prepare("SELECT COUNT(*) AS n FROM orders WHERE table_no = 10").get().n;
  const before = count();
  const a = await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 10, sharedCart: true, lines: [pasta] } });
  assert.equal(a.status, 201);
  // B は確認の画面を開いたまま、同じパスタ×2 を送る
  const b = await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 10, sharedCart: true, lines: [pasta] } });
  assert.equal(b.status, 409);
  assert.equal(b.body.code, "cart_changed");
  assert.equal(count(), before + 1, "注文は1件だけ（断った注文は作らない）");
  // カートに残っている分より多く頼んでも断る（一部だけ差し引かない）
  await req("/api/tables/10/cart", { method: "POST", body: { changes: [{ itemId: "s1", options: { pastaSize: [0] }, delta: 1 }, { itemId: "a2", options: {}, delta: 1 }] } });
  const c = await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 10, sharedCart: true, lines: [{ itemId: "a2", qty: 1, options: {} }, pasta] } });
  assert.equal(c.body.code, "cart_changed");
  assert.deepEqual((await req("/api/tables/10/cart")).body.lines.map((l) => [l.itemId, l.qty]), [["s1", 1], ["a2", 1]]);
  await req("/api/tables/10/cart", { method: "POST", body: { changes: [{ itemId: "s1", options: { pastaSize: [0] }, delta: -1 }, { itemId: "a2", options: {}, delta: -1 }] } });
});

test("テーブルのカート：だれが入れたかを、自分の分とほかのスマホの分に分けて返す（B-072）", async () => {
  const A = "aaaaaaaaaaaaaaaa", B = "bbbbbbbbbbbbbbbb", C = "cccccccccccccccc";
  const pasta = { itemId: "s1", options: { pastaSize: [0] } };
  const change = (device, delta, line = pasta) => req("/api/tables/14/cart", { method: "POST", body: { device, changes: [{ ...line, delta }] } });
  const see = async (device) => {
    const res = await fetch(`${base}/api/tables/14/cart`, { headers: { "X-Device-Id": device } });
    const text = await res.text();
    for (const id of [A, B, C]) assert.ok(!text.includes(id), "端末IDは返さない");
    return JSON.parse(text).lines.map((l) => [l.qty, l.mine, l.others]);
  };
  const first = (await change(A, 2)).body.lines[0];
  assert.deepEqual([first.qty, first.mine, first.others], [2, 2, 0], "変えた応答にも付く");
  await change(B, 1);
  await change(C, 1);
  assert.deepEqual(await see(A), [[4, 2, 2]]);
  assert.deepEqual(await see(B), [[4, 1, 3]]);
  assert.deepEqual(await see("dddddddddddddddd"), [[4, 0, 4]]);
  // 端末IDなし・形の違うIDでは、今までどおりの形
  assert.deepEqual((await req("/api/tables/14/cart")).body.lines, [{ ...pasta, qty: 4 }]);
  assert.deepEqual(await see("__proto__"), [[4, undefined, undefined]]);

  // 減らすと、減らしたスマホの分から先に引く。自分の分より多く減らすと、ほかのスマホの分（多い順）へ
  await change(B, -2);
  assert.deepEqual(await see(A), [[2, 1, 1]]);
  assert.deepEqual(await see(B), [[2, 0, 2]]);
  assert.deepEqual(await see(C), [[2, 1, 1]]);

  // A が2つ注文する間に B が1つ足した → 残りの1つは B の分
  await change(B, 1);
  await req("/api/orders", { method: "POST", body: { mode: "eatin", tableNo: 14, sharedCart: true, device: A, lines: [{ ...pasta, qty: 1 }] } });
  assert.deepEqual(await see(A), [[2, 0, 2]], "注文した分は、送ったスマホの分から引く");

  // 端末IDのない変更は「分からない分」：どちらにも数えない。減らすときは、ほかのスマホの分より先に引く
  await change(undefined, 1);
  assert.deepEqual(await see(A), [[3, 0, 2]]);
  await change(A, -1);
  assert.deepEqual(await see(A), [[2, 0, 2]]);
  await change(A, -2);
  assert.deepEqual(await see(A), []);

  // 99 で止まったときも、合計は数を超えない
  await change(A, 98); await change(B, 5);
  assert.deepEqual(await see(A), [[99, 98, 1]]);
  await change(A, -99);
});

test("テーブルのカート：同じ requestId の送り直しは、もう一度足さない", async () => {
  const body = { changes: [{ itemId: "a2", options: {}, delta: 2 }], requestId: "0123456789abcdef" };
  assert.equal((await req("/api/tables/11/cart", { method: "POST", body })).body.lines[0].qty, 2);
  assert.equal((await req("/api/tables/11/cart", { method: "POST", body })).body.lines[0].qty, 2, "応答が届かず送り直しても2のまま");
  assert.equal((await req("/api/tables/11/cart", { method: "POST", body: { ...body, requestId: "fedcba9876543210" } })).body.lines[0].qty, 4);
  // 別のテーブルでは同じ requestId でも別の変更
  assert.equal((await req("/api/tables/12/cart", { method: "POST", body })).body.lines[0].qty, 2);
  for (const n of [11, 12]) await req(`/api/tables/${n}/cart`, { method: "POST", body: { changes: [{ itemId: "a2", options: {}, delta: -99 }] } });
});

test("テーブルのカート：壊れた要求はテーブルの回数制限に数えない（ほかのお客様のテーブルを止められない）", async () => {
  const s2 = createApp({ db, kitchenKey: KEY, clock: () => NOON, limits: { cartPerTable: 2 } });
  await new Promise((r) => s2.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${s2.address().port}/api/tables/13/cart`;
  const post = (body) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.status);
  try {
    for (let i = 0; i < 5; i++) assert.equal(await post({ changes: [] }), 400);
    assert.equal(await post({ changes: [{ itemId: "a2", options: {}, delta: 1 }] }), 200);
    assert.equal(await post({ changes: [{ itemId: "a2", options: {}, delta: -1 }] }), 200);
    assert.equal(await post({ changes: [{ itemId: "a2", options: {}, delta: 1 }] }), 429);
  } finally {
    s2.closeStreams();
    await new Promise((r) => s2.close(r));
  }
});
