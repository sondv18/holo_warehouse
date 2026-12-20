// SPDX-License-Identifier: GPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { fmtNum, fmtVnd } from './format.ts';

describe('định dạng số', () => {
  it('số 0 âm không hiện dấu trừ ("-0 ₫")', () => {
    expect(fmtVnd(-0)).not.toContain('-');
    expect(fmtVnd(-0.4)).not.toContain('-');
    expect(fmtNum(-0)).toBe('0');
    expect(fmtNum(-0.0001)).toBe('0');
  });
  it('số âm thật vẫn giữ dấu trừ', () => {
    expect(fmtVnd(-1000)).toMatch(/-/);
    expect(fmtNum(-1.5)).toMatch(/-/);
  });
});
