import * as THREE from 'three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildEditableMapGroup } from '../src/client/mapRenderer';
import { createEmptyMap, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';

beforeEach(() => { vi.stubGlobal('document', {
  createElement: () => ({ width: 0, height: 0, getContext: () => null })
}); });
afterEach(() => { vi.unstubAllGlobals(); });

function field(height: (x: number, z: number) => number) {
  const map = createEmptyMap('paving', 'stone', [24,16,24]);
  map.seed = 19;
  map.terrain = { resolutionX: 25, resolutionZ: 25,
    heights: Array.from({length: 625}, (_, i) => height(i % 25 - 12, Math.floor(i / 25) - 12)) };
  return map;
}

for (const [label, gx, gz, dx, dz] of [
  ['a diagonal route on level ground', 0, 0, -5, -9],
  ['a cross slope', .21, -.14, 3, -8],
  ['a descending bend', -.3, .06, 8, 6]
] as const) {
  it('beds the full beveled footprint on ' + label, async () => {
    const map = applyMapOperations(field((x,z) => 5 + gx*x + gz*z), [{
      type: 'terrain.surface', surface: 'paving', material: 'garden-stone', intensity: 1,
      region: {kind: 'path', points: [[-dx,-dz],[dx,dz]], width: 2.45}, zoneId: 'route'
    }]);
    const rendered = await buildEditableMapGroup(map, {terrainTextureSize: 32});
    try {
      const slabs = rendered.modelsRoot.getObjectByName('road-bodies:garden-stone') as THREE.InstancedMesh;
      expect(slabs.count).toBe(Math.floor(2 * Math.hypot(dx,dz)));
      const normal = new THREE.Vector3(-gx,1,-gz).normalize();
      const positions = slabs.geometry.getAttribute('position');
      const vertices = Array.from({length: positions.count}, (_, i) => new THREE.Vector3().fromBufferAttribute(positions,i));
      const bottom = Math.min(...vertices.map(p=>p.z)), top = Math.max(...vertices.map(p=>p.z));
      const matrix = new THREE.Matrix4();
      for (let i=0; i<slabs.count; i++) {
        slabs.getMatrixAt(i,matrix);
        expect(new THREE.Vector3(0,0,1).transformDirection(matrix).dot(normal)).toBeGreaterThan(.999);
        const along = new THREE.Vector3(1,0,0).transformDirection(matrix).setY(0).normalize();
        expect(along.dot(new THREE.Vector3(dx,0,dz).normalize())).toBeGreaterThan(.97);
        const gap = (v: THREE.Vector3) => {
          const p=v.clone().applyMatrix4(matrix);
          return p.y - sampleTerrainHeight(map,p.x,p.z);
        };
        const base = vertices.filter(p=>p.z===bottom).map(gap);
        const face = vertices.filter(p=>p.z===top).map(gap);
        expect(Math.max(...base)).toBeLessThanOrEqual(.001);
        expect(Math.min(...base)).toBeGreaterThan(-.03);
        expect(Math.min(...face)).toBeGreaterThan(.001);
        expect(Math.max(...face)).toBeLessThan(.12);
      }
    } finally { rendered.dispose(); }
  });
}

it('does not balance a slab over a terrace edge or alter the pebble batches', async () => {
  const base = field(x => x < 0 ? 0 : 2);
  base.terrain.style = 'terrace';
  const lane = (material: 'garden-stone'|'cobblestone'|'gravel', z: number) => ({
    type: 'terrain.surface' as const, surface: material === 'gravel' ? 'soil' as const : 'paving' as const, material, intensity: 1,
    region: {kind: 'path' as const, points: [[-8,z],[8,z]] as [number,number][], width: 2}, zoneId: material
  });
  const stones = [lane('cobblestone',5), lane('gravel',-5)];
  const path = applyMapOperations(base, [lane('garden-stone',0), ...stones]);
  const control = await buildEditableMapGroup(applyMapOperations(base, stones), {terrainTextureSize:32});
  const rendered = await buildEditableMapGroup(path, {terrainTextureSize:32});
  try {
    const batch = (r: typeof rendered, id:string) => r.modelsRoot.getObjectByName('road-bodies:'+id) as THREE.InstancedMesh;
    for (const id of ['cobblestone','gravel']) {
      expect(batch(rendered,id).instanceMatrix.array).toEqual(batch(control,id).instanceMatrix.array);
    }
    const slabs = batch(rendered, 'garden-stone'), vertices = slabs.geometry.getAttribute('position');
    expect(slabs.count).toBeGreaterThan(10);
    expect(slabs.count).toBeLessThan(16);
    const m = new THREE.Matrix4();
    for (let i=0; i<slabs.count; i++) {
      slabs.getMatrixAt(i,m);
      for (let j=0; j<vertices.count; j++) {
        const v = new THREE.Vector3().fromBufferAttribute(vertices,j).applyMatrix4(m);
        expect(Math.abs(v.y - sampleTerrainHeight(path,v.x,v.z))).toBeLessThan(.12);
      }
    }
  } finally { rendered.dispose(); control.dispose(); }
});
