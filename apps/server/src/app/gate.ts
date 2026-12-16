// SPDX-License-Identifier: GPL-3.0-or-later
// Sổ ra vào kho (BR-26): ghi người, giấy tờ, xe, mục đích, hợp đồng liên quan, giờ vào / ra (ms UTC theo đồng hồ
// máy chủ). Không ghi ra hai lần; danh sách người / xe đang ở trong kho.
import type { z } from 'zod';
import { dayTimeToMs, addDays, normalizeSearch, type GateInInput, type GateLogDto, type GateQuery } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { tz } from './common.ts';

const SELECT = `SELECT g.*, b.name AS warehouse_name, c.code AS contract_code, t.full_name AS customer_name, u.full_name AS user_name
  FROM gate_logs g JOIN warehouses b ON b.id = g.warehouse_id LEFT JOIN contracts c ON c.id = g.contract_id LEFT JOIN customers t ON t.id = c.customer_id
  LEFT JOIN users u ON u.id = g.created_by`;

const dto = (r: Row): GateLogDto => ({
  id: r.id,
  warehouseId: r.warehouse_id,
  warehouseName: r.warehouse_name,
  contractId: r.contract_id,
  contractCode: r.contract_code ?? '',
  customerName: r.customer_name ?? '',
  person: r.person,
  idNo: r.id_no,
  vehicle: r.vehicle,
  purpose: r.purpose,
  note: r.note,
  inAt: r.in_at,
  outAt: r.out_at,
  userName: r.user_name ?? '',
});

export function listGate(ctx: AppContext, actor: Actor, q: z.infer<typeof GateQuery>): GateLogDto[] {
  requirePerm(actor, 'gate.manage');
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.open === '1') where.push('g.out_at IS NULL');
  if (q.date) {
    where.push('g.in_at >= ? AND g.in_at < ?');
    args.push(dayTimeToMs(q.date, '00:00', tz(ctx)), dayTimeToMs(addDays(q.date, 1), '00:00', tz(ctx)));
  }
  if (q.warehouseId) {
    where.push('g.warehouse_id = ?');
    args.push(q.warehouseId);
  }
  if (q.q) {
    where.push('g.search_text LIKE ?');
    args.push(`%${normalizeSearch(q.q)}%`);
  }
  return ctx.db.all<Row>(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY g.in_at DESC LIMIT ?`, ...args, q.limit).map(dto);
}

export function gateIn(ctx: AppContext, actor: Actor, i: z.infer<typeof GateInInput>): GateLogDto {
  requirePerm(actor, 'gate.manage');
  let id = '';
  ctx.db.tx(() => {
    const ex = ctx.db.get<Row>('SELECT id FROM gate_logs WHERE client_key = ?', i.clientKey);
    if (ex) {
      id = ex.id;
      return;
    }
    if (!ctx.db.get('SELECT 1 FROM warehouses WHERE id = ?', i.warehouseId)) throw badRequest('Kho không tồn tại');
    let code = '';
    if (i.contractId) {
      const c = ctx.db.get<Row>('SELECT code, status FROM contracts WHERE id = ?', i.contractId);
      if (!c) throw notFound('Hợp đồng');
      if (c.status !== 'active') throw conflict('CONTRACT_CLOSED', 'Hợp đồng không còn hiệu lực');
      code = c.code;
    }
    id = uuidv7();
    const now = ctx.now();
    ctx.db.run(
      'INSERT INTO gate_logs(id, client_key, warehouse_id, contract_id, person, id_no, vehicle, purpose, in_at, note, search_text, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, i.clientKey, i.warehouseId, i.contractId, i.person, i.idNo, i.vehicle, i.purpose, now, i.note, normalizeSearch(`${i.person} ${i.idNo} ${i.vehicle} ${i.purpose} ${code}`), actor.userId, now,
    );
    ctx.audit(actor, 'gate.in', 'gate', id, { person: i.person, vehicle: i.vehicle, contractId: i.contractId });
  });
  ctx.notify('gate');
  return dto(ctx.db.get<Row>(`${SELECT} WHERE g.id = ?`, id)!);
}

/** Ghi giờ ra; bấm lại khi đã ra thì giữ giờ ra cũ (chống gửi trùng). */
export function gateOut(ctx: AppContext, actor: Actor, id: string): GateLogDto {
  requirePerm(actor, 'gate.manage');
  ctx.db.tx(() => {
    const g = ctx.db.get<Row>('SELECT * FROM gate_logs WHERE id = ?', id);
    if (!g) throw notFound('Lượt ra vào');
    if (g.out_at) return;
    ctx.db.run('UPDATE gate_logs SET out_at = ?, closed_by = ? WHERE id = ?', Math.max(ctx.now(), g.in_at), actor.userId, id);
    ctx.audit(actor, 'gate.out', 'gate', id, { person: g.person });
  });
  ctx.notify('gate');
  return dto(ctx.db.get<Row>(`${SELECT} WHERE g.id = ?`, id)!);
}
