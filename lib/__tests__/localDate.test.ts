import { toLocalYMD } from '@/lib/dates';

describe('toLocalYMD', () => {
  it('uses the local calendar day, not UTC', () => {
    // 9 PM local on Mar 19 — toISOString() gives Mar 20 in US time zones.
    expect(toLocalYMD(new Date(2027, 2, 19, 21, 30))).toBe('2027-03-19');
    expect(toLocalYMD(new Date(2027, 2, 19, 0, 5))).toBe('2027-03-19');
  });
  it('pads month and day, keeps the picked year', () => {
    expect(toLocalYMD(new Date(2027, 0, 5, 12))).toBe('2027-01-05');
    expect(toLocalYMD(new Date(2026, 11, 31, 23, 59))).toBe('2026-12-31');
  });
});
