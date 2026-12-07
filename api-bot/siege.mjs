// Phá trận (Hộ sơn trận) + trộm linh dược ở động phủ người khác trên bảng xếp hạng.
// - Phá: trận đóng, không bị chặn, độ bền ≤ ngưỡng, đủ linh lực để phá vỡ → đánh tới vỡ (không dùng Phá Trận Phù).
// - Trộm: động phủ đang mở trận → trộm mọi ô đã chín, chưa trộm, còn phần.
// - Đang trọng thương thì không phá (server cũng chặn).

export function createSiege({ api, log, settings, getState, name, sleep }) {
  let busy = false;

  const caveOf = async (id) => api("GET", `/api/farm/xian/cave/${id}`);
  const send = (id, body) => api("POST", `/api/farm/xian/cave/${id}`, body);
  const isOpen = (a, now) => a.open && now < a.openUntil;

  async function targets() {
    const { top } = await api("GET", "/api/farm/xian/top");
    return top.filter((p) => !p.me);
  }

  /** Trộm mọi ô chín ở 1 động phủ đang mở. Trả về số ô đã trộm. */
  async function stealCave(p, view) {
    const { cave, now } = view;
    if (cave.block || !isOpen(cave.array, now)) return 0;
    let n = 0;
    for (const [plot, f] of (cave.field || []).entries()) {
      if (!f || now < f.readyAt || f.mine || f.full) continue;
      try {
        const data = await send(p.id, { type: "steal", plot });
        n += 1;
        log(`[TRỘM] ${p.name} ô ${plot + 1} (${name("herbs", f.herb)})${data.msg ? ` → ${data.msg}` : ""}`);
      } catch (error) {
        log(`[TRỘM] ${p.name} ô ${plot + 1} lỗi: ${error.message}`);
        if (/hết|đóng|không/i.test(error.message)) break;
      }
      await sleep(400);
    }
    return n;
  }

  /** Đánh tới khi vỡ. Trả về "broke" | "hurt" | "stop". */
  async function breakCave(p, hp, cooldownMs) {
    log(`[PHÁ TRẬN] Đánh ${p.name} (độ bền ${hp}).`);
    for (let i = 0; i < 20; i += 1) {
      let data;
      try {
        data = await send(p.id, { type: "siege" });
      } catch (error) {
        if (/hồi chiêu/i.test(error.message)) {
          await sleep(300);
          continue;
        }
        log(`[PHÁ TRẬN] ${p.name} lỗi: ${error.message}`);
        return "stop";
      }
      const hit = data.hit || {};
      if (hit.hurt) {
        log(`[PHÁ TRẬN] Bị phản phệ — trọng thương ${hit.hurt} phút. Dừng phá.`);
        return "hurt";
      }
      if (hit.broke) {
        log(`[PHÁ TRẬN] PHÁ VỠ trận ${p.name}!${data.msg ? ` ${data.msg}` : ""}`);
        return "broke";
      }
      await sleep(cooldownMs + 150);
    }
    return "stop";
  }

  /**
   * Quét bảng xếp hạng: phá trận ≤ ngưỡng (nếu doBreak) và trộm (nếu doSteal).
   * manual = bấm tay (bỏ qua giờ tự động).
   */
  async function run({ doBreak = true, doSteal = true, reason = "tự động" } = {}) {
    if (busy) return { msg: "Đang chạy lượt khác" };
    busy = true;
    let broke = 0;
    let stolen = 0;
    try {
      let { now, x, catalog } = await getState();
      const S = catalog.XIAN.siege;
      let qi = x.qiLeft ?? 0;
      const hurt = x.hurt && now < x.hurt.until;
      const list = await targets();
      log(`[PHÁ TRẬN] Quét ${list.length} động phủ (${reason}) · linh lực ${qi}/${x.stats.mp} · ${x.siegeDmg}/đòn${hurt ? " · đang trọng thương" : ""}.`);

      for (const p of list) {
        if (settings.paused) break;
        let view = await caveOf(p.id);
        const { cave } = view;
        if (cave.block) continue;
        const a = cave.array;

        if (doBreak && !hurt && !isOpen(a, view.now) && a.hp > 0 && a.hp <= settings.siegeMaxHp) {
          const need = Math.ceil(a.hp / Math.max(1, x.siegeDmg));
          if (qi < need) {
            log(`[PHÁ TRẬN] ${p.name} độ bền ${a.hp} cần ${need} linh lực, còn ${qi} — bỏ qua.`);
          } else {
            const result = await breakCave(p, a.hp, S.cooldownMs);
            ({ x } = await getState());
            qi = x.qiLeft ?? 0;
            if (result === "hurt") return { msg: "Bị phản phệ, dừng phá", broke, stolen };
            if (result === "broke") {
              broke += 1;
              view = await caveOf(p.id);
              stolen += await stealCave(p, view); // phá xong trộm luôn
              continue;
            }
          }
        }
        if (doSteal) stolen += await stealCave(p, view);
        await sleep(250);
      }
      const msg = `Phá vỡ ${broke} trận · trộm ${stolen} ô · linh lực còn ${qi}`;
      log(`[PHÁ TRẬN] Xong lượt quét: ${msg}.`);
      return { msg, broke, stolen };
    } finally {
      busy = false;
    }
  }

  return { run, isBusy: () => busy };
}
