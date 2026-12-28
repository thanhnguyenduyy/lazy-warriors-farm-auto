// Theo dõi một tông (mặc định Huyền Cơ Các): đọc danh sách tông 3 giây một lần, có người vào / ra thì ghi log.
// Lý do (user 28/12/2026): tông đang có 1 acc clone, sợ có người vào mua đồ ở Bảo các rồi rời ngay.
// Số đệ tử lấy từ GET /api/farm/xian/sect; tên lấy từ bảng xếp hạng (mỗi người có kèm tông). Chỉ đọc, không thao tác gì.

export function createSectWatch({ api, log, sectId = "huyen_co", sectName = "Huyền Cơ Các", everyMs = 3_000 }) {
  let last = null; // { count, lead, names: [..] | null }
  let lastErr = "";

  const names = async () => (await api("GET", "/api/farm/xian/top")).top.filter((p) => p.sect === sectId).map((p) => p.name);
  const list = (a) => (a?.length ? a.join(", ") : "không đọc được tên");

  async function check() {
    const s = (await api("GET", "/api/farm/xian/sect")).info?.sects?.find((v) => v.id === sectId);
    if (!s) return;
    // đọc tên lỗi lần trước (names = null) -> đọc lại dù số người không đổi
    if (last && last.count === s.members && last.lead === s.lead && last.names) return;
    const now = await names().catch(() => null);
    if (!last) {
      log(`[TÔNG] Bắt đầu theo dõi ${sectName}: ${s.members} đệ tử (${list(now)}), chưởng môn ${s.lead}.`);
    } else if (last.count !== s.members || last.lead !== s.lead) {
      const joined = now && last.names ? now.filter((n) => !last.names.includes(n)) : [];
      const left = now && last.names ? last.names.filter((n) => !now.includes(n)) : [];
      const who = [joined.length ? `VÀO: ${joined.join(", ")}` : "", left.length ? `RỜI: ${left.join(", ")}` : ""].filter(Boolean).join(" · ");
      log(`[TÔNG] ⚠ ${sectName} thay đổi: ${last.count} → ${s.members} đệ tử${who ? ` — ${who}` : ""}. Hiện có: ${list(now)}; chưởng môn ${s.lead}.`);
    }
    last = { count: s.members, lead: s.lead, names: now };
  }

  async function loop() {
    for (;;) {
      try {
        await check();
        lastErr = "";
      } catch (error) {
        if (error.message !== lastErr) log(`[TÔNG] Lỗi đọc danh sách tông: ${error.message}`);
        lastErr = error.message;
      }
      await new Promise((resolve) => setTimeout(resolve, everyMs));
    }
  }

  return { check, loop };
}
