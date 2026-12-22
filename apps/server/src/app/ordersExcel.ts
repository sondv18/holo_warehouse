// SPDX-License-Identifier: GPL-3.0-or-later
// Xuất Excel danh sách đơn hằng ngày, cất cạnh bản sao lưu (tùy chọn trong Cài đặt › Cơ sở, mặc định bật).
// File Excel đọc được bằng Excel/Google Sheets mà không cần phần mềm: phòng khi máy hỏng hoặc cần đối chiếu nhanh.
//
// KHUÔN CHUNG cho các app HOLO (bản mẫu: HOLO POS): phần riêng của từng ngành chỉ là hàm dailyOrderSheets() bên dưới
// (đơn là gì, cột nào). Phần còn lại (lịch xuất, tên file, giữ 5 bản, tải về) giữ nguyên.
// App này chưa có thư mục sao lưu ngoài nên file chỉ nằm trong <thư mục sao lưu>/excel/.
import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { AppContext } from '../core/context.ts';
import { backupOptions } from '../core/backup.ts';
import { badRequest, notFound } from '../core/errors.ts';
import type { Row } from '../db/database.ts';
import { getShop, shopDay } from './shop.ts';

/** Số file Excel giữ lại. */
export const ORDERS_EXCEL_KEEP = 5;
/** Khi máy tắt nhiều ngày, lúc bật lại xuất bù tối đa từng này ngày gần nhất. */
const CATCH_UP_DAYS = ORDERS_EXCEL_KEEP;
const PREFIX = 'DonHang_';
const NAME_RE = /^DonHang_\d{4}-\d{2}-\d{2}\.xlsx$/;
const SETTING = 'backupOrdersExcel';
const META_LAST = 'orders_excel_last_day';

export interface SheetColumn {
  key: string;
  header: string;
  type?: 'text' | 'money' | 'number' | 'datetime';
}
export interface Sheet {
  title: string;
  columns: SheetColumn[];
  rows: Record<string, string | number | null | undefined>[];
}

export function ordersExcelEnabled(ctx: AppContext): boolean {
  return ctx.getSetting<boolean>(SETTING, true);
}
export function setOrdersExcelEnabled(ctx: AppContext, on: boolean): void {
  ctx.setSetting(SETTING, on);
}

export function ordersExcelDir(ctx: AppContext): string {
  const d = path.join(backupOptions(ctx.opts.dataDir).dir, 'excel');
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const fileName = (day: string) => `${PREFIX}${day}.xlsx`;
/** Cộng / trừ ngày trên lịch (yyyy-mm-dd), không phụ thuộc múi giờ. */
const addDays = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10);
};
/** Giờ dạng hh:mm dd/mm/yyyy theo múi giờ của cơ sở. */
function fmtTime(ctx: AppContext, ms: number | null | undefined): string {
  if (!ms) return '';
  const tz = getShop(ctx).timezone || undefined;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).formatToParts(ms);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${g('hour')}:${g('minute')} ${g('day')}/${g('month')}/${g('year')}`;
}

/**
 * PHẦN RIÊNG TỪNG APP: các trang tính cho một ngày làm việc của kho.
 * HOLO Warehouse: Phiếu nhập xuất (mỗi phiếu một dòng, theo ngày nhập / xuất của phiếu, cả phiếu chờ giao và phiếu đã hủy kèm lý do;
 * hàng hóa của phiếu là số kiện / pallet / kg / lô / mô tả vì app chỉ ghi nhận kiện, không quản tồn chi tiết)
 * + Phí bốc xếp (mỗi dòng phí bốc xếp / xe nâng của các phiếu đó).
 */
export function dailyOrderSheets(ctx: AppContext, day: string): Sheet[] {
  const status: Record<string, string> = { done: 'Đã thực hiện', pending: 'Chờ giao', void: 'Đã hủy' };
  const moves = ctx.db.all<Row>(
    `SELECT m.*, c.code AS contract_code, cu.full_name AS customer, cu.phone AS customer_phone,
            w.name AS warehouse, z.name AS zone, s.name AS slot, u.full_name AS creator
     FROM movements m JOIN contracts c ON c.id = m.contract_id JOIN customers cu ON cu.id = c.customer_id
          JOIN slots s ON s.id = m.slot_id JOIN zones z ON z.id = s.zone_id JOIN warehouses w ON w.id = z.warehouse_id
          LEFT JOIN users u ON u.id = m.created_by
     WHERE m.move_date = ? ORDER BY m.created_at`,
    day,
  );
  const fees = (m: Row) => {
    try {
      return JSON.parse(m.handling_json) as { name: string; trips: number; price: number; amount: number }[];
    } catch {
      return [];
    }
  };
  const kind = (m: Row) => (m.kind === 'in' ? 'Nhập' : 'Xuất');
  return [
    {
      title: 'Phiếu nhập xuất',
      columns: [
        { key: 'code', header: 'Số phiếu' },
        { key: 'kind', header: 'Loại' },
        { key: 'status', header: 'Trạng thái' },
        { key: 'createdAt', header: 'Giờ lập', type: 'datetime' },
        { key: 'confirmedAt', header: 'Giờ thực hiện', type: 'datetime' },
        { key: 'contract', header: 'Hợp đồng' },
        { key: 'customer', header: 'Chủ hàng' },
        { key: 'phone', header: 'Điện thoại' },
        { key: 'slot', header: 'Vị trí' },
        { key: 'packages', header: 'Số kiện', type: 'number' },
        { key: 'pallets', header: 'Số pallet', type: 'number' },
        { key: 'weight', header: 'Khối lượng (kg)', type: 'number' },
        { key: 'lot', header: 'Lô' },
        { key: 'description', header: 'Hàng hóa' },
        { key: 'requestedBy', header: 'Người giao / nhận hàng' },
        { key: 'handledBy', header: 'Người bốc xếp' },
        { key: 'vehicle', header: 'Xe' },
        { key: 'handling', header: 'Phí bốc xếp', type: 'money' },
        { key: 'creator', header: 'Người lập' },
        { key: 'note', header: 'Tình trạng / lý do hủy' },
      ],
      rows: moves.map((m) => ({
        code: m.code,
        kind: kind(m),
        status: status[m.status] ?? m.status,
        createdAt: fmtTime(ctx, m.created_at),
        confirmedAt: fmtTime(ctx, m.confirmed_at),
        contract: m.contract_code,
        customer: m.customer,
        phone: m.customer_phone,
        slot: `${m.warehouse} · ${m.zone} · ${m.slot}`,
        packages: m.packages,
        pallets: m.pallets,
        weight: m.weight_kg,
        lot: m.lot,
        description: m.description,
        requestedBy: m.requested_by,
        handledBy: m.handled_by,
        vehicle: m.vehicle,
        handling: fees(m).reduce((n, h) => n + h.amount, 0),
        creator: m.creator ?? '',
        note: m.status === 'void' ? m.void_reason : m.condition_note,
      })),
    },
    {
      title: 'Phí bốc xếp',
      columns: [
        { key: 'code', header: 'Số phiếu' },
        { key: 'kind', header: 'Loại phiếu' },
        { key: 'customer', header: 'Chủ hàng' },
        { key: 'name', header: 'Dịch vụ' },
        { key: 'trips', header: 'Số lượt', type: 'number' },
        { key: 'price', header: 'Đơn giá', type: 'money' },
        { key: 'amount', header: 'Thành tiền', type: 'money' },
        { key: 'status', header: 'Trạng thái phiếu' },
      ],
      rows: moves.flatMap((m) =>
        fees(m).map((h) => ({
          code: m.code,
          kind: kind(m),
          customer: m.customer,
          name: h.name,
          trips: h.trips,
          price: h.price,
          amount: h.amount,
          status: status[m.status] ?? m.status,
        })),
      ),
    },
  ];
}

async function sheetsToXlsx(sheets: Sheet[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.title.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = s.columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.type === 'money' || c.type === 'number' ? 14 : c.type === 'datetime' ? 18 : Math.max(14, c.header.length + 4),
      style: c.type === 'money' ? { numFmt: '#,##0' } : c.type === 'number' ? { numFmt: '#,##0.###' } : {},
    }));
    const h = ws.getRow(1);
    h.font = { bold: true };
    h.eachCell((c) => {
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    });
    for (const r of s.rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function prune(dir: string): void {
  const files = fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .reverse();
  for (const f of files.slice(ORDERS_EXCEL_KEEP)) fs.rmSync(path.join(dir, f), { force: true });
}

/** Ghi file Excel của một ngày yyyy-mm-dd (ghi đè nếu đã có). Ngày không có đơn thì không tạo file. Trả tên file hoặc null. */
export async function exportOrdersExcel(ctx: AppContext, day: string): Promise<string | null> {
  const sheets = dailyOrderSheets(ctx, day);
  if (sheets.every((s) => s.rows.length === 0)) return null;
  const name = fileName(day);
  const dir = ordersExcelDir(ctx);
  fs.writeFileSync(path.join(dir, name), await sheetsToXlsx(sheets));
  prune(dir);
  return name;
}

/**
 * Gọi định kỳ. Xuất các ngày đã kết thúc (theo múi giờ của cơ sở) chưa xuất, tối đa CATCH_UP_DAYS ngày gần nhất.
 * Ngày hôm nay chưa xuất vì còn đang làm.
 */
export async function runDailyOrdersExcel(ctx: AppContext): Promise<string[]> {
  if (!ordersExcelEnabled(ctx)) return [];
  const today = shopDay(ctx);
  const yesterday = addDays(today, -1);
  const last = ctx.getMeta(META_LAST) ?? '';
  if (last >= yesterday) return [];
  const done: string[] = [];
  for (let back = CATCH_UP_DAYS; back >= 1; back--) {
    const day = addDays(today, -back);
    if (day <= last) continue;
    const name = await exportOrdersExcel(ctx, day);
    if (name) done.push(name);
  }
  ctx.setMeta(META_LAST, yesterday);
  return done;
}

/** Kiểm tra mỗi giờ (cùng nhịp sao lưu hằng ngày). */
export function scheduleDailyOrdersExcel(ctx: AppContext, log: (msg: string, err?: unknown) => void): NodeJS.Timeout {
  const tick = () => {
    runDailyOrdersExcel(ctx).then(
      (files) => files.length && log(`orders excel ok: ${files.join(', ')}`),
      (e) => log('daily orders excel failed', e),
    );
  };
  setTimeout(tick, 90_000).unref();
  const t = setInterval(tick, 3600_000);
  t.unref();
  return t;
}

export function listOrdersExcel(ctx: AppContext): { name: string; size: number; createdAt: number }[] {
  const dir = ordersExcelDir(ctx);
  return fs
    .readdirSync(dir)
    .filter((f) => NAME_RE.test(f))
    .sort()
    .reverse()
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, size: st.size, createdAt: st.mtimeMs };
    });
}

export function readOrdersExcel(ctx: AppContext, name: string): Buffer {
  if (!NAME_RE.test(name)) throw badRequest('Tên file không hợp lệ');
  const f = path.join(ordersExcelDir(ctx), name);
  if (!fs.existsSync(f)) throw notFound('File');
  return fs.readFileSync(f);
}
