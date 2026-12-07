# Bot Tiên giới gọi API trực tiếp — không cần trình duyệt, ~30 MB RAM.
FROM node:22-alpine
ENV NODE_ENV=production TZ=Asia/Ho_Chi_Minh
WORKDIR /app/api-bot
COPY api-bot/bot.mjs api-bot/lower.mjs api-bot/siege.mjs api-bot/panel.html ./
USER node
CMD ["node", "bot.mjs"]
