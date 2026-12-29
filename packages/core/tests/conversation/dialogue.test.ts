import { expect, it } from 'vitest';
import { parseRules } from '../../src/ask/parse.js';
import { advance, emptyState, budgetOf, type FoodState } from '../../src/conversation/dialogue.js';

function turn(text:string, prior:FoodState=emptyState()) {
  return advance(prior,text,parseRules(text,[]).params);
}
it('asks for amount and scope and retains both when sort changes',()=>{
  const first=turn('پیتزا زیر ۳۰۰ تومن');
  expect(first.ask).toContain('۳۰۰');
  const second=turn('بله',first.state);
  const third=turn('برای دو نفر',second.state);
  expect(third.ask).toContain('هر نفر');
  const fourth=turn('برای هر دو',third.state);
  const fifth=turn('نزدیک‌ترش',fourth.state);
  expect(fifth.state).toMatchObject({people:2,scope:'basket',budget:300000,order:'distance',lines:[{q:'پیتزا',quantity:1}]});
  expect(budgetOf(fifth.state,{foodBudgetToman:90000})?.ceiling).toBe(299999);
  expect(turn('قارچ هم نداشته باشه',fifth.state).state.restriction).toBe(true);
});
it('does not silently drop multi-line quantities or broaden explicit ingredient searches',()=>{
  expect(turn('دو تا پیتزا و یه نوشابه').state.lines).toEqual([{q:'پیتزا',quantity:2},{q:'نوشابه',quantity:1}]);
  expect(turn('پنیر پیتزا').state.lines[0].q).toBe('پنیر پیتزا');
  expect(turn('pizza zire 300 toman').state.pending).toBe(300000);
  expect(turn('پیتزا ۴۰۰ هزار ریال').ask).toContain('تومان');
});
it('checks 1,440 generated Persian digit, serving and budget combinations independently of the model',()=>{
  const digits=['0123456789','۰۱۲۳۴۵۶۷۸۹','٠١٢٣٤٥٦٧٨٩'];
  let checked=0;
  for (const alphabet of digits) for(const dish of ['پیتزا','برگر','کباب','قیمه','لاته']) {
    for(let n=1;n<=12;n++) for(const amount of [50,70,100,150,200,250,300,450]) {
      const phrase=(dish+' برای '+n+' نفر نفری '+amount+' هزار تومان').replace(/[0-9]/g,x=>alphabet[Number(x)]);
      const {state,ask}=turn(phrase);
      if (ask || state.lines[0]?.q!==dish || state.people!==n || budgetOf(state,{})?.ceiling!==amount*1000*n) throw Error(phrase);
      checked++;
    }
  }
  expect(checked).toBe(1440);
});

it('lets the person remove the default ceiling without overwriting their saved preference',()=>{
  const profile={foodBudgetToman:90000};
  const first=turn('پیتزا');
  expect(budgetOf(first.state,profile)?.ceiling).toBe(90000);
  const second=turn('حذف سقف',first.state);
  expect(budgetOf(second.state,profile)).toBeNull();
  expect(budgetOf(turn('تا ۱۲۰ هزار تومان',second.state).state,profile)?.ceiling).toBe(120000);
  expect(profile.foodBudgetToman).toBe(90000);
});
