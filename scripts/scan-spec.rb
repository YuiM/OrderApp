# 脆弱性スキャン（OWASP ZAP の API スキャン）用に、docs/openapi.yaml を加工する。
#   ruby scripts/scan-spec.rb public 出力先.yaml   # お客様向けAPIだけ（認証なし）
#   ruby scripts/scan-spec.rb staff  出力先.yaml   # 全API（スタッフ用APIは認証して検査）
#
# ZAP は仕様書の example を使わず、各項目の値を自分で作るため、そのままでは注文が
# 「存在しない商品」で必ず弾かれ、名前・ご要望などへの攻撃がデータベースまで届かない。
# そこで、スキャンのときだけ商品IDやテーブル番号を実在する値に絞り、正しい注文が作られるようにする。
# （Ruby は GitHub Actions の ubuntu ランナーに標準で入っている。アプリ本体は Node.js のみ）
require "yaml"

mode, out = ARGV
abort "usage: ruby scripts/scan-spec.rb public|staff OUTPUT" unless %w[public staff].include?(mode) && out

spec = YAML.load_file(File.expand_path("../docs/openapi.yaml", __dir__))

if mode == "public"
  spec["paths"].select! { |path, _| !path.start_with?("/api/kitchen/") || %w[/api/kitchen/login /api/kitchen/logout].include?(path) }
end

line = spec.dig("components", "schemas", "OrderLine", "properties")
line["itemId"] = { "type" => "string", "enum" => %w[w7 a1 m2] } # 必須オプションのない商品（エスプレッソ・カプレーゼ・アクアパッツァ）
line["qty"] = { "type" => "integer", "minimum" => 1, "maximum" => 3 }
line.delete("options")

order = spec.dig("components", "schemas", "OrderRequest", "properties")
order["tableNo"] = { "type" => "integer", "minimum" => 1, "maximum" => 16 }
# requestId があると、ZAP が同じ値を使い回すため、2回目以降は二重注文防止で既存の注文が返り、
# 他の項目への攻撃が入力チェックまで届かない。形式のチェックは単体テストで確認しているので外す
order.delete("requestId")
# ZAP は真偽値をいつも true で送る。sharedCart が true だと「テーブルのカートに足りない」（409 cart_changed）で
# すべての注文が断られ、検査が浅くなる（2026-12-27 の週1回のスキャンで、できた注文が 0 件になった）
order.delete("sharedCart")
# ZAP は本文を ISO-8859-1 で送るので、日本語は「?」になる。allergies は特定原材料の名前だけを受け付けるため、
# 付けるとすべての注文が 400（allergies_invalid）で断られる。受け付けない値の確認は単体テストでしている
order.delete("allergies")
order["lines"] = { "type" => "array", "minItems" => 1, "maxItems" => 3, "items" => { "$ref" => "#/components/schemas/OrderLine" } }

calls = spec.dig("paths", "/api/calls", "post", "requestBody", "content", "application/json", "schema", "properties")
calls["tableNo"] = { "type" => "integer", "minimum" => 1, "maximum" => 16 } if calls

File.write(out, spec.to_yaml)
puts "#{mode}: #{spec["paths"].size} paths -> #{out}"
