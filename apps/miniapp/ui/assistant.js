import { loading } from './loading.js';
// The server owns the dialogue. This view keeps only the open tab's handle and revision.
// No message, model permission, device location or result enters history/localStorage.
import { h, icon } from './dom.js';
import { askRoute } from '../ask.js';
import { resolveUserCoords } from '../logic.js';
import { weekdayName } from './routine.js';

const num = n => Number(n).toLocaleString('fa-IR');
const money = n => num(n) + ' تومان';
const note = text => h('p', {class:'fd-note',text});
const btn = (label,fn,primary=false) => h('button',{type:'button',class:['cm-btn','cm-btn--sm',!primary && 'cm-btn--ghost'],onClick:fn},label);
const row = (...kids) => h('div',{class:'fd-actions bi-actions'},...kids);
const labels = {restaurant:'رستوران',fast_food:'فست‌فود',cafe:'کافه',bakery:'نانوایی',sweets:'شیرینی',flowers:'گل',produce:'میوه',grocery:'سوپرمارکت',nuts:'آجیل',protein:'پروتئین',other:'سایر'};
const priorities = {price:'قیمت کمتر',time:'زمان کمتر',walk:'پیاده‌روی کمتر',cost:'هزینهٔ کمتر',balanced:'متعادل'};
const meals = {breakfast:'صبحانه',lunch:'ناهار',dinner:'شام'};
const time = iso => new Date(iso).toLocaleString('fa-IR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Tehran'});

export function deviceMemory(prefs={}) {
  const values={};
  for (const k of ['foodBudgetToman','foodPreferredVerticals','shopBudgetToman','transitPriority']) {
    if (prefs[k]!=null && (!Array.isArray(prefs[k]) || prefs[k].length)) values[k]=prefs[k];
  }
  if (prefs.shopPriority==='price') values.shopPriority='price';
  return values;
}
function describe(prefs) {
  return [prefs.foodBudgetToman && 'سقف غذا '+money(prefs.foodBudgetToman),prefs.shopBudgetToman && 'سقف خرید '+money(prefs.shopBudgetToman),
    prefs.transitPriority && 'مسیر · '+priorities[prefs.transitPriority],
    prefs.shopPriority==='price' && 'خرید · قیمت کمتر',
    prefs.foodPreferredVerticals?.map(x=>labels[x]).join('، ')].filter(Boolean).join(' · ') || 'چیزی انتخاب نشده';
}

// All dates are derived in Tehran even on a traveller's device. No place identifier is returned.
export function week(routine, instant = new Date()) {
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tehran',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant).map(x=>[x.type,x.value]));
  const start = Date.UTC(+parts.year,+parts.month-1,+parts.day);
  const at=Number(parts.hour)*60+Number(parts.minute), rows=[];
  for(let offset=0;offset<7;offset++) {
    const date=new Date(start+offset*86400000), day=(date.getUTCDay()+1)%7;
    for(const slot of Object.keys(meals)) {
      if(!routine?.blocks?.some(b=>b.days.includes(day)&&b.meals.includes(slot))) continue;
      const prefs=routine.prefs?.[slot]??[], clock=routine.times?.[slot]??'12:00';
      const [hour,minute]=clock.split(':').map(Number);
      const gap=hour*60+minute-at;
      const key=date.toISOString().slice(0,10)+':'+slot;
      const nth=Math.floor(date.getTime()/86400000);
      rows.push({key, day:weekdayName(day), slot, dish:prefs.length ? prefs[nth%prefs.length] : null,
        budget:routine.budget?.[slot]??null,clock,
        due:routine.ask===true && offset===0 && at>=420 && at<1320 && gap>=-30 && gap<=60});
    }
  }
  return rows;
}

export function createAssistant({api,store,actions,vendorId}) {
  const host=h('div',{class:'bi-host',hidden:true});
  if (!api?.assistantStatus) return {el:host,show(){},hide(){}};
  let revision=0, conversationId, seq=0, ctrl, busy=false, expires, status, timer;
  const question=h('input',{class:'fd-input',type:'text',maxlength:'200',autocomplete:'off',dir:'auto',
    placeholder:vendorId?'مثلاً دو تا پیتزا و یه نوشابه':'مثلاً ناهار برای دو نفر تا ۴۰۰ هزار تومان','aria-label':'پیام به دستیار جورین'});
  const feed=h('div',{class:'bi-feed','aria-live':'polite'}), privacy=h('div',{class:'bi-privacy'});
  const plan=h('div',{class:'bi-plan'}), preview=h('div',{class:'bi-prompt'});
  const use=h('input',{type:'checkbox'}),model=h('input',{type:'checkbox'});
  const send=h('button',{class:'cm-btn',type:'submit'},'بپرس');
  const panel=h('details',{class:'bi-panel cm-card'});
  const handle=()=> conversationId ? {conversationId,expectedRevision:revision} : {};
  const wait = active => { panel.dataset.busy=String(active); busy=active; send.disabled=active; question.disabled=active; feed.setAttribute('aria-busy',String(active)); };
  function reset(notify=false) {
    ++seq; ctrl?.abort(); clearTimeout(expires);
    if(notify && conversationId) api.assistantPost('forget',{schemaVersion:2,...handle()}).catch(()=>{});
    conversationId=undefined;revision=0;question.value='';model.checked=false;use.checked=false;
    wait(false);feed.replaceChildren();
  }
  const memoryControls = h('details',{},h('summary',{},'حافظهٔ من'),privacy);
  async function memory(change) {
    const mine=seq;
    try {
      const current=await api.assistantMemory(change);
      if (mine!==seq) return;
      const local=deviceMemory(store?.prefs?.());
      if (!current.enabled) use.checked=false;
      const save=btn('با ذخیرهٔ موارد انتخابی در حساب موافقم',()=>{
        const values=Object.fromEntries(fields.filter(x=>x.input.checked).map(x=>[x.key,local[x.key]]));
        if (Object.keys(values).length) memory({consent:'grant',expectedRevision:current.revision,values});
      });
      save.disabled=true;
      const fields=Object.keys(local).map(key=>{
        const input=h('input',{type:'checkbox',onChange:()=>{save.disabled=!fields.some(x=>x.input.checked);}});
        return {key,input,label:h('label',{},input,describe({[key]:local[key]}))};
      });
      privacy.replaceChildren(...[
        note(current.enabled?'در این حساب · '+describe(current.values):'حافظهٔ حساب خاموش است.'),
        current.updatedAt ? note('آخرین تغییر '+time(current.updatedAt*1000)):null,
        current.enabled ? btn('لغو رضایت و پاک کردن حافظه',()=>memory({consent:'revoke',expectedRevision:current.revision})):null,
        status.allowed ? note(fields.length?'انتخاب از ترجیحات این دستگاه':'روی این دستگاه ترجیح قابل انتقالی انتخاب نشده است.'):null,
        ...(status.allowed && fields.length ? [...fields.map(x=>x.label),save] : []),
        note('ذخیرهٔ دوباره، مقادیر قبلی را جایگزین می‌کند. آدرس و برنامهٔ هفتگی در حساب ذخیره نمی‌شوند.'),
        btn('ویرایش ترجیحات دستگاه',()=>actions.go('profile'))
      ].filter(Boolean));
      if(change) reset(true);
    } catch(e) {
      if(mine===seq) privacy.replaceChildren(note(e.status===409?'حافظه روی دستگاه دیگری تغییر کرده است.':'دریافت حافظه ممکن نشد.'),btn('خواندن دوباره',()=>memory()));
    }
  }
  memoryControls.addEventListener('toggle',()=>{ if(memoryControls.open) memory(); });
  function offer(o) {
    const items=o.items.map(i=>h('li',{},num(i.quantity)+' × '+i.title+(i.variation?' · '+i.variation:'')+' · '+money(i.listedItemPriceToman)));
    return h('article',{class:'bi-offer'},
      h('strong',{text:o.vendor}),note((o.provider==='snappfood'?'اسنپ‌فود':'تپسی‌فود')+' · '+time(o.capturedAt)+' تهران'),
      h('ul',{},items),h('strong',{class:'bi-sum',text:'جمع اقلام · '+money(o.subtotalToman)}),
      note(o.reason+(o.distanceMeters!=null?' · '+num(o.distanceMeters)+' متر':'')),
      o.belowMinimum?note('کمتر از حداقل سفارش '+money(o.minOrderToman)):o.minOrderToman==null?note('حداقل سفارش نامشخص است.'):null,
      o.comparison?note('اختلاف قیمت در '+num(o.comparison.count)+' فهرست هم‌نامِ بررسی‌شده · '+money(o.comparison.spreadToman)):null,
      row(!vendorId && btn('دیدن این منو',()=>actions.go('food',{vendorId:o.vendorId}),true),
        btn('پسندیدم',()=>submit('',{candidateId:o.vendorId,feedback:'like'})),
        !vendorId && btn('این فروشگاه را کنار بگذار',()=>submit('',{candidateId:o.vendorId,feedback:'dismiss'}))));
  }
  function display(data,text) {
    const s=data.interpretation;
    const nodes=[text && h('p',{class:'bi-message',text}),h('p',{class:'bi-reply',text:data.reply})];
    if(data.budget) nodes.push(note((data.budget.source==='profile'?'سقف از حافظه':'سقف انتخابی')+' · '+money(data.budget.amountToman)+(data.budget.scope==='per_person'?' برای هر نفر':' برای کل سبد')));
    if(s?.people>1) nodes.push(note(num(s.people)+' نفر · تعداد وعدهٔ کافی از روی نام غذا مشخص نمی‌شود.'));
    if(data.route) {
      const action=askRoute(data.route);
      if(action.kind==='view' && data.route.priority && Object.hasOwn(priorities,data.route.priority)) {
        action.options.assistantPriority=data.route.priority;
        nodes.push(note('اولویت از حافظه · '+priorities[data.route.priority]));
      }
      if(action.view==='shop' && action.options?.budget) nodes.push(note('سقف خرید · '+money(action.options.budget)));
      if(action.kind==='view') nodes.push(btn('باز کردن '+({shop:'جورین‌کالا',trip:'مسیر',metro:'مترو',bus:'اتوبوس'}[action.view]??'نتایج'),()=>actions.go(action.view,action.options),true));
      if(action.kind==='station') nodes.push(btn('دیدن ایستگاه',()=>actions.openStation(action.name),true));
    }
    if(data.reason==='confirm_amount') nodes.push(btn('بله، همین مبلغ',()=>submit('بله'),true));
    if(data.reason==='budget' && s?.people>1) nodes.push(row(btn('برای همه',()=>submit('برای همه')),btn('برای هر نفر',()=>submit('برای هر نفر'))));
    if(data.reason==='quantity') nodes.push(row(btn('نفری یکی',()=>submit('نفری یکی')),btn('یک عدد برای همه',()=>submit('یک عدد برای همه'))));
    if(data.reason==='location') nodes.push(btn('استفادهٔ یک‌باره از موقعیت تقریبی',locate));
    if(data.options.length) {
      nodes.push(...data.options.map(offer),row(btn('ارزان‌تر',()=>submit('ارزان‌تر')),btn('نزدیک‌تر',locate)));
    }
    feed.replaceChildren(...nodes.filter(Boolean));
  }
  async function locate(){
    if(busy) return;
    const mine=seq;wait(true);
    try {
      const c=await resolveUserCoords(globalThis.window?.Telegram?.WebApp);
      if(mine!==seq) return;
      wait(false);
      await submit('نزدیک‌تر',{location:{lat:+c.latitude.toFixed(3),lon:+c.longitude.toFixed(3)}});
    } catch {
      if(mine===seq) {wait(false);feed.replaceChildren(note('موقعیت در دسترس نیست.'),btn('بدون موقعیت، ارزان‌تر',()=>submit('ارزان‌تر')),btn('انتخاب دستی در جورین‌فود',()=>actions.go('food')));}
    }
  }
  async function submit(text,extra={}) {
    if(busy || (!text.trim()&&!extra.feedback&&!extra.lines)) return;
    const mine=++seq; ctrl=new AbortController(); wait(true);
    feed.replaceChildren(loading('در حال بررسی…'));
    try {
      const result=await api.assistantPost(extra.feedback?'feedback':'turn',
        {schemaVersion:2,...handle(),message:text,vendorId,useMemory:use.checked,allowModel:model.checked,...extra},ctrl.signal);
      if(mine!==seq) return;
      conversationId=result.conversationId; revision=result.revision;
      question.value=''; model.checked=false;
      clearTimeout(expires);expires=setTimeout(()=>reset(true),1800000);expires?.unref?.();
      display(result,text);
    } catch(e) {
      if(mine!==seq) return;
      if([404,409].includes(e.status)) {reset(true);feed.replaceChildren(note('گفت‌وگو منقضی یا تغییر کرده است. دوباره بپرسید.'));return;}
      feed.replaceChildren(note(e.status===400?'پرسش کوتاهی بدون شماره، آدرس و اطلاعات خصوصی بنویسید.':e.status===429?'کمی بعد دوباره بپرسید.':e.status===403?'دسترسی دستیار را در حساب بررسی کنید.':'پاسخ دریافت نشد. جست‌وجوی معمولی همچنان در دسترس است.'));
    } finally { if(mine===seq) wait(false); }
  }
  function planner(tick=false) {
    if(vendorId || !status?.allowed || !store?.routine) return;
    const entries=week(store.routine());
    const open = e=>{
      reset(true);panel.open=true;
      const text=(e.dish?'جستجو '+e.dish:'غذا')+(e.budget?' تا '+e.budget+' تومان':'');
      question.value=text;question.focus();
    };
    const amounts=entries.filter(e=>e.budget);
    const enabled=store.assistantPrompts?.()===true;
    const due=enabled && entries.find(e=>e.due && !store.routineAnswer?.(e.key));
    preview.replaceChildren();
    if(due) preview.append(note('وقت '+meals[due.slot]+' است. '+(due.dish??'پیشنهاد غذا')+' را بررسی کنیم؟'),
      row(btn('آماده‌کردن پرسش',()=>{store.answerRoutine(due.key,'skip');open(due);preview.replaceChildren();}),
        btn('این وعده نپرس',()=>{store.answerRoutine(due.key,'skip');preview.replaceChildren();})));
    if (tick && plan.firstChild?.dataset?.date===entries[0]?.key) return;
    const details=h('details',{open:plan.firstChild?.open,dataset:{date:entries[0]?.key??''}},h('summary',{},'برنامهٔ هفت روز آینده'),
      note('این برنامه روی گوشی می‌ماند. فقط پرسشی که ارسال کنید به جورین می‌رسد.'),
      amounts.length?note('جمع سقف‌های مشخص · '+money(amounts.reduce((sum,e)=>sum+e.budget,0))+' برای '+num(amounts.length)+' وعده از '+num(entries.length)):null,
      entries.map(e=>btn(e.day+' · '+meals[e.slot]+' · '+(e.dish??'انتخاب غذا')+(e.budget?' · '+money(e.budget):''),()=>open(e))),
      btn('تنظیم روزها و وعده‌ها',()=>actions.go('places')),
      store.setAssistantPrompts && btn(enabled?'توقف پیشنهاد وعده در خانه':'فعال‌کردن پیشنهاد وعده در خانه',()=>{
        store.setAssistantPrompts(!enabled);planner();
      }),note('با اجازهٔ شما و فعال بودن پرسش برنامه، از ساعت ۷ تا ۲۲ تهران در خانه نمایش داده می‌شود. هیچ سفارشی ثبت نمی‌شود.'));
    plan.replaceChildren(details);
    host.dataset.meals = enabled ? 'active' : 'off';
    clearInterval(timer);
    if(enabled) { timer=setInterval(()=>planner(true),60000);timer?.unref?.(); }
  }
  async function show() {
    if (!host.hidden) hide();
    const mine=++seq;
    try {
      const cfg=await api.assistantStatus();
      if(mine!==seq || !['members','preview'].includes(cfg?.mode)) return;
      status=cfg;
      const form=h('form',{class:'bi-form',onSubmit:e=>{e.preventDefault();submit(question.value);}},question,send);
      panel.replaceChildren(...[
        h('summary',{}, h('span',{class:'jr-guide','aria-hidden':'true'},icon('wand_and_stars')),
          h('span',{},vendorId?'از این منو بپرس':'از جورین بپرس'),icon('chevron_left','jr-chevron')),
        cfg.allowed?form:note('برای استفاده از دستیار، وضعیت اشتراک را بررسی کنید.'),
        !cfg.allowed && cfg.tariffToman ? note('تعرفهٔ پیشنهادی · ماهانه '+money(cfg.tariffToman.monthly)+'، سه‌ماهه '+money(cfg.tariffToman.quarterly)+'، سالانه '+money(cfg.tariffToman.annual)+' · فروش هنوز فعال نیست.'):null,
        !cfg.allowed?btn('حساب و اشتراک',()=>actions.go('profile')):null,
        cfg.allowed?row(btn('دو تا پیتزا و یه نوشابه',()=>submit('دو تا پیتزا و یه نوشابه')),btn('گفت‌وگوی تازه',()=>reset(true))):null,
        cfg.allowed && cfg.modelAvailable?h('label',{},model,' اجازهٔ پردازش همین پیام مبهم با مدل. اطلاعات شخصی ننویسید.'):null,
        cfg.allowed && cfg.authenticated?h('label',{},use,' استفاده از حافظهٔ حساب در این گفت‌وگو'):null,
        feed,cfg.authenticated?memoryControls:null,plan
      ].filter(Boolean));
      host.hidden=false;planner();

    } catch { /* Older servers keep the existing search. */ }
  }
  host.append(preview,panel);
  function hide() { clearInterval(timer);reset(true);host.hidden=true;panel.open=false;privacy.replaceChildren();memoryControls.open=false;preview.replaceChildren();plan.replaceChildren(); }
  return {el:host,show,hide};
}
