// SPDX-License-Identifier: GPL-3.0-or-later
// Kho, khu / dãy, ô / vị trí (m² hoặc pallet, sức chứa), dịch vụ, biểu giá điện, phí bốc xếp & thiết lập hóa đơn,
// bảo trì ô, sơ đồ lấp đầy.
import type { z } from 'zod';
import {
  addDays,
  roundQty,
  tiersValid,
  type SlotUnit,
  type BillingSettings,
  type BillingSettingsInput,
  type WarehouseDto,
  type WarehouseInput,
  type ZoneDto,
  type ZoneInput,
  type MaintenanceFlagInput,
  type MapSlotDto,
  type SlotDto,
  type SlotInput,
  type SlotMapDto,
  type SlotStatus,
  type ServiceDto,
  type ServiceInput,
} from '@warehouse/shared';
import type { Actor, AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { badRequest, conflict, notFound } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { getBilling, today } from './common.ts';
import { debtOf } from './ledger.ts';

const warehouseDto = (r: Row): WarehouseDto => ({ id: r.id, name: r.name, address: r.address, sort: r.sort, active: !!r.active });
const zoneDto = (r: Row): ZoneDto => ({ id: r.id, warehouseId: r.warehouse_id, name: r.name, sort: r.sort, active: !!r.active });
export const slotDto = (r: Row): SlotDto => ({
  id: r.id,
  zoneId: r.zone_id,
  warehouseId: r.warehouse_id,
  name: r.name,
  unit: r.unit,
  capacity: r.capacity,
  price: r.price,
  maxLoad: r.max_load,
  storage: r.storage,
  note: r.note,
  sort: r.sort,
  active: !!r.active,
  maintenance: !!r.maintenance,
  maintenanceNote: r.maintenance_note,
  leased: r.leased ?? 0,
});
export const serviceDto = (r: Row): ServiceDto => ({ id: r.id, name: r.name, unit: r.unit, price: r.price, chargeBy: r.charge_by, defaultOn: !!r.default_on, sort: r.sort, active: !!r.active });

const SLOT_SELECT = 'SELECT r.*, f.warehouse_id FROM slots r JOIN zones f ON f.id = r.zone_id';

// ---------- kho
export function listWarehouses(ctx: AppContext): WarehouseDto[] {
  return ctx.db.all<Row>('SELECT * FROM warehouses ORDER BY active DESC, sort, name COLLATE NOCASE').map(warehouseDto);
}
export function saveWarehouse(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof WarehouseInput>): WarehouseDto {
  requirePerm(actor, 'venue.manage');
  const now = ctx.now();
  const bid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      if (!ctx.db.run('UPDATE warehouses SET name=?, address=?, sort=?, active=?, updated_at=? WHERE id=?', i.name, i.address, i.sort, i.active, now, id).changes) throw notFound('Kho');
    } else ctx.db.run('INSERT INTO warehouses(id, name, address, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', bid, i.name, i.address, i.sort, i.active, now, now);
    ctx.audit(actor, id ? 'warehouse.update' : 'warehouse.create', 'warehouse', bid, i);
  });
  ctx.notify('slots');
  return warehouseDto(ctx.db.get<Row>('SELECT * FROM warehouses WHERE id = ?', bid)!);
}

// ---------- khu / dãy
export function listZones(ctx: AppContext): ZoneDto[] {
  return ctx.db.all<Row>('SELECT * FROM zones ORDER BY active DESC, sort, name COLLATE NOCASE').map(zoneDto);
}
export function saveZone(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof ZoneInput>): ZoneDto {
  requirePerm(actor, 'venue.manage');
  if (!ctx.db.get('SELECT 1 FROM warehouses WHERE id = ?', i.warehouseId)) throw badRequest('Kho không tồn tại');
  const now = ctx.now();
  const fid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      if (!ctx.db.run('UPDATE zones SET warehouse_id=?, name=?, sort=?, active=?, updated_at=? WHERE id=?', i.warehouseId, i.name, i.sort, i.active, now, id).changes) throw notFound('Khu');
    } else ctx.db.run('INSERT INTO zones(id, warehouse_id, name, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', fid, i.warehouseId, i.name, i.sort, i.active, now, now);
    ctx.audit(actor, id ? 'zone.update' : 'zone.create', 'zone', fid, i);
  });
  ctx.notify('slots');
  return zoneDto(ctx.db.get<Row>('SELECT * FROM zones WHERE id = ?', fid)!);
}

// ---------- ô / vị trí
export function listSlots(ctx: AppContext): SlotDto[] {
  const d = today(ctx);
  return ctx.db.all<Row>(`${SLOT_SELECT} ORDER BY r.active DESC, r.sort, r.name COLLATE NOCASE`).map((r) => slotDto({ ...r, leased: slotUsage(ctx, r.id, d, null) }));
}
export function loadSlot(ctx: AppContext, id: string): Row {
  const r = ctx.db.get<Row>(`${SLOT_SELECT} WHERE r.id = ?`, id);
  if (!r) throw notFound('Ô kho');
  return r;
}

/** Hợp đồng đang hiệu lực (đang thuê hoặc sắp bắt đầu) của ô. */
export const activeContractsOfSlot = (ctx: AppContext, slotId: string) => ctx.db.all<Row>("SELECT * FROM contracts WHERE slot_id = ? AND status = 'active' ORDER BY start_date", slotId);

/**
 * Lượng của ô đã cam kết cho các hợp đồng hiệu lực còn chiếm chỗ từ ngày `from` (BR-01): hợp đồng đã báo trả
 * mặt bằng trước ngày `from` không tính.
 */
export function slotUsage(ctx: AppContext, slotId: string, from: string, excludeId: string | null): number {
  let n = 0;
  for (const c of activeContractsOfSlot(ctx, slotId)) {
    if (c.id === excludeId) continue;
    if (c.planned_move_out && c.planned_move_out < from) continue;
    n += c.qty as number;
  }
  return Math.round(n * 10) / 10;
}

/** Giá niêm yết chỉ là gợi ý cho hợp đồng mới; hợp đồng đã có giữ giá đã chốt (BR-20). */
export function saveSlot(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof SlotInput>): SlotDto {
  requirePerm(actor, 'venue.manage');
  if (!ctx.db.get('SELECT 1 FROM zones WHERE id = ?', i.zoneId)) throw badRequest('Khu không tồn tại');
  const now = ctx.now();
  const rid = id ?? uuidv7();
  const capacity = roundQty(i.unit, i.capacity);
  if (capacity <= 0) throw badRequest('Nhập sức chứa');
  ctx.db.tx(() => {
    if (id) {
      const cur = loadSlot(ctx, id);
      const used = activeContractsOfSlot(ctx, id);
      if (!i.active && used.length) throw conflict('SLOT_HAS_CONTRACT', 'Ô đang có hợp đồng, chưa ngừng dùng được');
      if (used.length && cur.unit !== i.unit) throw conflict('SLOT_HAS_CONTRACT', 'Ô đang có hợp đồng, không đổi đơn vị được');
      // BR-29: không giảm sức chứa dưới tổng lượng đang cho thuê.
      const leased = slotUsage(ctx, id, today(ctx), null);
      if (capacity < leased) throw conflict('CAPACITY_BELOW_LEASED', `Sức chứa nhỏ hơn lượng đang cho thuê (${leased})`, { leased });
      ctx.db.run('UPDATE slots SET zone_id=?, name=?, unit=?, capacity=?, price=?, max_load=?, storage=?, note=?, sort=?, active=?, updated_at=? WHERE id=?', i.zoneId, i.name, i.unit, capacity, i.price, i.maxLoad, i.storage, i.note, i.sort, i.active, now, id);
    } else {
      ctx.db.run(
        'INSERT INTO slots(id, zone_id, name, unit, capacity, price, max_load, storage, note, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        rid, i.zoneId, i.name, i.unit, capacity, i.price, i.maxLoad, i.storage, i.note, i.sort, i.active, now, now,
      );
    }
    ctx.audit(actor, id ? 'slot.update' : 'slot.create', 'slot', rid, { ...i, capacity });
  });
  ctx.notify('slots');
  return slotDto({ ...loadSlot(ctx, rid), leased: slotUsage(ctx, rid, today(ctx), null) });
}

/** Bật / tắt bảo trì ô: ô bảo trì không lập hợp đồng mới, không chuyển đến (BR-03). */
export function setMaintenance(ctx: AppContext, actor: Actor, id: string, i: z.infer<typeof MaintenanceFlagInput>): SlotDto {
  requirePerm(actor, 'maintenance.update');
  ctx.db.tx(() => {
    loadSlot(ctx, id);
    if (i.on && !i.note) throw badRequest('Nhập lý do bảo trì');
    ctx.db.run('UPDATE slots SET maintenance = ?, maintenance_note = ?, updated_at = ? WHERE id = ?', i.on, i.on ? i.note : '', ctx.now(), id);
    ctx.audit(actor, 'slot.maintenance', 'slot', id, i);
  });
  ctx.notify('slots');
  return slotDto({ ...loadSlot(ctx, id), leased: slotUsage(ctx, id, today(ctx), null) });
}

// ---------- dịch vụ
export function listServices(ctx: AppContext): ServiceDto[] {
  return ctx.db.all<Row>('SELECT * FROM services ORDER BY active DESC, sort, name COLLATE NOCASE').map(serviceDto);
}
/** Đổi giá dịch vụ chỉ áp cho hợp đồng mới hoặc khi áp lại điều khoản (BR-20). */
export function saveService(ctx: AppContext, actor: Actor, id: string | null, i: z.infer<typeof ServiceInput>): ServiceDto {
  requirePerm(actor, 'venue.manage');
  const now = ctx.now();
  const sid = id ?? uuidv7();
  ctx.db.tx(() => {
    if (id) {
      if (!ctx.db.run('UPDATE services SET name=?, unit=?, price=?, charge_by=?, default_on=?, sort=?, active=?, updated_at=? WHERE id=?', i.name, i.unit, i.price, i.chargeBy, i.defaultOn, i.sort, i.active, now, id).changes)
        throw notFound('Dịch vụ');
    } else {
      ctx.db.run('INSERT INTO services(id, name, unit, price, charge_by, default_on, sort, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', sid, i.name, i.unit, i.price, i.chargeBy, i.defaultOn, i.sort, i.active, now, now);
    }
    ctx.audit(actor, id ? 'service.update' : 'service.create', 'service', sid, i);
  });
  ctx.notify('catalog');
  return serviceDto(ctx.db.get<Row>('SELECT * FROM services WHERE id = ?', sid)!);
}

// ---------- biểu giá & thiết lập hóa đơn
export function saveBilling(ctx: AppContext, actor: Actor, i: z.infer<typeof BillingSettingsInput>): BillingSettings {
  requirePerm(actor, 'venue.manage');
  if (i.electric.mode === 'tiered' && !tiersValid(i.electric.tiers)) throw badRequest('Bậc giá điện phải tăng dần, chỉ bậc cuối để trống mức');
  ctx.db.tx(() => {
    ctx.setSetting('billing', i);
    ctx.audit(actor, 'billing.update', 'settings', 'billing', i);
  });
  return getBilling(ctx);
}

// ---------- sơ đồ lấp đầy (BR-04)
export function slotMap(ctx: AppContext): SlotMapDto {
  const d = today(ctx);
  const soon = addDays(d, getBilling(ctx).expiringDays);
  const warehouses = ctx.db.all<Row>('SELECT * FROM warehouses WHERE active = 1 ORDER BY sort, name COLLATE NOCASE');
  const zones = ctx.db.all<Row>('SELECT * FROM zones WHERE active = 1 ORDER BY sort, name COLLATE NOCASE');
  const slots = ctx.db.all<Row>('SELECT * FROM slots WHERE active = 1 ORDER BY sort, name COLLATE NOCASE');
  const contracts = ctx.db.all<Row>("SELECT c.*, t.full_name FROM contracts c JOIN customers t ON t.id = c.customer_id WHERE c.status = 'active' ORDER BY c.start_date");
  const counts: Record<SlotStatus, number> = { vacant: 0, partial: 0, full: 0, upcoming: 0, leaving: 0, maintenance: 0 };
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const out = warehouses.map((b) => {
    const capacity: Record<SlotUnit, number> = { m2: 0, pallet: 0 };
    const leasedAll: Record<SlotUnit, number> = { m2: 0, pallet: 0 };
    const zs = zones
      .filter((f) => f.warehouse_id === b.id)
      .map((f) => ({
        id: f.id,
        name: f.name,
        slots: slots
          .filter((r) => r.zone_id === f.id)
          .map((r): MapSlotDto => {
            const list = contracts.filter((c) => c.slot_id === r.id);
            const cur = list.filter((c) => c.start_date <= d);
            const up = list.filter((c) => c.start_date > d);
            const leased = r1(cur.reduce((n, c) => n + c.qty, 0));
            const reserved = r1(up.reduce((n, c) => n + c.qty, 0));
            const free = Math.max(0, r1(r.capacity - slotUsage(ctx, r.id, d, null)));
            const fill = r.capacity > 0 ? Math.min(100, Math.round((leased / r.capacity) * 100)) : 0;
            let status: SlotStatus;
            if (r.maintenance) status = 'maintenance';
            else if (cur.some((c) => c.planned_move_out)) status = 'leaving';
            else if (leased > 0 && free <= 0) status = 'full';
            else if (leased > 0) status = 'partial';
            else if (reserved > 0) status = 'upcoming';
            else status = 'vacant';
            counts[status]++;
            capacity[r.unit as SlotUnit] += r.capacity;
            leasedAll[r.unit as SlotUnit] += leased;
            return {
              id: r.id,
              name: r.name,
              unit: r.unit,
              capacity: r.capacity,
              price: r.price,
              storage: r.storage,
              leased,
              reserved,
              free,
              fill,
              status,
              maintenance: !!r.maintenance,
              maintenanceNote: r.maintenance_note,
              contracts: list.map((c) => {
                const debt = debtOf(ctx, c.id);
                const phase = c.start_date > d ? 'upcoming' : c.end_date < d ? 'overdue' : c.end_date <= soon ? 'expiring' : 'active';
                return { id: c.id, code: c.code, customerName: c.full_name, qty: c.qty, startDate: c.start_date, endDate: c.end_date, plannedMoveOut: c.planned_move_out, debt: debt.debt, overdue: debt.overdue, phase };
              }),
            };
          }),
      }));
    return { id: b.id, name: b.name, capacity: { m2: r1(capacity.m2), pallet: r1(capacity.pallet) }, leased: { m2: r1(leasedAll.m2), pallet: r1(leasedAll.pallet) }, zones: zs };
  });
  return { warehouses: out, counts };
}
