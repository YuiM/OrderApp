import os from "node:os";
import { openDb } from "./db.js";
import { createApp } from "./app.js";
import { loadConfig, DEFAULT_KITCHEN_KEY } from "./config.js";
import { createLogger } from "./logger.js";
import { scheduleBackups } from "./backup.js";

const { config, errors } = loadConfig();
const logger = createLogger({ format: config.logFormat });

if (errors.length) {
  for (const e of errors) logger.error("config error", { error: e });
  process.exit(1);
}
if (config.rateLimitScale !== 1) {
  logger.warn(`RATE_LIMIT_SCALE=${config.rateLimitScale}：回数制限を緩めています（脆弱性スキャン専用の設定です）`);
}
if (config.usingDefaultKey) {
  logger.warn(`KITCHEN_KEY が未設定のため、初期キー「${DEFAULT_KITCHEN_KEY}」を使っています。お店で使う前に必ず設定してください`);
}

const db = openDb(config.dbFile);
const stopBackups = scheduleBackups(db, {
  dir: config.backupDir, intervalHours: config.backupIntervalHours, keep: config.backupKeep, logger,
});
const server = createApp({
  db,
  kitchenKey: config.kitchenKey,
  logger,
  hoursEnforced: config.hoursEnforced,
  trustProxy: config.trustProxy,
  secureCookies: config.secureCookies,
  sessionHours: config.sessionHours,
  limitScale: config.rateLimitScale,
});
server.keepAliveTimeout = 65_000; // ロードバランサーのアイドルタイムアウト（多くは60秒）より長くする
server.headersTimeout = 66_000;

// backlog: 同時接続の待ち行列。OSの上限（macOSは既定128）を超える分はOS側で切り詰められます
server.listen({ port: config.port, host: config.host, backlog: 511 }, () => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  logger.info("server started", {
    env: config.production ? "production" : "development",
    port: config.port,
    db: config.dbFile,
    orderHours: config.hoursEnforced ? "enforced" : "off",
  });
  if (config.logFormat === "pretty") {
    console.log(`\n🍝 Trattoria Sole モバイルオーダー`);
    console.log(`  お客様画面 : http://localhost:${config.port}/?table=1`);
    if (lan) console.log(`  スマホから : http://${lan}:${config.port}/?table=1`);
    console.log(`  キッチン   : http://localhost:${config.port}/kitchen`);
    console.log(`  死活監視   : http://localhost:${config.port}/healthz\n`);
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("shutting down", { signal });
  stopBackups();
  server.closeStreams();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  server.closeIdleConnections?.();
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (err) => logger.error("unhandled rejection", { error: err?.stack || String(err) }));
process.on("uncaughtException", (err) => {
  logger.error("uncaught exception", { error: err?.stack || String(err) });
  process.exit(1); // 不明な状態で動き続けないよう終了し、プロセス管理側（Docker等）に再起動させる
});
