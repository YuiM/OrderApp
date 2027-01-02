import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";
import { ITEMS } from "../server/seed.js";
import { estimateMinutes } from "../server/service.js";
import { promptFor } from "../scripts/generate-photos.js";

const KEY = "test-key-123456";
const staff = { "X-Kitchen-Key": KEY };
const noon = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d; };

async function start(options = {}) {
  const db = openDb(":memory:");
  const server = createApp({ db, kitchenKey: KEY, clock: noon, hoursEnforced: true, ...options });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (p, { method = "GET", body, headers = {} } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  return { db, base, req, close: () => new Promise((r) => { server.closeStreams(); server.closeAllConnections?.(); server.close(r); }) };
}
const order = (over = {}) => ({ mode: "eatin", tableNo: 3, lines: [{ itemId: "p1", qty: 1, options: { pizzaSize: [0] } }], ...over });

// ---------------- 料理画像 ----------------
test("全商品にイラスト画像があり、メニューに画像のURLが入る", async (t) => {
  const s = await start(); t.after(s.close);
  const m = (await s.req("/api/menu?")).body;
  for (const id of ITEMS.map((i) => i.id)) {
    assert.ok(fs.existsSync(new URL(`../public/images/dishes/${id}.svg`, import.meta.url)), `${id}.svg がない`);
  }
  const p1 = m.items.find((i) => i.id === "p1");
  assert.match(p1.image, /^\/images\/(dishes\/p1\.svg|photos\/p1\.webp)$/);
  const img = await fetch(s.base + "/images/dishes/p1.svg");
  assert.equal(img.status, 200);
  assert.match(img.headers.get("content-type"), /image\/svg\+xml/);
});

test("写真があれば、イラストより写真を優先する", async (t) => {
  const s = await start(); t.after(s.close);
  const dir = new URL("../public/images/photos/", import.meta.url);
  const file = new URL("zz-test.webp", dir);
  fs.mkdirSync(dir, { recursive: true });
  // 実在しないIDで確認するため、商品を1つ追加して写真を置く
  s.db.prepare(`INSERT INTO items (id, category_id, name, price, sort) VALUES ('zz-test', 'drink', 'テスト', 100, 999)`).run();
  fs.writeFileSync(file, "RIFF");
  t.after(() => fs.rmSync(file, { force: true }));
  const item = (await s.req("/api/menu")).body.items.find((i) => i.id === "zz-test");
  assert.equal(item.image, "/images/photos/zz-test.webp");
  assert.equal(item.imageKind, "photo");
});

test("写真生成のプロンプトは英語の料理名から作り、文字やロゴを入れないよう指示する", () => {
  const p = promptFor(ITEMS.find((i) => i.id === "p1"));
  assert.match(p, /Margherita/);
  assert.match(p, /No text, no logos/);
  assert.match(promptFor(ITEMS.find((i) => i.id === "w3")), /glass/);
  // アレルギー表示で「使っていない」食材を写さない（B-055）
  assert.match(promptFor(ITEMS.find((i) => i.id === "wi1")), /No cheese, cream or butter.*No bread or pasta/);
  assert.doesNotMatch(p, /No cheese/);
});

// ---------------- 英語対応 ----------------
test("メニューに英語の表記が含まれる", async (t) => {
  const s = await start(); t.after(s.close);
  const m = (await s.req("/api/menu")).body;
  assert.ok(m.items.every((i) => i.en?.name && i.en?.desc), "全商品に英語名と説明");
  assert.ok(m.categories.every((c) => c.en));
  assert.deepEqual(m.optionGroups.pizzaSize.en.choices, ["Regular (24cm)", "Large (30cm)"]);
  assert.equal(m.i18n.en.allergens["小麦"], "Wheat");
  assert.ok(m.shop.season.en.title);
  assert.ok(m.callReasons.every((r) => r.en));
});

test("エラーには、画面で翻訳するためのコードが付く", async (t) => {
  const s = await start(); t.after(s.close);
  let r = await s.req("/api/orders", { method: "POST", body: order({ lines: [{ itemId: "d4", qty: 1 }] }) });
  assert.equal(r.body.code, "sold_out");
  assert.equal(r.body.details.itemId, "d4");
  r = await s.req("/api/orders", { method: "POST", body: order({ tableNo: 0 }) });
  assert.equal(r.body.code, "table_required");
  await s.req("/api/kitchen/ordering", { method: "PATCH", body: { paused: true }, headers: staff });
  r = await s.req("/api/orders", { method: "POST", body: order() });
  assert.equal(r.body.code, "ordering_closed");
  assert.equal(r.body.details.reason, "paused");
});

// ---------------- できあがり時間の目安 ----------------
test("できあがり時間の目安は、時間のかかる料理と混雑から計算する", async (t) => {
  assert.equal(estimateMinutes(["drink"], 0), 5);
  assert.equal(estimateMinutes(["drink", "secondo"], 0), 20, "メインは18分 → 5分単位で切り上げ");
  assert.equal(estimateMinutes(["pizza"], 9), 25);

  const s = await start(); t.after(s.close);
  const first = (await s.req("/api/orders", { method: "POST", body: order() })).body;
  assert.equal(first.estimatedMinutes, 15, "ピッツァ12分 → 15分");
  for (let i = 0; i < 8; i++) await s.req("/api/orders", { method: "POST", body: order({ tableNo: 4 + (i % 4) }) });
  const busy = (await s.req("/api/orders", { method: "POST", body: order() })).body;
  assert.ok(busy.estimatedMinutes > first.estimatedMinutes, "混んでいると長くなる");
  assert.ok((await s.req("/api/menu")).body.shop.queueMinutes > 0);
});

test("ドリンクだけの注文には、厨房の混雑による待ち時間を足さない", async (t) => {
  assert.equal(estimateMinutes(["drink"], 30), 5, "ビール1本は混んでいても約5分");
  assert.equal(estimateMinutes(["drink", "drink"], 30), 5);
  assert.equal(estimateMinutes(["drink", "pasta"], 30), 45, "料理が入っていれば混雑を足す（12分＋30分）");
  assert.equal(estimateMinutes(["dolce"], 30), 40, "ドルチェは厨房で作るので混雑を足す");

  const s = await start(); t.after(s.close);
  for (let i = 0; i < 25; i++) await s.req("/api/orders", { method: "POST", body: order({ tableNo: 1 + (i % 16) }) });
  assert.equal((await s.req("/api/menu")).body.shop.queueMinutes, 30, "ランチのピーク：混雑は上限の30分");
  const beer = (await s.req("/api/orders", { method: "POST", body: order({ tableNo: 8, lines: [{ itemId: "w4", qty: 1 }] }) })).body;
  assert.equal(beer.estimatedMinutes, 5, "ドリンクだけなら約5分");
  const pizza = (await s.req("/api/orders", { method: "POST", body: order({ tableNo: 9 }) })).body;
  assert.equal(pizza.estimatedMinutes, 45, "ピッツァは12分＋混雑30分");
});

// ---------------- スタッフ呼び出し ----------------
test("お客様がスタッフを呼び、キッチンで対応済みにできる", async (t) => {
  const s = await start(); t.after(s.close);
  const r = await s.req("/api/calls", { method: "POST", body: { tableNo: 5, reason: "water" } });
  assert.equal(r.status, 201);
  // 同じ用件の連打は1件にまとめる
  const again = await s.req("/api/calls", { method: "POST", body: { tableNo: 5, reason: "water" } });
  assert.equal(again.status, 200);
  assert.equal(again.body.id, r.body.id);

  assert.equal((await s.req("/api/kitchen/calls")).status, 401, "一覧はスタッフのみ");
  const open = (await s.req("/api/kitchen/calls", { headers: staff })).body;
  assert.equal(open.length, 1);
  assert.equal(open[0].tableNo, 5);
  assert.equal(open[0].reasonName, "お水");

  const handled = await s.req(`/api/kitchen/calls/${r.body.id}/handle`, { method: "POST", headers: staff });
  assert.ok(handled.body.handledAt);
  assert.equal((await s.req("/api/kitchen/calls", { headers: staff })).body.length, 0);
});

test("スタッフ呼び出しの不正な指定と出しすぎを防ぐ", async (t) => {
  const s = await start(); t.after(s.close);
  assert.equal((await s.req("/api/calls", { method: "POST", body: { tableNo: 99, reason: "water" } })).status, 400);
  assert.equal((await s.req("/api/calls", { method: "POST", body: { tableNo: 1, reason: "dance" } })).status, 400);
  for (const reason of ["water", "cutlery", "order"]) {
    assert.equal((await s.req("/api/calls", { method: "POST", body: { tableNo: 2, reason } })).status, 201);
  }
  const r = await s.req("/api/calls", { method: "POST", body: { tableNo: 2, reason: "bill" } });
  assert.equal(r.status, 429, "未対応が3件あれば、それ以上は受け付けない");
  assert.equal(r.body.code, "call_pending");
});

// ---------------- キッチン：いま作るもの（B-009） ----------------
test("キッチンの「いま作るもの」は新規受付と調理中を料理ごとに合計し、多い順に並べる", async () => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/kitchen-tally.js", import.meta.url), "utf8"), ctx);
  const line = (itemId, name, qty, optionLabel = "") => ({ itemId, name, emoji: "🍝", qty, optionLabel });
  const list = ctx.kitchenTally([
    { id: 1, status: "received", lines: [line("p1", "マルゲリータ", 2, "M"), line("s1", "カルボナーラ", 1)] },
    { id: 2, status: "cooking", lines: [line("p1", "マルゲリータ", 1, "L"), line("p1", "マルゲリータ", 1, "M")] },
    { id: 3, status: "ready", lines: [line("s1", "カルボナーラ", 5)] }, // できあがりは数えない
    { id: 4, status: "cancelled", lines: [line("s1", "カルボナーラ", 3)] },
  ]);
  assert.equal(list.length, 2);
  const [pizza, pasta] = list;
  assert.equal(pizza.itemId, "p1");
  assert.equal(pizza.total, 4);
  assert.equal(pizza.received, 2);
  assert.equal(pizza.cooking, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(pizza.options)), [{ label: "M", qty: 3 }, { label: "L", qty: 1 }]);
  assert.deepEqual(JSON.parse(JSON.stringify(pizza.orderIds)), [1, 2]);
  assert.equal(pasta.total, 1);
  assert.equal(pasta.options.length, 0);
  assert.equal(ctx.kitchenTally([]).length, 0);
  // 品目ごとに「できた」を付けたものは、もう作らないので数えない（B-009 段階2）
  const partly = ctx.kitchenTally([{ id: 5, status: "cooking", lines: [{ ...line("p1", "マルゲリータ", 2), doneAt: "2026-12-10T12:00:00Z" }, line("s1", "カルボナーラ", 1)] }]);
  assert.deepEqual(JSON.parse(JSON.stringify(partly.map((x) => [x.itemId, x.total]))), [["s1", 1]]);
});

test("キッチン画面は「いま作るもの」の集計を読み込み、画面に出す文字を esc() に通す", async (t) => {
  const html = fs.readFileSync(new URL("../public/kitchen.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("kitchen-tally.js") < html.indexOf("kitchen.js\""), "kitchen.js より先に読み込む");
  const s = await start(); t.after(s.close);
  const res = await fetch(s.base + "/kitchen-tally.js");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  const js = fs.readFileSync(new URL("../public/kitchen.js", import.meta.url), "utf8");
  assert.match(js, /esc\(t\.name\)/);
  assert.match(js, /esc\(x\.label\)/);
});

// ---------------- お客様：アレルギーの言葉での検索（B-037） ----------------
test("「卵なし」「egg free」「no dairy」「gluten」は、その食材を使っていない料理の検索として読む", async () => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/allergy-search.js", import.meta.url), "utf8"), ctx);
  const known = ["卵", "乳", "小麦", "えび", "かに", "くるみ", "そば", "落花生"];
  const q = (s) => JSON.parse(JSON.stringify(ctx.allergyQuery(s, known)));
  const free = (s, list, cautions) => assert.deepEqual(q(s), { mode: "free", allergens: list, ...(cautions ? { cautions } : {}) }, s);
  free("卵なし", ["卵"]);
  free("タマゴ抜き", ["卵"]);
  free("乳製品不使用", ["乳"]);
  free("卵と乳なし", ["卵", "乳"]);
  free("卵、乳を使っていない", ["卵", "乳"]);
  free("小麦アレルギー", ["小麦"]);
  free("ナッツが食べられない", ["くるみ", "落花生"], ["nuts"]);
  free("egg free", ["卵"]);
  free("Egg-Free", ["卵"]);
  free("glutenfree", ["小麦"], ["gluten"]);
  free("gluten", ["小麦"], ["gluten"]);
  free("nut free", ["くるみ", "落花生"], ["nuts"]);
  free("wheat free", ["小麦"]);
  free("no dairy", ["乳"]);
  free("non-dairy", ["乳"]);
  free("without eggs and milk", ["卵", "乳"]);
  free("shellfish allergy", ["えび", "かに"]);
  free("allergic to peanuts", ["落花生"]);
  // 食材の名前だけなら「使っている料理」も探す
  assert.deepEqual(q("egg"), { mode: "contains", allergens: ["卵"] });
  assert.deepEqual(q("えび"), { mode: "contains", allergens: ["えび"] });
  // 「アレルギー」だけなら絞り込みの案内
  assert.deepEqual(q("アレルギー"), { help: true });
  assert.deepEqual(q("allergies"), { help: true });
  // アレルギー以外の言葉はふつうの検索にまかせる
  for (const s of ["カルボナーラ", "non-alcoholic", "ノンアル", "なし", "free", "トマト", "pizza no onion", "梨", ""]) {
    assert.equal(ctx.allergyQuery(s, known), null, s);
  }
});

test("「gluten」「nut free」では、8品目の表示にない大麦のビールやピスタチオの料理を外す（B-050）", async () => {
  const vm = await import("node:vm");
  const { EN } = await import("../server/content-en.js");
  const { OPTION_GROUPS } = await import("../server/seed.js");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/allergy-search.js", import.meta.url), "utf8"), ctx);
  const texts = (i) => [i.name, i.desc, ...EN.items[i.id], ...i.options.flatMap((g) => OPTION_GROUPS[g].choices.map((c) => c.name))];
  const hidden = (c) => ITEMS.filter((i) => ctx.allergyCautionHit(c, texts(i))).map((i) => i.id);
  assert.deepEqual(hidden("gluten"), ["w4"], "ビールだけ（ほかの飲み物や料理は外さない）");
  const nuts = hidden("nuts");
  for (const id of ["d3", "s4", "au4", "au6"]) assert.ok(nuts.includes(id), `${id} を外す`);
  for (const id of ["p1", "s1", "d1", "wi1", "w4"]) assert.ok(!nuts.includes(id), `${id} は外さない`);
  assert.equal(ctx.allergyCautionHit("unknown", ["ビール"]), false);
  const i18n = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["asearch.caution.gluten", "asearch.caution.nuts", "share.notCarried", "cart.removeItem"]) assert.equal(i18n.split(`"${k}"`).length - 1, 2, `${k} は日本語と英語`);
});

test("お客様画面はアレルギー検索を app.js より先に読み込み、結果の文字を esc() に通す", async (t) => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("allergy-search.js") > 0 && html.indexOf("allergy-search.js") < html.indexOf("\"app.js\""), "app.js より先に読み込む");
  const s = await start(); t.after(s.close);
  const res = await fetch(s.base + "/allergy-search.js");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /javascript/);
  // 文言は日本語と英語の両方にある
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["asearch.free", "asearch.always", "asearch.already", "asearch.done", "asearch.opt", "asearch.none", "asearch.help"]) {
    assert.equal(src.split(`"${k}"`).length - 1, 2, `${k} が日本語と英語の両方にある`);
  }
});

test("読み上げ（B-018）：カートの数量ボタンに料理名、画面の切り替えで見出しへ、文言は日本語と英語の両方", () => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /id="headerTitle"[^>]*tabindex="-1"/, "見出しにフォーカスを移せる");
  assert.match(html, /id="srStatus"[^>]*role="status"/, "読み上げ用のお知らせ欄がある");
  assert.match(html, /id="qtyValue"[^>]*aria-live="polite"/, "料理の画面の数量の変化を読み上げる");
  assert.match(html, /data-mode="eatin" role="tab" aria-selected="true"/, "選ばれているタブを伝える");
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(js, /data-dec="\$\{idx\}" aria-label="\$\{esc\(t\("qty\.minusItem", \{ name: nm\(item\) \}\)\)\}"/, "減らすボタンに料理名");
  assert.match(js, /data-inc="\$\{idx\}" aria-label="\$\{esc\(t\("qty\.plusItem", \{ name: nm\(item\) \}\)\)\}"/, "増やすボタンに料理名");
  assert.match(js, /if \(changed\) \$\("#headerTitle"\)\.focus/, "画面が変わったら見出しへ");
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["qty.minusItem", "qty.plusItem", "qty.now", "qty.removed", "card.inCart", "bar.viewA11y"]) {
    assert.equal(src.split(`"${k}"`).length - 1, 2, `${k} が日本語と英語の両方にある`);
  }
});

test("数を1タップで選ぶ（B-014）と品目ごとの「できました」（B-040）：画面の部品と、文言は日本語と英語の両方", () => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  for (let n = 1; n <= 6; n++) assert.match(html, new RegExp(`data-pick="${n}"`), `料理の画面に ${n} のボタン`);
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(js, /<select class="qty-select" data-qty="\$\{idx\}" aria-label="\$\{esc\(t\("qty\.select", \{ name: nm\(item\) \}\)\)\}">/, "カートの数は料理名つきの選択");
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["qty.pick", "qty.pickN", "qty.select", "done.lineDone", "done.linesProgress", "done.lineAnnounce"]) {
    assert.equal(src.split(`"${k}"`).length - 1, 2, `${k} が日本語と英語の両方にある`);
  }
});

test("品目ごとの「もう一度」（B-014 段階2）：注文状況の各品目に料理名つきのボタン、カートへ進むバー、文言は日本語と英語の両方", () => {
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(js, /data-again="\$\{i\}" aria-label="\$\{esc\(t\("again\.a11y", \{ name: lineName\(l\), n: l\.qty \}\)\)\}"/, "ボタンに料理名と数");
  assert.match(js, /else if \(d\.again\) againLine\(\+d\.again\)/, "押すとその品目だけカートへ");
  assert.match(js, /addToCart\(l\.itemId, l\.options, l\.qty\)/, "数と選択（サイズ・大盛り）も前と同じ");
  assert.match(js, /\(state\.view === "done" && n === 0\)/, "注文状況でもカートに入っていればカートへ進むバーを出す");
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["again.btn", "again.a11y", "again.added"]) {
    assert.equal(src.split(`"${k}"`).length - 1, 2, `${k} が日本語と英語の両方にある`);
  }
});

// ---------------- お客様：注文の見守り（B-041） ----------------
test("注文の見守り（B-041）：注文状況の画面を離れても、できあがりを最優先に帯へ出し、見守る接続は3件まで", async () => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/order-watch.js", import.meta.url), "utf8"), ctx);
  const { watchTargets, watchSummary } = ctx.orderWatch;
  const now = Date.parse("2026-12-17T12:00:00+09:00");
  const ago = (min) => new Date(now - min * 60_000).toISOString();
  const o = (id, status, min, lines = [{ done: false }]) => ({ publicId: id, orderNo: Number(id.slice(1)), status, createdAt: ago(min), lines });
  const plain = (v) => JSON.parse(JSON.stringify(v));

  // 何もなければ帯は出さない
  assert.equal(watchSummary([], now, []), null);
  assert.equal(watchSummary([o("n1", "served", 5), o("n2", "cancelled", 5)], now, []), null, "提供済み・取り消しは出さない");
  assert.equal(watchSummary([o("n3", "cooking", 200)], now, []), null, "3時間より前の注文は出さない");

  // 調理中：品目ごとの「できました」の数
  const cooking = o("n4", "cooking", 10, [{ done: true }, { done: false }, { done: false }]);
  assert.deepEqual(plain(watchSummary([cooking], now, [])), { order: plain(cooking), kind: "cooking", done: 1, all: 3, others: 0 });

  // できあがりは新しい受付より優先。見たできあがりは帯から外す
  const ready = o("n5", "ready", 20, [{ done: true }, { done: true }]);
  const fresh = o("n6", "received", 1);
  const s = watchSummary([fresh, ready], now, []);
  assert.equal(s.order.publicId, "n5");
  assert.equal(s.kind, "ready");
  assert.equal(s.done, 2);
  assert.equal(s.others, 1);
  assert.equal(watchSummary([fresh, ready], now, ["n5"]).order.publicId, "n6");

  // 見守る接続：開いている注文 → まだ見ていないできあがり → 新しい順の受付・調理中、最大3件
  const many = [o("a1", "received", 1), o("a2", "cooking", 2), o("a3", "received", 3), o("a4", "ready", 4), o("a5", "served", 5)];
  assert.deepEqual(plain(watchTargets(many, now, null, [])), ["a4", "a1", "a2"]);
  assert.deepEqual(plain(watchTargets(many, now, many[4], [])), ["a5", "a4", "a1"], "開いている注文（提供済みで未会計も）は必ず見守る");
  assert.deepEqual(plain(watchTargets(many, now, null, ["a4"])), ["a1", "a2", "a3"]);
  assert.deepEqual(plain(watchTargets([{ ...o("z1", "served", 1), settledAt: ago(0) }], now, null, [])), [], "会計済みは見守らない");
});

test("注文の見守り（B-041）：帯の部品、app.js より先の読み込み、文言は日本語と英語の両方", async (t) => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /<button class="order-watch" id="orderWatch" type="button" hidden>/, "下のバーに帯（ボタン）がある");
  assert.ok(html.indexOf("order-watch.js") > 0 && html.indexOf("order-watch.js") < html.indexOf("\"app.js\""), "app.js より先に読み込む");
  const s = await start(); t.after(s.close);
  const res = await fetch(s.base + "/order-watch.js");
  assert.equal(res.status, 200);
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(js, /syncWatch\(\); \/\/ 注文状況の画面を離れても/, "画面を移っても見守りを続ける");
  assert.doesNotMatch(js, /if \(view !== "done"\) stopLive\(\)/, "注文状況の画面を離れても接続を切らない");
  assert.match(js, /\$\("#orderWatchTitle"\)\.textContent = /, "帯の文字は textContent で入れる");
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["watch.ready", "watch.cooking", "watch.received", "watch.progress", "watch.open", "watch.others", "watch.readyA11y"]) {
    assert.equal(src.split(`"${k}"`).length - 1, 2, `${k} が日本語と英語の両方にある`);
  }
});

// ---------------- お客様：お酒の案内（B-083） ----------------
test("お酒の案内（B-083）：全季節の飲み物でお酒だけを見分け、確認の画面に日英の1行を出す", async () => {
  const vm = await import("node:vm");
  const { ITEMS } = await import("../server/seed.js");
  const { EN } = await import("../server/content-en.js");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/upsell.js", import.meta.url), "utf8"), ctx);
  // 飲み物を足したら、お酒かどうかをここに書く（書かないと落ちる）。見分けは英語の名前と説明なので、書き方しだいで漏れる
  const expected = {
    w1: true, w2: true, w3: true, w4: true, w5: false, w6: false, w7: false, w8: false,
    sp5: true, su5: true, au7: true, wi6: true,
  };
  const withEn = (i) => ({ ...i, en: { name: EN.items[i.id][0], desc: EN.items[i.id][1] } }); // API の返す形と同じ
  const actual = Object.fromEntries(ITEMS.filter((i) => i.cat === "drink")
    .map((i) => [i.id, ctx.upsell.isAlcohol(withEn(i))]));
  assert.deepEqual(actual, expected);
  // 料理（赤ワイン煮込みなど）では出さない
  for (const i of ITEMS.filter((x) => x.cat !== "drink")) {
    assert.equal(ctx.upsell.isAlcohol(withEn(i)), false, i.name);
  }

  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  assert.equal(src.split('"confirm.alcohol"').length - 1, 2, "日本語と英語の両方にある");
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const confirm = app.slice(app.indexOf("function openConfirm()"), app.indexOf("function renderConfirmClosed()"));
  assert.match(confirm, /state\.cart\.some\(\(c\) => window\.upsell\.isAlcohol\(itemById\[c\.id\]\)\)[^\n]*esc\(t\("confirm\.alcohol"\)\)/);
});

// ---------------- お客様：「一緒にいかが？」（B-004） ----------------
test("一緒にいかが？（B-004）：テイクアウトと昼はお酒を勧めず、夜は料理に合うお酒を理由付きで勧める", async (t) => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/upsell.js", import.meta.url), "utf8"), ctx);
  const { suggest, isAlcohol, isSoft } = ctx.upsell;
  const s = await start(); t.after(s.close);
  const menu = await (await fetch(s.base + "/api/menu")).json();
  const items = menu.items;
  const by = (name) => items.find((i) => i.name === name) || assert.fail(`${name} がメニューにない`);
  const ids = (list) => list.map((x) => `${items.find((i) => i.id === x.id).name}:${x.reason}`);
  const alcohol = (list) => list.filter((x) => isAlcohol(items.find((i) => i.id === x.id)));

  // お酒とノンアルコールの見分け
  assert.ok(isAlcohol(by("ペローニ（瓶ビール）")) && isAlcohol(by("ハウスワイン（白）")) && isAlcohol(by("アペロール・スプリッツ")));
  assert.ok(isSoft(by("自家製レモネード")) && isSoft(by("サンペレグリノ")) && !isSoft(by("エスプレッソ")) && !isAlcohol(by("自家製レモネード")));

  // テイクアウト：お酒は勧めない（12-18 美穂：ミネストローネのテイクアウトにホットワインとアペロール）
  const take = suggest(items, [by("カプレーゼ")], { hour: 19, takeout: true });
  assert.equal(alcohol(take).length, 0, `テイクアウトでお酒を勧めた：${ids(take)}`);
  assert.ok(take.some((x) => x.reason === "takeout"), "お持ち帰りの飲み物を勧める");
  // 昼の店内もお酒は勧めない
  const lunch = suggest(items, [by("マルゲリータ")], { hour: 12, takeout: false });
  assert.equal(alcohol(lunch).length, 0, `昼にお酒を勧めた：${ids(lunch)}`);
  assert.deepEqual([...new Set(lunch.map((x) => x.reason))], ["lunch", "dessert"]);

  // 夜の店内：料理に合うお酒を理由付きで、飲まない人にノンアルコールも1つ
  const spicy = suggest(items, [by("アラビアータ")], { hour: 19 });
  assert.equal(items.find((i) => i.id === spicy[0].id).name, "ペローニ（瓶ビール）");
  assert.equal(spicy[0].reason, "spicy");
  assert.ok(spicy.some((x) => x.reason === "soft"), "ノンアルコールも勧める");
  const fish = suggest(items, [by("鮮魚のアクアパッツァ")], { hour: 20 });
  assert.equal(items.find((i) => i.id === fish[0].id).name, "ハウスワイン（白）");
  assert.equal(fish[0].reason, "seafood");
  const steak = suggest(items, [by("タリアータ（牛ステーキ）")], { hour: 20 });
  assert.equal(steak[0].reason, "meat");
  assert.match(items.find((i) => i.id === steak[0].id).en.name, /red wine|mulled|novello/i);

  // 飲み物があれば飲み物は勧めない。ドルチェがあればエスプレッソ、料理がなければ前菜
  const withDrink = suggest(items, [by("マルゲリータ"), by("自家製レモネード")], { hour: 20 });
  assert.ok(withDrink.every((x) => x.reason === "dessert"), `飲み物を重ねて勧めた：${ids(withDrink)}`);
  const sweet = suggest(items, [by("ティラミス"), by("ハウスワイン（赤）")], { hour: 20 });
  assert.equal(ids(sweet)[0], "エスプレッソ:coffee");
  assert.ok(sweet.slice(1).every((x) => x.reason === "snack"), "お酒だけなら「お酒のおともに」前菜");

  // カートにあるもの・勧めてはいけないもの（売り切れ・アレルギー）は出さない。最大4件
  const ok = (i) => i.name !== "ティラミス";
  const night = suggest(items, [by("マルゲリータ")], { hour: 20, ok });
  assert.ok(night.length <= 4 && night.every((x) => items.find((i) => i.id === x.id).name !== "ティラミス"));
  assert.ok(!night.some((x) => items.find((i) => i.id === x.id).name === "マルゲリータ"));
  // 合う組み合わせがないときの理由は、選ばれたお酒そのものから（季節限定なら「季節のお酒」。確認役の指摘 2026-12-18）
  for (const x of suggest(items, [by("カルボナーラ")], { hour: 19 }).filter((y) => isAlcohol(items.find((i) => i.id === y.id)))) {
    const it = items.find((i) => i.id === x.id);
    assert.equal(x.reason, (it.seasons || []).length ? "season" : "popular", `${it.name} の理由`);
  }
  const nonSeasonal = items.filter((i) => !(i.seasons || []).length);
  const first = suggest(nonSeasonal, [by("カルボナーラ")], { hour: 19 })[0];
  assert.equal(first.reason, "popular");
});

test("一緒にいかが？（B-004）：app.js より先に読み込み、理由の文言は日本語と英語の両方", async (t) => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("upsell.js") > 0 && html.indexOf("upsell.js") < html.indexOf("\"app.js\""), "app.js より先に読み込む");
  const s = await start(); t.after(s.close);
  assert.equal((await fetch(s.base + "/upsell.js")).status, 200);
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["spicy", "seafood", "meat", "pizza", "season", "popular", "soft", "lunch", "takeout", "dessert", "coffee", "snack", "starter"]) {
    assert.equal(src.split(`"upsell.why.${k}"`).length - 1, 2, `upsell.why.${k} が日本語と英語の両方にある`);
  }
});

test("メニュー検索（B-042）：2語目以降の英単語も語の先頭として当て、語の途中には当てない", async () => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/search-text.js", import.meta.url), "utf8"), ctx);
  const { normalize, wordsText, hasWord } = ctx.searchText;
  const lemonade = wordsText("自家製レモネード House Lemonade Refreshing lemonade made with Sicilian lemons.");
  assert.ok(hasWord(lemonade, "lemonade"), "House Lemonade に lemonade が当たる");
  const water = wordsText("San Pellegrino Sparkling mineral water (500ml).");
  assert.ok(hasWord(water, "water") && hasWord(water, "mineral"));
  assert.ok(hasWord(wordsText("Panna Cotta"), "cotta"));
  const latte = wordsText("Caffè Latte Espresso with steamed milk.");
  assert.ok(!hasWord(latte, "tea"), "steamed に tea は当たらない");
  assert.ok(hasWord(latte, "caffe"), "アクセント記号を無視する");
  assert.ok(hasWord(wordsText("ハウスワイン（白）"), normalize("ワイン白")), "日本語は区切りを除いて部分一致");
  assert.ok(hasWord(wordsText("ハウスワイン（赤） House Red Wine"), normalize("red wine")), "空白を含む言い方も語の先頭から");
  assert.equal(normalize("カルボナーラ"), normalize("かるぼなーら"));
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("search-text.js") > 0 && html.indexOf("search-text.js") < html.indexOf("\"app.js\""), "app.js より先に読み込む");
});

// ---------------- お客様：人数（B-045） ----------------
test("人数（B-045）：同じテーブルで3時間だけ使い、範囲の外には出さず、お子さま連れにはお酒を勧めない", async (t) => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/party.js", import.meta.url), "utf8"), ctx);
  vm.runInNewContext(fs.readFileSync(new URL("../public/upsell.js", import.meta.url), "utf8"), ctx);
  const { current, normalize, step, forOrder, hasKids, KEEP_MS } = ctx.party;
  const now = Date.parse("2026-12-20T19:00:00+09:00");
  const plain = (v) => JSON.parse(JSON.stringify(v));

  // 同じテーブル・3時間以内だけ。別のテーブル・古いもの・未来の時刻は聞き直す
  assert.deepEqual(plain(current({ table: "5", adults: 2, children: 1, at: now - 60_000 }, "5", now)), { adults: 2, children: 1 });
  assert.equal(current({ table: "5", adults: 2, children: 1, at: now }, "6", now), null);
  assert.equal(current({ table: "5", adults: 2, children: 1, at: now - KEEP_MS }, "5", now), null);
  assert.equal(current({ table: "5", adults: 2, at: now + 60_000 }, "5", now), null);
  assert.equal(current(null, "5", now), null);
  assert.equal(current({ table: "5", adults: 2, at: now }, "", now), null, "QR でなければ使わない");
  assert.deepEqual(plain(current({ table: 5, skipped: true, at: now }, "5", now)), { skipped: true }, "「あとで」も聞き直さない");
  assert.equal(current({ table: "5", adults: 0, at: now }, "5", now), null, "壊れた値は捨てる");
  assert.equal(current({ table: "5", skipped: true, at: now - KEEP_MS }, "5", now), null, "「あとで」も3時間たてば聞き直す");
  assert.deepEqual(plain(current({ table: "5", skipped: true, at: now - KEEP_MS + 1 }, "5", now)), { skipped: true });

  // 呼び出しの用件：お子さま連れだけの用件は、お子さま連れのときだけ先頭に（確認役の指摘 2026-12-20）
  const reasons = [{ id: "water" }, { id: "cutlery" }, { id: "kids", kidsOnly: true }, { id: "bill" }];
  assert.deepEqual(plain(ctx.party.callReasons(reasons, true)).map((r) => r.id), ["kids", "water", "cutlery", "bill"]);
  assert.deepEqual(plain(ctx.party.callReasons(reasons, false)).map((r) => r.id), ["water", "cutlery", "bill"]);
  assert.deepEqual(plain(ctx.party.callReasons(null, true)), []);
  // キッチンの人数：壊れた値は出さない
  assert.deepEqual(plain(ctx.party.kitchenCounts({ adults: 2, children: 1 })), { adults: 2, children: 1 });
  assert.equal(ctx.party.kitchenCounts(null), null);
  assert.equal(ctx.party.kitchenCounts({ adults: "<b>" }), null);

  // 範囲：大人 1〜20、お子さま 0〜20、整数だけ
  assert.equal(normalize({ adults: 0, children: 0 }), null);
  assert.equal(normalize({ adults: 2.5 }), null);
  assert.equal(normalize({ adults: "2" }), null);
  assert.equal(normalize({ adults: 2, children: 21 }), null);
  assert.deepEqual(plain(normalize({ adults: 2 })), { adults: 2, children: 0 });
  assert.deepEqual(plain(step({ adults: 1, children: 0 }, "adults", -1)), { adults: 1, children: 0 }, "大人は1人より減らない");
  assert.deepEqual(plain(step({ adults: 1, children: 0 }, "children", -1)), { adults: 1, children: 0 }, "お子さまは0人より減らない");
  assert.deepEqual(plain(step({ adults: 20, children: 0 }, "adults", 1)), { adults: 20, children: 0 });
  assert.deepEqual(plain(step(null, "children", 1)), { adults: 2, children: 1 }, "最初は大人2名から");
  assert.deepEqual(plain(step({ adults: 2, children: 0 }, "x", 1)), { adults: 2, children: 0 });

  // 注文に付けるのは店内飲食で選んだときだけ
  assert.deepEqual(plain(forOrder({ adults: 3, children: 1 }, true)), { adults: 3, children: 1 });
  assert.equal(forOrder({ adults: 3, children: 1 }, false), undefined);
  assert.equal(forOrder(null, true), undefined);
  assert.ok(hasKids({ adults: 2, children: 1 }) && !hasKids({ adults: 2, children: 0 }) && !hasKids({ skipped: true }));

  // お子さま連れは夜の店内でもお酒を勧めない（理由は「お子さまにも」）
  const s = await start(); t.after(s.close);
  const items = (await (await fetch(s.base + "/api/menu")).json()).items;
  const by = (name) => items.find((i) => i.name === name) || assert.fail(`${name} がメニューにない`);
  for (const dish of ["アラビアータ", "鮮魚のアクアパッツァ", "マルゲリータ"]) {
    const list = ctx.upsell.suggest(items, [by(dish)], { hour: 20, kids: true });
    assert.equal(list.filter((x) => ctx.upsell.isAlcohol(items.find((i) => i.id === x.id))).length, 0, `${dish}：お子さま連れにお酒を勧めた`);
    assert.ok(list.some((x) => x.reason === "kids"), `${dish}：「お子さまにも」の飲み物がない`);
  }
  const grownups = ctx.upsell.suggest(items, [by("アラビアータ")], { hour: 20, kids: false });
  assert.equal(grownups[0].reason, "spicy", "大人だけなら今までどおり");
});

test("人数（B-045）：app.js より先に読み込み、文言は日本語と英語の両方。お子さまの呼び出しは英語付きで目印がある", async (t) => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("party.js") > 0 && html.indexOf("party.js") < html.indexOf("\"app.js\""));
  const khtml = fs.readFileSync(new URL("../public/kitchen.html", import.meta.url), "utf8");
  assert.ok(khtml.indexOf("party.js") > 0 && khtml.indexOf("party.js") < khtml.indexOf("\"kitchen.js\""), "キッチンも kitchen.js より先に読み込む");
  // 画面側が party.js の関数を使っていること（条件を画面側で書き直していない）
  assert.match(fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), /window\.party\.callReasons\(D\.callReasons, kids\)/);
  assert.match(fs.readFileSync(new URL("../public/kitchen.js", import.meta.url), "utf8"), /window\.party\.kitchenCounts\(p\)/);
  const s = await start(); t.after(s.close);
  assert.equal((await fetch(s.base + "/party.js")).status, 200);
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  for (const k of ["party.title", "party.lead", "party.adults", "party.children", "party.unit", "party.ok", "party.later", "party.dec", "party.inc",
    "party.now", "party.summary", "party.summaryKids", "party.change", "party.choose", "party.saved", "party.savedWho", "party.savedKids",
    "err.party_invalid", "upsell.why.kids"]) {
    assert.equal(src.split(`"${k}"`).length - 1, 2, `${k} が日本語と英語の両方にある`);
  }
  const menu = await (await fetch(s.base + "/api/menu")).json();
  const kids = menu.callReasons.find((r) => r.id === "kids");
  assert.ok(kids && kids.en && kids.kidsOnly === true);
  assert.equal(menu.callReasons.filter((r) => r.kidsOnly).length, 1, "お子さま連れだけの用件は1つ");
  const res = await fetch(s.base + "/api/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tableNo: 7, reason: "kids" }) });
  assert.equal(res.status, 201);
});

// ---------------- お客様：テーブルのカート（B-043） ----------------
test("テーブルのカート（B-043）：まだ送っていない変更を重ね、2台の同時の追加が消えない", async () => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/table-cart.js", import.meta.url), "utf8"), ctx);
  const { canonical, keyOf, diff, apply, fromServer, rebase, added, savedBase, carryOver } = ctx.tableCart;
  const plain = (v) => JSON.parse(JSON.stringify(v));

  // 選択肢の並び・重複・空のグループが違っても同じ行（サーバーの比べ方と同じ）
  assert.deepEqual(plain(canonical({ pizzaTopping: [], pizzaSize: [1, "1"] })), { pizzaSize: [1] });
  assert.equal(keyOf("p1", { b: [2, 1], a: [0] }), keyOf("p1", { a: [0], b: [1, 2], c: [] }));
  assert.notEqual(keyOf("p1", { pizzaSize: [0] }), keyOf("p1", { pizzaSize: [1] }));

  const carbo = { id: "s1", opts: { pastaSize: [0] }, qty: 1 };
  const pizza = { id: "p1", opts: { pizzaSize: [1] }, qty: 2 };
  // 増えた・減った・消えた
  assert.deepEqual(plain(diff([carbo], [{ ...carbo, qty: 3 }, pizza])), [
    { itemId: "s1", options: { pastaSize: [0] }, delta: 2 },
    { itemId: "p1", options: { pizzaSize: [1] }, delta: 2 },
  ]);
  assert.deepEqual(plain(diff([carbo, pizza], [pizza])), [{ itemId: "s1", options: { pastaSize: [0] }, delta: -1 }]);
  assert.deepEqual(plain(diff([carbo], [carbo])), []);

  // 0 以下は消える・99 まで・新しい行は後ろ
  assert.deepEqual(plain(apply([carbo], [{ itemId: "s1", options: { pastaSize: [0] }, delta: -5 }])), []);
  assert.equal(apply([carbo], [{ itemId: "s1", options: { pastaSize: [0] }, delta: 500 }])[0].qty, 99);
  assert.deepEqual(plain(apply([carbo], [{ itemId: "a2", options: {}, delta: 1 }])).map((c) => c.id), ["s1", "a2"]);

  // 1台目の手元：サーバー（カルボナーラ1）に、まだ送っていない「ピッツァ2」。
  // その間に2台目がカルボナーラを1つ足した → カルボナーラ2・ピッツァ2 になり、ピッツァはまだ送る分として残る
  const base = fromServer([{ itemId: "s1", options: { pastaSize: [0] }, qty: 1 }]);
  const local = [carbo, pizza];
  const r = rebase([{ itemId: "s1", options: { pastaSize: [0] }, qty: 2 }], base, local);
  assert.deepEqual(plain(r.cart).map((c) => [c.id, c.qty]), [["s1", 2], ["p1", 2]]);
  assert.deepEqual(plain(r.pending), [{ itemId: "p1", options: { pizzaSize: [1] }, delta: 2 }]);
  assert.deepEqual(plain(diff(r.base, r.cart)), plain(r.pending));
  // 2台目が足したものだけを知らせる
  assert.deepEqual(plain(added(local, r.cart)), [{ id: "s1", qty: 1 }]);
  // 手元で消した行は、ほかのスマホが同じ料理を足していても、その分だけ残る
  const r2 = rebase([{ itemId: "s1", options: { pastaSize: [0] }, qty: 3 }], base, []);
  assert.deepEqual(plain(r2.cart).map((c) => [c.id, c.qty]), [["s1", 2]]);

  // 保存した base は同じテーブルのものだけ
  assert.equal(savedBase({ table: "5", lines: [carbo] }, "5").length, 1);
  assert.deepEqual(plain(savedBase({ table: "4", lines: [carbo] }, "5")), []);
  assert.deepEqual(plain(savedBase({ table: "5", lines: [{ id: 1, qty: "x" }] }, "5")), []);
  assert.deepEqual(plain(savedBase(null, "5")), []);

  // 別のテーブルの QR を開いた：前のテーブルに届いている分は持っていかず、まだ送っていない分だけ残す（B-051）
  const over = (saved, table, cart) => { const o = carryOver(saved, table, cart); return [plain(o.cart).map((c) => [c.id, c.qty]), o.dropped]; };
  assert.deepEqual(over({ table: "4", lines: [carbo] }, "5", [carbo]), [[], true]);
  assert.deepEqual(over({ table: "4", lines: [carbo] }, "5", [{ ...carbo, qty: 3 }, pizza]), [[["s1", 2], ["p1", 2]], true]);
  assert.deepEqual(over({ table: "4", lines: [carbo] }, "5", []), [[], false]);
  assert.deepEqual(over({ table: "5", lines: [carbo] }, "5", [carbo]), [[["s1", 1]], false]);
  assert.deepEqual(over(null, "5", [carbo]), [[["s1", 1]], false]);
});

// ---------------- お客様：通信（net.js。B-035・B-056・B-060） ----------------
async function loadNet() {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/net.js", import.meta.url), "utf8"), ctx);
  return ctx.net;
}
const reply = (status, body) => ({ ok: status < 400, status, json: async () => { if (body === undefined) throw new SyntaxError("Unexpected end"); return body; } });

test("通信の失敗・途中で切れた応答は、表示中の言語の文のエラー（status 0）にする（B-035）", async () => {
  const { request } = await loadNet();
  const call = (fetch) => request({ fetch, failedText: () => "通信できませんでした", errorText: (b, st) => `${b.code ?? "-"}:${st}` }, "/api/x", { headers: { "X-A": "1" } });
  await assert.rejects(call(async () => { throw new TypeError("Load failed"); }), { message: "通信できませんでした", status: 0 });
  await assert.rejects(call(async () => reply(200)), { message: "通信できませんでした", status: 0 }); // 成功なのに中身が壊れている
  await assert.rejects(call(async () => reply(502)), { message: "-:502", status: 502 }); // 中継のエラー画面（JSON でない）
  await assert.rejects(call(async () => reply(409, { code: "cart_changed" })), { message: "cart_changed:409", status: 409, code: "cart_changed" });
  let sent;
  const ok = await call(async (p, o) => { sent = { p, ...o }; return reply(200, { a: 1 }); });
  assert.equal(ok.a, 1);
  assert.equal(sent.p, "/api/x");
  assert.deepEqual({ ...sent.headers }, { "Content-Type": "application/json", "X-A": "1" });
});

test("やり直すのは通信の失敗と 5xx だけ。4xx はすぐ返す（B-035）", async () => {
  const { withRetry } = await loadNet();
  const run = async (statuses, tries) => {
    const waits = []; let n = 0;
    const go = () => { const st = statuses[n++]; return st === "ok" ? Promise.resolve("ok") : Promise.reject(Object.assign(new Error("x"), { status: st })); };
    const result = await withRetry(go, { tries, wait: async (ms) => { waits.push(ms); } }).catch((e) => e.status);
    return { result, n, waits };
  };
  assert.deepEqual(await run([0, 503, "ok"]), { result: "ok", n: 3, waits: [600, 1200] });
  assert.deepEqual(await run([0, 0, 0, "ok"]), { result: 0, n: 3, waits: [600, 1200] });
  assert.deepEqual(await run([409, "ok"]), { result: 409, n: 1, waits: [] });
  assert.deepEqual(await run([429, "ok"]), { result: 429, n: 1, waits: [] });
});

test("常時接続：いらないものは閉じ、切れたものは開き直し、つながっているものは二重に開かない（B-056）", async () => {
  const { keepLive } = await loadNet();
  const made = [];
  const create = (name) => { const c = { name, readyState: 1, closed: 0, close() { this.closed++; this.readyState = 2; } }; made.push(c); return c; };
  const conns = new Map();
  keepLive(conns, ["menu"], create);
  keepLive(conns, ["menu"], create); // visibilitychange と pageshow が続けて来ても1本
  assert.equal(made.length, 1);
  keepLive(conns, [], create); // 画面が隠れた
  assert.equal(made[0].closed, 1);
  assert.equal(conns.size, 0);
  keepLive(conns, ["menu", "order"], create); // 戻った
  assert.deepEqual([...conns.keys()], ["menu", "order"]);
  conns.get("menu").readyState = 0; // つなぎ直し中はブラウザに任せる
  conns.get("order").readyState = 2; // ブラウザがあきらめた
  keepLive(conns, ["menu", "order"], create);
  assert.deepEqual(made.map((c) => c.name), ["menu", "menu", "order", "order"]);
});

test("裏のタブは常時接続を閉じ、戻ったらつなぎ直す（B-056：接続6本の上限で新しい画面が真っ白になる）", () => {
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("net.js") > 0 && html.indexOf("net.js") < html.indexOf("\"app.js\""), "app.js より先に読み込む");
  // 常時接続を開くのは、メニューの知らせと注文の見守りの2か所だけ。どちらも画面が隠れている間は開かない
  assert.equal(js.split("new EventSource(").length - 1, 2);
  assert.match(js, /keepLive\(menuLive, document\.hidden \? \[\] : \["menu"\], openMenuLive\)/);
  assert.match(js, /const want = document\.hidden \? \[\] : window\.orderWatch\.watchTargets\(/);
  assert.match(js, /addEventListener\("visibilitychange", syncLive\)/);
  // 隠れたら閉じ、戻ったらつなぎ直してカートも読み直す（この行が欠けると B-056 が戻る）
  assert.match(js, /syncLive = \(\) => \{\s*syncMenuLive\(\);\s*if \(!document\.hidden\) fetchSharedCart\(\);\s*syncWatch\(\);/);
  // メニューが読めたら、どの経路（再読み込み・オンライン復帰）でもテーブルのカートを始める（B-051）
  assert.match(js, /renderAll\(\);\s+startShared\(\);[^\n]*\n\s+return true;/);
});

test("文言：英語は数で単数・複数を分け（B-059）、季節限定への案内は日英にある（B-006）", () => {
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /adult\(s\)|child\(ren\)/);
  // app.js の置き換えの式をそのまま使って、できあがる文を確かめる
  const expr = js.match(/return (s\.replace\(\/\\\{\(\\w\+\)\\\|.*);/)?.[1];
  assert.ok(expr, "app.js に単数・複数の置き換えがある");
  const fill = new Function("s", "vars", `return ${expr};`);
  assert.equal(fill("{a} {a|adult|adults}, {c} {c|child|children}", { a: 2, c: 1 }), "2 adults, 1 child");
  assert.equal(fill("{a} {a|adult|adults}", { a: 1 }), "1 adult");
  assert.equal(fill("合計 {n}点", { n: 3 }), "合計 3点");
  for (const key of ["sec.seasonMore", "form.notePhTakeout"]) assert.equal(src.split(`"${key}"`).length - 1, 2, key);
});

test("確認の画面で受付が止まり、再開の応答の前に閉じても、受付停止の表示が残らない（B-073）", async () => {
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const pick = (re) => app.match(re)[0];
  const src = pick(/  let lastMenuJson = "";\n/) + pick(/  async function loadMenu\([\s\S]*?\n  \}\n/) + pick(/  let orderingCheck = 0;\n  async function checkOrderingInConfirm\(\) \{[\s\S]*?\n  \}\n/);
  const run = (api, state) => new Function("api", "state", `
    let D = null, itemById = {};
    const noop = () => {}, nm = (x) => x?.name, t = (k) => k, EN = () => false, apiWithRetry = api;
    const save = noop, toast = noop, announce = noop, setupShop = noop, renderTabs = noop, renderAllergenFilter = noop, renderMissed = noop,
      renderAll = noop, startShared = noop, renderConfirmClosed = noop, renderOrdering = noop, renderBottomBar = noop;
    ${src}; return { loadMenu, checkOrderingInConfirm, open: () => D.shop.ordering.open };`)(api, state);
  const menu = (open) => ({ items: [], shop: { ordering: { open } } });
  // 停止 → 再開の応答が届く前に閉じる → 閉じたときの読み直しの中身は、最初に読んだものと同じ
  let next = () => Promise.resolve(menu(true));
  const state = { cart: [], confirmOpen: false };
  const a = run(() => next(), state);
  await a.loadMenu();
  state.confirmOpen = true;
  next = () => Promise.resolve(menu(false));
  await a.checkOrderingInConfirm();
  assert.equal(a.open(), false);
  let reply;
  next = () => new Promise((r) => { reply = r; });
  const late = a.checkOrderingInConfirm();
  state.confirmOpen = false;
  next = () => Promise.resolve(menu(true));
  await a.loadMenu({ quiet: true });
  reply(menu(true)); await late;
  assert.equal(a.open(), true, "再開が反映される");
  // 止まったまま閉じて、そのときの読み直しが失敗し、そのあと再開したとき
  state.confirmOpen = true;
  next = () => Promise.resolve(menu(false));
  await a.checkOrderingInConfirm();
  state.confirmOpen = false;
  next = () => Promise.reject(new Error("offline"));
  assert.equal(await a.loadMenu({ quiet: true }), false);
  next = () => Promise.resolve(menu(true));
  await a.loadMenu({ quiet: true });
  assert.equal(a.open(), true);
});

test("だれが入れたか（B-072）：送る前の表示が、サーバーの数え方と同じになる", async () => {
  const vm = await import("node:vm");
  const { nextOwners } = await import("../server/service.js");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/table-cart.js", import.meta.url), "utf8"), ctx);
  const { split } = ctx.tableCart;
  // 自分・ほか2台・分からない分の組み合わせを、0〜増やした数まで総当たりで比べる
  for (let me = 0; me <= 3; me++) for (let b = 0; b <= 2; b++) for (let c = 0; c <= 2; c++) for (let unknown = 0; unknown <= 2; unknown++) {
    const from = me + b + c + unknown;
    const owners = Object.fromEntries(Object.entries({ me, b, c }).filter(([, q]) => q));
    for (let to = 0; to <= from + 2; to++) {
      const after = nextOwners(owners, from, to, "me");
      const others = (after.b || 0) + (after.c || 0);
      const s = split({ qty: from, mine: me, others: b + c }, to);
      assert.deepEqual([s.mine, s.others, s.unknown], [after.me || 0, others, to - (after.me || 0) - others], JSON.stringify({ me, b, c, unknown, to }));
      assert.equal(s.mine + s.others + s.unknown, to);
    }
  }
  assert.deepEqual({ ...split(undefined, 2) }, { mine: 2, others: 0, unknown: 0 }, "まだサーバーに届いていない行は自分の分");
});

test("確認の画面を開いたまま受付が止まる・再開する（B-073）：ボタンと知らせをその場で変える", async () => {
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const src = app.match(/  function renderConfirmClosed\(\) \{[\s\S]*?\n  \}\n  let orderingCheck = 0;\n  async function checkOrderingInConfirm\(\) \{[\s\S]*?\n  \}\n/)[0];
  const el = (id) => ({ id, hidden: true, textContent: "", disabled: false, focus() { document.activeElement = this; } });
  const els = { "#confirmClosed": el("closed"), "#confirmSend": el("send"), "#confirmBack": el("back") };
  const document = { activeElement: els["#confirmSend"] };
  const D = { shop: { ordering: { open: true } } };
  const state = { confirmOpen: true };
  const queue = [];
  const said = [];
  const api = () => new Promise((resolve, reject) => queue.push({ resolve, reject }));
  const check = new Function("lastMenuJson", "D", "state", "api", "$", "document", "t", "closedText", "yen", "cartTotal", "renderOrdering", "renderBottomBar", "announce",
    `${src}; return checkOrderingInConfirm;`)("", D, state, api, (s) => els[s], document, (k) => k, (r) => r, String, () => 100, () => {}, () => {}, (m) => said.push(m));
  const menu = (open) => ({ shop: { ordering: { open, reason: open ? undefined : "paused" } } });

  let p = check(); queue.shift().resolve(menu(false)); await p;
  assert.equal(els["#confirmSend"].disabled, true);
  assert.equal(els["#confirmClosed"].hidden, false);
  assert.equal(document.activeElement.id, "back", "押せなくなったボタンに位置を残さない");
  p = check(); queue.shift().resolve(menu(true)); await p;
  assert.equal(els["#confirmSend"].disabled, false);
  assert.equal(els["#confirmClosed"].hidden, true);
  assert.deepEqual(said, ["ordering.resumed"]);
  // 応答の順が入れ替わっても、あとから聞いたほうを使う。通信の失敗では今のまま
  const p1 = check(), p2 = check();
  queue[1].resolve(menu(false)); await p2; queue[0].resolve(menu(true)); await p1; queue.length = 0;
  assert.equal(els["#confirmSend"].disabled, true);
  p = check(); queue.shift().reject(new Error("x")); await p;
  assert.equal(els["#confirmSend"].disabled, true);
  // 閉じたあとに届いた応答は使わない（閉じたときの読み直しに任せる）
  state.confirmOpen = false;
  p = check(); queue.shift().resolve(menu(true)); await p;
  assert.equal(D.shop.ordering.open, false);
  assert.match(app, /if \(state\.confirmOpen && !document\.hidden\) checkOrderingInConfirm\(\);/);
});

test("テーブルのカート（B-043）：app.js より先に読み込み、文言は日本語と英語の両方", () => {
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("table-cart.js") > 0 && html.indexOf("table-cart.js") < html.indexOf("\"app.js\""));
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /TC\.diff\(shared\.base, state\.cart\)/, "送る変更は table-cart.js で計算する");
  assert.match(app, /e\.code === "cart_changed"/, "先に注文されたときは確認の画面を閉じて今のカートを見せる");
  assert.match(app, /requestId: shared\.req\.id/, "送り直しは同じ requestId");
  assert.match(app, /sentTags\.includes\(data\.tag\)/, "自分の変更は使い捨ての値で見分ける");
  assert.match(app, /e\.status === 429 \|\| e\.status >= 500/, "混雑・不調では手元のカートを消さない");
  const src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8");
  const ctx = { window: {} };
  new Function("window", src)(ctx.window);
  for (const k of ["share.me", "share.others", "share.part", "share.who", "share.sumTitle", "share.sumLine", "share.note", "share.added", "share.ordered", "err.cart_invalid", "err.cart_full", "err.cart_changed"]) {
    assert.ok(ctx.window.I18N.ja[k] && ctx.window.I18N.en[k], k);
  }
});

// ---------------- お客様：「戻る」（nav.js。B-066） ----------------
// ブラウザの履歴のまね。前に別のページがあるタブ（outside）かどうかで、先頭から戻ったときの動きが違う：
// 端末の「戻る」はどちらでもページを離れるが、history.back() は前のページがなければ何も起きない
async function loadApp({ outside = false } = {}) {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/nav.js", import.meta.url), "utf8"), ctx);
  const app = { view: "menu", sheet: false, left: false };
  const list = [null];
  let i = 0, trail;
  const jump = (to) => {
    i = to;
    trail.pop(list[i], { view: app.view, isOpen: app.sheet, close: () => { app.sheet = false; }, go: (v) => { app.view = v; } });
  };
  const history = {
    get state() { return list[i]; },
    pushState(s) { list.splice(++i, list.length, s); },
    replaceState(s) { list[i] = s; },
    back() { if (i > 0) jump(i - 1); else if (outside) app.left = true; },
  };
  const load = () => { trail = ctx.nav.create(history, () => "/"); app.view = "menu"; app.sheet = false; trail.start("menu"); };
  load();
  return Object.assign(app, {
    open() { app.sheet = true; trail.open(app.view); },
    close() { app.sheet = false; }, // ×・カートに追加・注文する
    go(v) { app.view = v; trail.move(v); },
    back() { if (i > 0) jump(i - 1); else app.left = true; }, // 端末の「戻る」
    forward: () => jump(i + 1), top: () => jump(0), reload: load, size: () => list.length,
    now: () => `${app.view}${app.sheet ? "+sheet" : ""}${app.left ? " 離れた" : ""}`,
  });
}

test("「戻る」は、重ねて開いた画面だけを閉じ、注文ページもカートも閉じない（B-066）", async () => {
  const a = await loadApp();
  a.open(); a.back();
  assert.equal(a.now(), "menu", "料理の画面だけが閉じる");
  a.go("cart"); a.open(); a.back();
  assert.equal(a.now(), "cart", "注文確認だけが閉じ、カートに残る");
  a.back();
  assert.equal(a.now(), "menu");
  a.back();
  assert.equal(a.now(), "menu 離れた", "何も開いていなければ、これまでどおりページを離れる");
});

test("×で閉じたあとの履歴は使い回し、開け閉めをくり返してもたまらない（B-066）", async () => {
  const a = await loadApp();
  for (let n = 0; n < 5; n++) { a.open(); a.close(); }
  assert.equal(a.size(), 2);
  a.go("cart");
  assert.equal(a.size(), 2);
  a.open(); a.close(); a.back();
  assert.equal(a.now(), "menu", "1回の「戻る」でカートからメニューへ");

  const b = await loadApp();
  b.go("cart"); b.open(); b.close(); b.go("done"); // 確認 → 注文する → 注文状況
  b.back();
  assert.equal(b.now(), "cart");

  const c = await loadApp({ outside: true });
  c.open(); c.close(); c.back();
  assert.equal(c.now(), "menu 離れた", "前のページがあれば1回で離れる");
  const d = await loadApp();
  d.open(); d.close(); d.back();
  assert.equal(d.now(), "menu", "新しいタブでは history.back() が効かず、離れるのに2回いる（ブラウザの仕様）");
  d.back();
  assert.equal(d.now(), "menu 離れた");
});

test("再読み込み・「進む」・履歴の先頭へ飛んだあとも、「戻る」が狂わない（B-066）", async () => {
  const a = await loadApp({ outside: true });
  for (let n = 0; n < 3; n++) { a.open(); a.reload(); }
  assert.equal(a.size(), 2, "再読み込みをはさんでもたまらない");
  a.back();
  assert.equal(a.now(), "menu 離れた");

  const b = await loadApp();
  b.open(); b.back(); b.forward();
  assert.equal(b.now(), "menu", "「進む」では、閉じた画面は開き直さない");

  const c = await loadApp({ outside: true });
  c.go("cart"); c.go("menu"); c.open(); c.close(); c.top();
  assert.equal(c.now(), "menu", "長押しで先頭を選んだときに、余分に戻ってページを離れない");
});

test("重ねて開く画面はすべて「戻る」に入り、履歴を直接足す場所がほかにない（B-066）", () => {
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("nav.js") > 0 && html.indexOf("nav.js") < html.indexOf("\"app.js\""), "app.js より先に読み込む");
  assert.match(js, /function showSheet\(sel\) \{(?:(?!\n  \})[\s\S])*trail\.open\(state\.view\);\n  \}/);
  assert.equal(js.split("pushState(").length - 1, 0);
  assert.match(js, /addEventListener\("popstate", \(e\) => \{\s*trail\.pop\(e\.state, \{/);
  assert.match(js, /closeSheet\(\);[^\n]*\n\s*openOrder\(order\);/, "送信中に開いた画面は、注文状況へ移る前に閉じる");
});

// ---------------- アレルギーの「含む可能性」とキッチンへの伝達（B-044） ----------------
test("含む可能性：お店が未確認の料理を「なし」と見せず、使っている食材と分けて出す", async () => {
  const vm = await import("node:vm");
  const ctx = {};
  vm.runInNewContext(fs.readFileSync(new URL("../public/allergy-note.js", import.meta.url), "utf8"), ctx);
  const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const { mayState, hits, offKey, tells, forOrder, sortReasons } = ctx.allergyNote;
  assert.equal(mayState({ mayContain: null }), "unknown");
  assert.equal(mayState({}), "unknown");
  assert.equal(mayState({ mayContain: [] }), "none");
  assert.equal(mayState({ mayContain: ["卵"] }), "listed");

  const groups = { top: { choices: [{ name: "a" }, { name: "半熟卵", allergens: ["卵"] }] } };
  const dish = { allergens: ["乳"], mayContain: ["卵", "えび"], options: ["top"] };
  assert.deepEqual(plain(hits(dish, {}, groups, ["卵", "乳"])), { contains: ["乳"], may: ["卵"], unknown: false });
  assert.deepEqual(plain(hits(dish, { top: [1] }, groups, ["卵", "乳"])), { contains: ["卵", "乳"], may: [], unknown: false }, "オプションで使うなら「使っている」");
  assert.deepEqual(plain(hits(dish, {}, groups, [])), { contains: [], may: [], unknown: false });
  // お店が未確認（null）と、確認済みでなし（[]）を区別する。使っている食材だけなら未確認とは言わない
  const with_ = (mayContain) => ({ ...dish, mayContain });
  assert.equal(hits(with_(null), {}, groups, ["卵"]).unknown, true);
  assert.equal(hits(with_([]), {}, groups, ["卵"]).unknown, false);
  assert.equal(hits(with_(null), {}, groups, ["乳"]).unknown, false);
  assert.equal(hits(with_(null), {}, groups, []).unknown, false);

  // 知らないうちにテーブルのカートが減った（ほかのスマホが注文したかもしれない）
  const { decreased } = ctx.allergyNote;
  const a = { key: "a", qty: 2 };
  assert.equal(decreased([a], []), true);
  assert.equal(decreased([a], [{ key: "a", qty: 1 }]), true);
  assert.equal(decreased([a], [{ key: "a", qty: 3 }, { key: "b", qty: 1 }]), false);
  assert.equal(decreased([], [a]), false);

  const known = ["卵", "乳", "小麦"];
  assert.deepEqual(plain(forOrder(["乳", "卵"], "", known)), ["卵", "乳"]);
  assert.equal(forOrder([], "", known), undefined);
  const off = offKey(["乳", "卵"]);
  assert.equal(forOrder(["卵", "乳"], off, known), undefined, "「伝えない」は並び順によらない");
  assert.equal(tells(["卵", "乳", "小麦"], off), true, "食材を変えたら、もう一度「伝える」に戻る");
  // 食材を足して戻しても・注文を送ったあとも「伝えない」が復活しないよう、画面側が印を消す
  const app = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  for (const fn of ["function toggleAllergen(", "function excludeAllergens(", "async function placeOrder("]) {
    const from = app.indexOf(fn);
    assert.ok(from > 0 && app.slice(from, app.indexOf("\n  }\n", from)).includes('store.set("ts_allergy_off", "")'), fn);
  }
  assert.equal(forOrder(["卵", "昔の食材"], "", known).length, 1, "店の一覧にない食材は送らない");

  const rs = [{ id: "water" }, { id: "allergy" }, { id: "bill" }];
  assert.deepEqual(plain(sortReasons(rs, ["卵"])).map((r) => r.id), ["allergy", "water", "bill"]);
  assert.deepEqual(plain(sortReasons(rs, [])).map((r) => r.id), ["water", "allergy", "bill"]);
});

test("アレルギーの伝達：部品の読み込み・文言・「含む可能性」は推測で埋めない", async (t) => {
  const s = await start(); t.after(s.close);
  const html = fs.readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.indexOf("allergy-note.js") > 0 && html.indexOf("allergy-note.js") < html.indexOf("\"app.js\""));
  assert.equal((await fetch(s.base + "/allergy-note.js")).status, 200);
  const i18n = {}; (await import("node:vm")).runInNewContext(fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8"), { window: i18n });
  for (const k of ["may.label", "may.unknown", "may.none", "may.warn", "tell.title", "tell.text", "tell.note", "tell.ask", "tell.open", "tell.label",
    "tell.on", "tell.off", "tell.shared", "may.unknownIn", "may.allItems", "may.warnSearch", "may.unknownSearch", "missed.ordered", "missed.maybe", "missed.ok", "tell.done", "err.allergies_invalid"]) {
    assert.ok(i18n.I18N.ja[k] && i18n.I18N.en[k], k);
  }
  const menu = await (await fetch(s.base + "/api/menu")).json();
  assert.ok(menu.callReasons.some((r) => r.id === "allergy" && r.en));
  assert.ok(menu.items.every((i) => i.mayContain === null || i.mayContain.every((a) => menu.allergens.includes(a))));
  const js = fs.readFileSync(new URL("../public/kitchen.js", import.meta.url), "utf8");
  assert.match(js, /const alJoin = \(as\) => \(as \|\| \[\]\)\.map\(esc\)/);
});

test("「いま作るもの」は、アレルギーを伝えた注文の番号を料理ごとに出す", async () => {
  const ctx = {};
  (await import("node:vm")).runInNewContext(fs.readFileSync(new URL("../public/kitchen-tally.js", import.meta.url), "utf8"), ctx);
  const line = (itemId, extra = {}) => ({ itemId, name: itemId, qty: 1, ...extra });
  const list = ctx.kitchenTally([
    { id: 1, orderNo: 11, status: "received", allergies: ["卵"], lines: [line("s1"), line("s1"), line("p1", { doneAt: "x" })] },
    { id: 2, orderNo: 12, status: "cooking", allergies: [], lines: [line("s1"), line("p1")] },
  ]);
  const nos = Object.fromEntries(list.map((x) => [x.itemId, [...x.allergyNos]]));
  assert.deepEqual(nos, { s1: [11], p1: [] }, "できた品目・アレルギーのない注文は出さない");
});

// ---------------- キッチン：50件でも1画面に（B-070） ----------------
async function tallyLib() {
  const ctx = {};
  (await import("node:vm")).runInNewContext(fs.readFileSync(new URL("../public/kitchen-tally.js", import.meta.url), "utf8"), ctx);
  return ctx;
}

test("キッチンの短い書き方は、基本の量・サイズだけを省き、味・焼き加減と、違う選択は残す", async (t) => {
  const s = await start(); t.after(s.close);
  const groups = (await s.req("/api/kitchen/menu", { headers: staff })).body.optionGroups;
  const short = (await tallyLib()).kitchenShortOptions;
  const opt = (options, optionLabel) => short({ options, optionLabel }, groups);
  assert.equal(opt({ pastaSize: [0], pastaTopping: [] }, "普通（100g）"), "");
  assert.equal(opt({ pastaSize: [0], pastaTopping: [0, 2] }, "普通（100g） / パルミジャーノ追加 / 唐辛子"), "パルミジャーノ追加 / 唐辛子");
  assert.equal(opt({ pastaSize: [1] }, "大盛り（150g）"), "大盛り（150g）");
  assert.equal(opt({ coffeeTemp: [0] }, "ホット"), "");
  assert.equal(opt({ doneness: [1] }, "ミディアムレア"), "ミディアムレア", "焼き加減は既定でも省かない");
  assert.equal(opt({ gelatoFlavor: [0] }, "ピスタチオ"), "ピスタチオ", "味は既定でも省かない");
  // 分からないときは省かない：メニューをまだ読めていない、注文のあとに名前や選択肢が変わった
  assert.equal(short({ options: { pastaSize: [0] }, optionLabel: "普通（100g）" }, null), "普通（100g）");
  assert.equal(opt({ pastaSize: [0] }, "普通（80g）"), "普通（80g）");
  assert.equal(opt({ nakunatta: [0] }, "普通（100g）"), "普通（100g）");
  assert.equal(short({}, groups), "");
});

test("「いま作るもの」は、合計はそのままで、基本と違う選択だけを内訳に出す", async (t) => {
  const s = await start(); t.after(s.close);
  const groups = (await s.req("/api/kitchen/menu", { headers: staff })).body.optionGroups;
  const line = (qty, i, optionLabel) => ({ itemId: "s1", name: "カルボナーラ", qty, options: { pastaSize: [i] }, optionLabel });
  const orders = [{ id: 1, status: "received", lines: [line(3, 0, "普通（100g）"), line(2, 1, "大盛り（150g）")] }];
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const lib = await tallyLib();
  const [c] = lib.kitchenTally(orders, groups);
  assert.equal(c.total, 5);
  assert.deepEqual(plain(c.options), [{ label: "大盛り（150g）", qty: 2 }]);
  assert.equal(lib.kitchenTally(orders)[0].options.length, 2, "選択肢が分からないうちは全部出す");
});

test("詰めて表示でも、アレルギー・ご要望・お名前は隠さず、画面に出す文字を esc() に通す", () => {
  const js = fs.readFileSync(new URL("../public/kitchen.js", import.meta.url), "utf8");
  const dense = js.slice(js.indexOf("function denseTicket"), js.indexOf("const allergyBox"));
  assert.match(dense, /\$\{allergyBox\(o\)\}/);
  assert.match(dense, /esc\(o\.note\)/);
  assert.match(dense, /esc\(o\.customerName\)/);
  assert.match(dense, /esc\(o\.pickupTime\)/);
  assert.match(dense, /partyLabel\(o\.party\)/);
  assert.match(js, /esc\(opt\)/);
});

test("注文状況の料理の行は折り返す（見出しの行だけ折らない）。長い選択で金額が画面の外に出ないように", () => {
  const js = fs.readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../public/styles.css", import.meta.url), "utf8");
  const rules = css.match(/^\.done-detail [^{]*\{[^}]*white-space: nowrap[^}]*\}/gm);
  assert.equal(rules?.length, 1);
  assert.match(rules[0], /^\.done-detail \.line\.info > span:first-child \{/);
  const infos = js.split("\n").filter((l) => l.includes('class="line info'));
  assert.equal(infos.length, 6);
  assert.ok(infos.every((l) => !l.includes("lineName(l)")), "料理の行には付けない");
});

test("kitchen-fill：注文のあるサーバー・キー違いでは何も書かず、--mixed はテイクアウトとお名前も混ぜる", async (t) => {
  const { execFile } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const script = fileURLToPath(new URL("../scripts/kitchen-fill.js", import.meta.url));
  const s = await start({ trustProxy: true, hoursEnforced: false }); t.after(s.close);
  const run = (...a) => new Promise((r) => execFile(process.execPath, [script, `--url=${s.base}`, ...a], (e, out, err) => r({ code: e?.code ?? 0, out: out + err })));
  const all = async () => (await s.req("/api/kitchen/orders?scope=all", { headers: staff })).body;

  const wrong = await run("--key=chigau-key-000000");
  assert.equal(wrong.code, 2, wrong.out);
  assert.equal((await all()).length, 0);

  const ok = await run(`--key=${KEY}`, "--mixed", "--orders=12");
  assert.equal(ok.code, 0, ok.out);
  const first = await all();
  assert.equal(first.length, 12);
  assert.equal(first.filter((o) => o.status === "cooking").length, 6);
  assert.ok(first.some((o) => o.mode === "takeout" && o.customerName));
  assert.ok(first.some((o) => o.allergies.length) && first.some((o) => o.note) && first.some((o) => o.party?.children));

  const again = await run(`--key=${KEY}`, "--orders=12");
  assert.equal(again.code, 2, again.out);
  assert.deepEqual((await all()).map((o) => [o.id, o.status]), first.map((o) => [o.id, o.status]), "2回目は何も変えない");

  // 注文が前の日までのものだけでも、普段使いの DB とみなして書かない
  s.db.prepare("UPDATE orders SET business_date = date('now', 'localtime', '-7 day')").run();
  assert.equal((await all()).length, 0);
  assert.equal((await run(`--key=${KEY}`, "--orders=12")).code, 2);
  assert.equal((await all()).length, 0);
});
