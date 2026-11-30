import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
export const DEFAULT_KITCHEN_KEY = "kitchen1234";

const int = (v, fb) => (v === undefined || v === "" ? fb : Number.parseInt(v, 10));
const num = (v, fb) => (v === undefined || v === "" ? fb : Number(v));
const bool = (v, fb) => (v === undefined || v === "" ? fb : ["1", "true", "on", "yes"].includes(String(v).toLowerCase()));

/**
 * 環境変数から設定を読み込み、検証する。問題があれば errors に理由を入れて返す。
 * 本番（NODE_ENV=production）では、危険な設定のまま起動しないようにする。
 */
export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === "production";
  const dataDir = env.DATA_DIR || path.join(ROOT, "data");
  const cfg = {
    production,
    port: int(env.PORT, 3000),
    host: env.HOST || "0.0.0.0",
    dbFile: env.DB_FILE || path.join(dataDir, "orders.db"),
    backupDir: env.BACKUP_DIR || path.join(dataDir, "backups"),
    backupIntervalHours: num(env.BACKUP_INTERVAL_HOURS, 24),
    backupKeep: int(env.BACKUP_KEEP, 14),
    kitchenKey: env.KITCHEN_KEY || DEFAULT_KITCHEN_KEY,
    usingDefaultKey: !env.KITCHEN_KEY,
    sessionHours: num(env.SESSION_HOURS, 12),
    // リバースプロキシ（nginx等）の後ろで動かすときに、X-Forwarded-For / X-Forwarded-Proto を信用する
    trustProxy: bool(env.TRUST_PROXY, false),
    // HTTPSで公開するときは true（Cookie に Secure を付け、HSTS を送る）
    secureCookies: bool(env.SECURE_COOKIES, production),
    // 営業時間外・ラストオーダー後の注文を断る。開発中は夜でも試せるよう既定でオフ
    hoursEnforced: bool(env.ORDER_HOURS, production),
    logFormat: env.LOG_FORMAT || (production ? "json" : "pretty"),
    // 脆弱性スキャン（DAST）専用：回数制限を何倍に緩めるか。スキャン中に制限で止まらないようにするため。本番では使用不可
    rateLimitScale: num(env.RATE_LIMIT_SCALE, 1),
  };

  const errors = [];
  if (!Number.isInteger(cfg.port) || cfg.port < 0 || cfg.port > 65535) errors.push(`PORT が不正です: ${env.PORT}`);
  if (!(cfg.sessionHours > 0)) errors.push("SESSION_HOURS は正の数で指定してください");
  if (!(cfg.backupIntervalHours >= 0)) errors.push("BACKUP_INTERVAL_HOURS は0以上で指定してください（0で自動バックアップなし）");
  if (!Number.isInteger(cfg.backupKeep) || cfg.backupKeep < 1) errors.push("BACKUP_KEEP は1以上の整数で指定してください");
  if (!["json", "pretty"].includes(cfg.logFormat)) errors.push("LOG_FORMAT は json か pretty で指定してください");
  if (!(cfg.rateLimitScale >= 1) || cfg.rateLimitScale > 1000) errors.push("RATE_LIMIT_SCALE は1〜1000で指定してください");
  if (production) {
    if (cfg.rateLimitScale !== 1) errors.push("RATE_LIMIT_SCALE は脆弱性スキャン専用です。本番環境では設定しないでください");
    if (cfg.usingDefaultKey) errors.push("本番環境では KITCHEN_KEY を必ず設定してください（初期値のままでは起動しません）");
    else if (cfg.kitchenKey.length < 12) errors.push("KITCHEN_KEY は12文字以上にしてください");
  }
  return { config: cfg, errors };
}
