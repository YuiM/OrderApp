#!/usr/bin/env node
// お昼の繁忙期の負荷試験：ペルソナ10人＋その他のお客様が同時に注文し、キッチンが調理を進める。
//
//   node scripts/load-lunch.js --url=http://localhost:3117 --key=<KITCHEN_KEY> [オプション]
//
//   --crowd=30     ペルソナ以外のお客様の人数（ランチのピークの数十名）
//   --speed=30     時間の早送り（30なら、ランチ90分を3分で再現）
//   --ip=wifi      wifi：全員が店の Wi-Fi（同じIP）から注文 ／ mobile：一人ずつ別のIP
//                  （mobile はサーバーを TRUST_PROXY=true で起動し、X-Forwarded-For でIPを分ける）
//   --json=<file>  結果をJSONでも保存する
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
const CROWD = Number(args.crowd ?? 30);
const SPEED = Number(args.speed ?? 30);
const IP_MODE = args.ip || "wifi";
if (!KEY) { console.error("--key=<KITCHEN_KEY> が必要です"); process.exit(2); }
if (/^https?:\/\/(?!localhost|127\.0\.0\.1|\[::1\])/.test(BASE)) {
  console.error("テスト用のサーバー（localhost）だけを対象にしてください"); process.exit(2);
}

const T0 = Date.now();
/** お店の時間（分）→ 実際の待ち時間（ミリ秒） */
const realMs = (shopMinutes) => Math.round((shopMinutes * 60_000) / SPEED);
const shopNow = () => ((Date.now() - T0) * SPEED) / 60_000; // 開店（11:30）からの分
const clock = () => { const m = Math.floor(690 + shopNow()); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---------- 計測 ----------
const stats = new Map(); // ラベル -> { ms: [], codes: {} }
const events = [];       // 時系列のできごと
const problems = [];     // お客様が困ったこと
function record(label, ms, code) {
  const s = stats.get(label) || { ms: [], codes: {} };
  s.ms.push(ms);
  s.codes[code] = (s.codes[code] || 0) + 1;
  stats.set(label, s);
}
const note = (who, text) => events.push({ at: clock(), who, text });
const trouble = (who, kind, text) => { problems.push({ at: clock(), who, kind, text }); note(who, `⚠ ${text}`); };

let ipSeq = 10;
function makeClient(name) {
  const ip = IP_MODE === "mobile" ? `100.64.${Math.floor(ipSeq / 250)}.${(ipSeq++ % 250) + 1}` : null;
  async function call(label, method, path, body, extra = {}) {
    const headers = { ...extra };
    if (ip) headers["X-Forwarded-For"] = ip;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const t = performance.now();
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      record(label, performance.now() - t, "network");
      return { status: 0, data: { error: String(e.message || e) } };
    }
    const text = await res.text();
    record(label, performance.now() - t, res.status);
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  }
  return { name, ip, call };
}

// SSE：fetch のストリームで読む。イベントを受けたら onEvent(type, data)
function openSse(client, path, extra, onEvent) {
  const ctrl = new AbortController();
  const headers = { Accept: "text/event-stream", ...extra };
  if (client.ip) headers["X-Forwarded-For"] = client.ip;
  const done = (async () => {
    try {
      const res = await fetch(BASE + path, { headers, signal: ctrl.signal });
      record(`SSE ${path.startsWith("/api/kitchen") ? "kitchen" : "order"} 接続`, 0, res.status);
      if (!res.ok) return;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const type = /^event: (.*)$/m.exec(chunk)?.[1];
          const data = /^data: (.*)$/m.exec(chunk)?.[1];
          if (type && data) { try { onEvent(type, JSON.parse(data)); } catch { /* ignore */ } }
        }
      }
    } catch (e) {
      if (e.name !== "AbortError") record("SSE 切断", 0, "network");
    }
  })();
  return { close: () => ctrl.abort(), done };
}

// ---------- メニュー ----------
let MENU;
const statusSentAt = new Map(); // `${publicId}:${status}` -> キッチンが変更した時刻
const sseLatency = [];

function lineFor(id, qty = 1, options = {}) { return { itemId: id, qty, options }; }
function expectedTotal(lines) {
  return lines.reduce((sum, l) => {
    const it = MENU.items.find((x) => x.id === l.itemId);
    let unit = it.price;
    for (const [g, picks] of Object.entries(l.options || {})) for (const p of picks) unit += MENU.optionGroups[g].choices[p].price;
    return sum + unit * l.qty;
  }, 0);
}
/** 必須オプション（サイズ・量・焼き加減）を既定の選択肢で埋める */
function withDefaults(line) {
  const it = MENU.items.find((x) => x.id === line.itemId);
  const options = { ...line.options };
  for (const g of it.options) {
    const grp = MENU.optionGroups[g];
    if (grp.required && !options[g]) options[g] = [Math.max(0, grp.choices.findIndex((c) => c.default))];
  }
  return { ...line, options };
}

// ---------- お客様 ----------
async function customer(who, plan) {
  const c = makeClient(who);
  // 画面を開く（QRコード → HTML・JS・CSS・メニュー）
  await Promise.all(["/", "/app.js", "/i18n.js", "/styles.css"].map((p) => c.call("画面のファイル", "GET", p)));
  const menu = await c.call("GET /api/menu", "GET", "/api/menu");
  if (menu.status !== 200) return trouble(who, "menu", `メニューが開けない（${menu.status}）`);
  let sse = null;
  const orders = [];

  for (const step of plan.steps) {
    await sleep(realMs(step.after ?? rand(1, 4)));
    if (step.call) {
      const r = await c.call("POST /api/calls", "POST", "/api/calls", { tableNo: plan.tableNo, reason: step.call });
      if (r.status >= 400) trouble(who, "call", `スタッフ呼び出し（${step.call}）が失敗：${r.status} ${r.data?.error || ""}`);
      else note(who, `🙋 呼び出し：${step.call}`);
      continue;
    }
    if (step.menuAgain) { await c.call("GET /api/menu", "GET", "/api/menu"); continue; }

    let lines = step.lines.map(withDefaults);
    const body = () => ({
      mode: plan.mode, tableNo: plan.mode === "eatin" ? plan.tableNo : undefined,
      pickupTime: plan.mode === "takeout" ? "できあがり次第" : undefined,
      customerName: plan.customerName || "", note: step.note || "", lines,
    });
    let requestId = crypto.randomUUID();
    let order = null;
    for (let attempt = 1; attempt <= 6 && !order; attempt++) {
      const r = await c.call("POST /api/orders", "POST", "/api/orders", { ...body(), requestId });
      if (r.status === 201 || r.status === 200) {
        order = r.data;
        // P2 の電波が悪い場面：応答を受け取れなかったとして、同じIDで再送する
        if (plan.flakyNetwork && attempt === 1) {
          const again = await c.call("POST /api/orders（再送）", "POST", "/api/orders", { ...body(), requestId });
          if (again.data?.publicId !== order.publicId) trouble(who, "duplicate", `再送で別の注文ができた（No.${again.data?.orderNo}）`);
        }
        break;
      }
      const code = r.data?.code;
      if (r.status === 409 && code === "sold_out") {
        const id = r.data?.details?.itemId;
        const name = MENU.items.find((x) => x.id === id)?.name || id;
        note(who, `売り切れ「${name}」をカートから外して再注文`);
        lines = lines.filter((l) => l.itemId !== id);
        if (!lines.length) { trouble(who, "sold_out", `頼みたかった「${name}」が全部売り切れ`); break; }
        requestId = crypto.randomUUID();
      } else if (r.status === 409 && code === "ordering_closed") {
        note(who, `受付停止中の案内を見て待つ：「${r.data?.error}」`);
        await sleep(realMs(2));
      } else if (r.status === 429) {
        trouble(who, "rate_limited", `注文が断られた（429）：「${r.data?.error}」`);
        await sleep(realMs(3));
      } else if (r.status === 0 || r.status >= 500) {
        trouble(who, "server", `通信エラー（${r.status}）→ 同じIDで再送`);
        await sleep(500);
      } else {
        trouble(who, "rejected", `注文できない（${r.status} ${code || ""}）：${r.data?.error}`);
        break;
      }
    }
    if (!order) { trouble(who, "gave_up", "注文をあきらめた"); continue; }

    const exp = expectedTotal(lines);
    if (order.total !== exp) trouble(who, "total", `合計が想定と違う：画面 ¥${order.total} ／ 想定 ¥${exp}`);
    orders.push(order);
    note(who, `注文 No.${String(order.orderNo).padStart(2, "0")}：${lines.length}品 ¥${order.total.toLocaleString()}（目安 ${order.estimatedMinutes}分）`);

    // 注文状況の画面：前の注文の接続を閉じて、新しい注文をリアルタイム表示
    sse?.close();
    sse = openSse(c, `/api/orders/${order.publicId}/events`, {}, (type, o) => {
      if (type !== "status") return;
      const sent = statusSentAt.get(`${o.publicId}:${o.status}`);
      if (sent) { sseLatency.push(Date.now() - sent); statusSentAt.delete(`${o.publicId}:${o.status}`); }
    });
  }
  // 食べ終わるまで状況を見続ける
  await sleep(realMs(plan.stay ?? 20));
  sse?.close();
  return orders;
}

// ---------- ペルソナ10人（docs/personas.md の5人 × 2組） ----------
function personaPlans() {
  const L = lineFor;
  return [
    { who: "P1 さくら（3番）", tableNo: 3, mode: "eatin", start: 2, steps: [
      { lines: [L("w3", 2), L("w6")] },
      { after: 4, menuAgain: true },
      { after: 2, lines: [L("wi2"), L("a1"), L("s4")] },
      { after: 12, lines: [L("w3")] },
      { after: 10, lines: [L("wi5"), L("d1", 2)] },
    ] },
    { who: "P1' さくらの同期（4番）", tableNo: 4, mode: "eatin", start: 3, steps: [
      { lines: [L("w4", 3)] },
      { after: 3, lines: [L("p1", 1, { pizzaSize: [1] }), L("a4"), L("wi1", 3)] },
      { after: 15, lines: [L("w4", 2)] },
    ] },
    { who: "P2 Daniel（8番・英語・電波弱い）", tableNo: 8, mode: "eatin", start: 5, flakyNetwork: true, steps: [
      { lines: [L("w4")] },
      { after: 3, call: "order" },
      { after: 2, lines: [L("p3", 1, { pizzaTopping: [4] }), L("s5")] },
      { after: 20, lines: [L("w4")] },
    ] },
    { who: "P2' 旅行者の友人（9番・英語）", tableNo: 9, mode: "eatin", start: 6, flakyNetwork: true, steps: [
      { lines: [L("w1"), L("a2")] },
      { after: 8, lines: [L("m1", 1, { doneness: [1] })] },
    ] },
    { who: "P3 美穂（5番・卵乳除外）", tableNo: 5, mode: "eatin", start: 8, steps: [
      { lines: [L("p5", 2), L("w6", 2)] },
      { after: 1, call: "cutlery" },
      { after: 25, lines: [L("d3")] , note: "アレルギー：卵・乳" },
    ] },
    { who: "P3' 美穂の帰りのテイクアウト", mode: "takeout", customerName: "モリ", start: 40, steps: [
      { lines: [L("s2", 2), L("wi1")] },
    ] },
    { who: "P4 健一（12番・6人の幹事）", tableNo: 12, mode: "eatin", start: 10, steps: [
      { lines: [L("w4", 6)] },
      { after: 3, lines: [L("a2", 2), L("a4", 2), L("p1", 2, { pizzaSize: [1] }), L("p2", 1, { pizzaSize: [1] }),
        L("s1", 2), L("s3", 1, { pastaSize: [1] }), L("s2", 2), L("m3", 2), L("wi4", 1)] },
      { after: 20, lines: [L("w1", 3), L("w2", 3)] },
      { after: 15, lines: [L("d1", 6), L("w7", 6)] },
      { after: 5, call: "bill" },
    ] },
    { who: "P4' 別部署の幹事（14番・5人）", tableNo: 14, mode: "eatin", start: 12, steps: [
      { lines: [L("w5", 5), L("a5", 2), L("s1", 3), L("s4", 2)] },
      { after: 18, lines: [L("d2", 5)] },
    ] },
    { who: "P5 恵子（2番・文字大きく）", tableNo: 2, mode: "eatin", start: 15, steps: [
      { menuAgain: true },
      { after: 4, call: "order" },
      { after: 3, lines: [L("s1"), L("w8")] },
      { after: 25, lines: [L("d2")] },
    ] },
    { who: "P5' 恵子の夫（2番から追加）", tableNo: 2, mode: "eatin", start: 20, steps: [
      { lines: [L("wi3")] },
    ] },
  ];
}

// その他のお客様：開店から60分の間に来店し、1〜2回注文する（12:00〜12:30がピーク）
function crowdPlans(n) {
  const regular = MENU.items.filter((i) => !i.soldOut); // /api/menu は今の季節の料理だけを返す
  const food = regular.filter((i) => !["drink"].includes(i.cat));
  const drinks = regular.filter((i) => i.cat === "drink");
  return Array.from({ length: n }, (_, k) => {
    const takeout = k % 6 === 5;
    const peak = 30 + (Math.random() - 0.5) * 40; // 開店後10〜50分
    const steps = [{ lines: [lineFor(pick(food).id, 1 + Math.floor(Math.random() * 2)), lineFor(pick(drinks).id)] }];
    if (!takeout && Math.random() < 0.6) steps.push({ after: rand(10, 25), lines: [lineFor(pick(food).id)] });
    return {
      who: `客${k + 1}${takeout ? "（テイクアウト）" : `（${(k % 16) + 1}番）`}`,
      tableNo: (k % 16) + 1, mode: takeout ? "takeout" : "eatin", start: Math.max(0, peak), stay: 10, steps,
    };
  });
}

// ---------- キッチン ----------
async function kitchen(stopAt) {
  const k = makeClient("キッチン");
  const auth = { "X-Kitchen-Key": KEY };
  const board = new Map(); // id -> { order, at: お店の分 }
  let peakActive = 0;
  const sse = openSse(k, "/api/kitchen/events", auth, (type, o) => {
    if (type === "created") {
      board.set(o.id, { order: o, at: shopNow() });
      k.call("GET /api/kitchen/bills", "GET", "/api/kitchen/bills", undefined, auth); // 画面と同じく会計一覧を更新
    }
    if (type === "call") note("キッチン", `呼び出し ${o.tableNo}番：${o.reason}`);
  });
  await k.call("GET /api/kitchen/orders?scope=active", "GET", "/api/kitchen/orders?scope=active", undefined, auth);

  const setStatus = async (o, status) => {
    statusSentAt.set(`${o.publicId}:${status}`, Date.now());
    const r = await k.call("PATCH /api/kitchen/orders/:id", "PATCH", `/api/kitchen/orders/${o.id}`, { status }, auth);
    if (r.status !== 200) trouble("キッチン", "kitchen", `状態変更 ${status} が失敗：${r.status} ${r.data?.error || ""}`);
  };

  const timeline = [
    { at: 25, do: async () => { await k.call("PATCH /api/kitchen/items/:id", "PATCH", "/api/kitchen/items/s1", { soldOut: true }, auth); note("キッチン", "カルボナーラを売り切れに"); } },
    { at: 35, do: async () => { await k.call("PATCH /api/kitchen/ordering", "PATCH", "/api/kitchen/ordering", { paused: true, message: "ただいま厨房が混み合っています。5分ほどお待ちください" }, auth); note("キッチン", "注文の受付を一時停止"); } },
    { at: 40, do: async () => { await k.call("PATCH /api/kitchen/ordering", "PATCH", "/api/kitchen/ordering", { paused: false }, auth); note("キッチン", "受付を再開"); } },
    { at: 60, do: async () => { await k.call("PATCH /api/kitchen/items/:id", "PATCH", "/api/kitchen/items/s1", { soldOut: false }, auth); } },
  ];

  // 調理の進め方：受付から1〜2分で調理中、目安の時間でできあがり、2分で提供
  while (Date.now() < stopAt) {
    const now = shopNow();
    while (timeline.length && timeline[0].at <= now) await timeline.shift().do();
    const tasks = [];
    let active = 0;
    for (const [id, e] of board) {
      const age = now - e.at;
      const o = e.order;
      if (o.status === "received" && age >= rand(1, 2)) { o.status = "cooking"; tasks.push(setStatus(o, "cooking")); }
      else if (o.status === "cooking" && age >= (o.estimatedMinutes || 10)) { o.status = "ready"; tasks.push(setStatus(o, "ready")); }
      else if (o.status === "ready" && age >= (o.estimatedMinutes || 10) + 2) { o.status = "served"; tasks.push(setStatus(o, "served")); board.delete(id); }
      if (["received", "cooking", "ready"].includes(o.status)) active++;
    }
    peakActive = Math.max(peakActive, active);
    // 呼び出しは1分以内に対応する
    const calls = await k.call("GET /api/kitchen/calls", "GET", "/api/kitchen/calls", undefined, auth);
    for (const call of calls.data || []) {
      tasks.push(k.call("POST /api/kitchen/calls/:id/handle", "POST", `/api/kitchen/calls/${call.id}/handle`, {}, auth));
    }
    await Promise.all(tasks);
    // キッチン画面の再読み込み（タブレットの再接続や画面の切り替え）を時々行う
    if (Math.random() < 0.1) await k.call("GET /api/kitchen/orders?scope=active", "GET", "/api/kitchen/orders?scope=active", undefined, auth);
    await sleep(realMs(0.5));
  }
  sse.close();
  return { peakActive };
}

// ---------- 実行 ----------
function pct(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

async function main() {
  MENU = (await (await fetch(BASE + "/api/menu")).json());
  const personas = personaPlans();
  const crowd = crowdPlans(CROWD);
  const all = [...personas, ...crowd];
  const lastStart = Math.max(...all.map((p) => p.start));
  const stopAt = T0 + realMs(lastStart + 75);
  console.log(`お昼の繁忙期：ペルソナ${personas.length}人＋お客様${CROWD}人、IP=${IP_MODE}、早送り×${SPEED}（約${Math.round((stopAt - T0) / 1000)}秒）`);

  const k = kitchen(stopAt);
  const runs = all.map(async (p) => { await sleep(realMs(p.start)); return customer(p.who, p); });
  const results = await Promise.all(runs);
  const { peakActive } = await k;

  // 注文の整合性：注文番号の欠番・重複、件数
  const kc = makeClient("確認");
  const allOrders = (await kc.call("確認", "GET", "/api/kitchen/orders?scope=all", undefined, { "X-Kitchen-Key": KEY })).data || [];
  const nos = allOrders.map((o) => o.orderNo).sort((a, b) => a - b);
  const gaps = nos.filter((n, i) => n !== i + 1);
  const placed = results.flat().filter(Boolean).length;

  const rows = [...stats.entries()].filter(([l]) => l !== "確認").map(([label, s]) => ({
    label, n: s.ms.length, p50: Math.round(pct(s.ms, 50)), p95: Math.round(pct(s.ms, 95)), p99: Math.round(pct(s.ms, 99)),
    max: Math.round(Math.max(...s.ms)), codes: s.codes,
  }));
  const summary = {
    personas: personas.length, crowd: CROWD, ipMode: IP_MODE, speed: SPEED,
    ordersPlaced: placed, ordersOnServer: allOrders.length, orderNoGapsOrDupes: gaps.length,
    peakActiveOrders: peakActive,
    sseLatencyMs: { n: sseLatency.length, p50: Math.round(pct(sseLatency, 50)), p95: Math.round(pct(sseLatency, 95)), max: Math.round(Math.max(0, ...sseLatency)) },
    problems: problems.reduce((m, p) => ((m[p.kind] = (m[p.kind] || 0) + 1), m), {}),
  };

  console.log("\n## 結果");
  console.log(JSON.stringify(summary, null, 2));
  console.log("\n## 応答時間（ms）");
  console.log("| 処理 | 件数 | p50 | p95 | p99 | 最大 | 応答コード |\n|---|---|---|---|---|---|---|");
  for (const r of rows) console.log(`| ${r.label} | ${r.n} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.max} | ${Object.entries(r.codes).map(([c, n]) => `${c}×${n}`).join(" ")} |`);
  console.log("\n## ペルソナのできごと");
  for (const e of events.filter((e) => /^P|キッチン/.test(e.who))) console.log(`${e.at} ${e.who}：${e.text}`);
  if (problems.length) {
    console.log("\n## 困ったこと");
    for (const p of problems) console.log(`${p.at} ${p.who}：[${p.kind}] ${p.text}`);
  }
  if (args.json) fs.writeFileSync(args.json, JSON.stringify({ summary, rows, events, problems }, null, 2));
  const failed = gaps.length || problems.some((p) => ["duplicate", "total", "server"].includes(p.kind));
  process.exitCode = failed ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exit(1); });
