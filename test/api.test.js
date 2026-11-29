import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";

const KEY = "test-key";
let server, base, db;

before(async () => {
  db = openDb(":memory:");
  server = createApp({ db, kitchenKey: KEY, log: () => {} });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }));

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
  payment: "レジでお支払い",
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
    [validOrder({ payment: "現金書留" }), 400, /お支払い/],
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

test("テイクアウト注文ができる", async () => {
  const { status, body } = await req("/api/orders", {
    method: "POST",
    body: validOrder({ mode: "takeout", tableNo: undefined, pickupTime: "18:30" }),
  });
  assert.equal(status, 201);
  assert.equal(body.tableNo, null);
  assert.equal(body.pickupTime, "18:30");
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
