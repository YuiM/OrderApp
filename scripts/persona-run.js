#!/usr/bin/env node
// ペルソナテストの台本：docs/personas.md の5人が API で注文し、キッチンが売り切れ・受付停止・調理を行う。
// 画面を1件ずつ操作する代わりに、決まった確かめごとをまとめて流し、短い結果だけを出す（トークンの節約）。
// 見た目・検索・タップのしやすさは画面でしか分からないので、persona-test の「手で触る」部分で見る。
//
//   node scripts/persona-run.js --url=http://localhost:3117 --key=<KITCHEN_KEY> [オプション]
//
//   --personas=P1,P3  試す人（既定：P1〜P5 の全員）
//   --orders=10       1人あたりの注文数
//   --json=<file>     1件ごとの記録を JSON で保存する（結果に問題があったときだけ読む）
//
// 本番の店舗では実行しないこと（注文・売り切れ・受付停止を実際に変える）。テスト用の DB で動かす。

import crypto from "node:crypto";
import fs from "node:fs";

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, ...v] = a.replace(/^--/, "").split("=");
  return [k, v.length ? v.join("=") : "true"];
}));
const BASE = (args.url || "http://localhost:3117").replace(/\/$/, "");
const KEY = args.key || process.env.KITCHEN_KEY;
const ORDERS = Math.max(1, Number(args.orders ?? 10));
const WHO = (args.personas || "P1,P2,P3,P4,P5").split(",").map((s) => s.trim().toUpperCase());
if (!KEY) { console.error("--key=<KITCHEN_KEY> が必要です"); process.exit(2); }
if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(BASE)) {
  console.error("テスト用のサーバー（localhost）だけを対象にしてください"); process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const int = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const KITCHEN = { "X-Kitchen-Key": KEY };

const problems = []; // 直すべきこと（終了コード1）
const notes = [];    // 気づいたこと（バックログの候補）
const log = [];      // 1件ごとの記録（--json）
const problem = (who, text) => problems.push(`${who}：${text}`);
const notice = (who, text) => { if (!notes.includes(`${who}：${text}`)) notes.push(`${who}：${text}`); };
const codesSeen = new Set();

async function call(method, path, body, headers = {}) {
  const h = { ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    return { status: 0, data: { error: String(e.message || e) } };
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (data?.code) codesSeen.add(data.code);
  if (res.status >= 500) problem("サーバー", `${method} ${path} が ${res.status}：${data?.error || text.slice(0, 80)}`);
  return { status: res.status, data };
}

// ---------- メニュー ----------
let MENU;
const item = (id) => MENU.items.find((x) => x.id === id);
function unitPrice(line) {
  let p = item(line.itemId).price;
  for (const [g, picks] of Object.entries(line.options || {})) for (const i of picks) p += MENU.optionGroups[g].choices[i].price;
  return p;
}
const expectedTotal = (lines) => lines.reduce((s, l) => s + unitPrice(l) * l.qty, 0);
/** 必須の選択肢を埋める。big のときはサイズ・量を大きいほうにする */
function line(it, qty = 1, big = false) {
  const options = {};
  for (const g of it.options) {
    const grp = MENU.optionGroups[g];
    if (grp.required) {
      const def = Math.max(0, grp.choices.findIndex((c) => c.default));
      options[g] = [big ? grp.choices.length - 1 : def];
    } else if (big && grp.type !== "single" && Math.random() < 0.5) {
      options[g] = [int(0, grp.choices.length - 1)];
    }
  }
  return { itemId: it.id, qty, options };
}

// ---------- 静的な確かめ（英語表記・エラー文言） ----------
function staticChecks() {
  for (const it of MENU.items) {
    if (!it.en?.name || !it.en?.desc) problem("P2 英語", `${it.id}「${it.name}」に英語の名前・説明がない（server/content-en.js）`);
  }
  for (const [g, grp] of Object.entries(MENU.optionGroups)) {
    if (!grp.en?.name || (grp.en.choices || []).length !== grp.choices.length) problem("P2 英語", `選択肢「${grp.name}」（${g}）の英語がそろっていない`);
  }
  for (const r of MENU.callReasons || []) if (!r.en) problem("P2 英語", `呼び出し「${r.name}」に英語がない`);
}
function i18nChecks() {
  let src = "";
  try { src = fs.readFileSync(new URL("../public/i18n.js", import.meta.url), "utf8"); } catch { return; }
  // ordering_closed は closed.<reason>（paused・before_open など）で訳している（public/app.js の closedText）
  const own = { ordering_closed: ["closed.paused"] };
  for (const code of codesSeen) {
    if (own[code]?.every((k) => src.split(`"${k}"`).length - 1 >= 2)) continue;
    const n = src.split(`"err.${code}"`).length - 1;
    if (n < 2) notice("文言", `エラー code「${code}」の err.${code} が i18n.js に${n ? "片方の言語だけ" : "ない"}（サーバーの日本語の文がそのまま出る）`);
  }
}

// ---------- キッチン ----------
async function setSoldOut(id, soldOut) {
  const r = await call("PATCH", `/api/kitchen/items/${id}`, { soldOut }, KITCHEN);
  if (r.status !== 200) problem("キッチン", `売り切れ設定 ${id}=${soldOut} が ${r.status}`);
}
async function setPaused(paused) {
  const body = paused ? { paused, message: "ただいま厨房が混み合っています。5分ほどお待ちください" } : { paused };
  const r = await call("PATCH", "/api/kitchen/ordering", body, KITCHEN);
  if (r.status !== 200) problem("キッチン", `受付の${paused ? "停止" : "再開"}が ${r.status}`);
}
/** お客様向けの注文には内部の id がないので、キッチンの一覧から探す */
async function kitchenId(order) {
  const r = await call("GET", "/api/kitchen/orders?scope=active", undefined, KITCHEN);
  return (r.data || []).find((o) => o.publicId === order.publicId)?.id;
}
async function advance(order, who) {
  order.id ??= await kitchenId(order);
  if (!order.id) { problem(who, `No.${order.orderNo} がキッチンの一覧に出ない`); return; }
  for (const status of ["cooking", "ready"]) {
    const r = await call("PATCH", `/api/kitchen/orders/${order.id}`, { status }, KITCHEN);
    if (r.status !== 200) { problem(who, `No.${order.orderNo} を ${status} にできない（${r.status}）`); return; }
    const g = await call("GET", `/api/orders/${order.publicId}`);
    if (g.data?.status !== status) problem(who, `No.${order.orderNo} の注文状況が ${status} にならない（${g.data?.status}）`);
  }
}

/** 注文状況のリアルタイム表示：SSE で cooking・ready が届くまでの時間 */
async function sseCheck(order, who) {
  const ctrl = new AbortController();
  const got = new Map();
  const t0 = Date.now();
  const reading = (async () => {
    try {
      const res = await fetch(`${BASE}/api/orders/${order.publicId}/events`, { headers: { Accept: "text/event-stream" }, signal: ctrl.signal });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = /^data: (.*)$/m.exec(chunk)?.[1];
          try { const o = JSON.parse(data); if (o?.status && !got.has(o.status)) got.set(o.status, Date.now() - t0); } catch { /* ping など */ }
        }
      }
    } catch (e) { if (e.name !== "AbortError") problem(who, `注文状況の接続が切れた：${e.message}`); }
  })();
  await sleep(200);
  await advance(order, who);
  for (let i = 0; i < 20 && !got.has("ready"); i++) await sleep(100);
  ctrl.abort(); await reading;
  if (!got.has("ready")) problem(who, `No.${order.orderNo} の「準備完了」が画面にリアルタイムで届かない（SSE）`);
  return got.get("ready");
}

// ---------- ペルソナ ----------
const ALLERGY = ["卵", "乳"];
const PERSONAS = {
  P1: { name: "P1 さくら", table: 3, plan: (k, m) => ({ lines: [line(pick(m.drinks)), ...(k % 3 ? [line(pick(m.food))] : [])] }) },
  P2: { name: "P2 Daniel", table: 8, plan: (k, m) => ({ lines: [line(pick(m.food)), line(pick(m.drinks))], retry: k % 4 === 1 }) },
  P3: { name: "P3 美穂", table: 5,
    plan: (k, m) => ({ lines: [line(pick(m.safe)), line(pick(m.safe))], takeout: k >= ORDERS - 2, pickupLater: k === ORDERS - 1, allergies: ALLERGY }) },
  P4: { name: "P4 健一", table: 12,
    plan: (k, m) => ({ lines: k % 3 === 0
      ? Array.from({ length: int(10, 13) }, () => line(pick(m.food), int(1, 6), true))
      : [line(pick(m.drinks), 6), line(pick(m.food), int(2, 3), true)] }) },
  P5: { name: "P5 恵子", table: 2, plan: (k, m) => ({ lines: [line(pick(m.food))], note: k === 0 ? "ゆっくりで大丈夫です" : "" }) },
};

function hhmmLater(min) {
  const d = new Date(Date.now() + min * 60_000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

async function runPersona(key) {
  const p = PERSONAS[key];
  const avail = MENU.items.filter((i) => !i.soldOut);
  const m = {
    food: avail.filter((i) => i.cat !== "drink"),
    drinks: avail.filter((i) => i.cat === "drink"),
    safe: avail.filter((i) => !(i.allergens || []).some((a) => ALLERGY.includes(a))),
  };
  if (key === "P3" && m.safe.filter((i) => i.cat !== "drink").length < 5) {
    notice(p.name, `卵・乳を除くと料理が ${m.safe.filter((i) => i.cat !== "drink").length} 品しかない`);
  }
  const res = { who: p.name, ok: 0, failed: 0, lines: 0, sseMs: null };

  for (let k = 0; k < ORDERS; k++) {
    const plan = p.plan(k, m);
    let lines = plan.lines;
    const body = () => ({
      mode: plan.takeout ? "takeout" : "eatin",
      tableNo: plan.takeout ? undefined : p.table,
      pickupTime: plan.takeout ? (plan.pickupLater ? hhmmLater(40) : "できあがり次第") : undefined,
      customerName: plan.takeout ? "ミホ" : "", note: plan.note || "", allergies: plan.allergies, lines,
    });
    const rec = { who: p.name, k: k + 1, events: [] };

    // キッチンの出来事：3件目は注文中に売り切れ、6件目は受付の一時停止
    if (k === 2) {
      const target = lines[0].itemId;
      await setSoldOut(target, true);
      const r = await call("POST", "/api/orders", { ...body(), requestId: crypto.randomUUID() });
      if (r.status !== 409 || r.data?.code !== "sold_out" || r.data?.details?.itemId !== target) {
        problem(p.name, `売り切れの商品を注文したとき 409 sold_out にならない（${r.status} ${r.data?.code || ""}）`);
      } else rec.events.push(`売り切れ：${r.data.error}`);
      await setSoldOut(target, false);
    }
    if (k === 5) {
      await setPaused(true);
      const r = await call("POST", "/api/orders", { ...body(), requestId: crypto.randomUUID() });
      if (r.status !== 409 || r.data?.code !== "ordering_closed") problem(p.name, `受付停止中に注文できてしまう／案内が違う（${r.status} ${r.data?.code || ""}）`);
      else rec.events.push(`受付停止：${r.data.error}`);
      await setPaused(false);
    }

    const requestId = crypto.randomUUID();
    const r = await call("POST", "/api/orders", { ...body(), requestId });
    rec.status = r.status;
    rec.items = lines.map((l) => `${item(l.itemId).name}×${l.qty}`).join("、");
    if (r.status !== 201 && r.status !== 200) {
      res.failed++;
      if (r.status === 429) notice("台本", "回数制限（10分あたり：1テーブル20件・1つのIP 120件）にかかった。続けて流すときは、新しい一時フォルダの DB でサーバーを起動し直す");
      problem(p.name, `${k + 1}件目が注文できない（${r.status} ${r.data?.code || ""}）：${r.data?.error || ""}（${rec.items}）`);
      log.push(rec);
      continue;
    }
    const order = r.data;
    rec.orderNo = order.orderNo; rec.total = order.total;
    const exp = expectedTotal(lines);
    if (order.total !== exp) problem(p.name, `No.${order.orderNo} の合計が想定と違う：¥${order.total}（想定 ¥${exp}）`);
    if (!Number.isInteger(order.tax) || order.tax <= 0 || order.tax >= order.total) problem(p.name, `No.${order.orderNo} の税額がおかしい（${order.tax}）`);
    if (!(order.estimatedMinutes > 0)) notice(p.name, "できあがり目安の分数が出ない");
    if (plan.allergies) {
      // 伝えたアレルギーがキッチンに届き、除外して選んだ料理には重なりの注意が付かないこと（B-044）
      const k = (await call("GET", "/api/kitchen/orders?scope=active", undefined, KITCHEN)).data?.find((o) => o.orderNo === order.orderNo);
      if (JSON.stringify(k?.allergies) !== JSON.stringify(plan.allergies)) problem(p.name, `No.${order.orderNo} のアレルギーがキッチンに届かない`);
      if (k?.lines.some((l) => l.allergyHits?.contains.length)) problem(p.name, `No.${order.orderNo} に、除外した食材を使う料理が入っている`);
    }
    if (plan.retry) {
      const again = await call("POST", "/api/orders", { ...body(), requestId });
      if (again.data?.publicId !== order.publicId) problem(p.name, `電波が悪く再送したら別の注文ができた（No.${again.data?.orderNo}）`);
      else rec.events.push("同じ注文の再送 → 二重にならない");
    }
    res.ok++; res.lines += lines.length;

    if (k === 0) res.sseMs = await sseCheck(order, p.name);
    else await advance(order, p.name);
    log.push(rec);
  }

  // 呼び出し：同じ用件を連打しても、呼び出しは1つにまとまる
  const reason = { P1: "water", P2: "order", P3: "cutlery", P4: "bill", P5: "order" }[key];
  const c1 = await call("POST", "/api/calls", { tableNo: p.table, reason });
  if (c1.status >= 400) problem(p.name, `スタッフ呼び出し（${reason}）が ${c1.status}：${c1.data?.error}`);
  const c2 = await call("POST", "/api/calls", { tableNo: p.table, reason });
  if (c2.status !== 200 || c2.data?.id !== c1.data?.id) notice(p.name, `呼び出しを連打したら別の呼び出しになった（${c2.status}）`);

  // 間違えたとき：空のカート
  if (key === "P5") {
    const e = await call("POST", "/api/orders", { mode: "eatin", tableNo: p.table, lines: [], requestId: crypto.randomUUID() });
    if (e.data?.code !== "cart_empty") problem(p.name, `空のカートで注文したときの案内が違う（${e.status} ${e.data?.code || ""}）`);
  }
  return res;
}

async function main() {
  const t0 = Date.now();
  const menu = await call("GET", "/api/menu");
  if (menu.status !== 200) { console.error(`メニューが取れない（${menu.status}）`); process.exit(1); }
  MENU = menu.data;
  staticChecks();

  const results = [];
  for (const key of WHO) {
    if (!PERSONAS[key]) { console.error(`不明なペルソナ：${key}`); continue; }
    results.push(await runPersona(key)); // 売り切れ・受付停止が他の人に混ざらないよう1人ずつ
  }
  i18nChecks();

  const calls = await call("GET", "/api/kitchen/calls", undefined, KITCHEN);
  for (const c of calls.data || []) await call("POST", `/api/kitchen/calls/${c.id}/handle`, {}, KITCHEN);

  console.log(`## ペルソナの台本（${((Date.now() - t0) / 1000).toFixed(1)}秒）`);
  console.log("| ペルソナ | 成功 | 失敗 | 平均の品数 | 状況の表示（SSE） |\n|---|---|---|---|---|");
  for (const r of results) {
    console.log(`| ${r.who} | ${r.ok} | ${r.failed} | ${r.ok ? (r.lines / r.ok).toFixed(1) : "-"} | ${r.sseMs == null ? "-" : `${r.sseMs}ms`} |`);
  }
  console.log(`\n## 直すべきこと（${problems.length}）`);
  for (const t of problems.slice(0, 30)) console.log(`- ${t}`);
  if (problems.length > 30) console.log(`- ほか ${problems.length - 30} 件（--json で確かめる）`);
  console.log(`\n## 気づいたこと（${notes.length}）`);
  for (const t of notes) console.log(`- ${t}`);
  if (args.json) fs.writeFileSync(args.json, JSON.stringify({ results, problems, notes, log }, null, 2));
  process.exitCode = problems.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exit(1); });
