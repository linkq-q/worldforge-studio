import { expect, it } from 'vitest';
import { createEmptyMap, getMapObjectAabbs, type MapObjectAabb } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { measureManduckCirculation } from '../src/shared/manduckCirculation';
import type { ManduckPlan } from '../src/shared/manduckPlan';
import type { Vec3 } from '../src/shared/protocol';

function fixture() {
  const map = createEmptyMap('trace', 'test', [24, 10, 20]);
  map.guides = [{ id:'rush', name:'rush', points:[[0,4],[0,0]], width:2, curve:'polyline', closed:false, tags:[] }];
  const plan: ManduckPlan = {
    idea:'rush', watch:[-7,0,0], ignoredRoutes:[],
    zones:['a','b'].map((id,i)=>({id,name:id,x:0,z:i ? 0 : 4,width:4,depth:4,y:0,target:[0,0,0],cover:0})),
    routes:[{id:'rush',kind:'fast',from:'a',to:'b'}]
  };
  const trace = (boxes:MapObjectAabb[]=getMapObjectAabbs(map)) =>
    measureManduckCirculation(map,plan,boxes,()=>false,()=>false).routes[0];
  return {map, plan, trace};
}

it('rounds a fitted rail on the side of a rotated flight while keeping the exact low entrance and guide',()=>{
  const {map,trace}=fixture();
  const node=(id:string,pos:Vec3,width:number,height:number)=>({
    id,transform:{pos},mesh:{type:'box',params:{width,height,depth:4.25}}
  });
  map.assets=[{
    id:'stair',name:'stair',mode:'voxel',prompt:'',tags:[],createdAt:1,updatedAt:1,
    modelJson:{nodes:[node('treads',[0,1,0],2.5,2),node('rail',[-1.2,1.4,0],.1,2.8)]},
    colliderPlan:{version:1,boxes:[],sourceMeshCount:2,candidateCount:0,fallbackUsed:false}
  }];
  map.objects.push({
    id:'flight',assetId:'stair',name:'flight',visible:true,locked:false,parentId:null,
    transform:{position:[2.125,0,0],rotation:[0,Math.PI/2,0],scale:[1,1,1],size:[1,1,1]},
    foundation:normalizeMapFoundation({shape:'rounded-rectangle',top:'steps',walkSurface:'continuous',
      width:2.5,depth:4.25,stepCount:11,stepHeight:.2,slopeDirection:0,cornerRadius:0})
  });
  const saved=JSON.stringify(map),route=trace();
  expect(route.state).toBe('candidate');
  expect(route.planned).toEqual([[0,0,4],[0,0,0]]);
  expect(route.path.some(([x,,z])=>x<-.45 && z>1 && z<1.5)).toBe(true);
  expect(route.path.at(-1)).toEqual([0,0,0]);
  expect(JSON.stringify(map)).toBe(saved);
});

it('checks the midpoint even when both 36 cm samples clear a thin post',()=>{
  const {trace}=fixture();
  // Both points at z=4 and z=3.64 pass, but a post clips the steering margin between them.
  const result=trace([{objectId:'peg',min:[.46,0,3.815],max:[.48,2,3.825]}]);
  expect(result.path.some(p=>p[0]<0)).toBe(true);
});

it('does not count a downward terrace cliff as a continuous walk',()=>{
  const {map,plan,trace}=fixture();
  const {resolutionX:nx,resolutionZ:nz}=map.terrain;
  map.terrain.style='terrace';
  map.terrain.heights=Array.from({length:nx*nz},(_,i)=>Math.floor(i/nx)>=(nz-1)*.6?1:0);
  plan.zones[0].y=1.5;
  plan.zones[1].y=.5;
  expect(trace().state).toBe('unknown');
});

it('samples the outside of a turn without relaxing stride length or moving the guide',()=>{
  const {map,plan,trace}=fixture();
  map.guides[0].points=[[1.5,-1.8],[0,0],[-4,1.7]];
  Object.assign(plan.zones[0],{x:1.5,z:-1.8});
  Object.assign(plan.zones[1],{x:-4,z:1.7});
  const route=trace([{objectId:'corner',min:[-4.5,0,-2.5],max:[-.25,2,.12]}]);
  expect(route.state).toBe('candidate');
  expect(route.planned).toEqual([[1.5,0,-1.8],[0,0,0],[-4,0,1.7]]);
  for(const [i,p] of route.path.entries()){
    const prior=route.path[i-1];
    if(prior) expect(Math.hypot(p[0]-prior[0],p[2]-prior[2])).toBeLessThanOrEqual(.571);
  }
});
