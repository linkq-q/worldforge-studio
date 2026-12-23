import {it, expect} from 'vitest';
import {createEmptyMap} from '../src/shared/map';
import {manduckGroundBase} from '../src/server/manduckTerrain';
import {applyMapOperations} from '../src/shared/mapOperations';
import {parseManduckPlan} from '../src/shared/manduckPlan';
import type {SceneVisualZone} from '../src/shared/visualDirection';

const pad=(id:string,x:number):SceneVisualZone=>({
  id:'code:'+id, center:[x,0],radius:12,tags:['soil'],intensity:1,material:'compacted-earth',
  region:{kind:'polygon',points:[[x-7,-9],[x+7,-9],[x+7,9],[x-7,9]]}
});
const lane=(id:string,points:[number,number][]):SceneVisualZone=>({
  ...pad(id,0),region:{kind:'path',points,width:3.6}
});
const z=[pad('left',-17),pad('middle',0),pad('right',17),
  lane('route:first',[[-17,0],[17,0]]),lane('turn',[[-17,0],[-14,14],[0,15],[17,0]]),
  lane('cross',[[0,-18],[0,19]])];
function run(ground:string,zones=z){
  const map=createEmptyMap('试验','test',[60,16,60]);
  map.visualSemantics.zones=structuredClone(zones);
  const plan=parseManduckPlan(JSON.stringify({ground,idea:'test',watch:[0,0,0],
    zones:['a','b','c'].map((name,i)=>[name,name,[17*i-17,0,16,20],0,[5,4,1],25]),
    routes:[['first','fast','a','c',['b']],['turn','hide','a','c',[]]]}));
  expect(plan).toBeDefined();
  return {plan,zones:applyMapOperations(map,manduckGroundBase(map,'',[],'交流广场',undefined,plan)).visualSemantics.zones};
}
it('retains a shared fork inside the yards and makes through paths legible even without interior vertices',()=>{
  const {zones}=run('garden');
  const index=(i:number)=>zones.findIndex(p=>p.id===z[i].id);
  expect(index(3)).toBeGreaterThan(Math.max(index(0),index(1),index(2)));
  expect(index(4)).toBeGreaterThan(Math.max(index(0),index(2)));
  const widths=[3,4,5].map(i=>zones[index(i)].region).map(r=>r?.kind==='path'?r.width:0);
  expect(widths[0]).toBeGreaterThan(widths[1]+.45);
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(1.6);
  expect(new Set(widths).size).toBeGreaterThan(1);
  expect(zones[index(3)].materialId).not.toBe(zones[index(1)].materialId);
});
it('retains independent planned ground families and tolerates unknown art direction',()=>{
  const sets=['garden','market','farm','square'].map(key=>{
    const {plan,zones}=run(key);
    expect(plan?.ground).toBe(key);
    return [zones[0], ...[1,3].map(i=>zones.find(p=>p.id===z[i].id)!)].map(p=>p.materialId);
  });
  for(let i=0;i<3;i++) expect(new Set(sets.map(s=>s[i])).size).toBeGreaterThan(1);
  expect(run('other').plan?.ground).toBeUndefined();
});
it('leaves explicit materials and protected artwork unchanged',()=>{
  const locked={...z[4],id:'code:authored',materialId:'mandala-farm-stone'};
  const {zones}=run('square',[...z,locked]);
  expect(zones.find(p=>p.id===locked.id)).toMatchObject(locked);
});
