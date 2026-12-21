// Phá trận (Hộ sơn trận) + trộm linh dược ở động phủ người khác — bản 2 (08/12/2026).
//
// Phát hiện:  - nghe chat thế giới (~10 giây/lần): "X phá trận động phủ của Y, bị ... phản phệ" -> xem ngay động phủ Y
//             - quét toàn bộ bảng xếp hạng song song (mỗi settings.siegeEvery giây)
// Phá (kiểu "two", mặc định): độ bền ≤ 2 đòn thường; nếu không, đốt Phá Trận Phù (×1,5) khi độ bền ≤ 2 đòn có phù.
// Trận 1 ĐÒN là vỡ (kể cả phải đốt phù) -> phá LIỀN (user 11/12/2026): không chờ giờ chín, không để dành linh lực, không đọc lại
// trạng thái trước khi đánh; trong 1 lượt quét phá các trận 1 đòn trước, trộm chạy song song.
//     (kiểu "fixed": độ bền ≤ settings.siegeMaxHp, không dùng phù — như bản cũ)
// Trộm: phá xong trộm liền mọi ô chín cùng lúc; động phủ đang mở -> trộm cùng lúc; ô sắp chín trước khi trận đóng -> hẹn giờ trộm.
// Linh điền người khác chỉ thấy khi trận đang mở -> ghi lại "lần thấy gần nhất" để xem trên trang điều khiển.

// Động phủ đã biết giờ chín (thấy lúc trận mở) và chín trong HOLD_MS tới -> giữ lại, phá đúng ~WINDOW_MS trước giờ chín
// để mình được trộm trước trọn giờ chín (xem WINDOW_MS). Nhà 1 đòn mà chín còn xa (> LEAD_MS): phá ngay lấy cống hiến.
// Linh lực ít: phá lấy cống hiến không được tiêu vào phần để dành cho động phủ sắp chín (RESERVE_MS tới).
const HOLD_MS = 3 * 3600_000;
const LEAD_MS = 8 * 60_000;
// Nhà sắp chín: bắt đầu phá đúng ~WINDOW_MS trước giờ chín (≤ 1 phút) -> xong là mình được trộm trước stealFirstSec (60 giây) phủ trọn giờ chín,
// không ai chen vào được (user 20/12/2026). Trận này chịu tới 4 đòn; phá lấy cống hiến vẫn ≤ 2 đòn.
const WINDOW_MS = 50_000;
const STEAL_HITS = 4;
const BASE_HITS = 2;
const RESERVE_MS = 60 * 60_000;
const RESERVE_QI = 2;
// Trộm 2 ô cùng lúc: cặp đầu đúng giờ chín, cặp sau cách 1 giây
const stealGap = () => 1_000;
const firstDelay = () => 80;
const CHAT_MS = 3_000; // đọc chat thế giới mỗi 3 giây (tạm dừng hẳn khi sắp / đang đánh boss)
const BACKLASH_RE = /⚡\s*(.+?) phá trận động phủ của (.+?), bị Hộ sơn trận phản phệ/;

export function createSiege({ api, log, settings, getState, name, sleep, inWindow, fighting = () => false }) {
  let chain = Promise.resolve();
  /** Mọi thao tác phá / trộm chạy lần lượt (chat, quét, hẹn giờ, bấm tay không giẫm nhau) */
  const exclusive = (fn) => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  };
  let manualBusy = false;
  let top = [];
  let topAt = 0;
  let lastChatId = null;
  let nextChat = 0;
  let nextScan = 0;
  let clockOff = 0; // giờ server − giờ máy
  const scheduled = new Set(); // "id:plot:readyAt"
  const seen = {}; // tên -> { at, openUntil, plots: [{ herb, readyAt }] }
  const stats = { lastScan: 0, broke: 0, stolen: 0, chatHits: 0 };
  const held = new Map(); // id -> lý do đang giữ (chỉ ghi nhật ký khi lý do đổi)
  let cached = null; // { state, at } trạng thái mình đọc gần nhất (chat dùng lại, khỏi đọc /api/farm trước mỗi đòn)
  const freshState = async () => {
    const state = await getState();
    cached = { state, at: Date.now() };
    return state;
  };
  const quickState = async () => (cached && Date.now() - cached.at < 15_000 ? cached.state : freshState());

  const S = (catalog) => catalog.XIAN.siege;
  const isOpen = (a, now) => a.open && now < a.openUntil;
  const hurtNow = (x, now) => Boolean(x.hurt && now < x.hurt.until);
  const phuCount = (x, catalog) => x.bag?.[S(catalog).talisman.item] || 0;
  const herbName = (id) => name("herbs", id);
  // Luật game 19/12/2026: đòn đầu giữ trận (cave.lock); người phá vỡ được trộm trước (cave.first). Trả về giờ NGƯỜI KHÁC hết quyền, 0 = không vướng
  const othersUntil = (k, now) => (k && !k.mine && now < k.until ? k.until : 0);

  async function refreshTop(force = false) {
    if (!force && top.length && Date.now() - topAt < 5 * 60_000) return top;
    const data = await api("GET", "/api/farm/xian/top");
    top = (data.top || []).filter((p) => !p.me);
    topAt = Date.now();
    return top;
  }

  // Thẻ xem động phủ (game thêm 21/12/2026): GET trả "pass" = "<hạn ms>.<chữ ký>" (~10 phút), mọi POST phá / trộm / đốt phù phải mang theo, không thì "Phiên xem động phủ đã hết"
  const passes = new Map(); // id động phủ -> thẻ mới nhất
  const passLeft = (id) => (passes.has(id) ? Number(passes.get(id).split(".")[0]) - (Date.now() + clockOff) : -1);
  /** Thẻ còn dưới margin ms (hoặc chưa có) -> xem lại động phủ để xin thẻ mới */
  async function ensurePass(p, margin = 30_000) {
    if (!(passLeft(p.id) > margin)) await view(p);
  }
  /** POST lên động phủ p kèm thẻ; thẻ hết giữa chừng thì xin lại 1 lần rồi gửi lại */
  async function caveAct(p, body) {
    await ensurePass(p);
    for (let again = 0; ; again += 1) {
      try {
        const data = await api("POST", `/api/farm/xian/cave/${p.id}`, { ...body, pass: passes.get(p.id) });
        if (data?.pass) passes.set(p.id, data.pass);
        return data;
      } catch (error) {
        if (again >= 1 || !/Phiên xem/i.test(error.message)) throw error;
        await view(p);
      }
    }
  }

  async function view(p) {
    const v = await api("GET", `/api/farm/xian/cave/${p.id}`);
    if (v.now) clockOff = v.now - Date.now();
    if (v.pass) passes.set(p.id, v.pass);
    const c = v.cave || {};
    if (!c.hidden && Array.isArray(c.field)) {
      seen[p.name] = {
        at: v.now ?? Date.now(),
        openUntil: c.array?.openUntil || 0,
        plots: c.field.map((f) => (f ? { herb: f.herb, readyAt: f.readyAt, mine: f.mine, full: f.full } : null)),
      };
    }
    return { p, now: v.now ?? Date.now(), cave: c };
  }

  /** Cách phá 1 trận: { hits, burn, dmg } hoặc { skip } */
  function planFor(v, x, catalog, maxHits = BASE_HITS) {
    const a = v.cave.array || {};
    const T = S(catalog).talisman;
    // Máy chủ trả sẵn sức đánh vào ĐÚNG động phủ này (cave.dmg / dmgLit): phá tu sĩ cảnh giới thấp hơn chỉ ×1,5 thay vì ×3
    const base = Math.max(1, v.cave.dmg || x.siegeDmg || 0);
    const lit = x.talisman && x.talisman.owner === v.p.id && v.now < x.talisman.until;
    const boosted = v.cave.dmgLit || Math.round(base * T.mul);
    if (settings.siegeMode === "fixed") {
      if (a.hp > settings.siegeMaxHp) return { skip: `độ bền ${a.hp} > ${settings.siegeMaxHp}` };
      const dmg = lit ? boosted : base;
      return { hits: Math.ceil(a.hp / dmg), burn: false, dmg };
    }
    // 1 đòn là vỡ: đánh thường / phù đang cháy / đốt phù mới (user: đủ 1 đòn kể cả có phù thì phá liền)
    if (a.hp <= base) return { hits: 1, burn: false, dmg: base };
    if (lit && a.hp <= boosted) return { hits: 1, burn: false, dmg: boosted };
    if (a.hp <= boosted && settings.siegeTalisman && phuCount(x, catalog) > 0) return { hits: 1, burn: true, dmg: boosted };
    if (lit && a.hp <= maxHits * boosted) return { hits: Math.ceil(a.hp / boosted), burn: false, dmg: boosted };
    if (a.hp <= maxHits * base) return { hits: Math.ceil(a.hp / base), burn: false, dmg: base };
    if (a.hp <= maxHits * boosted) {
      if (!settings.siegeTalisman) return { skip: `độ bền ${a.hp} cần phù (đang tắt dùng phù)` };
      if (phuCount(x, catalog) < 1) return { skip: `độ bền ${a.hp} cần phù — hết Phá Trận Phù` };
      return { hits: Math.ceil(a.hp / boosted), burn: true, dmg: boosted };
    }
    return { skip: `độ bền ${a.hp} > ${maxHits} đòn` };
  }

  /** Trộm các ô chín (song song) + hẹn giờ các ô chín trước khi trận đóng */
  async function stealOpen(v) {
    const { p, cave, now } = v;
    if (cave.block || !isOpen(cave.array || {}, now) || !Array.isArray(cave.field)) return 0;
    const ripe = [];
    const later = new Map(); // giờ trộm được -> [[plot, f]]
    const first = othersUntil(cave.first, now); // người khác được trộm trước -> hẹn đúng lúc họ hết ưu tiên
    for (const [plot, f] of cave.field.entries()) {
      if (!f || f.mine || f.full) continue;
      const at = Math.max(f.readyAt, first);
      if (now >= at) ripe.push([plot, f]);
      else if (at < cave.array.openUntil) later.set(at, [...(later.get(at) || []), [plot, f]]);
      else if (f.readyAt - cave.array.openUntil <= LEAD_MS) scheduleRebreak(p, cave.array.openUntil, f.readyAt);
    }
    for (const [readyAt, items] of later) schedule(p, items, readyAt, cave.array.openUntil);
    return ripe.length ? stealPlots(p, ripe, "") : 0;
  }

  /** Trộm theo cặp: 2 ô cùng lúc, cặp sau cách 1 giây. Game báo thao tác nhanh quá -> chờ chút thử lại. */
  async function stealPlots(p, items, note) {
    const stealOne = async (plot) => {
      for (let tries = 0; ; tries += 1) {
        try {
          return await caveAct(p, { type: "steal", plot });
        } catch (error) {
          if (tries >= 4 || !/nhanh quá|chưa chín|được trộm trước — còn 0:0[01]/i.test(error.message)) throw error;
          await sleep(350 + tries * 150);
        }
      }
    };
    let n = 0;
    const got = new Map(); // tên cây -> số ô trộm được
    const errs = []; // lý do lỗi
    let beaten = false; // người phá vỡ đang được trộm trước
    for (let i = 0; i < items.length && !beaten; i += 2) {
      if (i) await sleep(stealGap());
      const pair = items.slice(i, i + 2);
      const results = await Promise.allSettled(pair.map(([plot]) => stealOne(plot)));
      results.forEach((r, j) => {
        const [plot, f] = pair[j];
        if (r.status === "fulfilled") {
          n += 1;
          got.set(herbName(f.herb), (got.get(herbName(f.herb)) || 0) + 1);
        } else {
          if (/được trộm trước/i.test(r.reason?.message)) beaten = true;
          errs.push(r.reason?.message || "lỗi");
        }
      });
    }
    // 1 dòng ngắn mỗi lượt: mình trộm của ai, được gì (lỗi thì ghi lý do đầu tiên)
    if (n) log(`[TRỘM] Mình → ${p.name}: ${[...got].map(([h, c]) => `${c} ${h}`).join(", ")}`);
    if (errs.length) log(`[TRỘM] Mình → ${p.name}: lỗi ${errs.length} ô (${errs[0]})`);
    stats.stolen += n;
    if (beaten) {
      const v = await view(p); // lấy giờ hết ưu tiên rồi hẹn trộm lại
      if (othersUntil(v.cave.first, v.now)) n += await stealOpen(v);
    }
    return n;
  }

  /** Hẹn trộm các ô cùng giờ chín của 1 động phủ */
  function schedule(p, items, readyAt, openUntil) {
    const fresh = items.filter(([plot]) => !scheduled.has(`${p.id}:${plot}:${readyAt}`));
    if (!fresh.length) return;
    const keys = fresh.map(([plot]) => `${p.id}:${plot}:${readyAt}`);
    keys.forEach((k) => scheduled.add(k));
    const wait = readyAt - clockOff - Date.now() + firstDelay();
    const t = (ms) => new Date(ms).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
    log(`[TRỘM] Hẹn ${p.name}: ${fresh.length} ${herbName(fresh[0][1].herb)} lúc ${t(readyAt)}`);
    setTimeout(() => ensurePass(p, 90_000).catch(() => {}), Math.max(0, wait - 5000)); // có sẵn thẻ còn hạn trước giờ chín, khỏi mất ~100 ms xin thẻ lúc trộm
    setTimeout(() => {
      exclusive(() => stealPlots(p, fresh, " đúng giờ chín"))
        .catch((error) => log(`[TRỘM] ${p.name}: lỗi hẹn giờ (${error.message})`))
        .finally(() => setTimeout(() => keys.forEach((k) => scheduled.delete(k)), 60_000));
    }, Math.max(0, wait));
  }

  /** Ô chín ngay sau khi trận đóng -> hẹn phá đúng ~1 phút trước giờ chín (nhưng không sớm hơn lúc trận đóng) rồi trộm */
  function scheduleRebreak(p, openUntil, readyAt) {
    scheduleTimed(p, readyAt, openUntil + 400);
  }

  /** Hẹn phá đúng WINDOW_MS trước giờ chín readyAt (không sớm hơn notBefore): đánh ≤ 4 đòn xong là mình được trộm trước phủ giờ chín */
  const timers = new Set();
  function scheduleTimed(p, readyAt, notBefore = 0) {
    const key = `${p.id}:${readyAt}`;
    if (timers.has(key)) return;
    timers.add(key);
    const at = Math.max(readyAt - WINDOW_MS, notBefore);
    if (notBefore) log(`[PHÁ TRẬN] ${p.name}: hẹn phá lúc ${hhmm(at)} (ruộng chín ${hhmm(readyAt)})`);
    setTimeout(() => {
      exclusive(async () => {
        if (!settings.tasks.siege || !autoActive() || fighting()) return;
        const v = await view(p);
        const a = v.cave.array || {};
        const r = await handle(v, { doBreak: true, doSteal: settings.tasks.steal, timed: true });
        if (!r.broke && r.why) log(`[PHÁ TRẬN] ${p.name}: không phá được (${r.why})`);
      })
        .catch((error) => log(`[PHÁ TRẬN] ${p.name}: lỗi (${error.message})`))
        .finally(() => setTimeout(() => timers.delete(key), 60_000));
    }, Math.max(0, at - clockOff - Date.now()));
  }

  /** Người khác đang giữ trận -> xem lại đúng lúc hết giữ */
  const retries = new Set();
  function scheduleUnlock(p, until) {
    const key = `${p.id}:${until}`;
    if (retries.has(key)) return;
    retries.add(key);
    setTimeout(() => {
      exclusive(async () => {
        if (!settings.tasks.siege || !autoActive()) return;
        const v = await view(p);
        const r = await handle(v, { doBreak: true, doSteal: settings.tasks.steal, urgent: true });
        if (!r.broke && r.why) log(`[PHÁ TRẬN] ${p.name}: chưa phá được (${r.why})`);
      })
        .catch((error) => log(`[PHÁ TRẬN] ${p.name}: lỗi (${error.message})`))
        .finally(() => setTimeout(() => retries.delete(key), 60_000));
    }, Math.max(0, until - clockOff - Date.now() + 200));
  }

  /** Đốt phù (nếu cần) + đánh tới vỡ. Trả về "broke" | "hurt" | "stop" */
  async function breakCave(v, plan, catalog) {
    const { p } = v;
    const cd = S(catalog).cooldownMs;
    if (plan.burn) {
      try {
        const data = await caveAct(p, { type: "burn" });
        log(`[PHÁ TRẬN] Mình → ${p.name}: đốt Phá Trận Phù`);
      } catch (error) {
        log(`[PHÁ TRẬN] ${p.name}: đốt phù lỗi (${error.message}), bỏ qua`);
        return "stop";
      }
    }
    let last = 0;
    for (let i = 0; i < plan.hits + 4; i += 1) {
      const wait = last + cd + 60 - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();
      let data;
      try {
        data = await caveAct(p, { type: "siege" });
      } catch (error) {
        if (/hồi chiêu/i.test(error.message)) {
          last = Date.now() - cd + 100;
          continue;
        }
        log(`[PHÁ TRẬN] ${p.name}: lỗi (${error.message})`);
        return "stop";
      }
      const hit = data.hit || {};
      if (hit.broke) {
        stats.broke += 1;
        log(`[PHÁ TRẬN] Mình → ${p.name}: phá vỡ (${i + 1} đòn${/\+\d+ cống hiến/.exec(data.msg || "")?.[0] ? `, ${/\+\d+ cống hiến/.exec(data.msg)[0]}` : ""})`);
        return "broke";
      }
      if (hit.hurt) {
        log(`[PHÁ TRẬN] Mình → ${p.name}: bị phản phệ, trọng thương ${hit.hurt} phút`);
        return "hurt";
      }
    }
    return "stop";
  }

  /** Giờ chín sớm nhất (chưa trộm, còn phần) đã biết của động phủ, nếu trong HOLD_MS tới */
  function ripeSoon(p, now) {
    const s = seen[p.name];
    if (!s) return null;
    const next = s.plots.filter((f) => f && !f.mine && !f.full && f.readyAt > now).map((f) => f.readyAt);
    if (!next.length) return null;
    const at = Math.min(...next);
    return at - now <= HOLD_MS ? at : null;
  }
  /** Động phủ khác sắp chín (trong RESERVE_MS) -> cần để dành linh lực */
  function reservedFor(skip, now) {
    let best = null;
    for (const p of top) {
      if (p.id === skip.id) continue;
      const at = ripeSoon(p, now);
      if (at && at - now <= RESERVE_MS && (!best || at < best.at)) best = { who: p.name, at };
    }
    return best;
  }
  /** Số đòn chịu bỏ ra: nhà có ruộng chín trong LEAD_MS tới -> 4 (phá để được trộm trước); còn lại 2 (phá lấy cống hiến) */
  function maxHitsFor(v) {
    const at = ripeSoon(v.p, v.now);
    return at && at - v.now <= LEAD_MS ? STEAL_HITS : BASE_HITS;
  }
  const hhmm = (t) => new Date(t).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  /** Xem 1 động phủ đã có view: mở -> trộm; đóng + đủ điều kiện -> phá rồi trộm. manual = bấm tay (không chờ giờ chín). */
  async function handle(v, { doBreak, doSteal, manual = false, urgent = false, timed = false, state = null }) {
    const { x, now, catalog } = state || (await quickState());
    if (v.cave.block) return { stolen: 0, broke: false };
    if (isOpen(v.cave.array || {}, v.now)) return { stolen: doSteal ? await stealOpen(v) : 0, broke: false };
    if (!doBreak) return { stolen: 0, broke: false };
    if (hurtNow(x, now)) return { stolen: 0, broke: false, why: "đang trọng thương" };
    const locked = othersUntil(v.cave.lock, v.now);
    if (locked) {
      scheduleUnlock(v.p, locked);
      return { stolen: 0, broke: false, why: `${v.cave.lock.name} đang giữ trận tới ${new Date(locked).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}`, hold: true };
    }
    const ripe = manual ? null : ripeSoon(v.p, v.now);
    const plan = planFor(v, x, catalog, timed || maxHitsFor(v) > BASE_HITS ? STEAL_HITS : BASE_HITS);
    if (plan.skip) return { stolen: 0, broke: false, why: plan.skip };
    const oneHit = plan.hits === 1;
    // Nhà sắp chín: chờ tới ~WINDOW_MS trước giờ chín mới phá (hẹn giờ chính xác, không đợi lượt quét 30 giây).
    // 1 đòn mà chín còn xa (> LEAD_MS) thì phá liền lấy cống hiến như cũ.
    // urgent (chat: có người đang đánh trận này): không chờ — chờ thì họ phá mất
    if (ripe && !urgent && !timed && v.now < ripe - WINDOW_MS && (!oneHit || ripe - v.now <= LEAD_MS)) {
      scheduleTimed(v.p, ripe);
      return { stolen: 0, broke: false, why: `chờ ruộng chín ${hhmm(ripe)} — phá lúc ${hhmm(ripe - WINDOW_MS)}`, hold: true };
    }
    const qi = x.qiLeft ?? 0;
    if (qi < plan.hits) return { stolen: 0, broke: false, why: `${ripe ? "tới giờ phá nhưng " : ""}cần ${plan.hits} linh lực, còn ${qi}`, hold: Boolean(ripe) };
    if (!manual && !ripe && !oneHit && !timed) {
      const soon = reservedFor(v.p, v.now);
      if (soon && qi - plan.hits < RESERVE_QI) return { stolen: 0, broke: false, why: `để dành linh lực cho ${soon.who} chín ${hhmm(soon.at)}`, hold: true };
    }
    const result = await breakCave(v, plan, catalog);
    cached = null; // vừa tiêu linh lực / có thể trọng thương -> lần sau đọc lại
    if (result !== "broke") return { stolen: 0, broke: false, hurt: result === "hurt" };
    const after = await view(v.p); // trận vừa mở -> thấy Linh điền
    return { stolen: await stealOpen(after), broke: true };
  }

  /** Quét toàn bộ (song song). manual = bấm nút: luôn ghi nhật ký tóm tắt. */
  async function scan({ doBreak, doSteal, reason, manual = false }) {
    let state = await freshState();
    const { x, now, catalog } = state;
    const list = await refreshTop(manual);
    const views = (await Promise.allSettled(list.map((p) => view(p)))).filter((r) => r.status === "fulfilled").map((r) => r.value);
    stats.lastScan = Date.now();
    const open = views.filter((v) => !v.cave.block && isOpen(v.cave.array || {}, v.now));
    const closed = views
      .filter((v) => !v.cave.block && !isOpen(v.cave.array || {}, v.now) && (v.cave.array?.hp ?? 0) > 0)
      .map((v) => ({ v, plan: planFor(v, x, catalog, maxHitsFor(v)) }))
      .filter((c) => !c.plan.skip)
      .sort((a, b) => a.plan.hits - b.plan.hits || a.plan.burn - b.plan.burn || a.v.cave.array.hp - b.v.cave.array.hp);
    if (manual) {
      log(`[PHÁ TRẬN] Quét ${views.length} động phủ (${reason}) · linh lực ${x.qiLeft ?? 0}/${x.stats?.mp ?? "?"} · ${x.siegeDmg}/đòn (nhà cảnh giới thấp hơn ${Math.round((x.siegeDmg * (S(catalog).lowMul || S(catalog).atkMul)) / (S(catalog).atkMul || 1))}) · ${phuCount(x, catalog)} phù${hurtNow(x, now) ? " · đang trọng thương" : ""} · ${open.length} đang mở · ${closed.length} trận đủ điều kiện phá.`);
    }
    let stolen = 0;
    let broke = 0;
    // Trộm động phủ đang mở chạy SONG SONG với phá (không để trận 1 đòn phải chờ trộm xong)
    const stealing = doSteal
      ? Promise.allSettled(open.map((v) => stealOpen(v))).then((rs) => rs.forEach((r) => (stolen += r.status === "fulfilled" ? r.value : 0)))
      : Promise.resolve();
    if (doBreak) {
      for (const { v } of closed) {
        if (settings.paused) break;
        const r = await handle(v, { doBreak: true, doSteal: true, manual, state });
        stolen += r.stolen;
        broke += r.broke ? 1 : 0;
        if (r.broke || r.hurt) state = await freshState(); // linh lực / trọng thương đổi
        if (r.hurt || r.why === "đang trọng thương") break;
        const key = r.why?.replace(/còn \d+/, "");
        if (r.why && (manual || (r.hold && held.get(v.p.id) !== key))) log(`[PHÁ TRẬN] ${v.p.name}: ${r.why}`);
        if (r.hold) held.set(v.p.id, key);
        else held.delete(v.p.id);
      }
    }
    await stealing;
    if (manual) log(`[PHÁ TRẬN] Xong: phá vỡ ${broke} trận · trộm ${stolen} ô.`);
    return { msg: `Phá vỡ ${broke} trận · trộm ${stolen} ô`, broke, stolen };
  }

  /** Đọc chat thế giới: thông báo phản phệ mới -> xem ngay động phủ bị đánh */
  async function checkChat({ doBreak, doSteal }) {
    const data = await api("GET", "/api/farm/xian/chat");
    const msgs = [...(data.world || [])].sort((a, b) => a.id - b.id);
    const maxId = msgs.length ? msgs[msgs.length - 1].id : 0;
    if (lastChatId === null) {
      lastChatId = maxId; // lần đầu: bỏ qua tin cũ
      return;
    }
    const fresh = msgs.filter((m) => m.id > lastChatId);
    lastChatId = Math.max(lastChatId, maxId);
    for (const m of fresh) {
      const hit = BACKLASH_RE.exec(m.text || "");
      if (!hit) continue;
      const [, attacker, victim] = hit;
      let p = (await refreshTop()).find((t) => t.name === victim);
      if (!p) p = (await refreshTop(true)).find((t) => t.name === victim);
      if (!p) continue; // chính mình hoặc ngoài bảng xếp hạng
      stats.chatHits += 1;
      const v = await view(p);
      await handle(v, { doBreak, doSteal, urgent: true }); // kết quả đã được ghi ở chỗ phá / trộm
    }
  }

  const autoActive = () =>
    settings.xianEnabled && !settings.paused && !settings.dryRun && (settings.tasks.siege || settings.tasks.steal) && inWindow();

  /** Vòng nền: tự chạy, không chặn vòng chính của bot */
  async function loop() {
    for (;;) {
      try {
        if (autoActive() && !manualBusy && !fighting()) {
          const opts = { doBreak: settings.tasks.siege, doSteal: settings.tasks.steal };
          if (Date.now() >= nextChat) {
            nextChat = Date.now() + CHAT_MS;
            await exclusive(() => checkChat(opts));
          }
          if (Date.now() >= nextScan) {
            nextScan = Date.now() + Math.max(3, settings.siegeEvery || 30) * 1000;
            await exclusive(() => scan({ ...opts, reason: "tự động" }));
          }
        }
      } catch (error) {
        log(`[PHÁ TRẬN] Lỗi: ${error.message}`);
        nextScan = Math.max(nextScan, Date.now() + 30_000);
      }
      await sleep(1_000);
    }
  }

  /** Bấm tay: chạy liền, bỏ qua giờ / công tắc / chế độ chỉ đọc */
  async function run({ doBreak = true, doSteal = true, reason = "bấm tay" } = {}) {
    if (manualBusy) return { msg: "Đang chạy lượt khác" };
    manualBusy = true;
    try {
      return await exclusive(() => scan({ doBreak, doSteal, reason, manual: true }));
    } finally {
      manualBusy = false;
    }
  }

  function summary() {
    const now = Date.now() + clockOff;
    const ids = Object.fromEntries(top.map((p) => [p.name, p.id]));
    // Lịch ruộng chín đã biết: mỗi động phủ 1 dòng
    const ripeList = Object.entries(seen)
      .map(([who, s]) => {
        const live = s.plots.filter(Boolean);
        const left = live.filter((f) => !f.mine && !f.full);
        const next = left.length ? Math.min(...left.map((f) => f.readyAt)) : null;
        const herbs = {};
        for (const f of left) herbs[f.herb] = (herbs[f.herb] || 0) + 1;
        let plan;
        if (!live.length) plan = "ruộng trống — phá ngay lấy cống hiến";
        else if (!left.length) plan = "đã trộm / hết phần";
        else if (next <= now) plan = s.openUntil > now ? "ĐANG MỞ — trộm" : "đã chín (có thể chủ đã thu)";
        else if (next - now <= HOLD_MS) plan = `phá lúc ${hhmm(next - WINDOW_MS)} rồi trộm`;
        else plan = "chín quá 3 giờ nữa — phá ngay lấy cống hiến";
        return { who, id: ids[who], at: s.at, openUntil: s.openUntil, next, herbs: Object.entries(herbs).map(([h, n]) => `${n} ${herbName(h)}`).join(", "), plan };
      })
      .sort((a, b) => (a.next ?? 9e15) - (b.next ?? 9e15));
    return {
      ripeList,
      lastScan: stats.lastScan,
      broke: stats.broke,
      stolen: stats.stolen,
      chatHits: stats.chatHits,
      active: autoActive(),
      seen: Object.entries(seen)
        .map(([who, s]) => ({ who, ...s }))
        .sort((a, b) => b.at - a.at)
        .slice(0, 20),
    };
  }

  return { run, loop, summary, isBusy: () => manualBusy, planFor };
}
