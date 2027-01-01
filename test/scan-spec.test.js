// 週1回の ZAP の API スキャン（.github/workflows/security.yml の dast-api）で、正しい注文が作られるかを PR の段階で確かめる。
// 仕様書に項目を足しただけで、ZAP の送る注文がすべて断られ、検査が素通りになることがある（2026-12-27 の sharedCart と allergies）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDb } from "../server/db.js";
import { createApp } from "../server/app.js";

const script = fileURLToPath(new URL("../scripts/scan-spec.rb", import.meta.url));
// CI（ubuntu ランナー）には Ruby がある。CI で見つからないときは飛ばさず失敗させる
const noRuby = spawnSync("ruby", ["-v"]).status !== 0 && !process.env.CI;

function scanSpec(mode) {
  const dir = mkdtempSync(join(tmpdir(), "scan-spec-"));
  try {
    const out = join(dir, "spec.yaml");
    const made = spawnSync("ruby", [script, mode, out], { encoding: "utf8" });
    assert.equal(made.status, 0, made.stderr || String(made.error));
    const json = spawnSync("ruby", ["-ryaml", "-rjson", "-e", "puts JSON.generate(YAML.load_file(ARGV[0]))", out], { encoding: "utf8" });
    assert.equal(json.status, 0, json.stderr);
    return JSON.parse(json.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ZAP の OpenAPI アドオン（DataGenerator・BodyGenerator）と同じ決め方で、送る値を作る。
// useExamples=false は「example を使わない」版（どちらの版でも注文が作られることを確かめる）
function zapValue(spec, schema, useExamples) {
  if (schema.$ref) return zapValue(spec, schema.$ref.slice(2).split("/").reduce((o, k) => o[k], spec), useExamples);
  if (schema.default !== undefined) return schema.default;
  if (schema.enum) return schema.enum[0];
  if (useExamples && schema.example !== undefined) return schema.example;
  if (schema.type === "array") return [0, 1].map(() => zapValue(spec, schema.items, useExamples));
  if (schema.properties) return Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => [k, zapValue(spec, v, useExamples)]));
  const value = { integer: 10, number: 1.2, string: "John Doe", boolean: true }[schema.type];
  assert.notEqual(value, undefined, `ZAP の値の作り方が分からない項目：${JSON.stringify(schema)}`);
  return value;
}

// ZAP は本文を ISO-8859-1 で送り、表せない文字（日本語）は「?」になる
const zapBody = (value) => Buffer.from(JSON.stringify(value).replace(/[^\x00-\xff]/g, "?"), "latin1");

for (const mode of ["public", "staff"]) {
  for (const useExamples of [true, false]) {
    test(`ZAP 用の仕様書（${mode}・example ${useExamples ? "あり" : "なし"}）で送る注文が作られる`, { skip: noRuby && "Ruby がない" }, async () => {
      const spec = scanSpec(mode);
      const server = createApp({ db: openDb(":memory:"), kitchenKey: "test-key", hoursEnforced: false });
      await new Promise((r) => server.listen(0, "127.0.0.1", r));
      try {
        const body = zapBody(zapValue(spec, { $ref: "#/components/schemas/OrderRequest" }, useExamples));
        // ZAP は同じ値を使い回すので、2回送っても別の注文になることまで見る（requestId があると、2回目から既存の注文が返る）
        const ids = [];
        for (let i = 0; i < 2; i++) {
          const res = await fetch(`http://127.0.0.1:${server.address().port}/api/orders`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
          });
          const text = await res.text();
          assert.equal(res.status, 201, `${i + 1}回目：${text}`);
          ids.push(JSON.parse(text).publicId);
        }
        assert.notEqual(ids[0], ids[1], "同じ注文が返った");
      } finally {
        server.closeStreams();
        server.closeAllConnections?.();
        await new Promise((r) => server.close(r));
      }
    });
  }
}
