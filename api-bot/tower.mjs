// Thông Thiên Tháp: leo liên tục (user 28/12/2026). Thua không mất gì, không giới hạn lượt, mỗi trận đầy HP.
// Mỗi trận tối đa `hits` đòn, sát thương = công (chí mạng ×1,5) -> cây thắng dễ nhất ở một tầng khó
// không phải cây mạnh nhất trung bình mà là cây có xác suất đủ số đòn chí mạng cao nhất.

/** Xác suất hạ được quái `hp` máu trong `hits` đòn (chưa tính bị gục sớm) */
export function winChance({ atk, crit }, hp, hits = 10, critMul = 1.5) {
  const need = Math.max(0, Math.ceil((hp - hits * atk) / (atk * (critMul - 1))));
  let p = 0;
  let c = 1; // tổ hợp C(hits, k)
  for (let k = 0; k <= hits; k += 1) {
    if (k >= need) p += c * crit ** k * (1 - crit) ** (hits - k);
    c = (c * (hits - k)) / (k + 1);
  }
  return Math.min(1, p);
}

export function createTower({ api, log, arms, wield, rules, busy, canSwap, everyMs = 4_000 }) {
  let mob = null; // { floor, hp } — biết sau trận đầu ở mỗi tầng
  let tries = 0;
  let best = Infinity; // máu quái còn lại ít nhất ở tầng này
  let lastReport = Date.now();
  let lastErr = "";

  /** Một lượt leo. Trả về số mili giây chờ tới lượt sau */
  async function step() {
    if (busy()) return everyMs;
    const { hits, critMul } = rules();
    let pick = null;
    let chance = 1;
    if (mob) {
      const ranked = (await arms()).map((a) => ({ ...a, p: winChance(a, mob.hp, hits, critMul) })).sort((a, b) => b.p - a.p);
      pick = ranked[0] ?? null;
      chance = pick?.p ?? 1;
      if (pick && chance > 0 && canSwap()) await wield(pick);
    }
    const b = (await api("POST", "/api/farm/xian/tower", { op: "climb" })).bout;
    if (!b) return everyMs;
    tries += 1;
    if (b.to > b.from) {
      log(`[THÁP] Leo từ tầng ${b.from} lên tầng ${b.to} (sau ${tries} lượt thử).`);
      tries = 0;
      best = Infinity;
    }
    if (b.won) return 60 * 60_000; // đã lên đỉnh tháp
    const hp = b.fight?.max?.[1];
    const left = b.fight?.hp?.[1];
    const first = mob?.floor !== b.f;
    mob = hp ? { floor: b.f, hp } : null;
    if (Number.isFinite(left)) best = Math.min(best, left);
    if (!first && (chance < 1e-7)) {
      return 10 * 60_000; // chưa cây nào đủ sức: 10 phút thử lại (phòng khi vừa nâng đồ)
    }
    if (Date.now() - lastReport > 30 * 60_000) {
      lastReport = Date.now();
      log(`[THÁP] Tầng ${b.f}: đã thử ${tries} lượt, lần sát nhất quái còn ${best}/${hp} máu${chance < 1 ? ` · tỉ lệ thắng ~1/${Math.round(1 / Math.max(chance, 1e-9))} mỗi lượt` : ""}.`);
    }
    return everyMs;
  }

  async function loop() {
    for (;;) {
      let wait = everyMs;
      try {
        wait = await step();
        lastErr = "";
      } catch (error) {
        if (error.message !== lastErr) log(`[THÁP] Lỗi leo tầng: ${error.message}`);
        lastErr = error.message;
        wait = 30_000;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  return { step, loop };
}
