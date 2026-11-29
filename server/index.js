import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "./db.js";
import { createApp } from "./app.js";

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const DB_FILE = process.env.DB_FILE || path.join(ROOT, "data", "orders.db");
const KITCHEN_KEY = process.env.KITCHEN_KEY || "kitchen1234";

const db = openDb(DB_FILE);
const server = createApp({ db, kitchenKey: KITCHEN_KEY });

// backlog: 同時接続の待ち行列。OSの上限（macOSは既定128）を超える分はOS側で切り詰められます
server.listen({ port: PORT, host: HOST, backlog: 511 }, () => {
  const lan = Object.values(os.networkInterfaces()).flat()
    .find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  console.log(`\n🍝 Trattoria Sole モバイルオーダー起動`);
  console.log(`  お客様画面 : http://localhost:${PORT}/?table=1`);
  if (lan) console.log(`  スマホから : http://${lan}:${PORT}/?table=1`);
  console.log(`  キッチン   : http://localhost:${PORT}/kitchen  (キー: ${process.env.KITCHEN_KEY ? "環境変数 KITCHEN_KEY" : KITCHEN_KEY})`);
  console.log(`  DB         : ${DB_FILE}\n`);
});

function shutdown() {
  server.close(() => { db.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
