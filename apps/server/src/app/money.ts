// SPDX-License-Identifier: GPL-3.0-or-later
// Tiền: thu theo hóa đơn (thu từng phần — BR-12), thu / bù cọc, hoàn tiền, THANH LÝ hợp đồng (chốt chỉ số
// cuối, hóa đơn thanh lý, cấn trừ cọc, hoàn phần dư, ghi nợ có quyền — BR-18), ca thu tiền & đối soát (BR-19).
import type { z } from 'zod';
import { roleCan, type DepositInput, type PaymentInput, type RefundInput, type SettlementDto, type ShiftCloseInput, type ShiftDto, type ShiftOpenInput, type TerminateInput } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { getBilling, markKey, Rollback, seenKey } from './common.ts';
import { depositHeld, openShiftOf, paidOfInvoice, record, totalsOf } from './ledger.ts';
import { buildFinal, getInvoice, insertInvoice, loadContract } from './invoices.ts';
import { addReading } from './meters.ts';
import { getContract } from './contracts.ts';
import { goodsBalance } from './movements.ts';
import type { InvoiceDto, ContractDto } from '@warehouse/shared';

function loadInvoice(ctx: AppContext, id: string): Row {
  const inv = ctx.db.get<Row>('SELECT * FROM invoices WHERE id = ?', id);
  if (!inv) throw notFound('Hóa đơn');
  return inv;
}

/** Thu tiền một hóa đơn, cho phép thu từng phần, không vượt số còn nợ (BR-12). */
export function payInvoice(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof PaymentInput>): InvoiceDto {
  requirePerm(actor, 'payment.collect');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM payments WHERE client_key = ?', i.clientKey)) return;
    const inv = loadInvoice(ctx, id);
    if (inv.voided) throw conflict('INVOICE_VOID', 'Hóa đơn đã hủy');
    const t = totalsOf(ctx, inv);
    if (t.balance <= 0) throw conflict('INVOICE_PAID', 'Hóa đơn đã thu đủ');
    if (i.amount > t.balance) throw badRequest(`Số thu vượt số còn nợ (${t.balance.toLocaleString('vi-VN')}đ)`);
    record(ctx, actor, { clientKey: i.clientKey, contractId: inv.contract_id, invoiceId: id, kind: 'payment', method: i.method, amount: i.amount, note: i.note });
  });
  ctx.notify('invoices', 'contracts', 'slots', 'shifts');
  return getInvoice(ctx, id);
}

/** Hoàn tiền một hóa đơn (thu nhầm, thu thừa): cần quyền hoàn, không vượt số đã thu. */
export function refundInvoice(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof RefundInput>): InvoiceDto {
  requirePerm(actor, 'payment.refund');
  ctx.db.tx(() => {
    if (ctx.db.get('SELECT 1 FROM payments WHERE client_key = ?', i.clientKey)) return;
    const inv = loadInvoice(ctx, id);
    if (i.amount > paidOfInvoice(ctx, id)) throw badRequest('Số hoàn vượt số đã thu');
    record(ctx, actor, { clientKey: i.clientKey, contractId: inv.contract_id, invoiceId: id, kind: 'refund', method: i.method, amount: i.amount, note: i.reason });
  });
  ctx.notify('invoices', 'contracts', 'shifts');
  return getInvoice(ctx, id);
}

/** Thu cọc / bù cọc (sau khi cọc bị cấn trừ hoặc thu thiếu lúc ký). */
export function addDeposit(ctx: AppContext, actor: Actor, contractId: string, i: z.infer<typeof DepositInput>): ContractDto {
  requirePerm(actor, 'payment.collect');
  ctx.db.tx(() => {
    const c = loadContract(ctx, contractId);
    if (c.status !== 'active') throw conflict('CONTRACT_CLOSED', 'Hợp đồng không còn hiệu lực');
    record(ctx, actor, { clientKey: i.clientKey, contractId, invoiceId: null, kind: 'deposit_in', method: i.method, amount: i.amount, note: i.note || 'Thu cọc' });
  });
  ctx.notify('contracts', 'shifts');
  return getContract(ctx, contractId);
}

// ---------- thanh lý (BR-18)
interface Open {
  id: string;
  balance: number;
}

function openInvoices(ctx: AppContext, contractId: string): Open[] {
  return ctx.db
    .all<Row>('SELECT * FROM invoices WHERE contract_id = ? AND voided = 0 ORDER BY created_at', contractId)
    .map((inv) => ({ id: inv.id, balance: totalsOf(ctx, inv).balance }))
    .filter((x) => x.balance !== 0);
}

function settle(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof TerminateInput>, preview: boolean): SettlementDto {
  const c = loadContract(ctx, id);
  if (c.status !== 'active') throw conflict('CONTRACT_CLOSED', 'Hợp đồng không còn hiệu lực');
  if (i.date < c.start_date) throw badRequest('Ngày trả mặt bằng trước ngày bắt đầu hợp đồng');
  if (ctx.db.get("SELECT 1 FROM movements WHERE contract_id = ? AND status = 'pending'", id)) throw conflict('PENDING_MOVEMENT', 'Còn phiếu xuất chờ giao, xác nhận hoặc hủy trước khi thanh lý');
  const goodsLeft = goodsBalance(ctx, id);
  if (!preview) {
    if (c.metered && i.closeElectric == null) throw badRequest('Nhập chỉ số điện cuối');
    if (c.metered && getBilling(ctx).requirePhoto && !i.photoIds.length) throw badRequest('Cần chụp ảnh đồng hồ khi chốt chỉ số');
    // BR-30: hàng còn trong ô theo phiếu nhập / xuất thì phải ghi lý do (vd. chủ hàng chuyển sang hợp đồng khác).
    if ((goodsLeft.packages > 0 || goodsLeft.pallets > 0) && i.goodsReason.length < 2) throw conflict('GOODS_LEFT', `Ô còn ${goodsLeft.packages} kiện / ${goodsLeft.pallets} pallet theo phiếu nhập xuất, lập phiếu xuất hoặc ghi lý do`, { ...goodsLeft });
  }
  const k = i.clientKey;
  if (c.metered && i.closeElectric != null) addReading(ctx, actor, { slotId: c.slot_id, contractId: id, type: 'close', value: i.closeElectric, readOn: i.date, photoId: i.photoIds[0] ?? null, note: 'Chỉ số cuối khi thanh lý' });

  const previousDebt = openInvoices(ctx, id).reduce((n, x) => n + Math.max(0, x.balance), 0);
  const b = buildFinal(ctx, c, i.date, i.refundUnusedRent, i.damages);
  let finalInvoice: SettlementDto['finalInvoice'] = null;
  if (b.lines.length) {
    insertInvoice(ctx, actor, c, 'final', i.date.slice(0, 7), b, i.note);
    finalInvoice = { lines: b.lines, total: b.lines.reduce((n, l) => n + l.amount, 0) };
  }
  // 1) Hóa đơn âm (hoàn trừ tiền thuê trả trước, bồi thường) bù trừ vào hóa đơn còn nợ.
  let open = openInvoices(ctx, id);
  let seq = 0;
  for (const neg of open.filter((x) => x.balance < 0)) {
    for (const pos of open.filter((x) => x.balance > 0)) {
      const m = Math.min(-neg.balance, pos.balance);
      if (m <= 0) continue;
      record(ctx, actor, { clientKey: `${k}:o${seq}a`, contractId: id, invoiceId: neg.id, kind: 'refund', method: 'offset', amount: m, note: 'Bù trừ sang hóa đơn còn nợ' });
      record(ctx, actor, { clientKey: `${k}:o${seq++}b`, contractId: id, invoiceId: pos.id, kind: 'payment', method: 'offset', amount: m, note: 'Bù trừ từ tiền thuê trả trước' });
      neg.balance += m;
      pos.balance -= m;
    }
  }
  // 2) Cấn trừ cọc vào các hóa đơn còn nợ (cũ trước).
  const held = depositHeld(ctx, id);
  let left = held;
  let applied = 0;
  for (const pos of open.filter((x) => x.balance > 0)) {
    const m = Math.min(left, pos.balance);
    if (m <= 0) break;
    record(ctx, actor, { clientKey: `${k}:d${seq}a`, contractId: id, invoiceId: null, kind: 'deposit_out', method: 'deposit', amount: m, note: 'Cấn trừ cọc khi thanh lý' });
    record(ctx, actor, { clientKey: `${k}:d${seq++}b`, contractId: id, invoiceId: pos.id, kind: 'payment', method: 'deposit', amount: m, note: 'Cấn trừ từ cọc' });
    pos.balance -= m;
    left -= m;
    applied += m;
  }
  const owed = open.reduce((n, x) => n + Math.max(0, x.balance), 0);
  const credit = open.reduce((n, x) => n + Math.max(0, -x.balance), 0);
  // 3) Chủ hàng trả thêm (không vượt số còn nợ).
  const paidNow = i.payments.reduce((n, p) => n + p.amount, 0);
  if (!preview && paidNow > owed) throw badRequest('Số tiền chủ hàng trả vượt số còn phải trả');
  if (!preview) {
    const pays = i.payments.map((p) => ({ ...p }));
    for (const pos of open.filter((x) => x.balance > 0)) {
      for (const p of pays) {
        const m = Math.min(p.amount, pos.balance);
        if (m <= 0) continue;
        record(ctx, actor, { clientKey: `${k}:p${seq++}`, contractId: id, invoiceId: pos.id, kind: 'payment', method: p.method, amount: m, note: 'Thu khi thanh lý' });
        p.amount -= m;
        pos.balance -= m;
      }
    }
  }
  const debt = Math.max(0, owed - paidNow);
  const refund = left + credit;
  if (!preview) {
    if (debt > 0) {
      if (!i.allowDebt) throw badRequest(`Chủ hàng còn thiếu ${debt.toLocaleString('vi-VN')}đ`);
      if (!roleCan(actor.role, 'payment.debt')) throw forbidden('Bạn không có quyền cho thanh lý còn nợ');
      if (i.debtReason.length < 2) throw badRequest('Nhập lý do ghi nợ');
    }
    if (refund > 0) requirePerm(actor, 'payment.refund');
    // 4) Hoàn cọc còn lại và phần tiền thuê trả trước chưa bù trừ hết.
    record(ctx, actor, { clientKey: `${k}:rd`, contractId: id, invoiceId: null, kind: 'deposit_out', method: i.refundMethod, amount: left, note: 'Hoàn cọc khi thanh lý' });
    for (const neg of open.filter((x) => x.balance < 0)) {
      record(ctx, actor, { clientKey: `${k}:rc${seq++}`, contractId: id, invoiceId: neg.id, kind: 'refund', method: i.refundMethod, amount: -neg.balance, note: 'Hoàn tiền thuê trả trước' });
    }
  }
  open = [];
  ctx.db.run("UPDATE contracts SET status = 'ended', move_out_date = ?, planned_move_out = NULL, updated_at = ? WHERE id = ?", i.date, ctx.now(), id);
  ctx.db.run('UPDATE contacts SET to_date = ? WHERE contract_id = ? AND to_date IS NULL', i.date, id);
  ctx.db.run('UPDATE contract_slots SET to_date = ? WHERE contract_id = ? AND to_date IS NULL', i.date, id);
  const res: SettlementDto = { date: i.date, finalInvoice, previousDebt, depositHeld: held, depositApplied: applied, net: owed - refund, paidNow, refund, debt, goodsLeft };
  if (!preview) ctx.audit(actor, 'contract.terminate', 'contract', id, { ...res, finalInvoice: finalInvoice?.total ?? 0, debtReason: i.debtReason || undefined, goodsReason: i.goodsReason || undefined, damages: i.damages });
  return res;
}

/** Xem trước thanh lý: chạy đủ các bước trong transaction rồi hủy, số liệu khớp với khi xác nhận. */
export function previewTerminate(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof TerminateInput>): SettlementDto {
  requirePerm(actor, 'contract.terminate');
  try {
    ctx.db.tx(() => {
      throw new Rollback(settle(ctx, actor, id, { ...i, clientKey: `preview-${uuidv7()}` }, true));
    });
  } catch (e) {
    if (e instanceof Rollback) return e.value as SettlementDto;
    throw e;
  }
  throw new Error('unreachable');
}

export function terminate(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof TerminateInput>): { contract: ContractDto; settlement: SettlementDto | null } {
  requirePerm(actor, 'contract.terminate');
  if (i.payments.length) requirePerm(actor, 'payment.collect');
  let s: SettlementDto | null = null;
  ctx.db.tx(() => {
    if (seenKey(ctx, 'terminate', i.clientKey)) return;
    s = settle(ctx, actor, id, i, false);
    markKey(ctx, 'terminate', i.clientKey, id);
  });
  ctx.notify('contracts', 'slots', 'invoices', 'shifts');
  return { contract: getContract(ctx, id), settlement: s };
}

// ---------- ca thu tiền (BR-19)
function shiftDto(ctx: AppContext, s: Row): ShiftDto {
  const pays = ctx.db.all<Row>('SELECT kind, method, amount FROM payments WHERE shift_id = ?', s.id);
  const byMethod: Record<string, number> = {};
  let cashIn = 0;
  let cashOut = 0;
  for (const p of pays) {
    const out = p.kind === 'refund' || p.kind === 'deposit_out';
    byMethod[p.method] = (byMethod[p.method] ?? 0) + (out ? -p.amount : p.amount);
    if (p.method === 'cash') {
      if (out) cashOut += p.amount;
      else cashIn += p.amount;
    }
  }
  const expected = s.expected_cash ?? s.opening_cash + cashIn - cashOut;
  return {
    id: s.id,
    userId: s.user_id,
    userName: (ctx.db.get<Row>('SELECT full_name FROM users WHERE id = ?', s.user_id)?.full_name as string) ?? '',
    openedAt: s.opened_at,
    closedAt: s.closed_at,
    openingCash: s.opening_cash,
    cashIn,
    cashOut,
    expectedCash: expected,
    countedCash: s.counted_cash,
    diff: s.counted_cash == null ? null : s.counted_cash - expected,
    note: s.note,
    byMethod,
  };
}

export function currentShift(ctx: AppContext, actor: Actor): ShiftDto | null {
  const s = openShiftOf(ctx, actor.userId);
  return s ? shiftDto(ctx, s) : null;
}

export function openShift(ctx: AppContext, actor: Actor, i: z.infer<typeof ShiftOpenInput>): ShiftDto {
  requirePerm(actor, 'shift.manage');
  let id = '';
  ctx.db.tx(() => {
    const cur = openShiftOf(ctx, actor.userId);
    if (cur) {
      id = cur.id;
      return;
    }
    id = uuidv7();
    ctx.db.run('INSERT INTO shifts(id, user_id, opened_at, opening_cash) VALUES (?,?,?,?)', id, actor.userId, ctx.now(), i.openingCash);
    ctx.audit(actor, 'shift.open', 'shift', id, i);
  });
  ctx.notify('shifts');
  return shiftDto(ctx, ctx.db.get<Row>('SELECT * FROM shifts WHERE id = ?', id)!);
}

/** Đóng ca: tiền mặt đếm được so với đầu ca + thu − chi tiền mặt; lệch phải ghi lý do (BR-19). */
export function closeShift(ctx: AppContext, actor: Actor, i: z.infer<typeof ShiftCloseInput>): ShiftDto {
  requirePerm(actor, 'shift.manage');
  let id = '';
  ctx.db.tx(() => {
    const s = openShiftOf(ctx, actor.userId);
    if (!s) throw conflict('NO_SHIFT', 'Bạn chưa mở ca');
    id = s.id;
    const d = shiftDto(ctx, s);
    if (i.countedCash !== d.expectedCash && i.note.length < 2) throw badRequest('Tiền đếm lệch với sổ, nhập lý do chênh lệch');
    ctx.db.run('UPDATE shifts SET closed_at = ?, counted_cash = ?, expected_cash = ?, note = ? WHERE id = ?', ctx.now(), i.countedCash, d.expectedCash, i.note, id);
    ctx.audit(actor, 'shift.close', 'shift', id, { expected: d.expectedCash, counted: i.countedCash, note: i.note });
  });
  ctx.notify('shifts');
  return shiftDto(ctx, ctx.db.get<Row>('SELECT * FROM shifts WHERE id = ?', id)!);
}

export function listShifts(ctx: AppContext, actor: Actor): ShiftDto[] {
  const all = roleCan(actor.role, 'report.view');
  if (!all) requirePerm(actor, 'shift.manage');
  const rows = all
    ? ctx.db.all<Row>('SELECT * FROM shifts ORDER BY opened_at DESC LIMIT 100')
    : ctx.db.all<Row>('SELECT * FROM shifts WHERE user_id = ? ORDER BY opened_at DESC LIMIT 30', actor.userId);
  return rows.map((s) => shiftDto(ctx, s));
}
