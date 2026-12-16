// SPDX-License-Identifier: GPL-3.0-or-later
// Vai trò và quyền trong kho cho thuê (docs/02-dac-ta.md mục 9 Phân quyền).

export type SystemRole = 'owner' | 'manager' | 'accountant' | 'staff';
export const SYSTEM_ROLES: SystemRole[] = ['owner', 'manager', 'accountant', 'staff'];

export const ROLE_LABELS: Record<SystemRole, string> = {
  owner: 'Chủ kho',
  manager: 'Quản lý kho',
  accountant: 'Kế toán',
  staff: 'Thủ kho',
};

/** Quyền. Giao diện ẩn/hiện theo quyền; máy chủ luôn kiểm lại. */
export type Permission =
  | 'slot.view' // xem sơ đồ lấp đầy, hợp đồng, chủ hàng, hóa đơn, phiếu nhập / xuất
  | 'customer.manage' // hồ sơ chủ hàng, người được ủy quyền
  | 'goods.manage' // lập / xác nhận phiếu nhập / xuất hàng
  | 'gate.manage' // sổ ra vào kho
  | 'contract.create' // lập hợp đồng
  | 'contract.edit' // gia hạn, đổi giá, chuyển vị trí, điều khoản, báo trả mặt bằng
  | 'contract.terminate' // thanh lý, hủy hợp đồng
  | 'meter.read' // chốt chỉ số điện
  | 'invoice.create' // lập hóa đơn kỳ, phát sinh, phí chung
  | 'invoice.void' // hủy hóa đơn chưa thu
  | 'price.override' // điều chỉnh hóa đơn (giảm / tăng), sửa chỉ số đã ghi
  | 'payment.collect' // thu tiền, thu cọc
  | 'payment.refund' // hoàn cọc / hoàn tiền
  | 'payment.debt' // thanh lý còn nợ (ghi công nợ)
  | 'maintenance.update' // sự cố, bảo trì ô
  | 'shift.manage' // mở / đóng ca thu tiền của mình
  | 'report.view' // báo cáo, xuất Excel
  | 'audit.view' // nhật ký thao tác
  | 'venue.manage' // kho, khu, ô, dịch vụ, biểu giá, phí bốc xếp
  | 'settings.manage' // thông tin cơ sở
  | 'users.manage'; // tài khoản đăng nhập

const ALL: Permission[] = [
  'slot.view',
  'customer.manage',
  'goods.manage',
  'gate.manage',
  'contract.create',
  'contract.edit',
  'contract.terminate',
  'meter.read',
  'invoice.create',
  'invoice.void',
  'price.override',
  'payment.collect',
  'payment.refund',
  'payment.debt',
  'maintenance.update',
  'shift.manage',
  'report.view',
  'audit.view',
  'venue.manage',
  'settings.manage',
  'users.manage',
];

const MATRIX: Record<SystemRole, Permission[]> = {
  owner: ALL,
  manager: ALL.filter((p) => p !== 'settings.manage' && p !== 'users.manage'),
  accountant: ['slot.view', 'meter.read', 'invoice.create', 'payment.collect', 'shift.manage', 'report.view', 'audit.view'],
  staff: ['slot.view', 'customer.manage', 'goods.manage', 'gate.manage', 'meter.read', 'maintenance.update', 'payment.collect', 'shift.manage'],
};

export function roleCan(role: SystemRole, p: Permission): boolean {
  return MATRIX[role]?.includes(p) ?? false;
}

export function permissionsOf(role: SystemRole): Permission[] {
  return [...(MATRIX[role] ?? [])];
}

export const isOwner = (r: SystemRole) => r === 'owner';
