import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  HttpError, getMenu, setSoldOut, createOrder, getOrderByPublicId, toCustomerView, cancelByCustomer, setLineDone,
  listOrders, updateStatus, summary, setSeasonMode, getOrdering, setOrdering,
  listBills, settleOrders, createSession, checkSession, deleteSession, businessDate,
  createCall, listOpenCalls, handleCall,
  tableNoOf, getTableCart, changeTableCart, clearTableCart, checkTableCartRequest, deviceId,
} from "./service.js";
import {
  securityHeaders, RateLimiter, pickEncoding, compress, etagOf, parseCookies, safeEqual,
} from "./http-utils.js";
import { silentLogger } from "./logger.js";

const PUBLIC_DIR = path.resolve(fileURLToPath(new URL("../public", import.meta.url)));
const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};
const COMPRESSIBLE = /^(text\/|application\/(json|manifest\+json|javascript)|image\/svg)/;
const MAX_BODY = 64 * 1024;
const SESSION_COOKIE = "ts_staff";

/**
 * HTTPサーバーを作る。
 * options:
 *   db, kitchenKey            必須
 *   logger                    { info, warn, error }
 *   clock                     () => Date（テスト用に時刻を差し替えられる）
 *   hoursEnforced             営業時間外の注文を断るか
 *   trustProxy, secureCookies 本番のHTTPS・リバースプロキシ向け
 *   sessionHours              スタッフのログイン有効時間
 *   limits                    回数制限の上書き（テスト用）
 */
export function createApp({
  db, kitchenKey, logger = silentLogger, clock = () => new Date(), hoursEnforced = true,
  trustProxy = false, secureCookies = false, sessionHours = 12, limits = {}, limitScale = 1,
}) {
  const startedAt = Date.now();
  const headers = securityHeaders({ hsts: secureCookies });
  const BASE_LIMITS = { ordersPerIp: 120, ordersPerTable: 20, loginPerIp: 10, sseTotal: 2000, ssePerIp: 300, callsPerTable: 10, cartPerIp: 3000, cartPerTable: 600 };
  // limitScale は脆弱性スキャン環境専用（本番では config.js が 1 以外を拒否する）
  const L = {
    ...Object.fromEntries(Object.entries(BASE_LIMITS).map(([k, v]) => [k, Math.round(v * limitScale)])),
    ...limits,
  };
  const orderIpLimiter = new RateLimiter({ limit: L.ordersPerIp, windowMs: 10 * 60_000 });
  const orderTableLimiter = new RateLimiter({ limit: L.ordersPerTable, windowMs: 10 * 60_000 });
  const loginLimiter = new RateLimiter({ limit: L.loginPerIp, windowMs: 10 * 60_000 });
  const callLimiter = new RateLimiter({ limit: L.callsPerTable, windowMs: 10 * 60_000 });
  const cartIpLimiter = new RateLimiter({ limit: L.cartPerIp, windowMs: 10 * 60_000 });
  const cartTableLimiter = new RateLimiter({ limit: L.cartPerTable, windowMs: 10 * 60_000 });
  // カートの変更の再送（応答が届かなかった）を見分ける：「テーブル:requestId」→ 受け付けた時刻。10分・2000件まで（古い順に消す）
  const cartRequests = new Map();
  function rememberCartRequest(key) {
    cartRequests.set(key, Date.now());
    for (const [k, at] of cartRequests) {
      if (cartRequests.size <= 2000 && Date.now() - at <= 10 * 60_000) break;
      cartRequests.delete(k);
    }
  }
  const opts = () => ({ hoursEnforced });

  // ---------- Server-Sent Events ----------
  const clients = new Set(); // {res, ip, kind: 'kitchen' | 'order' | 'menu', publicId?, tableNo?}

  function sseOpen(req, res, meta) {
    const ip = clientIp(req);
    let perIp = 0;
    for (const c of clients) if (c.ip === ip) perIp++;
    if (clients.size >= L.sseTotal || perIp >= L.ssePerIp) {
      throw new HttpError(503, "ただいま接続が混み合っています。しばらくしてから再度お試しください");
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");
    const client = { res, ip, ...meta };
    clients.add(client);
    req.on("close", () => clients.delete(client));
    return client;
  }
  function send(client, event, data) {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  function toKitchen(event, data) {
    for (const c of clients) if (c.kind === "kitchen") send(c, event, data);
  }
  /** メニューの変化（売り切れ・受付の停止と再開・季節）を、メニューを開いているお客様に知らせる（B-023）。
   *  中身は変わった種類だけ。お客様の画面は知らせを受けて /api/menu を読み直す（金額・在庫はサーバーの値を使う） */
  function publishMenu(data) {
    for (const c of clients) if (c.kind === "menu") send(c, "menu", data);
  }
  /** テーブルのカートが変わったことを、同じテーブルでメニューを開いているスマホに知らせる（B-043）。
   *  中身は送らない（受け取ったスマホが /api/tables/{n}/cart を読み直す）。tag は変更ごとの使い捨ての値（送ったスマホが、自分の変更を
   *  読み直さないため）。端末IDは「だれが入れたか」の身元なので、ほかのスマホに送らない（B-072） */
  function publishTableCart(tableNo, data) {
    for (const c of clients) if (c.kind === "menu" && c.tableNo === tableNo) send(c, "cart", { tableNo, ...data });
  }
  const deviceOf = (body) => deviceId(body?.device);
  const tagOf = (body) => deviceId(body?.tag); // 形は端末IDと同じ（16進数8〜64文字）
  function publishOrder(order, event) {
    for (const c of clients) {
      if (c.kind === "kitchen") send(c, event, order);
      else if (c.kind === "order" && c.publicId === order.publicId) send(c, "status", toCustomerView(order));
    }
  }
  const heartbeat = setInterval(() => {
    for (const c of clients) c.res.write(": ping\n\n");
  }, 25000);
  heartbeat.unref();

  // ---------- helpers ----------
  function clientIp(req) {
    if (trustProxy) {
      const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
      if (fwd) return fwd;
    }
    return req.socket.remoteAddress || "unknown";
  }

  function json(req, res, status, body, extra = {}) {
    let data = Buffer.from(JSON.stringify(body));
    const h = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra };
    const enc = data.length > 1024 ? pickEncoding(req) : null;
    if (enc) {
      data = compress(data, enc);
      h["Content-Encoding"] = enc;
      h.Vary = "Accept-Encoding";
    }
    h["Content-Length"] = data.length;
    res.writeHead(status, h);
    res.end(req.method === "HEAD" ? undefined : data);
  }

  function readJson(req) {
    return new Promise((resolve, reject) => {
      const type = req.headers["content-type"] || "";
      if (!type.includes("application/json")) return reject(new HttpError(415, "Content-Type は application/json にしてください"));
      let size = 0;
      const chunks = [];
      req.on("data", (c) => {
        size += c.length;
        if (size > MAX_BODY) { reject(new HttpError(413, "リクエストが大きすぎます")); req.destroy(); return; }
        chunks.push(c);
      });
      req.on("end", () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
        catch { reject(new HttpError(400, "JSONの形式が不正です")); }
      });
      req.on("error", reject);
    });
  }

  function limited(result, message) {
    if (result.ok) return;
    const err = new HttpError(429, message, "rate_limited");
    err.headers = { "Retry-After": String(result.retryAfter) };
    throw err;
  }

  function sessionCookie(value, maxAgeSec) {
    return [
      `${SESSION_COOKIE}=${value}`, "Path=/api/kitchen", "HttpOnly", "SameSite=Strict",
      `Max-Age=${maxAgeSec}`, ...(secureCookies ? ["Secure"] : []),
    ].join("; ");
  }

  /** スタッフ認証：ログインCookie、または X-Kitchen-Key ヘッダー（外部連携・スクリプト用） */
  function requireKitchen(req) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const viaCookie = checkSession(db, token, clock());
    if (!viaCookie && !safeEqual(req.headers["x-kitchen-key"] || "", kitchenKey)) {
      throw new HttpError(401, "ログインが必要です");
    }
    // Cookie認証で状態を変える操作は、同じサイトからのリクエストだけ受け付ける（CSRF対策）
    if (viaCookie && req.method !== "GET" && req.method !== "HEAD") {
      const origin = req.headers.origin;
      if (origin) {
        let host;
        try { host = new URL(origin).host; } catch { host = ""; }
        if (host !== req.headers.host) throw new HttpError(403, "別のサイトからの操作は受け付けません");
      }
    }
  }

  // ---------- 静的ファイル（圧縮・ETag付きでメモリにキャッシュ） ----------
  const staticCache = new Map(); // file -> { mtimeMs, size, type, etag, raw, gzip?, br? }

  function loadStatic(file, stat) {
    const hit = staticCache.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit;
    const raw = fs.readFileSync(file);
    const type = MIME[path.extname(file)] || "application/octet-stream";
    const entry = { mtimeMs: stat.mtimeMs, size: stat.size, type, etag: etagOf(raw), raw };
    staticCache.set(file, entry);
    return entry;
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method Not Allowed");
    // ブラウザが自動で取りに来る /favicon.ico には、お店のアイコン（SVG）を返す
    const alias = { "/": "/index.html", "/kitchen": "/kitchen.html", "/favicon.ico": "/icon.svg" };
    let rel = alias[pathname] || pathname;
    try { rel = decodeURIComponent(rel); } catch { throw new HttpError(400, "URLが不正です"); }
    if (rel.includes("\0")) throw new HttpError(400, "URLが不正です");
    const file = path.resolve(PUBLIC_DIR, "." + rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, "Not Found");
    let stat;
    try { stat = fs.statSync(file); } catch { throw new HttpError(404, "Not Found"); }
    if (!stat.isFile()) throw new HttpError(404, "Not Found");

    const entry = loadStatic(file, stat);
    const h = { "Content-Type": entry.type, ETag: entry.etag, "Cache-Control": "no-cache", Vary: "Accept-Encoding" };
    if (req.headers["if-none-match"] === entry.etag) {
      res.writeHead(304, h);
      return res.end();
    }
    let body = entry.raw;
    const enc = COMPRESSIBLE.test(entry.type) && entry.raw.length > 512 ? pickEncoding(req) : null;
    if (enc) {
      entry[enc] ??= compress(entry.raw, enc, { level: "max" });
      body = entry[enc];
      h["Content-Encoding"] = enc;
    }
    h["Content-Length"] = body.length;
    res.writeHead(200, h);
    res.end(req.method === "HEAD" ? undefined : body);
  }

  // ---------- routes ----------
  async function route(req, res, url) {
    const p = url.pathname;
    const m = req.method;
    const now = clock();
    let match;

    if (p === "/healthz" && (m === "GET" || m === "HEAD")) {
      db.prepare("SELECT 1").get(); // DBが応答しなければ例外 → 500
      return json(req, res, 200, { status: "ok", version: VERSION, uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
    }

    if (!p.startsWith("/api/")) return serveStatic(req, res, p);

    // ===== お客様向け =====
    if (m === "GET" && p === "/api/menu") return json(req, res, 200, getMenu(db, { now, ...opts() }));
    // メニューの変化のリアルタイム配信（B-023）。EventSource 以外（Accept が text/event-stream でない）は
    // 接続を持ち続けずにすぐ断る（検査ツールやリンクの先読みで接続が残らないように）
    if (m === "GET" && p === "/api/menu/events") {
      if (!String(req.headers.accept || "").includes("text/event-stream")) {
        throw new HttpError(406, "このURLは EventSource（text/event-stream）で開いてください", "sse_only");
      }
      // ?table=5 のときは、そのテーブルのカートの変化も届ける（B-043）
      return sseOpen(req, res, { kind: "menu", tableNo: tableNoOf(url.searchParams.get("table") ?? "") });
    }

    // テーブルのカート（B-043）：同じテーブルのスマホ数台で1つのカートを作る
    if ((match = p.match(/^\/api\/tables\/(\d{1,3})\/cart$/))) {
      // 端末IDは、アドレスの記録に残らないようにヘッダーで受け取る（B-072）
      if (m === "GET") return json(req, res, 200, getTableCart(db, match[1], now, deviceId(req.headers["x-device-id"])));
      if (m === "POST") {
        // IP ごと（店の Wi-Fi では同じ IP になるので多め）は先に、テーブルごとは形を確かめてから数える
        // （壊れた要求を送り続けて、ほかのお客様のテーブルを止められないように）
        limited(cartIpLimiter.take(clientIp(req)), "短時間に多くの操作があったため、しばらくお待ちください");
        const body = await readJson(req);
        const n = checkTableCartRequest(match[1], body?.changes);
        // 同じ requestId の再送は、もう一度足さずに今のカートを返す（応答が届かず送り直したとき）
        const rid = typeof body?.requestId === "string" && /^[0-9a-f]{8,64}$/.test(body.requestId) ? `${n}:${body.requestId}` : "";
        const seenAt = rid && cartRequests.get(rid);
        if (seenAt && Date.now() - seenAt <= 10 * 60_000) return json(req, res, 200, getTableCart(db, n, now, deviceOf(body)));
        limited(cartTableLimiter.take(`t${n}`), "このテーブルのカートの操作が短時間に多すぎます。スタッフにお声がけください");
        const cart = changeTableCart(db, n, body.changes, now, deviceOf(body));
        if (rid) rememberCartRequest(rid);
        publishTableCart(cart.tableNo, { type: "changed", tag: tagOf(body) });
        return json(req, res, 200, cart);
      }
    }

    if (m === "POST" && p === "/api/orders") {
      limited(orderIpLimiter.take(clientIp(req)), "短時間に多くの注文があったため、しばらくお待ちください");
      const body = await readJson(req);
      if (body?.mode === "eatin" && Number.isInteger(Number(body.tableNo))) {
        limited(orderTableLimiter.take(`t${Number(body.tableNo)}`), "このテーブルからの注文が短時間に多すぎます。スタッフにお声がけください");
      }
      const { order, created, sharedCart } = createOrder(db, body, now, opts());
      if (!created) return json(req, res, 200, toCustomerView(order)); // 再送：同じ注文を返す
      logger.info("order created", { no: order.orderNo, mode: order.mode, table: order.tableNo, total: order.total, lines: order.lines.length });
      publishOrder(order, "created");
      // テーブルのカートから注文した分は createOrder が差し引き済み（足りなければ 409 cart_changed で注文しない）。
      // 同じテーブルのほかのスマホに知らせる（B-043）
      if (sharedCart) publishTableCart(order.tableNo, { type: "ordered", orderNo: order.orderNo, tag: tagOf(body) });
      return json(req, res, 201, toCustomerView(order));
    }

    if ((match = p.match(/^\/api\/orders\/([0-9a-f-]{36})(\/events)?$/))) {
      const order = getOrderByPublicId(db, match[1]);
      if (!order) throw new HttpError(404, "注文が見つかりません");
      if (m === "GET" && match[2]) {
        const client = sseOpen(req, res, { kind: "order", publicId: order.publicId });
        return send(client, "status", toCustomerView(order));
      }
      if (m === "GET") return json(req, res, 200, toCustomerView(order));
    }
    if (m === "POST" && (match = p.match(/^\/api\/orders\/([0-9a-f-]{36})\/cancel$/))) {
      const { order, changed } = cancelByCustomer(db, match[1], now);
      if (changed) {
        logger.info("order cancelled by customer", { no: order.orderNo, mode: order.mode, table: order.tableNo });
        publishOrder(order, "updated");
        toKitchen("customerCancelled", { orderNo: order.orderNo, mode: order.mode, tableNo: order.tableNo });
      }
      return json(req, res, 200, toCustomerView(order));
    }

    if (m === "POST" && p === "/api/calls") {
      const body = await readJson(req);
      limited(callLimiter.take(`t${Number(body?.tableNo)}`), "呼び出しが多すぎます。少々お待ちください");
      const { call, created } = createCall(db, body, now);
      if (created) {
        logger.info("staff call", { table: call.tableNo, reason: call.reason });
        toKitchen("call", call);
      }
      return json(req, res, created ? 201 : 200, { id: call.id, reason: call.reason, createdAt: call.createdAt });
    }

    // ===== スタッフのログイン =====
    if (m === "POST" && p === "/api/kitchen/login") {
      const ip = clientIp(req);
      limited(loginLimiter.take(ip), "ログインの試行回数が多すぎます。10分ほど待ってから再度お試しください");
      const body = await readJson(req);
      if (!safeEqual(body?.key ?? "", kitchenKey)) {
        logger.warn("staff login failed", { ip });
        throw new HttpError(401, "キーが正しくありません");
      }
      loginLimiter.reset(ip);
      const ttl = sessionHours * 3600;
      const token = createSession(db, ttl * 1000, now);
      logger.info("staff login", { ip });
      return json(req, res, 200, { ok: true, expiresInSec: ttl }, { "Set-Cookie": sessionCookie(token, ttl) });
    }
    if (m === "POST" && p === "/api/kitchen/logout") {
      deleteSession(db, parseCookies(req.headers.cookie)[SESSION_COOKIE]);
      return json(req, res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0) });
    }

    // ===== キッチン・レジ向け（要ログイン） =====
    if (p.startsWith("/api/kitchen/")) {
      requireKitchen(req);

      if (m === "GET" && p === "/api/kitchen/me") return json(req, res, 200, { ok: true });

      if (m === "GET" && p === "/api/kitchen/events") return sseOpen(req, res, { kind: "kitchen" });

      if (m === "GET" && p === "/api/kitchen/orders") {
        const scope = url.searchParams.get("scope") === "all" ? "all" : "active";
        const date = url.searchParams.get("date") || undefined;
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "日付が不正です");
        return json(req, res, 200, listOrders(db, { scope, date: date ?? businessDate(now) }));
      }

      if (m === "PATCH" && (match = p.match(/^\/api\/kitchen\/orders\/(\d+)$/))) {
        const body = await readJson(req);
        const order = updateStatus(db, Number(match[1]), body.status, now);
        logger.info("order status", { no: order.orderNo, status: order.status });
        publishOrder(order, "updated");
        return json(req, res, 200, order);
      }

      // 品目ごとの「できた」（B-009 段階2）。全部できたら注文ごとできあがりになり、お客様にも届く
      if (m === "PATCH" && (match = p.match(/^\/api\/kitchen\/orders\/(\d+)\/lines\/(\d+)$/))) {
        const body = await readJson(req);
        const order = setLineDone(db, Number(match[1]), Number(match[2]), body.done, now);
        logger.info("order line", { no: order.orderNo, done: body.done, status: order.status });
        publishOrder(order, "updated");
        return json(req, res, 200, order);
      }

      if (m === "PATCH" && (match = p.match(/^\/api\/kitchen\/items\/([\w-]+)$/))) {
        const body = await readJson(req);
        if (typeof body.soldOut !== "boolean") throw new HttpError(400, "soldOut は true/false で指定してください");
        const change = setSoldOut(db, match[1], body.soldOut);
        logger.info("sold out", change);
        toKitchen("item", change);
        publishMenu({ type: "item", ...change });
        return json(req, res, 200, change);
      }

      if (m === "GET" && p === "/api/kitchen/summary") return json(req, res, 200, summary(db, businessDate(now)));

      if (m === "GET" && p === "/api/kitchen/menu") return json(req, res, 200, getMenu(db, { all: true, now, ...opts() }));

      if (m === "PATCH" && p === "/api/kitchen/settings") {
        const body = await readJson(req);
        const season = setSeasonMode(db, body.seasonMode);
        logger.info("season", { mode: season.mode, season: season.id });
        toKitchen("season", season);
        publishMenu({ type: "season" });
        return json(req, res, 200, { season });
      }

      if (m === "GET" && p === "/api/kitchen/ordering") return json(req, res, 200, getOrdering(db, now, opts()));
      if (m === "PATCH" && p === "/api/kitchen/ordering") {
        const body = await readJson(req);
        const ordering = setOrdering(db, body, now, opts());
        logger.info("ordering", { paused: ordering.paused });
        toKitchen("ordering", ordering);
        publishMenu({ type: "ordering" });
        return json(req, res, 200, ordering);
      }

      if (m === "GET" && p === "/api/kitchen/bills") return json(req, res, 200, listBills(db, businessDate(now)));

      if (m === "GET" && p === "/api/kitchen/calls") return json(req, res, 200, listOpenCalls(db, now));
      if (m === "POST" && (match = p.match(/^\/api\/kitchen\/calls\/(\d+)\/handle$/))) {
        const call = handleCall(db, Number(match[1]), now);
        toKitchen("callHandled", call);
        return json(req, res, 200, call);
      }
      if (m === "POST" && p === "/api/kitchen/bills/settle") {
        const body = await readJson(req);
        const settled = body.settled !== false;
        const orders = settleOrders(db, body.orderIds, settled, now);
        logger.info(settled ? "bill settled" : "bill reopened", { orders: orders.map((o) => o.orderNo), total: orders.reduce((s, o) => s + o.total, 0) });
        for (const o of orders) publishOrder(o, "updated");
        toKitchen("bills", { changed: true });
        // 会計が済んだテーブルのカートを空にする（次のお客様に前の料理が残らないように。B-043）
        if (settled) {
          for (const n of new Set(orders.filter((o) => o.mode === "eatin").map((o) => o.tableNo))) {
            if (clearTableCart(db, n)) publishTableCart(n, { type: "cleared" });
          }
        }
        return json(req, res, 200, { orders });
      }
    }

    throw new HttpError(404, "Not Found");
  }

  const server = http.createServer(async (req, res) => {
    const started = process.hrtime.bigint();
    for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
    let url;
    try {
      url = new URL(req.url, "http://localhost");
    } catch {
      url = null;
    }
    res.on("finish", () => {
      if (!url || url.pathname === "/healthz" || res.getHeader("Content-Type")?.toString().startsWith("text/event-stream")) return;
      if (!url.pathname.startsWith("/api/") && res.statusCode < 400) return; // 静的ファイルの成功は記録しない
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      logger.info("http", { method: req.method, path: url.pathname, status: res.statusCode, ms: Math.round(ms * 10) / 10 });
    });
    try {
      if (!url) throw new HttpError(400, "URLが不正です");
      await route(req, res, url);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) logger.error("unhandled error", { error: err.stack || String(err), path: url?.pathname });
      if (res.headersSent) return res.end();
      const body = { error: status === 500 ? "サーバーエラーが発生しました" : err.message };
      if (err.code) body.code = err.code;
      if (err.details) body.details = err.details;
      json(req, res, status, body, err.headers || {});
    }
  });
  /** 停止時に、開きっぱなしのリアルタイム接続を閉じる（閉じないと server.close が終わらない） */
  server.closeStreams = () => {
    clearInterval(heartbeat);
    for (const c of clients) c.res.end();
    clients.clear();
  };
  server.on("close", server.closeStreams);
  return server;
}
