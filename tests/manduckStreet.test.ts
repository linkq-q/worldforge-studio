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
function run(ground:string,zones=z,theme='交流广场',seed?:number){
  const map=createEmptyMap('试验','test',[60,16,60]);
  if(seed!==undefined) map.seed=seed;
  map.visualSemantics.zones=structuredClone(zones);
  const plan=parseManduckPlan(JSON.stringify({ground,idea:'test',watch:[0,0,0],
    zones:['a','b','c'].map((name,i)=>[name,name,[17*i-17,0,16,20],0,[5,4,1],25]),
    routes:[['first','fast','a','c',['b']],['turn','hide','a','c',[]]]}));
  expect(plan).toBeDefined();
  return {plan,zones:applyMapOperations(map,manduckGroundBase(map,'',[],theme,undefined,plan)).visualSemantics.zones};
}
it('keeps the planned street finish when a flat district mentions equipment, without resurfacing runs',()=>{
  const surface=(theme:string)=>run('square',z,theme).zones.find(p=>p.id===z[3].id)?.materialId;
  expect(surface('自行车驿站，维修、洗车与集合')).toBe('site-ochre');
  expect(surface('山地自行车赛')).toBeUndefined();
  expect(surface('轮滑赛道')).toBeUndefined();
  expect(surface('街头滑板公园')).toBeUndefined();
});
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
  const sets=['garden','market','farm','square','quay'].map(key=>{
    const {plan,zones}=run(key);
    expect(plan?.ground).toBe(key);
    return [zones[0], ...[1,3].map(i=>zones.find(p=>p.id===z[i].id)!)].map(p=>p.materialId);
  });
  for(let i=0;i<3;i++) expect(new Set(sets.map(s=>s[i])).size).toBeGreaterThan(1);
  expect(sets.flat().every(id=>!!id && !id.startsWith('room-floor-'))).toBe(true);
  expect(sets.filter(([base])=>base?.startsWith('site-')).length).toBeGreaterThanOrEqual(3);
  expect(run('other').plan?.ground).toBeUndefined();
});
it('uses one seed fallback for the lawn and streets when an old plan omits the finish',()=>{
  const {zones}=run('other',z,'交流广场',2);
  expect(zones.find(p=>p.id===z[3].id)?.materialId).toBe('site-terracotta');
  expect(zones[0].materialId).toBe('site-meadow');
});
it.each(['route:turn','service'])('ends %s at the shared street instead of doubling its width',id=>{
  const of=lane(id,[[0,16],[1,4.1],[5,1.8],[10,1.6],[17,0]]);
  const r=run('market',[...z.slice(0,4),of]).zones.find(v=>v.id===of.id)!.region;
  expect(r?.kind).toBe('path');
  if(r?.kind==='path'){
    expect(r.points.at(-1)![0]).toBeLessThan(9);
    expect(r.points.at(-1)![1]).toBeCloseTo(0);
    expect(r.points[0]).toEqual([0,16]);
  }
});
it('terminates the paint at an intersecting street, preserving the planned endpoint in the input',()=>{
  const main=lane('route:first',[[1,20],[1,8],[1,-2]]);
  const cross=lane('shop',[[-16,0],[18,0]]);
  const result=run('garden',[...z.slice(0,3),main,cross]).zones;
  const path=result.find(p=>p.id===main.id)!.region;
  expect(path?.kind==='path' && path.points.at(-1)).toEqual([1,0]);
  expect(main.region?.kind==='path' && main.region.points.at(-1)).toEqual([1,-2]);
});
it('leaves explicit materials and protected artwork unchanged',()=>{
  const locked={...z[4],id:'code:authored',materialId:'mandala-farm-stone'};
  const {zones}=run('square',[...z,locked]);
  expect(zones.find(p=>p.id===locked.id)).toMatchObject(locked);
});
