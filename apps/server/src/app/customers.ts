// SPDX-License-Identifier: GPL-3.0-or-later
// Hồ sơ chủ hàng. Chỉ người đăng nhập có quyền xem kho mới xem được.
import type { z } from 'zod';
import { normalizeSearch, type PersonRef, type CustomerDto, type CustomerInput } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';

const search = (i: z.infer<typeof CustomerInput>) => normalizeSearch(`${i.fullName} ${i.phone} ${i.idNo} ${i.address}`);

function dto(ctx: AppContext, r: Row): CustomerDto {
  return {
    id: r.id,
    fullName: r.full_name,
    phone: r.phone,
    idType: r.id_type,
    idNo: r.id_no,
    address: r.address,
    note: r.note,
    contracts: ctx.db
      .all<Row>(
        `SELECT c.id, c.code, c.status, r.name AS slot_name FROM contracts c JOIN slots r ON r.id = c.slot_id
         WHERE c.customer_id = ? ORDER BY c.start_date DESC`,
        r.id,
      )
      .map((c) => ({ id: c.id, code: c.code, slotName: c.slot_name, status: c.status })),
  };
}

export function listCustomers(ctx: AppContext, actor: Actor, q: string | undefined): CustomerDto[] {
  requirePerm(actor, 'slot.view');
  const rows = q
    ? ctx.db.all<Row>('SELECT * FROM customers WHERE search_text LIKE ? ORDER BY full_name COLLATE NOCASE LIMIT 300', `%${normalizeSearch(q)}%`)
    : ctx.db.all<Row>('SELECT * FROM customers ORDER BY created_at DESC LIMIT 300');
  return rows.map((r) => dto(ctx, r));
}

export function getCustomer(ctx: AppContext, id: string): CustomerDto {
  const r = ctx.db.get<Row>('SELECT * FROM customers WHERE id = ?', id);
  if (!r) throw notFound('Chủ hàng');
  return dto(ctx, r);
}

/** Cập nhật hồ sơ (trong transaction gọi ngoài hoặc tự mở). */
export function saveCustomer(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof CustomerInput>): CustomerDto {
  requirePerm(actor, 'customer.manage');
  const tid = ctx.db.tx(() => upsertPerson(ctx, actor, { ...i, id: id ?? undefined }));
  ctx.notify('contracts');
  return getCustomer(ctx, tid);
}

/** Chủ hàng có `id` thì cập nhật hồ sơ, không có thì tạo mới. Trả id. */
export function upsertPerson(ctx: AppContext, actor: Actor, p: z.infer<typeof PersonRef>): string {
  const now = ctx.now();
  if (p.id) {
    const cur = ctx.db.get<Row>('SELECT * FROM customers WHERE id = ?', p.id);
    if (!cur) throw notFound('Chủ hàng');
    ctx.db.run(
      'UPDATE customers SET full_name=?, phone=?, id_type=?, id_no=?, address=?, note=?, search_text=?, updated_at=? WHERE id=?',
      p.fullName, p.phone, p.idType, p.idNo, p.address, p.note, search(p), now, p.id,
    );
    if (cur.full_name !== p.fullName || cur.id_no !== p.idNo || cur.phone !== p.phone) ctx.audit(actor, 'customer.update', 'customer', p.id, { from: { name: cur.full_name, idNo: cur.id_no, phone: cur.phone }, to: { name: p.fullName, idNo: p.idNo, phone: p.phone } });
    return p.id;
  }
  const id = uuidv7();
  ctx.db.run(
    'INSERT INTO customers(id, full_name, phone, id_type, id_no, address, note, search_text, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, p.fullName, p.phone, p.idType, p.idNo, p.address, p.note, search(p), now, now,
  );
  ctx.audit(actor, 'customer.create', 'customer', id, { name: p.fullName });
  return id;
}
