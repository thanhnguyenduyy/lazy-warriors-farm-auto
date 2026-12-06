// Chạy 2 userscript trong Chromium headless trên Render (hoặc bất kỳ máy chủ nào).
// - Tự đăng nhập, tự bấm "Bật tự động Hạ Giới / Tiên giới", tự khởi động lại khi trang lỗi.
// - Có trang điều khiển từ xa (xem màn hình, bấm, gõ phím) được bảo vệ bằng mật khẩu.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const { chromium } = require("playwright");

// ---------- Cấu hình qua biến môi trường ----------
const env = process.env;
const GAME_URL = env.GAME_URL || "https://at-sp.ssvhue.work/";
const GAME_HOST = new URL(GAME_URL).hostname;
const GAME_USERNAME = env.GAME_USERNAME || "";
const GAME_PASSWORD = env.GAME_PASSWORD || "";
const PANEL_PASSWORD = env.PANEL_PASSWORD || "";
const TIMEZONE = env.GAME_TIMEZONE || "Asia/Ho_Chi_Minh";
// Mặc định chỉ chạy Tiên giới. Đặt START_LOWER=true để chạy thêm Hạ Giới.
const START_LOWER = env.START_LOWER === "true";
const START_IMMORTAL = env.START_IMMORTAL !== "false";
const RELOAD_HOURS = Number(env.RELOAD_HOURS || 12);
const WATCHDOG_MS = 20_000;
const PORT = Number(env.PORT || 10000);

if (!PANEL_PASSWORD) {
  console.error("Thiếu PANEL_PASSWORD: đặt mật khẩu cho trang điều khiển rồi chạy lại.");
  process.exit(1);
}

// Cài đặt của script (localStorage). Lấy từ /settings rồi dán vào biến AT_SP_SETTINGS.
let seedSettings = {};
try {
  seedSettings = env.AT_SP_SETTINGS ? JSON.parse(env.AT_SP_SETTINGS) : {};
} catch (error) {
  console.error("AT_SP_SETTINGS không phải JSON hợp lệ, bỏ qua.", error.message);
}
if (env.GEMINI_API_KEY) {
  // Userscript lưu key qua GM_setValue → bản fallback lưu JSON trong localStorage.
  seedSettings["at-sp.games.gemini-key"] = JSON.stringify(env.GEMINI_API_KEY);
}

// ---------- Nạp userscript ----------
const SCRIPT_DIR = env.SCRIPT_DIR || path.join(__dirname, "..");
// Chỉ nạp script của thế giới được bật (đỡ tốn RAM trên gói free).
const SCRIPT_FILES = [
  ...(START_LOWER ? ["script.user.js"] : []),
  ...(START_IMMORTAL ? ["script.tien-gioi.user.js"] : []),
];
const userscripts = SCRIPT_FILES.map((file) => ({
  file,
  code: fs.readFileSync(path.join(SCRIPT_DIR, file), "utf8"),
}));

function buildInitScript() {
  const wrapped = userscripts
    .map(
      ({ file, code }) => `
      try {
        ${code}
      } catch (error) {
        console.error(${JSON.stringify(`[RUNNER] Lỗi ${file}:`)}, error);
      }`,
    )
    .join("\n");

  return `
  (() => {
    if (location.hostname !== ${JSON.stringify(GAME_HOST)}) return;
    if (window.top !== window.self) return;

    // Nạp cài đặt ban đầu (không ghi đè cài đặt đã đổi trong phiên).
    const seed = ${JSON.stringify(seedSettings)};
    try {
      for (const [key, value] of Object.entries(seed)) {
        if (localStorage.getItem(key) === null) {
          localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
        }
      }
    } catch (_error) {}

    // Giống @run-at document-idle của Tampermonkey.
    const runUserscripts = () => {
      ${wrapped}
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => setTimeout(runUserscripts, 0), { once: true });
    } else {
      setTimeout(runUserscripts, 0);
    }
  })();`;
}

// ---------- Log ----------
const logs = [];
function log(message) {
  const line = `${new Date().toLocaleString("vi-VN", { timeZone: TIMEZONE })} ${message}`;
  console.log(line);
  logs.push(line);
  if (logs.length > 400) logs.splice(0, logs.length - 400);
}

// ---------- Trình duyệt ----------
let browser = null;
let context = null;
let page = null;
let autoStart = true;
let lastReloadAt = Date.now();
let busy = false;

async function launch() {
  await shutdownBrowser();
  log("[RUNNER] Khởi động Chromium…");
  browser = await chromium.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--disable-extensions",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--js-flags=--max-old-space-size=256",
    ],
  });
  browser.on("disconnected", () => {
    log("[RUNNER] Chromium bị ngắt; sẽ khởi động lại.");
    browser = null;
    page = null;
  });

  context = await browser.newContext({
    bypassCSP: true, // Tampermonkey vượt CSP; cần để gọi Gemini API.
    timezoneId: TIMEZONE, // Boss 20:30–21:00 dựa theo giờ máy.
    locale: "vi-VN",
    viewport: { width: 1100, height: 760 },
  });
  await context.addInitScript({ content: buildInitScript() });

  page = await context.newPage();
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("[AT-SP]") || text.includes("[RUNNER]") || msg.type() === "error") {
      log(`[page:${msg.type()}] ${text.slice(0, 500)}`);
    }
  });
  page.on("pageerror", (error) => log(`[page:exception] ${String(error).slice(0, 500)}`));
  page.on("crash", () => {
    log("[RUNNER] Trang bị crash; sẽ khởi động lại.");
    page = null;
  });

  await page.goto(GAME_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
  lastReloadAt = Date.now();
  log("[RUNNER] Đã mở game.");
}

async function shutdownBrowser() {
  const old = browser;
  browser = null;
  context = null;
  page = null;
  if (old) await old.close().catch(() => {});
}

async function loginIfNeeded() {
  const auth = page.locator("#auth");
  if (!(await auth.isVisible().catch(() => false))) return false;
  if (!GAME_USERNAME || !GAME_PASSWORD) {
    log("[RUNNER] Cần đăng nhập nhưng thiếu GAME_USERNAME/GAME_PASSWORD.");
    return true;
  }
  log("[RUNNER] Đang đăng nhập…");
  await page.locator('#auth .tab[data-tab="login"]').click().catch(() => {});
  await page.locator('#auth-form input[name="username"]').fill(GAME_USERNAME);
  await page.locator('#auth-form input[name="password"]').fill(GAME_PASSWORD);
  await page.locator("#auth-submit").click();
  await page.waitForTimeout(4_000);
  const error = await page.locator("#auth-error").textContent().catch(() => "");
  if (error && error.trim()) log(`[RUNNER] Lỗi đăng nhập: ${error.trim()}`);
  return true;
}

async function ensureAutomationRunning() {
  const targets = [];
  if (START_LOWER) targets.push("▶ Bật tự động Hạ Giới");
  if (START_IMMORTAL) targets.push("▶ Bật tự động Tiên giới");
  // Đang ở Trang chủ của app → bấm "Nông trại vui vẻ" để vào game.
  // Game nhớ thế giới đã vào lần trước; nếu ra Hạ Giới thì script tự đi Vườn → Lên Tiên giới.
  const openedFarm = await page.evaluate(() => {
    const visible = (selector) =>
      [...document.querySelectorAll(selector)].some((el) => el.offsetParent !== null);
    if (visible("nav.xs-tabs[aria-label='Tiên giới']") || visible("button.tab[data-farm]")) {
      return false;
    }
    const farmEntry = [...document.querySelectorAll("button[data-view-link='farm']")].find(
      (el) => el.offsetParent !== null,
    );
    if (!farmEntry) return false;
    farmEntry.click();
    return true;
  });
  if (openedFarm) log("[RUNNER] Đang ở Trang chủ → bấm vào Nông trại.");

  // Nút nằm trong bảng có thể đang thu gọn → bấm qua DOM thay vì chuột.
  const clicked = await page.evaluate((labels) => {
    const done = [];
    for (const button of document.querySelectorAll("button")) {
      const text = button.textContent.trim();
      if (labels.includes(text)) {
        button.click();
        done.push(text);
      }
    }
    return done;
  }, targets);
  for (const label of clicked) log(`[RUNNER] Đã bấm "${label}".`);
}

async function watchdog() {
  if (busy) return;
  busy = true;
  try {
    if (!browser || !page || page.isClosed()) {
      await launch();
      return;
    }
    if (RELOAD_HOURS > 0 && Date.now() - lastReloadAt > RELOAD_HOURS * 3_600_000) {
      log("[RUNNER] Tải lại trang định kỳ để giải phóng bộ nhớ.");
      await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });
      lastReloadAt = Date.now();
      return;
    }
    if (await loginIfNeeded()) return;
    if (autoStart) await ensureAutomationRunning();
  } catch (error) {
    log(`[RUNNER] Lỗi watchdog: ${error.message}`);
    if (/Target closed|has been closed|crash/i.test(error.message)) page = null;
  } finally {
    busy = false;
  }
}

// ---------- Trang điều khiển ----------
function checkAuth(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  const [, password = ""] = Buffer.from(header.slice(6), "base64").toString().split(/:(.*)/s);
  return password === PANEL_PASSWORD;
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1e5) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (_error) {
        resolve({});
      }
    });
  });
}

function send(res, status, body, type = "text/plain; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(body);
}

const PANEL_HTML = fs.readFileSync(path.join(__dirname, "panel.html"), "utf8");

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/healthz") return send(res, 200, "ok");

  if (!checkAuth(req)) {
    res.writeHead(401, { "www-authenticate": 'Basic realm="farm-runner"' });
    return res.end("Cần mật khẩu");
  }

  try {
    if (req.method === "GET" && url.pathname === "/") {
      return send(res, 200, PANEL_HTML, "text/html; charset=utf-8");
    }
    if (req.method === "GET" && url.pathname === "/status") {
      return send(
        res,
        200,
        JSON.stringify({ running: Boolean(page && !page.isClosed()), autoStart, logs: logs.slice(-150) }),
        "application/json",
      );
    }
    if (!page || page.isClosed()) return send(res, 503, "Trình duyệt đang khởi động, thử lại sau.");

    if (req.method === "GET" && url.pathname === "/screenshot.jpg") {
      const image = await page.screenshot({ type: "jpeg", quality: 55 });
      return send(res, 200, image, "image/jpeg");
    }
    if (req.method === "GET" && url.pathname === "/settings") {
      const settings = await page.evaluate(() =>
        Object.fromEntries(
          Object.keys(localStorage)
            .filter((key) => key.startsWith("at-sp."))
            .map((key) => [key, localStorage.getItem(key)]),
        ),
      );
      return send(res, 200, JSON.stringify(settings), "application/json");
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      switch (url.pathname) {
        case "/click":
          await page.mouse.click(Number(body.x), Number(body.y));
          return send(res, 200, "ok");
        case "/type":
          await page.keyboard.type(String(body.text || ""), { delay: 20 });
          return send(res, 200, "ok");
        case "/key":
          await page.keyboard.press(String(body.key || "Enter"));
          return send(res, 200, "ok");
        case "/scroll":
          await page.mouse.wheel(0, Number(body.dy) || 0);
          return send(res, 200, "ok");
        case "/reload":
          await page.reload({ waitUntil: "domcontentloaded" });
          lastReloadAt = Date.now();
          return send(res, 200, "ok");
        case "/autostart":
          autoStart = Boolean(body.value);
          log(`[RUNNER] Tự bật lại khi dừng: ${autoStart ? "BẬT" : "TẮT"}.`);
          return send(res, 200, "ok");
      }
    }
    send(res, 404, "Không tìm thấy");
  } catch (error) {
    send(res, 500, error.message);
  }
});

server.listen(PORT, () => log(`[RUNNER] Trang điều khiển ở cổng ${PORT}.`));

// Render free ngủ sau 15 phút không có request → tự ping URL công khai.
if (env.RENDER_EXTERNAL_URL) {
  setInterval(() => {
    fetch(`${env.RENDER_EXTERNAL_URL}/healthz`).catch(() => {});
  }, 10 * 60_000);
}

setInterval(() => void watchdog(), WATCHDOG_MS);
void watchdog();

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    log(`[RUNNER] Nhận ${signal}, tắt…`);
    await shutdownBrowser();
    process.exit(0);
  });
}
