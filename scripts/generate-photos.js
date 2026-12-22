// 写真風の料理画像を、画像生成AI（Google Gemini または OpenAI Images API）で作る。
//
//   GEMINI_API_KEY=... npm run images:photos                  # Gemini でまだ写真がない料理だけ生成
//   （キーはリポジトリ直下の .env に GEMINI_API_KEY=... と書いてもよい。.env は Git に入らない）
//   OPENAI_API_KEY=sk-... npm run images:photos               # OpenAI で生成
//   npm run images:photos -- --only=p1,s1                     # 一部の料理だけ
//   npm run images:photos -- --force                          # すべて作り直す
//   npm run images:photos -- --dry-run                        # APIを呼ばずにプロンプトだけ確認
//
// キーが両方あるときは Gemini を使う（--provider=openai で切り替え）。モデルは IMAGE_MODEL で変えられる。
// Gemini の画像は、macOS の sips で中央を4:3に切り抜き、cwebp（brew install webp）で WebP にする。
// 生成した画像は public/images/photos/<id>.webp に保存され、イラストより優先して表示されます。
// 1枚ごとに API の利用料金がかかります。料金は各社の料金ページで確認してください。
// ⚠️ AIの画像は実物と異なる場合があります。お客様の画面には「写真はイメージです」と表示しています。
//    実際の料理と大きく違う画像は、店舗で撮影した写真に差し替えてください（同じファイル名で置けば反映されます）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ITEMS, CATEGORIES } from "../server/seed.js";
import { EN } from "../server/content-en.js";

const OUT = path.resolve(fileURLToPath(new URL("../public/images/photos", import.meta.url)));
const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, "").split("=");
  return [k, v ?? true];
}));
const PROVIDER = typeof args.provider === "string" ? args.provider
  : process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY ? "openai" : "gemini";
const MODEL = process.env.IMAGE_MODEL || (PROVIDER === "gemini" ? "gemini-3.1-flash-image-preview" : "gpt-image-1");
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
  // アレルギー表示と食い違う写真を作らない（B-055：「8品目は使用していません」の料理にチーズが写っていた）
  const without = cat === "drink" ? [] : [
    !item.allergens.includes("乳") && "cheese, cream or butter",
    !item.allergens.includes("小麦") && "bread or pasta",
  ].filter(Boolean);
  return [
    `Professional restaurant menu photograph of "${name}" — ${desc}`,
    `${SERVING[cat] ?? SERVING.antipasto}, at a cozy Italian trattoria.`,
    "Single serving, centered, 45-degree angle, soft natural window light, shallow depth of field,",
    cat === "drink" ? "on a light marble bar counter," : "on a rustic warm wooden table,",
    "appetizing and realistic, true-to-life portion size.",
    ...without.map((x) => `No ${x} anywhere in the picture.`),
    "No text, no logos, no watermark, no people, no hands, no cutlery clutter.",
  ].join(" ");
}

async function generate(item) {
  return PROVIDER === "gemini" ? generateGemini(item) : generateOpenAI(item);
}

/** Gemini（generateContent）で画像を作り、4:3・幅1200pxの WebP にして保存する */
export async function generateGemini(item) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": process.env.GEMINI_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: promptFor(item) }] }],
      generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: "4:3" } },
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `HTTP ${res.status}`);
  const part = body.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part) throw new Error(`画像データが返ってきませんでした（${body.candidates?.[0]?.finishReason ?? "理由不明"}）`);
  const ext = part.inlineData.mimeType === "image/jpeg" ? "jpg" : "png";
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dish-"));
  try {
    const src = path.join(tmp, `${item.id}.${ext}`);
    fs.writeFileSync(src, Buffer.from(part.inlineData.data, "base64"));
    toWebp(src, path.join(OUT, `${item.id}.webp`));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return path.join(OUT, `${item.id}.webp`);
}

/** 中央を4:3に切り抜いて（sips）、幅1200pxの WebP にする（cwebp） */
export function toWebp(src, dest) {
  const dims = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", src], { encoding: "utf8" });
  const w = Number(/pixelWidth: (\d+)/.exec(dims)?.[1]);
  const h = Number(/pixelHeight: (\d+)/.exec(dims)?.[1]);
  if (!w || !h) throw new Error("画像の大きさを読めませんでした");
  const cropW = Math.min(w, Math.round((h * 4) / 3));
  const cropH = Math.round((cropW * 3) / 4);
  execFileSync("sips", ["--cropToHeightWidth", String(cropH), String(cropW), src], { stdio: "ignore" });
  execFileSync("cwebp", ["-quiet", "-q", "78", "-resize", "1200", "900", src, "-o", dest]);
}

async function generateOpenAI(item) {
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
  const keyName = PROVIDER === "gemini" ? "GEMINI_API_KEY" : "OPENAI_API_KEY";
  if (!process.env[keyName]) {
    console.error(`${keyName} を設定してください（リポジトリ直下の .env に「${keyName}=...」と書くか、環境変数で渡す）`);
    process.exit(1);
  }
  if (PROVIDER === "gemini") {
    for (const cmd of ["sips", "cwebp"]) {
      try { execFileSync("which", [cmd], { stdio: "ignore" }); }
      catch { console.error(`${cmd} が見つかりません（cwebp は brew install webp で入ります。sips は macOS に標準で入っています）`); process.exit(1); }
    }
  }
  if (targets.length === 0) return console.log("生成が必要な画像はありません（作り直すときは --force）");

  fs.mkdirSync(OUT, { recursive: true });
  console.log(`${targets.length}枚を生成します（${PROVIDER}、モデル: ${MODEL}${PROVIDER === "openai" ? `、品質: ${QUALITY}` : ""}）`);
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
