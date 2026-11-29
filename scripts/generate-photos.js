// 写真風の料理画像を、画像生成AI（OpenAI Images API）で作る。
//
//   OPENAI_API_KEY=sk-... npm run images:photos               # まだ写真がない料理だけ生成
//   OPENAI_API_KEY=sk-... npm run images:photos -- --only=p1,s1
//   OPENAI_API_KEY=sk-... npm run images:photos -- --force    # すべて作り直す
//   npm run images:photos -- --dry-run                        # APIを呼ばずにプロンプトだけ確認
//
// 生成した画像は public/images/photos/<id>.webp に保存され、イラストより優先して表示されます。
// 1枚ごとに API の利用料金がかかります。料金は OpenAI の料金ページで確認してください。
// ⚠️ AIの画像は実物と異なる場合があります。お客様の画面には「写真はイメージです」と表示しています。
//    実際の料理と大きく違う画像は、店舗で撮影した写真に差し替えてください（同じファイル名で置けば反映されます）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ITEMS, CATEGORIES } from "../server/seed.js";
import { EN } from "../server/content-en.js";

const OUT = path.resolve(fileURLToPath(new URL("../public/images/photos", import.meta.url)));
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, "").split("=");
  return [k, v ?? true];
}));
const MODEL = process.env.IMAGE_MODEL || "gpt-image-1";
const QUALITY = process.env.IMAGE_QUALITY || "medium"; // low | medium | high
const CONCURRENCY = Math.max(1, Number(args.concurrency) || 2);

const SERVING = {
  antipasto: "Served on a white ceramic plate",
  pizza: "A whole Neapolitan wood-fired pizza with a puffy charred crust, on a wooden pizza board",
  pasta: "Served in a shallow white pasta bowl",
  secondo: "Served on a warm white ceramic plate",
  dolce: "A single dessert portion on a small white plate",
  drink: "A single drink in the appropriate glass",
};

/** 料理ごとのプロンプト。英語の料理名と説明から作る */
export function promptFor(item) {
  const [name, desc] = EN.items[item.id];
  const cat = CATEGORIES.find((c) => c.id === item.cat)?.id;
  return [
    `Professional restaurant menu photograph of "${name}" — ${desc}`,
    `${SERVING[cat] ?? SERVING.antipasto}, at a cozy Italian trattoria.`,
    "Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field,",
    cat === "drink" ? "on a light marble bar counter," : "on a rustic warm wooden table,",
    "appetizing and realistic, true-to-life portion size.",
    "No text, no logos, no watermark, no people, no hands, no cutlery clutter.",
  ].join(" ");
}

async function generate(item) {
  const res = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: MODEL,
      prompt: promptFor(item),
      size: "1536x1024",
      quality: QUALITY,
      output_format: "webp",
      output_compression: 75,
      n: 1,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `HTTP ${res.status}`);
  const b64 = body.data?.[0]?.b64_json;
  if (!b64) throw new Error("画像データが返ってきませんでした");
  const file = path.join(OUT, `${item.id}.webp`);
  fs.writeFileSync(file, Buffer.from(b64, "base64"));
  return file;
}

async function main() {
  const only = typeof args.only === "string" ? args.only.split(",") : null;
  let targets = ITEMS.filter((i) => !only || only.includes(i.id));
  if (!args.force) targets = targets.filter((i) => !fs.existsSync(path.join(OUT, `${i.id}.webp`)));

  if (args["dry-run"]) {
    for (const i of targets) console.log(`[${i.id}] ${i.name}\n  ${promptFor(i)}\n`);
    console.log(`${targets.length}枚分のプロンプトを表示しました（APIは呼んでいません）`);
    return;
  }
  if (!process.env.OPENAI_API_KEY) {
    console.error("OPENAI_API_KEY を設定してください（例: OPENAI_API_KEY=sk-... npm run images:photos）");
    process.exit(1);
  }
  if (targets.length === 0) return console.log("生成が必要な画像はありません（作り直すときは --force）");

  fs.mkdirSync(OUT, { recursive: true });
  console.log(`${targets.length}枚を生成します（モデル: ${MODEL}、品質: ${QUALITY}）`);
  let ok = 0, ng = 0;
  const queue = [...targets];
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        await generate(item);
        ok++;
        console.log(`✓ ${item.id} ${item.name}`);
      } catch (e) {
        ng++;
        console.error(`✗ ${item.id} ${item.name}: ${e.message}`);
      }
    }
  }));
  console.log(`完了: 成功 ${ok}枚 / 失敗 ${ng}枚`);
  if (ng) process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) main();
