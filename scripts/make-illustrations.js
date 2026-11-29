// 料理のイラスト画像（SVG）を生成する: npm run images:illustrations
// 料理の種類ごとに描き方を決め、色やトッピングを料理ごとに指定しています。
// 写真風の画像は scripts/generate-photos.js（画像生成AIのAPI）で作れます。写真があればそちらが優先されます。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ITEMS } from "../server/seed.js";

const OUT = path.resolve(fileURLToPath(new URL("../public/images/dishes", import.meta.url)));

// ---------- 小さな描画ヘルパー ----------
// 料理ごとに同じ配置になるよう、IDから決まる疑似乱数を使う
function rng(seed) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507), h = Math.imul(h ^ (h >>> 13), 3266489909), (h ^= h >>> 16) >>> 0) / 4294967296);
}
const f = (n) => Math.round(n * 10) / 10;
const circle = (cx, cy, r, fill, extra = "") => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}" ${extra}/>`;
const ellipse = (cx, cy, rx, ry, fill, extra = "") => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}" ${extra}/>`;
/** 円の中にランダムに点を置く */
function scatter(r, n, cx, cy, radius, draw) {
  let out = "";
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * radius;
    out += draw(cx + Math.cos(a) * d, cy + Math.sin(a) * d, r() * 360, i);
  }
  return out;
}
const leaf = (x, y, rot, c = "#3f8f4f", s = 1) =>
  `<path d="M0 0c6-9 16-9 22 0-6 9-16 9-22 0z" fill="${c}" transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)}) scale(${s})"/>`;

// ---------- 器 ----------
const plate = (inner = "#fffdf8") =>
  ellipse(200, 162, 150, 120, "#000", 'opacity=".10"') +
  circle(200, 150, 140, "#ffffff") + circle(200, 150, 140, "none", 'stroke="#e8e2d8" stroke-width="3"') +
  circle(200, 150, 108, inner) + circle(200, 150, 108, "none", 'stroke="#efe9df" stroke-width="2"');
const bowl = (rim = "#ffffff") =>
  ellipse(200, 168, 140, 112, "#000", 'opacity=".10"') + circle(200, 150, 128, rim) +
  circle(200, 150, 128, "none", 'stroke="#e8e2d8" stroke-width="3"');
const board = () =>
  `<rect x="58" y="62" width="284" height="186" rx="26" fill="#000" opacity=".1"/>` +
  `<rect x="52" y="52" width="290" height="186" rx="26" fill="#c99662"/>` +
  `<rect x="52" y="52" width="290" height="186" rx="26" fill="none" stroke="#a87545" stroke-width="3"/>` +
  `<path d="M80 95h230M80 145h230M80 195h230" stroke="#b9854f" stroke-width="2" opacity=".5"/>`;

// ---------- 料理の種類ごとの描き方 ----------
const DRAW = {
  pizza({ r, sauce = "#d9442e", cheese = "#fff1c9", toppings = [], basil = 0, crust = "#e3a653" }) {
    let s = ellipse(200, 162, 148, 118, "#000", 'opacity=".12"');
    s += circle(200, 150, 132, crust) + circle(200, 150, 132, "none", 'stroke="#c8843a" stroke-width="4"');
    s += scatter(r, 14, 200, 150, 124, (x, y) => circle(x, y, 3 + r() * 3, "#b06a28", 'opacity=".55"'));
    s += circle(200, 150, 112, sauce);
    s += scatter(r, 9, 200, 150, 80, (x, y) => ellipse(x, y, 20 + r() * 10, 16 + r() * 8, cheese, 'opacity=".95"'));
    for (const t of toppings) s += scatter(r, t.n ?? 8, 200, 150, 92, (x, y, rot) => t.shape === "leaf" ? leaf(x, y, rot, t.c) : t.shape === "egg"
      ? circle(x, y, 26, "#fffaf0") + circle(x + 3, y - 2, 11, "#f6b93b")
      : t.shape === "strip" ? `<rect x="${f(x)}" y="${f(y)}" width="${t.w ?? 26}" height="7" rx="3.5" fill="${t.c}" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`
      : circle(x, y, t.size ?? 9, t.c));
    s += scatter(r, basil, 200, 150, 86, (x, y, rot) => leaf(x, y, rot, "#2f8a45", 1.1));
    return plateFree(s);
  },
  pasta({ r, noodle = "#f2d38a", sauce, garnish = [], cheese = false, short = false }) {
    let s = plate();
    if (sauce) s += circle(200, 150, 78, sauce, 'opacity=".9"');
    if (short) {
      s += scatter(r, 26, 200, 150, 62, (x, y, rot) => `<rect x="${f(x - 14)}" y="${f(y - 5)}" width="28" height="10" rx="4" fill="${noodle}" stroke="#d9a94a" stroke-width="1.5" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`);
    } else {
      for (let i = 0; i < 9; i++) {
        const rr = 18 + i * 7;
        s += `<path d="M${f(200 - rr)} 150a${rr} ${f(rr * 0.92)} 0 1 1 ${f(rr * 2)} 0a${f(rr * 0.85)} ${f(rr * 0.8)} 0 1 1 ${f(-rr * 1.7)} 0" fill="none" stroke="${noodle}" stroke-width="6" stroke-linecap="round" opacity=".95"/>`;
      }
      s += `<path d="M150 150c20-30 80-30 100 0M160 168c20 18 60 18 80 0" fill="none" stroke="#d9a94a" stroke-width="2" opacity=".6"/>`;
    }
    if (sauce) s += scatter(r, 6, 200, 150, 50, (x, y) => ellipse(x, y, 12, 8, sauce, 'opacity=".8"'));
    for (const g of garnish) s += scatter(r, g.n ?? 6, 200, 150, 62, (x, y, rot) => g.shape === "leaf" ? leaf(x, y, rot, g.c) : g.shape === "shrimp"
      ? `<path d="M0 0c10-14 30-12 32 4-8-6-18-6-24 6z" fill="${g.c}" transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)})"/>`
      : g.shape === "shell" ? ellipse(x, y, 12, 8, g.c, `transform="rotate(${f(rot)} ${f(x)} ${f(y)})"`) + ellipse(x, y, 8, 4, "#f4e3c8", `transform="rotate(${f(rot)} ${f(x)} ${f(y)})"`)
      : circle(x, y, g.size ?? 6, g.c));
    if (cheese) s += scatter(r, 22, 200, 150, 55, (x, y) => circle(x, y, 2.2, "#fffbe8"));
    return s;
  },
  salad({ r, greens = ["#5fa84a", "#7cc05e", "#3f8f4f"], extras = [] }) {
    let s = plate();
    for (const c of greens) s += scatter(r, 9, 200, 150, 70, (x, y, rot) => leaf(x - 10, y, rot, c, 1.6));
    for (const e of extras) s += scatter(r, e.n ?? 6, 200, 150, 64, (x, y, rot) => e.shape === "cube"
      ? `<rect x="${f(x)}" y="${f(y)}" width="13" height="13" rx="3" fill="${e.c}" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`
      : e.shape === "slice" ? ellipse(x, y, 16, 9, e.c, `transform="rotate(${f(rot)} ${f(x)} ${f(y)})"`)
      : e.shape === "stick" ? `<rect x="${f(x)}" y="${f(y)}" width="44" height="9" rx="4.5" fill="${e.c}" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`
      : circle(x, y, e.size ?? 8, e.c));
    return s;
  },
  caprese({ r, alt = ["#e2402f", "#fff8ea"], basil = true, fruit = false }) {
    let s = plate();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      s += circle(200 + Math.cos(a) * 56, 150 + Math.sin(a) * 56, 26, alt[i % 2], 'stroke="#00000010" stroke-width="2"');
      if (alt[i % 2] !== "#fff8ea" && !fruit) s += circle(200 + Math.cos(a) * 56, 150 + Math.sin(a) * 56, 14, "#f06b55", 'opacity=".7"');
    }
    if (fruit) s += circle(200, 150, 32, "#fffaf0") + circle(200, 150, 32, "none", 'stroke="#efe6d6" stroke-width="3"');
    if (basil) s += scatter(r, 7, 200, 150, 60, (x, y, rot) => leaf(x, y, rot, "#2f8a45", 1.2));
    s += scatter(r, 14, 200, 150, 80, (x, y) => circle(x, y, 2, "#6b8e23", 'opacity=".7"'));
    return s;
  },
  platter({ r }) {
    let s = board();
    for (let i = 0; i < 5; i++) s += `<path d="M${85 + i * 26} 90c30-10 50 10 40 40-20 20-50 10-40-40z" fill="#e8848a" stroke="#f6c3c4" stroke-width="3"/>`;
    for (let i = 0; i < 6; i++) s += circle(230 + (i % 3) * 34, 110 + Math.floor(i / 3) * 40, 17, "#b5313c", 'stroke="#7d1e26" stroke-width="2"') + circle(230 + (i % 3) * 34, 110 + Math.floor(i / 3) * 40, 3, "#fff1e6");
    s += scatter(r, 7, 200, 200, 28, (x, y) => ellipse(x, y, 9, 7, "#4b5d23"));
    return s;
  },
  bruschetta({ r, tops = ["#e2402f", "#8a5a3b", "#7a4a2a"] }) {
    let s = board();
    tops.forEach((c, i) => {
      const x = 95 + i * 80;
      s += `<rect x="${x}" y="95" width="68" height="100" rx="16" fill="#e7b36a" stroke="#c78a3c" stroke-width="3"/>`;
      s += scatter(r, 8, x + 34, 145, 24, (px, py) => circle(px, py, 7, c));
      if (i === 0) s += leaf(x + 22, 122, 30, "#2f8a45");
    });
    return s;
  },
  fried({ r, pieces = ["#e9b34d", "#f0c46a"], ring = true }) {
    let s = plate("#fbf3e3");
    s += scatter(r, 12, 200, 150, 66, (x, y, rot) => `<path d="M0 0c8-12 26-12 30 2-6 10-24 10-30-2z" fill="${pieces[Math.floor(r() * pieces.length)]}" stroke="#c98a2c" stroke-width="2" transform="translate(${f(x - 15)} ${f(y)}) rotate(${f(rot)})"/>`);
    if (ring) s += scatter(r, 5, 200, 150, 60, (x, y) => circle(x, y, 14, "none", 'stroke="#e0a845" stroke-width="7"'));
    s += `<path d="M262 196l22-22" stroke="#f4e05a" stroke-width="14" stroke-linecap="round"/>`;
    return s;
  },
  fries({ r }) {
    let s = plate();
    s += scatter(r, 22, 200, 150, 58, (x, y, rot) => `<rect x="${f(x)}" y="${f(y)}" width="50" height="11" rx="4" fill="#f2c14e" stroke="#d99a2b" stroke-width="1.5" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`);
    return s;
  },
  steak({ r, meat = "#8b3a2b", inner = "#c95b4a", side = "rucola", sauce }) {
    let s = plate();
    if (side === "rucola") s += scatter(r, 12, 165, 150, 46, (x, y, rot) => leaf(x, y, rot, "#4f9a3c", 1.4));
    if (side === "polenta") s += ellipse(150, 160, 48, 38, "#f2cf5b") + ellipse(150, 156, 40, 30, "#f6db7a");
    if (sauce) s += ellipse(235, 155, 62, 50, sauce, 'opacity=".9"');
    for (let i = 0; i < 5; i++) s += `<path d="M${200 + i * 16} 100h14l10 100h-14z" fill="${meat}" stroke="#5a2318" stroke-width="2"/><path d="M${204 + i * 16} 110h6l7 80h-6z" fill="${inner}"/>`;
    s += scatter(r, 10, 240, 150, 40, (x, y) => circle(x, y, 2.5, "#fdf6e3"));
    return s;
  },
  fish({ r, broth = "#f3e2b8" }) {
    let s = bowl() + circle(200, 150, 106, broth);
    s += `<path d="M120 150c30-40 120-40 150 0-30 40-120 40-150 0z" fill="#d8dde3" stroke="#9aa6b2" stroke-width="3"/><path d="M270 150l34-26v52z" fill="#c1c9d2"/>`;
    s += circle(140, 144, 5, "#2b2f33") + `<path d="M170 130c10 10 10 30 0 40M200 128c10 12 10 32 0 44" stroke="#b5c0cb" stroke-width="2" fill="none"/>`;
    s += scatter(r, 6, 200, 205, 40, (x, y) => circle(x, y, 9, "#e2402f"));
    s += scatter(r, 5, 200, 100, 40, (x, y, rot) => ellipse(x, y, 13, 9, "#6b5a4a", `transform="rotate(${f(rot)} ${f(x)} ${f(y)})"`));
    s += scatter(r, 6, 200, 150, 90, (x, y, rot) => leaf(x, y, rot, "#3f8f4f", 0.8));
    return s;
  },
  chicken({ r, side }) {
    let s = plate();
    if (side) s += scatter(r, 14, 200, 150, 70, (x, y) => `<rect x="${f(x)}" y="${f(y)}" width="16" height="14" rx="4" fill="${side[Math.floor(r() * side.length)]}"/>`);
    s += `<path d="M140 140c10-40 110-50 130-10 10 30-20 60-70 60s-70-20-60-50z" fill="#c9792f" stroke="#8f4f1a" stroke-width="3"/>`;
    s += `<path d="M160 140l90-14M165 160l90-14" stroke="#7a3d12" stroke-width="5" stroke-linecap="round" opacity=".7"/>`;
    s += leaf(210, 112, -20, "#3f8f4f", 1.2) + `<path d="M250 190l22-22" stroke="#f4e05a" stroke-width="12" stroke-linecap="round"/>`;
    return s;
  },
  duck({ r }) {
    let s = plate() + ellipse(205, 158, 72, 50, "#5a1f2b", 'opacity=".85"');
    for (let i = 0; i < 5; i++) s += `<path d="M${150 + i * 20} 118h16l8 72h-16z" fill="#a24b3c" stroke="#3a120c" stroke-width="2"/><path d="M${150 + i * 20} 118h16l1 8h-16z" fill="#4a1f12"/>`;
    s += scatter(r, 3, 265, 125, 14, (x, y) => circle(x, y, 13, "#7b3b6b") + circle(x, y, 7, "#d58aa9"));
    return s;
  },
  soup({ r, color = "#d9603e", bits = ["#f2c14e", "#7cc05e", "#c46b3a", "#fff4e0"] }) {
    let s = bowl() + circle(200, 150, 104, color);
    s += scatter(r, 30, 200, 150, 88, (x, y) => `<rect x="${f(x)}" y="${f(y)}" width="12" height="12" rx="3" fill="${bits[Math.floor(r() * bits.length)]}"/>`);
    s += scatter(r, 4, 200, 150, 60, (x, y, rot) => leaf(x, y, rot, "#2f8a45"));
    return s;
  },
  gnocchi({ r, color = "#f0a63a", sauce = "#c88a3a" }) {
    let s = plate() + circle(200, 150, 82, sauce, 'opacity=".55"');
    s += scatter(r, 18, 200, 150, 64, (x, y, rot) => ellipse(x, y, 17, 12, color, `stroke="#c97f1f" stroke-width="2" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"`));
    s += scatter(r, 5, 200, 150, 60, (x, y, rot) => leaf(x, y, rot, "#6f8f5a", 1.1));
    s += scatter(r, 6, 200, 150, 58, (x, y) => ellipse(x, y, 10, 8, "#8b5a2b"));
    return s;
  },
  mushrooms({ r }) {
    let s = plate();
    s += scatter(r, 9, 200, 150, 64, (x, y, rot) => `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)})"><rect x="-6" y="0" width="12" height="24" rx="5" fill="#efe0c4"/><path d="M-22 4c0-22 44-22 44 0z" fill="#8a5a3b"/></g>`);
    s += scatter(r, 14, 200, 150, 70, (x, y) => circle(x, y, 2.5, "#2f2219", 'opacity=".5"'));
    s += scatter(r, 5, 200, 150, 64, (x, y, rot) => leaf(x, y, rot, "#3f8f4f", 0.9));
    return s;
  },
  oysterPizza(o) {
    return DRAW.pizza({ ...o, sauce: "#f3e6c8", cheese: "#fffaf0", toppings: [{ c: "#d8d2c4", size: 13, n: 7 }, { shape: "leaf", c: "#2f7a3a", n: 9 }] });
  },
  cake({ r, layers = ["#6b4226", "#f3e5c8", "#6b4226", "#f3e5c8"], top = "#7a4a2e", garnish }) {
    let s = plate();
    s += `<path d="M130 190l140-40v-60l-140 40z" fill="#000" opacity=".08"/>`;
    const h = 90 / layers.length;
    layers.forEach((c, i) => { s += `<path d="M120 ${190 - i * h}l150-44v${-h}l-150 44z" fill="${c}"/>`; });
    s += `<path d="M120 100l150-44 0 0-40-14-150 44z" fill="${top}"/>`.replace("0 0", "");
    s += `<path d="M120 100l150-44" stroke="#00000020" stroke-width="2"/>`;
    if (garnish) s += scatter(r, garnish.n ?? 3, 210, 82, 24, (x, y) => garnish.shape === "berry" ? `<path d="M0 0c-10-12 10-22 14-8 4-14 24-4 14 8l-14 14z" fill="${garnish.c}" transform="translate(${f(x)} ${f(y)})"/>` : circle(x, y, 8, garnish.c));
    return s;
  },
  pannacotta({ sauce = "#b2223c" }) {
    let s = plate();
    s += ellipse(200, 165, 70, 22, "#000", 'opacity=".08"');
    s += `<path d="M140 165c0-60 120-60 120 0z" fill="#fffaf0" stroke="#efe6d6" stroke-width="3"/>`;
    s += `<path d="M150 122c20-20 80-20 100 0 4 14-10 22-50 20s-54-6-50-20z" fill="${sauce}"/>`;
    s += circle(182, 118, 8, "#7a1530") + circle(214, 114, 7, "#2b2a5a") + leaf(198, 108, -30, "#3f8f4f", 0.8);
    return s;
  },
  gelato({ scoops = ["#a9c97a", "#fff1d6", "#6b4226"] }) {
    let s = ellipse(200, 250, 90, 18, "#000", 'opacity=".1"');
    s += `<path d="M120 150h160l-28 90h-104z" fill="#e6eef3" stroke="#b8c7d1" stroke-width="3"/>`;
    scoops.forEach((c, i) => { s += circle(160 + i * 40, 140 - (i === 1 ? 16 : 0), 38, c, 'stroke="#00000014" stroke-width="3"'); });
    s += `<path d="M232 96l30-30" stroke="#d79b4e" stroke-width="8" stroke-linecap="round"/>`;
    return s;
  },
  cannolo() {
    let s = plate();
    s += `<g transform="rotate(-18 200 150)"><rect x="110" y="122" width="180" height="56" rx="28" fill="#d68a3c" stroke="#a85f1f" stroke-width="3"/>`;
    s += `<path d="M130 126v48M160 124v52M190 124v52M220 124v52M250 124v52" stroke="#b36a26" stroke-width="3"/>`;
    s += ellipse(110, 150, 22, 28, "#fff6e3") + ellipse(290, 150, 22, 28, "#fff6e3") + circle(104, 146, 4, "#4f8a3c") + circle(296, 152, 4, "#7a1530") + `</g>`;
    s += `<g opacity=".9">${[0, 1, 2, 3, 4, 5].map((i) => circle(150 + i * 22, 230 - i * 4, 2.5, "#ffffff")).join("")}</g>`;
    return s;
  },
  monteBianco({ r }) {
    let s = plate();
    for (let i = 0; i < 6; i++) s += `<path d="M${135 + i * 6} ${200 - i * 4}c20-90 110-90 130 0" fill="none" stroke="#a7784a" stroke-width="10" stroke-linecap="round"/>`;
    s += ellipse(200, 108, 34, 14, "#fffaf0") + circle(200, 92, 14, "#7a4a22") + circle(196, 88, 4, "#b98a5a");
    s += scatter(r, 12, 200, 210, 40, (x, y) => circle(x, y, 2, "#ffffff"));
    return s;
  },
  panettone() {
    let s = plate();
    s += `<path d="M130 200v-60h140v60z" fill="#e9b45a" stroke="#b9822a" stroke-width="3"/>`;
    s += `<path d="M126 142c0-60 148-60 148 0z" fill="#8f4f1a" stroke="#6b3712" stroke-width="3"/>`;
    s += `<path d="M126 200h148" stroke="#b9822a" stroke-width="6"/>`;
    for (const [x, y, c] of [[150, 165, "#7a1530"], [180, 185, "#f2a33a"], [215, 160, "#3f8f4f"], [245, 182, "#7a1530"], [200, 175, "#f2c14e"]]) s += circle(x, y, 6, c);
    s += `<path d="M150 110c20-14 80-14 100 0" stroke="#fff3d6" stroke-width="6" stroke-linecap="round" opacity=".8"/>`;
    return s;
  },
  granita({ r }) {
    let s = ellipse(200, 250, 80, 16, "#000", 'opacity=".1"');
    s += `<path d="M130 120h140l-20 120h-100z" fill="#e8f1f5" stroke="#b8c7d1" stroke-width="3"/>`;
    s += `<path d="M126 124c0-50 148-50 148 0z" fill="#fbf3b4"/>`;
    s += scatter(r, 40, 200, 104, 56, (x, y) => circle(x, y, 3, "#fffdf0"));
    s += `<path d="M230 80c20 0 30 10 30 22-14 4-28-6-30-22z" fill="#f4d23a" stroke="#d9b21b" stroke-width="2"/>` + leaf(176, 82, -30, "#3f8f4f", 1.2);
    return s;
  },
  // ---------- 飲み物 ----------
  wine({ color = "#7a1530", carafe = false }) {
    let s = ellipse(200, 262, 70, 12, "#000", 'opacity=".12"');
    s += `<path d="M150 60h100c6 60-10 100-50 104-40-4-56-44-50-104z" fill="#ffffff" opacity=".55" stroke="#c9d3da" stroke-width="3"/>`;
    s += `<path d="M154 110h92c-4 34-20 50-46 52-26-2-42-18-46-52z" fill="${color}"/>`;
    s += `<rect x="196" y="164" width="8" height="80" fill="#dfe6eb"/><ellipse cx="200" cy="248" rx="44" ry="10" fill="#dfe6eb"/>`;
    s += `<path d="M164 72c-4 20-2 40 6 56" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".8"/>`;
    if (carafe) s += `<path d="M290 120h40c0 40 20 60 20 90 0 30-80 30-80 0 0-30 20-50 20-90z" fill="${color}" opacity=".85"/>`;
    return s;
  },
  flute({ color = "#f7d774", fruit }) {
    let s = ellipse(200, 262, 60, 10, "#000", 'opacity=".12"');
    s += `<path d="M176 40h48l-6 120c-2 14-34 14-36 0z" fill="#ffffff" opacity=".6" stroke="#c9d3da" stroke-width="3"/>`;
    s += `<path d="M179 76h42l-4 84c-2 12-32 12-34 0z" fill="${color}"/>`;
    s += [0, 1, 2, 3, 4].map((i) => circle(193 + (i % 2) * 12, 140 - i * 14, 2.5, "#ffffff", 'opacity=".8"')).join("");
    s += `<rect x="196" y="168" width="8" height="76" fill="#dfe6eb"/><ellipse cx="200" cy="248" rx="38" ry="9" fill="#dfe6eb"/>`;
    if (fruit) s += circle(226, 70, 14, fruit) + leaf(218, 56, -40, "#3f8f4f", 0.8);
    return s;
  },
  tumbler({ color = "#f08a2a", ice = true, garnish = "#f4a33a", straw = false }) {
    let s = ellipse(200, 252, 80, 14, "#000", 'opacity=".12"');
    s += `<path d="M140 70h120l-12 176h-96z" fill="#ffffff" opacity=".55" stroke="#c9d3da" stroke-width="3"/>`;
    s += `<path d="M145 110h110l-9 132h-92z" fill="${color}" opacity=".92"/>`;
    if (ice) s += `<rect x="160" y="118" width="34" height="30" rx="6" fill="#ffffff" opacity=".5" transform="rotate(-12 177 133)"/><rect x="200" y="128" width="34" height="30" rx="6" fill="#ffffff" opacity=".45" transform="rotate(14 217 143)"/>`;
    if (garnish) s += circle(250, 92, 24, garnish) + circle(250, 92, 18, "#ffffff", 'opacity=".35"');
    if (straw) s += `<path d="M215 40l-20 170" stroke="#e2402f" stroke-width="8" stroke-linecap="round"/>`;
    return s;
  },
  beer() {
    let s = ellipse(200, 262, 60, 10, "#000", 'opacity=".12"');
    s += `<path d="M180 30h40v40c22 16 26 34 26 60v116c0 8-8 12-46 12s-46-4-46-12v-116c0-26 4-44 26-60z" fill="#3f6b3a"/>`;
    s += `<rect x="166" y="140" width="68" height="60" rx="6" fill="#f4efe2"/><rect x="166" y="160" width="68" height="18" fill="#1f3f8a"/>`;
    s += `<rect x="178" y="24" width="44" height="14" rx="4" fill="#c9a640"/><path d="M174 90c-4 20-4 60 0 140" stroke="#ffffff" stroke-width="6" opacity=".25"/>`;
    return s;
  },
  water() {
    let s = ellipse(200, 262, 60, 10, "#000", 'opacity=".12"');
    s += `<path d="M184 26h32v50c26 16 30 30 30 56v112c0 8-8 12-46 12s-46-4-46-12v-112c0-26 4-40 30-56z" fill="#5fae6b" opacity=".85"/>`;
    s += `<rect x="160" y="150" width="80" height="54" rx="6" fill="#ffffff"/><circle cx="200" cy="177" r="16" fill="#e2402f"/><path d="M190 177h20" stroke="#fff" stroke-width="4"/>`;
    s += `<rect x="182" y="18" width="36" height="14" rx="4" fill="#d6dde2"/>`;
    return s;
  },
  cup({ coffee = "#3a2318", crema = "#c9874a", latte = false, mug = false, steam = true }) {
    let s = ellipse(200, 238, 110, 30, "#ffffff") + ellipse(200, 238, 110, 30, "none", 'stroke="#e5ded3" stroke-width="3"');
    const w = latte || mug ? 70 : 52;
    s += `<path d="M${200 - w} 130h${w * 2}c0 70-20 100-${w} 100s-${w}-30-${w}-100z" fill="${mug ? "#7a1530" : "#ffffff"}" stroke="#e0d8cc" stroke-width="3"/>`;
    s += `<path d="M${200 + w - 4} 150c40 0 40 50-6 50" fill="none" stroke="${mug ? "#7a1530" : "#ffffff"}" stroke-width="12"/>`;
    s += ellipse(200, 132, w - 6, 18, coffee) + ellipse(200, 132, w - 16, 12, crema);
    if (latte) s += `<path d="M184 128c10-18 22-18 32 0-10 10-22 10-32 0z" fill="#fff6ea"/>`;
    if (mug) s += circle(222, 128, 10, "#f2a33a") + `<path d="M180 120l14 16" stroke="#8a5a2b" stroke-width="5" stroke-linecap="round"/>`;
    if (steam) s += `<path d="M180 100c-10-14 10-22 0-36M212 96c-10-14 10-22 0-36" fill="none" stroke="#c9bfb2" stroke-width="4" stroke-linecap="round" opacity=".7"/>`;
    return s;
  },
  bagna({ r }) {
    let s = board();
    s += ellipse(200, 150, 46, 36, "#e7d2b2", 'stroke="#c9a77a" stroke-width="4"') + ellipse(200, 146, 36, 26, "#c9a26a");
    const sticks = ["#f08a2a", "#7cc05e", "#f2c14e", "#e2402f", "#6fae5a", "#fff4e0"];
    s += scatter(r, 14, 200, 150, 100, (x, y, rot) => Math.hypot(x - 200, y - 150) < 56 ? "" : `<rect x="${f(x)}" y="${f(y)}" width="46" height="10" rx="5" fill="${sticks[Math.floor(r() * sticks.length)]}" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`);
    return s;
  },
};
// 皿なしの描画（ピッツァは木の板に直接）
const plateFree = (s) => s;

// ---------- 料理ごとの指定 ----------
const SPEC = {
  a1: ["caprese"], a2: ["platter"], a3: ["bruschetta"],
  a4: ["salad", { greens: ["#8cc66a", "#a8d68a", "#6fb04f"], extras: [{ shape: "cube", c: "#e9b35a", n: 8 }, { shape: "slice", c: "#fff6dc", n: 7 }] }],
  a5: ["fried", { pieces: ["#ec9a6a", "#e9b34d", "#cfe08a"] }],
  p1: ["pizza", { toppings: [], basil: 6 }],
  p2: ["pizza", { sauce: "#f3e2b0", cheese: "#fff6d8", toppings: [{ c: "#f2c94c", size: 10, n: 8 }, { c: "#dfe0c0", size: 8, n: 6 }, { c: "#6b8eaa", size: 4, n: 6 }] }],
  p3: ["pizza", { toppings: [{ c: "#b0283a", size: 12, n: 10 }, { c: "#e2402f", size: 4, n: 10 }] }],
  p4: ["pizza", { toppings: [{ shape: "egg", n: 1 }, { shape: "strip", c: "#6aa84f", n: 6, w: 34 }, { shape: "strip", c: "#d86a6a", n: 6 }] }],
  p5: ["pizza", { cheese: "#d9442e", toppings: [{ c: "#fff6e3", size: 5, n: 12 }, { c: "#5a7d3a", size: 2.5, n: 30 }] }],
  s1: ["pasta", { noodle: "#f6dc8c", sauce: "#fbe7a8", garnish: [{ c: "#c0704a", size: 7, n: 10 }, { c: "#2f2219", size: 2, n: 24 }] }],
  s2: ["pasta", { sauce: "#a8402a", garnish: [{ c: "#7a2f1e", size: 6, n: 14 }], cheese: true }],
  s3: ["pasta", { sauce: "#d9442e", garnish: [{ shape: "shrimp", c: "#f08a5a", n: 4 }, { shape: "shell", c: "#2b2a3a", n: 4 }, { c: "#f4efe2", size: 9, n: 4 }] }],
  s4: ["pasta", { sauce: "#5f9a3a", garnish: [{ c: "#f6e2b0", size: 8, n: 6 }, { shape: "leaf", c: "#3f8f4f", n: 5 }] }],
  s5: ["pasta", { short: true, sauce: "#c73a28", garnish: [{ shape: "leaf", c: "#3f8f4f", n: 4 }, { c: "#a01d1d", size: 3, n: 10 }] }],
  m1: ["steak"], m2: ["fish"], m3: ["chicken"],
  d1: ["cake", { layers: ["#e8d3b0", "#5a3a22", "#f3e5c8", "#5a3a22"], top: "#6b4226" }],
  d2: ["pannacotta"], d3: ["gelato"], d4: ["cannolo"],
  w1: ["wine", { color: "#7a1530" }], w2: ["wine", { color: "#f2df8a" }],
  w3: ["tumbler", { color: "#f2752a", garnish: "#f4a33a" }], w4: ["beer"], w5: ["water"],
  w6: ["tumbler", { color: "#fbef9a", garnish: "#f4d23a", straw: true }],
  w7: ["cup", {}], w8: ["cup", { coffee: "#c9874a", crema: "#e9c79a", latte: true }],
  sp1: ["bagna"],
  sp2: ["pizza", { sauce: "#f3e6c8", cheese: "#fffaf0", toppings: [{ c: "#b8dc8a", size: 14, n: 9 }, { c: "#f4efe2", size: 3, n: 40 }] }],
  sp3: ["pasta", { noodle: "#f6dc8c", garnish: [{ c: "#f28b8b", size: 4, n: 26 }, { shape: "leaf", c: "#7cb342", n: 6 }, { c: "#f2d64b", size: 5, n: 6 }] }],
  sp4: ["cake", { layers: ["#f6d6dc", "#fff3e8", "#f6d6dc", "#fff3e8"], top: "#f4b6c2", garnish: { shape: "berry", c: "#e2324a", n: 3 } }],
  sp5: ["flute", { color: "#f28b9b", fruit: "#e2324a" }],
  su1: ["caprese", { alt: ["#f8c1a0", "#fff8ea"], fruit: true }],
  su2: ["pasta", { noodle: "#f8e6a6", garnish: [{ c: "#e2402f", size: 10, n: 9 }, { shape: "leaf", c: "#2f8a45", n: 5 }] }],
  su3: ["chicken", { side: ["#5b2a6b", "#6fae5a", "#e2402f", "#f2c14e"] }],
  su4: ["granita"],
  su5: ["flute", { color: "#f9c9a6", fruit: "#f6a87a" }],
  au1: ["mushrooms"],
  au2: ["pizza", { sauce: "#f3e6c8", cheese: "#fffaf0", toppings: [{ c: "#8a5a3b", size: 13, n: 9 }, { c: "#c49a6c", size: 9, n: 7 }] }],
  au3: ["pasta", { noodle: "#f0cf7a", sauce: "#d8b98a", garnish: [{ c: "#8a5a3b", size: 10, n: 8 }, { shape: "leaf", c: "#3f8f4f", n: 3 }] }],
  au4: ["gnocchi"], au5: ["duck"],
  au6: ["monteBianco"], au7: ["wine", { color: "#8e1b4a" }],
  wi1: ["soup"], wi2: ["oysterPizza"],
  wi3: ["pasta", { noodle: "#f6dc8c", sauce: "#fbe7a8", garnish: [{ c: "#efe3c8", size: 9, n: 10 }, { c: "#2f2219", size: 2, n: 24 }] }],
  wi4: ["steak", { meat: "#5a2318", inner: "#7a3a28", side: "polenta", sauce: "#4a1420" }],
  wi5: ["panettone"],
  wi6: ["cup", { coffee: "#6a1022", crema: "#8e1b4a", mug: true }],
};

function render(item) {
  const [kind, opts = {}] = SPEC[item.id] ?? ["salad", {}];
  const body = DRAW[kind]({ r: rng(item.id), ...opts });
  const bg = item.color || "#f3ebe1";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" role="img" aria-label="${item.name}">
<defs><radialGradient id="g" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="#ffffff" stop-opacity=".55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>
<rect width="400" height="300" fill="${bg}"/><rect width="400" height="300" fill="url(#g)"/>
${body}
</svg>
`;
}

fs.mkdirSync(OUT, { recursive: true });
let n = 0;
for (const item of ITEMS) {
  if (!SPEC[item.id]) console.warn(`描き方の指定がありません: ${item.id} ${item.name}`);
  fs.writeFileSync(path.join(OUT, `${item.id}.svg`), render(item));
  n++;
}
console.log(`${n}品のイラストを ${path.relative(process.cwd(), OUT)} に作成しました`);
