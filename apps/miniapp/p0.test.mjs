import test from 'node:test';
import assert from 'node:assert/strict';
import { courierQuotes } from './views/peyk.js';
import { compareBasket, groceryGroups, tomanValue } from './views/basket.js';
import { CATALOG, filterServices } from './services.js';

const now = Date.parse('2026-12-31T10:00Z');
const at = ms => new Date(now + ms).toISOString();
const quote = { retrievedAt:at(0), ttlS:30, services:[
  { enabled:true, id:1, group:'moto', priceToman:5 },
  { enabled:false, id:5, group:'delivery', priceToman:8 },
  { enabled:true, id:5, priceToman:30000 },
  { enabled:true, group:'delivery', priceToman:28000, stepPrices:[28000,31000], defaultStep:1 }
] };
test('parcel quotes exclude passenger and unavailable services',()=>{
  assert.deepEqual(courierQuotes('snapp',quote,now).map(x=>x.price),[30000]);
  assert.deepEqual(courierQuotes('tapsi',quote,now).map(x=>x.price),[31000]);
});
test('expired quotes and missing timestamps cannot win',()=>{
  assert.deepEqual(courierQuotes('snapp',quote,now+30000),[]);
  assert.deepEqual(courierQuotes('snapp',{...quote,retrievedAt:null},now),[]);
});
test('toman inputs accept local digits and reject invalid separators',()=>{
  assert.equal(tomanValue('۰'),0);
  assert.equal(tomanValue('۱۲٬٣٤٥'),12345);
  for (const x of ['','-1','2.1','2,5']) assert.equal(tomanValue(x),null);
});
const row = {vendor:{id:1,provider:'snappfood',vertical:'grocery',capturedAt:at(0)},
  item:{name:'شیر',variation:'۱ لیتر',priceState:'known',finalPriceToman:80},
  listing:{comparisonKey:'milk',validUntil:at(864000000)}};
test('preserves distinct units and providers',()=>{
  const groups=groceryGroups([row,{...row,vendor:{...row.vendor,provider:'tapsifood'}},
    {...row,item:{...row.item,variation:'۲ لیتر'}}],now);
  assert.deepEqual(groups.map(g=>g.offers.size),[2,1]);
});
test('conflicting, stale and unknown prices excluded',()=>{
  assert.deepEqual(groceryGroups([row,{...row,item:{...row.item,finalPriceToman:70}}],now),[]);
  assert.deepEqual(groceryGroups([row],now+48*3600000),[]);
  assert.deepEqual(groceryGroups([{...row,item:{...row.item,priceState:'unknown'}}],now),[]);
});
const line={title:'شیر',qty:2,offers:new Map([['a',{price:80,expires:Infinity}],['b',{price:90,expires:now+1}]])};
test('rank complete baskets after shipping, quantity and discount',()=>{
  const shops=[{id:'a',shipping:'40'},{id:'b',shipping:'0',discount:'10'},{id:'c',shipping:'0'}];
  assert.deepEqual(compareBasket([line],shops,now).map(r=>r.total),[170,200,null]);
  assert.deepEqual(compareBasket([line],shops,now+1).map(r=>r.total),[200,null,null]);
});
test('unknown shipping and excess discount do not imply free purchases',()=>{
  for (const shop of [{shipping:''},{shipping:'0',discount:'161'}])
    assert.equal(compareBasket([line],[{id:'a',...shop}],now)[0].total,null);
});
test('search includes secondary actions',()=>{
  for (const [word,id] of [['پیک','peyk'],['سبد','basket']])
    assert.ok(filterServices(word,CATALOG).some(s=>s.id===id));
});
