// SPDX-License-Identifier: GPL-3.0-or-later
// Dữ kiện cho checklist người mới, đọc từ API có sẵn (chỉ GET, không sửa server).
// Mỗi dữ kiện đọc riêng: lỗi/thiếu quyền => undefined (coi như chưa biết, việc đó chưa đánh dấu).
import { apiGet } from './adapter.ts';
import type { Facts, Viewer } from './types.ts';

async function safe<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

const some = (x: unknown): boolean | undefined => (Array.isArray(x) ? x.length > 0 : undefined);

export async function loadFacts(v: Viewer): Promise<Facts> {
  const view = v.permissions.includes('slot.view');
  const [shop, slots, customers, contracts, movements, invoices] = await Promise.all([
    safe(() => apiGet<{ phone?: string | null; address?: string | null }>('/shop')),
    safe(() => apiGet<unknown[]>('/slots')),
    view ? safe(() => apiGet<unknown[]>('/customers')) : undefined,
    view ? safe(() => apiGet<unknown[]>('/contracts?limit=1')) : undefined,
    view ? safe(() => apiGet<unknown[]>('/movements?limit=1')) : undefined,
    view ? safe(() => apiGet<unknown[]>('/invoices?limit=1')) : undefined,
  ]);
  return {
    storeInfo: shop ? !!(shop.phone?.trim() || shop.address?.trim()) : undefined,
    hasSlot: some(slots),
    hasCustomer: some(customers),
    hasContract: some(contracts),
    hasMovement: some(movements),
    hasInvoice: some(invoices),
  };
}
