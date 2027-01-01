// An in-memory comparison for the current tab. Never rank a partial list as a complete basket.
import { h, icon, backButton } from '../ui/dom.js';
import { loading } from '../ui/loading.js';
import { normalize } from '../logic.js';

const fa = n => n.toLocaleString('fa-IR');
const money = n => fa(n) + ' تومان';
const note = text => h('p', { class:'fd-note', text });
const btn = (label, onClick) => h('button', { class:'cm-chip fd-chip', type:'button', onClick }, label);
const amount = (label, value = '') => h('input', { class:'fd-input', inputmode:'numeric', maxlength:14, value, placeholder:label, 'aria-label':label });
export function tomanValue(text) {
  const raw = normalize(text);
  if (!/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)$/.test(raw)) return null;
  const digits = raw.replace(/[,٬]/g,'');
  return /^\d{1,10}$/.test(digits) ? Number(digits) : null;
}
export function groceryGroups(rows, now = Date.now()) {
  const items = new Map();
  for (const { vendor, item, listing } of rows) {
    const at = Date.parse(vendor?.capturedAt), expires = Math.min(at + 48*3600000, Date.parse(listing?.validUntil));
    if (!vendor?.id || !['snappfood','tapsifood'].includes(vendor.provider) || !(expires > now) || at > now ||
        !listing?.comparisonKey || item?.priceState !== 'known' || !Number.isSafeInteger(item.finalPriceToman) || item.finalPriceToman <= 0) continue;
    const key = JSON.stringify([vendor.vertical, listing.comparisonKey, normalize(item.name), normalize(item.variation)]);
    const title = [item.name, item.variation !== item.name && item.variation].filter(Boolean).join(' · ');
    if (!items.has(key)) items.set(key, { key, title, offers:new Map() });
    const offers = items.get(key).offers;
    const id = JSON.stringify([vendor.provider, vendor.id]);
    const price = item.finalPriceToman;
    if (offers.has(id) && offers.get(id)?.price !== price) offers.set(id, null);
    else offers.set(id, { vendor, price, expires, at });
  }
  for (const item of items.values()) for (const [id,v] of item.offers) if (!v) item.offers.delete(id);
  return [...items.values()].filter(item => item.offers.size);
}

export function compareBasket(lines, vendors, now = Date.now()) {
  return vendors.map(shop => {
    let subtotal = 0;
    const missing = [];
    for (const line of lines) {
      const offer = line.offers.get(shop.id);
      if (!offer || !(offer.expires > now) || !Number.isSafeInteger(offer.price) || offer.price < 1 ||
          !Number.isInteger(line.qty) || line.qty < 1 || line.qty > 99) missing.push(line.title);
      else subtotal += offer.price * line.qty;
    }
    const shipping = tomanValue(shop.shipping), discount = tomanValue(shop.discount || '0');
    const valid = !missing.length && lines.length && shipping !== null && discount !== null &&
      discount <= subtotal && Number.isSafeInteger(subtotal + shipping);
    return { shop, missing, subtotal, total:valid ? subtotal + shipping - discount : null };
  }).sort((a,b) => (a.total ?? Infinity) - (b.total ?? Infinity) || a.missing.length - b.missing.length);
}

export function createBasket({ api, actions }) {
  const lines = [], vendors = new Map();
  let query, timer, serial = 0;
  const results = h('div',{class:'jr-stack','aria-live':'polite'});
  const list = h('div',{class:'jr-stack'});
  const forms = h('div',{class:'jr-stack'});
  const ranking = h('div',{class:'jr-stack','aria-live':'polite'});
  const input = h('input',{class:'fd-input',type:'search',maxlength:60,placeholder:'مثلاً شیر یک لیتری', 'aria-label':'نام و اندازهٔ کالا',
    onInput: cancelSearch });
  const category = h('select',{class:'fd-input','aria-label':'نوع فروشگاه'},
    ...[['grocery','سوپرمارکت'],['produce','میوه و سبزی'],['protein','پروتئین'],['bakery','نانوایی'],['nuts','آجیل و خشکبار']]
      .map(([value,title]) => h('option',{value},title)));
  category.addEventListener('change', cancelSearch);
  const budget = amount('بودجهٔ سبد به تومان');
  budget.addEventListener('input', rank);
  const shopName = h('input',{class:'fd-input',maxlength:42,placeholder:'نام فروشگاه', 'aria-label':'نام فروشگاه دستی'});
  function cancelSearch() {
    query?.abort(); query = null;
    results.replaceChildren();
  }
  function add(item) {
    const prior = lines.find(l => l.key === item.key);
    if (prior) {
      for (const [id, offer] of prior.offers) {
        if (vendors.has(id) && !vendors.get(id).vendor) item.offers.set(id,offer);
      }
      prior.qty = Math.min(99,prior.qty+1);
      prior.offers = item.offers;
    }
    else lines.push({ ...item, qty:1 });
    for (const [id,{vendor}] of item.offers) {
      if (!vendor) continue;
      const name = [vendor.name, vendor.branch, vendor.provider === 'snappfood' ? 'اسنپ‌فود' : 'تپسی‌فود'].filter(Boolean).join(' · ');
      if (!vendors.has(id)) vendors.set(id,{id, name, vendor, shipping:'', discount:''});
    }
    input.value = '';
    cancelSearch();
    draw();
  }
  function manualItem() {
    const title = input.value.trim();
    if (!title) { input.focus(); return; }
    const key = 'manual:' + title;
    add({ key, title, offers:lines.find(l=>l.key===key)?.offers ?? new Map() });
  }
  function manualShop() {
    const name = shopName.value.trim();
    if (!name) { shopName.focus(); return; }
    const id = 'shop:' + ++serial;
    vendors.set(id,{id, name:name+' · دستی', shipping:'', discount:''});
    shopName.value = ''; draw();
  }
  async function search(e) {
    e.preventDefault();
    cancelSearch();
    const q = input.value.trim();
    if (!q) { input.focus(); return; }
    const mine = query = new AbortController();
    results.replaceChildren(loading('جست‌وجوی قیمت‌های ثبت‌شده…','kala'));
    try {
      const data = await api.foodSearch({q, view:'items', vertical:category.value, limit:30},mine.signal);
      if (query !== mine) return;
      const groups = groceryGroups(data.items);
      results.replaceChildren(note(groups.length ? 'نام و اندازهٔ یکسان را انتخاب کنید. حداکثر ۳۰ نتیجه بررسی شده است.' : 'قیمت قابل مقایسه‌ای در ۴۸ ساعت اخیر پیدا نشد. می‌توانید دستی اضافه کنید.'),
        ...groups.map(item => btn(item.title+' · '+fa(item.offers.size)+' فروشگاه', () => add(item))));
    } catch { if (query === mine) results.replaceChildren(note('قیمت‌ها دریافت نشد. دوباره جست‌وجو کنید یا قیمت را دستی بنویسید.')); }
  }
  function rank() {
    clearTimeout(timer);
    const now = Date.now();
    const active = [...vendors.values()].filter(s => !s.vendor || lines.some(l => l.offers.has(s.id)));
    const rows = compareBasket(lines,active,now);
    const cap = tomanValue(budget.value);
    const complete = rows.filter(r => r.total !== null);
    const output = [];
    if (budget.value && cap === null) output.push(note('بودجه را با عدد صحیح به تومان وارد کنید.'));
    if (complete.length > 1) output.push(h('b',{}, complete[0].total === complete[1].total ? 'چند سبد کامل هم‌قیمت‌اند' :
      'اختلاف دو سبد کامل اول · '+money(complete[1].total-complete[0].total)));
    for (const { shop, total, missing, subtotal } of rows) {
      const text = missing.length ? 'بدون قیمت معتبر برای '+missing.join('، ') :
        total === null ? 'جمع اقلام '+money(subtotal)+' · ارسال و تخفیف را بررسی کنید' :
        money(total)+(cap===null ? '' : total>cap ? ' · '+money(total-cap)+' بالاتر از بودجه' : ' · در بودجه');
      output.push(h('div',{class:'jr-result'},h('b',{},shop.name),h('span',{},text)));
    }
    ranking.replaceChildren(...(lines.length ? output : []));
    let next = Infinity;
    for (const line of lines) for (const o of line.offers.values()) if (o.expires>now) next=Math.min(next,o.expires);
    if (Number.isFinite(next)) timer = setTimeout(draw,next-now+1);
  }
  function editor(shop) {
    const name = h('b',{},shop.name);
    const fields = lines.map(line => {
      const offer = line.offers.get(shop.id);
      if (shop.vendor) return note(line.title+' × '+fa(line.qty)+' · '+
        (offer?.expires > Date.now() ? money(offer.price*line.qty)+' · '+new Date(offer.at).toLocaleString('fa-IR') : 'قیمت معتبر ندارد'));
      const price = amount('قیمت واحد '+line.title,offer?.price ?? '');
      price.addEventListener('input',()=>{
        line.offers.set(shop.id,{ price:tomanValue(price.value),expires:Infinity });
        rank();
      });
      return h('label',{},line.title+' × '+fa(line.qty),price);
    });
    const charges = [['shipping','ارسال'],['discount','تخفیف اضافه']].map(([key,label])=>{
      const field=amount(key==='shipping'?'اجباری':'اختیاری',shop[key]);
      field.addEventListener('input',()=>{ shop[key]=field.value; rank(); });
      return h('label',{},label,field);
    });
    const v=shop.vendor;
    return h('section',{class:'cm-card jr-stack'},name,...fields,h('div',{class:'jr-inline'},...charges),
      v ? btn('مشاهدهٔ فروشگاه',()=>actions.go('food',{vendorId:v.id})) :
        btn('حذف فروشگاه',()=>{vendors.delete(shop.id);for (const l of lines) l.offers.delete(shop.id);draw();}));
  }
  function draw() {
    list.replaceChildren(...lines.map(l => h('div',{class:'jr-inline jr-line'},
      h('b',{},l.title),
      h('button',{type:'button',class:'cm-icon-btn','aria-label':'افزایش '+l.title, disabled:l.qty>=99,onClick:()=>{l.qty++;draw();}},icon('plus')),
      h('span',{},fa(l.qty)),
      h('button',{type:'button',class:'cm-icon-btn','aria-label':(l.qty===1?'حذف ':'کاهش ')+l.title,onClick:()=>{
        if (--l.qty===0) lines.splice(lines.indexOf(l),1);draw();
      }},icon(l.qty===1?'trash':'minus')))));
    for (const [id,s] of vendors) if (s.vendor && !lines.some(l=>l.offers.has(id))) vendors.delete(id);
    forms.replaceChildren(...[...vendors.values()].map(editor));
    rank();
  }
  const el=h('div',{class:'view jr-task',dataset:{view:'basket'}},
    h('header',{class:'metro-head'},backButton('بازگشت',actions.back),h('h1',{},'سبد روزانه')),
    h('form',{class:'cm-card jr-stack',onSubmit:search},
      h('b',{},'از کجا خرید کنم؟'),note('قیمت‌های ثبت‌شدهٔ مشهد · موجودی تضمین نشده است. سبد فقط در همین صفحه تا بارگذاری مجدد می‌ماند.'),
      category,input,h('div',{class:'jr-inline'},h('button',{class:'cm-btn',type:'submit'},'جست‌وجو'),btn('افزودن دستی',manualItem)),results),
    list,budget,ranking,
    note('همهٔ مبالغ به تومان است. برای ارسال رایگان صفر وارد کنید. فقط سبدهای کامل با هزینهٔ ارسال مشخص رتبه می‌گیرند.'),
    h('div',{class:'jr-inline'},shopName,btn('افزودن فروشگاه',manualShop)),forms);
  return {el,onShow:draw,onHide(){cancelSearch();clearTimeout(timer);}};
}
