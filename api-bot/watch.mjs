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
    const changed = last && (last.count !== s.members || last.lead !== s.lead);
    if (last && !changed && !last.pending) return;
    const now = await names().catch(() => null);
    // bảng tên của game cập nhật chậm hơn số đệ tử (28/12: 1 → 2 mà bảng vẫn 1 tên) -> đủ tên mới tính, chưa đủ thì đọc lại
    const full = now?.length === s.members;
    const before = last?.names;
    const joined = full && before ? now.filter((n) => !before.includes(n)) : [];
    const left = full && before ? before.filter((n) => !now.includes(n)) : [];
    const who = [joined.length ? `VÀO: ${joined.join(", ")}` : "", left.length ? `RỜI: ${left.join(", ")}` : ""].filter(Boolean).join(" · ");
    const tail = full ? `Hiện có: ${list(now)}` : "Tên chưa cập nhật, đang đọc lại";
    if (!last) {
      log(`[TÔNG] Bắt đầu theo dõi ${sectName}: ${s.members} đệ tử (${list(now)}), chưởng môn ${s.lead}.`);
    } else if (changed) {
      log(`[TÔNG] ⚠ ${sectName} thay đổi: ${last.count} → ${s.members} đệ tử${who ? ` — ${who}` : ""}. ${tail}; chưởng môn ${s.lead}.`);
    } else if (full) {
      log(`[TÔNG] ⚠ ${sectName} đã rõ tên${who ? ` — ${who}` : ""}. ${tail}.`);
    }
    last = { count: s.members, lead: s.lead, names: full ? now : before ?? null, pending: !full };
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
