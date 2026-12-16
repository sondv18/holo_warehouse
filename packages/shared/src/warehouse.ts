// SPDX-License-Identifier: GPL-3.0-or-later
// Schema dữ liệu vào (Zod) và DTO của nghiệp vụ kho cho thuê: kho / khu / ô (m² hoặc pallet), dịch vụ, biểu giá
// điện, chủ hàng, hợp đồng thuê theo kỳ, chỉ số điện, hóa đơn kỳ, thu tiền, cọc, thanh lý, phiếu nhập / xuất hàng,
// phí bốc xếp, ra vào kho, sự cố, ca, báo cáo.
import { z } from 'zod';
import type { RentPart, ShareMethod, UtilityTariff } from './billing.ts';

const str = (max: number) => z.string().trim().max(max);
const money = z.number().int().min(0).max(100_000_000_000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng YYYY-MM-DD');
const ym = z.string().regex(/^\d{4}-\d{2}$/, 'Kỳ dạng YYYY-MM');
const reason = str(300).min(2, 'Nhập lý do');
const clientKey = str(80).min(8);
const meterValue = z.number().int().min(0).max(1_000_000_000);
/** Lượng thuê / sức chứa: m² một chữ số lẻ hoặc số pallet. */
const amountQty = z.number().min(0).max(1_000_000);
export const PayMethod = z.enum(['cash', 'transfer', 'card']);
export type PayMethod = z.infer<typeof PayMethod>;
/** Hình thức ghi sổ: ngoài tiền thật còn có cấn trừ cọc (deposit) và bù trừ giữa hóa đơn (offset). */
export type LedgerMethod = PayMethod | 'deposit' | 'offset';

// ---------- kho / khu / ô
export const WarehouseInput = z.object({ name: str(80).min(1, 'Nhập tên'), address: str(300).default(''), sort: z.number().int().default(0), active: z.boolean().default(true) });
export interface WarehouseDto extends z.infer<typeof WarehouseInput> {
  id: string;
}
export const ZoneInput = z.object({ warehouseId: z.string().min(1), name: str(80).min(1, 'Nhập tên'), sort: z.number().int().default(0), active: z.boolean().default(true) });
export interface ZoneDto extends z.infer<typeof ZoneInput> {
  id: string;
}
export const SLOT_UNITS = ['m2', 'pallet'] as const;
export type SlotUnit = (typeof SLOT_UNITS)[number];
export const SLOT_UNIT_LABELS: Record<SlotUnit, string> = { m2: 'm²', pallet: 'pallet' };
export const STORAGE_TYPES = ['normal', 'dry', 'cool', 'cold'] as const;
export type StorageType = (typeof STORAGE_TYPES)[number];
export const STORAGE_LABELS: Record<StorageType, string> = { normal: 'Thường', dry: 'Khô ráo', cool: 'Mát', cold: 'Lạnh' };

/** Làm tròn lượng theo đơn vị: m² một chữ số lẻ, pallet số nguyên (BR-02). */
export function roundQty(unit: SlotUnit, n: number): number {
  return unit === 'pallet' ? Math.round(n) : Math.round(n * 10) / 10;
}

export const SlotInput = z.object({
  zoneId: z.string().min(1),
  name: str(40).min(1, 'Nhập tên ô'),
  unit: z.enum(SLOT_UNITS).default('m2'),
  /** Sức chứa: diện tích m² hoặc số pallet. */
  capacity: amountQty.refine((n) => n > 0, 'Nhập sức chứa'),
  /** Giá niêm yết / đơn vị / tháng (gợi ý khi lập hợp đồng). */
  price: money,
  /** Tải trọng tối đa (kg / m² hoặc kg / pallet), chỉ để tham khảo. */
  maxLoad: z.number().int().min(0).max(1_000_000).default(0),
  storage: z.enum(STORAGE_TYPES).default('normal'),
  note: str(300).default(''),
  sort: z.number().int().default(0),
  active: z.boolean().default(true),
});
export interface SlotDto extends z.infer<typeof SlotInput> {
  id: string;
  warehouseId: string;
  maintenance: boolean;
  maintenanceNote: string;
  /** Lượng đang cho thuê (hợp đồng hiệu lực, chưa báo trả). */
  leased: number;
}
export const MaintenanceFlagInput = z.object({ on: z.boolean(), note: str(300).default('') });

// ---------- dịch vụ (bảo vệ, bảo hiểm hàng, vệ sinh…)
export const CHARGE_BY = ['contract', 'unit', 'qty'] as const;
export type ChargeBy = (typeof CHARGE_BY)[number];
export const CHARGE_BY_LABELS: Record<ChargeBy, string> = { contract: 'Theo hợp đồng', unit: 'Theo m² / pallet thuê', qty: 'Theo số lượng' };
export const ServiceInput = z.object({
  name: str(120).min(1, 'Nhập tên'),
  unit: str(20).default(''),
  price: money,
  chargeBy: z.enum(CHARGE_BY).default('contract'),
  /** Tự thêm vào hợp đồng mới. */
  defaultOn: z.boolean().default(true),
  sort: z.number().int().default(0),
  active: z.boolean().default(true),
});
export interface ServiceDto extends z.infer<typeof ServiceInput> {
  id: string;
}

// ---------- biểu giá điện, phí bốc xếp & thiết lập hóa đơn
const TierInput = z.object({ upTo: z.number().int().min(1).nullable(), price: money });
export const TariffInput = z.object({ mode: z.enum(['flat', 'tiered']), price: money.default(0), tiers: z.array(TierInput).max(10).default([]) });
export const HandlingFeeInput = z.object({ name: str(80).min(1, 'Nhập tên'), price: money });
export const BillingSettingsInput = z.object({
  electric: TariffInput,
  /** Biểu phí bốc xếp / xe nâng theo lượt (BR-25). */
  handling: z.array(HandlingFeeInput).max(12).default([]),
  /** Phụ thu lưu quá hạn (% tiền thuê) cho những ngày sau ngày hết hạn hợp đồng (BR-27). */
  overduePct: z.number().int().min(0).max(300).default(0),
  /** Số ngày được trả sau ngày lập hóa đơn. */
  dueDays: z.number().int().min(0).max(60).default(5),
  /** Hợp đồng còn ≤ số ngày này thì nhắc sắp hết hạn. */
  expiringDays: z.number().int().min(1).max(180).default(30),
  /** Bắt buộc ảnh đồng hồ khi chốt chỉ số đầu / cuối. */
  requirePhoto: z.boolean().default(false),
});
export type BillingSettings = z.infer<typeof BillingSettingsInput>;
export const DEFAULT_BILLING: BillingSettings = {
  electric: { mode: 'flat', price: 3_500, tiers: [] },
  handling: [
    { name: 'Xe nâng', price: 80_000 },
    { name: 'Bốc xếp thủ công', price: 120_000 },
  ],
  overduePct: 0,
  dueDays: 5,
  expiringDays: 30,
  requirePhoto: false,
};

// ---------- chủ hàng
export const ID_TYPES = ['tax', 'cccd', 'other'] as const;
export const ID_TYPE_LABELS: Record<(typeof ID_TYPES)[number], string> = { tax: 'Mã số thuế', cccd: 'CCCD', other: 'Khác' };
export const CustomerInput = z.object({
  fullName: str(160).min(1, 'Nhập tên chủ hàng'),
  phone: str(30).default(''),
  idType: z.enum(ID_TYPES).default('tax'),
  idNo: str(40).default(''),
  address: str(300).default(''),
  note: str(500).default(''),
});
export interface CustomerDto extends z.infer<typeof CustomerInput> {
  id: string;
  contracts: { id: string; code: string; slotName: string; status: ContractStatus }[];
}
/** Chủ hàng: chọn chủ hàng đã có (`id`) hoặc nhập mới. */
export const PersonRef = CustomerInput.extend({ id: z.string().min(1).max(64).optional() });
/** Người được ủy quyền giao / nhận hàng. */
export const ContactInput = z.object({ fullName: str(120).min(1, 'Nhập họ tên'), phone: str(30).default(''), idNo: str(40).default('') });

// ---------- hợp đồng
export const CYCLES = [1, 2, 3, 6, 12] as const;
export const ContractServiceInput = z.object({ serviceId: z.string().min(1), qty: z.number().int().min(1).max(999).default(1) });
export const ContractInput = z.object({
  clientKey,
  slotId: z.string().min(1),
  customer: PersonRef,
  contacts: z.array(ContactInput).max(20).default([]),
  /** Lượng thuê (m² hoặc pallet theo đơn vị của ô). */
  qty: amountQty.refine((n) => n > 0, 'Nhập diện tích / số pallet thuê'),
  /** Giá / đơn vị / tháng. */
  unitPrice: money.min(1, 'Nhập đơn giá'),
  goods: str(300).default(''),
  startDate: day,
  endDate: day,
  deposit: money.default(0),
  cycleMonths: z.number().int().refine((n) => (CYCLES as readonly number[]).includes(n), 'Kỳ thanh toán không hợp lệ').default(1),
  dueDays: z.number().int().min(0).max(60).optional(),
  services: z.array(ContractServiceInput).max(30).default([]),
  /** Có công tơ điện riêng: nhập chỉ số đầu. */
  metered: z.boolean().default(false),
  openElectric: meterValue.nullable().default(null),
  openPhotoIds: z.array(z.string().max(64)).max(4).default([]),
  /** Thu cọc ngay khi ký. */
  depositPaid: z.object({ method: PayMethod, amount: money.min(1) }).nullable().default(null),
  note: str(1000).default(''),
});
export const RenewInput = z.object({ endDate: day, reason });
export const RentChangeInput = z.object({ effectiveFrom: day, unitPrice: money.min(1), reason });
export const TermsInput = z.object({
  cycleMonths: ContractInput.shape.cycleMonths,
  dueDays: z.number().int().min(0).max(60),
  services: z.array(ContractServiceInput).max(30),
  goods: str(300).default(''),
  /** Áp biểu giá điện hiện hành thay biểu giá đã chốt. */
  applyCurrentTariffs: z.boolean().default(false),
  reason,
});
export const MoveOutNoticeInput = z.object({ date: day.nullable(), reason: str(300).default('') });
export const ContactAddInput = z.object({ contact: ContactInput, fromDate: day });
export const ContactLeaveInput = z.object({ toDate: day, reason });
export const TransferInput = z.object({
  clientKey,
  slotId: z.string().min(1),
  date: day,
  /** Lượng thuê ở vị trí mới (mặc định giữ lượng cũ). */
  qty: amountQty.refine((n) => n > 0).nullable().default(null),
  closeElectric: meterValue.nullable().default(null),
  openElectric: meterValue.nullable().default(null),
  photoIds: z.array(z.string().max(64)).max(8).default([]),
  /** Đơn giá mới từ ngày chuyển; null = giữ đơn giá. */
  newUnitPrice: money.min(1).nullable().default(null),
  reason,
});
export const TerminateInput = z.object({
  clientKey,
  date: day,
  closeElectric: meterValue.nullable().default(null),
  photoIds: z.array(z.string().max(64)).max(4).default([]),
  damages: z.array(z.object({ name: str(120).min(1), amount: money.min(1) })).max(30).default([]),
  /** Trả lại tiền thuê đã thu trước cho những ngày sau ngày trả mặt bằng. */
  refundUnusedRent: z.boolean().default(true),
  /** Chủ hàng trả thêm khi thanh lý. */
  payments: z.array(z.object({ method: PayMethod, amount: money.min(1) })).max(10).default([]),
  refundMethod: PayMethod.default('cash'),
  allowDebt: z.boolean().default(false),
  debtReason: str(300).default(''),
  /** Thanh lý khi hàng còn trong ô (theo phiếu nhập / xuất) phải xác nhận có lý do. */
  goodsReason: str(300).default(''),
  note: str(500).default(''),
});
export const CancelContractInput = z.object({ reason, refundAmount: money.default(0), refundMethod: PayMethod.default('cash') });
export const ContractQuery = z.object({
  q: str(100).optional(),
  status: z.enum(['', 'active', 'upcoming', 'expiring', 'ended', 'cancelled', 'debt']).optional(),
  warehouseId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(300),
});

export type ContractStatus = 'active' | 'ended' | 'cancelled';
/** Trạng thái hiển thị: đang thuê / sắp bắt đầu / sắp hết hạn / lưu quá hạn / đã thanh lý / đã hủy. */
export type ContractPhase = 'upcoming' | 'active' | 'expiring' | 'overdue' | 'ended' | 'cancelled';
export const CONTRACT_PHASE_LABELS: Record<ContractPhase, string> = {
  upcoming: 'Sắp bắt đầu',
  active: 'Đang thuê',
  expiring: 'Sắp hết hạn',
  overdue: 'Lưu quá hạn',
  ended: 'Đã thanh lý',
  cancelled: 'Đã hủy',
};

export interface ContactDto {
  id: string;
  fullName: string;
  phone: string;
  idNo: string;
  fromDate: string;
  toDate: string | null;
}

export interface ContractServiceDto {
  serviceId: string;
  name: string;
  unit: string;
  price: number;
  chargeBy: ChargeBy;
  qty: number;
}

export interface ReadingDto {
  id: string;
  slotId: string;
  slotName: string;
  contractId: string | null;
  kind: 'electric';
  type: 'open' | 'monthly' | 'close';
  value: number;
  readOn: string;
  photoId: string | null;
  note: string;
  invoiceId: string | null;
  createdAt: number;
  userName: string;
}

export type ChargeKind = 'charge' | 'damage' | 'shared' | 'handling' | 'compensation';
export interface PendingChargeDto {
  id: string;
  kind: ChargeKind;
  name: string;
  amount: number;
  note: string;
  invoiceId: string | null;
  voided: boolean;
  createdAt: number;
}

export interface LedgerDto {
  id: string;
  code: string;
  invoiceId: string | null;
  invoiceCode: string;
  kind: 'deposit_in' | 'deposit_out' | 'payment' | 'refund';
  method: LedgerMethod;
  amount: number;
  note: string;
  createdAt: number;
  userName: string;
}

/** Hàng đang gửi theo phiếu nhập − xuất (chỉ đếm kiện / pallet, không phải tồn kho chi tiết). */
export interface GoodsBalance {
  packages: number;
  pallets: number;
}

export interface ContractDto {
  id: string;
  code: string;
  status: ContractStatus;
  phase: ContractPhase;
  slotId: string;
  slotName: string;
  zoneName: string;
  unit: SlotUnit;
  qty: number;
  goods: string;
  metered: boolean;
  warehouseId: string;
  warehouseName: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  startDate: string;
  endDate: string;
  plannedMoveOut: string | null;
  moveOutDate: string | null;
  rent: number;
  unitPrice: number;
  rentSteps: { from: string; unitPrice: number; rent: number; reason: string; createdAt: number }[];
  deposit: number;
  /** Cọc đang giữ (đã thu − đã hoàn / cấn trừ). */
  depositHeld: number;
  cycleMonths: number;
  dueDays: number;
  rentPaidThrough: string | null;
  tariffs: { electric: UtilityTariff };
  services: ContractServiceDto[];
  contacts: ContactDto[];
  slotHistory: { slotName: string; qty: number; fromDate: string; toDate: string | null; reason: string }[];
  readings: ReadingDto[];
  charges: PendingChargeDto[];
  invoices: InvoiceListItemDto[];
  ledger: LedgerDto[];
  movements: MovementDto[];
  goodsBalance: GoodsBalance;
  /** Tổng còn nợ các hóa đơn. */
  debt: number;
  note: string;
  cancelReason: string;
  createdAt: number;
  createdByName: string;
}

export interface ContractListItemDto {
  id: string;
  code: string;
  status: ContractStatus;
  phase: ContractPhase;
  slotName: string;
  warehouseName: string;
  customerName: string;
  customerPhone: string;
  unit: SlotUnit;
  qty: number;
  startDate: string;
  endDate: string;
  plannedMoveOut: string | null;
  moveOutDate: string | null;
  rent: number;
  depositHeld: number;
  debt: number;
}

// ---------- chỉ số điện
export const ReadingBatchInput = z.object({
  clientKey,
  readOn: day,
  items: z
    .array(z.object({ contractId: z.string().min(1), value: meterValue, photoId: z.string().max(64).nullable().default(null), note: str(300).default('') }))
    .min(1)
    .max(500),
});
export const ReadingEditInput = z.object({ value: meterValue, reason });
export const PhotoInput = z.object({ dataUrl: z.string().max(1_500_000).regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, 'Ảnh không hợp lệ') });

/** Dòng màn chốt chỉ số: hợp đồng có công tơ riêng, chỉ số gần nhất, chỉ số đã ghi trong kỳ. */
export interface MeterSheetDto {
  period: string;
  rows: {
    slotId: string;
    slotName: string;
    warehouseName: string;
    contractId: string;
    contractCode: string;
    customerName: string;
    electric: { last: number | null; lastOn: string; current: ReadingDto | null };
  }[];
}

// ---------- hóa đơn
export type InvoiceKind = 'monthly' | 'final' | 'forfeit';
export const INVOICE_KIND_LABELS: Record<InvoiceKind, string> = { monthly: 'Hóa đơn kỳ', final: 'Hóa đơn thanh lý', forfeit: 'Phí hủy hợp đồng' };
export type LineKind = 'rent' | 'overdue' | 'service' | 'electric' | 'shared' | 'charge' | 'handling' | 'damage' | 'compensation' | 'credit';
export const LINE_KIND_LABELS: Record<LineKind, string> = {
  rent: 'Tiền thuê kho',
  overdue: 'Phụ thu lưu quá hạn',
  service: 'Dịch vụ',
  electric: 'Điện',
  shared: 'Phí chung',
  charge: 'Phát sinh',
  handling: 'Bốc xếp / xe nâng',
  damage: 'Hư hỏng',
  compensation: 'Bồi thường',
  credit: 'Hoàn trừ',
};
export interface InvoiceLineDto {
  kind: LineKind;
  name: string;
  detail: string;
  qty: number;
  unitPrice: number;
  amount: number;
}
export type InvoiceStatus = 'unpaid' | 'partial' | 'paid' | 'void';
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = { unpaid: 'Chưa thu', partial: 'Thu một phần', paid: 'Đã thu đủ', void: 'Đã hủy' };

export interface InvoiceListItemDto {
  id: string;
  code: string;
  kind: InvoiceKind;
  period: string;
  contractId: string;
  contractCode: string;
  slotName: string;
  warehouseName: string;
  customerName: string;
  customerPhone: string;
  issuedOn: string;
  dueDate: string;
  total: number;
  paid: number;
  balance: number;
  status: InvoiceStatus;
  overdue: boolean;
}

export interface InvoiceDto extends InvoiceListItemDto {
  lines: InvoiceLineDto[];
  subtotal: number;
  adjustments: { id: string; amount: number; reason: string; createdAt: number; userName: string }[];
  payments: LedgerDto[];
  rentFrom: string | null;
  rentTo: string | null;
  rentParts: RentPart[];
  voidReason: string;
  note: string;
  createdAt: number;
  createdByName: string;
}

export const GenerateInput = z.object({ clientKey, period: ym, warehouseId: z.string().max(64).nullable().default(null), contractIds: z.array(z.string().max(64)).max(500).optional() });
export interface GenerateResultDto {
  period: string;
  created: { id: string; code: string; slotName: string; total: number }[];
  skipped: { slotName: string; reason: string }[];
  warnings: { slotName: string; message: string }[];
}
export const InvoiceQuery = z.object({
  q: str(100).optional(),
  period: ym.optional(),
  status: z.enum(['', 'unpaid', 'partial', 'paid', 'void', 'open', 'overdue']).optional(),
  warehouseId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(500),
});
export const ChargeInput = z.object({ clientKey, kind: z.enum(['charge', 'damage']).default('charge'), name: str(120).min(1, 'Nhập nội dung'), amount: money.min(1), note: str(300).default('') });
export const SharedCostInput = z.object({ clientKey, warehouseId: z.string().min(1), name: str(120).min(1, 'Nhập nội dung'), amount: money.min(1), method: z.enum(['contract', 'qty']), note: str(300).default('') });
export const SHARE_LABELS: Record<ShareMethod, string> = { contract: 'Chia đều theo hợp đồng', qty: 'Theo lượng thuê (m² / pallet)' };
export interface SharedCostDto {
  id: string;
  warehouseId: string;
  warehouseName: string;
  name: string;
  amount: number;
  method: ShareMethod;
  note: string;
  createdAt: number;
  allocations: { contractCode: string; slotName: string; amount: number; billed: boolean }[];
}
export const PaymentInput = z.object({ clientKey, method: PayMethod, amount: money.min(1), note: str(300).default('') });
export const DepositInput = z.object({ clientKey, method: PayMethod, amount: money.min(1), note: str(300).default('') });
export const RefundInput = z.object({ clientKey, method: PayMethod, amount: money.min(1), reason });
export const AdjustInput = z.object({ amount: z.number().int().min(-100_000_000_000).max(100_000_000_000).refine((n) => n !== 0, 'Số tiền điều chỉnh khác 0'), reason });
export const VoidInput = z.object({ reason });

// ---------- thanh lý (xem trước & kết quả)
export interface SettlementDto {
  date: string;
  finalInvoice: { lines: InvoiceLineDto[]; total: number } | null;
  /** Nợ các hóa đơn trước (chưa tính hóa đơn thanh lý). */
  previousDebt: number;
  depositHeld: number;
  /** Cọc cấn trừ vào nợ. */
  depositApplied: number;
  /** Dương = chủ hàng còn phải trả; âm = trả lại chủ hàng. */
  net: number;
  paidNow: number;
  refund: number;
  debt: number;
  /** Hàng còn trong ô theo phiếu nhập / xuất. */
  goodsLeft: GoodsBalance;
}

// ---------- phiếu nhập / xuất hàng (BR-23, BR-25)
export const MOVEMENT_KINDS = ['in', 'out'] as const;
export type MovementKind = (typeof MOVEMENT_KINDS)[number];
export const MOVEMENT_KIND_LABELS: Record<MovementKind, string> = { in: 'Phiếu nhập', out: 'Phiếu xuất' };
export type MovementStatus = 'pending' | 'done' | 'void';
export const MOVEMENT_STATUS_LABELS: Record<MovementStatus, string> = { pending: 'Chờ giao', done: 'Đã thực hiện', void: 'Đã hủy' };
export const MovementInput = z.object({
  clientKey,
  contractId: z.string().min(1),
  kind: z.enum(MOVEMENT_KINDS),
  date: day,
  packages: z.number().int().min(0).max(1_000_000).default(0),
  pallets: z.number().int().min(0).max(100_000).default(0),
  weightKg: z.number().int().min(0).max(100_000_000).default(0),
  lot: str(120).default(''),
  description: str(500).default(''),
  /** Người giao hàng (nhập) / người yêu cầu xuất (phải là chủ hàng hoặc người được ủy quyền). */
  requestedBy: str(120).default(''),
  vehicle: str(40).default(''),
  conditionNote: str(500).default(''),
  photoIds: z.array(z.string().max(64)).max(6).default([]),
  /** Lượt bốc xếp / xe nâng theo biểu phí (chỉ số trong biểu phí hiện hành). */
  handling: z.array(z.object({ index: z.number().int().min(0).max(20), trips: z.number().int().min(1).max(1000) })).max(12).default([]),
  /** Phiếu xuất: true = giao ngay (đã xác nhận), false = chờ giao. Phiếu nhập luôn thực hiện ngay. */
  confirmNow: z.boolean().default(true),
});
export const MovementConfirmInput = z.object({ handedTo: str(120).min(1, 'Nhập người nhận hàng'), conditionNote: str(500).default('') });
export const MovementQuery = z.object({
  q: str(100).optional(),
  kind: z.enum(['', 'in', 'out']).optional(),
  status: z.enum(['', 'pending', 'done', 'void']).optional(),
  from: day.optional(),
  to: day.optional(),
  contractId: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(2000).default(300),
});
export interface MovementDto {
  id: string;
  code: string;
  contractId: string;
  contractCode: string;
  customerName: string;
  slotName: string;
  warehouseName: string;
  kind: MovementKind;
  status: MovementStatus;
  date: string;
  packages: number;
  pallets: number;
  weightKg: number;
  lot: string;
  description: string;
  requestedBy: string;
  handedTo: string;
  vehicle: string;
  conditionNote: string;
  photoIds: string[];
  handling: { name: string; trips: number; price: number; amount: number }[];
  handlingTotal: number;
  confirmedAt: number | null;
  voidReason: string;
  createdAt: number;
  userName: string;
}

// ---------- ra vào kho (BR-26)
export const GateInInput = z.object({
  clientKey,
  warehouseId: z.string().min(1),
  contractId: z.string().max(64).nullable().default(null),
  person: str(120).min(1, 'Nhập tên người vào'),
  idNo: str(40).default(''),
  vehicle: str(40).default(''),
  purpose: str(200).default(''),
  note: str(300).default(''),
});
export const GateQuery = z.object({ q: str(100).optional(), open: z.enum(['', '1']).optional(), date: day.optional(), warehouseId: z.string().max(64).optional(), limit: z.coerce.number().int().min(1).max(2000).default(300) });
export interface GateLogDto {
  id: string;
  warehouseId: string;
  warehouseName: string;
  contractId: string | null;
  contractCode: string;
  customerName: string;
  person: string;
  idNo: string;
  vehicle: string;
  purpose: string;
  note: string;
  inAt: number;
  outAt: number | null;
  userName: string;
}

// ---------- sự cố: bảo trì / hư hỏng / thất lạc (BR-28)
export const TICKET_STATUSES = ['open', 'doing', 'done', 'cancelled'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];
export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = { open: 'Mới báo', doing: 'Đang xử lý', done: 'Đã xong', cancelled: 'Đã hủy' };
export const TICKET_TYPES = ['maintenance', 'damage', 'loss'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];
export const TICKET_TYPE_LABELS: Record<TicketType, string> = { maintenance: 'Bảo trì ô', damage: 'Hàng hư hỏng', loss: 'Hàng thất lạc' };
export const TicketInput = z.object({
  slotId: z.string().min(1),
  /** Hợp đồng liên quan (hàng của chủ hàng nào). */
  contractId: z.string().max(64).nullable().default(null),
  type: z.enum(TICKET_TYPES).default('maintenance'),
  title: str(200).min(2, 'Nhập nội dung'),
  note: str(1000).default(''),
  status: z.enum(TICKET_STATUSES).default('open'),
  cost: money.default(0),
  /** Tính chi phí cho chủ hàng (khoản phát sinh của hợp đồng). */
  chargeCustomer: z.boolean().default(false),
  /** Bồi thường cho chủ hàng: khoản giảm trừ vào hóa đơn kế tiếp. */
  compensation: money.default(0),
});
export interface TicketDto {
  id: string;
  slotId: string;
  slotName: string;
  warehouseName: string;
  contractId: string | null;
  contractCode: string;
  customerName: string;
  type: TicketType;
  title: string;
  note: string;
  status: TicketStatus;
  cost: number;
  chargedContractId: string | null;
  compensation: number;
  createdAt: number;
  closedAt: number | null;
  userName: string;
}

// ---------- sơ đồ lấp đầy
/** Trạng thái ô suy ra (BR-04). */
export type SlotStatus = 'vacant' | 'partial' | 'full' | 'upcoming' | 'leaving' | 'maintenance';
export interface MapSlotDto {
  id: string;
  name: string;
  unit: SlotUnit;
  capacity: number;
  price: number;
  storage: StorageType;
  /** Lượng đang thuê (hợp đồng đã bắt đầu). */
  leased: number;
  /** Lượng đã ký nhưng chưa bắt đầu. */
  reserved: number;
  /** Lượng còn trống cho hợp đồng mới từ hôm nay. */
  free: number;
  fill: number;
  status: SlotStatus;
  maintenance: boolean;
  maintenanceNote: string;
  contracts: { id: string; code: string; customerName: string; qty: number; startDate: string; endDate: string; plannedMoveOut: string | null; debt: number; overdue: number; phase: ContractPhase }[];
}
export interface SlotMapDto {
  warehouses: { id: string; name: string; capacity: Record<SlotUnit, number>; leased: Record<SlotUnit, number>; zones: { id: string; name: string; slots: MapSlotDto[] }[] }[];
  counts: Record<SlotStatus, number>;
}

// ---------- ca thu tiền
export interface ShiftDto {
  id: string;
  userId: string;
  userName: string;
  openedAt: number;
  closedAt: number | null;
  openingCash: number;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  countedCash: number | null;
  diff: number | null;
  note: string;
  byMethod: Record<string, number>;
}
export const ShiftOpenInput = z.object({ openingCash: money.default(0) });
export const ShiftCloseInput = z.object({ countedCash: money, note: str(500).default('') });

// ---------- báo cáo
export interface DashboardDto {
  today: string;
  period: string;
  slotsTotal: number;
  /** Công suất theo từng đơn vị: tổng sức chứa / đang thuê. */
  capacity: Record<SlotUnit, number>;
  leased: Record<SlotUnit, number>;
  occupancy: number;
  vacant: number;
  maintenance: number;
  upcoming: number;
  activeContracts: number;
  invoicedThisMonth: number;
  collectedThisMonth: number;
  debtTotal: number;
  overdueTotal: number;
  depositHeld: number;
  missingReadings: number;
  invoicesMissing: number;
  openTickets: number;
  pendingOut: number;
  insideNow: number;
  movementsToday: { in: number; out: number };
  expiring: ContractListItemDto[];
  overdueInvoices: InvoiceListItemDto[];
  freeSlots: { id: string; name: string; warehouseName: string; unit: SlotUnit; free: number; price: number }[];
}

export interface ReportDto {
  from: string;
  to: string;
  months: { period: string; occupancy: number; invoiced: number; collected: number; movementsIn: number; movementsOut: number }[];
  byKind: Record<string, number>;
  adjustments: number;
  invoiced: number;
  collected: number;
  refunded: number;
  byMethod: Record<string, number>;
  depositIn: number;
  depositOut: number;
  outstanding: number;
  byWarehouse: { warehouseName: string; slots: number; occupancy: number; invoiced: number; debt: number }[];
  debtors: { contractId: string; code: string; slotName: string; customerName: string; debt: number; oldestDue: string }[];
  /** Hàng đang gửi theo chủ hàng (đếm kiện / pallet từ phiếu nhập − xuất). */
  stockByCustomer: { customerName: string; contracts: number; packages: number; pallets: number; leased: string }[];
  handlingRevenue: number;
  newContracts: number;
  endedContracts: number;
}

export interface AuditDto {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  meta: unknown;
  userName: string;
  createdAt: number;
}

export const PeriodQuery = z.object({ period: ym });
export const RangeQuery = z.object({ from: ym, to: ym });
