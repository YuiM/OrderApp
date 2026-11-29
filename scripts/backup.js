// 手動バックアップ: npm run backup
// サーバー稼働中でも安全に実行できます（SQLite の VACUUM INTO を使用）。
import { openDb } from "../server/db.js";
import { backupDb } from "../server/backup.js";
import { loadConfig } from "../server/config.js";

const { config } = loadConfig();
const db = openDb(config.dbFile);
const file = backupDb(db, config.backupDir, { keep: config.backupKeep });
db.close();
console.log(`バックアップを作成しました: ${file}`);
