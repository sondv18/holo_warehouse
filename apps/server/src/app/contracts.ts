// SPDX-License-Identifier: GPL-3.0-or-later
// Lõi HỢP ĐỒNG THUÊ KHO: lập hợp đồng (chủ hàng, người được ủy quyền, ô + lượng thuê m² / pallet, đơn giá, cọc,
// kỳ thanh toán, dịch vụ, biểu giá điện chốt, chỉ số đầu nếu có công tơ), gia hạn, đổi đơn giá theo hiệu lực,
// điều khoản, báo trả mặt bằng, chuyển vị trí, hủy trước khi bắt đầu. Thanh lý ở money.ts. Xem docs/02-dac-ta.md.
import type { z } from 'zod';
import {
  addDays,
  leaseRent,
  normalizeSearch,
  roundQty,
  type CancelContractInput,
  type ContactAddInput,
  type ContactLeaveInput,
  type ContractDto,
  type ContractInput,
  type ContractListItemDto,
  type ContractPhase,
  type ContractQuery,
  type MoveOutNoticeInput,
  type RenewInput,
  type RentChangeInput,
  type SlotUnit,
  type TermsInput,
  type TransferInput,
} from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { getBilling, markKey, newCode, seenKey, today, userName } from './common.ts';
import { activeContractsOfSlot, loadSlot, slotUsage } from './venue.ts';
import { upsertPerson } from './customers.ts';
import { addReading, readingDto } from './meters.ts';
import { insertInvoice, loadContract } from './invoices.ts';
import { debtOf, depositHeld, INV_SELECT, invoiceListItem, ledgerOf, record } from './ledger.ts';
import { goodsBalance, movementsOf } from './movements.ts';

export { loadContract };

/** Trạng thái hiển thị suy ra từ ngày. */
export function phaseOf(ctx: AppContext, c: Row, d = today(ctx)): ContractPhase {
  if (c.status === 'ended') return 'ended';
  if (c.status === 'cancelled') return 'cancelled';
  if (c.start_date > d) return 'upcoming';
  if (c.end_date < d) return 'overdue';
  if (c.end_date <= addDays(d, getBilling(ctx).expiringDays)) return 'expiring';
  return 'active';
}

/**
 * Ô nhận thêm `qty` từ ngày `from` (BR-01): tổng lượng của các hợp đồng hiệu lực còn chiếm chỗ (chưa báo trả
 * trước ngày đó) cộng `qty` không vượt sức chứa. Ô bảo trì / ngừng dùng không nhận (BR-03). Gọi trong transaction.
 */
export function assertCapacity(ctx: AppContext, slotId: string, qty: number, from: string, excludeId: string | null): Row {
  const slot = loadSlot(ctx, slotId);
  if (!slot.active) throw badRequest('Ô đã ngừng dùng');
  if (slot.maintenance) throw conflict('SLOT_MAINTENANCE', 'Ô đang bảo trì');
  const used = slotUsage(ctx, slotId, from, excludeId);
  const free = Math.round((slot.capacity - used) * 10) / 10;
  if (qty > free + 1e-9) throw conflict('OVER_CAPACITY', `Ô ${slot.name} chỉ còn trống ${Math.max(0, free)} ${slot.unit === 'm2' ? 'm²' : 'pallet'}`, { free: Math.max(0, free) });
  return slot;
}

function assertPhoto(ctx: AppContext, ids: string[]): void {
  if (getBilling(ctx).requirePhoto && !ids.length) throw badRequest('Cần chụp ảnh đồng hồ khi chốt chỉ số');
}

export function refreshSearch(ctx: AppContext, id: string): void {
  const c = loadContract(ctx, id);
  const slot = ctx.db.get<Row>('SELECT name FROM slots WHERE id = ?', c.slot_id)?.name ?? '';
  const cu = ctx.db.get<Row>('SELECT full_name, phone, id_no FROM customers WHERE id = ?', c.customer_id)!;
  const people = ctx.db.all<Row>('SELECT full_name, phone, id_no FROM contacts WHERE contract_id = ?', id).map((t) => `${t.full_name} ${t.phone} ${t.id_no}`);
  ctx.db.run('UPDATE contracts SET search_text = ? WHERE id = ?', normalizeSearch(`${c.code} ${slot} ${cu.full_name} ${cu.phone} ${cu.id_no} ${c.goods} ${people.join(' ')}`), id);
}

const services = (ctx: AppContext, list: { serviceId: string; qty: number }[]) =>
  list.map((s) => {
    const r = ctx.db.get<Row>('SELECT * FROM services WHERE id = ?', s.serviceId);
    if (!r) throw badRequest('Dịch vụ không tồn tại');
    return { r, qty: s.qty };
  });

function writeServices(ctx: AppContext, contractId: string, list: { serviceId: string; qty: number }[]): void {
  ctx.db.run('DELETE FROM contract_services WHERE contract_id = ?', contractId);
  for (const { r, qty } of services(ctx, list)) {
    ctx.db.run('INSERT INTO contract_services(id, contract_id, service_id, name, unit, price, charge_by, qty) VALUES (?,?,?,?,?,?,?,?)', uuidv7(), contractId, r.id, r.name, r.unit, r.price, r.charge_by, qty);
  }
}

function addRentStep(ctx: AppContext, actor: Actor, contractId: string, from: string, unitPrice: number, qty: number, reason: string): void {
  ctx.db.run('DELETE FROM contract_rents WHERE contract_id = ? AND effective_from = ?', contractId, from);
  ctx.db.run(
    'INSERT INTO contract_rents(id, contract_id, effective_from, unit_price, rent, reason, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    uuidv7(), contractId, from, unitPrice, leaseRent(qty, unitPrice), reason, actor.userId, ctx.now(),
  );
}

/** Đơn giá đang áp dụng tại ngày `d`. */
function unitPriceAt(ctx: AppContext, contractId: string, d: string): number {
  const steps = ctx.db.all<Row>('SELECT effective_from, unit_price FROM contract_rents WHERE contract_id = ? ORDER BY effective_from, created_at', contractId);
  return ([...steps].reverse().find((s) => s.effective_from <= d) ?? steps[0])?.unit_price ?? 0;
}

// ---------- lập hợp đồng
export function createContract(ctx: AppContext, actor: Actor, i: z.infer<typeof ContractInput>): ContractDto {
  requirePerm(actor, 'contract.create');
  if (i.depositPaid) requirePerm(actor, 'payment.collect');
  let id = '';
  ctx.db.tx(() => {
    const ex = ctx.db.get<Row>('SELECT id FROM contracts WHERE client_key = ?', i.clientKey);
    if (ex) {
      id = ex.id;
      return;
    }
    if (i.endDate <= i.startDate) throw badRequest('Ngày hết hạn phải sau ngày bắt đầu');
    const slot = loadSlot(ctx, i.slotId);
    const qty = roundQty(slot.unit as SlotUnit, i.qty);
    if (qty <= 0) throw badRequest('Nhập diện tích / số pallet thuê');
    assertCapacity(ctx, i.slotId, qty, i.startDate, null);
    if (i.metered) {
      if (i.openElectric == null) throw badRequest('Nhập chỉ số điện đầu');
      assertPhoto(ctx, i.openPhotoIds);
    }
    if (i.depositPaid && i.depositPaid.amount > i.deposit) throw badRequest('Số cọc thu vượt số cọc theo hợp đồng');
    const billing = getBilling(ctx);
    const now = ctx.now();
    id = uuidv7();
    const cid = upsertPerson(ctx, actor, i.customer);
    ctx.db.run(
      `INSERT INTO contracts(id, code, client_key, status, slot_id, customer_id, qty, goods, metered, start_date, end_date, deposit, cycle_months, due_days, tariff_json, note, created_by, created_at, updated_at)
       VALUES (?,?,?,'active',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, newCode(ctx, 'HT'), i.clientKey, i.slotId, cid, qty, i.goods, i.metered, i.startDate, i.endDate, i.deposit, i.cycleMonths, i.dueDays ?? billing.dueDays,
      JSON.stringify({ electric: billing.electric }), i.note, actor.userId, now, now,
    );
    addRentStep(ctx, actor, id, i.startDate, i.unitPrice, qty, 'Giá ký hợp đồng');
    writeServices(ctx, id, i.services);
    for (const p of i.contacts) ctx.db.run('INSERT INTO contacts(id, contract_id, full_name, phone, id_no, from_date, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), id, p.fullName, p.phone, p.idNo, i.startDate, now);
    ctx.db.run('INSERT INTO contract_slots(id, contract_id, slot_id, qty, from_date, reason, user_id) VALUES (?,?,?,?,?,?,?)', uuidv7(), id, i.slotId, qty, i.startDate, 'Nhận mặt bằng', actor.userId);
    if (i.metered && i.openElectric != null) addReading(ctx, actor, { slotId: i.slotId, contractId: id, type: 'open', value: i.openElectric, readOn: i.startDate, photoId: i.openPhotoIds[0] ?? null, note: 'Chỉ số đầu' });
    if (i.depositPaid) record(ctx, actor, { clientKey: `${i.clientKey}:dep`, contractId: id, invoiceId: null, kind: 'deposit_in', method: i.depositPaid.method, amount: i.depositPaid.amount, note: 'Thu cọc khi ký hợp đồng' });
    refreshSearch(ctx, id);
    ctx.audit(actor, 'contract.create', 'contract', id, { slotId: i.slotId, qty, unitPrice: i.unitPrice, deposit: i.deposit, start: i.startDate, end: i.endDate });
  });
  ctx.notify('contracts', 'slots');
  return getContract(ctx, id);
}

// ---------- đọc
export function getContract(ctx: AppContext, id: string): ContractDto {
  const c = loadContract(ctx, id);
  const slot = ctx.db.get<Row>('SELECT r.name, r.unit, f.name AS zone_name, b.name AS warehouse_name, b.id AS warehouse_id FROM slots r JOIN zones f ON f.id = r.zone_id JOIN warehouses b ON b.id = f.warehouse_id WHERE r.id = ?', c.slot_id)!;
  const customer = ctx.db.get<Row>('SELECT * FROM customers WHERE id = ?', c.customer_id)!;
  const steps = ctx.db.all<Row>('SELECT * FROM contract_rents WHERE contract_id = ? ORDER BY effective_from, created_at', id);
  const d = today(ctx);
  const cur = [...steps].reverse().find((s) => s.effective_from <= d) ?? steps[0]!;
  const debt = debtOf(ctx, id);
  return {
    id: c.id,
    code: c.code,
    status: c.status,
    phase: phaseOf(ctx, c, d),
    slotId: c.slot_id,
    slotName: slot.name,
    zoneName: slot.zone_name,
    unit: slot.unit,
    qty: c.qty,
    goods: c.goods,
    metered: !!c.metered,
    warehouseId: slot.warehouse_id,
    warehouseName: slot.warehouse_name,
    customerId: c.customer_id,
    customerName: customer.full_name,
    customerPhone: customer.phone,
    startDate: c.start_date,
    endDate: c.end_date,
    plannedMoveOut: c.planned_move_out,
    moveOutDate: c.move_out_date,
    rent: cur.rent,
    unitPrice: cur.unit_price,
    rentSteps: steps.map((s) => ({ from: s.effective_from, unitPrice: s.unit_price, rent: s.rent, reason: s.reason, createdAt: s.created_at })),
    deposit: c.deposit,
    depositHeld: depositHeld(ctx, id),
    cycleMonths: c.cycle_months,
    dueDays: c.due_days,
    rentPaidThrough: c.rent_paid_through,
    tariffs: JSON.parse(c.tariff_json),
    services: ctx.db
      .all<Row>('SELECT * FROM contract_services WHERE contract_id = ? ORDER BY rowid', id)
      .map((s) => ({ serviceId: s.service_id, name: s.name, unit: s.unit, price: s.price, chargeBy: s.charge_by, qty: s.qty })),
    contacts: ctx.db
      .all<Row>('SELECT * FROM contacts WHERE contract_id = ? ORDER BY created_at', id)
      .map((o) => ({ id: o.id, fullName: o.full_name, phone: o.phone, idNo: o.id_no, fromDate: o.from_date, toDate: o.to_date })),
    slotHistory: ctx.db
      .all<Row>('SELECT cs.*, r.name FROM contract_slots cs JOIN slots r ON r.id = cs.slot_id WHERE cs.contract_id = ? ORDER BY cs.from_date, cs.rowid', id)
      .map((h) => ({ slotName: h.name, qty: h.qty, fromDate: h.from_date, toDate: h.to_date, reason: h.reason })),
    readings: ctx.db
      .all<Row>('SELECT m.*, r.name AS slot_name, u.full_name AS user_name FROM meter_readings m JOIN slots r ON r.id = m.slot_id LEFT JOIN users u ON u.id = m.created_by WHERE m.contract_id = ? ORDER BY m.read_on DESC, m.created_at DESC', id)
      .map(readingDto),
    charges: ctx.db
      .all<Row>('SELECT * FROM contract_charges WHERE contract_id = ? ORDER BY created_at DESC', id)
      .map((ch) => ({ id: ch.id, kind: ch.kind, name: ch.name, amount: ch.amount, note: ch.note, invoiceId: ch.invoice_id, voided: !!ch.voided, createdAt: ch.created_at })),
    invoices: ctx.db.all<Row>(`${INV_SELECT} WHERE i.contract_id = ? ORDER BY i.created_at DESC`, id).map((r) => invoiceListItem(ctx, r, d)),
    ledger: ledgerOf(ctx, 'contract', id),
    movements: movementsOf(ctx, id),
    goodsBalance: goodsBalance(ctx, id),
    debt: debt.debt,
    note: c.note,
    cancelReason: c.cancel_reason,
    createdAt: c.created_at,
    createdByName: userName(ctx, c.created_by),
  };
}

export function contractListItem(ctx: AppContext, c: Row, d = today(ctx)): ContractListItemDto {
  const steps = ctx.db.all<Row>('SELECT effective_from, rent FROM contract_rents WHERE contract_id = ? ORDER BY effective_from, created_at', c.id);
  const cur = [...steps].reverse().find((s) => s.effective_from <= d) ?? steps[0];
  return {
    id: c.id,
    code: c.code,
    status: c.status,
    phase: phaseOf(ctx, c, d),
    slotName: c.slot_name,
    warehouseName: c.warehouse_name,
    customerName: c.customer_name,
    customerPhone: c.customer_phone,
    unit: c.slot_unit,
    qty: c.qty,
    startDate: c.start_date,
    endDate: c.end_date,
    plannedMoveOut: c.planned_move_out,
    moveOutDate: c.move_out_date,
    rent: cur?.rent ?? 0,
    depositHeld: depositHeld(ctx, c.id),
    debt: debtOf(ctx, c.id).debt,
  };
}

export const CONTRACT_SELECT = `SELECT c.*, r.name AS slot_name, r.unit AS slot_unit, b.name AS warehouse_name, b.id AS warehouse_id, t.full_name AS customer_name, t.phone AS customer_phone
  FROM contracts c JOIN slots r ON r.id = c.slot_id JOIN zones f ON f.id = r.zone_id JOIN warehouses b ON b.id = f.warehouse_id JOIN customers t ON t.id = c.customer_id`;

export function listContracts(ctx: AppContext, actor: Actor, q: z.infer<typeof ContractQuery>): ContractListItemDto[] {
  requirePerm(actor, 'slot.view');
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.q) {
    where.push('c.search_text LIKE ?');
    args.push(`%${normalizeSearch(q.q)}%`);
  }
  if (q.warehouseId) {
    where.push('b.id = ?');
    args.push(q.warehouseId);
  }
  if (q.status === 'ended' || q.status === 'cancelled') where.push(`c.status = '${q.status}'`);
  else if (q.status) where.push("c.status = 'active'");
  const rows = ctx.db.all<Row>(`${CONTRACT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY c.status, b.sort, f.sort, r.sort, r.name COLLATE NOCASE, c.start_date DESC LIMIT ?`, ...args, q.limit);
  const d = today(ctx);
  let list = rows.map((r) => contractListItem(ctx, r, d));
  if (q.status === 'upcoming') list = list.filter((c) => c.phase === 'upcoming');
  else if (q.status === 'expiring') list = list.filter((c) => c.phase === 'expiring' || c.phase === 'overdue');
  else if (q.status === 'debt') list = list.filter((c) => c.debt > 0);
  return list;
}

function loadActive(ctx: AppContext, id: string): Row {
  const c = loadContract(ctx, id);
  if (c.status !== 'active') throw conflict('CONTRACT_CLOSED', 'Hợp đồng không còn hiệu lực');
  return c;
}

// ---------- gia hạn (BR-16)
export function renew(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof RenewInput>): ContractDto {
  requirePerm(actor, 'contract.edit');
  ctx.db.tx(() => {
    const c = loadActive(ctx, id);
    if (i.endDate <= c.end_date) throw badRequest('Ngày hết hạn mới phải sau ngày hết hạn cũ');
    ctx.db.run('UPDATE contracts SET end_date = ?, updated_at = ? WHERE id = ?', i.endDate, ctx.now(), id);
    ctx.audit(actor, 'contract.renew', 'contract', id, { from: c.end_date, to: i.endDate, reason: i.reason });
  });
  ctx.notify('contracts', 'slots');
  return getContract(ctx, id);
}

// ---------- đổi đơn giá theo hiệu lực (BR-15)
export function changeRent(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof RentChangeInput>): ContractDto {
  requirePerm(actor, 'contract.edit');
  ctx.db.tx(() => {
    const c = loadActive(ctx, id);
    if (i.effectiveFrom <= c.start_date) throw badRequest('Ngày hiệu lực phải sau ngày bắt đầu hợp đồng');
    if (c.rent_paid_through && i.effectiveFrom <= c.rent_paid_through) throw conflict('RENT_BILLED', `Tiền thuê đã lập hóa đơn tới ${c.rent_paid_through}, giá mới chỉ áp từ ngày sau đó`);
    addRentStep(ctx, actor, id, i.effectiveFrom, i.unitPrice, c.qty, i.reason);
    ctx.audit(actor, 'contract.rent', 'contract', id, i);
  });
  ctx.notify('contracts', 'slots');
  return getContract(ctx, id);
}

// ---------- điều khoản: kỳ thanh toán, hạn trả, dịch vụ, hàng gửi, áp biểu giá mới (BR-20)
export function setTerms(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof TermsInput>): ContractDto {
  requirePerm(actor, 'contract.edit');
  ctx.db.tx(() => {
    const c = loadActive(ctx, id);
    const before = { cycle: c.cycle_months, dueDays: c.due_days, goods: c.goods, services: ctx.db.all<Row>('SELECT name, price, qty FROM contract_services WHERE contract_id = ?', id), tariffs: JSON.parse(c.tariff_json) };
    const b = getBilling(ctx);
    ctx.db.run('UPDATE contracts SET cycle_months = ?, due_days = ?, goods = ?, tariff_json = ?, updated_at = ? WHERE id = ?', i.cycleMonths, i.dueDays, i.goods, i.applyCurrentTariffs ? JSON.stringify({ electric: b.electric }) : c.tariff_json, ctx.now(), id);
    // Dịch vụ giữ nguyên giá đã chốt nếu vẫn chọn; dịch vụ mới lấy giá hiện hành.
    const keep = new Map(ctx.db.all<Row>('SELECT * FROM contract_services WHERE contract_id = ?', id).map((s) => [s.service_id, s]));
    writeServices(ctx, id, i.services);
    for (const s of i.services) {
      const old = keep.get(s.serviceId);
      if (old && !i.applyCurrentTariffs) ctx.db.run('UPDATE contract_services SET price = ?, name = ?, unit = ? WHERE contract_id = ? AND service_id = ?', old.price, old.name, old.unit, id, s.serviceId);
    }
    refreshSearch(ctx, id);
    ctx.audit(actor, 'contract.terms', 'contract', id, { before, after: { cycle: i.cycleMonths, dueDays: i.dueDays, goods: i.goods, services: i.services, applyCurrentTariffs: i.applyCurrentTariffs }, reason: i.reason });
  });
  ctx.notify('contracts');
  return getContract(ctx, id);
}

// ---------- báo trả mặt bằng
export function moveOutNotice(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof MoveOutNoticeInput>): ContractDto {
  requirePerm(actor, 'contract.edit');
  ctx.db.tx(() => {
    const c = loadActive(ctx, id);
    if (i.date && i.date < c.start_date) throw badRequest('Ngày trả mặt bằng trước ngày bắt đầu');
    // Rút lại / dời ngày báo trả: phần chỗ đã nhường cho hợp đồng ký sau không được vượt sức chứa (BR-01).
    const slot = loadSlot(ctx, c.slot_id);
    for (const o of activeContractsOfSlot(ctx, c.slot_id)) {
      if (o.id === id || o.start_date <= c.start_date) continue;
      if (i.date && i.date < o.start_date) continue;
      const used = slotUsage(ctx, c.slot_id, o.start_date, id);
      if (used + c.qty > slot.capacity + 1e-9) throw conflict('OVER_CAPACITY', `Ô đã nhường chỗ cho hợp đồng ${o.code} từ ${o.start_date}`, { code: o.code });
    }
    ctx.db.run('UPDATE contracts SET planned_move_out = ?, updated_at = ? WHERE id = ?', i.date, ctx.now(), id);
    ctx.audit(actor, 'contract.notice', 'contract', id, { from: c.planned_move_out, to: i.date, reason: i.reason });
  });
  ctx.notify('contracts', 'slots');
  return getContract(ctx, id);
}

// ---------- người được ủy quyền giao / nhận hàng
export function addContact(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof ContactAddInput>): ContractDto {
  requirePerm(actor, 'customer.manage');
  ctx.db.tx(() => {
    loadActive(ctx, id);
    if (ctx.db.get('SELECT 1 FROM contacts WHERE contract_id = ? AND full_name = ? AND phone = ? AND to_date IS NULL', id, i.contact.fullName, i.contact.phone)) throw conflict('CONTACT_EXISTS', 'Người này đã có trong danh sách ủy quyền');
    ctx.db.run('INSERT INTO contacts(id, contract_id, full_name, phone, id_no, from_date, created_at) VALUES (?,?,?,?,?,?,?)', uuidv7(), id, i.contact.fullName, i.contact.phone, i.contact.idNo, i.fromDate, ctx.now());
    refreshSearch(ctx, id);
    ctx.audit(actor, 'contact.add', 'contract', id, { name: i.contact.fullName, from: i.fromDate });
  });
  ctx.notify('contracts');
  return getContract(ctx, id);
}

export function leaveContact(ctx: AppContext, actor: Actor, contactId: string, i: z.infer<typeof ContactLeaveInput>): ContractDto {
  requirePerm(actor, 'customer.manage');
  let cid = '';
  ctx.db.tx(() => {
    const o = ctx.db.get<Row>('SELECT * FROM contacts WHERE id = ?', contactId);
    if (!o) throw notFound('Người được ủy quyền');
    cid = o.contract_id;
    loadActive(ctx, cid);
    if (o.to_date) return;
    if (i.toDate < o.from_date) throw badRequest('Ngày thôi ủy quyền trước ngày bắt đầu');
    ctx.db.run('UPDATE contacts SET to_date = ? WHERE id = ?', i.toDate, contactId);
    ctx.audit(actor, 'contact.leave', 'contract', cid, { contactId, to: i.toDate, reason: i.reason });
  });
  ctx.notify('contracts');
  return getContract(ctx, cid);
}

// ---------- chuyển vị trí (BR-17)
export function transfer(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof TransferInput>): ContractDto {
  requirePerm(actor, 'contract.edit');
  ctx.db.tx(() => {
    if (seenKey(ctx, 'transfer', i.clientKey)) return;
    const c = loadActive(ctx, id);
    if (i.slotId === c.slot_id) throw badRequest('Chọn ô khác ô đang thuê');
    if (i.date < c.start_date) throw badRequest('Ngày chuyển trước ngày bắt đầu hợp đồng');
    const oldSlot = loadSlot(ctx, c.slot_id);
    const newSlot = loadSlot(ctx, i.slotId);
    if (newSlot.unit !== oldSlot.unit && i.qty == null) throw badRequest('Ô mới khác đơn vị, nhập lượng thuê mới');
    if (newSlot.unit !== oldSlot.unit && i.newUnitPrice == null) throw badRequest('Ô mới khác đơn vị, nhập đơn giá mới');
    const qty = roundQty(newSlot.unit as SlotUnit, i.qty ?? c.qty);
    if (qty <= 0) throw badRequest('Nhập diện tích / số pallet thuê');
    assertCapacity(ctx, i.slotId, qty, i.date, id);
    if (c.metered) {
      if (i.closeElectric == null || i.openElectric == null) throw badRequest('Nhập chỉ số điện ô cũ và ô mới');
      assertPhoto(ctx, i.photoIds);
      addReading(ctx, actor, { slotId: c.slot_id, contractId: id, type: 'close', value: i.closeElectric, readOn: i.date, photoId: i.photoIds[0] ?? null, note: 'Chốt khi chuyển vị trí' });
      addReading(ctx, actor, { slotId: i.slotId, contractId: id, type: 'open', value: i.openElectric, readOn: i.date, photoId: i.photoIds[1] ?? i.photoIds[0] ?? null, note: 'Chỉ số đầu khi chuyển đến' });
    }
    const priceChanged = i.newUnitPrice != null || qty !== c.qty;
    if (priceChanged) {
      if (c.rent_paid_through && i.date <= c.rent_paid_through) throw conflict('RENT_BILLED', `Tiền thuê đã lập hóa đơn tới ${c.rent_paid_through}; đổi giá / lượng thuê sau ngày đó hoặc điều chỉnh hóa đơn`);
      addRentStep(ctx, actor, id, i.date, i.newUnitPrice ?? unitPriceAt(ctx, id, i.date), qty, `Chuyển vị trí: ${i.reason}`);
    }
    ctx.db.run('UPDATE contract_slots SET to_date = ? WHERE contract_id = ? AND to_date IS NULL', i.date, id);
    ctx.db.run('INSERT INTO contract_slots(id, contract_id, slot_id, qty, from_date, reason, user_id) VALUES (?,?,?,?,?,?,?)', uuidv7(), id, i.slotId, qty, i.date, i.reason, actor.userId);
    ctx.db.run('UPDATE contracts SET slot_id = ?, qty = ?, planned_move_out = NULL, updated_at = ? WHERE id = ?', i.slotId, qty, ctx.now(), id);
    refreshSearch(ctx, id);
    markKey(ctx, 'transfer', i.clientKey, id);
    ctx.audit(actor, 'contract.transfer', 'contract', id, { from: c.slot_id, to: i.slotId, qty, date: i.date, newUnitPrice: i.newUnitPrice, reason: i.reason });
  });
  ctx.notify('contracts', 'slots');
  return getContract(ctx, id);
}

// ---------- hủy hợp đồng chưa bắt đầu (BR-22)
export function cancelContract(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof CancelContractInput>): ContractDto {
  requirePerm(actor, 'contract.terminate');
  if (i.refundAmount > 0) requirePerm(actor, 'payment.refund');
  ctx.db.tx(() => {
    const c = loadActive(ctx, id);
    if (ctx.db.get('SELECT 1 FROM invoices WHERE contract_id = ? AND voided = 0', id)) throw conflict('HAS_INVOICES', 'Hợp đồng đã có hóa đơn, dùng thanh lý');
    if (ctx.db.get("SELECT 1 FROM movements WHERE contract_id = ? AND status <> 'void'", id)) throw conflict('HAS_MOVEMENTS', 'Hợp đồng đã có phiếu nhập / xuất hàng, dùng thanh lý');
    const held = depositHeld(ctx, id);
    if (i.refundAmount > held) throw badRequest('Số hoàn vượt số cọc đang giữ');
    const key = `cancel:${id}`;
    record(ctx, actor, { clientKey: `${key}:refund`, contractId: id, invoiceId: null, kind: 'deposit_out', method: i.refundMethod, amount: i.refundAmount, note: `Hoàn cọc khi hủy: ${i.reason}` });
    const kept = held - i.refundAmount;
    if (kept > 0) {
      const inv = insertInvoice(ctx, actor, c, 'forfeit', today(ctx).slice(0, 7), {
        lines: [{ kind: 'charge', name: 'Phí hủy hợp đồng (giữ cọc)', detail: i.reason, qty: 1, unitPrice: kept, amount: kept }],
        rentFrom: null,
        rentTo: null,
        paidThrough: c.rent_paid_through,
        readingIds: [],
        chargeIds: [],
        warnings: [],
      });
      record(ctx, actor, { clientKey: `${key}:keep`, contractId: id, invoiceId: null, kind: 'deposit_out', method: 'deposit', amount: kept, note: 'Cấn trừ cọc vào phí hủy' });
      record(ctx, actor, { clientKey: `${key}:apply`, contractId: id, invoiceId: inv, kind: 'payment', method: 'deposit', amount: kept, note: 'Cấn trừ từ cọc' });
    }
    ctx.db.run("UPDATE contracts SET status = 'cancelled', cancel_reason = ?, updated_at = ? WHERE id = ?", i.reason, ctx.now(), id);
    ctx.db.run('UPDATE contacts SET to_date = from_date WHERE contract_id = ? AND to_date IS NULL', id);
    ctx.db.run('UPDATE contract_slots SET to_date = from_date WHERE contract_id = ? AND to_date IS NULL', id);
    ctx.audit(actor, 'contract.cancel', 'contract', id, { reason: i.reason, refund: i.refundAmount, kept });
  });
  ctx.notify('contracts', 'slots', 'invoices', 'shifts');
  return getContract(ctx, id);
}
