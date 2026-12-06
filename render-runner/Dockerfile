# Build context là thư mục gốc repo (để lấy 2 file userscript).
FROM mcr.microsoft.com/playwright:v1.65.2-noble

ENV NODE_ENV=production \
    TZ=Asia/Ho_Chi_Minh \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    SCRIPT_DIR=/app

WORKDIR /app/render-runner
COPY render-runner/package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY render-runner/server.js render-runner/panel.html ./
COPY script.user.js script.tien-gioi.user.js /app/

USER pwuser
CMD ["node", "server.js"]
