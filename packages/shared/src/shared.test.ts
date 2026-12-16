// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  allocate,
  capCoverage,
  daysInMonth,
  leaseRent,
  monthFraction,
  normalizeSearch,
  overdueRange,
  permissionsOf,
  prorate,
  rentCoverage,
  rentFor,
  roleCan,
  roundQty,
  tieredCost,
  tiersValid,
  translate,
  utilityCost,
} from './index.ts';

describe('shared', () => {
  it('chuẩn hóa tìm kiếm tiếng Việt', () => {
    expect(normalizeSearch('  Đường  Phố Hà Nội ')).toBe('duong pho ha noi');
  });

  it('BR-21 quyền theo vai trò (đặc tả mục 9)', () => {
    expect(roleCan('owner', 'settings.manage')).toBe(true);
    expect(roleCan('manager', 'payment.refund')).toBe(true);
    expect(roleCan('manager', 'settings.manage')).toBe(false);
    expect(roleCan('accountant', 'invoice.create')).toBe(true);
    expect(roleCan('accountant', 'contract.terminate')).toBe(false);
    expect(roleCan('staff', 'meter.read')).toBe(true);
    expect(roleCan('staff', 'payment.refund')).toBe(false);
    expect(roleCan('staff', 'goods.manage')).toBe(true);
    expect(roleCan('accountant', 'goods.manage')).toBe(false);
    expect(roleCan('accountant', 'gate.manage')).toBe(false);
    expect(permissionsOf('staff')).toEqual(['slot.view', 'customer.manage', 'goods.manage', 'gate.manage', 'meter.read', 'maintenance.update', 'payment.collect', 'shift.manage']);
  });

  it('dịch câu có tham số', () => {
    expect(translate('vi', 'Xin chào {name}', { name: 'An' })).toBe('Xin chào An');
  });

  it('tiện ích tháng', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
    expect(daysInMonth('2028-02')).toBe(29);
  });
});

describe('tính tiền kho cho thuê (docs/02-dac-ta.md mục 4)', () => {
  it('BR-02 lượng thuê làm tròn theo đơn vị; tiền thuê = lượng × đơn giá', () => {
    expect(roundQty('m2', 12.34)).toBe(12.3);
    expect(roundQty('m2', 12.35)).toBe(12.4);
    expect(roundQty('pallet', 3.6)).toBe(4);
    expect(leaseRent(12.3, 100_000)).toBe(1_230_000);
    expect(leaseRent(0.5, 85_001)).toBe(42_501);
  });

  it('BR-27 không thu trước quá ngày hết hạn; sau hạn thu theo tháng; phần ngày lưu quá hạn', () => {
    expect(capCoverage({ from: '2026-12-01', to: '2027-02-28' }, '2026-12-20', '2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-20' });
    expect(capCoverage({ from: '2026-12-21', to: '2027-03-31' }, '2026-12-20', '2027-01')).toEqual({ from: '2026-12-21', to: '2027-01-31' });
    expect(capCoverage({ from: '2026-12-01', to: '2026-12-31' }, '2027-11-30', '2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
    expect(capCoverage(null, '2027-11-30', '2026-12')).toBeNull();
    expect(overdueRange('2026-12-01', '2026-12-31', '2026-12-20')).toEqual({ from: '2026-12-21', to: '2026-12-31' });
    expect(overdueRange('2027-01-01', '2027-01-31', '2026-12-20')).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(overdueRange('2026-12-01', '2026-12-31', '2027-11-30')).toBeNull();
  });

  it('BR-06 tháng đủ đúng giá tháng, ngày lẻ theo tỷ lệ số ngày của tháng', () => {
    expect(prorate(3_000_000, '2026-12-01', '2026-12-31').amount).toBe(3_000_000);
    expect(prorate(3_100_000, '2026-12-17', '2026-12-31').amount).toBe(1_500_000); // 15/31
    expect(prorate(2_800_000, '2027-02-01', '2027-02-14').amount).toBe(1_400_000); // 14/28
    // qua hai tháng: lẻ + đủ
    expect(prorate(3_100_000, '2026-12-17', '2027-01-31').amount).toBe(1_500_000 + 3_100_000);
    expect(monthFraction('2026-12-01', '2027-01-31')).toBe(2);
  });

  it('BR-15 giá thuê đổi theo ngày hiệu lực, tách đoạn', () => {
    const steps = [
      { from: '2026-01-01', rent: 3_000_000 },
      { from: '2027-01-16', rent: 3_100_000 },
    ];
    const r = rentFor('2027-01-01', '2027-01-31', steps);
    expect(r.parts.map((p) => p.rent)).toEqual([3_000_000, 3_100_000]);
    expect(r.amount).toBe(Math.round((3_000_000 * 15) / 31) + Math.round((3_100_000 * 16) / 31));
  });

  it('BR-07 điện bậc thang lũy tiến và giá cố định', () => {
    const tiers = [
      { upTo: 50, price: 1_984 },
      { upTo: 100, price: 2_050 },
      { upTo: null, price: 2_380 },
    ];
    expect(tiersValid(tiers)).toBe(true);
    expect(tiersValid([{ upTo: null, price: 1 }, { upTo: 5, price: 2 }])).toBe(false);
    expect(tieredCost(120, tiers).amount).toBe(50 * 1_984 + 50 * 2_050 + 20 * 2_380);
    expect(tieredCost(30, tiers).parts).toHaveLength(1);
    expect(utilityCost(120, { mode: 'flat', price: 3_500, tiers: [] }).amount).toBe(420_000);
  });

  it('BR-10 kỳ thanh toán: tháng đầu từ ngày vào, kỳ 3 tháng thu trước cả kỳ', () => {
    expect(rentCoverage('2026-12', '2026-12-17', null, 1)).toEqual({ from: '2026-12-17', to: '2026-12-31' });
    expect(rentCoverage('2027-01', '2026-12-17', '2026-12-31', 1)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(rentCoverage('2026-12', '2026-12-17', null, 3)).toEqual({ from: '2026-12-17', to: '2027-02-28' });
    // đã thu trước tới hết tháng 2 thì kỳ tháng 1, 2 không thu tiền thuê
    expect(rentCoverage('2027-01', '2026-12-17', '2027-02-28', 3)).toBeNull();
    expect(rentCoverage('2027-03', '2026-12-17', '2027-02-28', 3)).toEqual({ from: '2027-03-01', to: '2027-05-31' });
  });

  it('BR-11 phân bổ phí chung, phần lẻ dồn vào phần đầu', () => {
    expect(allocate(100_000, [1, 1, 1])).toEqual([33_334, 33_333, 33_333]);
    expect(allocate(90_000, [2, 1])).toEqual([60_000, 30_000]);
    expect(allocate(1000, [])).toEqual([]);
  });
});
