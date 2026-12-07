// «اسنپ و تپسی با هم» for someone in a hurry, when both accounts are linked: both prices, one confirm that sends both
// requests, and as soon as one side has a driver the other request is withdrawn while it is still searching (free on both).
// If both find a driver at the same moment, nothing is cancelled on its own: the person is told to cancel one.
import { h } from './dom.js';
import { createSnappRequest } from './snapp-link.js';
import { createTapsiRequest } from './tapsi-ride.js';

const HAS_DRIVER = new Set(['accepted', 'arrived', 'boarded']);
const NAME = { snapp: 'اسنپ', tapsi: 'تپسی' };

export function createRideTogether({ api, store, snappService, tapsiService, from, to, fromName, toName, onClose = () => {}, onDriverLocation = null }) {
  const status = h('p', { class: 'ride-together', role: 'status', 'aria-live': 'polite' },
    'هر دو درخواست با یک تأیید فرستاده می‌شوند. هر کدام زودتر راننده پیدا کند، درخواست دیگری تا وقتی هنوز دنبال راننده است خودکار و بدون هزینه لغو می‌شود.');
  let winner = null, settling = false;
  const phases = { snapp: null, tapsi: null };
  async function onPhase(side, phase) {
    phases[side] = phase;
    if (!HAS_DRIVER.has(phase) || winner || settling) return;
    const other = side === 'snapp' ? 'tapsi' : 'snapp';
    if (HAS_DRIVER.has(phases[other])) { status.textContent = 'اسنپ و تپسی هر دو راننده پیدا کردند؛ یکی را با «لغو سفر» لغو کنید (ممکن است هزینه داشته باشد).'; return; }
    settling = true; winner = side;
    const withdrawn = await parts[other].cancelIfSearching().catch(() => false);
    status.textContent = withdrawn
      ? `${NAME[side]} راننده پیدا کرد؛ درخواست ${NAME[other]} بدون هزینه لغو شد.`
      : phases[other] && !HAS_DRIVER.has(phases[other])
        ? `${NAME[side]} راننده پیدا کرد. درخواست ${NAME[other]} دیگر در حال جست‌وجو نیست.`
        : `${NAME[side]} راننده پیدا کرد؛ اگر ${NAME[other]} هم راننده پیدا کرد، آن را لغو کنید.`;
    settling = false;
  }
  const parts = {
    snapp: createSnappRequest({ api, store, service: snappService, from, to, fromName, toName, onClose, embedded: true, onPhase: p => onPhase('snapp', p), onDriverLocation: loc => (winner !== 'tapsi' ? onDriverLocation?.(loc) : null) }),
    tapsi: createTapsiRequest({ api, store, service: tapsiService, from, to, fromName, toName, onClose, embedded: true, onPhase: p => onPhase('tapsi', p), onDriverLocation: loc => (winner !== 'snapp' ? onDriverLocation?.(loc) : null) }),
  };
  const sendBoth = h('button', { type: 'button', class: ['cm-btn', 'ride-btn--both'], disabled: true, onClick: async () => {
    if (sendBoth.disabled) return;
    sendBoth.disabled = true;
    status.textContent = 'در حال ارسال درخواست به اسنپ و تپسی…';
    const [s, t] = await Promise.all([parts.snapp.send(), parts.tapsi.send()]);
    status.textContent = s && t ? 'هر دو درخواست ثبت شد؛ هر کدام زودتر راننده پیدا کند، دیگری خودکار لغو می‌شود.'
      : s ? 'فقط درخواست اسنپ ثبت شد؛ پیام تپسی را ببینید.'
      : t ? 'فقط درخواست تپسی ثبت شد؛ پیام اسنپ را ببینید.'
      : 'هیچ‌کدام از درخواست‌ها ثبت نشد؛ پیام‌ها را ببینید.';
    sendBoth.hidden = true;
  } }, 'تأیید و ارسال به اسنپ و تپسی');
  const el = h('div', { class: ['tp-map', 'ride-together-sheet'] },
    h('header', { class: 'tp-map__head' },
      h('h2', { id: 'ride-together-title', text: 'اسنپ و تپسی با هم' }),
      h('button', { type: 'button', class: ['cm-btn', 'cm-btn--ghost', 'cm-btn--sm'], onClick: onClose }, 'بستن')),
    h('p', { text: `از ${fromName || 'مبدأ'} به ${toName || 'مقصد'}` }),
    status, parts.snapp.el, parts.tapsi.el, h('div', { class: 'fd-actions' }, sendBoth));
  async function quote() {
    const [a, b] = await Promise.all([parts.snapp.quote().then(() => parts.snapp.ready), parts.tapsi.quote()]);
    sendBoth.disabled = !(a && b);
    if (!(a && b)) status.textContent = 'قیمت یکی از دو سرویس نرسید؛ پیام‌ها را ببینید یا جداگانه درخواست دهید.';
  }
  return { el, quote, parts, get live() { return parts.snapp.live || parts.tapsi.live; }, close() { parts.snapp.close(); parts.tapsi.close(); } };
}
