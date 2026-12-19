// SPDX-License-Identifier: GPL-3.0-or-later
/// <reference types="node" />
// Kiểm thử module Hướng dẫn: lưu trữ, lọc vai trò, checklist, What's New, bản dịch và selector data-tour.
// Chỉ nạp các file thuần (không React, không Driver.js).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { permissionsOf, type SystemRole } from '@warehouse/shared';
import { OnbStorage, normalize, storageKey, type KV } from './storage.ts';
import {
  autoStartJourney,
  autoStartTour,
  canView,
  checklistProgress,
  computeChecklist,
  journeySegments,
  nextPos,
  prevPos,
  resumePosition,
  routeAt,
  routeMatches,
  segmentForRoute,
  startStepForRoute,
  stepCounter,
  stepsForDevice,
  tourStatus,
  toursForRoute,
  visibleTours,
} from './registry.ts';
import { compareVersions, pendingWhatsNew } from './version.ts';
import { CHECKLIST, CHECKLIST_PERM, FULL_JOURNEY, JOURNEYS, TOURS } from './tours/index.ts';
import EN from './i18n.en.ts';
import type { TourDef, Viewer } from './types.ts';

const memKV = (): KV & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const viewer = (role: SystemRole): Viewer => ({ role, permissions: permissionsOf(role) });

describe('Storage (localStorage theo tài khoản + cửa hàng)', () => {
  it('khóa tách theo app, cửa hàng, tài khoản', () => {
    expect(storageKey('pos', 'S1', 'U1')).toBe('holo.onb.v1:pos:S1:U1');
    const kv = memKV();
    const a = new OnbStorage('pos', 'S1', 'U1', kv);
    const b = new OnbStorage('pos', 'S1', 'U2', kv);
    a.markSeen('sales', 1, true, 100);
    expect(a.isSeen('sales')).toBe(true);
    expect(b.isSeen('sales')).toBe(false);
    expect(new OnbStorage('pos', 'S1', 'U1', kv).get().seen.sales).toEqual({ at: 100, v: 1, completed: true });
  });

  it('dữ liệu hỏng / thiếu trường / sai kiểu => mặc định, không ném lỗi', () => {
    const kv = memKV();
    kv.setItem(storageKey('pos', 'S', 'U'), '{không phải json');
    const s = new OnbStorage('pos', 'S', 'U', kv);
    expect(s.get().enabled).toBe(true);
    expect(normalize({ enabled: 'x', seen: { a: { at: 'x' }, b: { at: 5 } }, events: { e: 'x', f: 3 }, checklist: null, lastVersion: 3 })).toEqual({
      enabled: true,
      seen: { b: { at: 5, v: 1, completed: false } },
      events: { f: 3 },
      checklist: { hidden: false, collapsed: false },
      lastVersion: null,
      resume: null,
    });
    expect(normalize({ resume: { journeyId: 'j', tourId: 't', step: -1 } }).resume).toBeNull();
    expect(normalize({ resume: { journeyId: 'j', tourId: 't', step: 2, at: 5 } }).resume).toEqual({ journeyId: 'j', tourId: 't', step: 2, at: 5 });
  });

  it('ghi lỗi (hết dung lượng) vẫn giữ trạng thái trong phiên', () => {
    const kv = memKV();
    kv.setItem = () => {
      throw new Error('QuotaExceeded');
    };
    const s = new OnbStorage('pos', 'S', 'U', kv);
    s.setEnabled(false);
    expect(s.get().enabled).toBe(false);
  });

  it('sự kiện chỉ ghi lần đầu; reset giữ công tắc bật và phiên bản', () => {
    const s = new OnbStorage('pos', 'S', 'U', memKV());
    s.recordEvent('visit:/reports', 1);
    s.recordEvent('visit:/reports', 2);
    expect(s.get().events['visit:/reports']).toBe(1);
    s.setLastVersion('2.0.2');
    s.setEnabled(false);
    s.setChecklist({ hidden: true });
    s.markSeen('welcome');
    s.setResume({ journeyId: 'j', tourId: 'sales', step: 1, at: 1 });
    let calls = 0;
    s.subscribe(() => calls++);
    s.reset();
    expect(calls).toBe(1);
    expect(s.get()).toEqual({ enabled: true, seen: {}, events: {}, checklist: { hidden: false, collapsed: false }, lastVersion: '2.0.2', resume: null });
  });

  it('phiên bản nội dung tour: xem bản cũ => "Có cập nhật"', () => {
    const s = new OnbStorage('pos', 'S', 'U', memKV());
    const t: TourDef = { id: 'x', title: 'X', summary: '', steps: [], version: 2 };
    expect(tourStatus(t, s.get())).toBe('new');
    s.markSeen('x', 1);
    expect(tourStatus(t, s.get())).toBe('updated');
    expect(s.isSeen('x', 2)).toBe(false);
    s.markSeen('x', 2);
    expect(tourStatus(t, s.get())).toBe('seen');
  });
});

describe('Registry: lọc theo vai trò / quyền / màn', () => {
  const ids = (v: Viewer) => visibleTours(TOURS, v).map((t) => t.id);

  it('thủ kho chỉ thấy tour màn mình được dùng', () => {
    expect(ids(viewer('staff')).sort()).toEqual(['welcome', 'customers', 'map', 'contracts', 'movements', 'gate', 'meters', 'invoices', 'maintenance'].sort());
  });
  it('kế toán thấy báo cáo, không thấy cài đặt, kho & vị trí, ra vào kho', () => {
    const m = ids(viewer('accountant'));
    expect(m).toEqual(expect.arrayContaining(['movements', 'meters', 'invoices', 'reports']));
    expect(m).not.toContain('store-info');
    expect(m).not.toContain('venue');
    expect(m).not.toContain('gate');
  });
  it('quản lý kho không thấy tour cần quyền cài đặt', () => {
    const m = ids(viewer('manager'));
    expect(m).toEqual(expect.arrayContaining(['venue', 'map', 'contracts', 'movements', 'gate', 'meters', 'invoices', 'reports']));
    expect(m).not.toContain('store-info');
  });
  it('chủ kho thấy tất cả', () => {
    expect(ids(viewer('owner')).length).toBe(TOURS.length);
  });
  it('vai trò + quyền phải thỏa cả hai; chưa đăng nhập => không thấy gì', () => {
    const t: TourDef = { id: 'a', title: '', summary: '', roles: ['manager'], perms: ['report.view'], steps: [] };
    expect(canView(t, viewer('manager'))).toBe(true);
    expect(canView(t, viewer('owner'))).toBe(false);
    expect(canView(t, { role: 'manager', permissions: [] })).toBe(false);
    expect(canView(t, null)).toBe(false);
  });
  it('khớp màn theo từng đoạn đường dẫn', () => {
    expect(routeMatches('/', '/')).toBe(true);
    expect(routeMatches('/', '/map')).toBe(false);
    expect(routeMatches('/contracts', '/contracts')).toBe(true);
    expect(routeMatches('/contracts', '/contracts/abc')).toBe(true);
    expect(routeMatches('/contracts', '/contracts-x')).toBe(false);
  });
  it("nút ❓: tour của màn hiện tại, đã lọc quyền, không gồm What's New", () => {
    expect(toursForRoute(TOURS, '/meters', viewer('staff')).map((t) => t.id)).toEqual(['meters']);
    expect(toursForRoute(TOURS, '/slots', viewer('staff'))).toEqual([]);
    expect(toursForRoute(TOURS, '/slots', viewer('owner')).map((t) => t.id)).toEqual(['venue']);
    expect(toursForRoute(TOURS, '/gate', viewer('accountant'))).toEqual([]);
    expect(toursForRoute(TOURS, '/reports', viewer('accountant')).map((t) => t.id)).toEqual(['reports']);
    expect(toursForRoute(TOURS, '/contracts/abc', viewer('staff')).map((t) => t.id)).toEqual(['contracts']);
  });
  it('hành trình đầy đủ tự hiện lần đầu cho chủ kho, không cho thủ kho; tắt hướng dẫn => không tự hiện', () => {
    const s = new OnbStorage('warehouse', 'S', 'U', memKV());
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('owner'), s.get())?.id).toBe(FULL_JOURNEY.id);
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('staff'), s.get())).toBeNull();
    expect(autoStartTour(TOURS, viewer('owner'), s.get())).toBeNull(); // tour lẻ không tự hiện nữa
    s.markSeen(FULL_JOURNEY.id);
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('owner'), s.get())).toBeNull();
    s.reset();
    s.setEnabled(false);
    expect(autoStartJourney(JOURNEYS, TOURS, viewer('owner'), s.get())).toBeNull();
  });
});

describe('Hành trình liền mạch qua nhiều màn', () => {
  const ids = (v: Viewer) => journeySegments(FULL_JOURNEY, TOURS, v).map((t) => t.id);
  const tour = (id: string) => TOURS.find((x) => x.id === id)!;

  it('thứ tự nghiệp vụ kho cho thuê; màn không có quyền bị bỏ qua', () => {
    expect(ids(viewer('owner'))).toEqual(['welcome', 'store-info', 'venue', 'customers', 'map', 'contracts', 'movements', 'gate', 'meters', 'invoices', 'reports']);
    expect(ids(viewer('manager'))).toEqual(['welcome', 'venue', 'customers', 'map', 'contracts', 'movements', 'gate', 'meters', 'invoices', 'reports']);
    expect(ids(viewer('accountant'))).toEqual(['welcome', 'customers', 'map', 'contracts', 'movements', 'meters', 'invoices', 'reports']);
    expect(ids(viewer('staff'))).toEqual(['welcome', 'customers', 'map', 'contracts', 'movements', 'gate', 'meters', 'invoices']);
    expect(journeySegments({ id: 'x', title: '', summary: '', tourIds: ['khong-co', 'meters'] }, TOURS, viewer('staff')).map((x) => x.id)).toEqual(['meters']);
  });

  it('chuyển bước qua màn: hết màn này sang bước đầu màn kế; lùi ở bước đầu về bước cuối màn trước; màn rỗng bị nhảy qua', () => {
    const lens = [3, 0, 2];
    expect(nextPos(lens, { seg: 0, step: 1 })).toEqual({ seg: 0, step: 2 });
    expect(nextPos(lens, { seg: 0, step: 2 })).toEqual({ seg: 2, step: 0 });
    expect(nextPos(lens, { seg: 2, step: 1 })).toBeNull();
    expect(prevPos(lens, { seg: 2, step: 0 })).toEqual({ seg: 0, step: 2 });
    expect(prevPos(lens, { seg: 0, step: 0 })).toBeNull();
  });

  it('bắt đầu từ màn hiện tại (nút ❓ ở màn giữa chạy màn đó → hết)', () => {
    const segs = journeySegments(FULL_JOURNEY, TOURS, viewer('owner'));
    expect(segmentForRoute(segs, '/dashboard')).toBe(0);
    expect(segmentForRoute(segs, '/settings')).toBe(1);
    expect(segmentForRoute(segs, '/slots')).toBe(2);
    expect(segmentForRoute(segs, '/customers')).toBe(3);
    expect(segmentForRoute(segs, '/map')).toBe(4);
    expect(segmentForRoute(segs, '/contracts/abc')).toBe(5);
    expect(segmentForRoute(segs, '/movements')).toBe(6);
    expect(segmentForRoute(segs, '/gate')).toBe(7);
    expect(segmentForRoute(segs, '/meters')).toBe(8);
    expect(segmentForRoute(segs, '/invoices')).toBe(9);
    expect(segmentForRoute(segs, '/reports')).toBe(10);
    expect(segmentForRoute(segs, '/maintenance')).toBe(-1);
    const m = tour('meters');
    const steps = stepsForDevice(m, true);
    expect(startStepForRoute(m, steps, '/meters')).toBe(0);
    expect(routeAt(m, steps, 2)).toBe('/meters');
    expect(routeAt(tour('welcome'), stepsForDevice(tour('welcome'), true), 0)).toBe('/dashboard');
  });

  it('tiếp tục từ chỗ dừng; màn không còn (đổi quyền) => từ đầu', () => {
    const segs = journeySegments(FULL_JOURNEY, TOURS, viewer('owner'));
    const r = (tourId: string, step: number) => ({ journeyId: FULL_JOURNEY.id, tourId, step, at: 1 });
    expect(resumePosition(segs, r('meters', 1), true, FULL_JOURNEY.id)).toEqual({ seg: 8, step: 1 });
    expect(resumePosition(segs, r('invoices', 3), false, FULL_JOURNEY.id)).toEqual({ seg: 9, step: 3 });
    const staff = journeySegments(FULL_JOURNEY, TOURS, viewer('staff'));
    expect(resumePosition(staff, r('venue', 1), true, FULL_JOURNEY.id)).toBeNull();
    expect(resumePosition(segs, r('venue', 1), true, 'khac')).toBeNull();
    expect(resumePosition(segs, null, true, FULL_JOURNEY.id)).toBeNull();
  });

  it('bộ đếm bước không tính bước bị bỏ qua', () => {
    expect(stepCounter(9, new Set([0]), 1)).toEqual({ current: 1, total: 8 });
    expect(stepCounter(9, new Set(), 0)).toEqual({ current: 1, total: 9 });
    expect(stepCounter(5, new Set([4]), 3)).toEqual({ current: 4, total: 4 });
  });

  it('mỗi màn trong hành trình có tên ngắn (nút "Tiếp: <màn> →") và màn đầu', () => {
    for (const id of FULL_JOURNEY.tourIds) {
      expect(tour(id).screen, id).toBeTruthy();
      expect(tour(id).routes?.length, id).toBeGreaterThan(0);
      expect(tour(id).steps[0]!.route, id).toBeTruthy();
    }
  });
});

describe('Checklist người mới (tính từ dữ liệu thật)', () => {
  it('6 việc, chỉ chủ kho thấy', () => {
    expect(CHECKLIST.map((c) => c.id)).toEqual(['store-info', 'slots', 'first-contract', 'first-movement', 'first-invoice', 'reports']);
    expect(permissionsOf('owner')).toContain(CHECKLIST_PERM);
    for (const r of ['manager', 'accountant', 'staff'] as const) expect(permissionsOf(r)).not.toContain(CHECKLIST_PERM);
  });

  it('việc có dữ kiện: chỉ xong theo dữ liệu, xem tour không tính', () => {
    const s = new OnbStorage('warehouse', 'S', 'U', memKV());
    s.markSeen('venue');
    const rows = computeChecklist(CHECKLIST, { hasSlot: false, storeInfo: undefined }, s.get());
    expect(rows.find((r) => r.id === 'slots')!.done).toBe(false);
    s.markSeen('movements');
    expect(computeChecklist(CHECKLIST, { hasMovement: false }, s.get()).find((r) => r.id === 'first-movement')!.done).toBe(false);
    const rows2 = computeChecklist(CHECKLIST, { hasSlot: true, storeInfo: true, hasContract: true, hasMovement: true, hasInvoice: true }, s.get());
    expect(rows2.filter((r) => r.done).map((r) => [r.id, r.source])).toEqual([
      ['store-info', 'data'],
      ['slots', 'data'],
      ['first-contract', 'data'],
      ['first-movement', 'data'],
      ['first-invoice', 'data'],
    ]);
  });

  it('việc không suy ra được từ dữ liệu: xong khi xem tour hoặc quan sát điều hướng', () => {
    const s = new OnbStorage('warehouse', 'S', 'U', memKV());
    const get = () => computeChecklist(CHECKLIST, {}, s.get());
    expect(get().find((r) => r.id === 'reports')!.done).toBe(false);
    s.recordEvent('visit:/reports');
    expect(get().find((r) => r.id === 'reports')).toMatchObject({ done: true, source: 'event' });
    expect(checklistProgress(get())).toEqual({ done: 1, total: 6, complete: false });
  });

  it('hoàn thành đủ 6 việc', () => {
    const s = new OnbStorage('warehouse', 'S', 'U', memKV());
    s.recordEvent('visit:/reports');
    const rows = computeChecklist(CHECKLIST, { hasSlot: true, storeInfo: true, hasContract: true, hasMovement: true, hasInvoice: true }, s.get());
    expect(checklistProgress(rows).complete).toBe(true);
  });
});

describe("What's New theo số phiên bản", () => {
  const wn = (v: string): TourDef => ({ id: 'wn-' + v, title: '', summary: '', whatsNewVersion: v, steps: [] });
  const list = [wn('2.0.2'), wn('2.1.0'), wn('2.0.10')];
  it('so sánh phiên bản theo số', () => {
    expect(compareVersions('2.0.10', '2.0.9')).toBe(1);
    expect(compareVersions('2.0.2', '2.0.2')).toBe(0);
    expect(compareVersions('2.0', '2.0.1')).toBe(-1);
  });
  it('chỉ hiện sau khi cập nhật, một lần, lấy bản mới nhất trong khoảng', () => {
    expect(pendingWhatsNew(list, null, '2.0.2')).toBeNull(); // người dùng mới: không hiện
    expect(pendingWhatsNew(list, '2.0.2', '2.0.2')).toBeNull(); // chưa cập nhật
    expect(pendingWhatsNew(list, '2.0.1', '2.0.2')?.id).toBe('wn-2.0.2');
    expect(pendingWhatsNew(list, '2.0.1', '2.0.10')?.id).toBe('wn-2.0.10');
    expect(pendingWhatsNew(list, '2.0.1', '3.0.0')?.id).toBe('wn-2.1.0');
    expect(pendingWhatsNew(list, '2.1.0', '3.0.0')).toBeNull();
  });
  it('bản đầu tiên (0.1.x) chưa có tour Có gì mới; tour Có gì mới (nếu có) không vượt phiên bản trong package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../../../package.json', import.meta.url), 'utf8')) as { version: string };
    if (compareVersions(pkg.version, '0.2.0') < 0) expect(TOURS.filter((t) => t.whatsNewVersion)).toEqual([]);
    for (const t of TOURS) if (t.whatsNewVersion) expect(compareVersions(t.whatsNewVersion, pkg.version), t.id).toBeLessThanOrEqual(0);
  });
});

describe('Nội dung tour', () => {
  it('mã tour không trùng, mỗi tour có bước, checklist trỏ tới tour có thật', () => {
    const ids = TOURS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of TOURS) expect(t.steps.length, t.id).toBeGreaterThan(0);
    for (const c of CHECKLIST) expect(ids, c.id).toContain(c.tourId);
  });

  it('mọi câu hiển thị đều có bản dịch tiếng Anh', () => {
    const texts = new Set<string>();
    for (const t of TOURS) {
      texts.add(t.title).add(t.summary);
      for (const s of t.steps) texts.add(s.title).add(s.body);
    }
    for (const c of CHECKLIST) texts.add(c.title);
    for (const j of JOURNEYS) texts.add(j.title).add(j.summary);
    for (const t of TOURS) if (t.screen) texts.add(t.screen);
    const missing = [...texts].filter((x) => EN[x] === undefined);
    expect(missing).toEqual([]);
  });

  it('mọi câu t()/ot() trong giao diện module có bản dịch', () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const src = ['components.tsx', 'engine.ts'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    const keys = [...src.matchAll(/\bot\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]!.replace(/\\'/g, "'"));
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((k) => EN[k] === undefined)).toEqual([]);
  });
});

describe('Selector data-tour có trong giao diện', () => {
  // Kiểm tra tĩnh: mỗi tên data-tour mà tour dùng phải được gắn trong mã nguồn giao diện.
  // Kiểm tra trên màn hình thật (desktop + điện thoại): scripts/tour-e2e.ts (Playwright).
  const webSrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx$/.test(e.name)) files.push(p);
    }
  };
  walk(webSrc);
  const declared = new Set<string>();
  for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/data-tour="([^"]+)"/g)) declared.add(m[1]!);

  for (const t of TOURS) {
    it(`tour ${t.id}`, () => {
      const missing: string[] = [];
      for (const s of t.steps) {
        const names = s.target ? (Array.isArray(s.target) ? s.target : [s.target]) : [];
        if (names.length && !names.some((n) => declared.has(n))) missing.push(names.join(' | '));
        if (s.advanceWhen?.appear && !declared.has(s.advanceWhen.appear)) missing.push(s.advanceWhen.appear);
        for (const n of names) if (!declared.has(n)) expect.soft(declared.has(n), `data-tour="${n}" (tour ${t.id})`).toBe(true);
      }
      expect(missing).toEqual([]);
    });
  }
});
