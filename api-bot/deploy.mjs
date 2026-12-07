// Deploy api-bot lên Render, GIỮ cài đặt đang dùng trên trang điều khiển.
// Chạy: node api-bot/deploy.mjs [commit]   (bí mật đọc từ render-runner/.env, không in ra)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(root, "render-runner", ".env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim().replace(/^["']|["']$/g, "")]),
);
const SID = env.RENDER_SERVICE_ID || "srv-dcaprtu8bjmc73b0r9c0";
const URL_ = env.RENDER_URL || "https://lazy-warriors-farm-runner.onrender.com";
const commit = process.argv[2];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = () => new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
const auth = "Basic " + Buffer.from("x:" + env.PANEL_PASSWORD).toString("base64");

async function render(method, url, body) {
  const r = await fetch("https://api.render.com/v1" + url, {
    method,
    headers: { authorization: "Bearer " + env.RENDER_API_KEY, accept: "application/json", "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${url} → ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

// 1) Lấy cài đặt đang dùng
let settingsJson = "";
try {
  const s = await (await fetch(URL_ + "/status", { headers: { authorization: auth } })).json();
  const { dryRun, ...keep } = s.settings;
  settingsJson = JSON.stringify(keep);
  console.log(t(), "Đã lưu cài đặt đang dùng.");
} catch (error) {
  console.log(t(), "Không đọc được cài đặt hiện tại (giữ SETTINGS_JSON cũ):", error.message);
}

// 2) Ghi biến môi trường (PUT thay toàn bộ → gửi đủ)
const current = Object.fromEntries((await render("GET", `/services/${SID}/env-vars?limit=100`)).map((e) => [e.envVar.key, e.envVar.value]));
const vars = {
  ...current,
  GAME_USERNAME: env.GAME_USERNAME,
  GAME_PASSWORD: env.GAME_PASSWORD,
  PANEL_PASSWORD: env.PANEL_PASSWORD,
  DRY_RUN: current.DRY_RUN ?? "false",
  ...(settingsJson ? { SETTINGS_JSON: settingsJson } : {}),
};
await render("PUT", `/services/${SID}/env-vars`, Object.entries(vars).map(([key, value]) => ({ key, value })));

// 3) Deploy + chờ
const dep = await render("POST", `/services/${SID}/deploys`, { clearCache: "do_not_clear", ...(commit ? { commitId: commit } : {}) });
console.log(t(), "Deploy", dep.id, dep.commit?.id?.slice(0, 7) ?? "");
let last = "";
for (;;) {
  await sleep(10_000);
  const d = await render("GET", `/services/${SID}/deploys/${dep.id}`);
  if (d.status !== last) console.log(t(), "trạng thái:", (last = d.status));
  if (d.status === "live") break;
  if (/failed|canceled/.test(d.status)) {
    console.log("DEPLOY LỖI — xem log trên dashboard Render.");
    process.exit(2);
  }
}

// 4) Kiểm tra bot
for (let i = 0; i < 24; i += 1) {
  await sleep(5_000);
  try {
    const s = await (await fetch(URL_ + "/status", { headers: { authorization: auth } })).json();
    if (s.status?.xian || s.status?.lower) {
      console.log(t(), `Bot chạy: ${s.settings.dryRun ? "CHỈ ĐỌC" : "LÀM THẬT"}, Tiên giới ${s.settings.xianEnabled ? "bật" : "tắt"}, Hạ Giới ${s.settings.lower.enabled ? "bật" : "tắt"}.`);
      console.log(s.logs.slice(-12).join("\n"));
      process.exit(0);
    }
  } catch (_error) {}
}
console.log("Chưa đọc được trạng thái bot sau deploy.");
