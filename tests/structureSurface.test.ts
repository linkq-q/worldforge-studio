import { expect, it, vi, afterEach } from 'vitest';
import * as THREE from 'three';
import { createEmptyMap, createMapObject } from '../src/shared/map';
import { normalizeMapFoundation } from '../src/shared/mapFoundation';
import { buildEditableMapGroup } from '../src/client/mapRenderer';

afterEach(() => vi.unstubAllGlobals());

it('finishes unsourced bridges, stone stairs, gallery timber and glass independently of collision', async () => {
  vi.stubGlobal('document',{ createElement: () => ({ getContext: () => null }) });
  const map = createEmptyMap();
  const items = ['跨水桥','跨水桥桥台 1','mandala-farm-stone-cobblestone','mandala-alchemy-gallery-timber','glass','标记'];
  map.objects = items.map((name,i)=>{
    const o=createMapObject(name);
    o.transform.position = [i*4, 1, 0];
    o.transform.size = i < 2 ? [2.5, .3, 4] : [1,1,1];
    if (i>=2 && i<5) o.foundation=normalizeMapFoundation({
      shape:'rounded-rectangle',width:3,depth:4,material:name,support:'deck',posts:'none',
      top:i===2?'steps':'level',stepCount:4
    });
    return o;
  });
  const rendered=await buildEditableMapGroup(map);
  const found = map.objects.map(o => rendered.pickables.find(mesh => mesh.userData.mapObjectId===o.id) as THREE.Mesh);
  expect(found.map(mesh=>mesh.material instanceof THREE.Material && mesh.material.userData.structureFinish))
    .toEqual(['timber','stone','stone','timber','glass',undefined]);
  for(const mesh of found.slice(0,5)){
    const uv = mesh.geometry.getAttribute('uv');
    expect(Array.from(uv.array).every(Number.isFinite)).toBe(true);
    expect(mesh.geometry.getAttribute('color').count).toBe(uv.count);
  }
  expect((found[4].material as THREE.MeshStandardMaterial).roughness).toBeLessThan(.3);
  rendered.dispose();
});
