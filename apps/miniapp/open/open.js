// Besrah's «open in app» page. Telegram opens it in the real browser; from here an intent: link can start the Snappfood or
// Tapsi Food app, or a geo: link the phone's map apps (Telegram itself opens only https). Only those two providers' own
// vendor addresses and a point inside Iran are accepted (no open redirect).
import { APPS, androidIntent, platformOf, vendorUrl } from '../ui/app-link.js';

const q = new URLSearchParams(location.search);
const $ = id => document.getElementById(id);
const g = /^(-?\d{1,2}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)$/.exec(q.get('g') ?? '');
const lat = g ? Number(g[1]) : NaN, lon = g ? Number(g[2]) : NaN;
const point = g && lat >= 24 && lat <= 40.5 && lon >= 43.5 && lon <= 64 ? { lat, lon } : null;

if (point) {
  // «مسیریاب‌های گوشی» from inside Telegram: the phone's «open with» list of map apps; Google Maps on the web as the fallback.
  const name = String(q.get('n') ?? '').replace(/[()\n\r<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const at = `${point.lat},${point.lon}`;
  const target = `geo:${at}?q=${encodeURIComponent(at + (name ? `(${name})` : ''))}`;
  document.title = 'مسیریابی · بِسراه';
  $('title').textContent = name ? `مسیریابی تا ${name}` : 'مسیریابی';
  $('text').textContent = 'اگر فهرست مسیریاب‌ها خودبه‌خود باز نشد، دکمهٔ زیر را بزنید.';
  $('app').textContent = 'باز کردن در مسیریاب گوشی';
  $('app').href = target;
  $('web').textContent = 'گوگل‌مپس در وب';
  $('web').href = `https://www.google.com/maps/dir/?api=1&destination=${at}`;
  if (platformOf(navigator.userAgent) === 'android') setTimeout(() => { location.href = target; }, 60);
} else {
  const provider = q.get('p'), url = vendorUrl(provider, q.get('u'));
  if (!url) {
    $('title').textContent = 'این پیوند معتبر نیست';
    $('text').textContent = 'به بِسراه برگردید و دوباره «سفارش» را بزنید.';
    $('app').remove(); $('web').remove();
  } else {
    const name = APPS[provider].name;
    const target = platformOf(navigator.userAgent) === 'android' ? androidIntent(provider, url) : url;
    document.title = `باز کردن ${name} · بِسراه`;
    $('title').textContent = `باز کردن ${name}`;
    $('app').textContent = `باز کردن در اپ ${name}`;
    $('app').href = target;
    // The website needs its own login (owner 2026-12-08: say so before it opens).
    $('web').textContent = `ادامه در وب‌سایت ${name} (شاید لازم باشد دوباره وارد شوید)`;
    $('web').href = url;
    // Most browsers start the app without a tap; the button stays for those that ask for one.
    setTimeout(() => { location.href = target; }, 60);
  }
}
