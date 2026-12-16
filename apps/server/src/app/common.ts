// SPDX-License-Identifier: GPL-3.0-or-later
// Hàm dùng chung cho nghiệp vụ kho cho thuê: sinh mã, khóa chống gửi trùng, thiết lập lập hóa đơn, ngày theo múi giờ.
import { DEFAULT_BILLING, type BillingSettings } from '@warehouse/shared';
import type { AppContext } from '../core/context.ts';
import type { Row } from '../db/database.ts';
import { getShop, shopDay } from './shop.ts';

/** Số thứ tự tăng dần theo ngày cho một loại mã. Nằm trong transaction gọi ngoài. */
export function nextDailySeq(ctx: AppContext, scope: string, day: string): number {
  const key = `seq:${scope}:${day}`;
  const cur = Number(ctx.getMeta(key) ?? '0') + 1;
  ctx.setMeta(key, String(cur));
  return cur;
}

/** Mã hiển thị: tiền tố + yyMMdd + 4 số, vd HT2612160007. */
export function genCode(prefix: string, day: string, seq: number): string {
  return `${prefix}${day.slice(2).replace(/-/g, '')}${String(seq).padStart(4, '0')}`;
}

/** Sinh mã chứng từ trong ngày: HT (hợp đồng), HD (hóa đơn), PT (phiếu thu), PC (phiếu chi), PN / PX (phiếu nhập / xuất hàng). */
export function newCode(ctx: AppContext, prefix: 'HT' | 'HD' | 'PT' | 'PC' | 'PN' | 'PX'): string {
  const day = shopDay(ctx);
  return genCode(prefix, day, nextDailySeq(ctx, prefix, day));
}

export function getBilling(ctx: AppContext): BillingSettings {
  return { ...DEFAULT_BILLING, ...ctx.getSetting<Partial<BillingSettings>>('billing', {}) };
}

export const tz = (ctx: AppContext) => getShop(ctx).timezone || undefined;
export const today = (ctx: AppContext) => shopDay(ctx);

export const userName = (ctx: AppContext, id: string | null | undefined) =>
  id ? ((ctx.db.get<Row>('SELECT full_name FROM users WHERE id = ?', id)?.full_name as string) ?? '') : '';

/** Khóa chống gửi trùng cho thao tác một lần (lập hóa đơn hàng loạt, thanh lý, chuyển vị trí…). */
export function seenKey(ctx: AppContext, scope: string, key: string): string | null {
  return ctx.getMeta(`ck:${scope}:${key}`);
}
export function markKey(ctx: AppContext, scope: string, key: string, value: string): void {
  ctx.setMeta(`ck:${scope}:${key}`, value);
}

/** Lỗi dùng để hủy transaction khi chỉ xem trước (thanh lý). */
export class Rollback extends Error {
  constructor(readonly value: unknown) {
    super('rollback');
  }
}
