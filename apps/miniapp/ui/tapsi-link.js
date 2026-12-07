// «قیمت لحظه‌ای تپسی» next to Snapp's: what Tapsi charges for the same trip, and who is cheaper right now. Prices only: nothing
// is requested here directly; with a linked Tapsi account each service gets «درخواست» (ui/tapsi-ride.js), and
// «باز کردن در تپسی» opens Tapsi's own page with the trip filled in.
import { brandMark } from './ride-brand.js';
import { h } from './dom.js';

const NOT_CAR = new Set([7, 18, 31]);   // bikes and the intercity service are not comparable with a city car
// «اسنپ» + «اسنپ اکوپلاس» must not read «اسنپ اسنپ اکوپلاس»: the provider is added only when the service name lacks it.
const rideLabel = (provider, name) => { const p = provider === 'tapsi' ? 'تپسی' : 'اسنپ'; return String(name).startsWith(p) ? name : `${p} ${name}`; };
const toman = n => `${n.toLocaleString('fa-IR')} تومان`;

/** Tapsi's address for a trip: it opens on the price list with «درخواست تپسی» (longitude first, JSON arrays). */
export function tapsiLink(from, to) {
  const f = `[${from.lon},${from.lat}]`, t = `[[${to.lon},${to.lat}]]`;
  return `https://app.tapsi.cab/preview?origin=${encodeURIComponent(f)}&destinations=${encodeURIComponent(t)}`;
}

// Intercity services are not a city ride: they are listed but never compared with a city car.
const INTERCITY = /INTER_CITY/;
const tapsiCars = data => (data?.services ?? []).filter(s => s.group === 'car' && s.enabled && Number.isInteger(s.priceToman) && !INTERCITY.test(s.key));
const snappCars = data => (data?.services ?? []).filter(s => s.enabled && Number.isInteger(s.priceToman) && !NOT_CAR.has(s.id));

/**
 * Snapp against Tapsi for one trip. `like` compares the two plain city-car services (اسنپ and تپسی عادی); `cheapest` is the lowest car
 * price of either (it may be a service that makes the rider wait, such as باهمسفر). Null parts when a side has no price.
 */
export function compareRides(snapp, tapsi) {
  const tCars = tapsiCars(tapsi), sCars = snappCars(snapp);
  const sMain = sCars.find(s => s.id === 1) ?? null, tMain = tCars.find(s => s.key === 'STANDARD') ?? null;
  let like = null;
  if (sMain && tMain) {
    const diff = sMain.priceToman - tMain.priceToman;
    like = { snapp: sMain.priceToman, tapsi: tMain.priceToman, diff: Math.abs(diff), cheaper: diff === 0 ? 'same' : diff > 0 ? 'tapsi' : 'snapp' };
  }
  const all = [...sCars.map(s => ({ provider: 'snapp', name: s.name, priceToman: s.priceToman, note: null })),
    ...tCars.map(s => ({ provider: 'tapsi', name: s.name, priceToman: s.priceToman, note: s.key.startsWith('WAIT_') ? s.subtitle : null }))];
  const cheapest = all.length ? all.reduce((a, b) => (b.priceToman < a.priceToman ? b : a)) : null;
  return { like, cheapest, both: Boolean(sCars.length && tCars.length) };
}

/** The line that says who is cheaper, or null when only one side has a price. */
export function verdictText(cmp) {
  if (!cmp?.like) return null;
  const { like } = cmp;
  if (like.cheaper === 'same') return 'اسنپ و تپسی عادی همین الان قیمت یکسان دارند.';
  return `${like.cheaper === 'tapsi' ? 'تپسی عادی' : 'اسنپ'} ${toman(like.diff)} ارزان‌تر از ${like.cheaper === 'tapsi' ? 'اسنپ' : 'تپسی عادی'} است.`;
}

/** The Tapsi price block. `snapp` is Snapp's price answer for the same trip (when the person linked Snapp) to compare with. */
export function tapsiPriceBlock(data, { snapp = null, trip = null, faTime, onOpen, onRequest = null } = {}) {
  const items = (data?.services ?? []).filter(s => (s.group === 'car' || s.group === 'moto') && s.enabled && Number.isInteger(s.priceToman)).slice(0, 5);
  if (!items.length) return null;
  const cmp = compareRides(snapp, data), verdict = verdictText(cmp);
  const when = faTime && data.retrievedAt ? faTime(data.retrievedAt) : '';
  return h('section', { class: ['cm-card', 'tapsi-price', 'ride-card', 'ride-card--tapsi'], 'aria-label': 'قیمت لحظه‌ای تپسی' },
    h('header', { class: 'ride-head' }, brandMark('tapsi'), h('h3', { class: 'snapp-price__title', text: 'قیمت لحظه‌ای تپسی' })),
    verdict ? h('p', { class: ['tapsi-price__verdict', `tapsi-price__verdict--${cmp.like.cheaper}`], role: 'status', text: verdict }) : null,
    cmp.both && cmp.cheapest ? h('p', { class: 'tapsi-price__cheapest' },
      h('span', { text: 'ارزان‌ترین ماشین الان:' }),
      h('b', { text: ` ${rideLabel(cmp.cheapest.provider, cmp.cheapest.name)} ${toman(cmp.cheapest.priceToman)}` }),
      cmp.cheapest.note ? h('small', { text: ` (${cmp.cheapest.note})` }) : null) : null,
    h('ul', { class: 'snapp-price__list' }, items.map(s => h('li', null,
      h('span', { class: 'snapp-price__name', text: s.name }),
      h('b', { class: 'snapp-price__toman', text: toman(s.priceToman) }),
      s.subtitle ? h('small', { text: s.subtitle }) : null,
      h('small', { class: 'tapsi-price__offer', text: Number.isInteger(s.priceHighToman) && s.priceHighToman > s.priceToman
        ? `پیشنهاد قیمت: تا ${toman(s.priceHighToman)}` : 'پیشنهاد قیمت: بعد از ثبت درخواست، در خود تپسی' }),
      onRequest && !INTERCITY.test(s.key) ? h('button', { type: 'button', class: ['cm-btn', 'cm-btn--sm', 'ride-btn--tapsi'], onClick: () => onRequest(s) }, `درخواست ${rideLabel('tapsi', s.name)}`) : null))),
    h('p', { class: 'fd-note', text: 'تپسی برای همهٔ سرویس‌ها «پیشنهاد قیمت» دارد؛ برای سرویس‌هایی که اینجا عددش نیامده، تپسی پیشنهاد را فقط وقتی درخواست فعال است (هنگام جست‌وجوی راننده) نشان می‌دهد.' }),
    !snapp ? h('p', { class: 'fd-note', text: 'برای مقایسهٔ خودکار با اسنپ، حساب اسنپ را در پروفایل وصل کنید.' }) : null,
    !onRequest ? h('p', { class: 'fd-note', text: 'برای درخواست تپسی از همین‌جا، حساب تپسی را در پروفایل وصل کنید.' }) : null,
    h('p', { class: 'fd-note', text: `${data.sessionKind === 'user' ? 'با حساب تپسی شما' : 'استعلام عمومی'}${when ? `، دریافت ${when}` : ''}. قیمت قطعی هنگام درخواست تعیین می‌شود.` }),
    trip && onOpen ? h('button', { type: 'button', class: ['cm-btn', 'ride-btn--tapsi'], onClick: () => onOpen(tapsiLink(trip.from, trip.to)) }, h('img', { src: 'assets/brands/tapsi.png', alt: '', width: 20, height: 20 }), 'باز کردن در تپسی') : null);
}
