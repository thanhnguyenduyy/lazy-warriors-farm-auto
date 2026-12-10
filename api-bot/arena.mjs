// Luận kiếm đài — tính toán (không gọi mạng): học công thức sát thương từ trận thật, mô phỏng xác suất thắng,
// lập kế hoạch khiêu chiến tối ưu cho số trận còn lại (quy hoạch động trên bảng xếp hạng hiện tại).
//
// Luật (hướng dẫn game): đánh 1 trong `reach` người ngay trên mình; trận tự đánh bằng bản sao chỉ số, không đan,
// không ngũ hành; tung đồng xu chọn bên ra đòn trước cả trận; thắng thì đổi chỗ, thua không mất gì.
// Quà tuần chốt cuối Chủ nhật: hạng 1/2/3 = week[0..2], hạng 4..restTo = rest linh thạch.
//
// Game không công khai công thức sát thương -> thử vài dạng thường gặp, chọn dạng khớp nhất với các đòn đã thấy
// (log trận: [dmgA, critA, dmgB, critB, hpA, hpB], dmg −1 = né, null = đã gục).

const FORMS = {
  ratio: (a, d) => (a * a) / (a + d), // công² / (công + thủ)
  sub: (a, d) => Math.max(1, a - d), // công − thủ
  half: (a, d) => Math.max(1, a - d / 2), // công − thủ/2
  pct: (a, d) => (a * 100) / (100 + d), // công × 100 / (100 + thủ)
  raw: (a) => a, // bỏ qua thủ
};
export const DEFAULT_MODEL = { form: "ratio", k: 1, spread: 0.1, n: 0 };
const FOE_CRIT = 0.1; // chí mạng đối thủ không lộ ra -> lấy trung bình lăn vũ khí (0–20%)
const FOE_DODGE = 0.02;
const SAMPLE_MAX = 200;

const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 1;
};

/** Rút mẫu đòn đánh từ 1 trận: [{ a: công, d: thủ, dmg: sát thương không chí mạng }] */
export function samplesFrom(fight, me, foe, critMul = 1.5) {
  const out = [];
  for (const [da, ca, db, cb] of fight?.log || []) {
    if (da != null && da >= 0) out.push({ a: me.atk, d: foe.def, dmg: ca ? da / critMul : da });
    if (db != null && db >= 0) out.push({ a: foe.atk, d: me.def, dmg: cb ? db / critMul : db });
  }
  return out;
}
export const keepSamples = (old, add) => [...(old || []), ...add].slice(-SAMPLE_MAX);

/** Chọn dạng công thức + hệ số khớp nhất với các đòn đã thấy */
export function fitModel(samples) {
  const S = (samples || []).filter((s) => s.dmg > 0 && s.a > 0);
  if (S.length < 6) return { ...DEFAULT_MODEL, n: S.length };
  let best = null;
  for (const [form, f] of Object.entries(FORMS)) {
    const k = median(S.map((s) => s.dmg / f(s.a, s.d)));
    const rel = S.map((s) => (s.dmg - k * f(s.a, s.d)) / s.dmg);
    const err = rel.reduce((sum, r) => sum + Math.abs(r), 0) / S.length;
    if (!best || err < best.err) best = { form, k, err, spread: Math.min(0.5, Math.max(...rel.map(Math.abs))) };
  }
  return { form: best.form, k: Math.round(best.k * 1000) / 1000, spread: Math.round(best.spread * 1000) / 1000, err: Math.round(best.err * 1000) / 1000, n: S.length };
}

const hitDmg = (model, a, d) => (FORMS[model.form] || FORMS.ratio)(a, d) * model.k;

/** Xác suất thắng (mình khiêu chiến = bên A) bằng mô phỏng Monte Carlo */
export function winProb(me, foe, model = DEFAULT_MODEL, { critMul = 1.5, turnMax = 100, runs = 3000 } = {}) {
  const A = { hp: me.hp, crit: me.crit ?? FOE_CRIT, dodge: me.dodge ?? FOE_DODGE, dmg: hitDmg(model, me.atk, foe.def) };
  const B = { hp: foe.hp, crit: foe.crit ?? FOE_CRIT, dodge: foe.dodge ?? FOE_DODGE, dmg: hitDmg(model, foe.atk, me.def) };
  const sp = model.spread || 0;
  const strike = (att, def) => {
    if (Math.random() < def.dodge) return 0;
    const d = Math.max(1, Math.round(att.dmg * (1 + sp * (Math.random() * 2 - 1))));
    return Math.random() < att.crit ? Math.round(d * critMul) : d;
  };
  let wins = 0;
  for (let i = 0; i < runs; i += 1) {
    let ha = A.hp;
    let hb = B.hp;
    const aFirst = Math.random() < 0.5;
    let won = null;
    for (let t = 0; t < turnMax && won === null; t += 1) {
      if (aFirst) {
        hb -= strike(A, B);
        if (hb <= 0) won = true;
        else if ((ha -= strike(B, A)) <= 0) won = false;
      } else {
        ha -= strike(B, A);
        if (ha <= 0) won = false;
        else if ((hb -= strike(A, B)) <= 0) won = true;
      }
    }
    if (won === null) won = ha / A.hp > hb / B.hp; // hết lượt: so máu còn lại (theo %)
    if (won) wins += 1;
  }
  return wins / runs;
}

export const prizeOf = (cfg, rank) => (!rank ? 0 : rank <= cfg.week.length ? cfg.week[rank - 1] : rank <= cfg.restTo ? cfg.rest : 0);

/**
 * Kế hoạch tối ưu cho `left` trận còn lại, trên bảng xếp hạng hiện tại (top = mọi người, theo hạng).
 * V(r, f) = giá trị kỳ vọng khi đứng hạng r còn f trận = max_t [ p_t·V(t, f−1) + (1−p_t)·V(r, f−1) ];
 * thắng người hạng t thì mình lên t, người đó xuống r, các hạng trên t giữ nguyên -> đối thủ kế tiếp vẫn đúng như bảng.
 * Giá trị = linh thạch quà tuần + một chút ưu tiên cho hạng cao (khi quà bằng nhau vẫn muốn lên hạng).
 */
export function planArena({ rank, top, left, me, cfg, model, critMul }) {
  const byRank = new Map(top.map((r) => [r.rank, r]));
  const p = new Map();
  const probOf = (t) => {
    if (!p.has(t)) {
      const foe = byRank.get(t);
      p.set(t, foe ? winProb(me, foe, model, { critMul }) : 0);
    }
    return p.get(t);
  };
  const size = top.length;
  const worth = (r) => prizeOf(cfg, r) + (size - r + 1) * 0.01;
  const memo = new Map();
  const V = (r, f) => {
    const key = `${r}:${f}`;
    if (memo.has(key)) return memo.get(key);
    let best = { v: worth(r), t: null };
    if (f > 0) {
      best = { v: V(r, f - 1).v, t: null }; // không có ai để đánh (đầu bảng)
      for (let t = Math.max(1, r - cfg.reach); t < r; t += 1) {
        if (!byRank.has(t)) continue;
        const pt = probOf(t);
        const v = pt * V(t, f - 1).v + (1 - pt) * V(r, f - 1).v;
        if (best.t === null || v > best.v + 1e-9) best = { v, t };
      }
    }
    memo.set(key, best);
    return best;
  };
  const head = V(rank, left);
  const choices = [];
  for (let t = Math.max(1, rank - cfg.reach); t < rank; t += 1) if (byRank.has(t)) choices.push({ rank: t, name: byRank.get(t).name, id: byRank.get(t).id, p: probOf(t) });
  return { target: head.t, expect: head.v, now: worth(rank), choices };
}
