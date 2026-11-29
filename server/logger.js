/**
 * 小さな構造化ロガー。
 * - json:   1行1イベントのJSON（ログ収集サービス向け）
 * - pretty: 人が読みやすい形式（開発向け）
 */
export function createLogger({ format = "pretty", out = process.stdout, err = process.stderr } = {}) {
  function write(level, msg, fields = {}) {
    const stream = level === "error" ? err : out;
    if (format === "json") {
      stream.write(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }) + "\n");
      return;
    }
    const t = new Date().toTimeString().slice(0, 8);
    const extra = Object.entries(fields)
      .map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(" ");
    stream.write(`${t} ${level.toUpperCase().padEnd(5)} ${msg}${extra ? "  " + extra : ""}\n`);
  }
  return {
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
  };
}

export const silentLogger = { info() {}, warn() {}, error() {} };
