import { randomUUID, createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { readCookie, type registerAccount } from '../account/routes.js';
import { validatePreferences } from '../account/store.js';
import { TARIFF, type AssistantPrefs } from '../account/assistant.js';
import { createAsk, createBridgeModel, loadAskVocabulary, type AskModel } from '../ask/index.js';
import { parseRules, normalize } from '../ask/parse.js';
import { normalizeFa } from '../food/search.js';
import { clientKey, createWindowLimiter } from '../journey-beta/limits.js';
import type { FoodIndex } from '../food/search.js';
import { coverage } from '../food/evidence.js';
import { advance, emptyState, isFollowUp, type FoodState, type Line } from './dialogue.js';
import { recommend, type Point } from './recommend.js';

type Mode = 'off' | 'preview' | 'members';
export interface AssistantOptions { mode?:Mode; model?:AskModel|null; dailyCalls?:number; perCallToman?:number; dailyToman?:number }
type Account = ReturnType<typeof registerAccount>;
type Session = { owner:string; revision:number; expires:number; state:FoodState; hidden:string[]; offered:string[]; vendorId?:string; busy:boolean };
const root = '/app/api/v2/';
const uid = /^[a-f0-9-]{36}$/;
const vendor = /^[st]:[a-zA-Z0-9]{1,32}$/;
const fields = ['foodBudgetToman','foodPreferredVerticals','shopPriority','shopBudgetToman','transitPriority'];
function record(x:unknown,keys:string[]):x is Record<string,unknown> {
  return !!x && typeof x==='object' && !Array.isArray(x) && Object.keys(x).every(k=>keys.includes(k));
}
function point(x:unknown):x is Point {
  return record(x,['lat','lon']) && typeof x.lat==='number' && typeof x.lon==='number'
    && x.lat>=35.9 && x.lat<=36.7 && x.lon>=59 && x.lon<=60.2;
}
function sensitive(text:string) {
  const clean=normalize(text);
  return /@|https?:|رمز|آدرس|کد ورود|کد تایید|گذرواژه|توکن|شماره کارت|شماره تلفن|پسورد|password|otp/i.test(text)
    || /(?:\d[ .-]*){10,}|\d{2}\.\d{3,} +\d{2}\.\d{3,}/.test(clean);
}
function basket(x:unknown):x is Line[] {
  return Array.isArray(x) && x.length>0 && x.length<=6 && x.every(l=>record(l,['q','quantity']) &&
    typeof l.q==='string' && /\p{L}/u.test(l.q) && l.q.length<=60 && !sensitive(l.q) &&
    typeof l.quantity==='number' && Number.isInteger(l.quantity) && l.quantity>=1 && l.quantity<=12) && new Set(x.map(line=>normalizeFa(line.q))).size===x.length;
}
function natural(n:unknown) { const v=Number(n); return Number.isSafeInteger(v) && v>0 ? v : 0; }

export function assistantMode(opts: AssistantOptions={}): Mode {
  const setting = opts.mode ?? process.env.BESRAH_ASSISTANT;
  return setting==='members' || (setting==='preview' && process.env.NODE_ENV!=='production') ? setting : 'off';
}

export function registerAssistant(app:FastifyInstance, accounts:Account, index:()=>FoodIndex|null, now:()=>number, opts:AssistantOptions={}) {
  const mode = assistantMode(opts);
  const rooms = new Map<string,Session>();
  const counters = { turns:0, fallback:0, handoffs:0, feedback:0, noData:0, modelCalls:0, modelFailures:0, blockedCalls:0,
    totalMs:0, overFiveSeconds:0, food:0, clarify:0 };
  const perCall = natural(opts.perCallToman ?? process.env.BESRAH_MODEL_CALL_CEILING_TOMAN);
  const spendLimit = natural(opts.dailyToman ?? process.env.BESRAH_MODEL_DAY_TOMAN);
  const configured = natural(opts.dailyCalls ?? process.env.BESRAH_MODEL_DAY_CALLS);
  const maxCalls = perCall ? Math.min(configured,Math.floor(spendLimit/perCall)) : 0;
  const day = () => Math.floor(now()/86400000);
  const model = opts.model !== undefined ? opts.model : process.env.BESRAH_ASSISTANT_MODEL==='1' && process.env.BESRAH_ASK_MODEL!=='off'
    ? createBridgeModel({url:process.env.BESRAH_ASK_MODEL_URL,model:process.env.BESRAH_ASK_MODEL_NAME}) : null;
  const guarded:AskModel = async (q,stations,signal) => {
    if (!model || !accounts.get()?.assistant.reserveModel(day(),maxCalls,perCall,spendLimit)) {
      counters.blockedCalls++; throw Error('budget');
    }
    counters.modelCalls++;
    try { return await model(q,stations,signal); }
    catch (error) { counters.modelFailures++; throw error; }
  };
  const canAskModel = mode!=='off' && !!model && maxCalls>0;
  let vocab:ReturnType<typeof loadAskVocabulary>|undefined;
  let ask:ReturnType<typeof createAsk>|undefined;
  const perUser = createWindowLimiter(20,60000,now);
  const overall = createWindowLimiter(180,60000,now,1);
  const costPerClient = createWindowLimiter(10,3600000,now);
  const access = (req:FastifyRequest) => {
    const auth = accounts.sessionOf(req);
    const db = auth ? accounts.get() : null, sec = Math.floor(now()/1000);
    const member = !!(db && auth && db.assistant.active(auth.accountId,sec));
    const trial = !!(accounts.trialsEnabled && db && auth && db.trial(auth.accountId,sec).status==='trialing');
    return {auth,db,allowed:mode==='preview' || (mode==='members' && (member || trial)), member,trial};
  };
  function expire() {
    for (const [id,s] of rooms) if (s.expires<=now()) rooms.delete(id);
  }
  const cleanup = setInterval(expire,60000);
  cleanup.unref();
  app.addHook('onClose',async()=>{clearInterval(cleanup);rooms.clear();});

  // Only for the local operator. Do not mount under the public /app prefix.
  let report: {at:number; index:FoodIndex; coverage:ReturnType<typeof coverage>} | undefined;
  app.get('/health/intelligence', async (req,reply)=>{
    reply.header('Cache-Control','no-store');
    if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') ||
        req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || req.headers.forwarded) return reply.code(404).send();
    expire();
    const usage = canAskModel ? accounts.get()?.assistant.modelBudget(day()) : undefined;
    const data = mode!=='off' ? index() : null;
    if (data && (!report || report.index!==data || now()-report.at>=60000))
      report = {at:now(),index:data,coverage:coverage(data,now())};
    return {mode,asOf:now(),counters,rooms:rooms.size,snapshotVersion:data?.version??null,
      providers:data ? report?.coverage : null, measuredAt:data ? report?.at : null,
      model:{enabled:!!usage,dayUTC:usage?.dayUTC??day(),calls:usage?.calls??0,maxCalls,reservedToman:usage?.reservedToman??0,actualToman:null}};
  });
  app.get(root+'assistant/status',async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if (mode==='off') return {mode};
    const a=access(req);
    return {mode,allowed:a.allowed,authenticated:!!a.auth,member:a.member,trial:a.trial,
      tariffToman:TARIFF,checkoutEnabled:false,modelAvailable:canAskModel && !!accounts.get()};
  });
  app.get(root+'memory',async(req,reply)=>{
    if (!accounts.guard(req,reply,false)) return reply;
    const a=access(req);
    if (!a.auth || !a.db) return reply.code(401).send({error:'sign_in'});
    return a.db.assistant.read(a.auth.accountId);
  });
  app.post(root+'memory',{bodyLimit:1024},async(req,reply)=>{
    if (!accounts.guard(req,reply,true)) return reply;
    const a=access(req);
    if (!a.auth || !a.db) return reply.code(401).send({error:'sign_in'});
    const b=req.body;
    if (!record(b,['expectedRevision','consent','values']) || !Number.isSafeInteger(b.expectedRevision) ||
        (b.consent!=='grant' && b.consent!=='revoke')) return reply.code(400).send({error:'invalid_memory'});
    let values:AssistantPrefs|null=null;
    if (b.consent==='grant') {
      if (!a.allowed) return reply.code(403).send({error:'membership_required'});
      const valid=validatePreferences(b.values);
      if (!valid.ok || !record(b.values,fields) || !Object.keys(b.values).length ||
          (valid.value.shopPriority!==undefined && valid.value.shopPriority!=='price')) return reply.code(400).send({error:'invalid_preference'});
      values=valid.value;
    }
    const result=a.db.assistant.save(a.auth.accountId,b.expectedRevision as number,values,Math.floor(now()/1000));
    return result ?? reply.code(409).send({error:'stale_revision'});
  });

  for (const path of ['assistant/turn','assistant/refine','assistant/feedback','assistant/forget','food/recommend','food/compare','food/basket/estimate']) {
    app.post(root+path,{bodyLimit:4096},async(req,reply)=>{
      if (!accounts.guard(req,reply,true,perUser)) return reply;
      const start = now(), b=req.body;
      const bad = () => reply.code(400).send({error:'invalid_request'});
      if (!record(b,['schemaVersion','conversationId','expectedRevision','message','vendorId','location','useMemory','allowModel','lines','feedback','candidateId'])
          || b.schemaVersion!==2 || (b.conversationId!==undefined && (typeof b.conversationId!=='string' || !uid.test(b.conversationId)))
          || (b.vendorId!==undefined && (typeof b.vendorId!=='string'|| !vendor.test(b.vendorId)))
          || (b.location!=null && !point(b.location)) || (b.lines!==undefined && !basket(b.lines))
          || (b.useMemory!==undefined && typeof b.useMemory!=='boolean') || (b.allowModel!==undefined && typeof b.allowModel!=='boolean')) return bad();
      const {auth,allowed}=access(req);
      const guest = readCookie(req.headers.cookie,'bsr_conversation');
      const nonce = guest && uid.test(guest) ? guest : randomUUID();
      const owner=createHash('sha256').update(auth ? 'a:'+auth.token : 'g:'+nonce).digest('hex');
      expire();
      const id = typeof b.conversationId==='string' ? b.conversationId : randomUUID();
      const old=rooms.get(id);
      if (b.conversationId && old?.owner!==owner) return reply.code(404).send({error:'conversation_missing'});
      if (path==='assistant/forget') {
        if (!old) return bad();
        rooms.delete(id); return {forgotten:true};
      }
      if (!allowed) return reply.code(403).send({error:mode==='off'?'disabled':'membership_required'});
      if (!overall.allow('all')) return reply.code(429).send({error:'rate_limited'});
      if (old ? old.busy || b.expectedRevision!==old.revision : (b.expectedRevision ?? 0)!==0) return reply.code(409).send({error:'stale_revision'});
      if (!old && rooms.size>=1000) return reply.code(503).send({error:'busy'});
      if (path==='assistant/refine' && !old) return bad();
      if (path==='food/basket/estimate' && !b.lines) return bad();
      const feedback=path==='assistant/feedback';
      if (feedback && (!old || typeof b.candidateId!=='string' || !old.offered.includes(b.candidateId) ||
          !['dismiss','like'].includes(String(b.feedback)) || typeof b.feedback!=='string')) return bad();
      const message=feedback ? '' : b.message ?? '';
      if (typeof message!=='string' || message.length>200 || sensitive(message) || (!feedback && !message.trim() && !b.lines)) return bad();
      if (old && b.vendorId!==undefined && b.vendorId!==old.vendorId) return bad();
      const room:Session=old ?? {owner,revision:0,expires:start+1800000,state:emptyState(),hidden:[],offered:[],vendorId:b.vendorId as string|undefined,busy:false};
      room.busy=true;
      rooms.set(id,room);
      if (!auth) reply.header('Set-Cookie','bsr_conversation='+nonce+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=1800'+(accounts.secure?'; Secure':''));
      const finish = (payload:object)=>{
        room.revision++; room.expires=now()+1800000;
        const ms=now()-start;
        counters.turns++; counters.totalMs+=ms;
        if (ms>5000) counters.overFiveSeconds++;
        return {schemaVersion:2,conversationId:id,revision:room.revision,expiresAt:room.expires,options:[],...payload};
      };
      try {
        if (feedback) {
          counters.feedback++;
          if (b.feedback==='like') return finish({status:'ok',reply:'انتخاب شما فقط در همین پنجره تأیید شد.'});
          room.hidden=[...room.hidden.slice(-23),String(b.candidateId)];
        }
        vocab??=loadAskVocabulary();
        const rule = parseRules(message,vocab.stations,vocab.busLines);
        const follow = !!old && isFollowUp(message);
        let parsed = {intent:rule.intent,params:rule.params};
        let source:string='rules';
        if (!rule.confident && !normalize(message).startsWith('جستجو ') && !follow && !feedback && !b.lines && !room.vendorId && b.allowModel===true && canAskModel
            && !/[0-9۰-۹٠-٩]{6}|@|https?:|رمز|آدرس|کد ورود/i.test(message) && costPerClient.allow(clientKey(req))) {
          ask??=createAsk({...vocab,model:guarded,timeoutMs:4000,maxInFlight:2,now,cacheResults:false});
          const answer=await ask(message);
          if (rooms.get(id)!==room || !access(req).allowed || accounts.sessionOf(req)?.token!==auth?.token)
            return reply.code(409).send({error:'context_expired'});
          parsed=answer; source=answer.source;
          if (source==='rules_fallback') counters.fallback++;
        }
        const current=access(req);
        const memory=b.useMemory && current.auth && current.db ? current.db.assistant.read(current.auth.accountId) : null;
        const prefs=memory?.enabled ? memory.values : {};
        const t=normalize(message);
        const forced=feedback || !!b.lines || path.startsWith('food/') || !!room.vendorId || t.startsWith('جستجو ') || /چی بخورم|ناهار|غذای ایرانی/.test(t);
        if (!forced && parsed.intent!=='food' && !(follow && parsed.intent==='unknown')) {
          const handoff=parsed.intent!=='unknown';
          if (handoff) counters.handoffs++; else counters.clarify++;
          const params={...parsed.params};
          if (parsed.intent==='shop' && !params.budget && prefs.shopBudgetToman) params.budget=prefs.shopBudgetToman;
          const priority = parsed.intent==='trip' ? prefs.transitPriority : parsed.intent==='shop' ? prefs.shopPriority : undefined;
          const route = {intent:parsed.intent,params,...(priority ? {priority} : {})};
          room.offered=[];
          const destination={shop:'مقایسهٔ کالا',trip:'مسیر‌یابی',metro_board:'تابلوی مترو',bus_eta:'راهنمای اتوبوس',unknown:''}[parsed.intent];
          return finish({status:handoff?'handoff':'clarify',source,reply:handoff ? 'برای ادامه، '+destination+' را باز کنید.' : 'نام یک غذا، کالا یا مسیر را بگویید.',
            route:handoff ? route : null});
        }
        const params = parsed.intent==='food' ? parsed.params : {};
        if (/غذای ایرانی/.test(t)) params.vertical='restaurant';
        const explicit = b.lines as Line[]|undefined;
        // Scope unrecognised dish names to this exact branch, including subsequent menu questions.
        const literal = !feedback && !explicit && (room.vendorId || path.startsWith('food/')) && !params.q && !params.vertical
          && !t.startsWith('جستجو ') && !isFollowUp(message);
        if (literal && (t.length>60 || !/\p{L}/u.test(t))) return bad();
        const lines=explicit ?? (literal ? [{q:t,quantity:1}] : undefined);
        const {state,ask:question}=advance(room.state,message,params,lines);
        room.state=state;
        room.offered=[];
        const context={domain:'food',source,interpretation:state,usedMemory:!!memory?.enabled};
        const clarify = (reply:string,reason:string)=>{
          counters.clarify++; return finish({...context,status:'clarify',reason,reply});
        };
        if (question) return clarify(question,state.pending?'confirm_amount':'budget');
        if (state.restriction) return clarify('ترکیبات کامل در منو ثبت نشده. برای محدودیت غذایی، مستقیماً از فروشگاه بپرسید.','ingredients_unknown');
        if (state.people>1 && state.lines.length===1 && !state.explicitQuantity)
          return clarify('چند عدد از این غذا را حساب کنم؟','quantity');
        if (state.order==='distance' && !b.location) return clarify('برای مقایسهٔ فاصله، موقعیت تقریبی را فقط برای این درخواست بفرستید یا «ارزان‌تر» را انتخاب کنید.','location');
        const idx=index();
        if (!idx) {counters.noData++; return finish({...context,status:'unavailable',reply:'فهرست غذا در دسترس نیست. کمی بعد دوباره امتحان کنید.'});}
        const result=recommend(idx,state,now(),prefs,{vendorId:room.vendorId,hidden:room.hidden,point:b.location as Point|undefined});
        room.offered=result.options.map(o=>o.vendorId);
        counters.food++;
        if (!room.offered.length) counters.noData++;
        return finish({...context,...result});
      } finally {
        room.busy=false;
        if (!room.revision) rooms.delete(id);
      }
    });
  }
}
