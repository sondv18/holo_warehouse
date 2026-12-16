// SPDX-License-Identifier: GPL-3.0-or-later
// Sự cố kho: bảo trì ô, hàng hư hỏng, hàng thất lạc. Có thể tính chi phí cho chủ hàng (khoản phát sinh) hoặc
// bồi thường cho chủ hàng (khoản giảm trừ vào hóa đơn kế tiếp, cần quyền điều chỉnh — BR-28).
import type { z } from 'zod';
import type { TicketDto, TicketInput } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { TICKET_STATUSES, roleCan } from '@warehouse/shared';
import { today } from './common.ts';

const SELECT = `SELECT k.*, r.name AS slot_name, b.name AS warehouse_name, u.full_name AS user_name, c.code AS contract_code, t.full_name AS customer_name
  FROM tickets k JOIN slots r ON r.id = k.slot_id JOIN zones f ON f.id = r.zone_id JOIN warehouses b ON b.id = f.warehouse_id
  LEFT JOIN contracts c ON c.id = k.contract_id LEFT JOIN customers t ON t.id = c.customer_id LEFT JOIN users u ON u.id = k.created_by`;

const dto = (r: Row): TicketDto => ({
  id: r.id,
  slotId: r.slot_id,
  slotName: r.slot_name,
  warehouseName: r.warehouse_name,
  contractId: r.contract_id,
  contractCode: r.contract_code ?? '',
  customerName: r.customer_name ?? '',
  type: r.type,
  title: r.title,
  note: r.note,
  status: r.status,
  cost: r.cost,
  chargedContractId: r.charged_contract_id,
  compensation: r.compensation,
  createdAt: r.created_at,
  closedAt: r.closed_at,
  userName: r.user_name ?? '',
});

export function listTickets(ctx: AppContext, actor: Actor, status: string | undefined): TicketDto[] {
  requirePerm(actor, 'slot.view');
  // active = chưa xong (mới báo + đang xử lý); một trạng thái cụ thể; trống = tất cả
  const rows =
    status === 'active'
      ? ctx.db.all<Row>(`${SELECT} WHERE k.status IN ('open','doing') ORDER BY k.created_at DESC`)
      : status && (TICKET_STATUSES as readonly string[]).includes(status)
        ? ctx.db.all<Row>(`${SELECT} WHERE k.status = ? ORDER BY k.created_at DESC LIMIT 300`, status)
        : ctx.db.all<Row>(`${SELECT} ORDER BY k.created_at DESC LIMIT 300`);
  return rows.map(dto);
}

export function saveTicket(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof TicketInput>): TicketDto {
  requirePerm(actor, 'maintenance.update');
  const tid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (!ctx.db.get('SELECT 1 FROM slots WHERE id = ?', i.slotId)) throw badRequest('Ô kho không tồn tại');
    if ((i.type === 'damage' || i.type === 'loss') && !i.contractId) throw badRequest('Chọn hợp đồng của chủ hàng có hàng bị sự cố');
    let contract: Row | undefined;
    if (i.contractId) {
      contract = ctx.db.get<Row>('SELECT * FROM contracts WHERE id = ?', i.contractId);
      if (!contract) throw notFound('Hợp đồng');
    }
    const now = ctx.now();
    const closed = i.status === 'done' || i.status === 'cancelled' ? now : null;
    let charged: string | null = null;
    let compensated = 0;
    if (id) {
      const cur = ctx.db.get<Row>('SELECT * FROM tickets WHERE id = ?', id);
      if (!cur) throw notFound('Phiếu sự cố');
      charged = cur.charged_contract_id;
      compensated = cur.compensation;
      ctx.db.run('UPDATE tickets SET slot_id=?, contract_id=?, type=?, title=?, note=?, status=?, cost=?, updated_at=?, closed_at=? WHERE id=?', i.slotId, i.contractId, i.type, i.title, i.note, i.status, i.cost, now, cur.closed_at ?? closed, id);
    } else {
      ctx.db.run(
        'INSERT INTO tickets(id, slot_id, contract_id, type, title, note, status, cost, created_by, created_at, updated_at, closed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        tid, i.slotId, i.contractId, i.type, i.title, i.note, i.status, i.cost, actor.userId, now, now, closed,
      );
    }
    // Tính chi phí cho chủ hàng: khoản phát sinh của hợp đồng, vào hóa đơn kế tiếp (một lần).
    if (i.chargeCustomer && !charged && i.cost > 0) {
      if (!roleCan(actor.role, 'invoice.create')) throw forbidden('Bạn không có quyền ghi khoản phát sinh cho chủ hàng');
      const c = contract ?? ctx.db.get<Row>("SELECT id, status FROM contracts WHERE slot_id = ? AND status = 'active' AND start_date <= ? ORDER BY start_date DESC LIMIT 1", i.slotId, today(ctx));
      if (!c || c.status !== 'active') throw badRequest('Không có hợp đồng đang hiệu lực để tính phí');
      ctx.db.run(
        "INSERT INTO contract_charges(id, contract_id, client_key, kind, name, amount, note, ticket_id, created_by, created_at) VALUES (?,?,?,'damage',?,?,?,?,?,?)",
        uuidv7(), c.id, `ticket:${tid}`, `Sửa chữa: ${i.title}`, i.cost, 'Từ phiếu sự cố', tid, actor.userId, now,
      );
      ctx.db.run('UPDATE tickets SET charged_contract_id = ? WHERE id = ?', c.id, tid);
    }
    // Bồi thường cho chủ hàng (hư hỏng / thất lạc): khoản giảm trừ vào hóa đơn kế tiếp, chỉ ghi một lần (BR-28).
    if (i.compensation > 0 && !compensated) {
      if (!roleCan(actor.role, 'price.override')) throw forbidden('Bồi thường cho chủ hàng cần quyền điều chỉnh hóa đơn');
      if (!contract || contract.status !== 'active') throw conflict('CONTRACT_CLOSED', 'Hợp đồng không còn hiệu lực, bồi thường bằng hoàn tiền');
      if (i.type === 'maintenance') throw badRequest('Bồi thường chỉ cho sự cố hư hỏng / thất lạc hàng');
      ctx.db.run(
        "INSERT INTO contract_charges(id, contract_id, client_key, kind, name, amount, note, ticket_id, created_by, created_at) VALUES (?,?,?,'compensation',?,?,?,?,?,?)",
        uuidv7(), contract.id, `ticket-comp:${tid}`, `Bồi thường: ${i.title}`, -i.compensation, 'Từ phiếu sự cố', tid, actor.userId, now,
      );
      ctx.db.run('UPDATE tickets SET compensation = ? WHERE id = ?', i.compensation, tid);
    }
    ctx.audit(actor, id ? 'ticket.update' : 'ticket.create', 'ticket', tid, i);
  });
  ctx.notify('slots', 'contracts');
  return dto(ctx.db.get<Row>(`${SELECT} WHERE k.id = ?`, tid)!);
}
