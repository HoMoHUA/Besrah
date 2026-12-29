import { expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import { openAccountStore } from '../../src/account/store.js';
import { coverage, listingKey, fresh, MENU_TTL } from '../../src/food/evidence.js';
import { parseFoodIndex } from '../../src/food/search.js';

it('separates membership from a sandbox balance, preserves unused days and rejects stale consent', () => {
  const s = openAccountStore(':memory:');
  try {
    const id = s.loginTelegram('first', 1).accountId, other = s.loginTelegram('second', 1).accountId;
    const a = s.assistant;
    expect(a.active(id, 1)).toBe(false);
    const one = a.grant(id, 'test', 'monthly', 1000, 2000);
    expect(a.grant(id, 'test', 'monthly', 3000).replay).toBe(true);
    expect(() => a.grant(other, 'test', 'monthly', 3000)).toThrow();
    expect(a.active(id,1999)).toBe(false);
    expect(a.active(id,2000)).toBe(true);
    expect(a.active(id,one.ends)).toBe(false);
    expect(a.grant(id, 'next', 'annual', 3000).starts).toBe(one.ends);
    a.revoke(id, 'test', 4000);
    expect(a.active(id,4000)).toBe(false);
    expect(a.save(id, 0, {foodBudgetToman: 200000}, 5000)?.enabled).toBe(true);
    expect(a.read(other).enabled).toBe(false);
    expect(a.save(id, 1, null, 6000)?.values).toEqual({});
    expect(a.save(id, 1, {}, 7000)).toBeNull();
    s.deleteAccount(id);
    expect(a.read(id).revision).toBe(0);
    expect(a.periods(id)).toEqual([]);
  } finally { s.close(); }
});

it('bounds freshness on the server and separates verticals, variations and unknown coverage', () => {
  const t = 1800000000000;
  expect(fresh(t, t+MENU_TTL)).toBe(false);
  expect(fresh(t+1,t)).toBe(false);
  const a = {name:'شیر', variation:null};
  expect(listingKey('cafe',a)).not.toBe(listingKey('grocery',a));
  expect(listingKey('cafe',a)).not.toBe(listingKey('cafe',{...a,variation:'۲۵۰ گرم'}));
  const index = parseFoodIndex(gzipSync(JSON.stringify({v:1,vendors:[
    {s:'s',id:'s:1',cap:t/1000,n:'کافه',t:'کافه',i:[['شیر','',50000,null,'نوشیدنی'],['آب','',null,null,'آب']]}
  ]})));
  expect(coverage(index,t)[0]).toMatchObject({recent:1,items:2,knownPriceRatio:0.5,lastSuccessfulRefresh:null});
  expect(coverage(index,t)[1]).toMatchObject({status:'unavailable',freshPriceRatio:null});
});

it('reserves the actual configured ceiling across workers, price changes, restarts and clock rollback',async()=>{
  const {mkdtempSync,rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join} = await import('node:path');
  const dir=mkdtempSync(join(tmpdir(),'besrah-budget-')), file=join(dir,'test.db');
  let s=openAccountStore(file);
  try {
    expect(s.assistant.reserveModel(3,3,7,10)).toBe(true);
    s.close();
    s=openAccountStore(file);
    expect(s.assistant.reserveModel(3,3,4,10)).toBe(false);
    expect(s.assistant.reserveModel(3,3,3,10)).toBe(true);
    expect(s.assistant.modelBudget(3)).toEqual({dayUTC:3,calls:2,reservedToman:10});
    expect(s.assistant.reserveModel(2,3,1,100)).toBe(false);
    expect(s.assistant.reserveModel(4,1,10,10)).toBe(true);
    expect(s.assistant.reserveModel(4,1,1,100)).toBe(false);
  } finally { s.close();rmSync(dir,{recursive:true,force:true}); }
});
