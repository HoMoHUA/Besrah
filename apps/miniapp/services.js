// Product registry shared by global discovery, service cards and device-local saves.
// Service IDs are persisted in saved items. Keep legacy search terms while changing display names.
import { normalize } from './logic.js';
export const SERVICES = [
  { id: 'besrah', title: 'مسیر با جورین', subtitle: 'نقشه، مسیر، مترو و اتوبوس', status: 'live', logo: 'assets/services/besrah.svg', keywords: 'بسراه مسیر جورین Jorin Besrah نقشه مترو اتوبوس ریل خط ایستگاه رفت و آمد مسیر مسیریابی مبدأ مقصد خودرو پیاده نشانی اسنپ تاکسی',
    blurb: 'نقشه و مسیر مکان به مکان در همهٔ ایران با خودرو، پیاده و اسنپ؛ مترو و اتوبوس مشهد هم در همان صفحه است.', action: { type: 'view', view: 'trip' } },
  { id: 'food', title: 'جورین‌فود', subtitle: 'غذا، کافه و فروشگاه', status: 'live', logo: 'assets/services/food.svg', keywords: 'بسفود Besfood Jorin Food غذا رستوران اسنپ تپسی منو کافه فست فود شیرینی قنادی کیک گل فروشی سوپرمارکت نانوایی',
    blurb: 'جست‌وجوی دسته‌بندی‌شدهٔ رستوران، کافه، شیرینی، گل و خرید روزمره در مشهد با قیمت ثبت‌شده و لینک فروشنده.', action: { type: 'view', view: 'food' } },
  { id: 'pay', title: 'خرید با جورین', subtitle: 'جست‌وجو و مقایسه کالا', status: 'live', logo: 'assets/services/pay.svg', keywords: 'بسخرید بسپی خرید جورین Jorin خرید کالا قیمت مقایسه فروشنده هدفون ساعت پاوربانک خرید اقتصادی',
    blurb: 'قیمت ثبت‌شدهٔ کالاها را مقایسه کنید و شرایط خرید اقساطی اسنپ‌پی را ببینید.', action: { type: 'view', view: 'shop' } },
];
export const isLive = service => service?.status === 'live';
export function homeLayout(services = SERVICES) {
  return { primary: services.slice(0, 3), secondary: services.slice(3, 6), more: services.slice(6), moreCount: Math.max(0, services.length - 6) };
}
export function filterServices(query, services = SERVICES) {
  const key = normalize(query ?? '');
  return services.filter(s => !key || normalize(s.title + ' ' + s.subtitle + ' ' + (s.keywords ?? '')).includes(key));
}
