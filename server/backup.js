import fs from "node:fs";
import path from "node:path";

const pad = (n) => String(n).padStart(2, "0");
const stamp = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/**
 * 稼働中のDBを安全にバックアップする（SQLite の VACUUM INTO。書き込み中でも一貫した複製が作れる）。
 * 古いバックアップは keep 件を残して削除する。作成したファイルのパスを返す。
 */
export function backupDb(db, dir, { keep = 14, now = new Date() } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `orders-${stamp(now)}.db`);
  if (fs.existsSync(file)) fs.rmSync(file);
  db.prepare("VACUUM INTO ?").run(file);

  const backups = fs.readdirSync(dir).filter((f) => /^orders-\d{8}-\d{6}\.db$/.test(f)).sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - keep))) fs.rmSync(path.join(dir, old));
  return file;
}

/** 起動時に1回、その後 intervalHours ごとにバックアップする。停止用の関数を返す */
export function scheduleBackups(db, { dir, intervalHours, keep, logger }) {
  if (!(intervalHours > 0)) return () => {};
  const run = () => {
    try {
      const file = backupDb(db, dir, { keep });
      logger.info("backup created", { file });
    } catch (err) {
      logger.error("backup failed", { error: err.message });
    }
  };
  run();
  const timer = setInterval(run, intervalHours * 3600 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
