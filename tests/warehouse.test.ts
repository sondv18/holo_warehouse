// SPDX-License-Identifier: GPL-3.0-or-later
// Lõi kho cho thuê: ô kho (m² / pallet) cho thuê từng phần, hợp đồng theo kỳ, phiếu nhập / xuất, bốc xếp,
// ra vào kho, điện công tơ riêng, hóa đơn, sự cố, thanh lý. Test đặt tên theo mã quy tắc BR ở docs/02-dac-ta.md.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type {
  ContractDto,
  DashboardDto,
  GateLogDto,
  GenerateResultDto,
  InvoiceDto,
  InvoiceListItemDto,
  MovementDto,
  SettlementDto,
  ShiftDto,
  SlotMapDto,
} from '../packages/shared/src/index.ts';
import { dayTimeToMs } from '../packages/shared/src/index.ts';
import { Client, makeApp, setupOwner } from './helpers.ts';

const TZ = 'Asia/Ho_Chi_Minh';
const at = (day: string, hm = '10:00') => dayTimeToMs(day, hm, TZ);

let clock = 0;
let app: FastifyInstance;
let c: Client;
let wId: string;
/** s1: 100 m² · s2: 50 m² · s3: 30 m² (công tơ riêng) · p1: 20 pallet */
let s1: string;
let s2: string;
let s3: string;
let p1: string;
let svc: { guard: string; insure: string; shelf: string };
let keySeq = 0;
const key = () => `test-key-${++keySeq}-xxxxxxxx`;

const company = (name: string, idNo: string) => ({ fullName: name, idType: 'tax', idNo, phone: '0900' + idNo.slice(-6) });

beforeEach(async () => {
  clock = at('2026-12-16');
  ({ app } = await makeApp(() => clock));
  c = await setupOwner(app);
  await c.ok('PUT', '/shop', { name: 'Kho Thử', timezone: TZ });
  wId = (await c.ok<{ id: string }>('POST', '/warehouses', { name: 'Kho A' })).id;
  const zone = await c.ok<{ id: string }>('POST', '/zones', { warehouseId: wId, name: 'Dãy A' });
  const slot = async (name: string, unit: string, capacity: number, price: number) => (await c.ok<{ id: string }>('POST', '/slots', { zoneId: zone.id, name, unit, capacity, price })).id;
  s1 = await slot('A1', 'm2', 100, 100_000);
  s2 = await slot('A2', 'm2', 50, 120_000);
  s3 = await slot('A3', 'm2', 30, 150_000);
  p1 = await slot('P1', 'pallet', 20, 300_000);
  svc = {
    guard: (await c.ok<{ id: string }>('POST', '/services', { name: 'Bảo vệ', price: 500_000, chargeBy: 'contract' })).id,
    insure: (await c.ok<{ id: string }>('POST', '/services', { name: 'Bảo hiểm hàng', unit: 'm²', price: 2_000, chargeBy: 'unit' })).id,
    shelf: (await c.ok<{ id: string }>('POST', '/services', { name: 'Thuê kệ', unit: 'kệ', price: 150_000, chargeBy: 'qty' })).id,
  };
});
afterEach(() => app.close());

/** Hợp đồng mặc định: 60 m² ở A1 × 100.000 = 6.000.000/tháng, cọc 6.000.000 thu tiền mặt. */
function contractReq(extra: Record<string, unknown> = {}) {
  return c.req('POST', '/contracts', {
    clientKey: key(),
    slotId: s1,
    customer: company('Công ty TNHH Thử Một', '0300000001'),
    qty: 60,
    unitPrice: 100_000,
    goods: 'Hàng gia dụng đóng thùng',
    startDate: '2026-12-01',
    endDate: '2027-11-30',
    deposit: 6_000_000,
    services: [],
    depositPaid: { method: 'cash', amount: 6_000_000 },
    ...extra,
  });
}
async function contract(extra: Record<string, unknown> = {}): Promise<ContractDto> {
  const r = await contractReq(extra);
  if (r.statusCode !== 200) throw new Error(r.body);
  return r.json();
}
const metered = (extra: Record<string, unknown> = {}) =>
  contract({ slotId: s3, customer: company('Công ty Lạnh', '0300000009'), qty: 30, unitPrice: 150_000, metered: true, openElectric: 1000, depositPaid: null, ...extra });
const read = (readOn: string, items: [string, number][]) => c.ok<{ saved: number; skipped: unknown[] }>('POST', '/meters', { clientKey: key(), readOn, items: items.map(([contractId, value]) => ({ contractId, value })) });
const gen = (period: string, extra: Record<string, unknown> = {}) => c.ok<GenerateResultDto>('POST', '/invoices/generate', { clientKey: key(), period, ...extra });
const inv = (id: string) => c.ok<InvoiceDto>('GET', `/invoices/${id}`);
const sumKind = (i: InvoiceDto, k: string) => i.lines.filter((l) => l.kind === k).reduce((n, l) => n + l.amount, 0);
const move = (contractId: string, kind: 'in' | 'out', extra: Record<string, unknown> = {}) =>
  c.req('POST', '/movements', { clientKey: key(), contractId, kind, date: '2026-12-16', packages: 0, pallets: 0, ...extra });
async function moveOk(contractId: string, kind: 'in' | 'out', extra: Record<string, unknown> = {}): Promise<MovementDto> {
  const r = await move(contractId, kind, extra);
  if (r.statusCode !== 200) throw new Error(r.body);
  return r.json();
}
const map = () => c.ok<SlotMapDto>('GET', '/map');
const slotOf = (m: SlotMapDto, name: string) => m.warehouses[0]!.zones[0]!.slots.find((x) => x.name === name)!;

async function userClient(role: string): Promise<Client> {
  await c.ok('POST', '/users', { username: role, fullName: role, role, password: 'password123' });
  const u = new Client(app);
  await u.login(role, 'password123');
  return u;
}

describe('ô kho & hợp đồng', () => {
  it('BR-01 nhiều chủ hàng chung một ô, tổng lượng thuê không vượt sức chứa; báo trả mặt bằng thì nhận được hợp đồng nối tiếp', async () => {
    const a = await contract();
    expect(a.code).toMatch(/^HT261216\d{4}$/);
    expect(a.rent).toBe(6_000_000);
    expect(a.depositHeld).toBe(6_000_000);
    // tiền cọc là tiền giữ hộ, không tính vào Đã thu trong tháng (khớp Thực thu ở báo cáo)
    expect(await c.ok('GET', '/dashboard')).toMatchObject({ collectedThisMonth: 0, depositHeld: 6_000_000 });
    await contract({ customer: company('Công ty Hai', '0300000002'), qty: 40, depositPaid: null });
    const over = await contractReq({ customer: company('Công ty Ba', '0300000003'), qty: 0.5, depositPaid: null });
    expect(over.statusCode).toBe(409);
    expect(over.json().code).toBe('OVER_CAPACITY');
    expect(over.json().details?.free ?? 0).toBe(0);
    await c.ok('POST', `/contracts/${a.id}/move-out-notice`, { date: '2027-01-31', reason: 'Chủ hàng thu hẹp kho' });
    expect((await contractReq({ customer: company('Công ty Ba', '0300000003'), qty: 60, startDate: '2027-01-15', depositPaid: null })).json().code).toBe('OVER_CAPACITY');
    const b = await contract({ customer: company('Công ty Ba', '0300000003'), qty: 60, startDate: '2027-02-01', endDate: '2028-01-31', depositPaid: null });
    expect(b.phase).toBe('upcoming');
    // Lùi ngày trả mặt bằng sẽ chồng lên hợp đồng đã nhận chỗ → chặn
    expect((await c.req('POST', `/contracts/${a.id}/move-out-notice`, { date: '2027-02-15', reason: 'Đổi ý' })).json().code).toBe('OVER_CAPACITY');
  });

  it('BR-02 lượng thuê làm tròn theo đơn vị: m² một số lẻ, pallet số nguyên; tiền thuê = lượng × đơn giá', async () => {
    const a = await contract({ qty: 12.34 });
    expect(a.qty).toBe(12.3);
    expect(a.rent).toBe(1_230_000);
    const p = await contract({ slotId: p1, customer: company('Công ty Pallet', '0300000004'), qty: 3.6, unitPrice: 300_000, depositPaid: null });
    expect(p.qty).toBe(4);
    expect(p.unit).toBe('pallet');
    expect(p.rent).toBe(1_200_000);
  });

  it('BR-03 ô bảo trì không lập hợp đồng mới', async () => {
    await c.ok('POST', `/slots/${s1}/maintenance`, { on: true, note: 'Sửa mái' });
    expect((await contractReq()).json().code).toBe('SLOT_MAINTENANCE');
  });

  it('BR-04 trạng thái ô suy ra: trống, còn chỗ, đầy, sắp bắt đầu, báo trả mặt bằng, bảo trì', async () => {
    const a = await contract();
    await contract({ slotId: s2, customer: company('Công ty Hai', '0300000002'), qty: 50, unitPrice: 120_000, depositPaid: null });
    await contract({ slotId: p1, customer: company('Công ty Ba', '0300000003'), qty: 5, unitPrice: 300_000, startDate: '2026-12-20', depositPaid: null });
    await c.ok('POST', `/slots/${s3}/maintenance`, { on: true, note: 'Sửa máy lạnh' });
    let m = await map();
    expect(Object.fromEntries(m.warehouses[0]!.zones[0]!.slots.map((r) => [r.name, r.status]))).toEqual({ A1: 'partial', A2: 'full', A3: 'maintenance', P1: 'upcoming' });
    expect(slotOf(m, 'A1').fill).toBe(60);
    expect(slotOf(m, 'A1').free).toBe(40);
    await c.ok('POST', `/contracts/${a.id}/move-out-notice`, { date: '2026-12-31', reason: 'Trả bớt' });
    m = await map();
    expect(slotOf(m, 'A1').status).toBe('leaving');
    await c.ok('POST', `/slots/${s3}/maintenance`, { on: false, note: '' });
    expect(slotOf(await map(), 'A3').status).toBe('vacant');
  });

  it('BR-29 sức chứa ô không giảm dưới lượng đang cho thuê; không đổi đơn vị khi đang có hợp đồng', async () => {
    const zoneId = (await c.ok<{ zoneId: string }[]>('GET', '/slots'))[0]!.zoneId;
    await contract();
    const base = { zoneId, name: 'A1', unit: 'm2', capacity: 50, price: 100_000 };
    expect((await c.req('PUT', `/slots/${s1}`, base)).json().code).toBe('CAPACITY_BELOW_LEASED');
    expect((await c.req('PUT', `/slots/${s1}`, { ...base, capacity: 100, unit: 'pallet' })).json().code).toBe('SLOT_HAS_CONTRACT');
    await c.ok('PUT', `/slots/${s1}`, { ...base, capacity: 60 });
    expect(slotOf(await map(), 'A1').status).toBe('full');
  });

  it('BR-16 gia hạn: ngày hết hạn mới phải sau ngày cũ, có nhật ký', async () => {
    const a = await contract();
    expect((await c.req('POST', `/contracts/${a.id}/renew`, { endDate: '2027-06-30', reason: 'Gia hạn' })).statusCode).toBe(422);
    const r = await c.ok<ContractDto>('POST', `/contracts/${a.id}/renew`, { endDate: '2028-11-30', reason: 'Gia hạn 1 năm' });
    expect(r.endDate).toBe('2028-11-30');
    const audit = await c.ok<{ action: string }[]>('GET', `/audit?entityId=${a.id}`);
    expect(audit.some((x) => x.action === 'contract.renew')).toBe(true);
  });

  it('BR-21 máy chủ kiểm quyền theo vai trò', async () => {
    const staff = await userClient('staff');
    expect((await staff.req('POST', '/contracts', { clientKey: key(), slotId: s1, customer: company('A', '1'), qty: 1, unitPrice: 1, startDate: '2026-12-01', endDate: '2027-11-30' })).statusCode).toBe(403);
    const a = await contract();
    expect((await staff.req('POST', '/invoices/generate', { clientKey: key(), period: '2026-12' })).statusCode).toBe(403);
    // Thủ kho lập được phiếu nhập và ghi ra vào
    expect((await staff.req('POST', '/movements', { clientKey: key(), contractId: a.id, kind: 'in', date: '2026-12-16', packages: 5 })).statusCode).toBe(200);
    const acc = await userClient('accountant');
    expect((await acc.req('POST', '/movements', { clientKey: key(), contractId: a.id, kind: 'in', date: '2026-12-16', packages: 5 })).statusCode).toBe(403);
    expect((await acc.req('POST', '/gate', { clientKey: key(), warehouseId: wId, person: 'Ai đó' })).statusCode).toBe(403);
    expect((await acc.req('POST', `/contracts/${a.id}/terminate`, { clientKey: key(), date: '2026-12-20' })).statusCode).toBe(403);
    expect((await acc.req('GET', '/reports/summary?from=2026-12&to=2026-12')).statusCode).toBe(200);
  });

  it('BR-14 lập hợp đồng gửi lại cùng mã không tạo trùng', async () => {
    const k = key();
    const a = await contract({ clientKey: k });
    const b = await contract({ clientKey: k });
    expect(b.id).toBe(a.id);
    expect(b.depositHeld).toBe(6_000_000);
    expect(slotOf(await map(), 'A1').leased).toBe(60);
  });
});

describe('phiếu nhập / xuất, bốc xếp, ra vào', () => {
  it('BR-23 phiếu nhập / xuất chỉ đếm kiện / pallet; người yêu cầu xuất phải là chủ hàng hoặc người được ủy quyền; không xuất quá số đang gửi', async () => {
    const a = await contract({ contacts: [{ fullName: 'Trần Văn Kho', phone: '0911000001', idNo: '001090000001' }] });
    const pn = await moveOk(a.id, 'in', { packages: 120, pallets: 6, lot: 'LÔ-01', requestedBy: 'Tài xế Nguyễn' });
    expect(pn.code).toMatch(/^PN261216\d{4}$/);
    expect(pn.status).toBe('done');
    expect((await move(a.id, 'out', { packages: 10, requestedBy: 'Người lạ' })).json().code).toBe('NOT_AUTHORIZED');
    expect((await move(a.id, 'out', { packages: 200, requestedBy: 'Công ty TNHH Thử Một' })).json().code).toBe('OUT_EXCEEDS_STOCK');
    // Phiếu xuất chờ giao vẫn giữ chỗ trong số đang gửi
    const px = await moveOk(a.id, 'out', { packages: 100, pallets: 5, requestedBy: 'tran van kho', confirmNow: false });
    expect(px.code).toMatch(/^PX/);
    expect(px.status).toBe('pending');
    expect((await move(a.id, 'out', { packages: 30, requestedBy: 'Trần Văn Kho' })).json().code).toBe('OUT_EXCEEDS_STOCK');
    let ct = await c.ok<ContractDto>('GET', `/contracts/${a.id}`);
    expect(ct.goodsBalance).toEqual({ packages: 120, pallets: 6 });
    await c.ok('POST', `/movements/${px.id}/confirm`, { handedTo: 'Trần Văn Kho', conditionNote: 'Nguyên đai' });
    ct = await c.ok<ContractDto>('GET', `/contracts/${a.id}`);
    expect(ct.goodsBalance).toEqual({ packages: 20, pallets: 1 });
    expect(ct.movements).toHaveLength(2);
    // Hủy phiếu nhập khi hàng đã xuất bị chặn
    expect((await c.req('POST', `/movements/${pn.id}/void`, { reason: 'Nhầm' })).json().code).toBe('MOVEMENT_USED');
    // Người được ủy quyền hết hiệu lực thì không yêu cầu xuất được nữa
    await c.ok('POST', `/contacts/${ct.contacts[0]!.id}/leave`, { toDate: '2026-12-15', reason: 'Nghỉ việc' });
    expect((await move(a.id, 'out', { packages: 1, requestedBy: 'Trần Văn Kho' })).json().code).toBe('NOT_AUTHORIZED');
    const list = await c.ok<MovementDto[]>('GET', '/movements?q=lo-01');
    expect(list.map((m) => m.code)).toEqual([pn.code]);
    const csv = await c.req('GET', '/movements/export');
    expect(csv.body.startsWith('﻿')).toBe(true);
  });

  it('BR-25 phí bốc xếp / xe nâng theo lượt chốt vào phiếu, vào hóa đơn kỳ tới; hủy phiếu bỏ phí chưa lập hóa đơn', async () => {
    const a = await contract();
    const m = await moveOk(a.id, 'in', { packages: 50, handling: [{ index: 0, trips: 2 }, { index: 1, trips: 1 }] });
    expect(m.handling).toEqual([
      { name: 'Xe nâng', trips: 2, price: 80_000, amount: 160_000 },
      { name: 'Bốc xếp thủ công', trips: 1, price: 120_000, amount: 120_000 },
    ]);
    // Đổi biểu phí sau khi lập phiếu không đổi số đã chốt
    const b = await c.ok<Record<string, unknown>>('GET', '/billing');
    await c.ok('PUT', '/billing', { ...b, handling: [{ name: 'Xe nâng', price: 100_000 }] });
    const m2 = await moveOk(a.id, 'in', { packages: 10, handling: [{ index: 0, trips: 1 }] });
    const v = await c.ok<MovementDto>('POST', `/movements/${m2.id}/void`, { reason: 'Lập nhầm' });
    expect(v.status).toBe('void');
    const g = await gen('2026-12');
    const i = await inv(g.created[0]!.id);
    expect(sumKind(i, 'handling')).toBe(280_000);
    expect((await c.req('POST', `/movements/${m.id}/void`, { reason: 'Hủy' })).json().code).toBe('CHARGE_BILLED');
  });

  it('BR-31 pallet đang gửi không vượt số pallet đã thuê', async () => {
    const p = await contract({ slotId: p1, customer: company('Công ty Pallet', '0300000004'), qty: 10, unitPrice: 300_000, depositPaid: null });
    await moveOk(p.id, 'in', { pallets: 8 });
    const r = await move(p.id, 'in', { pallets: 3 });
    expect(r.json().code).toBe('PALLETS_OVER_LEASE');
    await moveOk(p.id, 'in', { pallets: 2, packages: 40 });
  });

  it('BR-26 sổ ra vào kho: ghi vào, gửi trùng không tạo thêm, ghi ra, lọc người đang ở trong', async () => {
    const a = await contract();
    const k = key();
    const g1 = await c.ok<GateLogDto>('POST', '/gate', { clientKey: k, warehouseId: wId, contractId: a.id, person: 'Lê Tài Xế', vehicle: '51C-123.45', purpose: 'Giao hàng' });
    const g2 = await c.ok<GateLogDto>('POST', '/gate', { clientKey: k, warehouseId: wId, contractId: a.id, person: 'Lê Tài Xế', vehicle: '51C-123.45', purpose: 'Giao hàng' });
    expect(g2.id).toBe(g1.id);
    expect(g1.customerName).toBe('Công ty TNHH Thử Một');
    expect(await c.ok<GateLogDto[]>('GET', '/gate?open=1')).toHaveLength(1);
    expect((await c.ok<DashboardDto>('GET', '/dashboard')).insideNow).toBe(1);
    clock += 3_600_000;
    const out = await c.ok<GateLogDto>('POST', `/gate/${g1.id}/out`, {});
    expect(out.outAt! - out.inAt).toBe(3_600_000);
    expect(await c.ok<GateLogDto[]>('GET', '/gate?open=1')).toHaveLength(0);
    expect(await c.ok<GateLogDto[]>('GET', '/gate?q=51c')).toHaveLength(1);
  });
});

describe('chỉ số điện & hóa đơn', () => {
  it('BR-05 chỉ số điện theo hợp đồng có công tơ riêng: không giảm; trùng kỳ bỏ qua; sửa có lý do; đã tính tiền thì không sửa', async () => {
    const plain = await contract();
    const e = await metered();
    const r0 = await read('2027-01-01', [[plain.id, 5]]);
    expect(r0.skipped).toHaveLength(1);
    const bad = await c.req('POST', '/meters', { clientKey: key(), readOn: '2027-01-01', items: [{ contractId: e.id, value: 900 }] });
    expect(bad.json().code).toBe('READING_DECREASE');
    await read('2027-01-01', [[e.id, 1100]]);
    expect((await read('2027-01-02', [[e.id, 1150]])).skipped).toHaveLength(1);
    const ct = await c.ok<ContractDto>('GET', `/contracts/${e.id}`);
    const m = ct.readings.find((r) => r.type === 'monthly')!;
    expect((await c.req('PUT', `/readings/${m.id}`, { value: 1120, reason: '' })).statusCode).toBe(422);
    await c.ok('PUT', `/readings/${m.id}`, { value: 1120, reason: 'Ghi nhầm' });
    clock = at('2027-01-02');
    await gen('2026-12');
    expect((await c.req('PUT', `/readings/${m.id}`, { value: 1130, reason: 'Sửa' })).json().code).toBe('READING_BILLED');
  });

  it('BR-06 BR-07 BR-08 hóa đơn kỳ: tiền thuê theo lượng × đơn giá, dịch vụ theo hợp đồng / đơn vị / số lượng, điện theo chỉ số', async () => {
    const a = await contract({
      services: [
        { serviceId: svc.guard, qty: 1 },
        { serviceId: svc.insure, qty: 1 },
        { serviceId: svc.shelf, qty: 3 },
      ],
    });
    const b = await contract({ slotId: s2, customer: company('Công ty Hai', '0300000002'), qty: 50, unitPrice: 120_000, startDate: '2026-12-17', endDate: '2027-12-16', depositPaid: null, services: [{ serviceId: svc.guard, qty: 1 }] });
    const e = await metered();
    clock = at('2027-01-02');
    await read('2027-01-01', [[e.id, 1120]]);
    const g = await gen('2026-12');
    expect(g.created).toHaveLength(3);
    const ia = await inv(g.created.find((x) => x.slotName === 'A1')!.id);
    expect(sumKind(ia, 'rent')).toBe(6_000_000);
    expect(sumKind(ia, 'service')).toBe(500_000 + 2_000 * 60 + 150_000 * 3);
    expect(sumKind(ia, 'electric')).toBe(0);
    expect(ia.total).toBe(6_000_000 + 1_070_000);
    expect(ia.dueDate).toBe('2027-01-07');
    const ib = await inv(g.created.find((x) => x.slotName === 'A2')!.id);
    expect(sumKind(ib, 'rent')).toBe(Math.round((6_000_000 * 15) / 31));
    expect(sumKind(ib, 'service')).toBe(Math.round((500_000 * 15) / 31));
    const ie = await inv(g.created.find((x) => x.slotName === 'A3')!.id);
    expect(sumKind(ie, 'rent')).toBe(4_500_000);
    expect(sumKind(ie, 'electric')).toBe(120 * 3_500);
    const ca = await c.ok<ContractDto>('GET', `/contracts/${a.id}`);
    expect(ca.rentPaidThrough).toBe('2026-12-31');
    expect(ca.debt).toBe(ia.total);
    void b;
  });

  it('BR-07 BR-20 biểu giá điện bậc thang chốt vào hợp đồng; đổi biểu giá chỉ áp khi áp lại điều khoản', async () => {
    const tiered = { mode: 'tiered', price: 0, tiers: [{ upTo: 50, price: 2_000 }, { upTo: 100, price: 2_500 }, { upTo: null, price: 3_000 }] };
    const cur = await c.ok<Record<string, unknown>>('GET', '/billing');
    expect((await c.req('PUT', '/billing', { ...cur, electric: { mode: 'tiered', tiers: [{ upTo: null, price: 1 }, { upTo: 5, price: 2 }] } })).statusCode).toBe(422);
    await c.ok('PUT', '/billing', { ...cur, electric: tiered });
    const e = await metered();
    await c.ok('PUT', '/billing', { ...cur, electric: { mode: 'flat', price: 4_000, tiers: [] } });
    clock = at('2027-01-02');
    await read('2027-01-01', [[e.id, 1120]]);
    const g = await gen('2026-12');
    expect(sumKind(await inv(g.created[0]!.id), 'electric')).toBe(50 * 2_000 + 50 * 2_500 + 20 * 3_000);
    await c.ok('POST', `/contracts/${e.id}/terms`, { cycleMonths: 1, dueDays: 5, services: [], applyCurrentTariffs: true, reason: 'Áp giá điện mới' });
    expect((await c.ok<ContractDto>('GET', `/contracts/${e.id}`)).tariffs.electric.mode).toBe('flat');
  });

  it('BR-09 BR-14 mỗi hợp đồng mỗi kỳ một hóa đơn; gửi trùng không tạo thêm; thiếu chỉ số điện thì cảnh báo', async () => {
    await metered();
    clock = at('2027-01-02');
    const k = key();
    const g1 = await c.ok<GenerateResultDto>('POST', '/invoices/generate', { clientKey: k, period: '2026-12' });
    const g1b = await c.ok<GenerateResultDto>('POST', '/invoices/generate', { clientKey: k, period: '2026-12' });
    expect(g1b.created.map((x) => x.id)).toEqual(g1.created.map((x) => x.id));
    expect(g1.warnings.map((w) => w.message)).toContain('Chưa chốt chỉ số điện');
    const g2 = await gen('2026-12');
    expect(g2.created).toHaveLength(0);
    expect(g2.skipped[0]!.reason).toBe('Đã có hóa đơn kỳ này');
    expect(await c.ok<InvoiceListItemDto[]>('GET', '/invoices')).toHaveLength(1);
  });

  it('BR-10 kỳ thanh toán 3 tháng: thu trước tiền thuê cả kỳ, điện vẫn hằng tháng', async () => {
    const e = await metered({ cycleMonths: 3, services: [{ serviceId: svc.guard, qty: 1 }] });
    const g = await gen('2026-12');
    const i = await inv(g.created[0]!.id);
    expect(sumKind(i, 'rent')).toBe(3 * 4_500_000);
    expect(sumKind(i, 'service')).toBe(3 * 500_000);
    clock = at('2027-01-02');
    await read('2027-01-01', [[e.id, 1100]]);
    const g2 = await gen('2027-01');
    const j = await inv(g2.created[0]!.id);
    expect(sumKind(j, 'rent')).toBe(0);
    expect(sumKind(j, 'electric')).toBe(100 * 3_500);
  });

  it('BR-11 phí chung chia đều theo hợp đồng hoặc theo lượng thuê, dồn phần lẻ; đã vào hóa đơn thì không bỏ', async () => {
    await contract();
    await contract({ customer: company('Công ty Hai', '0300000002'), qty: 40, depositPaid: null });
    await contract({ slotId: s2, customer: company('Công ty Ba', '0300000003'), qty: 50, unitPrice: 120_000, depositPaid: null });
    const s = await c.ok<{ id: string; allocations: { amount: number }[] }>('POST', '/shared-costs', { clientKey: key(), warehouseId: wId, name: 'Điện chiếu sáng chung', amount: 100_000, method: 'contract' });
    expect(s.allocations.map((x) => x.amount).sort()).toEqual([33_333, 33_333, 33_334]);
    const s2c = await c.ok<{ allocations: { amount: number }[] }>('POST', '/shared-costs', { clientKey: key(), warehouseId: wId, name: 'Bảo vệ chung', amount: 150_000, method: 'qty' });
    expect(s2c.allocations.map((x) => x.amount).sort((x, y) => x - y)).toEqual([40_000, 50_000, 60_000]);
    await gen('2026-12');
    expect((await c.req('POST', `/shared-costs/${s.id}/void`, { reason: 'Nhầm' })).json().code).toBe('SHARED_BILLED');
  });

  it('BR-12 thu từng phần, không vượt số còn nợ, trạng thái suy ra', async () => {
    await contract();
    const g = await gen('2026-12');
    const id = g.created[0]!.id;
    const total = (await inv(id)).total;
    let i = await c.ok<InvoiceDto>('POST', `/invoices/${id}/payments`, { clientKey: key(), method: 'cash', amount: 1_000_000 });
    expect(i.status).toBe('partial');
    expect(i.balance).toBe(total - 1_000_000);
    expect((await c.req('POST', `/invoices/${id}/payments`, { clientKey: key(), method: 'cash', amount: total })).statusCode).toBe(422);
    i = await c.ok<InvoiceDto>('POST', `/invoices/${id}/payments`, { clientKey: key(), method: 'transfer', amount: total - 1_000_000 });
    expect(i.status).toBe('paid');
    expect(i.payments.map((p) => p.code)).toEqual([expect.stringMatching(/^PT/), expect.stringMatching(/^PT/)]);
  });

  it('BR-13 điều chỉnh bằng chứng từ có lý do; hủy hóa đơn chỉ khi chưa thu, hóa đơn mới nhất', async () => {
    await contract();
    const g = await gen('2026-12');
    const id = g.created[0]!.id;
    const before = (await inv(id)).total;
    const staff = await userClient('staff');
    expect((await staff.req('POST', `/invoices/${id}/adjust`, { amount: -100_000, reason: 'Giảm' })).statusCode).toBe(403);
    const adj = await c.ok<InvoiceDto>('POST', `/invoices/${id}/adjust`, { amount: -100_000, reason: 'Giảm giá tháng đầu' });
    expect(adj.total).toBe(before - 100_000);
    expect(adj.adjustments[0]!.reason).toBe('Giảm giá tháng đầu');
    const g2 = await gen('2027-01');
    expect((await c.req('POST', `/invoices/${id}/void`, { reason: 'Lập lại' })).json().code).toBe('INVOICE_NOT_LAST');
    await c.ok('POST', `/invoices/${g2.created[0]!.id}/void`, { reason: 'Lập nhầm' });
    await c.ok('POST', `/invoices/${id}/payments`, { clientKey: key(), method: 'cash', amount: 10_000 });
    expect((await c.req('POST', `/invoices/${id}/void`, { reason: 'Lập lại' })).json().code).toBe('INVOICE_PAID');
    const g3 = await gen('2027-01');
    expect(sumKind(await inv(g3.created[0]!.id), 'rent')).toBe(6_000_000);
  });

  it('BR-15 đổi đơn giá theo ngày hiệu lực, không áp vào khoảng đã lập hóa đơn', async () => {
    const a = await contract();
    await gen('2026-12');
    expect((await c.req('POST', `/contracts/${a.id}/rent`, { effectiveFrom: '2026-12-20', unitPrice: 110_000, reason: 'Tăng giá' })).json().code).toBe('RENT_BILLED');
    const r = await c.ok<ContractDto>('POST', `/contracts/${a.id}/rent`, { effectiveFrom: '2027-01-16', unitPrice: 110_000, reason: 'Tăng giá theo thỏa thuận' });
    expect(r.rentSteps.at(-1)).toMatchObject({ unitPrice: 110_000, rent: 6_600_000 });
    const g = await gen('2027-01');
    const i = await inv(g.created[0]!.id);
    expect(i.lines.filter((l) => l.kind === 'rent')).toHaveLength(2);
    expect(sumKind(i, 'rent')).toBe(Math.round((6_000_000 * 15) / 31) + Math.round((6_600_000 * 16) / 31));
  });

  it('BR-24 nhắc hạn: hóa đơn quá hạn hiện ở tổng quan và bộ lọc', async () => {
    await contract();
    await gen('2026-12');
    clock = at('2026-12-28');
    const d = await c.ok<DashboardDto>('GET', '/dashboard');
    expect(d.overdueInvoices).toHaveLength(1);
    expect(d.overdueTotal).toBeGreaterThan(0);
    expect(await c.ok<InvoiceListItemDto[]>('GET', '/invoices?status=overdue')).toHaveLength(1);
  });

  it('BR-27 lưu quá hạn: hóa đơn không thu trước quá ngày hết hạn; sau đó thu theo tháng kèm phụ thu %', async () => {
    const cur = await c.ok<Record<string, unknown>>('GET', '/billing');
    await c.ok('PUT', '/billing', { ...cur, overduePct: 50 });
    const a = await contract({ endDate: '2026-12-20', cycleMonths: 3 });
    clock = at('2026-12-28');
    expect((await c.ok<ContractDto>('GET', `/contracts/${a.id}`)).phase).toBe('overdue');
    const g = await gen('2026-12');
    const i = await inv(g.created[0]!.id);
    expect(sumKind(i, 'rent')).toBe(Math.round((6_000_000 * 20) / 31));
    expect(sumKind(i, 'overdue')).toBe(0);
    clock = at('2027-01-02');
    const j = await inv((await gen('2027-01')).created[0]!.id);
    const rent = sumKind(j, 'rent');
    expect(rent).toBeGreaterThan(6_000_000);
    expect(sumKind(j, 'overdue')).toBe(Math.round(rent * 0.5));
  });
});

describe('sự cố, chuyển vị trí, thanh lý, hủy', () => {
  it('BR-28 sự cố hàng hư hỏng phải gắn hợp đồng; tính phí cho chủ hàng hoặc bồi thường trừ vào hóa đơn kế tiếp', async () => {
    const a = await contract();
    expect((await c.req('POST', '/tickets', { slotId: s1, type: 'damage', title: 'Dột mái làm ướt hàng' })).statusCode).toBe(422);
    const staff = await userClient('staff');
    expect((await staff.req('POST', '/tickets', { slotId: s1, contractId: a.id, type: 'damage', title: 'Ướt hàng', compensation: 450_000 })).statusCode).toBe(403);
    await c.ok('POST', '/tickets', { slotId: s1, contractId: a.id, type: 'damage', title: 'Dột mái làm ướt 3 thùng hàng', compensation: 450_000 });
    await c.ok('POST', '/tickets', { slotId: s1, contractId: a.id, type: 'maintenance', title: 'Chủ hàng làm hỏng kệ', cost: 200_000, chargeCustomer: true });
    const ct = await c.ok<ContractDto>('GET', `/contracts/${a.id}`);
    expect(ct.charges.map((x) => [x.kind, x.amount]).sort()).toEqual([
      ['compensation', -450_000],
      ['damage', 200_000],
    ]);
    const i = await inv((await gen('2026-12')).created[0]!.id);
    expect(sumKind(i, 'compensation')).toBe(-450_000);
    expect(sumKind(i, 'damage')).toBe(200_000);
    expect(i.total).toBe(6_000_000 - 250_000);
  });

  it('BR-17 chuyển vị trí: kiểm sức chứa ô mới, đổi lượng thuê, giữ đơn giá, giữ lịch sử', async () => {
    const a = await contract();
    expect((await c.req('POST', `/contracts/${a.id}/transfer`, { clientKey: key(), slotId: s2, date: '2026-12-10', reason: 'Sang ô nhỏ' })).json().code).toBe('OVER_CAPACITY');
    const t = await c.ok<ContractDto>('POST', `/contracts/${a.id}/transfer`, { clientKey: key(), slotId: s2, date: '2026-12-10', qty: 50, reason: 'Thu hẹp mặt bằng' });
    expect(t.slotName).toBe('A2');
    expect(t.qty).toBe(50);
    expect(t.rent).toBe(5_000_000);
    expect(t.slotHistory.map((h) => [h.slotName, h.qty])).toEqual([
      ['A1', 60],
      ['A2', 50],
    ]);
    const m = await map();
    expect(slotOf(m, 'A1').status).toBe('vacant');
    expect(slotOf(m, 'A2').status).toBe('full');
    const i = await inv((await gen('2026-12')).created[0]!.id);
    expect(sumKind(i, 'rent')).toBe(Math.round((6_000_000 * 9) / 31) + Math.round((5_000_000 * 22) / 31));
  });

  it('BR-18 thanh lý: hóa đơn thanh lý đến ngày trả mặt bằng, cấn trừ cọc, hoàn phần dư; xem trước khớp khi xác nhận', async () => {
    const a = await contract();
    const g = await gen('2026-12');
    await c.ok('POST', `/invoices/${g.created[0]!.id}/payments`, { clientKey: key(), method: 'cash', amount: 6_000_000 });
    clock = at('2027-01-15');
    const body = { clientKey: key(), date: '2027-01-15', damages: [{ name: 'Hỏng sàn epoxy', amount: 300_000 }], refundMethod: 'cash' };
    const pv = await c.ok<SettlementDto>('POST', `/contracts/${a.id}/terminate/preview`, body);
    const final = Math.round((6_000_000 * 15) / 31) + 300_000;
    expect(pv.finalInvoice!.total).toBe(final);
    expect(pv.depositApplied).toBe(final);
    expect(pv.refund).toBe(6_000_000 - final);
    expect(pv.debt).toBe(0);
    expect((await c.ok<ContractDto>('GET', `/contracts/${a.id}`)).status).toBe('active');
    const r = await c.ok<{ contract: ContractDto; settlement: SettlementDto }>('POST', `/contracts/${a.id}/terminate`, body);
    expect(r.settlement).toEqual(pv);
    expect(r.contract.status).toBe('ended');
    expect(r.contract.depositHeld).toBe(0);
    expect(slotOf(await map(), 'A1').status).toBe('vacant');
  });

  it('BR-18 thanh lý thiếu tiền cần ghi nợ có lý do; tiền thuê trả trước dư được hoàn trừ', async () => {
    const e = await metered({ deposit: 500_000, depositPaid: { method: 'cash', amount: 500_000 }, cycleMonths: 3 });
    const g = await gen('2026-12'); // thu trước tới 28/02
    await c.ok('POST', `/invoices/${g.created[0]!.id}/payments`, { clientKey: key(), method: 'transfer', amount: 13_500_000 });
    clock = at('2027-01-31');
    await c.login('owner', 'owner12345'); // phiên cũ hết hạn sau 30 ngày
    const base = { date: '2027-01-31', closeElectric: 1100, refundMethod: 'transfer' };
    const noReading = await c.req('POST', `/contracts/${e.id}/terminate`, { date: '2027-01-31', clientKey: key(), allowDebt: true, debtReason: 'x' });
    expect(noReading.statusCode).toBe(422);
    expect(noReading.json().message).toContain('chỉ số điện cuối');
    const pv = await c.ok<SettlementDto>('POST', `/contracts/${e.id}/terminate/preview`, { ...base, clientKey: key() });
    expect(pv.finalInvoice!.total).toBe(-4_500_000 + 350_000);
    expect(pv.refund).toBe(500_000 + 4_500_000 - 350_000);
    const big = { ...base, damages: [{ name: 'Hỏng dàn lạnh', amount: 8_000_000 }] };
    expect((await c.req('POST', `/contracts/${e.id}/terminate`, { ...big, clientKey: key() })).statusCode).toBe(422);
    const r2 = await c.ok<{ settlement: SettlementDto }>('POST', `/contracts/${e.id}/terminate`, { ...big, clientKey: key(), allowDebt: true, debtReason: 'Hẹn trả góp' });
    expect(r2.settlement.debt).toBe(8_000_000 + 350_000 - 4_500_000 - 500_000);
  });

  it('BR-30 thanh lý khi còn hàng theo phiếu nhập / xuất phải ghi lý do; còn phiếu xuất chờ giao thì chưa thanh lý', async () => {
    const a = await contract();
    await moveOk(a.id, 'in', { packages: 30 });
    const px = await moveOk(a.id, 'out', { packages: 10, requestedBy: 'Công ty TNHH Thử Một', confirmNow: false });
    const body = { date: '2026-12-16', refundMethod: 'cash' };
    expect((await c.req('POST', `/contracts/${a.id}/terminate`, { ...body, clientKey: key() })).json().code).toBe('PENDING_MOVEMENT');
    await c.ok('POST', `/movements/${px.id}/confirm`, { handedTo: 'Công ty TNHH Thử Một' });
    const pv = await c.ok<SettlementDto>('POST', `/contracts/${a.id}/terminate/preview`, { ...body, clientKey: key() });
    expect(pv.goodsLeft).toEqual({ packages: 20, pallets: 0 });
    expect((await c.req('POST', `/contracts/${a.id}/terminate`, { ...body, clientKey: key() })).json().code).toBe('GOODS_LEFT');
    const r = await c.ok<{ contract: ContractDto }>('POST', `/contracts/${a.id}/terminate`, { ...body, clientKey: key(), goodsReason: 'Chuyển hàng sang hợp đồng mới cùng chủ hàng' });
    expect(r.contract.status).toBe('ended');
  });

  it('BR-22 hủy hợp đồng trước ngày bắt đầu: hoàn một phần cọc, phần giữ lại thành hóa đơn phí hủy', async () => {
    const a = await contract({ startDate: '2026-12-25', endDate: '2027-12-24' });
    const r = await c.ok<ContractDto>('POST', `/contracts/${a.id}/cancel`, { reason: 'Chủ hàng đổi ý', refundAmount: 4_000_000 });
    expect(r.status).toBe('cancelled');
    expect(r.depositHeld).toBe(0);
    expect(r.invoices[0]!.kind).toBe('forfeit');
    expect(r.invoices[0]!.total).toBe(2_000_000);
    expect(r.invoices[0]!.status).toBe('paid');
    await contract({ startDate: '2026-12-26', qty: 100, customer: company('Công ty X', '0300000099'), depositPaid: null });
  });

  it('BR-19 đóng ca: tiền mặt lệch phải ghi lý do', async () => {
    await c.ok('POST', '/shifts/open', { openingCash: 500_000 });
    await contract();
    const s = await c.ok<{ shift: ShiftDto }>('GET', '/shifts/current');
    expect(s.shift.expectedCash).toBe(500_000 + 6_000_000);
    expect((await c.req('POST', '/shifts/close', { countedCash: 6_400_000 })).statusCode).toBe(422);
    const done = await c.ok<ShiftDto>('POST', '/shifts/close', { countedCash: 6_400_000, note: 'Thiếu 100.000, đã báo chủ kho' });
    expect(done.diff).toBe(-100_000);
  });

  it('dữ liệu mẫu chạy trọn và báo cáo đọc được', async () => {
    const t = await makeApp(() => clock);
    await app.close();
    app = t.app;
    c = await setupOwner(app);
    await c.ok('PUT', '/shop', { name: 'Kho Thử', timezone: TZ });
    const r = await c.ok<{ slots: number }>('POST', '/demo/seed');
    expect(r.slots).toBe(12);
    const d = await c.ok<DashboardDto>('GET', '/dashboard');
    expect(d.activeContracts).toBeGreaterThan(5);
    expect(d.occupancy).toBeGreaterThan(0);
    const rep = await c.ok<{ invoiced: number; stockByCustomer: unknown[] }>('GET', '/reports/summary?from=2026-10&to=2026-12');
    expect(rep.invoiced).toBeGreaterThan(0);
    expect(rep.stockByCustomer.length).toBeGreaterThan(0);
    const csv = await c.req('GET', '/invoices/export?period=2026-11');
    expect(csv.body.startsWith('﻿')).toBe(true);
  });
});
