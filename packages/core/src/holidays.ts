// Iran's official public holidays, as Tehran calendar days (YYYY-MM-DD). Metro and bus run their Friday service on them.
// Source: the official 1405 calendar as listed by bargcalendar.com/تعطیلات-رسمی (read 2026-12-08); every weekday matched.
// Covered span: 1 Farvardin 1405 (2026-03-21) to 29 Esfand 1405 (2027-03-20). Outside it the holiday state is unknown:
// add the next year's list (1406) here before 2027-03-21, from the calendar published by the Council for Public Culture.
export const HOLIDAY_SOURCE = 'iran-official-calendar-1405';
export const HOLIDAYS_FROM = '2026-03-21';
export const HOLIDAYS_TO = '2027-03-20';

export const IRAN_HOLIDAYS: ReadonlyMap<string, string> = new Map([
  ['2026-03-21', 'عید فطر'], ['2026-03-22', 'تعطیل عید فطر'], ['2026-03-23', 'نوروز'], ['2026-03-24', 'نوروز'],
  ['2026-04-01', 'روز جمهوری اسلامی'], ['2026-04-02', 'روز طبیعت'], ['2026-04-14', 'شهادت امام جعفر صادق'],
  ['2026-05-27', 'عید قربان'], ['2026-06-04', 'عید غدیر؛ رحلت امام خمینی'], ['2026-06-05', 'قیام ۱۵ خرداد'],
  ['2026-06-24', 'تاسوعا'], ['2026-06-25', 'عاشورا'], ['2026-08-04', 'اربعین'],
  ['2026-08-12', 'رحلت پیامبر؛ شهادت امام حسن'], ['2026-08-13', 'شهادت امام رضا'], ['2026-08-21', 'شهادت امام حسن عسکری'],
  ['2026-08-30', 'میلاد پیامبر و امام صادق'], ['2026-11-13', 'شهادت حضرت فاطمه'], ['2026-12-23', 'ولادت امام علی'],
  ['2027-01-06', 'مبعث'], ['2027-01-24', 'ولادت حضرت قائم'], ['2027-02-11', 'پیروزی انقلاب'],
  ['2027-02-28', 'شهادت امام علی'], ['2027-03-10', 'عید فطر'], ['2027-03-11', 'تعطیل عید فطر'], ['2027-03-20', 'ملی شدن صنعت نفت'],
]);
export const IRAN_HOLIDAY_DAYS: ReadonlySet<string> = new Set(IRAN_HOLIDAYS.keys());

/** True when the official list covers this Tehran day, so "not in the list" means a working day. */
export const holidaysKnown = (day: string): boolean => day >= HOLIDAYS_FROM && day <= HOLIDAYS_TO;
export const holidayName = (day: string): string | null => IRAN_HOLIDAYS.get(day) ?? null;
