// Product registry shared by global discovery, service cards and device-local saves.
// Service IDs are persisted in saved items. Keep legacy search terms while changing display names.
import { normalize } from './logic.js';
export const SERVICES = [
  { id: 'besrah', title: 'جورین‌راه', hint: 'نقشه و مسیر', subtitle: 'نقشه، مسیر، مترو و اتوبوس', status: 'live', mark: 'rah', symbol: 'map_badge_local', keywords: 'جورین راه مسیر با جورین Jorin Rah بسراه مسیر جورین Jorin Besrah نقشه مترو اتوبوس ریل خط ایستگاه رفت و آمد مسیر مسیریابی مبدأ مقصد خودرو پیاده نشانی اسنپ تاکسی',
    blurb: 'نقشه و مسیر مکان به مکان در همهٔ ایران با خودرو، پیاده و اسنپ؛ مترو و اتوبوس مشهد هم در همان صفحه است.', action: { type: 'view', view: 'trip' } },
  { id: 'food', title: 'جورین‌فود', hint: 'غذا و کافه', subtitle: 'غذا، کافه و فروشگاه', status: 'live', mark: 'food', symbol: 'fork_knife', keywords: 'بسفود Besfood Jorin Food غذا رستوران اسنپ تپسی منو کافه فست فود شیرینی قنادی کیک گل فروشی سوپرمارکت نانوایی',
    blurb: 'جست‌وجوی دسته‌بندی‌شدهٔ رستوران، کافه، شیرینی، گل و خرید روزمره در مشهد با قیمت ثبت‌شده و لینک فروشنده.', action: { type: 'view', view: 'food' } },
  { id: 'pay', title: 'جورین‌کالا', hint: 'مقایسهٔ قیمت', subtitle: 'جست‌وجو و مقایسه کالا', status: 'live', mark: 'kala', symbol: 'cart_mirroring', keywords: 'جورین کالا خرید با جورین جورین خرید Jorin Kala بسخرید بسپی خرید جورین Jorin خرید کالا قیمت مقایسه فروشنده هدفون ساعت پاوربانک خرید اقتصادی',
    blurb: 'قیمت ثبت‌شدهٔ کالاها را مقایسه کنید و شرایط خرید اقساطی اسنپ‌پی را ببینید.', action: { type: 'view', view: 'shop' } },
];
// Two task shortcuts are also available through the catalogue, typed search and favourites.
export const TASKS = [
  { id: 'peyk', title: 'جورین‌پیک', hint: 'ارسال بسته', subtitle: 'مقایسهٔ کرایهٔ پیک', symbol: 'truck_box_fill',
    status: 'live', action: { type: 'view', view: 'peyk' }, keywords: 'پیک بسته مرسوله ارسال بار اسنپ باکس Jorin Peyk courier',
    blurb: 'مبدأ و مقصد را انتخاب کنید، نرخ‌های ارسال را ببینید و برای ثبت به سرویس‌دهنده بروید.' },
  { id: 'basket', title: 'سبد روزانه', hint: 'جمع خرید', subtitle: 'سبد خرید روزانهٔ جورین‌کالا', symbol: 'checkmark_cart_mirroring',
    status: 'live', action: { type: 'view', view: 'basket' }, keywords: 'سوپرمارکت لیست خرید سبد روزانه grocery',
    blurb: 'هزینهٔ یک فهرست خرید را در فروشگاه‌های مختلف با احتساب هزینهٔ ارسال و تخفیف مقایسه کنید.' },
];
export const CATALOG = [...SERVICES, ...TASKS];
export const isLive = service => service?.status === 'live';
export function homeLayout(services = SERVICES) {
  return { primary: services.slice(0, 3), secondary: services.slice(3, 6), more: services.slice(6), moreCount: Math.max(0, services.length - 6) };
}
export function filterServices(query, services = SERVICES) {
  const key = normalize(query ?? '');
  return services.filter(s => !key || normalize(s.title + ' ' + s.subtitle + ' ' + (s.keywords ?? '')).includes(key));
}
