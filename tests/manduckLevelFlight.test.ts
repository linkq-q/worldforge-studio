import { expect, it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { parseManduckPlan } from '../src/shared/manduckPlan';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { manduckRelief } from '../src/server/manduckTerrain';
import { proposeLevelFlight, validateLevelFlight } from '../src/server/manduckLevelFlight';

const design = JSON.stringify({
  idea:'中路上坡进高台',
  zones:[['star','星图摊',[2,2,16,28],.5,[0,0,0],0],['sky','观星台',[0,-20,60,20],3.5,[0,0,0],0]],
  routes:[['rush','fast','star','sky'],['back','hide','star','sky']],watch:[3,3.5,-15]
});
const plan = parseManduckPlan(design)!;
const from: [number,number,number] = [2,.5,-3.25];
const to: [number,number,number] = [2,.5,-11.25];
const ramp = 'api.ramp({from:[2,.5,-3.25],to:[2,.5,-11.25],width:3.6})';

function shelf() {
  const m = createEmptyMap('台地','test',[60,18,60]);
  m.terrain.style = 'terrace';
  return applyMapOperations(m,[manduckRelief(m,{baseY:.5,shelves:[
    {y:3.5,region:{kind:'polygon',points:[[-30,-30],[30,-30],[30,-12],[-30,-12]]}}
  ]})]);
}

it('uses the original heading and the planned high landing beyond a terrace transition',()=>{
  const m = shelf(), raw = JSON.stringify(m);
  const proposal = proposeLevelFlight(m,plan,from,to,3.6,28);
  expect(proposal?.target?.[0]).toBe(2);
  expect(proposal?.target?.[1]).toBe(3.5);
  expect(proposal?.target?.[2]).toBeCloseTo(-14.25,2);
  expect(JSON.stringify(m)).toBe(raw);
  const target = proposal!.target!;
  const {operations,diagnostics}=executeMapCodePlan(`function plan(api){${ramp}}`,
    m,[],{scope:'scene',promptMode:'main',legacyApis:false,levelDesign:design});
  const next = applyMapOperations(m,operations);
  expect(diagnostics?.some(d=>d.repaired && d.message.includes('沿原方向'))).toBe(true);
  expect(validateLevelFlight(next,from,target,3.6)).toBeUndefined();
  expect(validateLevelFlight(m,from,target,3.6)).toBeTruthy();
  const obstruction = structuredClone(next.objects.find(o=>o.foundation)!);
  obstruction.id = 'overhang';
  obstruction.transform.position = [2,3.4,-8.75];
  obstruction.foundation = {...obstruction.foundation!, top:'level', depth:1, support:'deck'};
  next.objects.push(obstruction);
  expect(validateLevelFlight(next,from,target,3.6)).toContain('净空');
});

it('does not alter other map modes, absent plans, raised bridges or real slopes',()=>{
  const m = shelf();
  expect(proposeLevelFlight(m,undefined,from,to,3.6,28)).toBeUndefined();
  expect(proposeLevelFlight(m,plan,[2,2,-3.25],[2,2,-11.25],3.6,28)).toBeUndefined();
  expect(proposeLevelFlight(m,plan,from,[2,3.5,-11.25],3.6,28)).toBeUndefined();
  m.sceneMode='indoor';
  expect(proposeLevelFlight(m,plan,from,to,3.6,28)).toBeUndefined();
});

it('retains a diagnostic instead of chasing a distant, steep or unrelated plateau',()=>{
  const m = shelf();
  const steep = proposeLevelFlight(m,plan,from,to,3.6,5);
  expect(steep?.target).toBeUndefined();
  expect(steep?.note).toContain('坡度');
  expect(proposeLevelFlight(m,plan,from,[2,.5,-4.5],3.6,28)?.target).toBeUndefined();
  expect(proposeLevelFlight(m,{...plan,zones:plan.zones.slice(0,1)},from,to,3.6,28)?.target).toBeUndefined();
  expect(proposeLevelFlight(m,plan,from,to,.8,28)?.target).toBeUndefined();
  const across = parseManduckPlan(design.replace('[0,-20,60,20]','[0,-21,60,18]'))!;
  const denied = proposeLevelFlight(m,across,from,to,3.6,28);
  expect(denied?.target).toBeUndefined();
  expect(denied?.note).toContain('同区');
});

it('rejects a later obstruction without changing the proposed object or terrain',()=>{
  const m = shelf();
  const {operations,diagnostics}=executeMapCodePlan(`function plan(api){
    ${ramp};
    api.place({name:'墙',role:'structure',position:[2,.5,-8.75],terrain:false,dimensions:[4,4,1]});
  }`,m,[],{scope:'scene',promptMode:'main',legacyApis:false,levelDesign:design});
  const next = applyMapOperations(m,operations);
  const f = next.objects.find(o=>o.foundation)?.foundation;
  expect(f?.depth).toBe(8);
  expect(f?.slope).toBe(0);
  expect(next.terrain.heights).toEqual(m.terrain.heights);
  expect(diagnostics?.some(d=>!d.repaired && d.message.includes('净空'))).toBe(true);
});
