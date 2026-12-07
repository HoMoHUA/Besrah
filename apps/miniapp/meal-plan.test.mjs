import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore,sanitizeMealPlanEntry} from './store.js';
import {createFoodView} from './views/food.js';
import {installFoodDom,flushView,button} from './test-support/food-dom.mjs';

const storage=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k),_m:m};};
test('weekly categories require an explicit action and never save GPS or inferred orders',()=>{
  const mem=storage(),store=createStore(mem);
  assert.deepEqual(store.mealPlan(),[]);
  assert.equal(store.setMealPlanEntry({day:0,slot:'lunch',vertical:'restaurant'}),true);
  assert.equal(store.setMealPlanEntry({day:0,slot:'lunch',vertical:'fast_food'}),true);
  assert.deepEqual(store.mealPlan(),[{day:0,slot:'lunch',vertical:'fast_food'}]);
  assert.equal(store.setMealPlanEntry({day:7,slot:'lunch',vertical:'restaurant'}),false);
  assert.equal(store.setMealPlanEntry({day:0,slot:'lunch',vertical:'flowers'}),false);
  assert.equal(sanitizeMealPlanEntry({day:0,slot:'dinner',vertical:'cafe',lat:36.3}),null);
  assert.deepEqual(createStore(mem).mealPlan(),[{day:0,slot:'lunch',vertical:'fast_food'}]);
  assert.doesNotMatch(JSON.stringify([...mem._m.values()]),/\blat\b|\blon\b|latitude|history|orderId/);
  store.clearMealPlan();assert.deepEqual(createStore(mem).mealPlan(),[]);
});
test('Besfood shows today\'s routine and opens the weekly routine page, never an automatic order',async t=>{
  installFoodDom(t);
  const store=createStore(storage()),went=[];
  const api={foodSearch:async()=>({vendors:[],total:0,offset:0,limit:10,notes:[],snapshot:{capturedTo:null,stale:true}})};
  const view=createFoodView({api,store,actions:{go:(v,o)=>went.push([v,o])}});
  view.onShow();await flushView();
  assert.match(view.el.textContent,/بگویید کدام روزها کجا هستید/);
  await button(view.el,'برنامهٔ هفتگی من').dispatch('click');
  assert.deepEqual(went.at(-1),['places',undefined]);
  const place=store.savePlace({kind:'work',title:'شرکت',lat:36.31,lon:59.55});
  store.setRoutine({blocks:[{placeId:place.id,days:[0,1,2,3,4,5,6],meals:['lunch']}]});
  view.onShow();await flushView();
  assert.match(view.el.textContent,/امروز: ناهار در «شرکت»/);
});
