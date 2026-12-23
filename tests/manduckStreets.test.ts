import { expect,it } from 'vitest';
import { createEmptyMap } from '../src/shared/map';
import { serviceStreets } from '../src/server/manduckStreets';
import type { ManduckZone } from '../src/shared/manduckPlan';
import {streetAxes,streetFronts} from '../src/server/manduckActivity';

const map=createEmptyMap('街区','m',[60,16,60]);
map.visualSemantics.zones.push({id:'code:street',tags:['soil'],intensity:1,center:[0,0],radius:26,
  region:{kind:'path',points:[[1,-26],[1,26]],width:3}});
const zones:ManduckZone[]=[-18,18].flatMap(z=>[-18,18].map(x=>({
  id:x+'_'+z,name:'街区',x,z,width:20,depth:18,target:[6,8,1],cover:.25,y:.5
})));
const groups=zones.map(z=>({zone:z.id,pattern:'stall' as const,count:3,items:['a']}));
it('connects separated activity fronts to the spine without crossing an existing landmark',()=>{
  const streets=serviceStreets(map,zones,groups,[{x:-11,z:-18,dx:2,dz:2}]);
  expect(streets.length).toBeGreaterThanOrEqual(2);
  expect(streets.some(s=>s.points.some(p=>p[0]<-8))).toBe(true);
  for(const {points} of streets) {
    expect(points.some(([x])=>x===1)).toBe(true);
    if (points.some(([x])=>x<-7)) expect(Math.abs(points[0][1]+18)).toBeGreaterThan(3);
  }
});
it('does not lay a second strip beside a segmented existing frontage',()=>{
  const m=structuredClone(map);
  const front:[number,number][]=[[-24,-16],[-17,-16],[-9,-17],[0,-17],[6,-17],[14,-16],[23,-16]];
  m.visualSemantics.zones.push({id:'code:back',tags:['soil'],intensity:1,center:[0,-17],radius:25,
    region:{kind:'path',points:front,width:2.4}});
  const extra=serviceStreets(m,zones,groups,[]);
  expect(extra.some(s=>s.points.some(([,z])=>Math.abs(z+17)<4))).toBe(false);
  expect(extra.some(s=>s.points.some(([,z])=>z>8))).toBe(true);
});
it('uses the direct street as the spine even when a longer detour shares both ends',()=>{
  const m=structuredClone(map);
  m.visualSemantics.zones.push({id:'code:back',tags:['soil'],intensity:1,center:[-8,0],radius:28,
    region:{kind:'path',points:[[1,-26],[-17,-22],[-17,22],[1,26]],width:2}});
  const extra=serviceStreets(m,zones,groups,[]);
  expect(extra.length).toBeGreaterThan(0);
  expect(extra.every(s=>s.points.some(([x])=>x===1))).toBe(true);
});
it('does not invent roads in empty activities or impose another grid on an existing one',()=>{
  expect(serviceStreets(map,zones,[],[])).toEqual([]);
  expect(serviceStreets(map,zones,groups.map(g=>({...g,pattern:'grove'})),[])).toEqual([]);
  const built=structuredClone(map);
  for(const z of [-18,18]) built.visualSemantics.zones.push({id:'code:'+z,tags:['soil'],intensity:1,center:[0,z],radius:22,
    region:{kind:'path',points:[[-20,z],[20,z]],width:3}});
  expect(serviceStreets(built,zones,groups,[])).toEqual([]);
});
it('keeps an authored circuit with multiple feeder links free of redundant shortcuts',()=>{
  const park=structuredClone(map);
  for(const sign of [-1,1]) park.visualSemantics.zones.push({
    id:'code:'+sign,tags:['soil'],intensity:1,center:[0,0],radius:27,
    region:{kind:'path',points:[[1,-24],[sign*16,-12],[sign*18,14],[1,24]],width:3}
  });
  expect(serviceStreets(park,zones,groups,[])).toEqual([]);
});
it('finds the facing bank when the road itself belongs to the neighbouring district',()=>{
  const axes=streetAxes([[-26,7.75],[-9,7.75]],3);
  const sites=streetFronts(zones[2],axes,5,2);
  expect(sites.length).toBeGreaterThanOrEqual(3);
  expect(sites.every(s=>s.z>=10 && Math.cos(s.yaw)<-.99)).toBe(true);
});
it('slides the entire frontage on alternate trials while keeping real orientation',()=>{
  const axes=streetAxes([[-27,18],[-7,18]],3);
  const first=streetFronts(zones[2],axes,5,2,false,0);
  const shifted=streetFronts(zones[2],axes,5,2,false,.25);
  expect(first.length).toBeGreaterThan(2);
  expect(shifted.some(r=>first.some(a=>a.yaw===r.yaw&&a.z===r.z&&Math.abs(Math.abs(r.x-a.x)-1.25)<.01))).toBe(true);
});
