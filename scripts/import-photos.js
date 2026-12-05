// Gemini アプリなどで作って保存した料理の画像を、メニュー用の写真（4:3・1200×900 の WebP）にして取り込む。
//
//   npm run images:import -- --from=~/Downloads --ids=p1,s1,d1
//
// --from のフォルダにある画像（png・jpg・jpeg・webp）のうち、新しく保存したものから --ids の数だけを選び、
// 保存した順（古い→新しい）に --ids の料理に割り当てる。つまり、プロンプト集（docs/photo-prompts.md）の
// 順番どおりに作って保存すればよい。元の画像は変更しない。
// 取り込んだ写真は public/images/photos/<id>.webp に保存され、イラストより優先して表示されます。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ITEMS } from "../server/seed.js";
import { toWebp } from "./generate-photos.js";

const OUT = path.resolve(fileURLToPath(new URL("../public/images/photos", import.meta.url)));
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, "").split("=");
  return [k, v ?? true];
}));
const expand = (p) => path.resolve(String(p).replace(/^~(?=$|\/)/, os.homedir()));

function main() {
  if (typeof args.from !== "string" || typeof args.ids !== "string") {
    console.error("使い方: npm run images:import -- --from=<画像のフォルダ> --ids=p1,s1,d1");
    process.exit(1);
  }
  const ids = args.ids.split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = ids.filter((id) => !ITEMS.some((i) => i.id === id));
  if (unknown.length) {
    console.error(`メニューにない ID です: ${unknown.join(", ")}`);
    process.exit(1);
  }
  const dir = expand(args.from);
  const files = fs.readdirSync(dir)
    .filter((f) => /\.(png|jpe?g|webp)$/i.test(f))
    .map((f) => ({ file: path.join(dir, f), mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => a.mtime - b.mtime)
    .slice(-ids.length);
  if (files.length < ids.length) {
    console.error(`画像が ${files.length} 枚しかありません（${ids.length} 枚必要）`);
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dish-import-"));
  try {
    ids.forEach((id, n) => {
      const src = files[n].file;
      const copy = path.join(tmp, `${id}${path.extname(src).toLowerCase()}`);
      fs.copyFileSync(src, copy); // sips は元のファイルを書き換えるので、コピーを使う
      toWebp(copy, path.join(OUT, `${id}.webp`));
      const name = ITEMS.find((i) => i.id === id).name;
      console.log(`✓ ${id} ${name} ← ${path.basename(src)}`);
    });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`${ids.length}枚を取り込みました。画面で料理と写真が合っているか確かめてください。`);
}

main();
