// Besrah's «open in app» page. Telegram opens it in the real browser; from here an intent: link can start the Snappfood or
// Tapsi Food app. Only those two providers' own vendor addresses are accepted (no open redirect).
import { APPS, androidIntent, platformOf, vendorUrl } from '../ui/app-link.js';

const q = new URLSearchParams(location.search);
const provider = q.get('p'), url = vendorUrl(provider, q.get('u'));
const $ = id => document.getElementById(id);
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
  $('web').href = url;
  // Most browsers start the app without a tap; the button stays for those that ask for one.
  setTimeout(() => { location.href = target; }, 60);
}
