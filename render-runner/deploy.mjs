// Tạo (hoặc cập nhật) service trên Render qua API rồi chờ deploy xong.
// Đọc bí mật từ render-runner/.env (không commit). Chạy: node render-runner/deploy.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.join(dir, ".env");
const vars = Object.fromEntries(
  fs
    .readFileSync(envFile, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.trim().startsWith("#"))
    .map((line) => {
      const i = line.indexOf("=");
      return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
    }),
);

const required = ["RENDER_API_KEY", "GAME_USERNAME", "GAME_PASSWORD", "PANEL_PASSWORD"];
const missing = required.filter((key) => !vars[key]);
if (missing.length) {
  console.error(`Thiếu trong render-runner/.env: ${missing.join(", ")}`);
  process.exit(1);
}

const SERVICE_NAME = vars.SERVICE_NAME || "lazy-warriors-farm-runner";
const REPO = "https://github.com/thanhnguyenduyy/lazy-warriors-farm-auto";
const BRANCH = "render-runner";

const serviceEnv = [
  ["GAME_USERNAME", vars.GAME_USERNAME],
  ["GAME_PASSWORD", vars.GAME_PASSWORD],
  ["PANEL_PASSWORD", vars.PANEL_PASSWORD],
  ["START_LOWER", vars.START_LOWER || "false"],
  ["START_IMMORTAL", "true"],
  ["RELOAD_HOURS", "12"],
  ...(vars.AT_SP_SETTINGS ? [["AT_SP_SETTINGS", vars.AT_SP_SETTINGS]] : []),
].map(([key, value]) => ({ key, value }));

async function api(method, url, body) {
  const response = await fetch(`https://api.render.com/v1${url}`, {
    method,
    headers: {
      authorization: `Bearer ${vars.RENDER_API_KEY}`,
      accept: "application/json",
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} → HTTP ${response.status}: ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : null;
}

const owners = await api("GET", "/owners?limit=20");
if (!owners.length) throw new Error("API key không thấy workspace nào.");
const ownerId = owners[0].owner.id;
console.log(`Workspace: ${owners[0].owner.name}`);

const existing = (await api("GET", `/services?name=${encodeURIComponent(SERVICE_NAME)}&limit=20`))
  .map((item) => item.service)
  .find((service) => service.name === SERVICE_NAME);

let service;
if (existing) {
  service = existing;
  console.log(`Đã có service ${service.id}; cập nhật biến môi trường và deploy lại.`);
  await api("PUT", `/services/${service.id}/env-vars`, serviceEnv);
  await api("POST", `/services/${service.id}/deploys`, { clearCache: "do_not_clear" });
} else {
  console.log("Tạo service mới (gói free, Singapore)…");
  const created = await api("POST", "/services", {
    type: "web_service",
    name: SERVICE_NAME,
    ownerId,
    repo: REPO,
    branch: BRANCH,
    autoDeploy: "yes",
    envVars: serviceEnv,
    serviceDetails: {
      runtime: "docker",
      plan: "free",
      region: "singapore",
      healthCheckPath: "/healthz",
      envSpecificDetails: {
        dockerfilePath: "./render-runner/Dockerfile",
        dockerContext: ".",
      },
    },
  });
  service = created.service;
}

const url = service.serviceDetails?.url;
console.log(`Service: ${service.id}  URL: ${url}`);
console.log("Đang chờ build/deploy (5–10 phút)…");

const started = Date.now();
let lastStatus = "";
while (Date.now() - started < 25 * 60_000) {
  await new Promise((resolve) => setTimeout(resolve, 15_000));
  const [latest] = await api("GET", `/services/${service.id}/deploys?limit=1`);
  const status = latest?.deploy?.status;
  if (status !== lastStatus) {
    console.log(`  trạng thái: ${status}`);
    lastStatus = status;
  }
  if (status === "live") {
    console.log(`XONG. Mở ${url} (mật khẩu = PANEL_PASSWORD).`);
    process.exit(0);
  }
  if (/failed|canceled|deactivated/.test(status || "")) {
    console.error(`Deploy thất bại (${status}). Xem log trên dashboard Render.`);
    process.exit(2);
  }
}
console.error("Quá 25 phút chưa xong; kiểm tra trên dashboard Render.");
process.exit(3);
