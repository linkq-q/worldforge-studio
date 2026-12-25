import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildEditableMapGroup } from '../src/client/mapRenderer';
import { ribbonWindows } from '../src/server/manduckRibbonWindows';
import { createEmptyMap, createMapObject, getMapObjectVisualAabbs, installWindow, normalizeMap,
  syncRoomOpeningFromObjectInPlace } from '../src/shared/map';
import { addRoofLight } from '../src/shared/roomRoof';
import { prepareStudyRoom } from '../scripts/manduckSceneStudy';

const room=()=>createEmptyMap('图书馆','roof',[60,13.5,28.32],'voxel','indoor',[60,13.5,28.32]);
beforeEach(()=>vi.stubGlobal('document',{createElement:()=>({width:0,height:0,getContext:()=>null})}));
afterEach(()=>vi.unstubAllGlobals());

it('sizes the empty shell only, before both planner calls',()=>{
  const base=room(), high=prepareStudyRoom(base,'三层美术馆');
  expect(base.room!.size[1]).toBe(13.5);
  expect(high.box.size[1]).toBe(18);
  expect(high.room!.size[1]).toBe(18);
  expect(prepareStudyRoom(base,'三层美术馆，层高4米')).toBe(base);
  base.objects.push(createMapObject('桌'));
  expect(prepareStudyRoom(base,'三层美术馆')).toBe(base);
});

it('keeps convex apertures separated, including rotated glass and a custom triangle',async()=>{
  const map=room();
  expect(addRoofLight(map.room!,{shape:'oval',center:[0,0],size:[14,7],angle:41,rise:3})).toBe(true);
  expect(addRoofLight(map.room!,{shape:'strip',center:[1,1],size:[9,3]})).toBe(false);
  expect(addRoofLight(map.room!,{shape:'strip',center:[23,2],size:[14,6]})).toBe(false);
  expect(addRoofLight(map.room!,{shape:'polygon',points:[[-22,-6],[-11,3],[-24,6]]})).toBe(true);
  const saved=normalizeMap(JSON.parse(JSON.stringify(map)));
  expect(saved.room!.roof).toEqual(map.room!.roof);
  const view=await buildEditableMapGroup(saved);
  view.group.updateMatrixWorld(true);
  const mask=view.group.getObjectByName('indoorSkylightMask') as THREE.Mesh;
  const ray=new THREE.Raycaster(new THREE.Vector3(0,22,0),new THREE.Vector3(0,-1,0));
  expect(ray.intersectObject(mask)).toHaveLength(0);
  ray.ray.origin.x=14;
  expect(ray.intersectObject(mask).length).toBeGreaterThan(0);
  const glass=view.group.getObjectByName('indoorSkylightGlass') as THREE.Mesh;
  expect(new THREE.Box3().setFromObject(glass).max.y).toBeGreaterThan(16);
  const cam=new THREE.PerspectiveCamera();
  view.setRoomWallDisplayMode('cutaway',cam);
  expect(glass.parent!.visible).toBe(false);
  view.setRoomWallDisplayMode('full',cam);
  expect(glass.parent!.visible).toBe(true);
});

it.each(['north','south','east','west'] as const)('fits the real frame on %s and disallows conflicting cuts',wall=>{
  const map=room(),asset=ribbonWindows()[1],obj=createMapObject('长窗',asset.id);
  map.assets=[asset];
  expect(installWindow(map,obj,asset,wall,[0,6,0])).toBe(true);
  map.objects.push(obj);
  const hole=map.room!.openings[0];
  expect(installWindow(map,createMapObject('重叠',asset.id),asset,wall,[0,6,0])).toBe(false);
  expect(map.room!.openings).toHaveLength(1);
  obj.transform.position[1]+=1;
  syncRoomOpeningFromObjectInPlace(map,obj);
  const box=getMapObjectVisualAabbs(map).find(b=>b.objectId===obj.id)!;
  const i=wall==='north'||wall==='south'?0:2;
  expect(hole.bottom).toBeCloseTo(7-hole.height/2);
  expect(box.min[1]).toBeCloseTo(hole.bottom-.04);
  expect(box.max[1]).toBeCloseTo(hole.bottom+hole.height+.04);
  expect(box.max[i]-box.min[i]).toBeCloseTo(hole.width+.08);
});

it('caps full roof subdivisions even when the building grows and leaves the sky unbroken on an oval',async()=>{
  for(const [shape,paneCount] of [['glass',34],['oval',9]] as const){
    const map=room();
    expect(addRoofLight(map.room!,{shape,size:[20,10],rise:4})).toBe(true);
    const view=await buildEditableMapGroup(map);
    const sky=view.group.getObjectByName('indoorSkylights')!;
    expect(sky.userData.panes).toBe(paneCount);
    expect(view.group.getObjectByName('room:ceiling')!.children[0].visible).toBe(false);
  }
});
