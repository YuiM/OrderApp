import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  HttpError, getMenu, setSoldOut, createOrder, getOrderByPublicId, toCustomerView,
  listOrders, updateStatus, summary, setSeasonMode,
} from "./service.js";

const PUBLIC_DIR = path.resolve(fileURLToPath(new URL("../public", import.meta.url)));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};
const MAX_BODY = 64 * 1024;

export function createApp({ db, kitchenKey, log = console.log }) {
  // ---------- Server-Sent Events ----------
  const clients = new Set(); // {res, kind: 'kitchen' | 'order', publicId?}

  function sseOpen(req, res, meta) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");
    const client = { res, ...meta };
    clients.add(client);
    req.on("close", () => clients.delete(client));
    return client;
  }
  function send(client, event, data) {
    client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }
  function publishOrder(order, event) {
    for (const c of clients) {
      if (c.kind === "kitchen") send(c, event, order);
      else if (c.kind === "order" && c.publicId === order.publicId) send(c, "status", toCustomerView(order));
    }
  }
  function publishMenu(change) {
    for (const c of clients) if (c.kind === "kitchen") send(c, "item", change);
  }
  const heartbeat = setInterval(() => {
    for (const c of clients) c.res.write(": ping\n\n");
  }, 25000);
  heartbeat.unref();

  // ---------- helpers ----------
  function json(res, status, body) {
    const data = JSON.stringify(body);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": Buffer.byteLength(data),
    });
    res.end(data);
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
  function isKitchen(req, url) {
    const given = String(req.headers["x-kitchen-key"] || url.searchParams.get("key") || "");
    const a = crypto.createHash("sha256").update(given).digest();
    const b = crypto.createHash("sha256").update(kitchenKey).digest();
    return given.length > 0 && crypto.timingSafeEqual(a, b);
  }
  function requireKitchen(req, url) {
    if (!isKitchen(req, url)) throw new HttpError(401, "キッチン用キーが正しくありません");
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "Method Not Allowed");
    const alias = { "/": "/index.html", "/kitchen": "/kitchen.html" };
    const rel = alias[pathname] || pathname;
    const file = path.resolve(PUBLIC_DIR, "." + decodeURIComponent(rel));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(404, "Not Found");
    let stat;
    try { stat = fs.statSync(file); } catch { throw new HttpError(404, "Not Found"); }
    if (!stat.isFile()) throw new HttpError(404, "Not Found");
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
      "Content-Length": stat.size,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  }

  // ---------- routes ----------
  async function route(req, res) {
    const url = new URL(req.url, "http://localhost");
    const p = url.pathname;
    const m = req.method;
    let match;

    if (!p.startsWith("/api/")) return serveStatic(req, res, p);

    // お客様向け
    if (m === "GET" && p === "/api/menu") return json(res, 200, getMenu(db));

    if (m === "POST" && p === "/api/orders") {
      const { order, created } = createOrder(db, await readJson(req));
      if (!created) return json(res, 200, toCustomerView(order)); // 再送：同じ注文を返す
      log(`[order] #${order.orderNo} ${order.mode === "eatin" ? `table ${order.tableNo}` : "takeout"} ¥${order.total}`);
      publishOrder(order, "created");
      return json(res, 201, toCustomerView(order));
    }

    if ((match = p.match(/^\/api\/orders\/([0-9a-f-]{36})(\/events)?$/))) {
      const order = getOrderByPublicId(db, match[1]);
      if (!order) throw new HttpError(404, "注文が見つかりません");
      if (m === "GET" && match[2]) {
        const client = sseOpen(req, res, { kind: "order", publicId: order.publicId });
        return send(client, "status", toCustomerView(order));
      }
      if (m === "GET") return json(res, 200, toCustomerView(order));
    }

    // キッチン向け
    if (p.startsWith("/api/kitchen/")) {
      requireKitchen(req, url);

      if (m === "GET" && p === "/api/kitchen/events") return sseOpen(req, res, { kind: "kitchen" });

      if (m === "GET" && p === "/api/kitchen/orders") {
        const scope = url.searchParams.get("scope") === "all" ? "all" : "active";
        const date = url.searchParams.get("date") || undefined;
        if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, "日付が不正です");
        return json(res, 200, listOrders(db, { scope, date }));
      }

      if (m === "PATCH" && (match = p.match(/^\/api\/kitchen\/orders\/(\d+)$/))) {
        const body = await readJson(req);
        const order = updateStatus(db, Number(match[1]), body.status);
        log(`[status] #${order.orderNo} -> ${order.status}`);
        publishOrder(order, "updated");
        return json(res, 200, order);
      }

      if (m === "PATCH" && (match = p.match(/^\/api\/kitchen\/items\/([\w-]+)$/))) {
        const body = await readJson(req);
        if (typeof body.soldOut !== "boolean") throw new HttpError(400, "soldOut は true/false で指定してください");
        const change = setSoldOut(db, match[1], body.soldOut);
        publishMenu(change);
        return json(res, 200, change);
      }

      if (m === "GET" && p === "/api/kitchen/summary") return json(res, 200, summary(db));

      if (m === "GET" && p === "/api/kitchen/menu") return json(res, 200, getMenu(db, { all: true }));

      if (m === "PATCH" && p === "/api/kitchen/settings") {
        const body = await readJson(req);
        const season = setSeasonMode(db, body.seasonMode);
        log(`[season] mode=${season.mode} -> ${season.id}`);
        for (const c of clients) if (c.kind === "kitchen") send(c, "season", season);
        return json(res, 200, { season });
      }
    }

    throw new HttpError(404, "Not Found");
  }

  const server = http.createServer(async (req, res) => {
    try {
      await route(req, res);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (res.headersSent) return res.end();
      json(res, status, { error: status === 500 ? "サーバーエラーが発生しました" : err.message });
    }
  });
  server.on("close", () => {
    clearInterval(heartbeat);
    for (const c of clients) c.res.end();
  });
  return server;
}
