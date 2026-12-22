// SPDX-License-Identifier: GPL-3.0-or-later
// Excel phiếu nhập / xuất hằng ngày (khuôn Excel đơn hàng của các app HOLO): tùy chọn sao lưu, mặc định bật, giữ 5 bản gần nhất.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../apps/server/src/core/context.ts';
import { dayTimeToMs, type ContractDto, type MovementDto } from '../packages/shared/src/index.ts';
import { exportOrdersExcel, ordersExcelDir, runDailyOrdersExcel } from '../apps/server/src/app/ordersExcel.ts';
import { Client, makeApp, setupOwner } from './helpers.ts';

const DAY = 86_400_000;
const TZ = 'Asia/Ho_Chi_Minh';
// exceljs là phụ thuộc của apps/server, nạp từ đó để đọc lại file đã xuất.
const ExcelJS = createRequire(new URL('../apps/server/package.json', import.meta.url))('exceljs') as typeof import('exceljs');
let seq = 0;
const key = () => `test-key-${++seq}-xxxxxxxx`;
let tmp: string;
let app: FastifyInstance;
let ctx: AppContext;
let c: Client;
let clock = 0;

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-xl-'));
  process.env.WH_BACKUP_DIR = tmp;
  clock = dayTimeToMs('2026-12-14', '10:00', TZ);
  ({ app, ctx } = await makeApp(() => clock));
  c = await setupOwner(app);
  await c.ok('PUT', '/shop', { name: 'Kho Thử', timezone: TZ });
});
afterEach(async () => {
  await app.close();
  delete process.env.WH_BACKUP_DIR;
  fs.rmSync(tmp, { recursive: true, force: true });
});

/** Hợp đồng ô A1; phiếu nhập 120 kiện + 2 lượt xe nâng, phiếu xuất chờ giao 20 kiện, một phiếu nhập bị hủy. */
async function makeDay() {
  const w = (await c.ok<{ id: string }>('POST', '/warehouses', { name: 'Kho A' })).id;
  const z = (await c.ok<{ id: string }>('POST', '/zones', { warehouseId: w, name: 'Dãy A' })).id;
  const s = (await c.ok<{ id: string }>('POST', '/slots', { zoneId: z, name: 'A1', unit: 'm2', capacity: 100, price: 100_000 })).id;
  const ct = await c.ok<ContractDto>('POST', '/contracts', {
    clientKey: key(),
    slotId: s,
    customer: { fullName: 'Công ty TNHH Thử Một', idType: 'tax', idNo: '0300000001', phone: '0900000001' },
    qty: 60,
    unitPrice: 100_000,
    goods: 'Hàng gia dụng',
    startDate: '2026-12-01',
    endDate: '2027-11-30',
    deposit: 0,
    services: [],
  });
  const mv = (extra: Record<string, unknown>) => c.ok<MovementDto>('POST', '/movements', { clientKey: key(), contractId: ct.id, date: '2026-12-14', packages: 0, pallets: 0, ...extra });
  const pn = await mv({ kind: 'in', packages: 120, pallets: 6, lot: 'LÔ-01', requestedBy: 'Tài xế Nguyễn', handling: [{ index: 0, trips: 2 }] });
  const px = await mv({ kind: 'out', packages: 20, requestedBy: 'Công ty TNHH Thử Một', confirmNow: false });
  const bad = await mv({ kind: 'in', packages: 5 });
  await c.ok('POST', `/movements/${bad.id}/void`, { reason: 'Lập nhầm' });
  return { pn, px };
}

describe('Excel phiếu nhập / xuất hằng ngày', () => {
  it('mặc định bật; hôm nay chưa xuất, qua ngày thì xuất đúng 1 file có số liệu đúng; chạy lại không xuất trùng', async () => {
    expect((await c.ok('GET', '/backups/orders-excel')).enabled).toBe(true);
    const { pn, px } = await makeDay();
    expect(await runDailyOrdersExcel(ctx)).toEqual([]); // ngày đang làm chưa xuất
    clock += DAY;
    expect(await runDailyOrdersExcel(ctx)).toEqual(['DonHang_2026-12-14.xlsx']);
    expect(await runDailyOrdersExcel(ctx)).toEqual([]);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(ordersExcelDir(ctx), 'DonHang_2026-12-14.xlsx'));
    const ws = wb.getWorksheet('Phiếu nhập xuất')!;
    expect(ws.rowCount).toBe(4);
    const r = ws.getRow(2);
    expect(r.getCell(1).value).toBe(pn.code);
    expect(r.getCell(2).value).toBe('Nhập');
    expect(r.getCell(3).value).toBe('Đã thực hiện');
    expect(r.getCell(4).value).toMatch(/^10:00 14\/12\/2026$/);
    expect(r.getCell(7).value).toBe('Công ty TNHH Thử Một');
    expect(r.getCell(9).value).toBe('Kho A · Dãy A · A1');
    expect(r.getCell(10).value).toBe(120);
    expect(r.getCell(13).value).toBe('LÔ-01');
    expect(r.getCell(18).value).toBe(160_000);
    expect(ws.getColumn(18).numFmt).toBe('#,##0');
    expect(ws.getRow(3).getCell(1).value).toBe(px.code);
    expect(ws.getRow(3).getCell(3).value).toBe('Chờ giao');
    expect(ws.getRow(4).getCell(3).value).toBe('Đã hủy');
    expect(ws.getRow(4).getCell(20).value).toBe('Lập nhầm');
    const fee = wb.getWorksheet('Phí bốc xếp')!;
    expect(fee.rowCount).toBe(2);
    expect(fee.getRow(2).getCell(4).value).toBe('Xe nâng');
    expect(fee.getRow(2).getCell(5).value).toBe(2);
    expect(fee.getRow(2).getCell(7).value).toBe(160_000);
  });

  it('API liệt kê và tải về; người không có quyền cài đặt bị chặn; tên file lạ bị chặn', async () => {
    await makeDay();
    clock += DAY;
    await runDailyOrdersExcel(ctx);
    c = new Client(app);
    await c.login('owner', 'owner12345'); // phiên cũ có thể hết hạn sau khi đồng hồ qua ngày
    const list = await c.ok('GET', '/backups/orders-excel');
    expect(list.keep).toBe(5);
    expect(list.items.map((f: { name: string }) => f.name)).toEqual(['DonHang_2026-12-14.xlsx']);
    const dl = await c.req('GET', '/backups/orders-excel/DonHang_2026-12-14.xlsx/download');
    expect(dl.statusCode).toBe(200);
    expect(dl.headers['content-type']).toContain('spreadsheetml');
    expect((await c.req('GET', '/backups/orders-excel/..%2Fwarehouse.db/download')).statusCode).toBe(422);
    // Mật khẩu chỉ dùng trong test (cơ sở dữ liệu tạm trong bộ nhớ)
    await c.ok('POST', '/users', { username: 'quanly', fullName: 'Quản lý', role: 'manager', password: 'manager-test-1' });
    const m = new Client(app);
    await m.login('quanly', 'manager-test-1');
    expect((await m.req('GET', '/backups/orders-excel')).statusCode).toBe(403);
    expect((await m.req('GET', '/backups/orders-excel/DonHang_2026-12-14.xlsx/download')).statusCode).toBe(403);
    expect((await m.req('PUT', '/backups/orders-excel', { enabled: false })).statusCode).toBe(403);
  });

  it('giữ 5 bản gần nhất, không xóa file khác', async () => {
    await makeDay();
    const dir = ordersExcelDir(ctx);
    for (let d = 1; d <= 6; d++) fs.writeFileSync(path.join(dir, `DonHang_2026-12-0${d}.xlsx`), 'x');
    fs.writeFileSync(path.join(dir, 'ghi-chu.txt'), 'không phải file Excel phiếu, không được xóa');
    expect(await exportOrdersExcel(ctx, '2026-12-14')).toBe('DonHang_2026-12-14.xlsx');
    const kept = fs.readdirSync(dir).filter((f) => f.startsWith('DonHang_')).sort();
    expect(kept).toEqual(['DonHang_2026-12-03.xlsx', 'DonHang_2026-12-04.xlsx', 'DonHang_2026-12-05.xlsx', 'DonHang_2026-12-06.xlsx', 'DonHang_2026-12-14.xlsx']);
    expect(fs.existsSync(path.join(dir, 'ghi-chu.txt'))).toBe(true);
  });

  it('ngày không có phiếu không tạo file; tắt tùy chọn thì không xuất; máy tắt nhiều ngày xuất bù', async () => {
    expect(await exportOrdersExcel(ctx, '2026-12-14')).toBeNull();
    expect((await c.ok('PUT', '/backups/orders-excel', { enabled: false })).enabled).toBe(false);
    expect((await c.ok('GET', '/backups/orders-excel')).enabled).toBe(false);
    await makeDay();
    clock += DAY;
    expect(await runDailyOrdersExcel(ctx)).toEqual([]);
    expect(fs.readdirSync(ordersExcelDir(ctx))).toEqual([]);
    ctx.setSetting('backupOrdersExcel', true);
    clock += 3 * DAY;
    expect(await runDailyOrdersExcel(ctx)).toEqual(['DonHang_2026-12-14.xlsx']);
  });
});
