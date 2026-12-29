import { evaluateDecision, type Candidate } from '../intelligence/index.js';
import { isPizzaDish, pizzaProduct } from '../food/pizza.js';
import { distanceM, normalizeFa, type FoodIndex } from '../food/search.js';
import { fresh, listingKey, MENU_TTL } from '../food/evidence.js';
import { isMealVertical, verticalMatches } from '../food/verticals.js';
import { budgetOf, type FoodState } from './dialogue.js';
import type { AssistantPrefs } from '../account/assistant.js';
import { createHash } from 'node:crypto';

export type Point = {lat:number; lon:number};
interface Picked {
  title: string; variation: string | null; quantity: number; listedItemPriceToman: number;
}
interface Offer {
  vendorId:string; vendor:string; provider:string; vertical:string; items:Picked[]; subtotalToman:number;
  minOrderToman:number|null; capturedAt:string; distanceMeters:number|null; reason:string;
  totalCostToman:null; stock:'unknown'; delivery:'unknown'; withinFinalBudget:null;
  rank:number; key:string; comparable:boolean;
}

const money = (x: number | null): x is number => x !== null && Number.isSafeInteger(x) && x > 0 && x <= 1e9;
const provider = {s:'snappfood',t:'tapsifood'};

// Read the same in-process index as search. One pass over matching vendors, with at most six lines per request.
// Each basket must be fulfillable as a listing at ONE branch. Never blend fees or providers.
export function recommend(index: FoodIndex, state: FoodState, now: number, prefs: AssistantPrefs,
  opts: {vendorId?:string; point?:Point; hidden?:string[]} = {}) {
  const budget = budgetOf(state,prefs), preferred = prefs.foodPreferredVerticals ?? [];
  const counters = { stale:0, incomplete:0, overBudget:0, belowMinimum:0, matched:0 };
  const filter = state.vertical ?? (opts.vendorId ? 'all' : 'meals');
  const omit = state.omit.map(normalizeFa);
  const lines = state.lines.length ? state.lines : [{q:'',quantity:1}];
  const wanted = lines.map(l=>normalizeFa(l.q));
  const products = wanted.map(pizzaProduct);
  const includeSides = wanted.map((q,j) => !!products[j] || /نوشابه|دوغ|سس|سیب زمینی|ترشی|ماست|زیتون|نان|اضافه/.test(q));
  const candidates:Offer[] = [];
  const selected = opts.vendorId ? index.byId.get(opts.vendorId) : undefined;
  const pool = opts.vendorId ? (selected ? [selected] : []) : index.vendors;
  for (const v of pool) {
    const {raw:r, assessment:{vertical}} = v;
    if (opts.hidden?.includes(r.id) || !verticalMatches(vertical,filter) || (state.provider && state.provider !== r.s)) continue;
    if (!/^[st]:[a-zA-Z0-9]{1,32}$/.test(r.id) || r.id[0] !== r.s) continue;
    const at = Number(r.cap)*1000;
    if (!fresh(at,now)) { counters.stale++; continue; }
    const distance = opts.point && Number.isFinite(r.la) && Number.isFinite(r.lo) && r.la >= 35.9 && r.la <= 36.7 && r.lo >= 59 && r.lo <= 60.2
      ? Math.round(distanceM(opts.point.lat,opts.point.lon,r.la,r.lo)) : null;
    if (state.order === 'distance' && distance === null) continue;
    const picks:Picked[] = [];
    const used = new Set<number>();
    for (let j=0;j<wanted.length;j++) {
      const term = wanted[j], condensed = term.replaceAll(' ','');
      let best = -1, cost = Infinity;
      for (let k=0;k<r.i.length;k++) {
        const name = v.iName[k];
        if (used.has(k) || !name || omit.some(x=>name.includes(x))) continue;
        if (term && !name.includes(term) && !name.replaceAll(' ','').includes(condensed)) continue;
        if (term === 'پیتزا' && !isPizzaDish(name)) continue;
        if (products[j] && pizzaProduct(name) !== products[j]) continue;
        if (isMealVertical(vertical) && v.iSide[k] && !includeSides[j]) continue;
        const [, ,base,sale] = r.i[k];
        if (!money(base) || (sale != null && (!money(sale) || sale > base))) continue;
        const value = sale ?? base;
        if (value < cost) { cost = value; best = k; }
      }
      if (best < 0) break;
      used.add(best);
      const [title,variation] = r.i[best];
      picks.push({title,variation: variation || null, quantity:lines[j].quantity, listedItemPriceToman:cost});
    }
    if (picks.length !== lines.length) { counters.incomplete++; continue; }
    const subtotal = picks.reduce((v,p)=>v+p.quantity*p.listedItemPriceToman,0);
    if (budget && subtotal > budget.ceiling) { counters.overBudget++; continue; }
    const min = money(r.m) || r.m === 0 ? r.m : null;
    if (min !== null && budget && min > budget.ceiling) { counters.belowMinimum++; continue; }
    const low = min !== null && subtotal < min;
    if (low) counters.belowMinimum++;
    const fit = preferred.includes(vertical);
    const reason = state.order === 'distance' ? 'فاصلهٔ مستقیم' : state.order === 'price' ? 'جمع قیمت ثبت‌شده' :
      fit ? 'هم‌خوان با دستهٔ انتخابی شما' : 'تناسب قیمت و امتیاز فروشگاه';
    const rating = Number.isFinite(r.r) && r.r !== null && r.r >= 0 && r.r <= 10 && r.cc && r.cc > 0
      ? (r.r * r.cc + 160)/(r.cc + 20) / 10 : 0;
    const score = (fit ? 30 : 0) + 25/(1+subtotal/(budget?.ceiling ?? 200000)) + 15*rating +
      (distance === null ? 0 : 10/(1+distance/1500)) + 10*(1-(now-at)/MENU_TTL) + (min !== null ? 5 : 0);
    const keys = picks.map(p=>listingKey(vertical,{name:p.title,variation:p.variation}));
    const comparable = keys.every(Boolean);
    const key = createHash('sha256').update(JSON.stringify([keys,picks.map(p=>p.quantity),comparable ? '' : r.id])).digest('hex');
    const rank = state.order === 'distance' ? distance! : state.order === 'price' ? subtotal : -score;
    const row:Offer = {vendorId:r.id,vendor:r.n + (r.b ? ' · '+r.b : ''),provider:provider[r.s],vertical,items:picks,
      subtotalToman:subtotal,minOrderToman:min,stock:'unknown',delivery:'unknown',withinFinalBudget:null,totalCostToman:null,
      capturedAt:new Date(at).toISOString(),distanceMeters:distance,reason,rank,key,comparable};
    counters.matched++;
    candidates.push(row);
    if (candidates.length > 200) { candidates.sort(compare); candidates.length = 100; }
  }
  const shortlist = candidates.sort(compare).slice(0,100);
  // V1 candidates refer to available price observations, never to orderable inventory.
  const inputs:Candidate[] = shortlist.map(o=>({
    schemaVersion:1,id:o.vendorId,providerId:o.provider,taskId:'listed-basket',domain:'food',
    equivalenceKey:o.key,title:o.vendor.slice(0,180).trim() || o.vendorId,availability:'available',
    metrics:{listedItemPriceToman:{state:'known',value:o.subtotalToman,unit:'toman',evidence:[{
      id:o.vendorId+'-sum',sourceId:o.provider,kind:'derived',dataVersion:index.version ?? 'v1',live:false,
      method:'sum_of_recorded_menu_lines',observedAt:o.capturedAt,validUntil:new Date(Date.parse(o.capturedAt)+MENU_TTL).toISOString()
    }]}}
  }));
  const decision = inputs.length ? evaluateDecision({schemaVersion:1,context:{schemaVersion:1,requestId:'food-v2',
    at:new Date(now).toISOString(),domain:'food',taskId:'listed-basket',decisionPermission:'granted',
    objectives:[{metric:'listedItemPriceToman',direction:'min'}],constraints:[]},candidates:inputs}) : null;
  const options = shortlist.slice(0,3).map(({rank,key,comparable,...o})=>{
    const peers = shortlist.filter(x=>x.key===key);
    const lowest = comparable && peers.length > 1 && decision?.options.some(d=>d.candidateId===o.vendorId && d.labels.includes('lowest_listed_item_price'));
    return {...o, belowMinimum:o.minOrderToman !== null && o.subtotalToman < o.minOrderToman,
      comparison:lowest ? {scope:'identically_named_listings_in_shortlist',count:peers.length,
        spreadToman:Math.max(...peers.map(p=>p.subtotalToman))-o.subtotalToman} : null};
  });
  return {options, budget, counters, snapshotVersion:index.version ?? null, considered:shortlist.length,
    status: options.length ? 'partial' : 'insufficient_data',
    reply: options.length ? 'قیمت ثبت‌شدهٔ اقلام است. موجودی، اندازهٔ وعده، ارسال و مبلغ نهایی تأیید نشده‌اند.' :
      'گزینه‌ای با قیمت تازه و این شرایط پیدا نشد. عبارت یا سقف هزینه را تغییر دهید.'};
}

function compare(a:Offer,b:Offer) {
  const low = (o:Offer)=> Number(o.minOrderToman !== null && o.subtotalToman < o.minOrderToman);
  return low(a)-low(b) || a.rank-b.rank || a.subtotalToman-b.subtotalToman || a.vendorId.localeCompare(b.vendorId);
}
