import { expect, it } from 'vitest';
import { createEmptyMap, normalizeMap, resolvePlayerPositionForMap, sampleTerrainHeight } from '../src/shared/map';
import { measureManduckGameplay } from '../src/shared/manduckGameplay';
import { applyMapOperations } from '../src/shared/mapOperations';
import { isPerimeterId } from '../src/shared/manduckPerimeter';

const style = { assetId: 'asset-wall', height: 2.4, modelSize: [12,4,1] as [number,number,number] };
const set = { type: 'perimeter.set', style } as const;

it('tiles the real farm boundary, keeps the middle free and replaces all repeats together', () => {
  const map = createEmptyMap('farm','farm',[60,16,60]);
  const ring = applyMapOperations(map, [set]);
  expect(ring.objects).toHaveLength(40);
  expect(ring.objects.every(o => isPerimeterId(o.id) && o.locked && o.visible)).toBe(true);
  expect(ring.objects.every(o => Math.max(Math.abs(o.transform.position[0]), Math.abs(o.transform.position[2])) === 30)).toBe(true);
  expect(ring.objects[0].transform.size[0]).toBeCloseTo(6);
  const id = ring.objects[0].id;
  expect(() => applyMapOperations(ring,[{type:'object.remove',objectId:id}])).toThrow(/perimeter/);
  expect(() => applyMapOperations(ring,[{type:'object.update',objectId:id,patch:{locked:false}}])).toThrow(/perimeter/);
  const changed = applyMapOperations(ring,[{type:'perimeter.set',style:{...style,assetId:'wood',height:1.3}}]);
  expect(changed.objects).toHaveLength(40);
  expect(changed.objects.every(o=>o.assetId==='wood' && o.transform.size[1]===1.3)).toBe(true);
  expect(normalizeMap({...changed,objects:[]}).objects).toEqual(changed.objects);
  expect(measureManduckGameplay(changed)?.visibleModels).toBe(0);
  for (const sign of [-1, 1]) {
    const [x,,z] = resolvePlayerPositionForMap([sign*35,8,sign*35],changed);
    expect(Math.max(Math.abs(x),Math.abs(z))).toBeLessThan(30);
  }
  expect(() => applyMapOperations(createEmptyMap('room','room',[26,5,18],'voxel','indoor'),[set])).toThrow(/perimeter/);
});

it('reflows after resizing and follows uneven edges without gaps at the base', () => {
  const map = applyMapOperations(createEmptyMap('farm','farm',[60,16,60]),[set]);
  const resized = applyMapOperations(map,[{type:'map.update',size:[37,16,23]}]);
  resized.terrain.heights = resized.terrain.heights.map((_,i)=>i%resized.terrain.resolutionX*0.03);
  const next = normalizeMap(resized);
  expect(next.objects).toHaveLength(22);
  for(const o of next.objects) {
    const [x,y,z]=o.transform.position;
    expect(y).toBeLessThanOrEqual(sampleTerrainHeight(next,x,z)+1e-6);
    expect(y+o.transform.size[1]).toBeGreaterThanOrEqual(sampleTerrainHeight(next,x,z)+2.4-1e-6);
  }
});
