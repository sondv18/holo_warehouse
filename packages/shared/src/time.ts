// SPDX-License-Identifier: GPL-3.0-or-later
// Giờ địa phương của cơ sở lưu trú. Thời gian lưu mili-giây UTC; chính sách giờ vào/ra (14:00, 12:00…)
// tính theo múi giờ của cơ sở (trống = múi giờ của máy chạy phần mềm).

export interface ZonedParts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
}

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz?: string): Intl.DateTimeFormat {
  const k = tz || '';
  let f = cache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
    cache.set(k, f);
  }
  return f;
}

/** Tách mốc thời gian thành năm/tháng/ngày/giờ/phút theo múi giờ. */
export function zoned(ms: number, tz?: string): ZonedParts {
  const p: Record<string, number> = {};
  for (const x of fmt(tz).formatToParts(new Date(ms))) if (x.type !== 'literal') p[x.type] = Number(x.value);
  return { y: p.year!, m: p.month!, d: p.day!, h: p.hour! % 24, mi: p.minute! };
}

/** Ngược lại: giờ địa phương → mili-giây UTC. */
export function zonedToMs(y: number, m: number, d: number, h: number, mi: number, tz?: string): number {
  const want = Date.UTC(y, m - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) {
    const p = zoned(guess, tz);
    const diff = want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi);
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

/** 'HH:mm' → số phút trong ngày ('24:00' = 1440). */
export function hmToMin(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** Ngày địa phương dạng yyyy-mm-dd. */
export function localDay(ms: number, tz?: string): string {
  const p = zoned(ms, tz);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

/** Phút trong ngày theo giờ địa phương. */
export function localMinutes(ms: number, tz?: string): number {
  const p = zoned(ms, tz);
  return p.h * 60 + p.mi;
}

/** Ngày yyyy-mm-dd + giờ 'HH:mm' (địa phương) → mili-giây UTC. */
export function dayTimeToMs(day: string, hm: string, tz?: string): number {
  const [y, m, d] = day.split('-').map(Number);
  const min = hmToMin(hm);
  return zonedToMs(y!, m!, d!, Math.floor(min / 60), min % 60, tz);
}

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y!, m! - 1, d! + n));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}

/** Số ngày lịch từ a tới b (b − a). */
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2!, m2! - 1, d2!) - Date.UTC(y1!, m1! - 1, d1!)) / 86_400_000);
}
