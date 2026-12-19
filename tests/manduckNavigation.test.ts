import { expect, it } from 'vitest';
import { createEmptyMap, type EditableMap, type MapAsset } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { createManduckNavigation } from '../src/shared/manduckNavigation';
import type { Vec3 } from '../src/shared/protocol';

function floor() {
  return createEmptyMap('任选起终', 'test', [24, 10, 20]);
}
function box(map: EditableMap, at: Vec3, size: Vec3, tags: string[] = []) {
  const id = 'panel-' + map.objects.length;
  const [w, h, d] = size;
  const asset: MapAsset = {
    id, name: id, mode: 'voxel', modelJson: {}, prompt:id, tags, createdAt:1, updatedAt:1,
    colliderPlan: {version:1,boxes:[{min:[-w/2,0,-d/2], max:[w/2,h,d/2]}],sourceMeshCount:1,candidateCount:1,fallbackUsed:false}
  };
  (map.assets ??= []).push(asset);
  const o: EditableMap['objects'][number] = {
    id, name:id, assetId:id, visible:true, locked:false, parentId:null,
    transform:{position:at,scale:[1,1,1],size:[1,1,1],rotation:[0,0,0]}
  };
  map.objects.push(o);
  return o;
}
const a: Vec3 = [-8.13,0,.12], b: Vec3 = [8.09,0,-.16];

it('keeps exact arbitrary endpoints without fabricating extra routes on open ground', () => {
  const m = floor();
  const saved = JSON.stringify(m);
  const r = createManduckNavigation(m).search(a,b);
  expect(r.state).toBe('candidate');
  expect(r.routes).toHaveLength(1);
  expect(r.routes[0].path[0]).toEqual(a);
  expect(r.routes[0].path.at(-1)).toEqual(b);
  expect(r.bottleneck).toBeUndefined();
  expect(JSON.stringify(m)).toEqual(saved);
});

it('discovers four distinct passages on a map without any authored guides', () => {
  const m = floor();
  for (const z of [-5,0,5]) box(m,[0,0,z],[3,3,3]);
  const nav = createManduckNavigation(m);
  const r = nav.search(a,b);
  expect(r.routes).toHaveLength(4);
  const lanes = r.routes.map(route => route.path.find(p => Math.abs(p[0]) < .25)![2]);
  expect(new Set(lanes.map(z=>Math.floor((z+10)/5))).size).toBe(4);
  expect(r.bottleneck).toBeUndefined();
  expect(nav.search(a,b)).toEqual(r);
});

it('marks a single gap and rejects the blocked endpoint, without declaring grid failure physical proof', () => {
  const m = floor();
  for (const z of [-5.55,5.55]) box(m,[0,0,z],[2,3,9]);
  const nav = createManduckNavigation(m);
  const r = nav.search(a,b);
  expect(r.routes).toHaveLength(1);
  expect(Math.abs(r.bottleneck!.at[2])).toBeLessThan(1);
  expect(nav.search(a,[0,0,5]).state).toBe('blocked');
  box(m,[0,0,0],[1,3,4]);
  expect(createManduckNavigation(m).search(a,b).state).toBe('unknown');
});

it('never merges two layers or offers a teleport between them, then uses a connected flight', () => {
  const m = floor();
  box(m,[7,2.75,0],[6,.25,5],['slot:deck']);
  const upstairs: Vec3=[6,3,0];
  const nav = createManduckNavigation(m);
  expect(nav.layers(6,0)).toEqual([0,3]);
  expect(nav.search([6,0,0],upstairs).routes).toHaveLength(0);
  const flight = box(m,[0,0,0],[8,3,3]);
  flight.foundation = normalizeMapFoundation({
    shape:'rounded-rectangle',top:'steps',walkSurface:'continuous',width:8,depth:3,
    stepCount:11,stepHeight:.3,slopeDirection:Math.PI/2,cornerRadius:0
  });
  const route = createManduckNavigation(m).search(a,upstairs).routes[0];
  expect(route.path.some(p=>p[1]>1 && p[1]<2)).toBe(true);
  expect(route.path.at(-1)).toEqual(upstairs);
});

it('requires a bridge over water, with dry endpoints on the banks', () => {
  const m = floor();
  m.waterBodies = [{ id:'sea', name:'水道', type:'lake',level:0,width:3,depth:1,
    points:[[-2,-10],[2,-10],[2,10],[-2,10]] }];
  expect(createManduckNavigation(m).search(a,b).routes).toHaveLength(0);
  box(m,[0,-.25,0],[6,.25,2],['slot:deck']);
  expect(createManduckNavigation(m).search(a,b).routes).toHaveLength(1);
});

it('does not use a structural handrail as a walkable deck', () => {
  const m = floor();
  box(m,[0,0,0],[4,1,.1],['slot:rail']);
  expect(createManduckNavigation(m).layers(0,0)).toEqual([]);
});

it('limits equivalent micro-detours and keeps alternatives separated beyond a body width', () => {
  const m = floor();
  box(m,[0,0,0],[.01,2,.01]);
  const r = createManduckNavigation(m).search([-8,0,0],[8,0,0]);
  expect(r.routes).toHaveLength(1);
});

it('does not spend the four slots on near-side gaps when the far side is reachable', () => {
  const m = floor();
  for (const z of [-3.5,1.5,3.5,5.5,7.5]) box(m,[0,0,z],[2,3,z<0?6.5:.5]);
  const r = createManduckNavigation(m).search(a,b);
  expect(r.routes.some(route=>route.path.some(p=>p[2]<-6.5))).toBe(true);
});
it('crosses a continuous flight joining a landing with a small lip, not a large step', () => {
  function joinedAt(y: number) {
    const m=floor();
    const flight=box(m,[0,0,0],[8,2,3]);
    flight.foundation = normalizeMapFoundation({
      shape:'rounded-rectangle',top:'steps',walkSurface:'continuous',width:8,depth:3,
      stepCount:11,stepHeight:.2,slopeDirection:Math.PI/2,cornerRadius:0
    });
    const deck=box(m,[6.5,y,0],[6,.25,3]);
    deck.foundation = normalizeMapFoundation({
      shape:'rounded-rectangle',top:'level',width:6,depth:3,cornerRadius:0
    });
    return createManduckNavigation(m).search(a,[7,y,0]);
  }
  expect(joinedAt(2).state).toBe('candidate');
  expect(joinedAt(2.045).state).toBe('unknown');
  expect(joinedAt(2.5).state).toBe('unknown');
});

it('keeps exact endpoint clearance, but treats a sub-centimetre walking margin as uncertain',()=>{
  const m=floor();
  box(m,[0,0,5.229],[4,3,9.542]);
  box(m,[0,0,-5.229],[4,3,9.542]);
  const nav=createManduckNavigation(m);
  expect(nav.layers(0,0)).toEqual([0]);
  expect(nav.search(a,b).state).toBe('unknown');
});

it('reserves the capsule on both sides of a rotated flight without sealing its low entrance',()=>{
  const m=floor();
  const flight=box(m,[0,0,0],[8,3,3]);
  flight.foundation=normalizeMapFoundation({
    shape:'rounded-rectangle',top:'steps',walkSurface:'continuous',width:3,depth:8,
    stepCount:11,stepHeight:.3,slopeDirection:0,cornerRadius:0
  });
  flight.transform.rotation[1]=Math.PI/2;
  const nav=createManduckNavigation(m);
  expect(nav.layers(1,1.7)).toEqual([]);
  expect(nav.layers(1,-1.7)).toEqual([]);
  expect(nav.layers(1,2.1)).toEqual([0]);
  expect(nav.layers(-4.15,0)).toEqual([0]);
  expect(nav.search([-6,0,0],[3,2.625,0]).state).toBe('candidate');
});

it('sees skinny model posts missing from the editor collider plan without sealing the open shed',()=>{
  const m=floor();
  box(m,[0,0,0],[1,1,1]);
  const asset=m.assets![0];
  const node=(id:string,pos:Vec3,width:number,height:number,depth:number)=>({
    id, transform:{pos},mesh:{type:'box',params:{width,height,depth}}
  });
  asset.modelJson={nodes:[
    node('roof',[0,3,0],6,.2,4),
    node('post',[-2.8,1.5,0],.1,3,.1),
    node('post2',[2.8,1.5,0],.1,3,.1)
  ]};
  asset.colliderPlan.boxes=[{min:[-3,2.9,-2],max:[3,3.1,2]}];
  const nav=createManduckNavigation(m);
  expect(nav.layers(-2.8,0)).toEqual([]);
  expect(nav.layers(0,0)).toEqual([0]);
  expect(asset.colliderPlan.boxes).toHaveLength(1);
});

it('clears a terrace wall with the whole capsule and leaves its upper lip walkable',()=>{
  const m=floor(), {resolutionX:nx,resolutionZ:nz}=m.terrain;
  m.terrain.style='terrace';
  m.terrain.heights=Array.from({length:nx*nz},(_,i)=>i%nx>=(nx-1)/2?1:0);
  const x=(Math.ceil((nx-1)/2)-.5)/(nx-1)*24-12;
  const nav=createManduckNavigation(m);
  expect(nav.layers(x-.2,0)).toEqual([]);
  expect(nav.layers(x-.65,0)).toEqual([.5]);
  expect(nav.layers(x+.2,0)).toEqual([1.5]);
});

it('retains clearance at a terrace corner under the rounded base of the capsule on a slope',()=>{
  const m=floor(), {resolutionX:nx,resolutionZ:nz}=m.terrain;
  m.terrain.style='terrace';
  m.terrain.heights=Array.from({length:nx*nz},(_,i)=>Math.floor(i/nx)>=(nz-1)/2?1:0);
  const z=(Math.ceil((nz-1)/2)-.5)/(nz-1)*20-10;
  const ramp=box(m,[0,1,z-.825],[3,1,2.35]);
  ramp.foundation=normalizeMapFoundation({
    shape:'rounded-rectangle',top:'slope', slope:1/2.35, walkSurface:'continuous', width:3,depth:2.35,
    slopeDirection:0,cornerRadius:0
  });
  const nav=createManduckNavigation(m);
  expect(nav.layers(0,z-.435)[0]).toBeCloseTo(1+.390/2.35);
  expect(nav.layers(2.5,z-.3)).toEqual([]);
});

it('flags a shared flight across all four approaches, without calling separate climbs a common one',()=>{
  const m=floor();
  for (const z of [-5,0,5]) box(m,[-5,0,z],[2,3,3]);
  box(m,[8.6,2.75,0],[6,.25,18],['slot:deck']);
  function flightAt(z:number) {
    const ramp=box(m,[2.2,1.5,z],[6.8,3,3]);
    ramp.foundation=normalizeMapFoundation({
      shape:'rounded-rectangle',top:'slope',walkSurface:'continuous',width:3,depth:6.8,
      slope:3/6.8,slopeDirection:0,cornerRadius:0
    });
    ramp.transform.rotation[1]=Math.PI/2;
  }
  flightAt(0);
  const top:Vec3=[9,3,0];
  const nav=createManduckNavigation(m);
  const r=nav.search(a,top);
  expect(r.routes).toHaveLength(4);
  expect(r.sharedFlight?.kind).toBe('ramp');
  expect(r.sharedFlight!.at[1]).toBeCloseTo(1.5,0);
  expect(nav.search(top,a).sharedFlight?.kind).toBe('ramp');
  flightAt(-6);
  flightAt(6);
  const separate = createManduckNavigation(m).search(a,top);
  expect(separate.routes).toHaveLength(4);
  expect(separate.sharedFlight).toBeUndefined();
});
