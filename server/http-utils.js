import zlib from "node:zlib";
import crypto from "node:crypto";

/** すべての応答に付けるセキュリティヘッダー */
export function securityHeaders({ hsts = false } = {}) {
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    // 画像・スクリプト・通信はすべて同じサイト内なので、他サイトの資源の読み込みを禁止しても影響がない
    "Cross-Origin-Embedder-Policy": "require-corp",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'", // 商品の背景色などを style 属性で指定しているため
      "img-src 'self' data:",
      "connect-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join("; "),
  };
  if (hsts) headers["Strict-Transport-Security"] = "max-age=15552000; includeSubDomains";
  return headers;
}

/**
 * 一定時間内の回数制限（固定ウィンドウ方式）。
 * take(key) が { ok:false, retryAfter } を返したら制限超過。
 */
export class RateLimiter {
  constructor({ limit, windowMs, maxKeys = 20000 }) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.hits = new Map();
  }
  take(key, now = Date.now()) {
    let e = this.hits.get(key);
    if (!e || now >= e.reset) {
      e = { count: 0, reset: now + this.windowMs };
      this.hits.set(key, e);
      if (this.hits.size > this.maxKeys) this.prune(now);
    }
    e.count++;
    return { ok: e.count <= this.limit, retryAfter: Math.max(1, Math.ceil((e.reset - now) / 1000)) };
  }
  reset(key) { this.hits.delete(key); }
  prune(now = Date.now()) {
    for (const [k, e] of this.hits) if (now >= e.reset) this.hits.delete(k);
  }
}

/** Accept-Encoding から使える圧縮方式を選ぶ */
export function pickEncoding(req) {
  const ae = String(req.headers["accept-encoding"] || "");
  if (/\bbr\b/.test(ae)) return "br";
  if (/\bgzip\b/.test(ae)) return "gzip";
  return null;
}

export function compress(buf, encoding, { level = "fast" } = {}) {
  if (encoding === "br") {
    return zlib.brotliCompressSync(buf, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: level === "max" ? 11 : 5,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
      },
    });
  }
  return zlib.gzipSync(buf, { level: level === "max" ? 9 : 6 });
}

export const etagOf = (buf) => `"${crypto.createHash("sha1").update(buf).digest("base64url").slice(0, 27)}"`;

export function parseCookies(header = "") {
  const out = {};
  for (const part of String(header).split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* 不正な値は無視 */ }
  }
  return out;
}

/** 正しいキーと比較する（長さや一致位置から推測されないよう、ハッシュ同士を一定時間で比較） */
export function safeEqual(given, expected) {
  const a = crypto.createHash("sha256").update(String(given)).digest();
  const b = crypto.createHash("sha256").update(String(expected)).digest();
  return String(given).length > 0 && crypto.timingSafeEqual(a, b);
}
