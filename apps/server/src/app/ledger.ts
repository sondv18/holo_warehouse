// SPDX-License-Identifier: GPL-3.0-or-later
// Sổ tiền và số dư: ghi khoản thu / chi (chống ghi trùng bằng clientKey — BR-14), tổng hóa đơn
// (dòng + điều chỉnh), đã thu, còn nợ, cọc đang giữ. Lớp thấp, không gọi module nghiệp vụ khác.
import type { InvoiceListItemDto, InvoiceStatus, LedgerDto, LedgerMethod } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { uuidv7 } from '../core/ids.ts';
import { newCode, today } from './common.ts';

export type LedgerKind = 'deposit_in' | 'deposit_out' | 'payment' | 'refund';
const REAL = new Set(['cash', 'transfer', 'card']);

const openShiftOf = (ctx: AppContext, userId: string) => ctx.db.get<Row>('SELECT * FROM shifts WHERE user_id = ? AND closed_at IS NULL', userId);
export { openShiftOf };

/** Ghi một dòng sổ tiền (trong transaction gọi ngoài). Trùng clientKey thì bỏ qua, trả false. */
export function record(
  ctx: AppContext,
  actor: Actor,
  p: { clientKey: string; contractId: string; invoiceId: string | null; kind: LedgerKind; method: LedgerMethod; amount: number; note: string },
): boolean {
  if (p.amount <= 0) return false;
  if (ctx.db.get('SELECT 1 FROM payments WHERE client_key = ?', p.clientKey)) return false;
  const out = p.kind === 'deposit_out' || p.kind === 'refund';
  ctx.db.run(
    'INSERT INTO payments(id, code, client_key, contract_id, invoice_id, kind, method, amount, note, shift_id, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
    uuidv7(),
    newCode(ctx, out ? 'PC' : 'PT'),
    p.clientKey,
    p.contractId,
    p.invoiceId,
    p.kind,
    p.method,
    p.amount,
    p.note,
    REAL.has(p.method) ? (openShiftOf(ctx, actor.userId)?.id ?? null) : null,
    actor.userId,
    ctx.now(),
  );
  ctx.audit(actor, `money.${p.kind}`, 'contract', p.contractId, { invoiceId: p.invoiceId, method: p.method, amount: p.amount, note: p.note });
  return true;
}

export function adjustmentsOf(ctx: AppContext, invoiceId: string): number {
  return (ctx.db.get<Row>('SELECT COALESCE(SUM(amount),0) AS n FROM invoice_adjustments WHERE invoice_id = ?', invoiceId)!.n as number) ?? 0;
}

/** Đã thu ròng của hóa đơn (thu − hoàn). */
export function paidOfInvoice(ctx: AppContext, invoiceId: string): number {
  return (ctx.db.get<Row>("SELECT COALESCE(SUM(CASE WHEN kind = 'refund' THEN -amount ELSE amount END),0) AS n FROM payments WHERE invoice_id = ?", invoiceId)!.n as number) ?? 0;
}

export function depositHeld(ctx: AppContext, contractId: string): number {
  return (
    (ctx.db.get<Row>(
      "SELECT COALESCE(SUM(CASE WHEN kind = 'deposit_in' THEN amount WHEN kind = 'deposit_out' THEN -amount ELSE 0 END),0) AS n FROM payments WHERE contract_id = ?",
      contractId,
    )!.n as number) ?? 0
  );
}

export interface Totals {
  total: number;
  paid: number;
  balance: number;
  status: InvoiceStatus;
  overdue: boolean;
}

export function totalsOf(ctx: AppContext, inv: Row, day = today(ctx)): Totals {
  const total = inv.subtotal + adjustmentsOf(ctx, inv.id);
  const paid = paidOfInvoice(ctx, inv.id);
  const balance = total - paid;
  const status: InvoiceStatus = inv.voided ? 'void' : balance <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
  return { total, paid, balance: inv.voided ? 0 : balance, status, overdue: !inv.voided && balance > 0 && inv.due_date < day };
}

/** Tổng còn nợ của hợp đồng (các hóa đơn còn hiệu lực). */
export function debtOf(ctx: AppContext, contractId: string): { debt: number; overdue: number } {
  const d = today(ctx);
  let debt = 0;
  let overdue = 0;
  for (const inv of ctx.db.all<Row>('SELECT * FROM invoices WHERE contract_id = ? AND voided = 0', contractId)) {
    const t = totalsOf(ctx, inv, d);
    if (t.balance > 0) {
      debt += t.balance;
      if (t.overdue) overdue += t.balance;
    }
  }
  return { debt, overdue };
}

const INV_SELECT = `SELECT i.*, c.code AS contract_code, r.name AS slot_name, b.name AS warehouse_name, t.full_name AS customer_name, t.phone AS customer_phone
  FROM invoices i JOIN contracts c ON c.id = i.contract_id JOIN slots r ON r.id = c.slot_id JOIN zones f ON f.id = r.zone_id
  JOIN warehouses b ON b.id = f.warehouse_id JOIN customers t ON t.id = c.customer_id`;
export { INV_SELECT };

export function invoiceListItem(ctx: AppContext, i: Row, day = today(ctx)): InvoiceListItemDto {
  const t = totalsOf(ctx, i, day);
  return {
    id: i.id,
    code: i.code,
    kind: i.kind,
    period: i.period,
    contractId: i.contract_id,
    contractCode: i.contract_code,
    slotName: i.slot_name,
    warehouseName: i.warehouse_name,
    customerName: i.customer_name,
    customerPhone: i.customer_phone,
    issuedOn: i.issued_on,
    dueDate: i.due_date,
    total: t.total,
    paid: t.paid,
    balance: t.balance,
    status: t.status,
    overdue: t.overdue,
  };
}

export function ledgerOf(ctx: AppContext, where: 'contract' | 'invoice', id: string): LedgerDto[] {
  return ctx.db
    .all<Row>(
      `SELECT p.*, u.full_name AS user_name, i.code AS invoice_code FROM payments p LEFT JOIN users u ON u.id = p.created_by LEFT JOIN invoices i ON i.id = p.invoice_id
       WHERE ${where === 'contract' ? 'p.contract_id' : 'p.invoice_id'} = ? ORDER BY p.created_at, p.code`,
      id,
    )
    .map((p) => ({
      id: p.id,
      code: p.code,
      invoiceId: p.invoice_id,
      invoiceCode: p.invoice_code ?? '',
      kind: p.kind,
      method: p.method,
      amount: p.amount,
      note: p.note,
      createdAt: p.created_at,
      userName: p.user_name ?? '',
    }));
}
