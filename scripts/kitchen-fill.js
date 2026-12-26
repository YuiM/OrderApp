#!/usr/bin/env node
// キッチン画面の見やすさを毎回同じ条件で測るために、決まった50件の注文を入れる（B-047）。
// 乱数を使わないので、何度流しても同じ注文になる。画面での数え方は .claude/skills/persona-test の「3. キッチン画面」。
//
//   node scripts/kitchen-fill.js --url=http://localhost:3117 --key=<KITCHEN_KEY> [オプション]
//
//   --orders=50   入れる件数（古いほうの半分を「調理中」にする）
//   --mixed       既定でない選択・トッピング・アレルギー・ご要望・お子さま・テイクアウトも混ぜる
//                 （既定はすべて既定の選択だけ。数字を前の週と比べるときはこちら）
//
// サーバーは新しい一時フォルダの DB と TRUST_PROXY=true・ORDER_HOURS=off で起動しておく（1件ごとに別のお客様として送るため）。
// 本番の店舗では実行しないこと（注文が実際に入る）。過去30日に注文が1件でもあるサーバーとキー違いでは、何も書かずに止まる。

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, "").split("=");
  return [k, v.length ? v.join("=") : "true"];
}));
const BASE = (args.url || "http://localhost:3117").replace(/\/$/, "");
const KEY = args.key || process.env.KITCHEN_KEY;
const ORDERS = Math.max(1, Math.floor(Number(args.orders ?? 50)) || 50);
const MIXED = args.mixed === "true";
if (!KEY) { console.error("--key=<KITCHEN_KEY> が必要です"); process.exit(2); }
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(BASE)) {
  console.error("テスト用のサーバー（localhost）だけを対象にしてください"); process.exit(2);
}

async function call(method, path, body, headers = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} が ${res.status}：${data?.error || ""}`);
  return data;
}

const staff = { "X-Kitchen-Key": KEY };
// 書き込む前に確かめる：キーが合っているか、注文が1件もない新しい DB か（本物の注文を「調理中」に変えないため）
try {
  // 一覧は営業日ごとなので、きょうの前後と過去30日を見る（開店前の、きょうの注文がまだない普段の DB にも書かない）
  for (let ago = -1; ago <= 30; ago++) {
    const d = new Date(Date.now() - ago * 86400000);
    const date = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    if ((await call("GET", `/api/kitchen/orders?scope=all&date=${date}`, undefined, staff)).length) {
      throw new Error(`すでに注文が入っています（${date}）。新しい一時フォルダの DB で起動し直してください`);
    }
  }
} catch (e) {
  console.error(`何も書き込まずに止めました：${e.message}`); process.exit(2);
}

const menu = await call("GET", "/api/menu");
const { optionGroups } = menu;
const items = menu.items.filter((i) => !i.soldOut);

/** k 件目の j 品目の選択。既定だけ。--mixed のときは、3品に1品だけ最後の選択肢にし、トッピングも足す */
function options(it, k, j) {
  const other = MIXED && (k + j) % 3 === 0;
  const out = {};
  for (const g of it.options) {
    const { choices, required } = optionGroups[g];
    if (required) out[g] = [other ? choices.length - 1 : Math.max(0, choices.findIndex((c) => c.default))];
    else if (other && k % 2) out[g] = [0];
  }
  return out;
}
function order(k) {
  const lines = [];
  for (let j = 0; j < 1 + (k % 4); j++) {
    const it = items[(k * 7 + j * 5) % items.length];
    if (lines.some((l) => l.itemId === it.id)) continue;
    lines.push({ itemId: it.id, qty: 1 + ((k + j) % 3), options: options(it, k, j) });
  }
  const o = { mode: "eatin", tableNo: 1 + (k % menu.shop.tables), lines };
  if (MIXED) {
    if (k % 5 === 0) o.allergies = ["卵", "乳"];
    if (k % 7 === 0) o.note = "取り分けたいので、お皿を2枚お願いします";
    if (k % 6 === 0) o.party = { adults: 2, children: 1 };
    if (k % 8 === 3) {
      delete o.tableNo;
      delete o.party;
      Object.assign(o, { mode: "takeout", pickupTime: "できあがり次第", customerName: "長谷川" });
    }
  }
  return o;
}

for (let k = 0; k < ORDERS; k++) {
  await call("POST", "/api/orders", order(k), { "X-Forwarded-For": `10.0.${k >> 8}.${k & 255}` });
}
const active = (await call("GET", "/api/kitchen/orders?scope=active", undefined, staff)).sort((a, b) => a.id - b.id);
for (const o of active.slice(0, Math.floor(active.length / 2))) await call("PATCH", `/api/kitchen/orders/${o.id}`, { status: "cooking" }, staff);

const lines = active.flatMap((o) => o.lines);
console.log(`注文 ${active.length}件（調理中 ${Math.floor(active.length / 2)}）・品目 ${lines.length}行・料理 ${new Set(lines.map((l) => l.itemId)).size}種`);
