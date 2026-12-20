import { expect, it } from 'vitest';
import { createEmptyMap, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';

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
