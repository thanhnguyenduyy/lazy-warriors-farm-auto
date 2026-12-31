// Hạ Giới (nông trại) qua API — không có phần Hàng xóm.
// Mỗi vòng: chăm ruộng/hoa → thu + gieo → ong, cây, ao → chuồng → xưởng → khay (tằm, thuốc, rừng, ủ phân, nấm, thần thú)
// → khám phá → quán ăn → (tùy chọn) giao đơn.

export const LOWER_TASKS = {
  care: "Chăm ruộng & hoa (tưới, bắt sâu, chữa bệnh, dọn cây chết)",
  field: "Ruộng (thu hết + gieo hết)",
  flowers: "Hoa (hái + gieo)",
  bees: "Ong (lấy mật)",
  trees: "Cây ăn quả (hái hết)",
  pond: "Ao (vớt + thả cá)",
  ranch: "Chuồng (thu, cho ăn, cho uống, chữa bệnh)",
  workshop: "Xưởng (lấy hàng + làm hàng mới)",
  silk: "Tằm (cho ăn, thu, nuôi lứa mới)",
  herb: "Vườn thuốc (nhổ cỏ, thu, gieo)",
  forest: "Rừng trồng (tỉa cành, thu, trồng)",
  compost: "Ủ phân (tưới ẩm, thu, ủ mới)",
  shroom: "Nhà nấm (phun ẩm, thu, trồng)",
  legend: "Thần thú (cho ăn, thu)",
  explore: "Khám phá (nhận + đi tiếp)",
  diner: "Quán ăn (phục vụ khách đủ món)",
  orders: "Dân làng (giao đơn hàng đủ đồ)",
  quests: "Làm nhiệm vụ ngày (chơi trò, giúp / tặng quà hàng xóm, đào kho báu)",
  games: "Trò chơi ở Làng (chơi hết lượt mỗi ngày lấy xu; điểm không vượt kỷ lục của mình)",
  claims: "Nhận thưởng (điểm danh, nhiệm vụ ngày + mở hộp, thành tựu, mùa giải)",
  sell: "Bán dư (chỉ thành phẩm xưởng; giữ đủ cho xưởng, chuồng, khay, đơn hàng, khách quán ăn)",
  boss: "Boss Hạ Giới (Thần thú 20:00 — đánh hết trận, tự cầm vũ khí khắc hệ)",
};

// Xưởng mặc định TẮT (tốn đồ quý), giống script cũ
const MACHINES_OFF = ["jeweler", "forge", "carpenter", "altar", "alchemy"];

export function defaultLowerSettings() {
  return {
    enabled: true,
    tasks: Object.fromEntries(
      Object.keys(LOWER_TASKS).map((k) => [k, !["shroom"].includes(k)]),
    ),
    sellKeep: 10, // bán dư: mỗi thành phẩm luôn giữ lại thêm ngần này cái (ngoài phần xưởng / đơn hàng / khách cần)
    crop: "auto", // auto = gieo cây đang thiếu (xưởng, chuồng, khay cần) trước, còn lại gieo cây lời nhất mỗi giờ
    flower: "auto",
    fish: "auto",
    trayKinds: { herb: "auto", forest: "auto", shroom: "auto", legend: "off" }, // legend "off" = không ấp thần thú mới
    places: ["forest", "mine", "snow"], // Rừng thông, Mỏ đá, Núi tuyết
    machines: {}, // kind -> "auto" | "off" | recipe id (mặc định: auto, trừ MACHINES_OFF)
  };
}

export function createLower({ api, act, log, settings }) {
  let C = null; // catalog
  let me = null;
  let now = 0;
  const remembered = {}; // loại đang trồng nhiều nhất (nhớ để gieo lại sau khi thu)

  const L = () => settings.lower;
  const itemName = (id) => C?.ITEMS?.[id]?.name ?? id;
  const has = (need = {}) => Object.entries(need).every(([id, n]) => (me.barn[id] || 0) >= n);
  const mostCommon = (list) => {
    const count = {};
    for (const k of list) if (k) count[k] = (count[k] || 0) + 1;
    return Object.entries(count).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  };

  // ---------- Nhu cầu cây trồng (user 15/12/2026: ruộng gieo theo nhu cầu) ----------
  // skillMul = phần giá bán do kỹ năng (priceMul đã gồm kỹ năng + giá chợ hôm nay)
  const skillMul = (id) => (me.priceMul?.[id] ?? 1) / (me.market?.[id] ?? 1);
  const machineChoice = (kind) => L().machines[kind] ?? (MACHINES_OFF.includes(kind) ? "off" : "auto");
  const recipeOpen = (r) => C.RECIPES[r] && me.level >= (C.RECIPES[r].level || 0);
  /** Món -> số lượng cần dùng trong 2 ngày (xưởng đang bật, thức ăn chuồng, khay đang bật, đơn hàng + khách quán ăn đang chờ) */
  function demand() {
    const need = {};
    const add = (id, n) => (need[id] = (need[id] || 0) + n);
    const D = 2 * 86400;
    for (const m of me.machines.filter(Boolean)) {
      const choice = machineChoice(m.kind);
      if (choice === "off") continue;
      const list = choice === "auto" ? (C.MACHINES[m.kind]?.recipes || []).filter(recipeOpen) : [choice];
      for (const r of list) for (const [id, n] of Object.entries(C.RECIPES[r]?.input || {})) add(id, (n * D) / (C.RECIPES[r].time || 86400) / list.length);
    }
    for (const a of me.animals.filter(Boolean)) {
      const A = C.ANIMALS[a.kind];
      for (const [id, n] of Object.entries(A?.feed || {})) add(id, (n * D) / (A.time || 86400));
    }
    for (const [zone, z] of Object.entries(C.TRAYS || {})) {
      if (!L().tasks[zone] || me.level < (z.level || 0)) continue;
      const cap = me.areas?.[z.area || zone]?.cap ?? 0;
      const time = z.time || Math.min(...Object.values(z.kinds || {}).map((k) => k.time || 86400));
      for (const part of [z.start?.items, z.mid?.items]) for (const [id, n] of Object.entries(part || {})) add(id, (n * cap * D) / time);
    }
    for (const o of (me.orders || []).filter((o) => o && !o.done)) for (const [id, n] of Object.entries(o.need)) add(id, n);
    for (const g of me.diner?.guests || []) for (const [id, n] of Object.entries(g?.want || {})) add(id, n);
    return need;
  }

  async function refresh() {
    const data = await api("GET", "/api/farm");
    C = data.catalog || C;
    me = data.me;
    now = data.now;
  }
  // Game báo "Không đủ nước (cần N 💧…)" -> việc đó (theo loại + khay) chờ giếng hồi đủ N mới làm lại.
  // Thời tiết đổi (mưa) thì thử lại ngay.
  const waterWait = {};
  /** act + tải lại trạng thái khi làm thật thành công */
  async function doAct(action, label) {
    const key = `${action.type}:${action.zone ?? ""}`;
    const wait = waterWait[key];
    if (wait && (me.well?.n || 0) < wait.need && me.event?.weather === wait.weather) return false;
    const ok = await act(action, `[HẠ GIỚI] ${label}`, (message) => {
      const need = Number(message.match(/Không đủ nước \(cần (\d+)/)?.[1]);
      if (need) waterWait[key] = { need, weather: me.event?.weather };
    });
    if (ok) {
      delete waterWait[key];
      await refresh();
    }
    return ok;
  }

  // ---------- Ô ruộng / luống hoa ----------
  function plotKind(p) {
    const st = p.st || {};
    if (st.kind === "thirsty" || st.kind === "wilted") return now >= st.dieAt ? "dead" : "thirsty";
    if (st.kind === "pest" || st.kind === "sick") return now >= st.dieAt ? "dead" : st.kind;
    if (st.kind === "grow" && st.nextAt) return now >= st.nextAt ? "check" : "grow";
    if (st.kind === "grow") return now >= p.readyAt ? "ripe" : "grow";
    return st.kind; // ripe / dead / ...
  }

  async function care() {
    for (const [bed, list] of [["field", me.plots], ["flower", me.flowerbed]]) {
      const kinds = list.map((p) => (p ? plotKind(p) : null));
      if (kinds.includes("dead")) {
        await doAct({ type: "clearDead", bed }, `Dọn ${kinds.filter((k) => k === "dead").length} cây chết (${bed === "field" ? "ruộng" : "hoa"})`);
      }
      for (const [i, k] of kinds.entries()) {
        if (k !== "pest" && k !== "sick") continue;
        const med = k === "pest" ? "pesticide" : "plant_cure";
        if (!me.barn[med]) {
          log(`[HẠ GIỚI] Hết ${itemName(med)} để chữa ô ${i + 1}.`);
          continue;
        }
        const action = bed === "field" ? { type: "cure", plot: i } : { type: "cure", plot: i, bed };
        await doAct(action, `${k === "pest" ? "Bắt sâu" : "Chữa bệnh"} ô ${bed === "field" ? "ruộng" : "hoa"} ${i + 1}`);
      }
    }
    const thirsty = [...me.plots, ...me.flowerbed].filter((p) => p && plotKind(p) === "thirsty").length;
    if (thirsty) {
      const rain = me.event?.weather === "rain" || me.event?.weather === "storm";
      if (!rain && (me.well?.n || 0) < 1) log(`[HẠ GIỚI] Giếng hết nước; ${thirsty} ô đang khát.`);
      else await doAct({ type: "waterAll" }, `Tưới ${thirsty} ô đang khát`);
    }
  }

  async function field() {
    const crops = me.plots.filter(Boolean).map((p) => p.crop);
    if (crops.length) remembered.crop = mostCommon(crops);
    const ripe = me.plots.filter((p) => p && plotKind(p) === "ripe").length;
    if (ripe) await doAct({ type: "harvestAll" }, `Ruộng: thu hết ${ripe} ô`);
    let empty = me.plots.filter((p) => !p).length;
    if (!empty) return;
    // Cây đang thiếu (user 13/12 + 15/12/2026): kho + đang trồng < 2 ngày dùng (thức ăn chuồng, nguyên liệu xưởng, khay) -> gieo cây đó trước
    for (const [c, plots] of feedPlan(empty)) {
      const idx = me.plots.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0).slice(0, plots);
      for (const plot of idx) if (!(await doAct({ type: "plant", plot, crop: c }, `Ruộng: gieo ô ${plot + 1} ${itemName(c)} (đang thiếu cho chuồng / xưởng / khay)`))) break;
    }
    empty = me.plots.filter((p) => !p).length;
    if (!empty) return;
    const crop = L().crop === "auto" ? bestCrop() ?? remembered.crop : L().crop;
    const def = crop && C.CROPS[crop];
    if (!def) return log("[HẠ GIỚI] Ruộng: chưa biết gieo cây gì (chọn cây trên trang điều khiển).");
    if (me.level < (def.level || 0)) return log(`[HẠ GIỚI] Ruộng: ${itemName(crop)} cần cấp ${def.level}.`);
    if (me.coins < def.seed * empty) return log(`[HẠ GIỚI] Ruộng: thiếu xu gieo ${empty} ô ${itemName(crop)}.`);
    await doAct({ type: "plantAll", crop }, `Ruộng: gieo hết ${empty} ô ${itemName(crop)}`);
  }

  const cropOk = (c) => {
    const def = C.CROPS[c];
    if (!def || me.level < (def.level || 0) || def.hybrid || !(def.seed > 0)) return false; // cây lai (hạt 0 xu) không mua hạt được
    return !def.season || def.season === me.event?.season;
  };
  /** Cây lời nhất mỗi giờ: (giá bán theo kỹ năng × sản lượng − tiền hạt) / thời gian lớn (không tính giá chợ vì đổi mỗi ngày) */
  function bestCrop() {
    const rate = (c) => ((C.ITEMS[c]?.price || 0) * (C.CROPS[c].yield || 1) * skillMul(c) - C.CROPS[c].seed) / C.CROPS[c].grow;
    return Object.keys(C.CROPS).filter(cropOk).sort((a, b) => rate(b) - rate(a))[0] ?? null;
  }
  /** [[cây, số ô]] cần gieo thêm để đủ 2 ngày dùng (chỉ cây trồng ở Ruộng, đủ cấp, đúng mùa, đủ xu) */
  function feedPlan(empty) {
    const need = demand();
    const out = [];
    let coins = me.coins;
    const lacking = Object.entries(need).filter(([c, two]) => cropOk(c)
      && Math.ceil(two) - (me.barn[c] || 0) - me.plots.filter((p) => p && p.crop === c).length * (C.CROPS[c].yield || 1) > 0);
    const share = Math.max(1, Math.ceil(empty / (lacking.length || 1))); // nhiều cây cùng thiếu -> chia đều ô trống (Lá dâu cho tằm không chiếm hết ruộng)
    for (const [c, two] of lacking.sort((a, b) => b[1] - a[1])) {
      const def = C.CROPS[c];
      const growing = me.plots.filter((p) => p && p.crop === c).length * (def.yield || 1);
      const lack = Math.min(Math.ceil(two) - (me.barn[c] || 0) - growing, share * (def.yield || 1));
      if (lack <= 0) continue;
      const plots = Math.min(empty, Math.ceil(lack / (def.yield || 1)), Math.floor(coins / (def.seed || 1)));
      if (plots <= 0) continue;
      out.push([c, plots]);
      empty -= plots;
      coins -= plots * (def.seed || 0);
    }
    return out;
  }

  async function flowers() {
    const kinds = me.flowerbed.filter(Boolean).map((p) => p.kind);
    if (kinds.length) remembered.flower = mostCommon(kinds);
    const open = me.flowerbed.filter((p) => p && plotKind(p) === "ripe").length;
    if (open) await doAct({ type: "pickFlowers" }, `Hoa: hái hết ${open} luống`);
    const cap = me.areas?.flower?.cap ?? me.flowerbed.length;
    const empty = me.flowerbed.slice(0, cap).filter((p) => !p).length;
    if (!empty) return;
    const kind = L().flower === "auto" ? remembered.flower : L().flower;
    const def = kind && C.FLOWERS[kind];
    if (!def) return log("[HẠ GIỚI] Hoa: chưa biết gieo hoa gì.");
    if (me.coins < def.seed * empty) return log(`[HẠ GIỚI] Hoa: thiếu xu gieo ${empty} luống.`);
    await doAct({ type: "plantFlowers", kind }, `Hoa: gieo hết ${empty} luống ${itemName(kind)}`);
  }

  async function bees() {
    const ready = (me.hives || []).filter((h) => h && h.readyAt && now >= h.readyAt).length;
    if (ready) await doAct({ type: "collectHives" }, `Lấy mật ${ready} tổ ong`);
  }

  async function trees() {
    const ready = (me.orchard || []).filter((t) => t && now >= t.readyAt).length;
    if (ready) await doAct({ type: "harvestTrees" }, `Hái quả ${ready} cây`);
  }

  async function pond() {
    const kinds = me.pond.filter(Boolean).map((p) => p.kind);
    if (kinds.length) remembered.fish = mostCommon(kinds);
    const ready = me.pond.filter((p) => p && now >= p.readyAt).length;
    if (ready) await doAct({ type: "collectPondAll" }, `Ao: vớt hết ${ready} ô`);
    const cap = me.areas?.pond?.cap ?? me.pond.length;
    const kind = L().fish === "auto" ? remembered.fish : L().fish;
    const def = kind && C.FISH[kind];
    for (let slot = 0; slot < cap; slot += 1) {
      if (me.pond[slot]) continue;
      if (!def) return log("[HẠ GIỚI] Ao: chưa biết thả cá gì.");
      if (me.coins < def.seed) return log("[HẠ GIỚI] Ao: thiếu xu thả cá.");
      if (!(await doAct({ type: "stockPond", slot, kind }, `Ao: thả ${def.name} ô ${slot + 1}`))) return;
    }
  }

  async function ranch() {
    const A = me.animals.filter(Boolean);
    const grown = (a) => !a.grownAt || now >= a.grownAt;
    if (A.some((a) => a.readyAt && now >= a.readyAt && !a.sick)) {
      await doAct({ type: "collectAll" }, `Chuồng: thu hết ${A.filter((a) => a.readyAt && now >= a.readyAt).length} con`);
    }
    const sick = me.animals.filter((a) => a?.sick).length;
    if (sick) {
      if (me.barn.vet_med) await doAct({ type: "treatAll" }, `Chuồng: chữa ${sick} con ốm`);
      else log(`[HẠ GIỚI] Chuồng: ${sick} con ốm nhưng hết thuốc thú y.`);
    }
    const idle = me.animals.filter((a) => a && a.readyAt == null && grown(a) && !a.sick);
    const hungry = idle.filter((a) => !a.ate);
    if (hungry.length) {
      const fed = hungry.every((a) => has(C.ANIMALS[a.kind]?.feed)) && (await doAct({ type: "feedAll" }, `Chuồng: cho ăn ${hungry.length} con`));
      if (!fed) {
        // Thiếu thức ăn cho vài con -> vẫn cho các con còn đủ thức ăn ăn (trước đây cả chuồng đứng chờ)
        for (const [slot, a] of me.animals.entries()) {
          if (!a || a.ate || a.sick || a.readyAt != null || !grown(a)) continue;
          const feed = C.ANIMALS[a.kind]?.feed;
          if (has(feed)) await doAct({ type: "feed", slot }, `Chuồng: cho ${C.ANIMALS[a.kind]?.name ?? a.kind} ăn`);
          else log(`[HẠ GIỚI] Chuồng: ${C.ANIMALS[a.kind]?.name ?? a.kind} đói — thiếu ${Object.entries(feed || {}).map(([id, n]) => `${itemName(id)} ${me.barn[id] || 0}/${n}`).join(", ")} (Ruộng sẽ tự gieo thêm).`);
        }
      }
    }
    const thirsty = me.animals.filter((a) => a && a.readyAt == null && grown(a) && !a.sick && !a.drank).length;
    if (thirsty) await doAct({ type: "drinkAll" }, `Chuồng: cho uống ${thirsty} con`);
  }

  function pickRecipe(kind) {
    const choice = L().machines[kind] ?? (MACHINES_OFF.includes(kind) ? "off" : "auto");
    if (choice === "off") return null;
    const recipes = C.MACHINES[kind]?.recipes || [];
    const ok = (r) => C.RECIPES[r] && me.level >= (C.RECIPES[r].level || 0) && has(C.RECIPES[r].input);
    if (choice !== "auto") return ok(choice) ? choice : null;
    // auto: món làm được đang ít trong kho nhất
    return recipes.filter(ok).sort((a, b) => (me.barn[a] || 0) - (me.barn[b] || 0))[0] ?? null;
  }

  async function workshop() {
    const done = me.machines.filter((m) => m?.recipe && m.readyAt && now >= m.readyAt).length;
    if (done) await doAct({ type: "collectMachines" }, `Xưởng: lấy hàng ${done} máy`);
    for (const [slot, m] of me.machines.entries()) {
      if (!m || m.recipe) continue;
      const recipe = pickRecipe(m.kind);
      if (!recipe) continue;
      await doAct({ type: "craft", slot, recipe }, `Xưởng ${C.MACHINES[m.kind]?.name ?? m.kind}: làm ${itemName(recipe)}`);
    }
  }

  async function tray(zone) {
    const z = C.TRAYS[zone];
    const cells = me.trays?.[zone] || [];
    if (!z) return;
    const label = z.name;
    const state = (p) => (!p ? "empty" : p.fed ? (now >= p.readyAt ? "ready" : "grow") : now >= p.midAt ? "blocked" : "grow");
    const ready = cells.filter((p) => state(p) === "ready").length;
    if (ready) await doAct({ type: "trayCollectAll", zone }, `${label}: thu hết ${ready} ô`);
    const blocked = (me.trays?.[zone] || []).filter((p) => state(p) === "blocked").length;
    if (blocked) {
      if (!has(z.mid.items)) log(`[HẠ GIỚI] ${label}: thiếu đồ để ${z.mid.verb.toLowerCase()}.`);
      else await doAct({ type: "trayTendAll", zone }, `${label}: ${z.mid.verb.toLowerCase()} ${blocked} ô`);
    }
    const cap = me.areas?.[z.area || zone]?.cap ?? cells.length;
    const empty = (me.trays?.[zone] || []).slice(0, cap).filter((p) => !p).length;
    if (!empty) return;
    let kind;
    if (z.kinds) {
      const pref = L().trayKinds[zone] ?? "auto";
      if (pref === "off") return;
      const unlocked = Object.keys(z.kinds).filter((k) => me.level >= (z.kinds[k].level || 0));
      kind = pref === "auto" ? (mostCommon(cells.filter(Boolean).map((p) => p.kind)) ?? unlocked[0]) : pref;
      if (!unlocked.includes(kind)) return log(`[HẠ GIỚI] ${label}: ${kind} chưa mở khóa.`);
    }
    if (me.coins < (z.start.coins || 0) || !has(z.start.items)) {
      return log(`[HẠ GIỚI] ${label}: thiếu xu/đồ để bắt đầu ${empty} ô.`);
    }
    await doAct(kind ? { type: "trayStartAll", zone, kind } : { type: "trayStartAll", zone }, `${label}: bắt đầu ${empty} ô${kind ? ` (${z.kinds[kind].label ?? itemName(z.kinds[kind].out)})` : ""}`);
  }

  async function explore() {
    for (let slot = me.trips.length - 1; slot >= 0; slot -= 1) {
      const t = me.trips[slot];
      if (t && now >= t.readyAt) await doAct({ type: "collectTrip", slot }, `Khám phá: nhận đồ ở ${C.PLACES[t.place]?.name ?? t.place}`);
    }
    const active = new Set(me.trips.filter(Boolean).map((t) => t.place));
    for (const place of L().places) {
      if (me.trips.filter(Boolean).length >= (me.tripSlots || 1)) return;
      if (active.has(place) || !C.PLACES[place]) continue;
      if (me.level < (C.PLACES[place].level || 0)) continue;
      if (await doAct({ type: "startTrip", place }, `Khám phá: đi ${C.PLACES[place].name}`)) active.add(place);
      else if (settings.dryRun) active.add(place);
    }
  }

  async function diner() {
    if (!me.diner?.open) return;
    for (let slot = (me.diner.guests || []).length - 1; slot >= 0; slot -= 1) {
      const g = me.diner.guests[slot];
      if (g && has(g.want)) {
        await doAct({ type: "serveGuest", slot }, `Quán ăn: phục vụ khách (${Object.entries(g.want).map(([id, n]) => `${n} ${itemName(id)}`).join(", ")})`);
      }
    }
  }

  async function orders() {
    for (const [i, o] of (me.orders || []).entries()) {
      if (o && !o.done && has(o.need)) {
        await doAct({ type: "deliver", order: i }, `Giao đơn ${Object.entries(o.need).map(([id, n]) => `${n} ${itemName(id)}`).join(", ")}`);
      }
    }
  }

  /**
   * Bán dư (user 24/12/2026): chỉ bán THÀNH PHẨM xưởng (khóa RECIPES), không đụng thuốc / phân bón, vật liệu, nông sản thô.
   * Giữ lại = nhu cầu 2 ngày (demand: xưởng, chuồng, khay, đơn hàng, khách quán ăn) + sellKeep.
   * Giá chợ hôm nay thấp (< 0.9) thì để mai. Lệnh sellMany: thiếu 1 món là server huỷ cả lệnh -> gửi đúng số đang có.
   */
  async function sell() {
    await refresh();
    const need = demand();
    const keep = Math.max(0, Number(L().sellKeep) || 0);
    const items = {};
    let total = 0;
    // Chỉ bán thành phẩm của xưởng bán được: bỏ thuốc (MEDS) + phân bón (vật tư, bán rồi phải mua lại giá gốc) và đồ của xưởng tắt (Thợ mộc, Kim hoàn… làm vật liệu nâng máy / nhà)
    const owner = {};
    for (const [kind, m] of Object.entries(C.MACHINES || {})) for (const r of m.recipes || []) owner[r] = kind;
    for (const id of Object.keys(C.RECIPES || {})) {
      if (!owner[id] || MACHINES_OFF.includes(owner[id]) || C.MEDS?.[id] || id === "fertilizer") continue;
      const price = C.ITEMS?.[id]?.price;
      const n = Math.floor((me.barn[id] || 0) - Math.ceil(need[id] || 0) - keep);
      if (!price || n <= 0 || (me.market?.[id] ?? 1) < 0.9) continue;
      items[id] = n;
      total += Math.floor(price * n * (me.priceMul?.[id] ?? 1));
    }
    if (!Object.keys(items).length || total < 500) return;
    const top = Object.entries(items)
      .sort((a, b) => (C.ITEMS[b[0]].price * b[1]) - (C.ITEMS[a[0]].price * a[1]))
      .slice(0, 4)
      .map(([id, n]) => `${itemName(id)} ×${n}`)
      .join(", ");
    await doAct({ type: "sellMany", items }, `Bán dư ${Object.keys(items).length} loại (${top}…) → ~+${total.toLocaleString("vi")} xu`);
  }

  // ---------- Làm nhiệm vụ ngày (user 01/01/2027: có nhiệm vụ thì làm luôn, đủ số thì thôi) ----------
  // Các loại còn lại (thu, gieo, chế biến, giao đơn, bán…) do việc farm thường ngày tự đạt. "Góp xây làng" chưa làm.
  // Hái trộm: KHÔNG làm (user 01/01/2027) — hàng xóm nuôi hổ gác, bị bắt phạt 350 xu.
  const QUEST_DO = ["games", "help", "gift", "treasure"];
  const questPause = {}; // loại -> thử lại sau mốc này (không tìm được chỗ làm / server từ chối)
  const questOf = (id) =>
    Object.values(me.quests?.areas || {})
      .filter((A) => !A.boxed)
      .flatMap((A) => A.list || [])
      .find((q) => q.id === id && !q.done && q.have < q.goal);

  async function playGame() {
    // điểm 0: chỉ tính lượt chơi, không khai khống điểm
    for (const [game, body] of [["memory", { score: 0 }], ["mole", { score: 0 }], ["match3", { score: 0 }]]) {
      const G = C.GAMES?.[game];
      if (!G || (me.games?.plays?.[game] || 0) >= G.perDay) continue;
      if (!(await act({ type: "startGame", game }, `[HẠ GIỚI] Nhiệm vụ: chơi ${G.name}`))) return false;
      await sleep((G.minSec + 2) * 1000);
      return doAct({ type: "finishGame", game, ...body }, `Nhiệm vụ: nộp ván ${G.name}`);
    }
    return false;
  }

  /** Việc làm được ở vườn hàng xóm v cho nhiệm vụ id */
  function visitMoves(id, v) {
    const trays = Object.entries(v.trays || {}).flatMap(([zone, list]) => (list || []).map((p, slot) => ({ zone, slot, p })));
    const plots = (v.plots || []).map((p, plot) => ({ p, plot }));
    const flowers = (v.flowerbed || []).map((p, plot) => ({ p, plot }));
    if (id === "help") {
      const water = (me.well?.n || 0) >= 5 ? plots.filter((o) => o.p?.canWater).map((o) => ({ type: "water", plot: o.plot })) : [];
      return [
        ...plots.filter((o) => o.p?.canPest).map((o) => ({ type: "pest", plot: o.plot })),
        ...flowers.filter((o) => o.p?.canPest).map((o) => ({ type: "pest", plot: o.plot, bed: "flower" })),
        ...trays.filter((o) => o.p?.canHelp).map((o) => ({ type: "helpTray", zone: o.zone, slot: o.slot })),
        ...water,
      ];
    }
    if (id === "treasure") return v.treasure ? [{ type: "dig" }] : [];
    if (id === "gift") {
      if (v.giftLocked) return [];
      // món rẻ nhất đang dư
      const item = Object.keys(me.barn || {})
        .filter((k) => me.barn[k] > 10 && C.ITEMS?.[k]?.price)
        .sort((a, b) => C.ITEMS[a].price - C.ITEMS[b].price)[0];
      return item ? [{ type: "gift", item, qty: 1 }] : [];
    }
    return [];
  }

  async function quests() {
    for (const id of QUEST_DO) {
      if (!questOf(id) || Date.now() < (questPause[id] || 0)) continue;
      const text = (C.QUESTS?.list?.[id]?.text ?? id).replace("{n}", questOf(id).goal);
      if (id === "games") {
        while (questOf(id)) {
          const before = questOf(id).have;
          if (!(await playGame()) || questOf(id)?.have === before) break;
        }
      } else {
        const friends = [...(me.friends || [])].sort(() => Math.random() - 0.5);
        let fails = 0;
        for (const fid of friends) {
          if (!questOf(id) || fails >= 3) break;
          const v = (await api("GET", `/api/farm/visit/${fid}`).catch(() => null))?.farm;
          if (!v) continue;
          for (const move of visitMoves(id, v)) {
            if (!questOf(id)) break;
            const ok = await act(move, `[HẠ GIỚI] Nhiệm vụ "${text}": nhà ${v.name}`, null, `/api/farm/visit/${fid}`);
            if (!ok) {
              fails += 1;
              break;
            }
            await refresh();
          }
          await sleep(700);
        }
      }
      if (questOf(id)) questPause[id] = Date.now() + 30 * 60_000; // chưa đủ: nửa tiếng sau thử tiếp
    }
  }

  // ---------- Trò chơi ở Làng lấy xu (user 01/01/2027) ----------
  // Mỗi vòng tối đa 1 ván (ván dài ~1 phút). Điểm nộp không vượt kỷ lục user đã tự đạt; đố vui chọn bừa, server chấm.
  const PLAY = { memory: { score: 8, sec: 40 }, mole: { score: 35, sec: 32 }, match3: { score: 1520, sec: 62 }, fishing: { score: 4, sec: 30 }, quiz: { sec: 25 } };
  async function games() {
    const minute = Math.floor(((Date.now() + 7 * 3_600_000) % 86_400_000) / 60_000);
    if (minute >= 19 * 60 + 55 && minute < 20 * 60 + 15) return; // giờ boss Hạ Giới
    for (const [game, P] of Object.entries(PLAY)) {
      const G = C.GAMES?.[game];
      if (!G || (me.games?.plays?.[game] || 0) >= G.perDay) continue;
      let score = 0;
      if (game !== "quiz") {
        score = Math.min(P.score, me.games?.best?.[game] || 0);
        if (!score) continue; // chưa tự chơi lần nào -> không khai điểm
      }
      if (!(await doAct({ type: "startGame", game }, `Trò chơi: bắt đầu ${G.name}`))) continue;
      await sleep(Math.max(P.sec, G.minSec + 2) * 1000);
      const body = game === "quiz" ? { answers: (me.games?.run?.quiz || []).map((q) => Math.floor(Math.random() * ((q.options || q.answers || q.a)?.length || 3))) } : { score };
      await doAct({ type: "finishGame", game, ...body }, `Trò chơi: nộp ${G.name}`);
      return;
    }
  }

  /** Nhận thưởng: điểm danh, nhiệm vụ ngày (+ mở hộp khu khi xong hết), thành tựu, bậc mùa giải */
  async function claims() {
    if (me.checkin && !me.checkin.claimed) await doAct({ type: "checkin" }, `Điểm danh (+${me.checkin.reward} xu)`);
    for (const [area, A] of Object.entries(me.quests?.areas || {})) {
      if (A.boxed || !A.list?.length) continue;
      for (const q of A.list) {
        if (!q.done && q.have >= q.goal) await doAct({ type: "claimQuest", quest: q.i }, `Nhiệm vụ ${C.QUESTS?.areas?.[area]?.name ?? area}: nhận "${(C.QUESTS?.list?.[q.id]?.text ?? q.id).replace("{n}", q.goal)}" (+${q.coins} xu)`);
      }
      const now2 = me.quests?.areas?.[area];
      if (now2 && !now2.boxed && now2.list.length && now2.list.every((q) => q.done)) {
        await doAct({ type: "claimQuestBonus", area }, `Nhiệm vụ ${C.QUESTS?.areas?.[area]?.name ?? area}: mở hộp thưởng (+${me.quests.bonus?.coins} xu)`);
      }
    }
    for (const [id, a] of Object.entries(C.ACHIEVEMENTS || {})) {
      if (me.claimed?.includes(id)) continue;
      const have = a.stat === "level" ? me.level : me.stats?.[a.stat] || 0;
      if (have >= a.goal) await doAct({ type: "claimAchievement", id }, `Thành tựu "${a.name}" (+${a.reward} xu)`);
    }
    const P = C.PASS;
    if (P && me.pass) {
      const tier = Math.min(Math.floor(me.pass.pts / P.ptsPerTier), P.tiers);
      for (let t = 1; t <= tier; t += 1) if (!me.pass.claimed.includes(t)) await doAct({ type: "claimPass", tier: t }, `Mùa giải: nhận bậc ${t}`);
    }
  }

  // ---------- Boss Hạ Giới: Thần thú xuống làng (user 16/12/2026) ----------
  // GET /api/farm/boss, chém POST /api/farm/boss/hit (hồi chiêu ~1 giây), đổi vũ khí { type: "setWeapon", id }.
  // Hệ bí mật tới giờ xuất hiện -> lộ hệ thì cầm cây điểm cao nhất: sát thương × khắc hệ (×1,5 / ×0,5) × chí mạng.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const vnMinute = (t) => { const [h, m] = new Date(t).toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour12: false }).split(":").map(Number); return h * 60 + m; };
  const vnDay = (t) => new Date(t).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
  let bossDone = "";
  function armScore(a, el) {
    const K = C.BOSS;
    const E = K.elements || {};
    const mul = !el || !a.el ? 1 : E[a.el]?.beats === el ? K.elMul.strong : E[el]?.beats === a.el ? K.elMul.weak : 1;
    return (a.damage ?? a.dmg ?? 0) * mul * (1 + Math.min(a.critTotal ?? a.crit ?? 0, 1) * ((K.crit?.mul ?? 2) - 1));
  }
  async function holdBest(el, why) {
    await refresh();
    const arms = me.boss?.arms || [];
    const best = [...arms].sort((x, y) => armScore(y, el) - armScore(x, el))[0];
    if (!best) return;
    const label = `${itemName(best.kind)}${best.el ? ` hệ ${C.BOSS.elements?.[best.el]?.name ?? best.el}` : ""} +${best.lv || 0}`;
    if (me.boss.weapon === best.id) return log(`[HẠ GIỚI] [BOSS] ${why}: đang cầm ${label}.`);
    await doAct({ type: "setWeapon", id: best.id }, `[BOSS] ${why}: cầm ${label}`);
  }
  /** Gọi mỗi vòng lặp chính; chỉ làm việc trong khung giờ boss (2 phút trước tới hết trận). Trả về true nếu đã vào trận. */
  async function bossTick() {
    if (!L().enabled || !L().tasks.boss || !C?.BOSS) return false;
    const t = Date.now();
    const start = (C.BOSS.hour ?? 20) * 60 + (C.BOSS.minute ?? 0);
    const m = vnMinute(t);
    if (m < start - 2 || m > start + (C.BOSS.minutes ?? 10) + 1 || bossDone === vnDay(t)) return false;
    let v = await api("GET", "/api/farm/boss");
    let b = v.boss;
    if (!b || !["soon", "live"].includes(b.phase)) {
      bossDone = vnDay(t);
      return false;
    }
    const off = v.now - Date.now();
    const now2 = () => Date.now() + off;
    if (b.phase === "soon") {
      if (b.from - now2() > 150_000) return false;
      await holdBest(null, "Chuẩn bị (chưa lộ hệ)");
      log(`[HẠ GIỚI] [BOSS] Thần thú xuất hiện lúc ${new Date(b.from).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}; chờ.`);
      await sleep(Math.max(0, b.from - now2() + 50));
    }
    if (settings.dryRun) {
      log("[DỰ ĐỊNH] [HẠ GIỚI] [BOSS] Vào trận, chém mỗi giây tới hết trận.");
      bossDone = vnDay(t);
      return true;
    }
    log("[HẠ GIỚI] [BOSS] Vào trận.");
    let held = false;
    let hits = 0;
    let errs = 0;
    let lastLog = Date.now();
    let lastLoad = 0;
    const cd = (C.BOSS.cooldownMs ?? 1000) + 30;
    while (now2() < b.to + 3000) {
      if (!held && b.el) {
        await holdBest(b.el, `Lộ hệ ${C.BOSS.elements?.[b.el]?.name ?? b.el}`);
        held = true;
      }
      try {
        const r = await api("POST", "/api/farm/boss/hit", {});
        b = r.boss || b;
        hits += 1;
        errs = 0;
      } catch (error) {
        if (error.status === 409) break; // boss bị hạ / rút lui
        errs += 1;
        if (errs > 30) {
          log(`[LỖI] [HẠ GIỚI] [BOSS] Dừng đánh: ${error.message}`);
          break;
        }
        if (!/hồi chiêu|nhanh/i.test(error.message)) log(`[HẠ GIỚI] [BOSS] Lỗi đánh: ${error.message}`);
        await sleep(/hồi chiêu|nhanh/i.test(error.message) ? 200 : 1000);
        continue;
      }
      if (!b.el && Date.now() - lastLoad > 3000) { // chưa lộ hệ: tải lại trận
        lastLoad = Date.now();
        b = (await api("GET", "/api/farm/boss").catch(() => ({ boss: b }))).boss || b;
      }
      if (Date.now() - lastLog > 60_000) {
        lastLog = Date.now();
        log(`[HẠ GIỚI] [BOSS] Đã chém ${hits} đòn · máu ${b.hp}/${b.max} · bạn ${b.mine?.d ?? "?"} sát thương, hạng ${b.mine?.rank ?? "?"}.`);
      }
      if (["won", "fled"].includes(b.phase)) break;
      await sleep(cd);
    }
    await sleep(2000);
    v = await api("GET", "/api/farm/boss").catch(() => null);
    const f = v?.boss || b;
    log(`[HẠ GIỚI] [BOSS] Kết thúc (${f.phase}). Bot chém ${hits} đòn · bạn ${f.mine?.d ?? "?"} sát thương, hạng ${f.mine?.rank ?? "?"}${f.prize ? ` · nhận ${f.prize} Đá cường hóa` : ""}.`);
    bossDone = vnDay(t);
    return true;
  }

  const RUN = {
    care, field, flowers, bees, trees, pond, ranch, workshop,
    silk: () => tray("silk"),
    herb: () => tray("herb"),
    forest: () => tray("forest"),
    compost: () => tray("compost"),
    shroom: () => tray("shroom"),
    legend: async () => {
      // Thần thú: luôn cho ăn + thu; chỉ ấp mới khi đã chọn loài
      await tray("legend");
    },
    explore, diner, orders, quests, games, claims, sell,
    boss: async () => {}, // đánh trong vòng lặp chính (bossTick)
  };

  async function round() {
    await refresh();
    const ripe = me.plots.filter((p) => p && plotKind(p) === "ripe").length;
    const animalsReady = me.animals.filter((a) => a?.readyAt && now >= a.readyAt).length;
    const machinesDone = me.machines.filter((m) => m?.recipe && now >= m.readyAt).length;
    const idleMachines = me.machines.filter((m) => m && !m.recipe).length;
    log(`[HẠ GIỚI] cấp ${me.level} · ${me.coins.toLocaleString("vi")} xu · ruộng chín ${ripe}/${me.plots.length} · chuồng xong ${animalsReady} · xưởng xong ${machinesDone}, rảnh ${idleMachines} · giếng ${me.well?.n}/${me.well?.cap}`);
    for (const key of Object.keys(LOWER_TASKS)) {
      if (!L().tasks[key]) continue;
      try {
        await RUN[key]();
      } catch (error) {
        log(`[LỖI] Hạ Giới ${key}: ${error.message}`);
      }
    }
  }

  function summary() {
    if (!me) return null;
    const ripe = me.plots.filter((p) => p && plotKind(p) === "ripe").length;
    return {
      level: me.level,
      coins: me.coins,
      field: `${me.plots.filter(Boolean).length}/${me.plots.length} ô, chín ${ripe}`,
      animals: `${me.animals.filter((a) => a?.readyAt && now >= a.readyAt).length} xong / ${me.animals.filter(Boolean).length}`,
      machines: `${me.machines.filter((m) => m?.recipe && now >= m.readyAt).length} xong, ${me.machines.filter((m) => m && !m.recipe).length} rảnh / ${me.machines.length}`,
      trips: me.trips.filter(Boolean).map((t) => `${C.PLACES[t.place]?.name ?? t.place} ${now >= t.readyAt ? "về" : new Date(t.readyAt).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" })}`).join(", "),
      well: `${me.well?.n}/${me.well?.cap}`,
      guests: (me.diner?.guests || []).length,
    };
  }

  function choices() {
    if (!C) return {};
    const lv = me?.level ?? 0;
    const list = (obj, nameOf) =>
      Object.entries(obj).map(([id, d]) => ({ id, name: nameOf(id, d), locked: lv < (d.level || 0) }));
    return {
      crops: list(C.CROPS, (id) => itemName(id)),
      flowers: list(C.FLOWERS, (id) => itemName(id)),
      fish: list(C.FISH, (id, d) => d.name ?? itemName(id)),
      places: list(C.PLACES, (id, d) => d.name),
      trayKinds: Object.fromEntries(
        ["herb", "forest", "shroom", "legend"].map((z) => [
          z,
          Object.entries(C.TRAYS[z]?.kinds || {}).map(([id, k]) => ({ id, name: k.label ?? itemName(k.out), locked: lv < (k.level || 0) })),
        ]),
      ),
      machines: (me?.machines || [])
        .filter(Boolean)
        .map((m) => m.kind)
        .filter((k, i, a) => a.indexOf(k) === i)
        .map((kind) => ({
          kind,
          name: C.MACHINES[kind]?.name ?? kind,
          value: L().machines[kind] ?? (MACHINES_OFF.includes(kind) ? "off" : "auto"),
          recipes: (C.MACHINES[kind]?.recipes || []).map((r) => ({ id: r, name: itemName(r), locked: lv < (C.RECIPES[r]?.level || 0) })),
        })),
    };
  }

  /** Xem trước (không thao tác): cây sẽ gieo, món xưởng sẽ làm */
  function preview() {
    return {
      bestCrop: bestCrop(),
      plan: feedPlan(me.plots.length),
      machines: me.machines.filter(Boolean).map((m) => [m.kind, m.recipe || null, pickRecipe(m.kind)]),
    };
  }

  return { round, bossTick, armScore: (a, el) => armScore(a, el), preview, summary, choices, validChoice: (group, id) => {
    if (!C) return false;
    const map = { crop: C.CROPS, flower: C.FLOWERS, fish: C.FISH, place: C.PLACES };
    return id === "auto" || Boolean(map[group]?.[id]);
  }, catalog: () => C };
}
