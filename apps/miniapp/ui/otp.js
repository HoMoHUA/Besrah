// SMS-code fields that survive the screen around them. The field is made once per code step and reused on every redraw,
// so a countdown or a page refresh never closes the keyboard or erases what was typed or pasted. Persian and Arabic digits
// (the default on most Iranian keyboards) and a pasted whole SMS both become the plain code.
import { h } from './dom.js';

const FA = '۰۱۲۳۴۵۶۷۸۹', AR = '٠١٢٣٤٥٦٧٨٩';
export const asciiDigits = text => String(text ?? '').replace(/[۰-۹٠-٩]/g, d => String(FA.includes(d) ? FA.indexOf(d) : AR.indexOf(d)));

/** The code inside whatever was typed or pasted: a standalone run of `length` digits if there is one, else the digits typed so far. */
export function otpDigits(text, length = 6) {
  const t = asciiDigits(text);
  const run = t.match(new RegExp(`(^|\\D)(\\d{${length}})(?!\\d)`));
  return run ? run[2] : t.replace(/\D/g, '').slice(0, length);
}

/** A phone number as the provider wants it (09…): Persian digits, spaces, dashes and +98/0098 are accepted. */
export function phoneDigits(text) {
  let d = asciiDigits(text).replace(/\D/g, '');
  if (d.startsWith('0098')) d = d.slice(4); else if (d.startsWith('98') && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('9')) d = `0${d}`;
  return d;
}

/**
 * One code field. `onComplete(code)` runs once each time the field reaches `length` digits (typed, pasted or filled by the
 * phone's one-time-code suggestion), so the person does not have to find the button with the keyboard open.
 */
export function otpField({ label, length = 6, onComplete } = {}) {
  const input = h('input', { class: ['fd-input', 'otp-input'], type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', dir: 'ltr',
    maxlength: String(length + 40), 'aria-label': label, placeholder: '•'.repeat(length) });
  let fired = '';
  const normalise = () => {
    const code = otpDigits(input.value, length);
    if (input.value !== code) input.value = code;
    if (code.length === length && code !== fired) { fired = code; onComplete?.(code); }
    if (code.length < length) fired = '';
  };
  input.addEventListener('input', normalise);
  input.addEventListener('paste', () => setTimeout(normalise, 0));
  return {
    el: input,
    value: () => otpDigits(input.value, length),
    clear() { input.value = ''; fired = ''; },
    focus() { try { input.focus({ preventScroll: true }); } catch { /* not focusable here */ } },
  };
}

/** Runs `fn` (which may rebuild part of `root`) and gives focus back to the same field if it had it before. */
export function keepFocus(root, fn) {
  const active = globalThis.document?.activeElement;
  const had = active && root.contains?.(active) ? active : null;
  const start = had?.selectionStart, end = had?.selectionEnd;
  fn();
  if (had && had !== globalThis.document?.activeElement && root.contains?.(had)) {
    try { had.focus({ preventScroll: true }); if (Number.isInteger(start)) had.setSelectionRange(start, end); } catch { /* not a text field */ }
  }
}
