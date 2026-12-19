# Trattoria Sole モバイルオーダー
# 依存パッケージはありません（Node.js 標準機能のみ）。
FROM node:26-alpine

ENV NODE_ENV=production \
    TZ=Asia/Tokyo \
    PORT=3000 \
    DATA_DIR=/data
# 元イメージの Alpine のパッケージを最新の修正版に上げる（B-048：busybox・ssl_client の CVE-2026-124747 など。
# 元イメージの更新を待たずに、Alpine の修正版が出た時点で直す）
RUN apk upgrade --no-cache \
 && apk add --no-cache tzdata \
 # 実行時は node だけを使う。npm・yarn・corepack は使わないため削除し、
 # それらに含まれるライブラリの脆弱性（Trivy の検出対象）と攻撃面を減らす。
 # コンテナ内でバックアップを取るときは node scripts/backup.js を直接実行する
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg

WORKDIR /app
COPY package.json ./
COPY server ./server
COPY public ./public
COPY scripts ./scripts

# データ（DB・バックアップ）はボリュームに置き、root 以外のユーザーで動かす
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/healthz || exit 1

CMD ["node", "server/index.js"]
