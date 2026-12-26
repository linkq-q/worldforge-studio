import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEmptyMap, createMapObject, normalizeMap } from '../src/shared/map';
import { applyMapOperations, type MapOperation } from '../src/shared/mapOperations';
import { manduckIndoorLighting } from '../src/server/manduckRoomFinish';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { buildEditableMapGroup } from '../src/client/mapRenderer';

beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => ({ width:0, height:0, getContext: () => null }) });
});
afterEach(() => vi.unstubAllGlobals());

function first(name='钟楼面包房', windows=true) {
  const start=createEmptyMap(name,'day-test',[40,12,24],'voxel','indoor',[40,12,24]);
  const initial:MapOperation[]=[{type:'room.set',room:{
    openings:windows ? [{id:'w1',kind:'window',wall:'north',offset:0,bottom:4,width:3,height:2}] : []
  }}];
  const ops=[...initial,...manduckIndoorLighting(start,name,initial)];
  return normalizeMap(JSON.parse(JSON.stringify(applyMapOperations(start,ops))));
}

it.each(['钟楼面包房','小小宠物医院','古物修复中心','微暗的茶楼里有天光'])('opts in a newly planned %s through preview and reload',name=>{
  const map=first(name);
  expect(map.lighting.indoorDaylight).toBe(true);
  expect(map.lighting.sunPosition[1]).toBeGreaterThan(26);
  expect(map.renderSchemeId).toBeNull();
});

it.each(['禁止开窗的茶楼','雨夜旧戏院','无天窗的古物修复中心','深海潜水研究舱','地下酒窖','黑箱剧场','夜景茶楼','windowless bakery','museum at night'])('leaves a restricted %s alone',name=>{
  expect(first(name).lighting.indoorDaylight).toBeUndefined();
});

it('uses real main-mode room openings without overriding custom finishes or sun edits',()=>{
  const start=createEmptyMap('茶楼','preview',[40,12,24],'voxel','indoor',[40,12,24]);
  const preview=(preserveFinishes:boolean) => executeMapCodePlan(
    "function plan(api){api.opening({id:'hi',kind:'window',wall:'north',offset:0,bottom:4,width:3,height:2});api.foundation({position:[-9,0],width:2,depth:3,height:1})}",
    start, [], {mode:'final',promptMode:'main',scope:'scene',requestMode:'generate',
      legacyApis:false,levelDesign:'室内设计',manduckIntent:'茶楼',preserveFinishes});
  expect(applyMapOperations(start,preview(false).operations).lighting.indoorDaylight).toBe(true);
  expect(applyMapOperations(start,preview(true).operations).lighting.indoorDaylight).toBeUndefined();
  start.lighting.sunPosition=[-5,20,15];
  const authored=applyMapOperations(start,preview(false).operations);
  expect(authored.lighting.indoorDaylight).toBeUndefined();
  expect(authored.lighting.sunPosition).toEqual([-5,20,15]);
});

it('never turns a saved preset or a room with no actual window into a skylit room',async()=>{
  const old=first();
  delete old.lighting.indoorDaylight;
  const explicit=first();
  explicit.renderSchemeId='authored';
  const dark=first('茶楼',false);
  expect(dark.lighting.indoorDaylight).toBeUndefined();
  const removed=first();
  removed.room!.openings=[];
  for (const map of [old,explicit,dark,removed]) {
    const ready=await buildEditableMapGroup(normalizeMap(map));
    expect(ready.group.getObjectByName('indoorSkylights')).toBeUndefined();
    ready.dispose();
  }
});

it('opens real holes only in the ceiling shadow mesh, hides trim during cutaway and restores it',async()=>{
  const map=first();
  map.room!.position=[7,2,-2];
  map.room!.cuts=[{corner:'nw',kind:'notch',x:10,z:7}];
  const raw=JSON.stringify(map);
  const m=await buildEditableMapGroup(map);
  m.group.updateMatrixWorld(true);
  const sky=m.group.getObjectByName('indoorSkylights')!;
  const shade=m.group.getObjectByName('indoorSkylightMask') as THREE.Mesh;
  const roof=m.group.getObjectByName('room:ceiling')!;
  const glass=m.group.getObjectByName('indoorSkylightGlass') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshBasicMaterial>;
  expect(shade.castShadow).toBe(true);
  expect(glass.castShadow).toBe(false);
  const shape=(shade.geometry as THREE.ShapeGeometry).parameters.shapes as THREE.Shape;
  expect(shape.holes.length).toBeGreaterThan(0);
  const ray=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(0,-1,0));
  for (const hole of shape.holes) {
    const center=new THREE.Box2().setFromPoints(hole.getPoints()).getCenter(new THREE.Vector2());
    ray.ray.origin.set(center.x,18,-center.y);
    expect(ray.intersectObject(shade)).toHaveLength(0);
    expect(ray.intersectObject(roof).length).toBeGreaterThan(0);
    expect(ray.intersectObject(glass).length).toBeGreaterThan(0);
  }
  ray.ray.origin.set(7,18,8);
  expect(ray.intersectObject(shade).length).toBeGreaterThan(0);
  const camera=new THREE.PerspectiveCamera();
  camera.position.set(-10,18,26);
  for(const mode of ['cutaway','half','full'] as const) {
    m.setRoomWallDisplayMode(mode,camera);
    expect(sky.visible).toBe(mode==='full');
    expect(shade.visible).toBe(true);
  }
  const dayColor=glass.material.color.clone();
  m.setLightingTimeOfDay('night');
  expect(glass.material.color.r).toBeLessThan(dayColor.r*.3);
  m.setLightingTimeOfDay('noon');
  expect(glass.material.color.equals(dayColor)).toBe(true);
  m.setIndoorDaylight?.(false);
  expect(sky.visible).toBe(false);
  expect(shade.visible).toBe(false);
  m.setIndoorDaylight?.(true);
  expect(sky.visible).toBe(true);
  expect(shade.visible).toBe(true);
  const texture=vi.spyOn(glass.material.map!,'dispose');
  const mask=vi.spyOn(shade.geometry,'dispose');
  m.dispose();
  expect(texture).toHaveBeenCalledOnce();
  expect(mask).toHaveBeenCalledOnce();
  expect(JSON.stringify(map)).toEqual(raw);
});

it('lets only panes on real windows transmit light while their frame and same-model furniture still cast',async()=>{
  const map=first();
  map.assets=[{id:'frame',name:'窗格',tags:[],prompt:'',mode:'voxel',createdAt:0,updatedAt:0,
    colliderPlan:{version:1,boxes:[],sourceMeshCount:2,candidateCount:2,fallbackUsed:false},
    modelJson:{nodes:[
      {id:'pane',tags:[{tag:'base',value:'glass'}],mesh:{type:'box',params:{width:2.8,height:1.9,depth:.04},
        material:{materialId:'mandala-room-glass'},color:0xcef0fe}},
      {id:'sash',mesh:{type:'box',params:{width:.2,height:2,depth:.1},color:0x4b2211,
        material:{materialId:'mandala-alchemy-wood-walnut'}}}
    ]}}];
  map.objects=[{...createMapObject('窗','frame'),roomOpeningId:'w1'},createMapObject('柜','frame')];
  const m=await buildEditableMapGroup(map);
  const batches=m.getRuntimeBatchMeshes() as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>[];
  const panes=batches.filter(o=>o.material.userData.manduckWindow);
  expect(panes).toHaveLength(1);
  expect(panes[0].castShadow).toBe(false);
  expect(batches.filter(o=>!o.material.userData.manduckWindow).every(o=>o.castShadow)).toBe(true);
  const backing=m.group.getObjectByName('indoorWindowSky:north')!;
  expect(backing.castShadow).toBe(false);
  expect(backing.visible).toBe(true);
  const camera=new THREE.PerspectiveCamera();
  camera.position.set(-10,18,-26);
  m.setRoomWallDisplayMode('cutaway',camera);
  expect(backing.visible).toBe(false);
  m.setRoomWallDisplayMode('full',camera);
  expect(backing.visible).toBe(true);
  m.setIndoorDaylight?.(false);
  expect(backing.visible).toBe(false);
  expect(panes[0].castShadow).toBe(true);
  m.setIndoorDaylight?.(true);
  expect(panes[0].castShadow).toBe(false);
  m.dispose();
});

it('leaves room for an offset ceiling mount and the rim without moving its lamp',async()=>{
  const map=createEmptyMap('医院','mount',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
  map.lighting.indoorPreset='clean-daylight';
  map.lighting.indoorDaylight=true;
  map.room!.openings=[{id:'w',kind:'window',wall:'north',offset:0,bottom:6,width:3,height:2}];
  const lamp=createMapObject('云朵吊灯');
  lamp.heightMode='fixed';
  lamp.transform.position=[-23,12.19,3];
  map.objects.push(lamp);
  const m=await buildEditableMapGroup(map);
  const glass=m.group.getObjectByName('indoorSkylightGlass') as THREE.Mesh;
  const p=glass.geometry.getAttribute('position');
  const rimHalfWidth=.08, mountHalfSpan=.286;
  for (let i=0; i<p.count; i+=6) {
    const gap=Math.max(p.getX(i)+23, -23-p.getX(i+2), p.getZ(i)-3, 3-p.getZ(i+2));
    expect(gap).toBeGreaterThan(rimHalfWidth+mountHalfSpan);
  }
  expect(lamp.transform.position).toEqual([-23,12.19,3]);
  m.dispose();
});

it('keeps an opaque ceiling visible without letting its shadow proxy swallow the indoor key',async()=>{
  const map=first('封闭空间',false);
  map.lighting.indoorPreset='gallery';
  const built=await buildEditableMapGroup(map);
  try {
    const shell=built.group.getObjectByName('roomShadowShell')!;
    const ceiling=built.group.getObjectByName('room:ceiling')!;
    const cam=new THREE.PerspectiveCamera();
    built.setRoomWallDisplayMode('full',cam);
    built.setIndoorDaylight!(true);
    expect(ceiling.visible).toBe(true);
    expect(shell.visible).toBe(false);
    built.setIndoorDaylight!(false);
    expect(shell.visible).toBe(true);
    built.setIndoorDaylight!(true);
    expect(shell.visible).toBe(false);
  } finally { built.dispose(); }
  const open=await buildEditableMapGroup(first());
  try {
    open.setIndoorDaylight!(true);
    expect(open.group.getObjectByName('roomShadowShell')!.visible).toBe(true);
  } finally { open.dispose(); }
});

it('moves the roof openings with the occupied bays and sun, independently of the room name', async()=>{
  async function locate(x:number,name:string) {
    const m=first();
    m.name=name;
    m.objects=Array.from({length:6},(_,i)=>{
      const o=createMapObject('fixture'+i);
      o.transform.position=[-9+i%2,.1,x+(i%3-1)*.5];
      return o;
    });
    const r=await buildEditableMapGroup(m);
    try {
      const glass=r.group.getObjectByName('indoorSkylightGlass') as THREE.Mesh;
      const p=glass.geometry.getAttribute('position');
      let avg=0, n=0;
      for(let i=0;i<p.count;i++) if (p.getX(i)<0) {avg+=p.getZ(i);n++}
      return avg/n;
    } finally {r.dispose()}
  }
  const left=await locate(-5,'A'), right=await locate(3,'A');
  expect(await locate(-5,'B')).toBeCloseTo(left);
  expect(right-left).toBeGreaterThan(3);
});

it('follows the new use of a converted hall and still honours explicit darkness',()=>{
  expect(first('旧剧院改成的阅读室').lighting.indoorDaylight).toBe(true);
  expect(first('旧剧院改造的画廊，保留夜景').lighting.indoorDaylight).not.toBe(true);
  expect(first('剧院').lighting.indoorDaylight).not.toBe(true);
});
