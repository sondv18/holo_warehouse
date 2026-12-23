// SPDX-License-Identifier: GPL-3.0-or-later
// Báo cáo: tổng quan hôm nay (công suất m² / pallet, ô còn trống, nợ, quá hạn, sắp hết hạn, chỉ số chưa chốt,
// phiếu xuất chờ giao, người đang trong kho), báo cáo kỳ (doanh thu theo khoản, thực thu, công nợ, công suất theo
// tháng, theo kho, hàng đang gửi theo chủ hàng, phí bốc xếp), xuất CSV (mở bằng Excel).
import {
  addDays,
  addMonths,
  dayTimeToMs,
  daysBetween,
  daysInMonth,
  firstDay,
  lastDay,
  monthsBetween,
  type DashboardDto,
  type MovementQuery,
  type ReportDto,
  type SlotUnit,
} from '@warehouse/shared';
import type { z } from 'zod';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest } from '../core/errors.ts';
import { requirePerm } from './perm.ts';
import { getBilling, today, tz } from './common.ts';
import { INV_SELECT, depositHeld, invoiceListItem, totalsOf } from './ledger.ts';
import { CONTRACT_SELECT, contractListItem } from './contracts.ts';
import { goodsBalance, listMovements } from './movements.ts';
import { slotUsage } from './venue.ts';

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Chống chèn công thức khi mở bằng Excel.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function toCsv(header: string[], rows: unknown[][]): string {
  return '﻿' + [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

const monthRange = (ctx: AppContext, ym: string) => {
  const tzName = tz(ctx);
  return [dayTimeToMs(firstDay(ym), '00:00', tzName), dayTimeToMs(addDays(lastDay(ym), 1), '00:00', tzName)] as const;
};

const r1 = (n: number) => Math.round(n * 10) / 10;

export function dashboard(ctx: AppContext, actor: Actor): DashboardDto {
  requirePerm(actor, 'slot.view');
  const d = today(ctx);
  const period = d.slice(0, 7);
  const soon = addDays(d, getBilling(ctx).expiringDays);
  const slots = ctx.db.all<Row>('SELECT r.*, b.name AS warehouse_name FROM slots r JOIN zones f ON f.id = r.zone_id JOIN warehouses b ON b.id = f.warehouse_id WHERE r.active = 1 ORDER BY b.sort, f.sort, r.sort, r.name COLLATE NOCASE');
  const active = ctx.db.all<Row>(`${CONTRACT_SELECT} WHERE c.status = 'active' ORDER BY c.end_date`);
  const started = active.filter((c) => c.start_date <= d);
  const capacity: Record<SlotUnit, number> = { m2: 0, pallet: 0 };
  const leased: Record<SlotUnit, number> = { m2: 0, pallet: 0 };
  let fillSum = 0;
  const free: DashboardDto['freeSlots'] = [];
  let vacant = 0;
  let maintenance = 0;
  for (const r of slots) {
    const l = started.filter((c) => c.slot_id === r.id).reduce((n, c) => n + c.qty, 0);
    capacity[r.unit as SlotUnit] += r.capacity;
    leased[r.unit as SlotUnit] += l;
    fillSum += r.capacity > 0 ? Math.min(1, l / r.capacity) : 0;
    if (r.maintenance) maintenance++;
    else {
      const f = r1(r.capacity - slotUsage(ctx, r.id, d, null));
      if (f > 0) free.push({ id: r.id, name: r.name, warehouseName: r.warehouse_name, unit: r.unit, free: f, price: r.price });
      if (!active.some((c) => c.slot_id === r.id)) vacant++;
    }
  }
  const [ms, me] = monthRange(ctx, period);
  const invoicedThisMonth = ctx.db.all<Row>('SELECT * FROM invoices WHERE voided = 0 AND period = ?', period).reduce((n, i) => n + totalsOf(ctx, i, d).total, 0);
  const collectedThisMonth =
    (ctx.db.get<Row>("SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END),0) AS n FROM payments WHERE kind IN ('payment','refund') AND method IN ('cash','transfer','card') AND created_at >= ? AND created_at < ?", ms, me)!.n as number) ?? 0;
  const openInv = ctx.db.all<Row>(`${INV_SELECT} WHERE i.voided = 0 ORDER BY i.due_date`).map((r) => invoiceListItem(ctx, r, d)).filter((x) => x.balance > 0);
  const overdue = openInv.filter((x) => x.overdue);
  // Hợp đồng có công tơ riêng, đã thuê từ trước tháng này mà chưa chốt chỉ số tháng.
  const missingReadings = started.filter((c) => c.metered && c.start_date.slice(0, 7) < period && !ctx.db.get('SELECT 1 FROM meter_readings WHERE contract_id = ? AND substr(read_on, 1, 7) = ?', c.id, period)).length;
  const invoicesMissing = active.filter((c) => c.start_date <= lastDay(period) && !ctx.db.get('SELECT 1 FROM invoices WHERE contract_id = ? AND period = ? AND voided = 0', c.id, period)).length;
  const mv = ctx.db.get<Row>("SELECT COALESCE(SUM(kind = 'in'),0) AS i, COALESCE(SUM(kind = 'out'),0) AS o FROM movements WHERE status = 'done' AND move_date = ?", d)!;
  return {
    today: d,
    period,
    slotsTotal: slots.length,
    capacity: { m2: r1(capacity.m2), pallet: r1(capacity.pallet) },
    leased: { m2: r1(leased.m2), pallet: r1(leased.pallet) },
    occupancy: slots.length ? Math.round((fillSum / slots.length) * 1000) / 10 : 0,
    vacant,
    maintenance,
    upcoming: new Set(active.filter((c) => c.start_date > d).map((c) => c.slot_id)).size,
    activeContracts: started.length,
    invoicedThisMonth,
    collectedThisMonth,
    debtTotal: openInv.reduce((n, x) => n + x.balance, 0),
    overdueTotal: overdue.reduce((n, x) => n + x.balance, 0),
    depositHeld: active.reduce((n, c) => n + depositHeld(ctx, c.id), 0),
    missingReadings,
    invoicesMissing,
    openTickets: (ctx.db.get<Row>("SELECT COUNT(*) AS n FROM tickets WHERE status IN ('open','doing')")!.n as number) ?? 0,
    pendingOut: (ctx.db.get<Row>("SELECT COUNT(*) AS n FROM movements WHERE status = 'pending'")!.n as number) ?? 0,
    insideNow: (ctx.db.get<Row>('SELECT COUNT(*) AS n FROM gate_logs WHERE out_at IS NULL')!.n as number) ?? 0,
    movementsToday: { in: mv.i, out: mv.o },
    expiring: started.filter((c) => c.end_date <= soon || c.planned_move_out).slice(0, 30).map((c) => contractListItem(ctx, c, d)),
    overdueInvoices: overdue.slice(0, 30),
    freeSlots: free.slice(0, 50),
  };
}

/** Công suất tháng: trung bình trên các ô của (lượng thuê × ngày) / (sức chứa × số ngày của tháng). */
function occupancyOf(ctx: AppContext, ym: string, warehouseId: string | null): number {
  const a = firstDay(ym);
  const b = lastDay(ym);
  const slots = ctx.db.all<Row>('SELECT r.id, r.capacity FROM slots r JOIN zones f ON f.id = r.zone_id WHERE r.active = 1 AND (? IS NULL OR f.warehouse_id = ?)', warehouseId, warehouseId);
  if (!slots.length) return 0;
  const cap = new Map(slots.map((r) => [r.id as string, r.capacity as number]));
  const md = daysInMonth(ym);
  let sum = 0;
  for (const h of ctx.db.all<Row>("SELECT cs.slot_id, cs.qty, cs.from_date, cs.to_date FROM contract_slots cs JOIN contracts c ON c.id = cs.contract_id WHERE c.status <> 'cancelled' AND cs.from_date <= ? AND (cs.to_date IS NULL OR cs.to_date >= ?)", b, a)) {
    const c = cap.get(h.slot_id);
    if (!c) continue;
    const s0 = h.from_date > a ? h.from_date : a;
    const e = h.to_date && h.to_date < b ? h.to_date : b;
    if (e >= s0) sum += (h.qty / c) * ((daysBetween(s0, e) + 1) / md);
  }
  return Math.round((sum / slots.length) * 1000) / 10;
}

export function report(ctx: AppContext, actor: Actor, from: string, to: string): ReportDto {
  requirePerm(actor, 'report.view');
  if (to < from) throw badRequest('Kỳ cuối phải sau kỳ đầu');
  if (monthsBetween(from, to) > 36) throw badRequest('Tối đa 36 tháng');
  const d = today(ctx);
  const invs = ctx.db.all<Row>("SELECT * FROM invoices WHERE voided = 0 AND period >= ? AND period <= ?", from, to);
  const byKind: Record<string, number> = {};
  let adjustments = 0;
  let invoiced = 0;
  for (const i of invs) {
    for (const l of ctx.db.all<Row>('SELECT kind, amount FROM invoice_lines WHERE invoice_id = ?', i.id)) byKind[l.kind] = (byKind[l.kind] ?? 0) + l.amount;
    const t = totalsOf(ctx, i, d);
    adjustments += t.total - i.subtotal;
    invoiced += t.total;
  }
  const [ms] = monthRange(ctx, from);
  const [, me] = monthRange(ctx, to);
  const pays = ctx.db.all<Row>("SELECT kind, method, amount, created_at FROM payments WHERE method IN ('cash','transfer','card') AND created_at >= ? AND created_at < ?", ms, me);
  const byMethod: Record<string, number> = {};
  let collected = 0;
  let refunded = 0;
  let depositIn = 0;
  let depositOut = 0;
  for (const p of pays) {
    if (p.kind === 'payment') {
      collected += p.amount;
      byMethod[p.method] = (byMethod[p.method] ?? 0) + p.amount;
    } else if (p.kind === 'refund') {
      refunded += p.amount;
      byMethod[p.method] = (byMethod[p.method] ?? 0) - p.amount;
    } else if (p.kind === 'deposit_in') depositIn += p.amount;
    else depositOut += p.amount;
  }
  const months: ReportDto['months'] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) {
    const [a, b] = monthRange(ctx, m);
    const mv = ctx.db.get<Row>("SELECT COALESCE(SUM(kind = 'in'),0) AS i, COALESCE(SUM(kind = 'out'),0) AS o FROM movements WHERE status = 'done' AND substr(move_date, 1, 7) = ?", m)!;
    months.push({
      period: m,
      occupancy: occupancyOf(ctx, m, null),
      movementsIn: mv.i,
      movementsOut: mv.o,
      invoiced: invs.filter((i) => i.period === m).reduce((n, i) => n + totalsOf(ctx, i, d).total, 0),
      collected:
        (ctx.db.get<Row>("SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END),0) AS n FROM payments WHERE kind IN ('payment','refund') AND method IN ('cash','transfer','card') AND created_at >= ? AND created_at < ?", a, b)!.n as number) ?? 0,
    });
  }
  // Công nợ hiện tại theo hợp đồng.
  const debtMap = new Map<string, { contractId: string; code: string; slotName: string; customerName: string; debt: number; oldestDue: string }>();
  for (const r of ctx.db.all<Row>(`${INV_SELECT} WHERE i.voided = 0 ORDER BY i.due_date`)) {
    const it = invoiceListItem(ctx, r, d);
    if (it.balance <= 0) continue;
    const cur = debtMap.get(it.contractId) ?? { contractId: it.contractId, code: it.contractCode, slotName: it.slotName, customerName: it.customerName, debt: 0, oldestDue: it.dueDate };
    cur.debt += it.balance;
    if (it.dueDate < cur.oldestDue) cur.oldestDue = it.dueDate;
    debtMap.set(it.contractId, cur);
  }
  const debtors = [...debtMap.values()].sort((a, b) => b.debt - a.debt);
  const byWarehouse = ctx.db.all<Row>('SELECT * FROM warehouses WHERE active = 1 ORDER BY sort, name').map((b) => {
    const slots = ctx.db.all<Row>('SELECT r.id FROM slots r JOIN zones f ON f.id = r.zone_id WHERE f.warehouse_id = ? AND r.active = 1', b.id).map((r) => r.id as string);
    const cs = ctx.db.all<Row>(`SELECT c.id, c.slot_id FROM contracts c JOIN slots r ON r.id = c.slot_id JOIN zones f ON f.id = r.zone_id WHERE f.warehouse_id = ?`, b.id);
    const cids = new Set(cs.map((c) => c.id as string));
    return {
      warehouseName: b.name,
      slots: slots.length,
      occupancy: occupancyOf(ctx, to, b.id),
      invoiced: invs.filter((i) => cids.has(i.contract_id)).reduce((n, i) => n + totalsOf(ctx, i, d).total, 0),
      debt: debtors.filter((x) => cids.has(x.contractId)).reduce((n, x) => n + x.debt, 0),
    };
  });
  return {
    from,
    to,
    months,
    byKind,
    adjustments,
    invoiced,
    collected,
    refunded,
    byMethod,
    depositIn,
    depositOut,
    outstanding: debtors.reduce((n, x) => n + x.debt, 0),
    byWarehouse,
    debtors,
    stockByCustomer: stockByCustomer(ctx),
    handlingRevenue: byKind.handling ?? 0,
    newContracts: (ctx.db.get<Row>("SELECT COUNT(*) AS n FROM contracts WHERE status <> 'cancelled' AND substr(start_date,1,7) BETWEEN ? AND ?", from, to)!.n as number) ?? 0,
    endedContracts: (ctx.db.get<Row>("SELECT COUNT(*) AS n FROM contracts WHERE status = 'ended' AND substr(move_out_date,1,7) BETWEEN ? AND ?", from, to)!.n as number) ?? 0,
  };
}

/** Hàng đang gửi theo chủ hàng: đếm kiện / pallet từ phiếu nhập − xuất của hợp đồng hiệu lực. */
function stockByCustomer(ctx: AppContext): ReportDto['stockByCustomer'] {
  const map = new Map<string, ReportDto['stockByCustomer'][number] & { m2: number; pl: number }>();
  for (const c of ctx.db.all<Row>(`${CONTRACT_SELECT} WHERE c.status = 'active' ORDER BY t.full_name COLLATE NOCASE`)) {
    const g = goodsBalance(ctx, c.id);
    const cur = map.get(c.customer_id) ?? { customerName: c.customer_name, contracts: 0, packages: 0, pallets: 0, leased: '', m2: 0, pl: 0 };
    cur.contracts++;
    cur.packages += g.packages;
    cur.pallets += g.pallets;
    if (c.slot_unit === 'pallet') cur.pl += c.qty;
    else cur.m2 += c.qty;
    map.set(c.customer_id, cur);
  }
  return [...map.values()].map(({ m2, pl, ...x }) => ({ ...x, leased: [m2 ? `${r1(m2)} m²` : '', pl ? `${pl} pallet` : ''].filter(Boolean).join(' + ') }));
}

// ---------- xuất CSV
const KIND_VI: Record<string, string> = { deposit_in: 'Thu cọc', deposit_out: 'Hoàn / cấn trừ cọc', payment: 'Thu tiền', refund: 'Hoàn tiền' };
const METHOD_VI: Record<string, string> = { cash: 'Tiền mặt', transfer: 'Chuyển khoản', card: 'Thẻ', deposit: 'Cấn trừ cọc', offset: 'Bù trừ' };

export function paymentsCsv(ctx: AppContext, actor: Actor, from: string, to: string): string {
  requirePerm(actor, 'report.view');
  const [ms] = monthRange(ctx, from);
  const [, me] = monthRange(ctx, to);
  const tzName = tz(ctx);
  const rows = ctx.db.all<Row>(
    `SELECT p.*, c.code AS contract_code, i.code AS invoice_code, r.name AS slot_name, t.full_name AS customer_name, u.full_name FROM payments p
     JOIN contracts c ON c.id = p.contract_id JOIN slots r ON r.id = c.slot_id JOIN customers t ON t.id = c.customer_id
     LEFT JOIN invoices i ON i.id = p.invoice_id LEFT JOIN users u ON u.id = p.created_by
     WHERE p.created_at >= ? AND p.created_at < ? ORDER BY p.created_at`,
    ms,
    me,
  );
  const fmt = new Intl.DateTimeFormat('vi-VN', { timeZone: tzName, dateStyle: 'short', timeStyle: 'short' });
  return toCsv(
    ['Thời gian', 'Số phiếu', 'Hợp đồng', 'Hóa đơn', 'Ô kho', 'Chủ hàng', 'Loại', 'Hình thức', 'Số tiền', 'Ghi chú', 'Người ghi'],
    rows.map((p) => [fmt.format(p.created_at), p.code, p.contract_code, p.invoice_code ?? '', p.slot_name, p.customer_name, KIND_VI[p.kind] ?? p.kind, METHOD_VI[p.method] ?? p.method, p.kind === 'refund' || p.kind === 'deposit_out' ? -p.amount : p.amount, p.note, p.full_name ?? '']),
  );
}

export function invoicesCsv(ctx: AppContext, actor: Actor, period: string): string {
  requirePerm(actor, 'report.view');
  const d = today(ctx);
  const rows = ctx.db.all<Row>(`${INV_SELECT} WHERE i.period = ? ORDER BY b.sort, r.sort, r.name COLLATE NOCASE`, period);
  const kinds = ['rent', 'overdue', 'service', 'electric', 'shared', 'charge', 'handling', 'damage', 'compensation', 'credit'];
  return toCsv(
    ['Số hóa đơn', 'Kỳ', 'Kho', 'Ô kho', 'Chủ hàng', 'Điện thoại', 'Tiền thuê kho', 'Phụ thu quá hạn', 'Dịch vụ', 'Điện', 'Phí chung', 'Phát sinh', 'Bốc xếp', 'Hư hỏng', 'Bồi thường', 'Hoàn trừ', 'Điều chỉnh', 'Tổng', 'Đã thu', 'Còn nợ', 'Hạn trả', 'Trạng thái'],
    rows.map((r) => {
      const it = invoiceListItem(ctx, r, d);
      const by: Record<string, number> = {};
      for (const l of ctx.db.all<Row>('SELECT kind, amount FROM invoice_lines WHERE invoice_id = ?', r.id)) by[l.kind] = (by[l.kind] ?? 0) + l.amount;
      return [it.code, it.period, it.warehouseName, it.slotName, it.customerName, it.customerPhone, ...kinds.map((k) => by[k] ?? 0), it.total - r.subtotal, it.total, it.paid, it.balance, it.dueDate, r.voided ? 'Đã hủy' : it.status];
    }),
  );
}

export function contractsCsv(ctx: AppContext, actor: Actor): string {
  requirePerm(actor, 'report.view');
  const d = today(ctx);
  const rows = ctx.db.all<Row>(`${CONTRACT_SELECT} ORDER BY c.status, b.sort, r.sort, r.name COLLATE NOCASE`);
  return toCsv(
    ['Số hợp đồng', 'Trạng thái', 'Kho', 'Ô kho', 'Chủ hàng', 'Điện thoại', 'Lượng thuê', 'Đơn vị', 'Bắt đầu', 'Hết hạn', 'Ngày trả mặt bằng', 'Tiền thuê / tháng', 'Cọc đang giữ', 'Còn nợ'],
    rows.map((r) => {
      const c = contractListItem(ctx, r, d);
      return [c.code, c.phase, c.warehouseName, c.slotName, c.customerName, c.customerPhone, c.qty, c.unit === 'pallet' ? 'pallet' : 'm²', c.startDate, c.endDate, c.moveOutDate ?? c.plannedMoveOut ?? '', c.rent, c.depositHeld, c.debt];
    }),
  );
}

export function movementsCsv(ctx: AppContext, actor: Actor, q: z.infer<typeof MovementQuery>): string {
  requirePerm(actor, 'report.view');
  const list = listMovements(ctx, actor, { ...q, limit: 2000 });
  const ST: Record<string, string> = { pending: 'Chờ giao', done: 'Đã thực hiện', void: 'Đã hủy' };
  return toCsv(
    ['Số phiếu', 'Loại', 'Trạng thái', 'Ngày', 'Hợp đồng', 'Chủ hàng', 'Kho', 'Ô kho', 'Số kiện', 'Số pallet', 'Khối lượng kg', 'Lô / tham chiếu', 'Mô tả', 'Người giao / yêu cầu', 'Người nhận', 'Xe', 'Phí bốc xếp', 'Lý do hủy'],
    list.map((m) => [m.code, m.kind === 'in' ? 'Nhập' : 'Xuất', ST[m.status], m.date, m.contractCode, m.customerName, m.warehouseName, m.slotName, m.packages, m.pallets, m.weightKg, m.lot, m.description, m.requestedBy, m.handedTo, m.vehicle, m.handlingTotal, m.voidReason]),
  );
}
