// Phone numbers and names as the account system accepts them (owner 2026-12-08: sign in with a mobile number and a password).

const DIGITS: Record<string, string> = {};
for (let i = 0; i < 10; i++) { DIGITS[String.fromCharCode(0x06F0 + i)] = String(i); DIGITS[String.fromCharCode(0x0660 + i)] = String(i); }

/** Persian and Arabic-Indic digits become 0-9. */
export const latinDigits = (s: string): string => s.replace(/[۰-۹٠-٩]/g, c => DIGITS[c] ?? c);

/**
 * An Iranian mobile number in its one stored form, `09xxxxxxxxx`. Accepts `0912…`, `912…`, `+98912…`, `0098912…`, `98912…`,
 * with Persian digits, spaces, dashes, dots and parentheses. Anything else (landlines, other countries) is null.
 */
export function normalizeIranMobile(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  let s = latinDigits(input).replace(/[\s\-.()‌‏‎]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('0098')) s = s.slice(4);
  else if (s.startsWith('98') && s.length === 12) s = s.slice(2);
  if (s.length === 10 && s.startsWith('9')) s = `0${s}`;
  return /^09\d{9}$/.test(s) ? s : null;
}

/** A person's first or last name: letters of any script, marks, ZWNJ, space, dot, apostrophe, hyphen; 1-40 characters. */
export function cleanName(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  // Arabic yeh/kaf from Arabic keyboards become the Persian letters, so one person has one spelling.
  const s = input.normalize('NFKC').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
  if (s.length < 1 || s.length > 40) return null;
  return /^[\p{L}\p{M}‌][\p{L}\p{M}‌ .'-]*$/u.test(s) ? s : null;
}
