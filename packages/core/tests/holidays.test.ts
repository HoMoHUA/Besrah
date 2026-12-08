import { describe, expect, it } from 'vitest';
import { dayTypeOf, tehranToEpoch } from '../src/time.js';
import { IRAN_HOLIDAYS, holidaysKnown } from '../src/holidays.js';
import { resolveCalendar } from '../src/transit-journey/calendar.js';

describe('official holidays 1405', () => {
  it('runs the Friday service on a weekday holiday and the weekday one the day after', () => {
    expect(dayTypeOf(tehranToEpoch('2026-12-23', '10:00:00'))).toBe('friday');   // 2 Dey, Wednesday
    expect(dayTypeOf(tehranToEpoch('2026-12-22', '10:00:00'))).toBe('normal');
    expect(dayTypeOf(tehranToEpoch('2027-02-11', '10:00:00'))).toBe('friday');   // 22 Bahman, Thursday
  });
  it('every listed day is inside the covered year and 26 days long', () => {
    expect(IRAN_HOLIDAYS.size).toBe(26);
    for (const d of IRAN_HOLIDAYS.keys()) expect(holidaysKnown(d)).toBe(true);
    expect(holidaysKnown('2027-03-21')).toBe(false);
  });
  it('the journey calendar knows holidays and working days of 1405, and stays estimated after it', () => {
    expect(resolveCalendar('2026-12-23', { mode: 'weekday_baseline' })).toMatchObject({ state: 'known', dayType: 'friday' });
    expect(resolveCalendar('2026-12-22', { mode: 'weekday_baseline' })).toMatchObject({ state: 'known', dayType: 'normal' });
    expect(resolveCalendar('2027-04-05', { mode: 'weekday_baseline' })).toMatchObject({ state: 'estimated' });
  });
});
