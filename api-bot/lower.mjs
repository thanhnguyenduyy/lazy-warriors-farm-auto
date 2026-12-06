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
};

// Xưởng mặc định TẮT (tốn đồ quý), giống script cũ
const MACHINES_OFF = ["jeweler", "forge", "carpenter", "altar", "alchemy"];

export function defaultLowerSettings() {
  return {
    enabled: true,
    tasks: Object.fromEntries(
      Object.keys(LOWER_TASKS).map((k) => [k, !["shroom", "orders"].includes(k)]),
    ),
    crop: "auto", // auto = giữ loại đang trồng nhiều nhất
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

  async function refresh() {
    const data = await api("GET", "/api/farm");
    C = data.catalog || C;
    me = data.me;
    now = data.now;
  }
  /** act + tải lại trạng thái khi làm thật thành công */
  async function doAct(action, label) {
    const ok = await act(action, `[HẠ GIỚI] ${label}`);
    if (ok) await refresh();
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
    const empty = me.plots.filter((p) => !p).length;
    if (!empty) return;
    const crop = L().crop === "auto" ? remembered.crop : L().crop;
    const def = crop && C.CROPS[crop];
    if (!def) return log("[HẠ GIỚI] Ruộng: chưa biết gieo cây gì (chọn cây trên trang điều khiển).");
    if (me.level < (def.level || 0)) return log(`[HẠ GIỚI] Ruộng: ${itemName(crop)} cần cấp ${def.level}.`);
    if (me.coins < def.seed * empty) return log(`[HẠ GIỚI] Ruộng: thiếu xu gieo ${empty} ô ${itemName(crop)}.`);
    await doAct({ type: "plantAll", crop }, `Ruộng: gieo hết ${empty} ô ${itemName(crop)}`);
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
    if (idle.some((a) => !a.ate)) await doAct({ type: "feedAll" }, `Chuồng: cho ăn ${idle.filter((a) => !a.ate).length} con`);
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
    explore, diner, orders,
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

  return { round, summary, choices, validChoice: (group, id) => {
    if (!C) return false;
    const map = { crop: C.CROPS, flower: C.FLOWERS, fish: C.FISH, place: C.PLACES };
    return id === "auto" || Boolean(map[group]?.[id]);
  }, catalog: () => C };
}
