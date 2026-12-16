// SPDX-License-Identifier: GPL-3.0-or-later
// Chỉ số công tơ điện riêng của hợp đồng: chốt đầu (nhận / chuyển đến), chốt tháng, chốt cuối (chuyển đi /
// thanh lý), ảnh (đồng hồ, hàng hóa), sửa chỉ số chưa tính tiền (có lý do). Chỉ số không được giảm (BR-05).
import type { z } from 'zod';
import { lastDay, monthOf, type MeterSheetDto, type PhotoInput, type ReadingBatchInput, type ReadingDto, type ReadingEditInput } from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, forbidden, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { roleCan } from '@warehouse/shared';
import { markKey, seenKey } from './common.ts';

export const readingDto = (r: Row): ReadingDto => ({
  id: r.id,
  slotId: r.slot_id,
  slotName: r.slot_name ?? '',
  contractId: r.contract_id,
  kind: 'electric',
  type: r.type,
  value: r.value,
  readOn: r.read_on,
  photoId: r.photo_id,
  note: r.note,
  invoiceId: r.invoice_id,
  createdAt: r.created_at,
  userName: r.user_name ?? '',
});

/** Chỉ số gần nhất của công tơ (ô + hợp đồng). */
export function lastReading(ctx: AppContext, slotId: string, contractId: string, excludeId = ''): Row | undefined {
  return ctx.db.get<Row>('SELECT * FROM meter_readings WHERE slot_id = ? AND contract_id = ? AND id <> ? ORDER BY read_on DESC, created_at DESC LIMIT 1', slotId, contractId, excludeId);
}

/** Ghi một chỉ số (trong transaction gọi ngoài). Kiểm chỉ số không giảm, ngày không lùi (BR-05). */
export function addReading(
  ctx: AppContext,
  actor: Actor,
  r: { slotId: string; contractId: string; type: 'open' | 'monthly' | 'close'; value: number; readOn: string; photoId: string | null; note: string },
): string {
  const last = lastReading(ctx, r.slotId, r.contractId);
  if (last) {
    if (r.readOn < last.read_on) throw conflict('READING_DATE', `Ngày chốt điện trước ngày chốt gần nhất (${last.read_on})`);
    if (r.value < last.value) throw conflict('READING_DECREASE', `Chỉ số điện mới (${r.value}) nhỏ hơn chỉ số gần nhất (${last.value})`, { last: last.value });
  }
  if (r.photoId && !ctx.db.get('SELECT 1 FROM photos WHERE id = ?', r.photoId)) throw badRequest('Ảnh không tồn tại');
  const id = uuidv7();
  ctx.db.run(
    "INSERT INTO meter_readings(id, slot_id, contract_id, kind, type, value, read_on, photo_id, note, created_by, created_at) VALUES (?,?,?,'electric',?,?,?,?,?,?,?)",
    id, r.slotId, r.contractId, r.type, r.value, r.readOn, r.photoId, r.note, actor.userId, ctx.now(),
  );
  return id;
}

/** Màn chốt chỉ số tháng: hợp đồng có công tơ riêng + chỉ số gần nhất + chỉ số đã chốt trong kỳ. */
export function meterSheet(ctx: AppContext, actor: Actor, period: string, warehouseId: string | null): MeterSheetDto {
  requirePerm(actor, 'meter.read');
  const end = lastDay(period);
  const list = ctx.db.all<Row>(
    `SELECT c.*, t.full_name, r.name AS slot_name, b.name AS warehouse_name, b.id AS warehouse_id FROM contracts c JOIN customers t ON t.id = c.customer_id
     JOIN slots r ON r.id = c.slot_id JOIN zones f ON f.id = r.zone_id JOIN warehouses b ON b.id = f.warehouse_id
     WHERE c.status = 'active' AND c.metered = 1 AND c.start_date <= ? ORDER BY b.sort, b.name, f.sort, r.sort, r.name COLLATE NOCASE`,
    end,
  );
  const rows: MeterSheetDto['rows'] = [];
  for (const c of list) {
    if (warehouseId && c.warehouse_id !== warehouseId) continue;
    const cur = ctx.db.get<Row>(
      "SELECT m.*, u.full_name AS user_name FROM meter_readings m LEFT JOIN users u ON u.id = m.created_by WHERE m.slot_id = ? AND m.contract_id = ? AND m.type = 'monthly' AND substr(m.read_on, 1, 7) = ? ORDER BY m.created_at DESC LIMIT 1",
      c.slot_id,
      c.id,
      period,
    );
    const last = cur
      ? ctx.db.get<Row>('SELECT * FROM meter_readings WHERE slot_id = ? AND contract_id = ? AND id <> ? AND (read_on < ? OR (read_on = ? AND created_at < ?)) ORDER BY read_on DESC, created_at DESC LIMIT 1', c.slot_id, c.id, cur.id, cur.read_on, cur.read_on, cur.created_at)
      : lastReading(ctx, c.slot_id, c.id);
    rows.push({
      slotId: c.slot_id,
      slotName: c.slot_name,
      warehouseName: c.warehouse_name,
      contractId: c.id,
      contractCode: c.code,
      customerName: c.full_name,
      electric: { last: last ? (last.value as number) : null, lastOn: (last?.read_on as string) ?? '', current: cur ? readingDto({ ...cur, slot_name: c.slot_name }) : null },
    });
  }
  return { period, rows };
}

/** Chốt chỉ số tháng hàng loạt. Đã có chỉ số tháng của kỳ thì bỏ qua (sửa bằng nút sửa). */
export function saveReadings(ctx: AppContext, actor: Actor, i: z.infer<typeof ReadingBatchInput>): { saved: number; skipped: { contractId: string; reason: string }[] } {
  requirePerm(actor, 'meter.read');
  const skipped: { contractId: string; reason: string }[] = [];
  let saved = 0;
  ctx.db.tx(() => {
    const prev = seenKey(ctx, 'readings', i.clientKey);
    if (prev) {
      saved = Number(prev);
      return;
    }
    for (const it of i.items) {
      const c = ctx.db.get<Row>("SELECT * FROM contracts WHERE id = ? AND status = 'active' AND metered = 1 AND start_date <= ?", it.contractId, i.readOn);
      if (!c) {
        skipped.push({ contractId: it.contractId, reason: 'Hợp đồng không có công tơ riêng hoặc chưa bắt đầu' });
        continue;
      }
      if (ctx.db.get("SELECT 1 FROM meter_readings WHERE contract_id = ? AND slot_id = ? AND type = 'monthly' AND substr(read_on, 1, 7) = ?", c.id, c.slot_id, monthOf(i.readOn))) {
        skipped.push({ contractId: it.contractId, reason: 'Đã chốt chỉ số tháng này' });
        continue;
      }
      addReading(ctx, actor, { slotId: c.slot_id, contractId: c.id, type: 'monthly', value: it.value, readOn: i.readOn, photoId: it.photoId, note: it.note });
      saved++;
    }
    markKey(ctx, 'readings', i.clientKey, String(saved));
    ctx.audit(actor, 'meter.batch', null, null, { readOn: i.readOn, saved, skipped: skipped.length });
  });
  ctx.notify('contracts', 'invoices');
  return { saved, skipped };
}

/** Sửa chỉ số chưa tính tiền, có lý do; vẫn phải nằm giữa chỉ số trước và sau (BR-05). */
export function editReading(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof ReadingEditInput>): ReadingDto {
  requirePerm(actor, 'meter.read');
  ctx.db.tx(() => {
    const r = ctx.db.get<Row>('SELECT * FROM meter_readings WHERE id = ?', id);
    if (!r) throw notFound('Chỉ số');
    if (r.invoice_id) throw conflict('READING_BILLED', 'Chỉ số đã tính vào hóa đơn, hủy hóa đơn trước khi sửa');
    if (r.type !== 'monthly' && !roleCan(actor.role, 'price.override')) throw forbidden('Sửa chỉ số đầu / cuối cần quyền quản lý');
    const before = ctx.db.get<Row>('SELECT value FROM meter_readings WHERE slot_id = ? AND contract_id = ? AND id <> ? AND (read_on < ? OR (read_on = ? AND created_at < ?)) ORDER BY read_on DESC, created_at DESC LIMIT 1', r.slot_id, r.contract_id, id, r.read_on, r.read_on, r.created_at);
    const after = ctx.db.get<Row>('SELECT value FROM meter_readings WHERE slot_id = ? AND contract_id = ? AND id <> ? AND (read_on > ? OR (read_on = ? AND created_at > ?)) ORDER BY read_on, created_at LIMIT 1', r.slot_id, r.contract_id, id, r.read_on, r.read_on, r.created_at);
    if (before && i.value < before.value) throw conflict('READING_DECREASE', `Chỉ số nhỏ hơn chỉ số trước (${before.value})`);
    if (after && i.value > after.value) throw conflict('READING_DECREASE', `Chỉ số lớn hơn chỉ số sau (${after.value})`);
    ctx.db.run('UPDATE meter_readings SET value = ? WHERE id = ?', i.value, id);
    ctx.audit(actor, 'meter.edit', 'reading', id, { from: r.value, to: i.value, reason: i.reason, contractId: r.contract_id });
  });
  ctx.notify('contracts');
  return readingDto(ctx.db.get<Row>('SELECT m.*, r.name AS slot_name FROM meter_readings m JOIN slots r ON r.id = m.slot_id WHERE m.id = ?', id)!);
}

// ---------- ảnh
const CAN_PHOTO = ['meter.read', 'contract.create', 'contract.edit', 'contract.terminate', 'goods.manage', 'maintenance.update'] as const;
export function savePhoto(ctx: AppContext, actor: Actor, i: z.infer<typeof PhotoInput>): { id: string } {
  if (!CAN_PHOTO.some((p) => roleCan(actor.role, p))) throw forbidden();
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(i.dataUrl);
  if (!m) throw badRequest('Ảnh không hợp lệ');
  const buf = Buffer.from(m[2]!, 'base64');
  if (buf.length > 1_000_000) throw badRequest('Ảnh quá lớn (tối đa 1 MB)');
  const id = uuidv7();
  ctx.db.run('INSERT INTO photos(id, mime, data, created_by, created_at) VALUES (?,?,?,?,?)', id, m[1]!, buf, actor.userId, ctx.now());
  return { id };
}
export function getPhoto(ctx: AppContext, actor: Actor, id: string): { mime: string; data: Buffer } {
  requirePerm(actor, 'slot.view');
  const r = ctx.db.get<Row>('SELECT mime, data FROM photos WHERE id = ?', id);
  if (!r) throw notFound('Ảnh');
  return { mime: r.mime, data: Buffer.from(r.data as Uint8Array) };
}
