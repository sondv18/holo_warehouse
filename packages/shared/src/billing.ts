// SPDX-License-Identifier: GPL-3.0-or-later
// Tính tiền kho cho thuê: tiền thuê theo tháng = lượng thuê × đơn giá (ngày lẻ theo tỷ lệ, giá theo hiệu lực),
// điện theo biểu giá cố định / bậc thang, kỳ thanh toán nhiều tháng, phụ thu lưu quá hạn, phân bổ phí chung.
// Hàm thuần (không đọc CSDL) để máy chủ, giao diện và test dùng chung (docs/02-dac-ta.md mục 4).
import { addDays, daysBetween, pad2 } from './time.ts';

/** 'YYYY-MM' của một ngày 'YYYY-MM-DD'. */
export const monthOf = (day: string): string => day.slice(0, 7);

export function addMonths(ym: string, n: number): string {
  const [y, m] = ym.split('-').map(Number);
  const k = y! * 12 + (m! - 1) + n;
  return `${Math.floor(k / 12)}-${pad2((k % 12) + 1)}`;
}

export function daysInMonth(ym: string): number {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y!, m!, 0)).getUTCDate();
}

export const firstDay = (ym: string): string => `${ym}-01`;
export const lastDay = (ym: string): string => `${ym}-${pad2(daysInMonth(ym))}`;

/** Số tháng từ a tới b ('YYYY-MM'). */
export function monthsBetween(a: string, b: string): number {
  const [y1, m1] = a.split('-').map(Number);
  const [y2, m2] = b.split('-').map(Number);
  return (y2! - y1!) * 12 + (m2! - m1!);
}

export interface ProrateSeg {
  from: string;
  to: string;
  days: number;
  monthDays: number;
  amount: number;
}

/**
 * Số tiền theo tháng cho khoảng ngày [from, to] (gồm cả hai đầu) (BR-06/BR-08):
 * đủ tháng = đúng giá tháng; tháng lẻ = giá tháng × số ngày / số ngày của tháng (làm tròn từng tháng).
 */
export function prorate(monthly: number, from: string, to: string): { amount: number; segs: ProrateSeg[] } {
  const segs: ProrateSeg[] = [];
  if (to < from) return { amount: 0, segs };
  let cur = from;
  while (cur <= to) {
    const ym = monthOf(cur);
    const end = lastDay(ym) < to ? lastDay(ym) : to;
    const days = daysBetween(cur, end) + 1;
    const md = daysInMonth(ym);
    segs.push({ from: cur, to: end, days, monthDays: md, amount: days === md ? monthly : Math.round((monthly * days) / md) });
    cur = addDays(end, 1);
  }
  return { amount: segs.reduce((n, s) => n + s.amount, 0), segs };
}

/** Giá thuê có hiệu lực từ ngày `from` (BR-15). */
export interface RentStep {
  from: string;
  rent: number;
}

export interface RentPart {
  from: string;
  to: string;
  rent: number;
  amount: number;
  /** Số tháng quy đổi (vd 1, 0.5) để hiển thị. */
  months: number;
}

/** Giá thuê áp dụng tại ngày `day` (bước có hiệu lực gần nhất). */
export function rentAt(steps: RentStep[], day: string): number {
  let r = steps[0]?.rent ?? 0;
  for (const s of [...steps].sort((a, b) => a.from.localeCompare(b.from))) if (s.from <= day) r = s.rent;
  return r;
}

/** Tiền thuê cho [from, to], tách đoạn theo ngày đổi giá (BR-06, BR-15). */
export function rentFor(from: string, to: string, steps: RentStep[]): { amount: number; parts: RentPart[] } {
  const parts: RentPart[] = [];
  if (to < from) return { amount: 0, parts };
  const sorted = [...steps].sort((a, b) => a.from.localeCompare(b.from));
  const cuts = sorted.map((s) => s.from).filter((d) => d > from && d <= to);
  let cur = from;
  for (const c of [...cuts, addDays(to, 1)]) {
    const end = addDays(c, -1);
    if (end < cur) continue;
    const rent = rentAt(sorted, cur);
    const p = prorate(rent, cur, end);
    const months = Math.round(p.segs.reduce((n, s) => n + s.days / s.monthDays, 0) * 100) / 100;
    parts.push({ from: cur, to: end, rent, amount: p.amount, months });
    cur = c;
  }
  return { amount: parts.reduce((n, p) => n + p.amount, 0), parts };
}

/** Hệ số tháng của khoảng [from, to] (vd 1.5 tháng), để tính phí dịch vụ theo tháng. */
export function monthFraction(from: string, to: string): number {
  return prorate(1_000_000, from, to).amount / 1_000_000;
}

// ---------- điện
/** Bậc giá lũy tiến: `upTo` = mức tích lũy cuối bậc (null = không giới hạn). */
export interface Tier {
  upTo: number | null;
  price: number;
}
export type UtilityMode = 'flat' | 'tiered';
export interface UtilityTariff {
  /** flat: giá cố định × số tiêu thụ; tiered: bậc thang lũy tiến. */
  mode: UtilityMode;
  price: number;
  tiers: Tier[];
}

export interface TierPart {
  units: number;
  price: number;
  amount: number;
}

/** Tiền theo bậc thang lũy tiến (BR-07). */
export function tieredCost(units: number, tiers: Tier[]): { amount: number; parts: TierPart[] } {
  const parts: TierPart[] = [];
  let prev = 0;
  let left = Math.max(0, units);
  for (const t of tiers) {
    if (left <= 0) break;
    const cap = t.upTo == null ? left : Math.max(0, t.upTo - prev);
    const u = Math.min(left, cap);
    if (u > 0) parts.push({ units: u, price: t.price, amount: u * t.price });
    left -= u;
    if (t.upTo != null) prev = t.upTo;
  }
  // Vượt bậc cuối có giới hạn: tính theo giá bậc cuối.
  if (left > 0 && tiers.length) {
    const p = tiers[tiers.length - 1]!.price;
    parts.push({ units: left, price: p, amount: left * p });
  }
  return { amount: parts.reduce((n, p) => n + p.amount, 0), parts };
}

/** Tiền điện theo số tiêu thụ (flat / tiered). */
export function utilityCost(units: number, t: UtilityTariff): { amount: number; parts: TierPart[] } {
  if (t.mode === 'tiered') return tieredCost(units, t.tiers);
  return { amount: Math.max(0, units) * t.price, parts: units > 0 ? [{ units, price: t.price, amount: units * t.price }] : [] };
}

/** Bậc giá phải tăng dần, chỉ bậc cuối được để trống mức. */
export function tiersValid(tiers: Tier[]): boolean {
  if (!tiers.length) return false;
  let prev = 0;
  for (let k = 0; k < tiers.length; k++) {
    const u = tiers[k]!.upTo;
    if (u == null) return k === tiers.length - 1;
    if (u <= prev) return false;
    prev = u;
  }
  return true;
}

// ---------- kỳ thanh toán
/**
 * Khoảng tiền thuê (và phí dịch vụ) cần thu ở hóa đơn kỳ `period` (BR-10):
 * từ ngày sau ngày đã thu tới (hoặc ngày bắt đầu thuê) đến hết tháng cuối của kỳ `cycleMonths` tháng.
 * Trả null nếu kỳ này đã được thu trước.
 */
export function rentCoverage(period: string, startDate: string, paidThrough: string | null, cycleMonths: number): { from: string; to: string } | null {
  const from = paidThrough ? addDays(paidThrough, 1) : startDate;
  if (from > lastDay(period)) return null;
  const to = lastDay(addMonths(monthOf(from) > period ? monthOf(from) : period, Math.max(1, cycleMonths) - 1));
  return { from, to };
}

/** Tiền thuê tháng = lượng thuê × đơn giá / đơn vị / tháng, làm tròn đồng (BR-06). */
export function leaseRent(qty: number, unitPrice: number): number {
  return Math.round(qty * unitPrice);
}

/**
 * Hóa đơn kỳ không thu trước quá ngày hết hạn hợp đồng (BR-27): khoảng tiền thuê bị cắt ở ngày hết hạn;
 * sau ngày hết hạn (lưu quá hạn) thu từng tháng một đến hết tháng của kỳ.
 */
export function capCoverage(cov: { from: string; to: string } | null, endDate: string, period: string): { from: string; to: string } | null {
  if (!cov) return null;
  if (cov.from <= endDate) return { from: cov.from, to: cov.to > endDate ? endDate : cov.to };
  const ym = monthOf(cov.from) > period ? monthOf(cov.from) : period;
  return { from: cov.from, to: lastDay(ym) };
}

/** Phần ngày lưu quá hạn của khoảng [from, to] (sau ngày hết hạn), null nếu không có. */
export function overdueRange(from: string, to: string, endDate: string): { from: string; to: string } | null {
  const f = from > endDate ? from : addDays(endDate, 1);
  return f <= to ? { from: f, to } : null;
}

// ---------- phân bổ phí chung (BR-11)
export type ShareMethod = 'contract' | 'qty';
/** Chia số tiền theo trọng số, làm tròn đồng, phần lẻ dồn vào phần tử đầu. */
export function allocate(amount: number, weights: number[]): number[] {
  const total = weights.reduce((n, w) => n + w, 0);
  if (!weights.length || total <= 0) return weights.map(() => 0);
  const out = weights.map((w) => Math.floor((amount * w) / total));
  out[0]! += amount - out.reduce((n, v) => n + v, 0);
  return out;
}
