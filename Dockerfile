# Trattoria Sole モバイルオーダー
# 依存パッケージはありません（Node.js 標準機能のみ）。
FROM node:24-alpine

ENV NODE_ENV=production \
    TZ=Asia/Tokyo \
    PORT=3000 \
    DATA_DIR=/data
RUN apk add --no-cache tzdata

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
