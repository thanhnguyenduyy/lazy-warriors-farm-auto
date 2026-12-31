// Bot Tiên giới gọi thẳng API của at-sp.ssvhue.work — không cần trình duyệt / Tampermonkey.
// Chạy: node api-bot/bot.mjs            (mặc định CHỈ ĐỌC: in ra việc định làm, không gửi thao tác)
//       DRY_RUN=false node api-bot/bot.mjs   (làm thật)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLower, defaultLowerSettings, LOWER_TASKS } from "./lower.mjs";
import { createSiege } from "./siege.mjs";
import { createSectWatch } from "./watch.mjs";
import { createTower } from "./tower.mjs";
import { fitModel, keepSamples, planArena, prizeOf, samplesFrom } from "./arena.mjs";

// ---------- Cấu hình ----------
const dir = path.dirname(fileURLToPath(import.meta.url));
function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("=") && !line.trim().startsWith("#"))
      .map((line) => {
        const i = line.indexOf("=");
        return [line.slice(0, i).trim(), line.slice(i + 1).trim().replace(/^["']|["']$/g, "")];
      }),
  );
}
// Ưu tiên biến môi trường; sau đó api-bot/.env; cuối cùng dùng chung render-runner/.env
const cfgEnv = {
  ...readEnvFile(path.join(dir, "..", "render-runner", ".env")),
  ...readEnvFile(path.join(dir, ".env")),
  ...process.env,
};
const conf = (key, fallback) => (cfgEnv[key] ?? "") !== "" ? cfgEnv[key] : fallback;
const on = (key, fallback = true) => String(conf(key, fallback)) !== "false";

const BASE = conf("GAME_URL", "https://at-sp.ssvhue.work").replace(/\/$/, "");
const USERNAME = conf("GAME_USERNAME", "");
const PASSWORD = conf("GAME_PASSWORD", "");
// Cấu hình đổi được lúc đang chạy (từ trang điều khiển); lưu ra file để giữ khi khởi động lại
const SETTINGS_FILE = conf("SETTINGS_FILE", path.join(dir, "settings.json"));
const settings = {
  dryRun: on("DRY_RUN", true),
  paused: false,
  herb: conf("XIAN_HERB", "auto"), // auto = trồng theo nhu cầu (doField); hoặc id cây cố định
  herbTargets: { thanh_tam: 20, xich_qua: 12, ngoc_lo: 10, linh_truc: 30 }, // mức giữ trong kho (cây nguyên liệu của đan luyện tự tính = 1 ngày lò)
  pill: conf("XIAN_PILL", "truc_co"), // Trúc Cơ Đan (thiếu Huyết Sâm thì doFurnace luyện tạm đan khác)
  place: conf("XIAN_PLACE", "linh_son"), // Linh Sơn
  tasks: {
    collect: on("TASK_COLLECT"), // Thu tu vi
    field: on("TASK_FIELD"), // Linh điền: thu hết + gieo hết
    furnace: on("TASK_FURNACE"), // Mở lò + luyện đan
    trek: on("TASK_TREK"), // Tầm bảo
    zoo: on("TASK_ZOO"), // Thú viên: thu sản vật + cho ăn
    tower: on("TASK_TOWER"), // Thông Thiên Tháp: quét nhanh miễn phí mỗi ngày + leo tầng (thua không mất gì, không giới hạn lượt)
    forge: on("TASK_FORGE"), // Khí lô: tự rèn theo hàng đợi settings.forgeQueue
    secret: on("TASK_SECRET", false), // Bí cảnh: vào hết lượt mỗi ngày (miễn phí + lượt thêm dùng Truyền Tống Phù) — mặc định TẮT
    boss: on("TASK_BOSS"), // Boss Tiên giới 20:30
    sboss: on("TASK_SBOSS"), // Boss tông 21:00 (không uống đan)
    hunt: on("TASK_HUNT", false), // Săn yêu thú — mặc định TẮT
    siege: on("TASK_SIEGE", false), // Tự động PHÁ trận (phá xong trộm luôn) — mặc định TẮT
    steal: on("TASK_STEAL", false), // Tự động TRỘM ở động phủ đang mở — mặc định TẮT
    arena: on("TASK_ARENA"), // Luận kiếm: tối Chủ nhật tự đánh hết lượt để lên hạng (quà tuần chốt cuối CN) + thứ Hai nhận quà
  },
  healKeep: Number(conf("BOSS_HEAL_KEEP", 0)), // LUYỆN bù để giữ sẵn N viên Hồi Xuân Đan cho boss (0 = không luyện)
  healDrink: on("BOSS_HEAL_DRINK"), // Boss Tiên giới: bật "Tự uống" — có viên nào uống viên đó, hết thì thôi
  siegeMode: conf("SIEGE_MODE", "two"), // two = tối đa 2 đòn (có phù thì 2 đòn có phù) · fixed = độ bền ≤ siegeMaxHp
  siegeTalisman: on("SIEGE_TALISMAN", true), // đốt Phá Trận Phù cho trận cần phù mới 2 đòn
  siegeEvery: Number(conf("SIEGE_EVERY_SEC", 30)), // quét toàn bộ mỗi N giây (chat: ~10 giây)
  siegeMaxHp: Number(conf("SIEGE_MAX_HP", 500)), // kiểu fixed: chỉ phá trận có độ bền ≤ ngưỡng
  siegeFrom: Number(conf("SIEGE_FROM_HOUR", 5)), // tự động từ 05:00
  siegeTo: Number(conf("SIEGE_TO_HOUR", 24)), // tới 24:00
  beast: conf("XIAN_BEAST", "auto"), // auto = con mạnh nhất đã mở
  huntFrom: Number(conf("HUNT_FROM_HOUR", 8)), // CHỈ săn trong khung giờ này (8:00–8:59 giờ VN), đánh liền hết lượt
  arenaAt: Number(conf("ARENA_AT_MIN", 23 * 60 + 40)), // giờ đánh Luận kiếm tối CN (phút trong ngày, mặc định 23:40)
  arenaReserve: Number(conf("ARENA_RESERVE", 1)), // để dành N lượt tới 23:55 đánh chốt hạ (bị tụt hạng thì giành lại, không thì leo tiếp)
  arenaSamples: [],
  forgeQueue: ["huyet_con", "huyet_ho_lo", "huyet_giap", "huyet_quan", "phong_ngoa", "huyet_boi", "huyet_kiem", "xich_dao", "huyet_thuong", "huyet_bua"], // thứ tự ưu tiên rèn
  towerFrom: 0, // khung giờ leo tháp (giờ VN), mặc định 00–06h; 0–24 = cả ngày, từ > tới = vắt qua nửa đêm
  towerTo: 6,
  forgeTemper: true, // có phôi thì Tôi luyện (−30% nguyên liệu, mất phôi) // các đòn đã thấy trong trận Luận kiếm (học công thức sát thương)
  xianEnabled: on("XIAN_ENABLED"),
  lower: { ...defaultLowerSettings(), enabled: on("LOWER_ENABLED") },
};
try {
  // File cài đặt (máy local) hoặc biến SETTINGS_JSON (Render: được ghi lại trước mỗi lần deploy)
  const saved = fs.existsSync(SETTINGS_FILE)
    ? JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"))
    : JSON.parse(conf("SETTINGS_JSON", "{}"));
  delete saved.dryRun; // chế độ làm thật / chỉ đọc luôn theo DRY_RUN của máy chủ
  const lowerDefault = settings.lower;
  Object.assign(settings, saved, { tasks: { ...settings.tasks, ...saved.tasks } });
  settings.lower = {
    ...lowerDefault,
    ...(saved.lower || {}),
    tasks: { ...lowerDefault.tasks, ...(saved.lower?.tasks || {}) },
    trayKinds: { ...lowerDefault.trayKinds, ...(saved.lower?.trayKinds || {}) },
    machines: { ...lowerDefault.machines, ...(saved.lower?.machines || {}) },
  };
} catch (_error) {}
function saveSettings() {
  try {
    fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 1));
  } catch (_error) {}
}
const NORMAL_EVERY_MS = Number(conf("CHECK_SECONDS", 60)) * 1000;
const BOSS_GUARD_MS = 3 * 60_000; // trước giờ boss ngần này: không bắt đầu vòng chạy thường
const COLLECT_MIN_MINUTES = Number(conf("COLLECT_MIN_MINUTES", 30));
const TZ = conf("GAME_TIMEZONE", "Asia/Ho_Chi_Minh");

if (!USERNAME || !PASSWORD) {
  console.error("Thiếu GAME_USERNAME / GAME_PASSWORD (đặt trong api-bot/.env hoặc render-runner/.env).");
  process.exit(1);
}

// ---------- Log ----------
// Nhật ký trong bộ nhớ: { t, m } — giữ 8000 dòng (vài ngày), mất khi deploy lại
export const logs = [];
const LOG_MAX = 8000;
const fmtTime = (t) => new Date(t).toLocaleString("vi-VN", { timeZone: TZ });
const dayVN = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: TZ }); // YYYY-MM-DD
function log(message) {
  const t = Date.now();
  console.log(`${fmtTime(t)} ${message}`);
  logs.push({ t, m: message });
  if (logs.length > LOG_MAX) logs.splice(0, logs.length - LOG_MAX);
}
const LOG_CATS = ["LÀM", "LỖI", "BOSS", "TRỘM", "PHÁ TRẬN", "SĂN", "TÔNG]", "HẠ GIỚI"];
const isStatusLine = (m) => /^\[TRẠNG THÁI\]|^\[HẠ GIỚI\] cấp /.test(m); // dòng tóm tắt lặp mỗi lượt
/** Nhật ký HÔM NAY (giờ VN), mới nhất trước */
function logsFor({ f, all, n }) {
  const pick = dayVN(Date.now());
  let lines = logs.filter((l) => dayVN(l.t) === pick);
  const isXian = (m) => !m.includes("[HẠ GIỚI]");
  const match = (m, c) => c.split("|").some((k) => (k === "TIÊN GIỚI" ? isXian(m) : m.includes(k))); // "A|B" = dòng có A hoặc B
  const counts = Object.fromEntries(["TIÊN GIỚI", ...LOG_CATS].map((c) => [c, lines.filter((l) => !isStatusLine(l.m) && match(l.m, c)).length]));
  const statusLines = lines.filter((l) => isStatusLine(l.m)).length;
  if (!all) lines = lines.filter((l) => !isStatusLine(l.m));
  lines = lines.filter((l) => match(l.m, f || "TIÊN GIỚI"));
  return {
    day: pick,
    counts,
    statusLines,
    total: lines.length,
    lines: lines.slice(-(n > 0 ? Math.min(n, 2000) : 2000)).reverse().map((l) => [l.t, l.m]),
  };
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- HTTP + phiên đăng nhập ----------
let cookie = "";
let catalog = null;

async function login() {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: USERNAME, password: PASSWORD }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Đăng nhập lỗi HTTP ${res.status}: ${data.error || ""}`);
  cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  log(`[BOT] Đã đăng nhập (${USERNAME}).`);
}

async function api(method, url, body, retried = false) {
  if (!cookie) await login();
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: { cookie, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !retried) {
    log("[BOT] Phiên hết hạn, đăng nhập lại.");
    cookie = "";
    return api(method, url, body, true);
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

/** Gửi thao tác trong game. settings.dryRun chỉ in ra. Trả về true nếu thành công. */
async function act(action, label, quietError = null, onError = null, url = "/api/farm/act") {
  if (settings.dryRun) {
    log(`[DỰ ĐỊNH] ${label}  ${JSON.stringify(action)}`);
    return false;
  }
  try {
    const data = await api("POST", url, action);
    log(`[LÀM] ${label}${data.msg ? ` → ${data.msg}` : ""}`);
    return true;
  } catch (error) {
    onError?.(error.message);
    if (!quietError?.test(error.message)) log(`[LỖI] ${label}: ${error.message}`);
    return false;
  }
}

let lastX = null; // trạng thái Tiên giới đọc gần nhất (vào trận boss dùng luôn, khỏi đọc lại lúc máy chủ đông)
async function getState() {
  const data = await api("GET", "/api/farm");
  if (data.catalog) catalog = data.catalog;
  if (data.me?.xian) lastX = data.me.xian;
  logHomeEvents(data.me?.events);
  return { now: data.now, x: data.me?.xian };
}
// ---------- Tin động phủ: ai phá trận / trộm nhà mình (chỉ ghi log) ----------
// Lần đọc đầu ghi luôn các tin game còn giữ (kể cả trước lúc bot khởi động), sau đó chỉ ghi tin mới.
const HOME_EVENTS = new Set(["xsteal"]); // user 24/12/2026: người khác phá / đánh trận nhà mình không cần ghi log, chỉ ghi trộm
const seenHomeEvents = new Set();
function logHomeEvents(events) {
  for (const e of [...(events || [])].sort((a, b) => a.id - b.id)) {
    if (!HOME_EVENTS.has(e.kind) || seenHomeEvents.has(e.id)) continue;
    seenHomeEvents.add(e.id);
    // Ngắn gọn: ai làm gì nhà mình, lúc nào ([TRỘM] cho trộm, [PHÁ TRẬN] cho đánh / phá trận)
    const act = e.kind === "xbreak" ? "phá trận" : e.kind === "xhit" ? "đánh trận" : e.kind === "xcounter" ? "bị phản phệ" : String(e.text || "trộm").replace(/\s*(ở\s+)?(động phủ )?của bạn/g, "").trim();
    const at = new Date(e.at).toLocaleTimeString("vi-VN", { timeZone: TZ });
    log(`[${e.kind === "xsteal" ? "TRỘM" : "PHÁ TRẬN"}] Nhà mình ← ${e.actor} ${act} (${at})`);
  }
}
const X = () => catalog.XIAN;
const lower = createLower({ api, act: (a, l, onError, url) => act(a, l, null, onError, url), log, settings });
let fightingBoss = false; // sắp / đang đánh boss -> tạm dừng phá trận + đọc chat (dồn hết lượt gọi cho boss)
const siege = createSiege({
  fighting: () => fightingBoss,
  api,
  log,
  settings,
  name: (g, id) => name(g, id),
  sleep: (ms) => sleep(ms),
  getState: async () => ({ ...(await getState()), catalog }),
  inWindow: () => inHours(hourVN(), settings.siegeFrom, settings.siegeTo),
});
// Trong khung giờ [from, to); from > to = qua nửa đêm (vd 22 → 2)
const inHours = (h, from, to) => (from < to ? h >= from && h < to : from > to ? h >= from || h < to % 24 : false);
const hourVN = (t = Date.now()) => Number(new Date(t).toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }));
const name = (group, id) => X()[group]?.[id]?.name ?? id;

// ---------- Tác vụ thường ----------
function pendingXp(x, now) {
  // Công thức gần đúng của client (bỏ qua thưởng Linh Tuyền / phạt bị thương)
  return Math.floor((Math.min(X().sitCap, Math.max(0, now - x.sit) / 3_600_000)) * x.rate);
}

async function doCollect(x, now) {
  const pend = pendingXp(x, now);
  if (pend <= 0) return;
  if (!x.max && x.xp + pend >= x.need) {
    log(`[BOT] Tu vi đủ đột phá (${x.xp}+${pend}/${x.need}); không thu, cần tự Đột phá.`);
    return;
  }
  const minutes = (now - x.sit) / 60_000;
  const full = now >= x.fullAt;
  if (!full && minutes < COLLECT_MIN_MINUTES) return;
  await act({ type: "xianCollect" }, `Thu tu vi (~${pend})`);
}

// ---------- Canh ô chín: thu đúng mili giây chín (kẻo bị trộm) — user 17/12/2026: KHÔNG sửa trận (phí Trận Kỳ), chỉ thu nhanh hơn kẻ trộm ----------
// Kẻ trộm phá trận sẵn rồi trộm ~1 giây sau khi chín. Cách thắng: 3 giây trước giờ chín đo độ lệch giờ + độ trễ mạng tới server,
// rồi bắn loạt lệnh "thu hết" sao cho lệnh đầu TỚI server ngay trước giờ chín (sớm thì server trả 409 "Chưa ô nào chín", vô hại),
// cứ 25 ms 1 lệnh tới khi thu được (tối đa ~1,2 giây) -> ô chín nằm chờ chỉ vài chục ms.
const SHOT_PRE_MS = 3_000; // đo giờ trước giờ chín
const SHOT_GAP_MS = 25; // khoảng cách giữa các lệnh trong loạt
const SHOT_MAX = 48; // tối đa số lệnh mỗi loạt
let shotTimer = null;
let shotAt = 0;
function armFieldShot(x, serverNow) {
  if (settings.dryRun || settings.paused || !settings.xianEnabled || !settings.tasks.field || !x?.field) return;
  const next = Math.min(...x.field.filter((p) => p && p.readyAt > serverNow).map((p) => p.readyAt));
  if (!Number.isFinite(next) || (shotTimer && shotAt === next)) return;
  const wait = next - SHOT_PRE_MS - (serverNow - Date.now()) - Date.now();
  if (wait > 6 * 3600_000) return; // xa quá: vòng 60 giây sau hẹn lại (setTimeout tràn khi > 24,8 ngày)
  clearTimeout(shotTimer);
  shotAt = next;
  shotTimer = setTimeout(() => {
    shotTimer = null;
    fieldShot(next).catch((error) => log(`[LỖI] Canh ô chín: ${error.message}`));
  }, Math.max(0, wait));
}
/** Đo 3 lần, lấy lần nhanh nhất: off = giờ server − giờ máy (lấy giữa lượt đi-về), oneWay = nửa thời gian đi-về */
async function measureClock() {
  let best = null;
  for (let i = 0; i < 3; i += 1) {
    const t0 = Date.now();
    const data = await api("GET", "/api/farm");
    const t1 = Date.now();
    if (data.catalog) catalog = data.catalog;
    if (data.me?.xian) lastX = data.me.xian;
    if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, off: data.now - (t0 + t1) / 2, now: data.now, x: data.me?.xian };
  }
  return best;
}
/** Bắn loạt "thu hết" cho ô chín lúc readyAt (giờ server). Trả về số ms trễ ước tính của lệnh thu được, hoặc null */
async function harvestBurst(readyAt, clock) {
  const startLocal = readyAt - clock.off - clock.rtt / 2 - 10; // lệnh đầu tới server ~10 ms trước giờ chín
  await sleep(Math.max(0, startLocal - Date.now()));
  let done = null;
  let fatal = null;
  const inflight = [];
  for (let i = 0; i < SHOT_MAX && done === null && !fatal; i += 1) {
    const sentLocal = Date.now();
    inflight.push(
      api("POST", "/api/farm/act", { type: "xianHarvestAll" }).then(
        (d) => {
          if (done === null) done = { late: Math.round(sentLocal + clock.off + clock.rtt / 2 - readyAt), msg: d.msg };
        },
        (error) => {
          if (error.status !== 409) fatal = error;
        },
      ),
    );
    await sleep(SHOT_GAP_MS);
  }
  await Promise.all(inflight);
  if (fatal && done === null) throw fatal;
  return done;
}
async function fieldShot(readyAt) {
  if (settings.dryRun || settings.paused || !settings.xianEnabled || !settings.tasks.field) return;
  const clock = await measureClock();
  let { x } = clock;
  // các mốc chín khác nhau trong 3 giây tới: thu lần lượt từng mốc
  const times = [...new Set(x.field.filter((p) => p && p.readyAt >= readyAt && p.readyAt <= readyAt + SHOT_PRE_MS).map((p) => p.readyAt))].sort((a, b) => a - b);
  for (const t of times) {
    const plots = x.field.filter((p) => p && p.readyAt === t);
    const what = Object.entries(plots.reduce((m, p) => ((m[p.herb] = (m[p.herb] || 0) + 1), m), {})).map(([id, n]) => `${n} ${name("herbs", id)}`).join(", ");
    try {
      const r = await harvestBurst(t, clock);
      log(r ? `[LÀM] Linh điền: thu đúng giờ chín ${what} (~${r.late >= 0 ? "+" : ""}${r.late} ms, mạng ${clock.rtt} ms)${r.msg ? ` → ${r.msg}` : ""}` : `[LỖI] Linh điền: canh chín ${what} — không thu được (bị trộm hết / server chậm).`);
    } catch (error) {
      log(`[LỖI] Linh điền: thu đúng giờ chín ${what}: ${error.message}`);
    }
  }
  let now;
  ({ now, x } = await getState());
  await doField(x, now); // còn ô chín thì thu nốt + gieo lại ô trống ngay
  ({ now, x } = await getState());
  armFieldShot(x, now);
}

async function doField(x, now) {
  const ripe = x.field.filter((p) => p && now >= p.readyAt).length;
  if (ripe) {
    await act({ type: "xianHarvestAll" }, `Linh điền: thu hết ${ripe} ô`);
    if (!settings.dryRun) ({ x } = await getState());
  }
  const emptyIdx = x.field.map((p, i) => (!p || (settings.dryRun && now >= p.readyAt) ? i : -1)).filter((i) => i >= 0);
  if (!emptyIdx.length) return;
  if (settings.herb !== "auto") {
    const herb = X().herbs[settings.herb];
    if (!herb) return log(`[BOT] Không có cây "${settings.herb}".`);
    if (x.stones < herb.seed * emptyIdx.length) return log(`[BOT] Linh điền: thiếu linh thạch để gieo ${emptyIdx.length} ô ${herb.name}.`);
    await act({ type: "xianPlantAll", herb: settings.herb }, `Linh điền: gieo hết ${emptyIdx.length} ô ${herb.name}`);
    return;
  }
  const plan = herbPlan(x, emptyIdx.length);
  if (!plan.picks.length) return log("[BOT] Linh điền: không có cây nào gieo được.");
  const cost = plan.picks.reduce((sum, id) => sum + X().herbs[id].seed, 0);
  if (x.stones < cost) return log(`[BOT] Linh điền: thiếu linh thạch (${x.stones}/${cost}) để gieo ${emptyIdx.length} ô.`);
  const counts = {};
  for (const id of plan.picks) counts[id] = (counts[id] || 0) + 1;
  const what = Object.entries(counts).map(([id, n]) => `${n} ô ${name("herbs", id)}`).join(" + ");
  const why = plan.status.map((t) => `${name("herbs", t.id)} ${t.have}/${t.target}`).join(", ");
  if (Object.keys(counts).length === 1) {
    await act({ type: "xianPlantAll", herb: plan.picks[0] }, `Linh điền: gieo ${what} (kho+đang trồng: ${why})`);
    return;
  }
  log(`[TIÊN GIỚI] Linh điền theo nhu cầu: ${what} (kho+đang trồng: ${why}).`);
  for (let i = 0; i < emptyIdx.length; i += 1) {
    await act({ type: "xianPlant", plot: emptyIdx[i], herb: plan.picks[i] }, `Linh điền: gieo ô ${emptyIdx[i] + 1} ${name("herbs", plan.picks[i])}`);
  }
}
// Chọn cây cho từng ô trống theo NHU CẦU (không theo "kho ít nhất"):
// 1) cây nguyên liệu của đan đang luyện (Tụ Khí Đan -> Linh Thảo) giữ đủ 1 ngày lò; 2) cây khác dưới mức settings.herbTargets (thiếu nhiều nhất trước);
// 3) đủ hết -> lại trồng cây của đan đang luyện. Tính cả số cây sẽ thu từ ô đang trồng.
const herbOpen = (x, h) => !h.soon && stageIdx(x.realm, x.stage) >= stageIdx(h.realm || 0, h.stage ?? 0);
function herbPlan(x, slots) {
  const H = X().herbs;
  const have = {};
  for (const id of Object.keys(H)) have[id] = x.bag?.[id] || 0;
  for (const p of x.field) if (p && H[p.herb]) have[p.herb] += H[p.herb].yield;
  const pill = X().pills[settings.pill];
  const brewsPerDay = pill?.time ? Math.floor(86400 / pill.time) : 0;
  const main = Object.entries(pill?.input || {}).filter(([id]) => H[id] && herbOpen(x, H[id])).map(([id, n]) => ({ id, target: n * brewsPerDay, main: true }));
  const extra = Object.entries(settings.herbTargets || {}).filter(([id]) => H[id] && herbOpen(x, H[id]) && !main.some((m) => m.id === id)).map(([id, target]) => ({ id, target }));
  const fallback = main[0]?.id ?? Object.keys(H).find((id) => herbOpen(x, H[id]));
  const status = [...main, ...extra].map((t) => ({ ...t, have: have[t.id] }));
  const picks = [];
  for (let i = 0; i < slots; i += 1) {
    const low = (list) => list.filter((t) => have[t.id] < t.target).sort((a, b) => have[a.id] / a.target - have[b.id] / b.target)[0];
    const pick = low(main)?.id ?? low(extra)?.id ?? fallback;
    if (!pick) break;
    picks.push(pick);
    have[pick] += H[pick].yield;
  }
  return { picks, status };
}

const HEAL_PILL = "hoi_xuan";
const pillCount = (x, id) => [].concat(x.pills?.[id] ?? []).reduce((a, n) => a + (Number(n) || 0), 0);

// Lò đan + Khí lô: mở NGAY khi chín (user 30/12/2026, bỏ độ trễ 9 giây cũ).
// Vòng chạy thường cách nhau cả phút nên hẹn giờ riêng; mở hụt (sớm vài ms) thì thử lại sau 300 ms.
const openTimers = {};
const opening = {}; // đang mở -> vòng chạy và hẹn giờ không mở chồng nhau
const NOT_READY = /chưa|nhanh quá/i;
function scheduleOpen(key, ms, open, tries = 5) {
  clearTimeout(openTimers[key]);
  openTimers[key] = setTimeout(async () => {
    if (settings.paused || !settings.xianEnabled || !settings.tasks[key]) return;
    try {
      const result = await open(tries > 1 ? NOT_READY : null);
      if (result === false && tries > 1) scheduleOpen(key, 300, open, tries - 1);
      else if (result) runNow(); // chạy vòng mới để luyện / rèn món kế
    } catch (error) {
      log(`[LỖI] Mở ${key === "forge" ? "Khí lô" : "lò"}: ${error.message}`);
    }
  }, ms);
}
/** true = đã mở · false = máy chủ chưa cho mở · null = đang mở ở chỗ khác */
async function openOnce(key, action, label, quiet, after) {
  if (opening[key]) return null;
  opening[key] = true;
  try {
    const ok = await act(action, label, quiet);
    if (ok) await after?.();
    return ok;
  } finally {
    opening[key] = false;
  }
}
const takeFurnace = (pill, quiet = null) => openOnce("furnace", { type: "xianTake" }, `Mở lò (${name("pills", pill)})`, quiet);
async function doFurnace(x, now) {
  let busy = Boolean(x.furnace);
  const openIn = x.furnace ? x.furnace.readyAt - now : Infinity;
  if (openIn > 0 && openIn < 10 * 60_000) {
    const { pill } = x.furnace;
    scheduleOpen("furnace", openIn, (quiet) => takeFurnace(pill, quiet));
  }
  if (openIn <= 0) { // đã chín sẵn (bot vừa khởi động lại…) -> mở ngay trong vòng này
    const ok = await takeFurnace(x.furnace.pill);
    busy = !ok && !settings.dryRun;
    if (ok) ({ x } = await getState());
  }
  if (busy) return;
  let pillId = settings.pill;
  const heal = X().pills[HEAL_PILL];
  if (settings.healKeep > 0 && settings.tasks.boss && heal && pillCount(x, HEAL_PILL) < settings.healKeep
      && Object.entries(heal.input).every(([id, n]) => (x.bag[id] || 0) >= n)) {
    pillId = HEAL_PILL; // thiếu Hồi Xuân Đan cho boss -> luyện bù trước
  }
  let pill = X().pills[pillId];
  if (!pill) return log(`[BOT] Không có đan "${pillId}".`);
  const lacks = (p) => Object.entries(p.input).filter(([id, n]) => (x.bag[id] || 0) < n);
  const missing = lacks(pill);
  let note = pillId === HEAL_PILL ? ` (cho boss: có ${pillCount(x, HEAL_PILL)}/${settings.healKeep} viên)` : "";
  if (missing.length) {
    const lackTxt = `${pill.name}: thiếu ${missing.map(([id, n]) => `${itemName(id)} ${x.bag[id] || 0}/${n}`).join(", ")}`;
    // Không để lò đứng không: luyện tạm đan tu vi tốt nhất (tu vi kỳ vọng / giờ) đang mở và đủ nguyên liệu
    const me = stageIdx(x.realm, x.stage);
    const alt = Object.entries(X().pills)
      .filter(([id, p]) => id !== pillId && p.xp > 0 && !p.breach && me >= stageIdx(p.realm || 0, p.stage ?? 0) && !lacks(p).length)
      .sort(([, a], [, b]) => (b.xp * (b.rate ?? 1)) / b.time - (a.xp * (a.rate ?? 1)) / a.time)[0];
    if (!alt) return log(`[BOT] ${lackTxt}.`);
    [pillId, pill] = alt;
    note = ` (tạm thay — ${lackTxt})`;
  }
  await act({ type: "xianBrew", pill: pillId }, `Luyện ${pill.name}${note}`);
}

// ---------- Thông Thiên Tháp (user 24/12/2026) ----------
// Luật (game): không giới hạn lượt, bại không mất gì; "quét nhanh" nhận quà theo tầng cao nhất, mỗi ngày T.sweep.free lượt miễn phí.
// KHÔNG tự mua thêm lượt quét bằng linh thạch (user dặn) -> chỉ gọi sweep khi chưa dùng hết lượt miễn phí, không gửi `pay`.
// Leo tầng: climb = tự đánh liên tục tới khi bại. Bại thì chỉ thử lại khi sức mạnh đổi (stats / sát thương) hoặc sau 6 giờ.
const TOWER_URL = "/api/farm/xian/tower";
const towerState = { sweepDay: "" }; // leo tầng: api-bot/tower.mjs
async function doTower(x, now) {
  const T = X().tower;
  if (!x.tower || !T) return;
  const day = new Date(now).toLocaleDateString("en-CA", { timeZone: TZ });
  // x.tower.sweep = số lượt miễn phí CÒN LẠI hôm nay (không phải số đã dùng)
  const left = x.tower.sweep || 0;
  if (x.tower.top <= 0 || left <= 0 || towerState.sweepDay === day) return;
  if (settings.dryRun) return void log(`[DỰ ĐỊNH] [THÁP] Quét nhanh miễn phí ${left} lượt (tầng cao nhất ${x.tower.top}).`);
  for (let i = 0; i < left; i += 1) {
    try {
      await api("POST", TOWER_URL, { op: "sweep" }); // không gửi giá -> không bao giờ tốn linh thạch
      log(`[THÁP] Quét nhanh miễn phí (tầng cao nhất ${x.tower.top}).`);
    } catch (error) {
      if (!/nhanh quá/i.test(error.message)) log(`[LỖI] [THÁP] Quét nhanh: ${error.message}`);
      return; // lỗi -> vòng sau thử lại theo số lượt còn
    }
    await sleep(1_200);
  }
  towerState.sweepDay = day;
}

let zooWarn = "";
let nestRetryAt = 0;
/** Thú viên: chuồng xong -> Thu hết; chuồng trống (đói) -> Cho ăn hết (nếu đủ thức ăn); ổ ấp nở -> nhận */
async function doZoo(x, now) {
  if (!x.zoo || !x.pets?.length) return;
  const ripe = x.pets.filter((p) => p.readyAt != null && now >= p.readyAt);
  if (ripe.length) {
    const ok = await act({ type: "xianPetTakeAll" }, `Thú viên: thu ${ripe.map((p) => name("pets", p.id)).join(", ")}`);
    if (ok) ({ x, now } = await getState());
  }
  if (x.nest?.hatchAt && now >= x.nest.hatchAt && Date.now() >= nestRetryAt) {
    const ok = await act({ type: "xianNestTake" }, "Thú viên: nhận thú vừa nở", /Hết chuồng/i); // chuồng đầy: im lặng, chờ người dọn
    if (ok) ({ x, now } = await getState());
    else if (!settings.dryRun) nestRetryAt = Date.now() + 10 * 60_000; // chuồng đầy: 10 phút sau mới thử lại, khỏi spam log
  }
  const idle = x.pets.filter((p) => p.readyAt == null);
  if (!idle.length) return void (zooWarn = "");
  const lack = idle.filter((p) => !Object.entries(X().pets[p.id]?.feed || {}).every(([k, n]) => (x.bag[k] || 0) >= n));
  const fed = idle.filter((p) => !lack.includes(p));
  if (fed.length) await act({ type: "xianFeedAll" }, `Thú viên: cho ăn ${fed.map((p) => name("pets", p.id)).join(", ")}`);
  const warn = lack.map((p) => `${name("pets", p.id)} (cần ${Object.entries(X().pets[p.id]?.feed || {}).map(([k, n]) => `${n} ${X().mats?.[k]?.name ?? X().herbs?.[k]?.name ?? k} — có ${x.bag[k] || 0}`).join(", ")})`).join("; ");
  if (warn && warn !== zooWarn) log(`[BOT] Thú viên: thiếu thức ăn cho ${warn}.`);
  zooWarn = warn;
}

// ---------- Bí cảnh ----------
// Server tính trọn mọi tầng trong 1 lệnh xianSecret (không đổi vũ khí giữa chừng được) -> cầm sẵn vũ khí
// hợp nhất cho các tầng phải qua (tầng 1 → tầng dừng lượt trước), vào hết lượt trong ngày: miễn phí trước, rồi lượt thêm (mỗi lượt 1 Truyền Tống Phù), rồi cầm lại vũ khí cũ.
// Cao -> thấp: Truyền Tống Phù có hạn thì dành cho bí cảnh đồ tốt trước (user 01/01/2027)
const SECRET_SPOTS = [
  { spot: "van_loi", cat: "secretKd", key: "secretKd" },
  { spot: "huyet_sat", cat: "secretTc", key: "secretTc" },
  { spot: "thanh_van", cat: "secret", key: "secret" },
];
const stageIdx = (r, st = 0) => {
  let n = st;
  for (let i = 0; i < r; i += 1) n += X().stageNames[X().realms[i].stages].length;
  return n;
};
async function doSecret(x) {
  for (const S of SECRET_SPOTS) {
    const c = X()[S.cat];
    if (!c || !x[S.key]) continue;
    if (stageIdx(x.realm, x.stage) < c.stage) continue; // chưa mở
    let used = false;
    for (let run = 0; run < 6; run += 1) {
      const v = x[S.key];
      const tickets = x.bag?.[c.ticket] || 0;
      const free = v.free > 0;
      if (!free && !(v.extra > 0 && tickets > 0)) break; // hết lượt miễn phí + hết lượt thêm / hết Truyền Tống Phù
      if (!used) await measureArms("[BÍ CẢNH]").catch((error) => log(`[BÍ CẢNH] Đo vũ khí lỗi: ${error.message}`));
      used = true;
      x = (await getState()).x;
      const stuck = Math.min(v.last?.reached ?? 0, c.floors.length - 1);
      const els = c.floors.slice(0, stuck + 1).map((f) => f.el);
      await wieldBest(x, els, "[BÍ CẢNH]", `Hợp nhất cho tầng 1–${stuck + 1} (${els.map((e) => name("elements", e)).join(", ")})`);
      const label = free ? "lượt miễn phí" : `lượt thêm, dùng 1 ${itemName(c.ticket)} — còn ${tickets - 1}`;
      const ok = await act({ type: "xianSecret", spot: S.spot }, `[BÍ CẢNH] Vào ${c.name} (${label})`);
      if (!ok) break;
      x = (await getState()).x;
      const l = x[S.key]?.last;
      if (l) {
        const got = Object.entries(l.give || {}).map(([k, n]) => `${n} ${itemName(k)}`);
        if (l.stones) got.push(`${l.stones} linh thạch`);
        log(`[BÍ CẢNH] ${c.name}: ${l.reached >= c.floors.length ? `qua cả ${c.floors.length} tầng` : `qua ${l.reached}/${c.floors.length} tầng, dừng ở tầng ${l.reached + 1} (${c.floors[l.reached].name})`}${got.length ? ` · nhận ${got.join(", ")}` : ""}${l.pills ? ` · uống ${l.pills} Hồi Xuân Đan` : ""}.`);
      }
    }
    if (used) {
      await wieldBest((await getState()).x, [], "[BÍ CẢNH]", "Xong — vũ khí mạnh nhất");
      x = (await getState()).x;
    }
  }
}

// ---------- Khí lô: tự rèn theo hàng đợi (user 13/12/2026) ----------
// settings.forgeQueue = danh sách món theo thứ tự ưu tiên. Món đã có thì bỏ qua (giáp trụ rèn 1 lần; vũ khí / pháp bảo: đã có 1 cây
// loại đó là xong), thiếu nguyên liệu thì rèn món kế. Có phôi (Tôi luyện) thì dùng phôi (−30% nguyên liệu, mất phôi dù thành / bại).
// Phôi đang mặc / đang cầm (game tháo ra lúc rèn) -> không bắt đầu nếu lúc rèn trùng giờ boss (20:25–21:35) hay Luận kiếm tối CN (3 phút trước settings.arenaAt – 24:00).
// Xong: mở lò, ghi kết quả, món mới tốt hơn thì mặc / cầm (vũ khí: đo lại chỉ số thật rồi cầm cây mạnh nhất).
const ROLLED_SLOTS = ["weapon", "treasure"];
const forgeNote = {}; // id -> lý do bỏ qua đã ghi (chỉ ghi nhật ký khi đổi)
const vnMinuteMs = (t, min) => t - (minuteVN(t) * 60_000 + (t % 60_000)) + min * 60_000; // mốc hh:mm (phút trong ngày) cùng ngày VN với t
function busyWindows(start) {
  const b = X().boss;
  const sb = X().sect?.boss;
  const from = b.hour * 60 + b.minute - 5;
  const to = sb ? sb.hour * 60 + sb.minute + sb.minutes + 5 : b.hour * 60 + b.minute + b.minutes + 5;
  const out = [];
  for (const d of [0, 1]) {
    const day = start + d * 86_400_000;
    out.push([vnMinuteMs(day, from), vnMinuteMs(day, to), "giờ boss"]);
    if (weekdayVN(day) === "Sun" && settings.tasks.arena) out.push([vnMinuteMs(day, settings.arenaAt - 3), vnMinuteMs(day, 24 * 60), "Luận kiếm tối CN"]);
  }
  return out;
}
/** Đang trong khung giờ boss (20:25–21:35)? Leo tháp nghỉ hẳn, không đánh cũng không đổi vũ khí (user 28/12/2026) */
const inBossHours = (t) => busyWindows(t).some(([from, to, why]) => why === "giờ boss" && t >= from && t < to);
/** Có đang trong khung giờ leo tháp đã chọn trên trang điều khiển không */
function inTowerHours(t) {
  const { towerFrom: from, towerTo: to } = settings;
  const h = minuteVN(t) / 60;
  return from < to ? h >= from && h < to : h >= from || h < to;
}
// Thời gian rèn: bậc 0 theo ô (vũ khí 3 giờ, giáp 2 giờ…); bậc cao (từ bậc 1) dùng forgeTime.high (4 giờ) — đo thật 13/12/2026
const forgeDur = (g) => ((g.tier >= 1 && X().forgeTime.high) || X().forgeTime[g.slot] || X().forgeTime.armor) * 1000;
const forgeOwned = (x, id) => (ROLLED_SLOTS.includes(X().gear[id]?.slot) ? (x.arms || []).some((a) => a.id === id) : (x.gear || []).includes(id));
function forgeNext(x, now) {
  for (const k of Object.keys(forgeNote)) if (k !== "__wait") delete forgeNote[k]; // ghi lại lý do theo kho hiện tại
  for (const id of settings.forgeQueue || []) {
    const g = X().gear[id];
    if (!g || forgeOwned(x, id) || x.realm < g.tier) continue;
    if (ROLLED_SLOTS.includes(g.slot) && (x.arms || []).filter((a) => X().gear[a.id]?.slot === g.slot).length >= X().arms.max) {
      forgeNote[id] = `${g.name}: kho ${X().slots[g.slot].name} đã đủ ${X().arms.max} món`;
      continue;
    }
    // vũ khí + pháp bảo (Hồ Lô) KHÔNG dùng phôi để giữ món cũ; giáp, mũ, giày… thì dùng (user 29/12/2026)
    const t = settings.forgeTemper !== false && !ROLLED_SLOTS.includes(g.slot) ? x.temper?.[id] : null;
    const input = t ? t.input : g.input;
    const lack = Object.entries(input).filter(([m, n]) => (x.bag[m] || 0) < n);
    if (lack.length) {
      forgeNote[id] = `${g.name}: thiếu ${lack.map(([m, n]) => `${itemName(m)} ${x.bag[m] || 0}/${n}`).join(", ")}`;
      continue;
    }
    if (t?.worn) {
      const dur = forgeDur(g);
      const clash = busyWindows(now).find(([a, b]) => now < b && now + dur > a);
      if (clash) return { id, g, t, wait: `${g.name}: phôi ${t.base} đang dùng, rèn bây giờ trùng ${clash[2]} — chờ` };
    }
    return { id, g, t };
  }
  return null;
}
async function wearIfBetter(x, id, tag) {
  const g = X().gear[id];
  if (!g) return;
  if (g.slot === "weapon") {
    armStats = null;
    await measureArms(tag).catch((error) => log(`${tag} Đo vũ khí lỗi: ${error.message}`));
    return;
  }
  if (g.slot === "treasure") {
    const val = (a) => (X().gear[a.id]?.stats?.atk || 0) * (a.dmg || 1) * (1 + 0.05 * (x.enh?.[a.id] || 0));
    const best = (x.arms || []).filter((a) => X().gear[a.id]?.slot === "treasure").sort((a, b) => val(b) - val(a))[0];
    if (best && x.trs !== best.u) await act({ type: "xianWield", arm: best.u }, `${tag} Cầm pháp bảo mạnh nhất: ${name("gear", best.id)}`);
    return;
  }
  const cur = X().gear[x.equip?.[g.slot]];
  if (x.equip?.[g.slot] !== id && (!cur || g.tier > cur.tier)) await act({ type: "xianWield", gear: id }, `${tag} Mặc ${g.name}`);
}
/** Mở Khí lô, ghi kết quả, mặc / cầm nếu tốt hơn */
function takeForge(gear, quiet = null) {
  const tag = "[RÈN]";
  return openOnce("forge", { type: "xianForgeTake" }, `${tag} Mở Khí lô (${name("gear", gear)})`, quiet, async () => {
    const { x, now } = await getState();
    const f = x.forge;
    if (f?.ok) {
      const a = (x.arms || []).find((arm) => arm.u === f.u);
      log(`${tag} THÀNH ${name("gear", f.gear)}${a ? ` — Công ×${a.dmg}${a.crit ? `, chí mạng ${Math.round(a.crit * 1000) / 10}%` : ""}, phẩm ${X().arms.quality[a.q >= X().arms.roll.masterAt ? 2 : a.q >= X().arms.roll.fineAt ? 1 : 0]}` : ""}.`);
      // Đo vũ khí phải cầm thử từng cây -> đang giờ boss thì để lúc chuẩn bị boss đo
      if (X().gear[f.gear]?.slot === "weapon" && busyWindows(now).some(([from, to]) => now >= from && now < to)) armStats = null;
      else await wearIfBetter(x, f.gear, tag);
    } else if (f) log(`${tag} BẠI ${name("gear", f.gear)} — mất nguyên liệu${x.temper ? " (và phôi nếu có)" : ""}.`);
  });
}
async function doForge(x, now) {
  const tag = "[RÈN]";
  if (x.smith) {
    const { gear, readyAt } = x.smith;
    if (now < readyAt) {
      if (readyAt - now < 10 * 60_000) scheduleOpen("forge", readyAt - now, (quiet) => takeForge(gear, quiet));
    } else {
      if (!(await takeForge(gear))) return;
      ({ x, now } = await getState());
    }
  }
  const next = forgeNext(x, now);
  status.forge = { next: next ? next.g.name : null, wait: next?.wait ?? null, notes: Object.entries(forgeNote).filter(([k]) => k !== "__wait").map(([, v]) => v) };
  if (x.smith || !next) return; // đang rèn / hết việc
  if (next.wait) {
    if (forgeNote.__wait !== next.wait) log(`${tag} ${next.wait}.`);
    forgeNote.__wait = next.wait;
    return;
  }
  delete forgeNote.__wait;
  const label = `${tag} Rèn ${next.g.name}${next.t ? ` dùng phôi ${next.t.base} (−${Math.round(X().temper * 100)}% nguyên liệu)` : ""}`;
  await act(next.t ? { type: "xianForge", gear: next.id, base: true } : { type: "xianForge", gear: next.id }, label);
}

async function doTrek(x, now) {
  let away = Boolean(x.trek);
  if (x.trek && now >= x.trek.readyAt) {
    const ok = await act({ type: "xianTrekTake" }, `Tầm bảo: nhận đồ ở ${name("places", x.trek.place)}`);
    away = !ok && !settings.dryRun;
    if (ok) ({ x } = await getState());
  }
  if (away) return;
  const place = X().places[settings.place];
  if (!place) return log(`[BOT] Không có địa điểm "${settings.place}".`);
  if (x.realm < place.realm) return log(`[BOT] Chưa đủ cảnh giới để đi ${place.name}.`);
  if (x.stones < place.cost) return log(`[BOT] Thiếu linh thạch đi ${place.name} (${x.stones}/${place.cost}).`);
  await act({ type: "xianTrek", place: settings.place }, `Tầm bảo: đi ${place.name}`);
}

// ---------- Săn yêu thú (không tự uống đan, không bỏ chạy) ----------
const beastLocked = (x, b) => x.realm < (b.realm || 0) || (x.realm === (b.realm || 0) && x.stage < (b.stage || 0));
function pickBeast(x) {
  const beasts = Object.entries(X().beasts).filter(([, b]) => !beastLocked(x, b));
  if (settings.beast !== "auto") return beasts.some(([id]) => id === settings.beast) ? settings.beast : null;
  return beasts.at(-1)?.[0] ?? null; // con mạnh nhất đã mở
}

let huntBusy = false;
/** manual = bấm "Săn ngay": bỏ qua giờ săn / công tắc Săn / chế độ chỉ đọc, đánh liền hết lượt. */
async function doHunt(x, now, manual = false) {
  // Không săn gần / trong giờ Boss
  const near = (kind) => {
    const b = status[kind];
    return b && settings.tasks[kind] && (b.phase === "live" || (b.phase === "soon" && b.from - now < 10 * 60_000));
  };
  if (near("boss") || near("sboss")) {
    if (manual) log("[SĂN] Sắp / đang giờ Boss — để dành sức đánh Boss, không săn.");
    return;
  }
  const live = x.hunt && now < x.hunt.fleeAt;
  const hour = Number(new Date(now).toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }));
  if (!manual && !live && hour !== settings.huntFrom) return; // chỉ săn trong khung giờ đã chọn
  if (!live && (x.huntsLeft || 0) <= 0) {
    if (manual) log("[SĂN] Hết lượt săn hôm nay.");
    return;
  }
  if (!manual && settings.dryRun) return log(`[DỰ ĐỊNH] [SĂN] Săn ${name("beasts", pickBeast(x) ?? "?")} (còn ${x.huntsLeft} lượt).`);
  if (huntBusy) return;
  huntBusy = true;
  try {
    if (manual) log(`[SĂN] Bấm Săn ngay: đánh liền ${live ? "trận đang dở + " : ""}${x.huntsLeft} lượt.`);
    if (!live) await measureArms("[SĂN]").catch((error) => log(`[SĂN] Đo vũ khí lỗi: ${error.message}`));
    // Đánh liền hết lượt (tự động: trong khung giờ)
    for (let i = 0; i < 20 && !stopping && !settings.paused && (manual || settings.tasks.hunt); i += 1) {
      const fresh = i === 0 ? { now, x } : await getState();
      const stillLive = fresh.x.hunt && fresh.now < fresh.x.hunt.fleeAt;
      const h = Number(new Date(fresh.now).toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }));
      if (!stillLive && ((fresh.x.huntsLeft || 0) <= 0 || (!manual && h !== settings.huntFrom))) break;
      await huntOnce(fresh.x, fresh.now);
    }
    const after = await getState();
    if (!after.x.hunt) await wieldBest(after.x, [], "[SĂN]", "Săn xong — vũ khí mạnh nhất");
  } finally {
    huntBusy = false;
  }
}

async function huntOnce(x, now) {
  const live = x.hunt && now < x.hunt.fleeAt;
  const beast = live ? x.hunt.beast : pickBeast(x);
  if (!beast) return log("[SĂN] Chưa chọn được yêu thú (chưa mở khóa?).");
  if (!live) {
    try {
      await api("POST", "/api/farm/act", { type: "xianHuntStart", beast });
    } catch (error) {
      return log(`[LỖI] [SĂN] Không bắt đầu được ${name("beasts", beast)}: ${error.message}`);
    }
    log(`[SĂN] Bắt đầu săn ${name("beasts", beast)} (còn ${x.huntsLeft - 1} lượt).`);
  } else {
    log(`[SĂN] Tiếp tục trận ${name("beasts", beast)} đang dở.`);
  }
  await huntFight();
}

async function huntFight() {
  const cooldown = X().hunt.cooldownMs;
  let armChecked = "";
  let hits = 0;
  let { now, x } = await getState();
  while (x.hunt && !stopping && !settings.paused) {
    const h = x.hunt;
    // Đổi vũ khí khắc hệ yêu thú (hệ ngẫu nhiên mỗi trận)
    if (h.el && armChecked !== h.el) {
      armChecked = h.el;
      await wieldBest(x, [h.el], "[SĂN]", `Hệ ${name("elements", h.el)} — vũ khí mạnh nhất`);
    }
    try {
      const data = await api("POST", "/api/farm/act", { type: "xianHit" });
      hits += 1;
      if (data.me?.xian) {
        x = data.me.xian;
        now = data.now ?? Date.now();
      } else ({ now, x } = await getState());
    } catch (error) {
      if (!/hồi chiêu/i.test(error.message)) {
        log(`[SĂN] Lỗi đánh: ${error.message}`);
        await sleep(3_000);
        ({ now, x } = await getState());
      }
    }
    if (x.hunt && now >= x.hunt.fleeAt + 5_000) break; // hết giờ mà server chưa chốt
    await sleep(cooldown + 120);
  }
  ({ now, x } = await getState());
  const c = x.catch;
  if (c) {
    const result = c.won
      ? `THẮNG — nhận ${Object.entries(c.drop || {}).map(([id, n]) => `${n} ${name("mats", id)}`).join(", ")}, ${c.stones} linh thạch`
      : c.dead ? "THUA (bị đánh gục)" : "yêu thú chạy mất";
    log(`[SĂN] ${name("beasts", c.beast)}: ${result} · ${hits} đòn · còn ${x.huntsLeft} lượt.`);
  }
}

export const status = { xian: null, boss: null, sboss: null, arena: null, updatedAt: 0 };
function summarize(x, now) {
  const plots = x.field.filter(Boolean);
  status.xian = {
    now,
    pending: pendingXp(x, now),
    xp: x.xp,
    need: x.need,
    stones: x.stones,
    realm: x.realm,
    stage: x.stage,
    fieldUsed: plots.length,
    fieldTotal: x.field.length,
    fieldReadyAt: plots.length ? Math.min(...plots.map((p) => p.readyAt)) : null,
    furnace: x.furnace ? { name: name("pills", x.furnace.pill), readyAt: x.furnace.readyAt } : null,
    trek: x.trek ? { name: name("places", x.trek.place), readyAt: x.trek.readyAt } : null,
    weapon: (() => {
      const a = (x.arms || []).find((arm) => arm.u === x.arm);
      return a ? name("gear", a.id) : "Tay không";
    })(),
    bag: x.bag,
    huntsLeft: x.huntsLeft,
    zoo: x.zoo && x.pets?.length ? {
      n: x.pets.length,
      ripe: x.pets.filter((p) => p.readyAt != null && now >= p.readyAt).length,
      hungry: x.pets.filter((p) => p.readyAt == null).length,
      next: Math.min(...x.pets.filter((p) => p.readyAt != null).map((p) => p.readyAt), Infinity),
    } : null,
    secret: SECRET_SPOTS.filter((S) => X()[S.cat] && x[S.key] && stageIdx(x.realm, x.stage) >= X()[S.cat].stage).map((S) => ({
      name: X()[S.cat].name,
      free: x[S.key].free,
      extra: x[S.key].extra,
      tickets: x.bag?.[X()[S.cat].ticket] || 0,
      n: x[S.key].n,
      total: x[S.key].total,
      floors: X()[S.cat].floors.length,
      reached: x[S.key].last?.reached ?? null,
      day: x[S.key].last?.day ?? null,
    })),
    healPills: pillCount(x, HEAL_PILL),
    qiLeft: x.qiLeft,
    phu: x.bag?.pha_tran_phu || 0,
    siegeDmg: x.siegeDmg,
    siegeDmgLow: Math.round((x.siegeDmg * (X().siege?.lowMul || X().siege?.atkMul || 1)) / (X().siege?.atkMul || 1)), // đánh nhà cảnh giới thấp hơn
    mp: x.stats?.mp,
    hurtUntil: x.hurt && now < x.hurt.until ? x.hurt.until : null,
    huntPerDay: X().hunt.perDay,
    smith: x.smith ? { name: name("gear", x.smith.gear), readyAt: x.smith.readyAt } : null,
  };
  status.updatedAt = Date.now();
}

async function normalRound(readOnly = false) {
  if (settings.xianEnabled) await xianRound(readOnly);
  if (!readOnly && settings.lower.enabled) await lower.round();
}

async function xianRound(readOnly = false) {
  const { now, x } = await getState();
  if (!x?.on) return log("[BOT] Tài khoản chưa mở Tiên giới.");
  summarize(x, now);
  if (readOnly) return;
  const at = (t) => (now >= t ? "XONG" : new Date(t).toLocaleTimeString("vi-VN", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }));
  const plots = x.field.filter(Boolean);
  const fieldNext = plots.length ? Math.min(...plots.map((p) => p.readyAt)) : null;
  log(
    `[TRẠNG THÁI] tu vi chờ ~${pendingXp(x, now)} (${x.xp}/${x.need}) · linh thạch ${x.stones}` +
      ` · Linh điền ${plots.length}/${x.field.length} ô${fieldNext ? `, chín ${at(fieldNext)}` : ""}` +
      ` · lò ${x.furnace ? `${name("pills", x.furnace.pill)} ${at(x.furnace.readyAt)}` : "nghỉ"}` +
      ` · tầm bảo ${x.trek ? `${name("places", x.trek.place)} ${at(x.trek.readyAt)}` : "chưa đi"}`,
  );
  const tasks = [
    ["collect", doCollect],
    ["field", doField],
    ["furnace", doFurnace],
    ["trek", doTrek],
    ["zoo", doZoo],
    ["tower", doTower],
    ["forge", doForge],
    ["secret", doSecret],
    ["hunt", doHunt],
  ];
  for (const [key, fn] of tasks) {
    if (!settings.tasks[key]) continue;
    try {
      // Lấy lại trạng thái mới sau mỗi tác vụ có thao tác
      const fresh = settings.dryRun ? { now, x } : await getState();
      await fn(fresh.x, fresh.now);
    } catch (error) {
      log(`[LỖI] ${key}: ${error.message}`);
    }
  }  try {
    const fresh = await getState();
    armFieldShot(fresh.x, fresh.now);
  } catch (_error) {}
}

// ---------- Boss ----------
// 2 trận boss cùng luật: Boss Tiên giới (20:30, có uống Hồi Xuân Đan) và Boss tông (21:00, KHÔNG uống đan — user 07/12/2026)
const FIGHTS = {
  boss: { url: "/api/farm/xian/boss", cfg: () => X().boss, tag: "[BOSS]", heal: true },
  sboss: { url: "/api/farm/xian/sboss", cfg: () => X().sect?.boss, tag: "[BOSS TÔNG]", heal: false },
};
const bossDay = {};
const bossSummaryDone = {};
const bossCantLogged = {};
const itemName = (k) => X().mats?.[k]?.name ?? X().cores?.[k]?.name ?? X().herbs?.[k]?.name ?? X().pills?.[k]?.name ?? k;

// ---------- Chọn vũ khí theo chỉ số THẬT ----------
// Cầm thử từng vũ khí (ngoài trận), đọc Công kích + Chí mạng game tính (đã gồm cường hóa, phẩm, trang bị khác),
// rồi điểm = công × (1 + chí mạng × (hệ số chí mạng − 1)) × khắc hệ (×1,2) / bị khắc (×0,8). Đo lại khi đổi đồ / lên cấp / sau 3 giờ.
let armStats = null; // { sig, at, list: [{ u, id, el, atk, crit }] }
const armSig = (x) => JSON.stringify([(x.arms || []).map((a) => [a.u, a.id, a.gold]), x.enh, x.realm, x.stage, { ...x.equip, weapon: null }]);
const weaponsOf = (x) => (x.arms || []).filter((a) => X().gear[a.id]?.slot === "weapon");
function elemFactor(armEl, foeEl) {
  if (!foeEl || !armEl) return 1;
  const E = X().elements;
  const M = X().elemMul || { win: 1.2, lose: 0.8 };
  return E[armEl]?.beats === foeEl ? M.win : E[foeEl]?.beats === armEl ? M.lose : 1;
}
function armScores(x, foeEls = []) {
  const critMul = X().hunt?.critMul ?? 1.5;
  const owned = weaponsOf(x);
  const measured = armStats?.list?.filter((m) => owned.some((a) => a.u === m.u));
  const rows = measured?.length === owned.length && owned.length
    ? measured.map((m) => ({ ...m, base: m.atk * (1 + m.crit * (critMul - 1)) }))
    : owned.map((a) => ({ u: a.u, id: a.id, el: X().gear[a.id]?.el, base: (X().gear[a.id]?.stats?.atk || 48) * (a.dmg || 1) * (1 + 0.05 * (x.enh?.[a.id] || 0)) * (1 + (a.crit || 0) * (critMul - 1)) })); // chưa đo: ước lượng (tính cả Công gốc: bậc 1 = 240, bậc 0 = 48)
  const els = foeEls.length ? foeEls : [null];
  return rows.map((r) => ({ ...r, score: els.reduce((sum, el) => sum + r.base * elemFactor(r.el, el), 0) / els.length })).sort((a, b) => b.score - a.score);
}
async function measureArms(tag) {
  let { x } = await getState();
  if (armStats && armStats.sig === armSig(x) && Date.now() - armStats.at < 3 * 3600_000) return;
  if (settings.dryRun || weaponsOf(x).length < 2) return;
  const list = [];
  let bad = false; // có cây đo hỏng -> đo lại sớm, không giữ kết quả 3 giờ
  for (const a of weaponsOf(x)) {
    try {
      if (x.arm !== a.u) {
        await api("POST", "/api/farm/act", { type: "xianWield", arm: a.u });
        x = (await getState()).x;
      }
      // đọc nhầm (chưa đổi được cây / chỉ số chưa cập nhật) -> bỏ, đừng ghi số sai cho cây này
      if (x.arm !== a.u || (a.crit > 0 && !x.stats?.crit)) throw new Error("chỉ số đọc không khớp cây đang thử");
      list.push({ u: a.u, id: a.id, el: X().gear[a.id]?.el, atk: x.stats?.atk ?? 0, crit: x.stats?.crit ?? 0 });
    } catch (error) {
      bad = true;
      log(`${tag} Thử ${name("gear", a.id)} lỗi: ${error.message}`);
    }
  }
  if (!list.length) return;
  // đo thiếu cây: coi như hết hạn sau 1 phút
  armStats = { sig: armSig(x), at: bad ? Date.now() - 3 * 3600_000 + 60_000 : Date.now(), list };
  log(`${tag} Đo vũ khí (chỉ số thật): ${list.map((m) => `${name("gear", m.id)} công ${m.atk}, chí mạng ${Math.round(m.crit * 1000) / 10}%`).join(" · ")}.`);
  await wieldBest(x, [], tag, "mạnh nhất");
}
/** Cầm vũ khí điểm cao nhất cho các hệ đối thủ (rỗng = không theo hệ). Trả về dòng tóm tắt. */
async function wieldBest(x, foeEls, tag, why) {
  const best = armScores(x, foeEls)[0];
  if (!best) return null;
  if (x.arm === best.u) {
    log(`${tag} ${why}: đang cầm ${name("gear", best.id)}.`);
    return best;
  }
  const ok = await act({ type: "xianWield", arm: best.u }, `${tag} ${why}: cầm ${name("gear", best.id)}`);
  if (ok) {
    x.arm = best.u;
    if (lastX) lastX.arm = best.u;
  }
  return best;
}

/** Chuẩn bị trước giờ boss (lúc máy chủ còn rảnh): đo vũ khí + cầm cây mạnh nhất, bật/tắt Tự uống Hồi Xuân Đan */
const bossPrep = {};
async function prepBoss(kind, day) {
  const F = FIGHTS[kind];
  await measureArms(F.tag).catch((error) => log(`${F.tag} Đo vũ khí lỗi: ${error.message}`));
  try {
    const { x } = await getState();
    await wieldBest(x, [], F.tag, "Chuẩn bị (chưa lộ hệ) — vũ khí mạnh nhất");
    const want = F.heal && settings.healDrink;
    if (Boolean(x.bossAuto) !== want) {
      await act({ type: "xianBossAuto", on: want }, `${F.tag} ${want ? "Bật" : "Tắt"} Tự uống Hồi Xuân Đan (đang có ${pillCount(x, HEAL_PILL)} viên)`);
    } else log(`${F.tag} Tự uống Hồi Xuân Đan: ${want ? `BẬT (có ${pillCount(x, HEAL_PILL)} viên)` : "TẮT"}.`);
    bossPrep[kind] = day;
  } catch (error) {
    log(`${F.tag} Chuẩn bị lỗi: ${error.message}`);
  }
}

const TOP_LOG_MS = 10_000; // trong trận: ghi top 3 mỗi 10 giây
/** "1. A 54.540 (+910/s) · 2. …" — prev = { at, d: {tên: sát thương} } của lần ghi trước để tính tốc độ từng người */
function topLine(top, prev, at) {
  const secs = prev ? (at - prev.at) / 1000 : 0;
  return (top || []).slice(0, 3).map((p, i) => {
    const before = prev?.d[p.name];
    const speed = secs > 0 && before !== undefined ? ` (+${Math.round((p.d - before) / secs)}/s)` : "";
    return `${i + 1}. ${p.name}${p.me ? " (bạn)" : ""} ${p.d}${speed}`;
  }).join(" · ");
}

/**
 * Đánh boss nhanh nhất có thể:
 * - Vòng ĐÁNH gửi đòn theo nhịp `gap` (bắt đầu = hồi chiêu), không chờ đọc HP giữa các đòn.
 *   Server cho lệch graceMs nên nhịp tự rút xuống tới hồi chiêu − grace/2; gặp "Chưa hồi chiêu" thì nới ra và bấm lại sau 60ms.
 * - Vòng XEM chạy song song: đọc HP boss mỗi 3 giây (1 giây khi boss còn ≤ 3% HP), đổi vũ khí khắc hệ, phát hiện bị gục / hết trận.
 */
async function bossFight(kind = "boss", seen = null) {
  const F = FIGHTS[kind];
  let view = seen || (await api("GET", F.url)); // vòng chính vừa đọc trận -> dùng luôn
  let boss = view.boss;
  bossDay[kind] = boss.day;
  log(`${F.tag} Vào trận ${boss.name} (cấp ${boss.lv}).`);
  const B = F.cfg() || X().boss;
  const cooldown = B.cooldownMs;
  const grace = B.graceMs ?? 150;
  // Nhịp gửi đòn: tự chỉnh trong [hồi chiêu − grace/2, hồi chiêu + 50]. Bị "chưa hồi chiêu" +15ms, 5 đòn liền OK −5ms
  // (cân bằng — bản cũ +25 / −10 mỗi 15 đòn nên nhịp trôi dần lên trần 1,2 giây, mất ~150 đòn/trận — 09/12/2026).
  const minGap = cooldown - Math.floor(grace / 2);
  const maxGap = cooldown + 50;
  let gap = minGap + 25;
  let rttSum = 0;
  let rttN = 0;
  let lastLogAt = Date.now();
  let lastLogHits = 0;
  let clockOff = view.now - Date.now(); // giờ server − giờ máy
  let armChecked = "";
  let stop = false;
  let stopMsg = "";
  let lowLogged = false;
  let hits = 0;
  let cdErr = 0;
  let okStreak = 0;
  let lastSend = 0;
  let lastErr = "";
  const started = Date.now();
  let topPrev = null; // lần ghi top 3 gần nhất

  function logTop(b, force = false) {
    const at = Date.now();
    if (!b?.top?.length || (!force && topPrev && at - topPrev.at < TOP_LOG_MS - 500)) return;
    const me = b.mine?.rank > 3 ? ` · bạn hạng ${b.mine.rank}: ${b.mine.d}` : "";
    log(`${F.tag} Top 3 (boss còn ${b.hp}): ${topLine(b.top, topPrev, at)}${me}`);
    // lưu mọi người trong bảng: ai mới leo lên top 3 vẫn tính được tốc độ
    topPrev = { at, d: Object.fromEntries(b.top.map((p) => [p.name, p.d])) };
  }

  async function refresh(fetch = true) {
    if (fetch) view = await api("GET", F.url);
    boss = view.boss;
    status[kind] = boss;
    clockOff = view.now - Date.now();
    if (boss.phase !== "live" || view.now >= boss.to) return void (stop = true);
    if (settings.paused || !settings.tasks[kind]) {
      stopMsg = "${F.tag} Dừng đánh (bot tạm dừng hoặc đã tắt Boss).";
      return void (stop = true);
    }
    if (!boss.mine?.can) {
      stopMsg = "${F.tag} Chưa đủ cảnh giới để đánh.";
      return void (stop = true);
    }
    // Chọn vũ khí khắc hệ khi hệ được tiết lộ
    if (boss.el && armChecked !== boss.el) {
      armChecked = boss.el;
      const x = lastX || (await getState()).x; // dùng trạng thái đã có (đo trước giờ boss) — vào trận nhanh hơn
      await wieldBest(x, [boss.el], F.tag, `Hệ ${name("elements", boss.el)} — vũ khí mạnh nhất`);
    }
    logTop(boss);
    if (!lowLogged && boss.max && boss.hp <= boss.max * 0.03) {
      lowLogged = true;
      log(`${F.tag} Boss còn ${boss.hp}/${boss.max} HP — đọc HP mỗi giây, canh đòn kết liễu.`);
    }
  }

  if (bossPrep[kind] !== boss.day) try {
    const { x } = await getState();
    const want = F.heal && settings.healDrink;
    if (Boolean(x.bossAuto) !== want) {
      await act({ type: "xianBossAuto", on: want }, `${F.tag} ${want ? "Bật" : "Tắt"} Tự uống Hồi Xuân Đan (đang có ${pillCount(x, HEAL_PILL)} viên)`);
    } else if (want) log(`${F.tag} Tự uống Hồi Xuân Đan: BẬT (có ${pillCount(x, HEAL_PILL)} viên).`);
  } catch (error) {
    log(`${F.tag} Không bật được Tự uống: ${error.message}`);
  }
  await refresh(false); // dùng luôn trận vừa đọc lúc vào
  const watcher = (async () => {
    while (!stop) {
      await sleep(lowLogged ? 1_000 : 3_000);
      if (stop) break;
      try {
        await refresh();
      } catch (error) {
        log(`${F.tag} Lỗi đọc trận: ${error.message}`);
      }
    }
  })();

  while (!stop) {
    const me = boss.mine || {};
    const serverNow = Date.now() + clockOff;
    if (me.dead && serverNow < me.dead) {
      await sleep(Math.min(1_000, me.dead - serverNow + 100));
      continue;
    }
    if (settings.dryRun) {
      log(`[DỰ ĐỊNH] ${F.tag} Đánh (HP boss ${boss.hp}/${boss.max}, mỗi đòn ~${me.dmg}).`);
      await sleep(10_000);
      continue;
    }
    const wait = lastSend + gap - Date.now();
    if (wait > 0) await sleep(wait);
    if (stop) break;
    lastSend = Date.now();
    try {
      const data = await api("POST", `${F.url}/hit`, {});
      rttSum += Date.now() - lastSend;
      rttN += 1;
      if (data?.boss) boss = data.boss; // đòn trả về trận mới nhất (HP, hạng)
      hits += 1;
      okStreak += 1;
      if (okStreak >= 5 && gap > minGap) {
        gap = Math.max(minGap, gap - 5);
        okStreak = 0;
      }
      if (hits % 60 === 0) {
        const m = boss.mine || {};
        const per = (Date.now() - lastLogAt) / (hits - lastLogHits) / 1000;
        log(`${F.tag} Đã đánh ${hits} đòn (phút vừa rồi ${per.toFixed(2)} giây/đòn · nhịp ${gap}ms · mạng ~${Math.round(rttSum / Math.max(1, rttN))}ms · ${cdErr} lần sớm); boss còn ${boss.hp}/${boss.max}; tổng ${m.d} sát thương, hạng ${m.rank ?? "–"}.`);
        lastLogAt = Date.now();
        lastLogHits = hits;
        rttSum = 0;
        rttN = 0;
      }
    } catch (error) {
      okStreak = 0;
      if (/hồi chiêu/i.test(error.message)) {
        cdErr += 1;
        gap = Math.min(maxGap, gap + 15);
        lastSend = Date.now() - gap + 40; // bấm lại sau 40ms
      } else if (/bị hạ|rút lui|kết thúc|đã hết/i.test(error.message)) {
        stop = true;
      } else {
        if (error.message !== lastErr) log(`${F.tag} Lỗi đánh: ${error.message}`);
        lastErr = error.message;
        lastSend = Date.now() + (/nhanh quá/i.test(error.message) ? 300 : 1_000) - gap; // nhanh quá: nghỉ 0,3 giây; lỗi khác: nghỉ 1 giây rồi đọc lại trận
        try {
          await refresh();
        } catch (_error) {}
      }
    }
  }
  await watcher;
  if (stopMsg) log(stopMsg);
  try {
    await wieldBest((await getState()).x, [], F.tag, "Hết trận — vũ khí mạnh nhất (cho phá trận)");
  } catch (_error) {}

  const end = (await api("GET", F.url)).boss;
  logTop(end, true); // bảng chốt trận
  if (bossSummaryDone[kind] !== end.day) {
    bossSummaryDone[kind] = end.day;
    const m = end.mine || {};
    const rate = hits ? ` (${((Date.now() - started) / hits / 1000).toFixed(2)} giây/đòn, ${cdErr} lần sớm quá phải bấm lại)` : "";
    const prize = end.prize ? ` · thưởng: ${Object.entries(end.prize.give || {}).map(([k, n]) => `${n} ${itemName(k)}`).join(", ")}${end.prize.stones ? `, ${end.prize.stones} linh thạch` : ""}${end.prize.contrib ? `, ${end.prize.contrib} cống hiến` : ""}${end.prize.kill ? " (có thưởng kết liễu!)" : ""}` : "";
    log(`${F.tag} Kết thúc (${end.phase}${end.killer ? `, ${end.killer} kết liễu` : ""}). Bot ra ${hits} đòn${rate}. Tổng của bạn: ${m.n ?? 0} đòn, ${m.d ?? 0} sát thương, hạng ${m.rank ?? "–"}${prize}.`);
  }
}

// ---------- Vòng chính ----------
let stopping = false;
let nextNormal = 0;
export function runNow() {
  nextNormal = 0;
}
// ---------- Luận kiếm đài ----------
// Quà tuần chốt cuối Chủ nhật -> tối CN (settings.arenaAt, mặc định 23:40: muộn để người khác ít thời gian đánh lại, vẫn dư giờ thử lại)
// đánh hết lượt trừ settings.arenaReserve lượt dự phòng; 23:55 (ARENA_FINAL) đánh nốt lượt dự phòng để chốt hạ
// (bị đánh tụt hạng trong lúc chờ thì giành lại, không thì leo tiếp — kế hoạch luôn tính cho mọi lượt còn lại nên không phí lượt).
// đánh hết lượt theo kế hoạch tối ưu (arena.mjs: học công thức sát thương từ trận thật + mô phỏng + quy hoạch động);
// thứ Hai mở Luận kiếm đài để nhận quà. Thua không mất hạng -> luôn đánh hết lượt. Không tính ngũ hành -> cầm cây Công/Chí mạng cao nhất.
const ARENA_URL = "/api/farm/xian/arena";
const ARENA_TAG = "[LUẬN KIẾM]";
const arenaDone = { main: null, final: null, mainRank: null, claim: null, tries: 0, triesKey: null, nextTry: 0, seen: 0 };
const ARENA_FINAL = 23 * 60 + 55; // 23:55 đánh chốt hạ
const ARENA_LAST = 23 * 60 + 59; // sau 23:59 thôi (sang ngày mới là quà tuần đã chốt)
let arenaBusy = false;
const weekdayVN = (t = Date.now()) => new Date(t).toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" }); // Sun, Mon, ...
const minuteVN = (t = Date.now()) => {
  const [h, m] = new Date(t).toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).split(":").map(Number);
  return (h % 24) * 60 + m;
};
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const pctTxt = (p) => `${Math.round(p * 100)}%`;
const arenaCfg = () => X().arena;
const critMulOf = () => X().hunt?.critMul ?? 1.5;
// Bảng xếp hạng đầy đủ nhất có được: top (tối đa `show` người) + 5 đối thủ + chính mình
function arenaLadder(d) {
  const m = new Map();
  for (const r of [...(d.top || []), ...(d.targets || []), d.mine && d.rank ? { ...d.mine, rank: d.rank } : null]) if (r?.rank) m.set(r.rank, r);
  return [...m.values()].sort((a, b) => a.rank - b.rank);
}
function arenaStatusFrom(d, extra = {}) {
  status.arena = { ...(status.arena || {}), rank: d.rank, size: d.size, left: d.left, prize: prizeOf(arenaCfg(), d.rank), model: fitModel(settings.arenaSamples), ...extra, updatedAt: Date.now() };
}
function arenaPlanNow(d, x) {
  const me = { hp: d.mine.hp, atk: d.mine.atk, def: d.mine.def, crit: x.stats?.crit ?? 0, dodge: x.stats?.dodge ?? 0 };
  const top = arenaLadder(d);
  const plan = planArena({ rank: d.rank, top, left: Math.max(1, d.left), me, cfg: arenaCfg(), model: fitModel(settings.arenaSamples), critMul: critMulOf() });
  const line = plan.choices.map((c) => `#${c.rank} ${c.name} ${pctTxt(c.p)}`).join(" · ");
  return { plan, top, line };
}
const modelTxt = (m) => (m.n >= 6 ? `đã học từ ${m.n} đòn (dạng ${m.form}, sai số ~${Math.round((m.err ?? 0) * 100)}%)` : `chưa đủ dữ liệu (${m.n} đòn) — dùng công thức ước lượng`);

/** Đánh hết lượt Luận kiếm hôm nay theo kế hoạch tối ưu. preview = chỉ tính + ghi kế hoạch, không đánh. Trả về số trận còn lại. */
async function arenaRun(reason, { preview = false, keep = 0, since = null } = {}) {
  if (arenaBusy) return null;
  arenaBusy = true;
  try {
    let { x } = await getState();
    let r = await api("GET", ARENA_URL);
    if (r.prize) log(`${ARENA_TAG} Nhận quà tuần: ${r.prize}`);
    let d = r.arena;
    arenaStatusFrom(d);
    if (!d.rank) {
      log(`${ARENA_TAG} Chưa có hạng.`);
      return 0;
    }
    if (preview) {
      const { plan, line } = arenaPlanNow(d, x);
      log(`${ARENA_TAG} Xem trước (${modelTxt(fitModel(settings.arenaSamples))}): hạng ${d.rank}/${d.size}, còn ${d.left} trận. Khả năng thắng: ${line || "không có ai phía trên"}${plan.target ? ` → nếu đánh bây giờ: #${plan.target} trước; quà kỳ vọng ~${Math.round(plan.expect)} linh thạch (đứng yên: ${prizeOf(arenaCfg(), d.rank)})` : ""}.`);
      arenaStatusFrom(d, { plan: line });
      return d.left;
    }
    if (since && d.rank > since) log(`${ARENA_TAG} Bị đánh tụt hạng từ #${since} xuống #${d.rank} trong lúc chờ — dùng lượt dự phòng giành lại.`);
    else if (since && d.rank) log(`${ARENA_TAG} Vẫn giữ hạng #${d.rank} (không ai đánh tụt) — dùng lượt dự phòng leo tiếp.`);
    if (d.left <= keep) {
      log(`${ARENA_TAG} ${reason}: ${d.left ? `chỉ còn ${d.left} lượt dự phòng (để dành tới ${hhmm(ARENA_FINAL)})` : "hết lượt hôm nay"} (hạng ${d.rank}/${d.size}).`);
      return d.left;
    }
    if (d.rank === 1) {
      log(`${ARENA_TAG} ${reason}: đang hạng 1 — không có ai để khiêu chiến.`);
      return 0;
    }
    // Vũ khí: không tính ngũ hành -> cây điểm cao nhất (cũng là bản sao người khác đánh vào mình)
    if (!settings.dryRun) {
      await measureArms(ARENA_TAG).catch((error) => log(`${ARENA_TAG} Đo vũ khí lỗi: ${error.message}`));
      x = (await getState()).x;
      await wieldBest(x, [], ARENA_TAG, "Không tính ngũ hành — vũ khí mạnh nhất");
      x = (await getState()).x;
      r = await api("GET", ARENA_URL); // chỉ số bản sao sau khi đổi vũ khí
      d = r.arena;
    }
    const start = d.rank;
    log(`${ARENA_TAG} ${reason}: hạng ${d.rank}/${d.size}, còn ${d.left} trận${keep ? ` (đánh ${d.left - keep}, để dành ${keep} tới ${hhmm(ARENA_FINAL)})` : ""}; mô hình sát thương ${modelTxt(fitModel(settings.arenaSamples))}.`);
    let errors = 0;
    while (d.left > keep && d.rank > 1 && !stopping && errors < 3) {
      const { plan, top, line } = arenaPlanNow(d, x);
      const foe = top.find((t) => t.rank === plan.target);
      if (!foe) break;
      log(`${ARENA_TAG} Khả năng thắng: ${line} → đánh #${foe.rank} ${foe.name} (quà kỳ vọng ~${Math.round(plan.expect)} linh thạch, đứng yên ${prizeOf(arenaCfg(), d.rank)}).`);
      if (settings.dryRun) {
        log(`[DỰ ĐỊNH] ${ARENA_TAG} Khiêu chiến #${foe.rank} ${foe.name}`);
        break;
      }
      const wait = (d.readyAt || 0) - (r.now || Date.now());
      if (wait > 0) await sleep(Math.min(wait, 60_000) + 300);
      let res;
      try {
        res = await api("POST", ARENA_URL, { target: foe.id });
      } catch (error) {
        errors += 1;
        log(`${ARENA_TAG} Đấu ${foe.name} lỗi: ${error.message}`);
        await sleep(3_000);
        r = await api("GET", ARENA_URL); // hạng đổi (bị đánh / người khác vượt) -> lập lại kế hoạch
        d = r.arena;
        continue;
      }
      const f = res.fight || {};
      settings.arenaSamples = keepSamples(settings.arenaSamples, samplesFrom(f, d.mine, foe, critMulOf()));
      saveSettings();
      const nd = res.arena;
      log(`${ARENA_TAG} ${f.won ? "THẮNG" : "THUA"} #${foe.rank} ${foe.name} sau ${f.turns ?? "?"} lượt (${f.first === "a" ? "mình" : "đối thủ"} ra tay trước)${res.msg ? ` — ${res.msg}` : ""} → hạng ${nd.rank}/${nd.size}, còn ${nd.left} trận.`);
      r = res;
      d = nd;
    }
    const prize = prizeOf(arenaCfg(), d.rank);
    log(`${ARENA_TAG} Xong: hạng ${start} → ${d.rank}/${d.size}, còn ${d.left} trận${keep && d.left ? ` (dự phòng, đánh lúc ${hhmm(ARENA_FINAL)})` : ""}. Quà tuần nếu giữ hạng tới hết CN: ${prize} linh thạch (nhận thứ Hai).`);
    arenaStatusFrom(d, { last: `${dayVN(Date.now())}: hạng ${start} → ${d.rank}` });
    return d.left;
  } finally {
    arenaBusy = false;
  }
}

async function arenaTick() {
  if (!settings.xianEnabled || !settings.tasks.arena || settings.paused || arenaBusy || !catalog || !arenaCfg()) return;
  if (lastX && stageIdx(lastX.realm, lastX.stage) < arenaCfg().stage) return; // chưa mở Luận kiếm đài
  const now = Date.now();
  const day = dayVN(now);
  const wd = weekdayVN(now);
  try {
    // Thứ Hai: mở Luận kiếm đài để nhận quà tuần (game trả quà khi mở)
    if (wd === "Mon" && arenaDone.claim !== day && now >= arenaDone.nextTry) {
      const r = await api("GET", ARENA_URL);
      arenaDone.claim = day;
      arenaStatusFrom(r.arena);
      log(r.prize ? `${ARENA_TAG} Nhận quà tuần: ${r.prize}` : `${ARENA_TAG} Thứ Hai: đã mở Luận kiếm đài — không có quà mới (đã nhận, hoặc tuần trước ngoài top ${arenaCfg().restTo}). Hạng hiện tại ${r.arena.rank}/${r.arena.size}.`);
    }
    // Tối Chủ nhật: đợt chính (arenaAt, chừa lượt dự phòng) rồi đợt chốt hạ 23:55 (thử lại tới 23:59)
    const min = minuteVN(now);
    if (wd === "Sun" && min >= settings.arenaAt && min <= ARENA_LAST && now >= arenaDone.nextTry) {
      const final = min >= ARENA_FINAL;
      const phase = final ? "final" : "main";
      if (arenaDone[phase] !== day && !(final === false && arenaDone.final === day)) {
        const key = `${day}:${phase}`;
        if (arenaDone.triesKey !== key) Object.assign(arenaDone, { tries: 0, triesKey: key });
        if (arenaDone.tries < (final ? 12 : 5)) {
          arenaDone.tries += 1;
          const keep = final ? 0 : Math.max(0, settings.arenaReserve);
          const left = final
            ? await arenaRun(`${hhmm(ARENA_FINAL)} Chủ nhật — đánh chốt hạ`, { since: arenaDone.main === day ? arenaDone.mainRank : null })
            : await arenaRun("Tối Chủ nhật — đợt chính", { keep });
          if (left !== null && (left <= keep || settings.dryRun || status.arena?.rank === 1)) {
            arenaDone[phase] = day;
            if (!final) arenaDone.mainRank = status.arena?.rank ?? null;
          } else arenaDone.nextTry = Date.now() + (final ? 20_000 : 60_000);
          return;
        }
      }
    }
    // Cập nhật bảng điều khiển ~30 phút / lần
    if (now - arenaDone.seen > 30 * 60_000) {
      arenaDone.seen = now;
      arenaStatusFrom((await api("GET", ARENA_URL)).arena);
    }
  } catch (error) {
    arenaDone.nextTry = Date.now() + 60_000;
    log(`${ARENA_TAG} Lỗi: ${error.message}`);
  }
}

async function main() {
  log(`[BOT] Bắt đầu. Chế độ: ${settings.dryRun ? "CHỈ ĐỌC" : "LÀM THẬT"}. Tác vụ: ${Object.entries(settings.tasks).filter(([, v]) => v).map(([k]) => k).join(", ")}.`);
  await login();
  await getState();
  createSectWatch({ api, log }).loop(); // canh Huyền Cơ Các 3 giây một lần (chạy nền)
  createTower({
    api,
    log,
    arms: async () => {
      await measureArms("[THÁP]");
      return armStats?.list ?? [];
    },
    wield: async (arm) => {
      const x = lastX || (await getState()).x;
      if (x.arm === arm.u) return;
      if (await act({ type: "xianWield", arm: arm.u }, `[THÁP] Cầm ${name("gear", arm.id)} (chí mạng ${Math.round(arm.crit * 1000) / 10}%, dễ thắng tầng này nhất)`)) x.arm = arm.u;
    },
    rules: () => ({ hits: X().tower?.hits ?? 10, critMul: critMulOf() }),
    busy: () => !catalog || settings.dryRun || settings.paused || !settings.xianEnabled || !settings.tasks.tower || fightingBoss || inBossHours(Date.now()) || !inTowerHours(Date.now()),
    // không đổi vũ khí lúc đang săn (08:00–08:59) hay sát giờ Luận kiếm tối CN: các việc đó tự chọn cây riêng
    canSwap: () => {
      const vn = new Date(Date.now() + 7 * 3_600_000);
      return !(settings.tasks.hunt && vn.getUTCHours() === 8) && !(vn.getUTCDay() === 0 && vn.getUTCHours() === 23);
    },
  }).loop(); // leo tháp liên tục (chạy nền)
  siege.loop(); // phá trận + trộm chạy nền (nghe chat ~10 giây, quét mỗi settings.siegeEvery giây)

  while (!stopping) {
    try {
      if (settings.paused) {
        if (Date.now() >= nextNormal) {
          await normalRound(true);
          status.boss = (await api("GET", "/api/farm/xian/boss")).boss;
          status.sboss = await api("GET", "/api/farm/xian/sboss").then((v) => v.boss, () => null);
          nextNormal = Date.now() + NORMAL_EVERY_MS;
        }
        await sleep(2_000);
        continue;
      }
      let busyBoss = false;
      let nearBoss = false;
      let soonMs = Infinity; // còn bao lâu tới trận boss gần nhất (đang bật) — vòng chạy thường dài ~1–2 phút, đừng để nó chặn giờ vào trận (20/12/2026: vào trễ 34 giây)
      for (const kind of Object.keys(FIGHTS)) {
        let view;
        try {
          view = await api("GET", FIGHTS[kind].url);
        } catch (error) {
          if (kind === "boss") throw error;
          status[kind] = null; // chưa vào tông / chưa mở Boss tông
          continue;
        }
        const b = view.boss;
        status[kind] = b;
        if (!b || !settings.xianEnabled || !settings.tasks[kind]) continue; // boss = null: hôm nay không có trận (20/12: làm cả vòng chính lỗi)
        if (b.phase === "soon") soonMs = Math.min(soonMs, b.from - view.now);
        if (b.phase === "live" && view.now < b.to) {
          if (b.mine && !b.mine.can) {
            if (bossCantLogged[kind] !== b.day) log(`${FIGHTS[kind].tag} Chưa đủ điều kiện để đánh.`);
            bossCantLogged[kind] = b.day;
            continue;
          }
          fightingBoss = true;
          try {
            await bossFight(kind, view);
          } finally {
            fightingBoss = false;
          }
          busyBoss = true;
          break;
        }
        // Sắp tới giờ Boss: kiểm tra dày hơn, tạm dừng tác vụ thường
        if (b.phase === "soon" && b.from - view.now < 90_000) {
          nearBoss = true;
          fightingBoss = true; // tạm dừng phá trận / đọc chat từ ~90 giây trước boss tới hết trận
          if (bossDay[kind] !== `wait:${b.day}`) {
            bossDay[kind] = `wait:${b.day}`;
            if (b.from - view.now > 20_000) await prepBoss(kind, b.day);
            log(`${FIGHTS[kind].tag} Sắp xuất hiện lúc ${new Date(b.from).toLocaleTimeString("vi-VN", { timeZone: TZ })}; chờ.`);
          }
          await sleep(Math.max(50, Math.min(2_000, b.from - view.now + 30))); // vào trận đúng giây xuất hiện
          busyBoss = true;
          break;
        }
      }
      if (!busyBoss) fightingBoss = nearBoss; // không còn sắp / đang boss -> phá trận chạy lại
      if (busyBoss) continue;
      if (settings.lower.enabled && (await lower.bossTick())) continue; // Boss Hạ Giới (Thần thú 20:00, 10 phút)
      if (soonMs < BOSS_GUARD_MS) {
        await sleep(2_000); // boss sắp tới: bỏ qua vòng chạy thường + Luận kiếm, canh giờ vào trận
        continue;
      }
      await arenaTick();
      if (Date.now() >= nextNormal) {
        await normalRound();
        nextNormal = Date.now() + NORMAL_EVERY_MS;
      }
    } catch (error) {
      log(`[LỖI] ${error.message}`);
      if (/fetch failed|ECONN|ETIMEDOUT/i.test(error.message)) await sleep(15_000);
    }
    await sleep(5_000);
  }
}

// ---------- Trang điều khiển qua mạng ----------
const PANEL_PASSWORD = conf("PANEL_PASSWORD", "");
const PORT = Number(conf("PORT", 8787));
const MANUAL_ACTIONS = {
  collect: () => ({ type: "xianCollect" }),
  harvest: () => ({ type: "xianHarvestAll" }),
  plant: () => ({ type: "xianPlantAll", herb: settings.herb }),
  take: () => ({ type: "xianTake" }),
  brew: () => ({ type: "xianBrew", pill: settings.pill }),
  trekTake: () => ({ type: "xianTrekTake" }),
  trek: () => ({ type: "xianTrek", place: settings.place }),
  break: () => ({ type: "xianBreak" }),
};

function choices() {
  if (!catalog) return {};
  const x = status.xian || { realm: 0, stage: 0 };
  const locked = (d) => x.realm < (d.realm || 0) || (x.realm === (d.realm || 0) && x.stage < (d.stage || 0));
  const list = (group) =>
    Object.entries(X()[group]).map(([id, d]) => ({ id, name: d.name, locked: locked(d) }));
  return {
    herbs: list("herbs"),
    pills: list("pills"),
    places: list("places"),
    beasts: Object.entries(X().beasts).map(([id, d]) => ({ id, name: d.name, locked: beastLocked(x, d) })),
    gear: Object.entries(X().gear).filter(([, g]) => g.tier === Math.min(x.realm, 3) && X().slots[g.slot]).map(([id, g]) => ({ id, name: g.name, slot: X().slots[g.slot].name, el: g.el ? name("elements", g.el) : null })),
  };
}

async function startPanel() {
  const http = await import("node:http");
  const html = fs.readFileSync(path.join(dir, "panel.html"), "utf8");
  const send = (res, code, body, type = "application/json; charset=utf-8") => {
    res.writeHead(code, { "content-type": type, "cache-control": "no-store" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const authorized = (req) => {
    const h = req.headers.authorization || "";
    if (!h.startsWith("Basic ")) return false;
    const decoded = Buffer.from(h.slice(6), "base64").toString();
    return decoded.slice(decoded.indexOf(":") + 1) === PANEL_PASSWORD;
  };
  const readJson = (req) =>
    new Promise((resolve) => {
      let raw = "";
      req.on("data", (c) => {
        raw += c;
        if (raw.length > 1e4) req.destroy();
      });
      req.on("end", () => {
        try {
          resolve(raw ? JSON.parse(raw) : {});
        } catch (_error) {
          resolve({});
        }
      });
    });

  http
    .createServer(async (req, res) => {
      const url = new URL(req.url, "http://x");
      if (url.pathname === "/healthz") return send(res, 200, "ok", "text/plain");
      if (!authorized(req)) {
        res.writeHead(401, { "www-authenticate": 'Basic realm="xian-bot"' });
        return res.end("Cần mật khẩu");
      }
      try {
        if (req.method === "GET" && url.pathname === "/") return send(res, 200, html, "text/html; charset=utf-8");
        if (req.method === "GET" && url.pathname === "/status") {
          return send(res, 200, {
            settings,
            status: { ...status, lower: lower.summary(), siege: siege.summary() },
            choices: { ...choices(), lower: lower.choices() },
            lowerTasks: LOWER_TASKS,
            logs: logs.slice(-15).map((l) => `${fmtTime(l.t)} ${l.m}`),
          });
        }
        if (req.method === "GET" && url.pathname === "/logs") {
          const q = url.searchParams;
          return send(res, 200, logsFor({ f: q.get("f") || "", all: q.get("all") === "1", n: Number(q.get("n")) || 0 }));
        }
        if (req.method === "POST" && url.pathname === "/settings") {
          const body = await readJson(req);
          for (const key of ["dryRun", "paused"]) if (typeof body[key] === "boolean") settings[key] = body[key];
          if (Number.isInteger(body.siegeMaxHp) && body.siegeMaxHp > 0 && body.siegeMaxHp <= 50000) settings.siegeMaxHp = body.siegeMaxHp;
          if (["two", "fixed"].includes(body.siegeMode)) settings.siegeMode = body.siegeMode;
          if (typeof body.siegeTalisman === "boolean") settings.siegeTalisman = body.siegeTalisman;
          if ([3, 5, 10, 15, 30, 60].includes(body.siegeEvery)) settings.siegeEvery = body.siegeEvery;
          if (Number.isInteger(body.siegeFrom) && body.siegeFrom >= 0 && body.siegeFrom <= 23) settings.siegeFrom = body.siegeFrom;
          if (Number.isInteger(body.siegeTo) && body.siegeTo >= 1 && body.siegeTo <= 24) settings.siegeTo = body.siegeTo;
          if (Number.isInteger(body.healKeep) && body.healKeep >= 0 && body.healKeep <= 30) settings.healKeep = body.healKeep;
          if (typeof body.healDrink === "boolean") settings.healDrink = body.healDrink;
          if ([23 * 60 + 30, 23 * 60 + 40, 23 * 60 + 45].includes(body.arenaAt)) settings.arenaAt = body.arenaAt;
          if ([0, 1, 2].includes(body.arenaReserve)) settings.arenaReserve = body.arenaReserve;
          if (Number.isInteger(body.huntFrom) && body.huntFrom >= 0 && body.huntFrom <= 23) settings.huntFrom = body.huntFrom;
          if (typeof body.beast === "string" && (body.beast === "auto" || (catalog && X().beasts[body.beast]))) settings.beast = body.beast;
          for (const key of ["herb", "pill", "place"]) {
            if (typeof body[key] === "string" && catalog && X()[`${key}s`]?.[body[key]]) settings[key] = body[key];
          }
          if (body.herb === "auto") settings.herb = "auto";
          if (typeof body.xianEnabled === "boolean") settings.xianEnabled = body.xianEnabled;
          const lo = body.lower;
          if (lo && typeof lo === "object") {
            const L = settings.lower;
            if (typeof lo.enabled === "boolean") L.enabled = lo.enabled;
            for (const [k, v] of Object.entries(lo.tasks || {})) if (k in L.tasks && typeof v === "boolean") L.tasks[k] = v;
            for (const key of ["crop", "flower", "fish"]) if (typeof lo[key] === "string" && lower.validChoice(key, lo[key])) L[key] = lo[key];
            for (const [z, v] of Object.entries(lo.trayKinds || {})) {
              const kinds = lower.catalog()?.TRAYS?.[z]?.kinds;
              if (kinds && typeof v === "string" && (v === "auto" || v === "off" || kinds[v])) L.trayKinds[z] = v;
            }
            if (Array.isArray(lo.places) && lo.places.length <= 5 && lo.places.every((p) => lower.validChoice("place", p) && p !== "auto")) L.places = lo.places;
            for (const [kind, v] of Object.entries(lo.machines || {})) {
              const m = lower.catalog()?.MACHINES?.[kind];
              if (m && typeof v === "string" && (v === "auto" || v === "off" || m.recipes.includes(v))) L.machines[kind] = v;
            }
          }
          if (Array.isArray(body.forgeQueue) && body.forgeQueue.length <= 30 && catalog && body.forgeQueue.every((id) => X().gear[id])) settings.forgeQueue = [...new Set(body.forgeQueue)];
          if (Number.isInteger(body.towerFrom) && body.towerFrom >= 0 && body.towerFrom <= 23) settings.towerFrom = body.towerFrom;
          if (Number.isInteger(body.towerTo) && body.towerTo >= 1 && body.towerTo <= 24) settings.towerTo = body.towerTo;
          if (typeof body.forgeTemper === "boolean") settings.forgeTemper = body.forgeTemper;
          if (body.tasks && typeof body.tasks === "object") {
            for (const [k, v] of Object.entries(body.tasks)) if (k in settings.tasks && typeof v === "boolean") settings.tasks[k] = v;
          }
          saveSettings();
          log(`[PANEL] Cập nhật cài đặt: ${JSON.stringify(body)}`);
          runNow();
          return send(res, 200, { settings });
        }
        if (req.method === "POST" && url.pathname === "/run") {
          runNow();
          return send(res, 200, { ok: true });
        }
        if (req.method === "POST" && url.pathname === "/act") {
          const { action } = await readJson(req);
          if (action === "siegeNow" || action === "stealNow") {
            if (siege.isBusy()) return send(res, 200, { ok: false, msg: "Đang quét, đợi chút" });
            // Chạy nền (quét 18 động phủ mất ~10–30 giây), kết quả ghi vào Nhật ký
            siege
              .run(action === "siegeNow" ? { reason: "bấm Phá ngay" } : { doBreak: false, reason: "bấm Trộm ngay" })
              .catch((error) => log(`[LỖI] ${action}: ${error.message}`));
            return send(res, 200, { ok: true, msg: action === "siegeNow" ? "Đang phá + trộm… xem Nhật ký" : "Đang trộm… xem Nhật ký" });
          }
          if (action === "arenaPlan" || action === "arenaNow") {
            if (arenaBusy) return send(res, 200, { ok: false, msg: "Luận kiếm đang chạy" });
            arenaRun("Bấm Đánh ngay", { preview: action === "arenaPlan" }).catch((error) => log(`[LỖI] ${ARENA_TAG} ${error.message}`));
            return send(res, 200, { ok: true, msg: action === "arenaPlan" ? "Đang tính… xem Nhật ký" : "Đang đánh Luận kiếm… xem Nhật ký" });
          }
          if (action === "huntNow") {
            if (huntBusy) return send(res, 200, { ok: false, msg: "Đang săn rồi" });
            getState()
              .then(({ x, now }) => doHunt(x, now, true))
              .catch((error) => log(`[LỖI] [SĂN] ${error.message}`));
            return send(res, 200, { ok: true, msg: "Đang săn… xem Nhật ký" });
          }
          const make = MANUAL_ACTIONS[action];
          if (!make) return send(res, 400, { error: "Thao tác không hợp lệ" });
          // Bấm tay = làm thật, kể cả khi đang ở chế độ chỉ đọc
          try {
            const data = await api("POST", "/api/farm/act", make());
            log(`[PANEL] ${action} → ${data.msg || "OK"}`);
            runNow();
            return send(res, 200, { ok: true, msg: data.msg || "OK" });
          } catch (error) {
            log(`[PANEL] ${action} lỗi: ${error.message}`);
            return send(res, 200, { ok: false, msg: error.message });
          }
        }
        send(res, 404, { error: "Không tìm thấy" });
      } catch (error) {
        send(res, 500, { error: error.message });
      }
    })
    .listen(PORT, () => log(`[PANEL] Trang điều khiển: http://localhost:${PORT} (mật khẩu = PANEL_PASSWORD).`));

  // Render free ngủ sau 15 phút không có request → tự ping URL công khai
  if (process.env.RENDER_EXTERNAL_URL) {
    setInterval(() => fetch(`${process.env.RENDER_EXTERNAL_URL}/healthz`).catch(() => {}), 10 * 60_000);
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
    log(`[BOT] Nhận ${signal}, dừng.`);
    process.exit(0);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes("--once")) {
    login()
      .then(normalRound)
      .then(async () => {
        const v = await api("GET", "/api/farm/xian/boss");
        log(`[BOSS] Trạng thái: ${v.boss.phase}, xuất hiện ${new Date(v.boss.from).toLocaleString("vi-VN", { timeZone: TZ })}, cấp ${v.boss.lv}.`);
      })
      .catch((error) => log(`[LỖI] ${error.message}`));
  } else {
    if (PANEL_PASSWORD) startPanel();
    else log("[BOT] Không có PANEL_PASSWORD → không mở trang điều khiển.");
    main();
  }
}
