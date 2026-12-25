import { describe, expect, it } from 'vitest';
import { banglaDateOf, banglaNumber, dhakaToday } from '../../worker/src/services/banglaDate';
import { chatSystemInstruction } from '../../worker/src/services/context';

const bd = (y: number, m: number, d: number): string => {
  const b = banglaDateOf(y, m, d);
  return `${b.day}/${b.month}/${b.year}`;
};

describe('Bangla date, Bangladesh calendar 2019 revision (T159)', () => {
  it('gives today, 25 December 2026, as Friday 10 Poush 1433', () => {
    const today = dhakaToday(new Date('2026-12-25T09:11:54Z'));
    expect(today.iso).toBe('2026-12-25');
    expect(today.weekday).toBe('Friday');
    expect(today.bangla).toEqual({ day: 10, month: 9, year: 1433 });
    expect(today.banglaWeekday).toBe('শুক্রবার');
    expect(today.banglaText).toBe('১০ পৌষ ১৪৩৩ বঙ্গাব্দ');
    expect(today.banglaLatin).toBe('10 Poush 1433');
  });

  it('changes day at midnight in Dhaka (UTC+6), not at UTC midnight', () => {
    expect(dhakaToday(new Date('2026-12-24T17:59:59Z')).banglaLatin).toBe('9 Poush 1433');
    expect(dhakaToday(new Date('2026-12-24T18:00:00Z')).banglaLatin).toBe('10 Poush 1433');
  });

  it('starts every month on its fixed Gregorian day', () => {
    // Bangla year 1433: 1 Boishakh 14 April 2026; Falgun 1433 is in February 2027 (not a leap year).
    const starts: [number, number, number][] = [
      [2026, 4, 14],
      [2026, 5, 15],
      [2026, 6, 15],
      [2026, 7, 16],
      [2026, 8, 16],
      [2026, 9, 16],
      [2026, 10, 17],
      [2026, 11, 16],
      [2026, 12, 16],
      [2027, 1, 15],
      [2027, 2, 14],
      [2027, 3, 15],
    ];
    starts.forEach(([y, m, d], i) => {
      expect(bd(y, m, d)).toBe(`1/${i + 1}/1433`);
    });
    // The day before each start is that month's last day: 31, 30 or Falgun's 29.
    expect(bd(2026, 5, 14)).toBe('31/1/1433');
    expect(bd(2026, 10, 16)).toBe('31/6/1433');
    expect(bd(2026, 12, 15)).toBe('30/8/1433');
    expect(bd(2027, 3, 14)).toBe('29/11/1433');
  });

  it('starts the new year on 14 April (Pohela Boishakh)', () => {
    expect(bd(2026, 4, 13)).toBe('30/12/1432');
    expect(bd(2026, 4, 14)).toBe('1/1/1433');
    expect(bd(2027, 4, 13)).toBe('30/12/1433');
    expect(bd(2027, 4, 14)).toBe('1/1/1434');
    expect(bd(2027, 1, 1)).toBe('17/9/1433');
  });

  it('gives Falgun 30 days when its February is in a leap year', () => {
    // Falgun 1434 is in February 2028, a leap year.
    expect(bd(2028, 2, 29)).toBe('16/11/1434');
    expect(bd(2028, 3, 14)).toBe('30/11/1434');
    expect(bd(2028, 3, 15)).toBe('1/12/1434');
    expect(bd(2028, 4, 13)).toBe('30/12/1434');
    // Falgun 1431 is in February 2025: 29 days.
    expect(bd(2025, 3, 14)).toBe('29/11/1431');
    expect(bd(2025, 3, 15)).toBe('1/12/1431');
  });

  it('keeps the national days on the same Bangla dates every year', () => {
    for (const y of [2025, 2026, 2027, 2028, 2032]) {
      expect(banglaDateOf(y, 2, 21)).toMatchObject({ day: 8, month: 11 }); // 8 Falgun
      expect(banglaDateOf(y, 3, 26)).toMatchObject({ day: 12, month: 12 }); // 12 Chaitra
      expect(banglaDateOf(y, 12, 16)).toMatchObject({ day: 1, month: 9 }); // 1 Poush
    }
  });

  it('counts every day of a Bangla year once, 365 or 366 days in all', () => {
    for (const start of [2026, 2027, 2031]) {
      let prev = banglaDateOf(start, 4, 14);
      let days = 1;
      for (let t = Date.UTC(start, 3, 15); t < Date.UTC(start + 1, 3, 14); t += 86_400_000) {
        const d = new Date(t);
        const cur = banglaDateOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
        const sameMonth = cur.month === prev.month && cur.day === prev.day + 1;
        const nextMonth = cur.month === prev.month + 1 && cur.day === 1;
        expect(sameMonth || nextMonth).toBe(true);
        expect(cur.year).toBe(start - 593);
        prev = cur;
        days += 1;
      }
      const leap = (start + 1) % 4 === 0;
      expect(days).toBe(leap ? 366 : 365);
      expect(prev).toEqual({ day: 30, month: 12, year: start - 593 });
    }
  });

  it('writes Bangla numerals', () => {
    expect(banglaNumber(1433)).toBe('১৪৩৩');
    expect(banglaNumber(10)).toBe('১০');
  });

  it('gives the model the Bangla date with every Chat request', () => {
    const text = chatSystemInstruction(new Date('2026-12-25T09:11:54Z'));
    expect(text).toContain(
      "Today's date is 2026-12-25 (Asia/Dhaka), Friday; its Bangla date in Bangladesh is ১০ পৌষ ১৪৩৩ বঙ্গাব্দ (10 Poush 1433)",
    );
    expect(text).toContain('use it exactly, never another');
  });
});
