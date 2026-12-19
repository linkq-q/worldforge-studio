import { describe, expect, it } from 'vitest';
import { parseManduckPlan } from '../src/shared/manduckPlan';
import { varietyBudget, varietyStats, sharedLimit, sharedUses } from '../src/shared/manduckVariety';
import { architecturePrompt } from '../src/shared/architecturePrompt';

const input = { idea:'a',watch:[0,0,0],
  zones:['a','b','c'].map((id,i)=>[id,id,[i*6,0,6,6],0,[1,2,0],30]),
  routes:[['go','fast','a','b'],['via','hide','a','b',['c']]] };
const plan = (links?:unknown)=>parseManduckPlan(JSON.stringify({...input,links}));
describe('Manduck design contract',()=>{
  it('accepts only distinct declared boundaries, preserving legacy input',()=>{
    expect(plan()?.links).toBeUndefined();
    expect(plan([['a','b','door']])?.links).toEqual([{a:'a',b:'b',edge:'door'}]);
    for(const invalid of [[['a','a','open']],[['a','q','screen']],[['a','b','wall']],[['a','b','open'],['b','a','door']]])
      expect(plan(invalid)).toBeUndefined();
  });
  it('does not turn a target into extra paid requests',()=>{
    expect(varietyBudget('outdoor',3600,0,16)).toMatchObject({min:80,max:110,available:16,shortfall:64});
    expect(varietyBudget('outdoor',1700,60,0)).toMatchObject({min:55,max:85,shortfall:0});
    expect(varietyBudget('indoor',450,0,10).min).toEqual(35);
    expect(varietyBudget('indoor',1699,115,0).max).toEqual(110);
  });
  it('counts actual models, unassigned use and exclusive families separately',()=>{
    const s=varietyStats([{id:'a',name:'木箱01',zone:'west'},{id:'b',name:'木箱02',zone:'east'},
      {id:'a',name:'木箱01',zone:'west'},{id:'c',name:'灯',zone:'east'},{id:'c',name:'灯'}]);
    expect(s).toMatchObject({kinds:3,families:2,instances:5,exclusive:0,topShare:1});
    expect(sharedUses('new', [{assetId:'a',designGroupId:'old'},{assetId:'a',designGroupId:'new'}],'a')).toBeGreaterThan(2);
  });
  it('blocks a third identical frontage only when there are alternatives',()=>{
    const prior=['gate','bay'].map(designGroupId=>({assetId:'booth',designGroupId}));
    expect(sharedLimit('yard',prior,'booth',3)).toEqual(0);
    expect(sharedLimit('yard',prior,'booth',1)).toBeUndefined();
    expect(sharedLimit('bay',prior,'booth',4)).toEqual(2);
  });
  it('adds structural constraints only to explicitly tagged modules',()=>{
    expect(architecturePrompt('平台',[])).toBe('平台');
    expect(architecturePrompt('平台',['slot:deck'])).toContain('拼接');
    expect(architecturePrompt('楼梯',['slot:stairs'])).toContain('+Z');
  });
});