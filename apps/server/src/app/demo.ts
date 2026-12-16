// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ liệu mẫu để dùng thử: 2 kho, 4 khu, 12 ô (m² và pallet, thường / mát / lạnh), dịch vụ, 9 hợp đồng (thuê chung
// một ô, sắp bắt đầu, sắp hết hạn, báo trả mặt bằng, lưu quá hạn), phiếu nhập / xuất có phí bốc xếp, chỉ số điện,
// hóa đơn đã thu / thu một phần / quá hạn, phí chung, sự cố, sổ ra vào kho.
// Chỉ chạy được khi chưa khai báo ô nào (không ghi đè dữ liệu thật).
import { addDays, addMonths, daysInMonth, firstDay, lastDay, pad2, type PersonRef, type SlotUnit, type StorageType } from '@warehouse/shared';
import type { z } from 'zod';
import type { Actor, AppContext } from '../core/context.ts';
import { conflict } from '../core/errors.ts';
import { uuidv7 } from '../core/ids.ts';
import { requirePerm } from './perm.ts';
import { saveWarehouse, saveZone, saveSlot, saveService, setMaintenance } from './venue.ts';
import { createContract, moveOutNotice } from './contracts.ts';
import { saveReadings } from './meters.ts';
import { addCharge, addSharedCost, generate } from './invoices.ts';
import { payInvoice } from './money.ts';
import { saveTicket } from './tickets.ts';
import { createMovement } from './movements.ts';
import { gateIn, gateOut } from './gate.ts';
import { today } from './common.ts';

type Person = z.infer<typeof PersonRef>;
const company = (fullName: string, idNo: string, phone: string, address: string): Person => ({ fullName, idNo, phone, address, idType: 'tax', note: '' });

export function seedDemo(ctx: AppContext, actor: Actor): { slots: number; contracts: number } {
  requirePerm(actor, 'venue.manage');
  if (ctx.db.get('SELECT 1 FROM slots LIMIT 1')) throw conflict('HAS_DATA', 'Đã có ô kho, không tạo dữ liệu mẫu để tránh lẫn dữ liệu thật');
  const k = () => `demo-${uuidv7()}`;
  const w1 = saveWarehouse(ctx, actor, null, { name: 'Kho Mẫu Số 1', address: 'Lô A, khu công nghiệp Mẫu', sort: 1, active: true });
  const w2 = saveWarehouse(ctx, actor, null, { name: 'Kho lạnh Mẫu', address: 'Lô C, khu công nghiệp Mẫu', sort: 2, active: true });
  const slots: Record<string, string> = {};
  const plan: [string, string, [string, SlotUnit, number, number, StorageType][]][] = [
    [w1.id, 'Khu A (sàn)', [['A1', 'm2', 200, 65_000, 'normal'], ['A2', 'm2', 150, 65_000, 'normal'], ['A3', 'm2', 120, 70_000, 'dry'], ['A4', 'm2', 80, 70_000, 'dry']]],
    [w1.id, 'Dãy B (kệ pallet)', [['B1', 'pallet', 60, 220_000, 'normal'], ['B2', 'pallet', 60, 220_000, 'normal'], ['B3', 'pallet', 40, 240_000, 'normal']]],
    [w2.id, 'Khu mát', [['M1', 'pallet', 30, 450_000, 'cool'], ['M2', 'pallet', 30, 450_000, 'cool']]],
    [w2.id, 'Khu lạnh', [['L1', 'pallet', 24, 650_000, 'cold'], ['L2', 'pallet', 24, 650_000, 'cold'], ['L3', 'm2', 40, 180_000, 'cold']]],
  ];
  plan.forEach(([wid, zname, list], z) => {
    const zone = saveZone(ctx, actor, null, { warehouseId: wid, name: zname, sort: z, active: true });
    list.forEach(([name, unit, capacity, price, storage], s) => {
      slots[name] = saveSlot(ctx, actor, null, { zoneId: zone.id, name, unit, capacity, price, maxLoad: unit === 'pallet' ? 1_000 : 2_000, storage, note: '', sort: s, active: true }).id;
    });
  });
  const svc = [
    saveService(ctx, actor, null, { name: 'Bảo vệ 24/7', unit: 'hợp đồng', price: 300_000, chargeBy: 'contract', defaultOn: true, sort: 1, active: true }),
    saveService(ctx, actor, null, { name: 'Bảo hiểm hàng hóa', unit: 'm² / pallet', price: 2_000, chargeBy: 'unit', defaultOn: false, sort: 2, active: true }),
    saveService(ctx, actor, null, { name: 'Thuê kệ để hàng', unit: 'kệ', price: 150_000, chargeBy: 'qty', defaultOn: false, sort: 3, active: true }),
  ];
  const base = [{ serviceId: svc[0]!.id, qty: 1 }];
  const insured = [...base, { serviceId: svc[1]!.id, qty: 1 }];

  const d = today(ctx);
  const p0 = d.slice(0, 7);
  const p1 = addMonths(p0, -1);
  const p2 = addMonths(p0, -2);
  const end = (from: string, months: number) => {
    const ym = addMonths(from.slice(0, 7), months);
    return addDays(`${ym}-${pad2(Math.min(Number(from.slice(8, 10)), daysInMonth(ym)))}`, -1);
  };
  const mk = (slot: string, start: string, who: Person, qty: number, unitPrice: number, goods: string, o: { months?: number; services?: { serviceId: string; qty: number }[]; meter?: number; contacts?: string[]; endDate?: string } = {}) =>
    createContract(ctx, actor, {
      clientKey: k(),
      slotId: slots[slot]!,
      customer: who,
      contacts: (o.contacts ?? []).map((n, i) => ({ fullName: n, phone: `09020000${pad2(i + 10)}`, idNo: '' })),
      qty,
      unitPrice,
      goods,
      startDate: start,
      endDate: o.endDate ?? end(start, o.months ?? 12),
      deposit: Math.round(qty * unitPrice),
      cycleMonths: 1,
      services: o.services ?? base,
      metered: o.meter != null,
      openElectric: o.meter ?? null,
      openPhotoIds: [],
      depositPaid: { method: 'transfer', amount: Math.round(qty * unitPrice) },
      note: '',
    });
  const mv = (contractId: string, kind: 'in' | 'out', date: string, packages: number, pallets: number, description: string, requestedBy: string, handling: { index: number; trips: number }[] = []) =>
    createMovement(ctx, actor, { clientKey: k(), contractId, kind, date, packages, pallets, weightKg: packages * 20 + pallets * 500, lot: '', description, requestedBy, vehicle: '51C-000.00', conditionNote: 'Nguyên đai, nguyên kiện', photoIds: [], handling, confirmNow: true });

  const A = mk('A1', firstDay(p2), company('Công ty Mẫu Thương Mại An Phát', '0100000001', '0903000001', 'Quận Mẫu'), 120, 65_000, 'Hàng tiêu dùng đóng thùng', { services: insured, meter: 1_200, contacts: ['Nguyễn Văn Giao'] });
  const B = mk('A1', firstDay(p1), company('Hộ kinh doanh Bình Minh', '8000000002', '0903000002', 'Huyện Mẫu'), 60, 68_000, 'Vật liệu bao bì');
  mv(A.id, 'in', addDays(firstDay(p2), 1), 400, 0, 'Thùng carton hàng tiêu dùng', 'Nguyễn Văn Giao', [{ index: 1, trips: 2 }]);
  saveReadings(ctx, actor, { clientKey: k(), readOn: lastDay(p2), items: [{ contractId: A.id, value: 1_420, photoId: null, note: '' }] });
  const g2 = generate(ctx, actor, { clientKey: k(), period: p2, warehouseId: null, contractIds: [A.id] });
  for (const c of g2.created) payInvoice(ctx, actor, c.id, { clientKey: k(), method: 'transfer', amount: c.total, note: '' });

  const C = mk('B1', firstDay(p1), company('Công ty Mẫu Phân Phối Cường Thịnh', '0100000003', '0903000003', 'Quận Mẫu'), 40, 220_000, 'Nước giải khát trên pallet', { contacts: ['Lê Văn Xuất', 'Trần Thị Nhận'] });
  const D = mk('M1', `${p1}-10`, company('Công ty Mẫu Nông Sản Đà Lạt', '5800000004', '0903000004', 'Lâm Đồng'), 20, 450_000, 'Rau củ quả đóng thùng', { services: insured, meter: 5_000 });
  const E = mk('L1', firstDay(p1), company('Công ty Mẫu Thủy Sản Hải Đăng', '2200000005', '0903000005', 'Sóc Trăng'), 18, 650_000, 'Thủy sản đông lạnh', { meter: 12_000 });
  const F = mk('A3', firstDay(p1), company('Cửa hàng Mẫu Gia Dụng Phúc', '8000000006', '0903000006', 'Quận Mẫu'), 100, 70_000, 'Đồ gia dụng');
  // Hợp đồng đã hết hạn mà chưa thanh lý (lưu quá hạn).
  const G = mk('A4', addDays(firstDay(p2), 0), company('Công ty Mẫu Xây Dựng Kiên Cố', '0100000007', '0903000007', 'Quận Mẫu'), 50, 70_000, 'Thiết bị điện', { endDate: addDays(d, -10) });
  mv(C.id, 'in', addDays(firstDay(p1), 1), 0, 35, 'Nước đóng chai', 'Lê Văn Xuất', [{ index: 0, trips: 35 }]);
  mv(D.id, 'in', `${p1}-11`, 600, 0, 'Thùng rau củ', 'Công ty Mẫu Nông Sản Đà Lạt', [{ index: 1, trips: 1 }]);
  mv(E.id, 'in', addDays(firstDay(p1), 2), 0, 16, 'Tôm đông lạnh', 'Công ty Mẫu Thủy Sản Hải Đăng', [{ index: 0, trips: 16 }]);
  mv(F.id, 'in', addDays(firstDay(p1), 3), 250, 0, 'Nồi chảo, đồ nhựa', 'Cửa hàng Mẫu Gia Dụng Phúc');
  mv(C.id, 'out', addDays(d, -3), 0, 10, 'Xuất giao đại lý', 'Trần Thị Nhận', [{ index: 0, trips: 10 }]);
  saveReadings(ctx, actor, {
    clientKey: k(),
    readOn: lastDay(p1),
    items: [
      { contractId: A.id, value: 1_610, photoId: null, note: '' },
      { contractId: D.id, value: 6_850, photoId: null, note: '' },
      { contractId: E.id, value: 15_900, photoId: null, note: '' },
    ],
  });
  const g1 = generate(ctx, actor, { clientKey: k(), period: p1, warehouseId: null });
  // Hóa đơn kỳ p1 lập ngày đầu tháng này, hạn 5 ngày.
  ctx.db.run('UPDATE invoices SET issued_on = ?, due_date = ? WHERE period = ?', firstDay(p0), addDays(firstDay(p0), 5), p1);
  const byContract = new Map(g1.created.map((c) => [ctx.db.get<{ contract_id: string }>('SELECT contract_id FROM invoices WHERE id = ?', c.id)!.contract_id, c]));
  for (const id of [A.id, B.id, E.id]) {
    const c = byContract.get(id);
    if (c) payInvoice(ctx, actor, c.id, { clientKey: k(), method: 'transfer', amount: c.total, note: '' });
  }
  const cd = byContract.get(D.id);
  if (cd) payInvoice(ctx, actor, cd.id, { clientKey: k(), method: 'cash', amount: 5_000_000, note: 'Hẹn trả nốt cuối tuần' });

  // Sắp bắt đầu, báo trả mặt bằng, phát sinh, phí chung, sự cố, ra vào kho.
  mk('B2', addDays(d, 5), company('Công ty Mẫu Dược Phẩm Hưng Long', '0100000008', '0903000008', 'Quận Mẫu'), 30, 220_000, 'Dược phẩm đóng thùng trên pallet');
  mk('L3', firstDay(p0) <= d ? firstDay(p0) : d, company('Bếp ăn Mẫu Sạch', '8000000009', '0903000009', 'Quận Mẫu'), 15, 180_000, 'Thực phẩm đông lạnh', { months: 6 });
  moveOutNotice(ctx, actor, F.id, { date: addDays(firstDay(addMonths(p0, 1)), -1), reason: 'Chủ hàng thu hẹp kinh doanh' });
  addCharge(ctx, actor, B.id, { clientKey: k(), kind: 'charge', name: 'Dán nhãn, quấn màng pallet', amount: 350_000, note: '' });
  addSharedCost(ctx, actor, { clientKey: k(), warehouseId: w1.id, name: 'Điện chiếu sáng chung, PCCC', amount: 1_200_000, method: 'qty', note: `Tháng ${p1.slice(5)}/${p1.slice(0, 4)}` });
  setMaintenance(ctx, actor, slots['B3']!, { on: true, note: 'Sửa thanh giằng kệ' });
  saveTicket(ctx, actor, null, { slotId: slots['B3']!, contractId: null, type: 'maintenance', title: 'Thanh giằng kệ bị cong', note: '', status: 'doing', cost: 0, chargeCustomer: false, compensation: 0 });
  saveTicket(ctx, actor, null, { slotId: slots['M1']!, contractId: D.id, type: 'damage', title: 'Dập 3 thùng rau khi bốc xếp', note: 'Đã chụp ảnh, chủ hàng đồng ý mức bồi thường', status: 'done', cost: 0, chargeCustomer: false, compensation: 450_000 });
  const g = gateIn(ctx, actor, { clientKey: k(), warehouseId: w1.id, contractId: C.id, person: 'Lê Văn Xuất', idNo: '', vehicle: '51C-111.11', purpose: 'Lấy hàng giao đại lý', note: '' });
  gateOut(ctx, actor, g.id);
  gateIn(ctx, actor, { clientKey: k(), warehouseId: w1.id, contractId: null, person: 'Thợ sửa kệ', idNo: '', vehicle: '', purpose: 'Sửa kệ ô B3', note: '' });
  void G;
  ctx.audit(actor, 'demo.seed', null, null, null);
  ctx.notify('slots', 'contracts', 'invoices', 'catalog', 'movements', 'gate');
  return { slots: Object.keys(slots).length, contracts: 9 };
}
