import { expect, it } from 'vitest';
import { createEmptyMap, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { manduckTerrainBrief } from '../src/server/manduckTerrain';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

it('cuts a visible channel when the draft water and its bed would quantize to one terrace',()=>{
  const m=createEmptyMap('野营','camp',[60,16,60]);
  m.terrain.style='terrace';
  const draft=(intent:string,carve=true,depth=.34)=>executeMapCodePlan(`function plan(api){
    api.water("creek",{type:"river",points:[[-30,0],[0,0],[30,0]],width:7,level:.39,depth:${depth},carveTerrain:${carve}});
  }`,m,[],{scope:'scene',promptMode:'main',manduckIntent:intent,mode:'final',
    levelDesign:JSON.stringify({idea:'河边小路',zones:[['a','北岸',[0,-15,56,22],.5,[4,4,0],16],['b','南岸',[0,15,56,22],.5,[4,4,0],16]],
      watch:[0,.5,13],routes:[['fast','fast','a','b'],['hide','hide','a','b']]}),
    legacyApis:false,requestMode:'generate',spatialPolicy:'diagnose'});
  const first=draft('河畔营地');
  const map=applyMapOperations(m,first.operations);
  for(const x of [-21,0,21]) expect(sampleTerrainHeight(map,x,0)).toBeLessThan(.39);
  expect(sampleTerrainHeight(map,0,9)).toBe(.5);
  expect(map.waterBodies[0].level).toBe(.39);
  expect(first.diagnostics?.some(d=>d.repaired && d.message.includes('河床'))).toBe(true);
  for (const [test,depth] of [[draft('水深0.34米'),.34],[draft('营地',false),.34],[draft('营地',true,1.6),1.6]] as const)
    expect(applyMapOperations(m,test.operations).waterBodies[0].depth).toBe(depth);
  delete m.terrain.style;
  expect(applyMapOperations(m,draft('营地').operations).waterBodies[0].depth).toBe(.34);
});

it('honours a flat brief with level zones before a mistaken integer-height shelf can lose the whole layout',()=>{
  const m=createEmptyMap('操场','sports',[60,16,60]);
  m.terrain.style='terrace';
  const draft=(intent:string,alt=.5)=>executeMapCodePlan(`function plan(api){
    api.relief({baseY:.5,shelves:[{y:2,region:{kind:'circle',x:0,z:0,radius:5}}]});
    api.foundation({name:'看台',position:[1,2,2],width:3,depth:4,height:1,support:'deck',top:'level'});
  }`,m,[],{scope:'scene',promptMode:'main',manduckIntent:intent,mode:'final',
    levelDesign:JSON.stringify({idea:'操场',zones:[['left','西半场',[-14,0,28,50],.5,[4,4,0],16],
      ['right','东半场',[14,0,28,50],alt,[4,4,0],16]],watch:[0,3,0],routes:[['rush','fast','left','right'],['side','hide','left','right']]}),
    legacyApis:false,requestMode:'generate',spatialPolicy:'diagnose'});
  expect(manduckTerrainBrief(m,'在平地操场升旗')).not.toContain('api.relief');
  expect(manduckTerrainBrief(m,'不做平地')).toContain('api.relief');
  const first=draft('在平地操场升旗');
  expect(first.diagnostics?.some(d=>d.repaired && d.message.includes('保留平地'))).toBe(true);
  expect(first.operations.some(o=>o.type==='terrain.set')).toBe(false);
  expect(first.operations.some(o=>o.type==='object.add')).toBe(true);
  expect(()=>draft('平地操场中有一块2米高的看台')).toThrow();
  expect(()=>draft('平地操场',2.5)).toThrow();
  m.terrain.heights[0]=3;
  expect(()=>draft('平地操场')).toThrow();
});


it('keeps useful terraces without leaking a partially sampled patch into a fresh draft',()=>{
  const m=createEmptyMap('活动场','draft',[60,16,60]);
  m.terrain.style='terrace';
  const draft = (intent:string)=>executeMapCodePlan(`function plan(api){
    api.relief({baseY:.5,shelves:[
      {y:2.5,region:{kind:'polygon',points:[[-15,-12],[15,-12],[15,12],[-15,12]]}},
      {y:1.5,region:{kind:'polygon',points:[[-1,-1],[1,-1],[1,1],[-1,1]]}}
    ]});
    api.foundation({name:'看台',position:[5,2.5,6],width:3,depth:4,height:1,support:'deck',top:'level'});
  }`,m,[],{scope:'scene',promptMode:'main',manduckIntent:intent,mode:'final',
    levelDesign:JSON.stringify({idea:'活动场',zones:[['left','西半场',[-14,0,28,50],.5,[4,4,0],16],
      ['right','东半场',[14,0,28,50],2.5,[4,4,0],16]],watch:[0,3,0],routes:[['rush','fast','left','right'],['side','hide','left','right']]}),
    legacyApis:false,requestMode:'generate',spatialPolicy:'diagnose'});
  const result=draft('活动场，分级看台');
  const map=applyMapOperations(m,result.operations);
  expect(sampleTerrainHeight(map,0,0)).toBe(2.5);
  expect(sampleTerrainHeight(map,-22,0)).toBe(.5);
  expect(map.objects.some(o=>o.name==='看台')).toBe(true);
  expect(result.diagnostics?.some(d=>d.message.includes('采样点'))).toBe(true);
  expect(()=>draft('中心必须有 1.5 米的窄台地')).toThrow(/relief_region_too_small/);
  m.terrain.heights[0]=3;
  expect(()=>draft('活动场，分级看台')).toThrow();
});

function shape(keep=false, intent='开放滑板场', preserveFinishes=false) {
  const m=createEmptyMap('碗池','bowl',[60,16,60]);
  m.terrain.style='terrace';
  if(keep) m.terrain.heights.fill(2);
  const proposal=executeMapCodePlan(`function plan(api){
    api.relief({baseY:3.5,forms:[{kind:'bowl',center:[0,0],size:[24,20],y:.5}]});
    api.foundation({name:'观众台',position:[21,5,18],width:6,depth:4,support:'deck',top:'level'});
  }`,m,[],{scope:'scene',promptMode:'main',manduckIntent:intent,mode:'final',preserveFinishes,
    levelDesign:'碗池与看台',legacyApis:false,requestMode:'generate',spatialPolicy:'diagnose'});
  return {map:applyMapOperations(m,proposal.operations),proposal};
}

it('新曼德鸭主模式可在空白场地让真实碗池连续向下',()=>{
  const {map}=shape();
  expect(map.terrain.style).not.toBe('terrace');
  expect(sampleTerrainHeight(map,0,0)).toBeCloseTo(.5);
  expect(sampleTerrainHeight(map,15,0)).toBeCloseTo(3.5);
  expect(map.objects).toHaveLength(1);
});

it('uses the authored shape for a skate rim, preserving ordinary basins, paint requests and geometry',()=>{
  const {map}=shape();
  const rim=map.visualSemantics.zones.find(z=>z.marking==='skate-bowl');
  expect(rim?.center).toEqual([0,0]);
  expect(rim?.region?.kind).toBe('polygon');
  if(rim?.region?.kind==='polygon')for(const [x,z] of rim.region.points){
    expect(Math.hypot(x/12,z/10)).toBeCloseTo(1,4);
  }
  for(const m of [shape(true).map,shape(false,'谷地盆地').map,shape(false,'滑板场',true).map,shape(false,'滑板场不要标线').map]){
    expect(m.visualSemantics.zones.some(z=>z.marking)).toBe(false);
  }
  expect(shape(false,'滑板场',true).map.terrain).toEqual(map.terrain);
});
it('保护原有标高并保留其余布局，不能因新地貌工具整图终止',()=>{
  const {map,proposal}=shape(true);
  expect(map.terrain.style).toBe('terrace');
  expect(sampleTerrainHeight(map,0,0)).toBeCloseTo(2.5);
  expect(map.objects).toHaveLength(1);
  expect(JSON.stringify(proposal.diagnostics)).toContain('保留原地形');
});
