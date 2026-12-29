import Fastify from 'fastify';
import { it, expect, afterEach } from 'vitest';
import { gzipSync } from 'node:zlib';
import { openAccountStore } from '../../src/account/store.js';
import { registerAccount } from '../../src/account/routes.js';
import { parseFoodIndex } from '../../src/food/search.js';
import { registerAssistant, type AssistantOptions } from '../../src/conversation/routes.js';

const start=1800000000;
const make = (id:string, price:number, cap=start, drink=true) => ({id,s:id[0],n:'نمونه',t:'فست فود',m:100000,cap,la:36.3,lo:59.6,
  i:[['پیتزا','',price,null,'غذا'],...(drink?[['نوشابه','',30000,null,'نوشیدنی']]:[])]});
const index = parseFoodIndex(gzipSync(JSON.stringify({v:1,vendors:[
  make('s:a',110000),make('t:b',120000),make('s:c',5000,start-48*3600),make('s:d',5000,start+1),make('t:e',12000,start,false)
]})));
const closers:(()=>Promise<void>)[]=[];
afterEach(async()=>{for(const close of closers.splice(0)) await close();});

function setup(opts:AssistantOptions={},missing=false,catalog=index) {
  let sec=start;
  const app=Fastify(), store=openAccountStore(':memory:');
  const now=()=>sec*1000;
  const account=registerAccount(app,{now,store,secureCookie:false,trialsEnabled:true});
  registerAssistant(app,account,()=>missing?null:catalog,now,{mode:'preview',model:null,...opts});
  closers.push(async()=>{await app.close();});
  const id=store.loginTelegram('user',sec).accountId;
  const cookie=()=> 'bsr_session='+store.createSession(id,sec).token;
  const send=(b:Record<string,unknown>,key='',path='assistant/turn',origin='http://localhost:80')=>app.inject({
    method:'POST',url:'/app/api/v2/'+path,headers:{cookie:key,origin,host:'localhost:80'},payload:path==='memory'?b:{schemaVersion:2,...b}
  });
  return {app,store,id,cookie,send,advance:(n:number)=>{sec+=n;}};
}

it('keeps prices server-side and separates listings from final prices, stock and delivery',async()=>{
  const {send}=setup();
  const a=await send({message:'دو تا پیتزا و یه نوشابه تا ۲۵۰ هزار تومان'});
  expect(a.statusCode).toBe(200);
  expect(a.json().options).toHaveLength(1);
  expect(a.json().options[0]).toMatchObject({vendorId:'s:a',subtotalToman:250000,totalCostToman:null,stock:'unknown',delivery:'unknown',withinFinalBudget:null});
  const lines=[{q:'پیتزا',quantity:2},{q:'نوشابه',quantity:1}];
  const estimate=(await send({lines},'','food/basket/estimate')).json();
  expect(estimate.options).toHaveLength(2);
  expect(estimate.options[0].comparison.spreadToman).toBe(20000);
  expect((await send({lines:[{...lines[0],price:1}]})).statusCode).toBe(400);
  expect((await send({message:'پیتزا',vendorId:'t:b'})).json().options[0].vendorId).toBe('t:b');
  expect((await send({message:'پیتزا بدون قارچ'})).json().options).toEqual([]);
  expect((await send({message:'پیتزا',location:{lat:33,lon:51}})).statusCode).toBe(400);
});

it('isolates guests, rejects out-of-order replies and expires state at the boundary',async()=>{
  const {send,advance}=setup();
  const first=await send({message:'پیتزا زیر ۳۰۰ تومن'});
  const guest=String(first.headers['set-cookie']).split(';')[0];
  const b={message:'بله',conversationId:first.json().conversationId,expectedRevision:1};
  expect((await send(b)).statusCode).toBe(404);
  const second=await send(b,guest);
  expect(second.json().interpretation.budget).toBe(300000);
  expect((await send(b,guest)).statusCode).toBe(409);
  const feedback={conversationId:b.conversationId,expectedRevision:2,feedback:'dismiss',candidateId:second.json().options[0].vendorId};
  const result=await send(feedback,guest,'assistant/feedback');
  expect(result.json().options.map((x:{vendorId:string})=>x.vendorId)).not.toContain(feedback.candidateId);
  advance(1800);
  expect((await send({...b,expectedRevision:3},guest)).statusCode).toBe(404);
});

it('enforces access server-side, including after expiry and on a second device',async()=>{
  const {send,cookie,store,id,advance}=setup({mode:'members'});
  const a=cookie(),b=cookie(), q={message:'پیتزا',useMemory:true};
  expect((await send(q,a)).statusCode).toBe(403);
  store.assistant.grant(id,'verified-test-only','monthly',start);
  const save={consent:'grant',values:{foodBudgetToman:105000},expectedRevision:0};
  expect((await send(save,a,'memory','https://invalid.example')).statusCode).toBe(403);
  expect((await send(save,a,'memory')).statusCode).toBe(200);
  const response=(await send(q,b)).json();
  expect(response.budget.ceiling).toBe(105000);
  const follow={...q,conversationId:response.conversationId,expectedRevision:1};
  expect((await send(follow,a)).statusCode).toBe(404);
  await send({consent:'revoke',expectedRevision:1},a,'memory');
  expect((await send(follow,b)).json().budget).toBeNull();
  expect((await send(save,a,'memory')).statusCode).toBe(409);
  store.assistant.revoke(id,'verified-test-only',start);
  advance(1);
  expect((await send(q,b)).statusCode).toBe(403);
});

it('degrades without a catalog, still routes to other engines, and limits optional model calls',async()=>{
  let calls=0;
  const {app,send}=setup({model:async()=>{calls++;throw Error('offline');},dailyCalls:2,dailyToman:12,perCallToman:10},true);
  expect((await send({message:'پیتزا'})).json().status).toBe('unavailable');
  expect((await send({message:'هدفون تا ۲ میلیون'})).json().route.intent).toBe('shop');
  expect((await send({message:'مترو'})).json().route.intent).toBe('metro_board');
  for(const allowModel of [false,true,true]) await send({message:'سلام دوست من',allowModel});
  expect(calls).toBe(1);
  const health=(await app.inject({url:'/health/intelligence'})).json();
  expect(health.model.reservedToman).toBe(10);
  expect(JSON.stringify(health)).not.toContain('سلام');
  expect((await app.inject({url:'/health/intelligence',headers:{'x-forwarded-for':'10.0.0.1'}})).statusCode).toBe(404);
});

it('separates headcount, portions and per-person limits across a Persian dialogue', async()=>{
  const {send,cookie}=setup();
  const key=cookie();
  const first=(await send({message:'پیتزا برای دو نفر تا ۱۲۰ هزار تومان'},key)).json();
  expect(first.reason).toBe('budget');
  const next=async(message:string,expectedRevision:number)=>(await send({message,conversationId:first.conversationId,expectedRevision},key,'assistant/refine')).json();
  expect((await next('برای هر نفر',1)).reason).toBe('quantity');
  const each=await next('نفری یکی',2);
  expect(each.budget.ceiling).toBe(240000);
  expect(each.options[0].items[0].quantity).toBe(2);
  const shared=await next('یک عدد برای همه',3);
  expect(shared.budget.ceiling).toBe(240000);
  expect(shared.options[0].items[0].quantity).toBe(1);
});

it('never silently broadens specific requests and rejects duplicate lines and private identifiers',async()=>{
  const {send}=setup();
  expect((await send({message:'پیتزا پپرونی'})).json().options).toEqual([]);
  expect((await send({message:'پیتزا ۰۹۱۲ ۰۰۰ ۰۰۰۰'})).statusCode).toBe(400);
  const lines=[{q:'كباب',quantity:1},{q:'کباب',quantity:2}];
  expect((await send({lines},'','food/basket/estimate')).statusCode).toBe(400);
  const first=await send({message:'پیتزا',vendorId:'s:a'});
  const guest=String(first.headers['set-cookie']).split(';')[0];
  const turn={message:'نوشابه',conversationId:first.json().conversationId,expectedRevision:1};
  const drink=(await send(turn,guest)).json();
  expect(drink.options[0].subtotalToman).toBe(30000);
  expect((await send({conversationId:turn.conversationId},guest,'assistant/forget')).json().forgotten).toBe(true);
  expect((await send({...turn,expectedRevision:2},guest)).statusCode).toBe(404);
});

it('carries only explicitly enabled, supported priorities into existing services',async()=>{
  const {send,cookie}=setup();
  const key=cookie();
  const prefs={shopBudgetToman:3000000,shopPriority:'price',transitPriority:'walk'};
  const grant={consent:'grant',expectedRevision:0,values:prefs};
  expect((await send({...grant,values:{}},key,'memory')).statusCode).toBe(400);
  expect((await send({...grant,values:{address:'private'}},key,'memory')).statusCode).toBe(400);
  expect((await send(grant,key,'memory')).statusCode).toBe(200);
  const route=async(message:string,useMemory:boolean)=>(await send({message,useMemory},key)).json().route;
  expect((await route('هدفون',false)).priority).toBeUndefined();
  expect(await route('هدفون تا ۲ میلیون',true)).toMatchObject({priority:'price',params:{budget:2000000}});
  expect(await route('از آزادی تا وکیل آباد',true)).toMatchObject({intent:'trip',priority:'walk'});
});

it('denies access when off, even if an account has an active period, and still allows revocation',async()=>{
  const {send,app,store,id,cookie}=setup({mode:'off'});
  const key=cookie();
  store.assistant.grant(id,'test-off','annual',start);
  store.assistant.save(id,0,{foodBudgetToman:90000},start);
  expect((await app.inject({url:'/app/api/v2/assistant/status',headers:{cookie:key}})).json()).toEqual({mode:'off'});
  expect((await send({message:'پیتزا'},key)).statusCode).toBe(403);
  expect((await send({consent:'revoke',expectedRevision:1},key,'memory')).json().values).toEqual({});
  expect((await send({consent:'grant',values:{foodBudgetToman:90000},expectedRevision:2},key,'memory')).statusCode).toBe(403);
});

it('uses the same dish guard for suggestions, scoped menus and baskets, while allowing explicit ingredients',async()=>{
  const base=make('s:one',150000);
  const catalog=parseFoodIndex(gzipSync(JSON.stringify({v:1,capturedFrom:start,capturedTo:start,vendors:[
    {...base,i:[['پنیرپیتزااضافه','',20000,null,'افزودنی'],['آرد پیتزا','',39000,null,'پیتزا'],
      ['سمبوسه پیتزا','',60000,null,'پیتزا'],['ادویه پیتزا','',30000,null,'پیتزا'],...base.i]}
  ]})));
  const {send}=setup({},false,catalog);
  for (const vendorId of [undefined,base.id]) {
    const r=(await send({message:'پیتزا',vendorId})).json();
    expect(r.options[0].subtotalToman).toBe(150000);
    for(const [message,price] of [['آرد پیتزا',39000],['پنیرپیتزا',20000],['ادویه پیتزا',30000],['سمبوسه پیتزا',60000]]) {
      const explicit=(await send({message,vendorId})).json();
      expect(explicit.options[0].subtotalToman).toBe(price);
    }
  }
  const lines=[{q:'پیتزا',quantity:2},{q:'نوشابه',quantity:1}];
  const basket=(await send({lines},'','food/basket/estimate')).json();
  expect(basket.options[0].subtotalToman).toBe(330000);
  expect((await send({lines,message:'تا ۳۰۰ هزار تومان'},'','food/basket/estimate')).json().options).toEqual([]);
});
