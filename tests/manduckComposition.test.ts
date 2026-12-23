import { expect, it } from 'vitest';
import { compositionBrief, programmeScale, floorPockets, shareGrove } from '../src/server/manduckComposition';
import { briefForLayout } from '../src/server/manduckBrief';
import { parseManduckPlan } from '../src/shared/manduckPlan';

const plan=parseManduckPlan(JSON.stringify({
  idea:'训练和候场',zones:[
    ['a','双打',[-10,-4,40,20],0,[17,3,0],5],
    ['b','接待',[20,0,20,28],0,[12,7,0],21],
    ['c','候场',[-10,10,40,8],0,[15,8,0],22]
  ],routes:[['rush','fast','b','c',['a']],['back','hide','b','c',[]]],watch:[15,0,0]
}))!;
it('gives the designer physical envelopes before committing to an oversized hall',()=>{
  const brief=programmeScale([60,14,28.32],'羽毛球馆');
  expect(brief).toContain('6.1×13.4');
  expect(brief).toContain('20×9.4');
  expect(programmeScale([60,14,60],'周末交换会')).not.toContain('球网');
});

it('shares one planting budget between nominated districts and protects activity and clear areas',()=>{
  const g={zone:'c',share:['a','b','b','none'],pattern:'grove' as const,count:9,items:['elm']};
  const p={...plan,zones:plan.zones.map(z=>({...z,cover:.18}))};
  const groups=shareGrove(g,p,[60,14,28],3);
  expect(groups.map(a=>a.zone).sort()).toEqual(['a','b','c']);
  expect(groups.reduce((n,a)=>n+a.count!,0)).toBe(9);
  expect(groups.find(a=>a.zone==='a')!.count).toBeGreaterThan(3);
  expect(shareGrove(g,{...p,clear:['b']},[60,14,28],2).map(a=>a.zone)).not.toContain('b');
  expect(shareGrove(g,plan,[60,14,28],3).map(a=>a.zone)).not.toContain('a');
  expect(shareGrove({...g,along:'stream'},p,[60,14,28],3)).toHaveLength(1);
  expect(shareGrove(g,p,[60,14,28],1)).toEqual([g]);
});
it('flags a low-mass programme that occupies the middle, without moving a zone or clearing protected space',()=>{
  const src=JSON.stringify(plan);
  expect(briefForLayout(plan,[60,14,28])).toContain('a 占腹地');
  expect(compositionBrief({...plan,clear:['a']},[60,14,28])).not.toContain('a 占腹地');
  expect(compositionBrief({...plan,zones:plan.zones.map(z=>({...z,cover:.22}))},[60,14,28])).not.toContain('a 占腹地');
  expect(JSON.stringify(plan)).toBe(src);
});
it('prefers unserved interior pockets, stays in district and keeps the requested aisle',()=>{
  const zone={...plan.zones[0],x:0,z:0,width:30,depth:20};
  const positions=floorPockets(zone,[60,14,28],4,3,[{x:-5,z:0,dx:6,dz:10}],(x,z)=>Math.abs(z)>2);
  expect(positions.length).toBeGreaterThan(1);
  expect(positions[0].x).toBeGreaterThan(3);
  expect(positions[0].x).toBeLessThan(10);
  for(const p of positions) {
    expect(Math.abs(p.z)).toBeGreaterThan(2);
    expect(Math.abs(p.x)).toBeLessThanOrEqual(13);
    expect(Math.abs(p.z)).toBeLessThanOrEqual(8.5);
  }
  expect(floorPockets(zone,[60,14,28],4,3,[],()=>false)).toEqual([]);
});
