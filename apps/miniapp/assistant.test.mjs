import test from 'node:test';
import assert from 'node:assert/strict';
import { week, deviceMemory } from './ui/assistant.js';
import { createStore } from './store.js';
import { createApi } from './api.js';

test('Tehran day boundary, rotating weekly plan, quiet hours and no place data',()=>{
  const entry={days:[0,1,2,3,4,5,6],meals:['lunch'],placeId:'secret'};
  const r={ask:true,blocks:[entry,entry],prefs:{lunch:['آش','پیتزا']},budget:{lunch:120000},times:{lunch:'12:00'}};
  const rows=week(r,new Date('2026-12-26T08:30:00Z'));
  assert.equal(rows.length,7);
  assert.equal(rows[0].day,'شنبه');
  assert.equal(rows.filter(x=>x.due).length,1);
  assert.equal(rows[0].budget,120000);
  assert.notEqual(rows[1].dish,rows[0].dish);
  assert.equal(JSON.stringify(rows).includes('secret'),false);
  assert.equal(week({...r,ask:false},new Date('2026-12-26T08:30:00Z'))[0].due,false);
  const late=week({...r,times:{lunch:'00:05'}},new Date('2026-12-26T20:35:00Z'));
  assert.equal(late[0].key,'2026-12-27:lunch');
  assert.equal(late[0].due,false);
});
test('opt-in is explicit, reversible and separate from account memory',()=>{
  const m=new Map(),storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
  const s=createStore(storage);
  assert.equal(s.assistantPrompts(),false);
  s.setAssistantPrompts(true);
  assert.equal(createStore(storage).assistantPrompts(),true);
  s.setAssistantPrompts(false);
  assert.equal(s.assistantPrompts(),false);
  s.setAssistantPrompts(true);
  s.clearLocalProfile();
  assert.equal(s.assistantPrompts(),false);
  assert.deepEqual(deviceMemory({shopPriority:'quality',transitPriority:'walk'}),{transitPriority:'walk'});
  assert.deepEqual(deviceMemory({address:'private',token:'secret',foodBudgetToman:90000}),{foodBudgetToman:90000});
});
test('assistant calls are same-origin, no-store, text in POST only, response checked',async()=>{
  const calls=[];
  const api=createApi({fetch:async(url,init)=>{calls.push({url,...init});return {ok:true,json:async()=>({})};}});
  await api.assistantStatus();
  await api.assistantMemory();
  await assert.rejects(api.assistantPost('turn',{message:'پیتزا'}));
  await assert.rejects(api.assistantPost('../account',{}));
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.credentials==='same-origin'&&c.cache==='no-store'&&!c.url.includes('پیتزا')));
  assert.equal(calls[2].method,'POST');
});
