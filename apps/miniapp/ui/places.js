// «کجا هستید؟»: the person's saved addresses (خانه، محل کار…) as one row of chips in the headers of Besfood, Besepi and
// the trip planner, plus «موقعیت فعلی» (the phone's position, read only on that tap) and «افزودن آدرس». Picking a place
// is remembered on this device (store.activePlace) so every section starts from the same place.
import { h, icon } from './dom.js';
import { PLACE_KINDS } from '../store.js';

export const PLACE_ICONS = Object.freeze({ home: 'house_fill', work: 'briefcase', uni: 'graduationcap_fill', school: 'book_open_fill', gym: 'dumbbell', other: 'pin_fill' });
export const placeLabel = p => (p.title && p.title !== PLACE_KINDS[p.kind] ? p.title : PLACE_KINDS[p.kind] ?? p.title);

/**
 * A row of place chips.
 * - current: the chosen place id, 'gps', or null
 * - onPlace(place): a saved place was tapped; onGps(): «موقعیت فعلی» was tapped; onManage(): «افزودن آدرس»
 */
export function placeRow({ store, current = null, onPlace, onGps, onManage, label = 'کجا هستید؟', gpsLabel = 'موقعیت فعلی', busy = false }) {
  const places = typeof store?.places === 'function' ? store.places() : [];
  const chip = (text, pressed, onClick, ico, extra = {}) => h('button', { type: 'button', class: ['cm-chip', 'fd-chip', 'pl-chip'], 'aria-pressed': String(pressed), onClick, ...extra },
    ico ? icon(ico) : null, h('span', { text }));
  return h('div', { class: 'pl-row', role: 'group', 'aria-label': label },
    h('span', { class: 'pl-row__label', text: label }),
    h('div', { class: 'pl-row__chips' },
      ...places.map(p => chip(placeLabel(p), current === p.id, () => { store?.setActivePlace?.(p.id); onPlace?.(p); }, PLACE_ICONS[p.kind])),
      onGps ? chip(busy ? 'در حال خواندن موقعیت…' : gpsLabel, current === 'gps', () => { store?.setActivePlace?.('gps'); onGps(); }, 'location_north_up_right_circle_fill', busy ? { disabled: 'true' } : {}) : null,
      onManage ? chip(places.length ? 'آدرس‌ها' : 'افزودن آدرس', false, onManage, 'plus') : null));
}
