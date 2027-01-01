// Embedded by build-kit.mjs. All previews run offline and leave the app and user storage untouched.
const root = document.documentElement;
const $ = selector => document.querySelector(selector);
const number = n => n.toLocaleString('fa-IR');
function el(tag, text = '') {
  const n = document.createElement(tag);
  n.textContent = text;
  return n;
}
function glyph(name, extra = '') {
  const n = el('i');
  n.className = 'hms hms-' + name + ' ' + extra;
  n.setAttribute('aria-hidden', 'true');
  return n;
}
function toggleTheme(dark) {
  root.dataset.theme = dark ? 'dark' : 'light';
  $('#theme').setAttribute('aria-pressed', String(dark));
  $('#theme').replaceChildren(glyph(dark ? 'sun_max' : 'moon'), dark ? 'حالت روشن' : 'حالت تیره');
}
toggleTheme(false);
$('#theme').onclick = () => toggleTheme(root.dataset.theme === 'light');
const examples = {
  besrah: ['کجا می‌روید؟', 'نام مکان، نشانی یا ایستگاه مقصد را بنویسید.'],
  food: ['چه غذایی می‌خواهید؟', 'نام غذا را جست‌وجو کنید و سقف قیمت را انتخاب کنید.'],
  pay: ['قیمت کدام کالا را می‌خواهید؟', 'قیمت ثبت‌شده و زمان بررسی هر فروشنده را کنار هم ببینید.'],
};
const productNames = { rah: 'Rah', food: 'Food', kala: 'Kala' };
const rationale = {
  rah: 'ساقهٔ J فلش مسیر است و نقطه، مقصد. در اندازهٔ کوچک، خط‌چین حذف می‌شود.',
  food: 'ساقهٔ J به چنگال می‌رسد. جای گاز روی لقمهٔ طلایی به سمت چنگال است.',
  kala: 'دستهٔ ساک از بالای نقطه تا سرِ J می‌رسد. قوس حرف، بدنهٔ ساک است.',
};
let selected;
function drawMark(s) {
  return serviceMark(s.mark, { compact: $('#compact').checked });
}
for (const s of services) {
  const button = el('button');
  button.className = 'svc';
  button.append(drawMark(s), el('b', s.title), el('span', s.hint));
  button.onclick = () => {
    for (const b of $('#services').children) b.setAttribute('aria-pressed', String(b === button));
    const [title, sub] = examples[s.id];
    selected = s;
    $('#asset-title').textContent = 'نشان ' + s.title;
    $('#asset-note').textContent = rationale[s.mark];
    $('#export-status').textContent = '';
    const group = el('div'), key = el('small', 'Jorin ' + productNames[s.mark]);
    key.dir = 'ltr';
    group.append(el('b', title), el('p', sub));
    $('#example').replaceChildren(serviceMark(s.mark, { compact: true }), group, key);
  };
  $('#services').append(button);
}
$('#services button').click();

$('#mono').onchange = () => $('#products').classList.toggle('mono-marks', $('#mono').checked);
$('#compact').onchange = () => {
  $('#services').classList.toggle('small-marks', $('#compact').checked);
  Array.from($('#services').children).forEach((button, i) => button.firstChild.replaceWith(drawMark(services[i])));
};

// Resolve the theme colours on the actual rendered mark. Exports contain no
// stylesheet, external resources, scripts or references to the rest of the kit.
function standaloneMark() {
  const source = $('#services [aria-pressed="true"] svg');
  const svg = source.cloneNode(true);
  const size = $('#compact').checked ? 44 : 1024;
  for (const attr of ['aria-hidden', 'class', 'focusable', 'data-mark', 'fill']) svg.removeAttribute(attr);
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('role', 'img');
  Array.from(svg.children).forEach((part, i) => {
    part.removeAttribute('class');
    part.setAttribute('fill', getComputedStyle(source.children[i]).fill);
  });
  const title = document.createElementNS(svg.namespaceURI, 'title');
  title.textContent = selected.title;
  svg.prepend(title);
  return new XMLSerializer().serializeToString(svg);
}
function downloadMark(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = el('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function exportMark(format) {
  const mode = ($('#mono').checked ? 'mono-' : '') + root.dataset.theme;
  const name = 'Jorin-' + productNames[selected.mark] + '-' + mode + ($('#compact').checked ? '-small' : '');
  const source = new Blob([standaloneMark()], { type: 'image/svg+xml;charset=utf-8' });
  $('#export-status').textContent = '';
  if (format === 'svg') return downloadMark(source, name + '.svg');
  const url = URL.createObjectURL(source);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = el('canvas');
    canvas.width = canvas.height = img.naturalWidth;
    canvas.getContext('2d').drawImage(img, 0, 0);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw Error('PNG');
    downloadMark(png, name + '.png');
  } catch {
    $('#export-status').textContent = 'ذخیرهٔ PNG در این مرورگر ممکن نشد. نسخهٔ SVG را بگیرید.';
  } finally {
    URL.revokeObjectURL(url);
  }
}
$('#svg-file').onclick = () => exportMark('svg');
$('#png-file').onclick = () => exportMark('png');

// The active and inactive pairs come from the real navigation bar.
for (const item of tabs) {
  const tab = el('button');
  tab.append(glyph(item.outline), el('span', item.title));
  tab.onclick = () => {
    Array.from($('#tabs').children).forEach((button, index) => {
      const active = button === tab;
      button.setAttribute('aria-pressed', String(active));
      button.firstChild.className = 'hms hms-' + (active ? tabs[index].filled : tabs[index].outline);
    });
  };
  $('#tabs').append(tab);
}
$('#tabs button').click();

async function copy(text, notice) {
  notice.textContent = text;
  try {
    await navigator.clipboard.writeText(text);
    notice.textContent = 'کپی شد';
  } catch {
    if (notice === $('#notice')) {
      $('#code').focus();
      $('#code').select();
      notice.textContent = 'کد را کپی کنید';
    }
  }
}
const groups = {
  'جورین': [...services.map(s => s.symbol), 'tram_fill','bus_fill','location_north_up_right_circle_fill',
    'wand_and_stars','wallet','star_rosette','swap','plus','minus','xmark','arrow_left',
    ...tabs.flatMap(t => [t.outline, t.filled])],
  'راه': /^(route|map|road|location|mappin|arrow|car_|bus_|tram|traffic|train|figure_walk|compass|flag|taxi|swap)/,
  'فود': /fork_knife|cup|food|tea_|cake|water|gift|flame|leaf|apple|takeout|restaurant/,
  'کالا': /bag|cart|price|package|tag|barcode|cube|box|store|shop|sale|percent|shipping/,
  'حساب': /wallet|creditcard|star_rosette|lock|password|person|shield|faceid|fingerprint|key_|phone|crown/,
  'دستیار': /(^AI|wand|bubble|message|mic|pencil|text_|lightbulb|speaker)/,
  'همه': /.*/,
};
const keys = [
  ['نقشه مسیر مسیریابی مقصد جهت راه آدرس نشانی مکان موقعیت', /^(route_plan|road|map|mappin|location|flag|compass)/],
  ['کیف پول اعتبار پرداخت کارت قسط', /wallet|creditcard|money|bank/],
  ['اشتراک پلاس عضویت', /star_rosette|crown|medal/],
  ['اتوبوس ایستگاه', /^(bus_|tram_)/], ['قطار مترو', /^(train|tram)/],
  ['خودرو تاکسی ماشین سواری', /^car_/], ['پیاده رفتن', /figure_walk/],
  ['فود رستوران غذا چنگال قاشق کارد', /fork_knife/], ['کافه قهوه چای', /cup/],
  ['خرید کالا فروش سبد کیسه فروشگاه بسته قیمت', /^(bag|cart|cube|barcode|tag|store|shop|box)/],
  ['قلب ذخیره علاقه نشان پسند', /heart|bookmark/], ['تنظیمات چرخ دنده', /gear/],
  ['خانه صفحه اصلی', /^house/], ['کاربر پروفایل حساب شخص', /^person/],
  ['دستیار هوش مصنوعی جادو گفت و گو پرسش بپرس', /^(wand|AI|ellipsis_bubble|text_bubble)/],
  ['زمان ساعت انتظار', /^(clock|time|hourglass|alarm)/], ['قفل ورود امنیت رمز', /^(lock|key_|shield|password)/],
  ['جستجو جست و جو ذره بین سرچ', /magnifyingglass/], ['برگشت بازگشت فلش پیکان جهت', /^(arrow_|chevron_)/],
  ['تایید تأیید تیک', /^checkmark/], ['بستن حذف ضربدر', /^(xmark|trash)/],
  ['سرویس خدمات شبکه بیشتر', /^(square_(fill_)?grid|ellipsis)/],
  ['بزرگنمایی کوچک‌نمایی زوم', /^(plus|minus)$/],
];
const fold = s => s.toLowerCase().trim().replace(/^hms-/, '').replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/[\s_‌-]+/g,'');
const query = $('#query'), results = $('#results');
let group = 'جورین', limit = 42;
function selectSymbol(key) {
  $('#preview').className = 'hms hms-' + key;
  $('#code').value = "icon('" + key + "')";
  $('#notice').textContent = '';
}
function render() {
  const term = fold(query.value);
  const current = groups[group];
  const matches = keys.filter(([words]) => fold(words).includes(term)).map(([,pattern]) => pattern);
  const list = term ? symbols.filter(k => fold(k).includes(term) || matches.some(r => r.test(k)))
    : Array.isArray(current) ? current : symbols.filter(k => current.test(k));
  for (const b of $('#tags').children) b.setAttribute('aria-pressed', String(!term && group === b.textContent));
  $('#count').textContent = list.length ? number(list.length) + ' نتیجه از ' + number(symbols.length) + ' نماد · برای انتخاب روی نماد بزنید.' : 'نمادی پیدا نشد. یک نام کوتاه‌تر یا معادل انگلیسی را امتحان کنید.';
  results.replaceChildren();
  for (const name of list.slice(0, limit)) {
    const button = el('button'), label = el('bdi', name);
    label.dir = 'ltr';
    button.append(glyph(name), label);
    button.onclick = () => selectSymbol(name);
    results.append(button);
  }
  $('#more').hidden = list.length <= limit;
}
function updateWeight() {
  results.style.setProperty('--hms-weight', $('#weight').value);
  $('#preview').style.setProperty('--hms-weight', $('#weight').value);
  $('#value').value = number(Number($('#weight').value));
}
for (const key of Object.keys(groups)) {
  const b = el('button', key);
  b.onclick = () => { group = key; query.value = ''; limit = 42; render(); };
  $('#tags').append(b);
}
query.oninput = () => { limit = 42; render(); };
$('#more').onclick = () => { limit += 42; render(); };
$('#weight').oninput = updateWeight;
$('#size').onchange = () => results.style.setProperty('--preview-size', $('#size').value + 'px');
$('#copy').onclick = () => copy($('#code').value, $('#notice'));
updateWeight();
render();

const stage = $('.waits');
const cards = [...stage.querySelectorAll('.motion')];
const preference = matchMedia('(prefers-reduced-motion: reduce)');
function play(card) {
  card.querySelector('.player').replaceChildren(loadingMark(card.dataset.kind));
}
function resetTime() {
  $('#seek').value = 0;
  $('#time').value = '';
  for (const stop of $('#stops').children) stop.setAttribute('aria-pressed', 'false');
}
function playAll() {
  cards.forEach(play);
  resetTime();
}
function preferenceChanged() {
  $('#system').textContent = preference.matches ? '· کاهش حرکت در دستگاه فعال است.' : '';
  root.dataset.motion = $('#reduce').checked || preference.matches ? 'reduce' : 'auto';
  $('#keyframes').hidden = root.dataset.motion === 'reduce' || !Element.prototype.getAnimations;
  if (stage.querySelector('svg')) playAll();
}
$('#reduce').onchange = preferenceChanged;
preference.addEventListener?.('change', preferenceChanged);
preferenceChanged();
let observer;
function start() {
  observer?.disconnect();
  playAll();
}
$('#play-all').onclick = start;
for (const card of cards) {
  card.querySelector('button').onclick = () => {
    if (!stage.querySelector('svg')) return start();
    play(card);
    resetTime();
  };
}
if ('IntersectionObserver' in window) {
  observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) start();
  }, { threshold: .15 });
  observer.observe(stage);
} else start();
// Compare all four real loaders at the same instant, including after their last frame.
function seek(ms) {
  if (cards.some(card => !card.querySelector('.player').getAnimations({ subtree: true }).length)) start();
  for (const animation of cards.flatMap(card => card.querySelector('.player').getAnimations({ subtree: true }))) {
    animation.pause();
    animation.currentTime = ms;
  }
  $('#seek').value = ms;
  $('#time').value = number(ms) + ' میلی‌ثانیه';
  for (const stop of $('#stops').children) stop.setAttribute('aria-pressed', String(+stop.dataset.ms === ms));
}
$('#seek').oninput = e => seek(+e.target.value);
for (const stop of $('#stops').children) stop.onclick = () => seek(+stop.dataset.ms);
const colorNames = { ink: 'مرکب', night: 'سبز شب', mint: 'نعنایی', apricot: 'زردآلویی', paper: 'کاغذ', action: 'سبز دکمه' };
for (const [name, color] of Object.entries(palette)) {
  const btn = el('button'), value = el('bdi', color);
  value.dir = 'ltr';
  btn.style.backgroundColor = color;
  btn.style.color = ['ink', 'night', 'action'].includes(name) ? '#fff' : palette.night;
  btn.append(el('span', colorNames[name]), value);
  btn.onclick = () => copy(color, $('#hex'));
  $('#colors').append(btn);
}
