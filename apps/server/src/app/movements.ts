// SPDX-License-Identifier: GPL-3.0-or-later
// Phiếu nhập / xuất hàng của chủ hàng vào ô (BR-23): chỉ ghi nhận số kiện / pallet / khối lượng / lô, ảnh,
// tình trạng, người giao / nhận — KHÔNG quản lý tồn kho chi tiết của chủ hàng. Phí bốc xếp / xe nâng theo lượt
// chốt giá vào phiếu và thành khoản phát sinh của hợp đồng (BR-25). Pallet đang gửi không vượt số pallet thuê (BR-31).
import type { z } from 'zod';
import {
  normalizeSearch,
  type GoodsBalance,
  type MovementConfirmInput,
  type MovementDto,
  type MovementInput,
  type MovementQuery,
  type VoidInput,
} from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { getBilling, newCode, userName } from './common.ts';

const SELECT = `SELECT m.*, c.code AS contract_code, t.full_name AS customer_name, r.name AS slot_name, b.name AS warehouse_name, u.full_name AS user_name
  FROM movements m JOIN contracts c ON c.id = m.contract_id JOIN customers t ON t.id = c.customer_id JOIN slots r ON r.id = m.slot_id
  JOIN zones f ON f.id = r.zone_id JOIN warehouses b ON b.id = f.warehouse_id LEFT JOIN users u ON u.id = m.created_by`;

type Handling = { name: string; trips: number; price: number; amount: number };

const dto = (r: Row): MovementDto => {
  const handling = JSON.parse(r.handling_json) as Handling[];
  return {
    id: r.id,
    code: r.code,
    contractId: r.contract_id,
    contractCode: r.contract_code,
    customerName: r.customer_name,
    slotName: r.slot_name,
    warehouseName: r.warehouse_name,
    kind: r.kind,
    status: r.status,
    date: r.move_date,
    packages: r.packages,
    pallets: r.pallets,
    weightKg: r.weight_kg,
    lot: r.lot,
    description: r.description,
    requestedBy: r.requested_by,
    handedTo: r.handled_by,
    vehicle: r.vehicle,
    conditionNote: r.condition_note,
    photoIds: JSON.parse(r.photo_ids) as string[],
    handling,
    handlingTotal: handling.reduce((n, h) => n + h.amount, 0),
    confirmedAt: r.confirmed_at,
    voidReason: r.void_reason,
    createdAt: r.created_at,
    userName: r.user_name ?? '',
  };
};

/** Hàng đang gửi = nhập đã thực hiện − xuất đã thực hiện (chỉ đếm kiện / pallet). `withPending` trừ cả phiếu xuất chờ giao. */
export function goodsBalance(ctx: AppContext, contractId: string, withPending = false): GoodsBalance {
  const r = ctx.db.get<Row>(
    `SELECT COALESCE(SUM(CASE WHEN kind = 'in' AND status = 'done' THEN packages WHEN kind = 'out' AND (status = 'done' OR (? AND status = 'pending')) THEN -packages ELSE 0 END), 0) AS p,
            COALESCE(SUM(CASE WHEN kind = 'in' AND status = 'done' THEN pallets WHEN kind = 'out' AND (status = 'done' OR (? AND status = 'pending')) THEN -pallets ELSE 0 END), 0) AS l
     FROM movements WHERE contract_id = ?`,
    withPending ? 1 : 0,
    withPending ? 1 : 0,
    contractId,
  )!;
  return { packages: r.p, pallets: r.l };
}

export function movementsOf(ctx: AppContext, contractId: string): MovementDto[] {
  return ctx.db.all<Row>(`${SELECT} WHERE m.contract_id = ? ORDER BY m.move_date DESC, m.created_at DESC LIMIT 200`, contractId).map(dto);
}

export function getMovement(ctx: AppContext, id: string): MovementDto {
  const r = ctx.db.get<Row>(`${SELECT} WHERE m.id = ?`, id);
  if (!r) throw notFound('Phiếu nhập / xuất');
  return dto(r);
}

export function listMovements(ctx: AppContext, actor: Actor, q: z.infer<typeof MovementQuery>): MovementDto[] {
  requirePerm(actor, 'slot.view');
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.q) {
    where.push('(m.search_text LIKE ? OR c.search_text LIKE ?)');
    const s = `%${normalizeSearch(q.q)}%`;
    args.push(s, s);
  }
  if (q.kind) {
    where.push('m.kind = ?');
    args.push(q.kind);
  }
  if (q.status) {
    where.push('m.status = ?');
    args.push(q.status);
  }
  if (q.from) {
    where.push('m.move_date >= ?');
    args.push(q.from);
  }
  if (q.to) {
    where.push('m.move_date <= ?');
    args.push(q.to);
  }
  if (q.contractId) {
    where.push('m.contract_id = ?');
    args.push(q.contractId);
  }
  return ctx.db.all<Row>(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.move_date DESC, m.created_at DESC LIMIT ?`, ...args, q.limit).map(dto);
}

/** Người yêu cầu xuất phải là chủ hàng hoặc người được ủy quyền còn hiệu lực tại ngày xuất (BR-23). */
function assertAuthorized(ctx: AppContext, c: Row, who: string, day: string): void {
  const n = normalizeSearch(who);
  if (!n) throw badRequest('Nhập người yêu cầu xuất hàng');
  const owner = ctx.db.get<Row>('SELECT full_name FROM customers WHERE id = ?', c.customer_id)!;
  if (normalizeSearch(owner.full_name) === n) return;
  const ok = ctx.db
    .all<Row>('SELECT full_name FROM contacts WHERE contract_id = ? AND from_date <= ? AND (to_date IS NULL OR to_date >= ?)', c.id, day, day)
    .some((p) => normalizeSearch(p.full_name) === n);
  if (!ok) throw conflict('NOT_AUTHORIZED', `${who} không phải chủ hàng hay người được ủy quyền của hợp đồng ${c.code}`);
}

/** Ghi phí bốc xếp / xe nâng của phiếu thành khoản phát sinh (một khoản mỗi loại phí). */
function chargeHandling(ctx: AppContext, actor: Actor, m: Row): void {
  const handling = JSON.parse(m.handling_json) as Handling[];
  handling.forEach((h, k) => {
    if (h.amount <= 0) return;
    ctx.db.run(
      "INSERT INTO contract_charges(id, contract_id, client_key, kind, name, amount, note, movement_id, created_by, created_at) VALUES (?,?,?,'handling',?,?,?,?,?,?)",
      uuidv7(), m.contract_id, `mv:${m.id}:${k}`, `${h.name} (${m.code})`, h.amount, `${h.trips} lượt × ${h.price.toLocaleString('vi-VN')}`, m.id, actor.userId, ctx.now(),
    );
  });
}

function assertPallets(ctx: AppContext, c: Row, extra: number): void {
  const slot = ctx.db.get<Row>('SELECT unit FROM slots WHERE id = ?', c.slot_id)!;
  if (slot.unit !== 'pallet' || extra <= 0) return;
  const after = goodsBalance(ctx, c.id).pallets + extra;
  if (after > c.qty) throw conflict('PALLETS_OVER_LEASE', `Hợp đồng thuê ${c.qty} pallet, sau phiếu này sẽ gửi ${after} pallet`, { leased: c.qty, after });
}

export function createMovement(ctx: AppContext, actor: Actor, i: z.infer<typeof MovementInput>): MovementDto {
  requirePerm(actor, 'goods.manage');
  let id = '';
  ctx.db.tx(() => {
    const ex = ctx.db.get<Row>('SELECT id FROM movements WHERE client_key = ?', i.clientKey);
    if (ex) {
      id = ex.id;
      return;
    }
    const c = ctx.db.get<Row>('SELECT * FROM contracts WHERE id = ?', i.contractId);
    if (!c) throw notFound('Hợp đồng');
    if (c.status !== 'active') throw conflict('CONTRACT_CLOSED', 'Hợp đồng không còn hiệu lực');
    if (i.date < c.start_date) throw badRequest('Ngày phiếu trước ngày bắt đầu hợp đồng');
    if (i.packages <= 0 && i.pallets <= 0) throw badRequest('Nhập số kiện hoặc số pallet');
    for (const p of i.photoIds) if (!ctx.db.get('SELECT 1 FROM photos WHERE id = ?', p)) throw badRequest('Ảnh không tồn tại');
    if (i.kind === 'out') {
      assertAuthorized(ctx, c, i.requestedBy, i.date);
      const bal = goodsBalance(ctx, c.id, true);
      if (i.packages > bal.packages || i.pallets > bal.pallets) throw conflict('OUT_EXCEEDS_STOCK', `Số xuất vượt hàng đang gửi (${bal.packages} kiện, ${bal.pallets} pallet)`, { ...bal });
    } else {
      assertPallets(ctx, c, i.pallets);
    }
    const fees = getBilling(ctx).handling;
    const handling: Handling[] = i.handling.map((h) => {
      const f = fees[h.index];
      if (!f) throw badRequest('Loại phí bốc xếp không tồn tại');
      return { name: f.name, trips: h.trips, price: f.price, amount: f.price * h.trips };
    });
    const done = i.kind === 'in' || i.confirmNow;
    const now = ctx.now();
    id = uuidv7();
    const code = newCode(ctx, i.kind === 'in' ? 'PN' : 'PX');
    ctx.db.run(
      `INSERT INTO movements(id, code, client_key, contract_id, slot_id, kind, status, move_date, packages, pallets, weight_kg, lot, description, requested_by, handled_by, vehicle, condition_note,
        photo_ids, handling_json, confirmed_at, confirmed_by, search_text, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, code, i.clientKey, c.id, c.slot_id, i.kind, done ? 'done' : 'pending', i.date, i.packages, i.pallets, i.weightKg, i.lot, i.description, i.requestedBy,
      done && i.kind === 'out' ? i.requestedBy : '', i.vehicle, i.conditionNote, JSON.stringify(i.photoIds), JSON.stringify(handling), done ? now : null, done ? actor.userId : null,
      normalizeSearch(`${code} ${i.lot} ${i.description} ${i.requestedBy} ${i.vehicle}`), actor.userId, now,
    );
    if (done) chargeHandling(ctx, actor, ctx.db.get<Row>('SELECT * FROM movements WHERE id = ?', id)!);
    ctx.audit(actor, `movement.${i.kind}`, 'movement', id, { contractId: c.id, code, packages: i.packages, pallets: i.pallets, status: done ? 'done' : 'pending', handling: handling.reduce((n, h) => n + h.amount, 0) });
  });
  ctx.notify('movements', 'contracts');
  return getMovement(ctx, id);
}

/** Xác nhận giao hàng của phiếu xuất chờ giao: ghi người nhận, thời điểm, phí bốc xếp. */
export function confirmMovement(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof MovementConfirmInput>): MovementDto {
  requirePerm(actor, 'goods.manage');
  ctx.db.tx(() => {
    const m = ctx.db.get<Row>('SELECT * FROM movements WHERE id = ?', id);
    if (!m) throw notFound('Phiếu nhập / xuất');
    if (m.status === 'done') return;
    if (m.status !== 'pending') throw conflict('MOVEMENT_VOID', 'Phiếu đã hủy');
    ctx.db.run('UPDATE movements SET status = ?, handled_by = ?, condition_note = ?, confirmed_at = ?, confirmed_by = ? WHERE id = ?', 'done', i.handedTo, i.conditionNote || m.condition_note, ctx.now(), actor.userId, id);
    chargeHandling(ctx, actor, m);
    ctx.audit(actor, 'movement.confirm', 'movement', id, { code: m.code, handedTo: i.handedTo });
  });
  ctx.notify('movements', 'contracts');
  return getMovement(ctx, id);
}

/** Hủy phiếu có lý do: phí bốc xếp chưa vào hóa đơn thì bỏ; đã vào hóa đơn thì không hủy được (BR-25). */
export function voidMovement(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof VoidInput>): MovementDto {
  requirePerm(actor, 'goods.manage');
  ctx.db.tx(() => {
    const m = ctx.db.get<Row>('SELECT * FROM movements WHERE id = ?', id);
    if (!m) throw notFound('Phiếu nhập / xuất');
    if (m.status === 'void') return;
    if (ctx.db.get('SELECT 1 FROM contract_charges WHERE movement_id = ? AND invoice_id IS NOT NULL AND voided = 0', id)) throw conflict('CHARGE_BILLED', 'Phí bốc xếp của phiếu đã vào hóa đơn, điều chỉnh hóa đơn thay vì hủy');
    if (m.kind === 'in' && m.status === 'done') {
      const bal = goodsBalance(ctx, m.contract_id, true);
      if (bal.packages < m.packages || bal.pallets < m.pallets) throw conflict('MOVEMENT_USED', 'Hàng của phiếu nhập đã được xuất, hủy phiếu xuất trước');
    }
    ctx.db.run("UPDATE contract_charges SET voided = 1, void_reason = ? WHERE movement_id = ? AND invoice_id IS NULL", `Hủy phiếu ${m.code}: ${i.reason}`, id);
    ctx.db.run("UPDATE movements SET status = 'void', void_reason = ? WHERE id = ?", i.reason, id);
    ctx.audit(actor, 'movement.void', 'movement', id, { code: m.code, reason: i.reason, by: userName(ctx, actor.userId) });
  });
  ctx.notify('movements', 'contracts');
  return getMovement(ctx, id);
}
