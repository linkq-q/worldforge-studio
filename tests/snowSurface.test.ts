import { describe, expect, it } from 'vitest';
import { createEmptyMap, normalizeMap, sampleTerrainHeight } from '../src/shared/map';
import { applyMapOperations } from '../src/shared/mapOperations';
import { executeMapCodePlan } from '../src/server/mapCodePlanner';
import { terrainSemanticSurfaceWeight, terrainVertexColor } from '../src/client/terrainAppearance';
import * as THREE from 'three';
import { buildTerrainSnowLayer, SNOW_LAYER_THICKNESS, createTerrainSnowTexture } from '../src/client/terrainSnow';
import { grassSurfaceCoverage } from '../src/client/mapGrassRenderer';

describe('snow terrain surfaces', () => {
  it('paints and persists snow regions and ski routes without creating geometry or changing relief', () => {
    const terrain = applyMapOperations(createEmptyMap('snow surface'), [
      { type: 'terrain.generate', preset: 'hills', seed: 42, amplitude: 5 }
    ]);
    const plan = executeMapCodePlan(`function plan(api) {
      api.surface({id:'snowfield',surface:'snow',region:{kind:'polygon',points:[[-20,-20],[-2,-20],[-2,20],[-20,20]]}});
      api.surface({id:'patch',surface:'snow',region:{kind:'circle',center:[10,-12],radius:4}});
      api.route({id:'piste',points:[[5,10],[18,10]],width:4,surface:'snow'});
    }`, terrain, [], { scope: 'scene', promptMode: 'main', spatialPolicy: 'diagnose' });
    const map = normalizeMap(JSON.parse(JSON.stringify(applyMapOperations(terrain, plan.operations))));
    expect(map.terrain.heights).toEqual(terrain.terrain.heights);
    expect(map.objects).toHaveLength(0);
    expect(map.assets ?? []).toHaveLength(0);
    expect(map.guides).toHaveLength(1);
    expect(map.visualSemantics.zones.filter(zone => zone.tags.includes('snow'))).toHaveLength(3);
    for (const [x,z] of [[-10,0],[10,-12],[10,10]]) {
      expect(terrainSemanticSurfaceWeight(map, x, z, ['snow'])).toBeGreaterThan(0.99);
      expect(terrainVertexColor(map, x, sampleTerrainHeight(map,x,z), z).every(value => value > 0.8)).toBe(true);
      expect(grassSurfaceCoverage(map, x, z)).toBe(0);
    }
    expect(terrainSemanticSurfaceWeight(map, 20, -12, ['snow'])).toBe(0);
    expect(grassSurfaceCoverage(map, 20, -12)).toBe(1);
  });

  it('keeps soil paths legible over a snowfield and fades partial snow coverage', () => {
    const base = createEmptyMap();
    const snow = applyMapOperations(base, [{type:'terrain.surface',surface:'snow',
      region:{kind:'circle',x:0,z:0,radius:20},zoneId:'snowfield'}]);
    const road = applyMapOperations(snow, [{type:'terrain.surface',surface:'soil',material:'compacted-earth',
      region:{kind:'path',points:[[-15,0],[15,0]],width:3},zoneId:'road'}]);
    expect(terrainVertexColor(road,0,0,0)[2]).toBeLessThan(terrainVertexColor(snow,0,0,0)[2] * 0.5);
    expect(terrainVertexColor(road,0,0,8)).toEqual(terrainVertexColor(snow,0,0,8));
    const partial = applyMapOperations(base, [{type:'terrain.surface',surface:'snow',
      region:{kind:'circle',x:0,z:0,radius:20},intensity:0.5,zoneId:'partial'}]);
    expect(terrainVertexColor(partial,0,0,0)[2]).toBeLessThan(terrainVertexColor(snow,0,0,0)[2]);
    expect(grassSurfaceCoverage(partial,0,0)).toBeCloseTo(0.5);
  });
});


describe('snow material coverage and relief', () => {
  it('joins touching snow polygons up to the map edge without whitening open paving or bare ground', () => {
    const map = applyMapOperations(createEmptyMap('snow strips', 'strips', [32, 10, 32]), [
      { type:'terrain.surface', surface:'snow', zoneId:'north',
        region:{ kind:'polygon', points:[[-16,-16],[16,-16],[16,0],[-16,0]] } },
      { type:'terrain.surface', surface:'snow', zoneId:'south',
        region:{ kind:'polygon', points:[[-16,0],[16,0],[16,12],[-16,12]] } },
      { type:'terrain.surface', surface:'paving', zoneId:'yard',
        region:{ kind:'circle', x:5, z:-4, radius:2 } }
    ]);
    const mask = createTerrainSnowTexture(map);
    try {
      const size = mask.image.width;
      const data = mask.image.data as Uint8Array;
      const at = (x: number, z: number) => data[(z * size + x) * 4];
      expect(at(0, 0)).toBe(255);
      expect(at(size - 1, size / 2 - 1)).toBe(255);
      expect(at(size / 2, size / 2)).toBe(255);
      expect(at(336, 192)).toBe(0);
      expect(at(size / 2, size - 1)).toBe(0);
    } finally { mask.dispose(); }
  });

  it('resolves narrow snow paths independently of terrain grid vertices and keeps road openings', () => {
    const map = applyMapOperations(createEmptyMap('snow mask', 'snow-mask', [32, 12, 32]), [
      { type: 'terrain.surface', surface: 'snow', zoneId: 'piste',
        region: { kind: 'path', points: [[-12, -4], [12, 4]], width: 1 } },
      { type: 'terrain.surface', surface: 'soil', zoneId: 'crossing',
        region: { kind: 'path', points: [[0, -12], [0, 12]], width: 2 } }
    ]);
    const texture = createTerrainSnowTexture(map);
    try {
      const width = texture.image.width;
      const data = texture.image.data as Uint8Array;
      const coverage = (x: number, z: number) => data[(Math.floor((z / 32 + 0.5) * width) * width
        + Math.floor((x / 32 + 0.5) * width)) * 4];
      expect(coverage(6, 2)).toBe(255);
      expect(coverage(6, 3)).toBe(0);
      expect(coverage(0, 0)).toBe(0);
      expect(coverage(6, 2.4)).toBeGreaterThan(0);
      expect(coverage(6, 2.4)).toBeLessThan(255);
      const again = createTerrainSnowTexture(map);
      const replay = again.image.data as Uint8Array;
      expect(replay.length).toBe(data.length);
      expect(replay.every((value, i) => value === data[i])).toBe(true);
      again.dispose();
      const relief = Array.from(data).filter((_, index) => index % 4 === 1);
      expect(Math.max(...relief.slice(0, 65536)) - Math.min(...relief.slice(0, 65536))).toBeGreaterThan(60);
    } finally { texture.dispose(); }
  });

  it('uses an empty mask for snow-free maps without modifying map data', () => {
    const map = createEmptyMap();
    const before = JSON.stringify(map);
    const texture = createTerrainSnowTexture(map);
    expect(texture.image.width).toBe(1);
    expect((texture.image.data as Uint8Array)[0]).toBe(0);
    expect(JSON.stringify(map)).toBe(before);
    texture.dispose();
  });
});


describe('thin snow layer geometry', () => {
  it('keeps terrace tops separate and leaves most of a 10 cm prop visible at ground level', () => {
    const map = applyMapOperations(createEmptyMap('snow ledge', 'ledge', [24, 10, 24]), [
      { type:'terrain.surface', surface:'snow', zoneId:'base',
        region:{ kind:'polygon', points:[[-12,-12],[12,-12],[12,12],[-12,12]] } }
    ]);
    map.terrain.style = 'terrace';
    const { resolutionX, heights } = map.terrain;
    for (let i = 0; i < heights.length; i++) heights[i] = i % resolutionX < resolutionX / 2 ? 0 : 1;
    const field = createTerrainSnowTexture(map);
    const material = new THREE.MeshStandardMaterial();
    const mesh = buildTerrainSnowLayer(map, field, material)!;
    try {
      const pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.index!;
      let largestJump = 0, area = 0;
      for (let i = 0; i < index.count; i += 3) {
        const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
        const cross = (pos.getX(b)-pos.getX(a)) * (pos.getZ(c)-pos.getZ(a))
          - (pos.getX(c)-pos.getX(a)) * (pos.getZ(b)-pos.getZ(a));
        if (Math.abs(cross) < 1e-8) continue;
        area += Math.abs(cross) / 2;
        largestJump = Math.max(largestJump, Math.abs(pos.getY(a)-pos.getY(b)), Math.abs(pos.getY(b)-pos.getY(c)));
      }
      expect(largestJump).toBe(0);
      expect(area).toBeCloseTo(24 * 24);
      mesh.geometry.computeBoundingBox();
      expect(mesh.geometry.boundingBox!.max.y).toBeGreaterThan(1.5);
      expect(mesh.geometry.boundingBox!.max.y).toBeLessThan(1.55);
    } finally { mesh.geometry.dispose(); mesh.material.dispose(); material.dispose(); field.dispose(); }
  });

  it('adds a continuous raised top and vertical edge while preserving terrain and road openings', () => {
    const base = createEmptyMap('thin snow', 'thin-snow', [16, 8, 16]);
    const map = applyMapOperations(base, [
      { type: 'terrain.surface', surface: 'snow', zoneId: 'snow',
        region: { kind: 'polygon', points: [[-6,-6],[6,-6],[6,6],[-6,6]] } },
      { type: 'terrain.surface', surface: 'soil', zoneId: 'path',
        region: { kind: 'path', points: [[0,-8],[0,8]], width: 2 } }
    ]);
    const field = createTerrainSnowTexture(map);
    const material = new THREE.MeshStandardMaterial();
    const mesh = buildTerrainSnowLayer(map, field, material)!;
    try {
      expect(mesh).not.toBeNull();
      const positions = mesh.geometry.getAttribute('position');
      const normals = mesh.geometry.getAttribute('normal');
      let top = 0, wall = 0;
      for (let i = 0; i < positions.count; i += 1) {
        expect(positions.getY(i)).toBeGreaterThanOrEqual(0);
        expect(positions.getY(i)).toBeLessThanOrEqual(SNOW_LAYER_THICKNESS);
        expect(Math.abs(positions.getX(i))).toBeGreaterThan(0.65);
        if (normals.getY(i) > 0.9) { top++; expect(positions.getY(i)).toBeCloseTo(SNOW_LAYER_THICKNESS); }
        if (Math.abs(normals.getY(i)) < 0.1) wall++;
      }
      expect(top).toBeGreaterThan(100);
      expect(wall).toBeGreaterThan(10);
      expect(map.terrain.heights).toEqual(base.terrain.heights);
      expect(map.objects).toHaveLength(0);
    } finally { mesh.geometry.dispose(); mesh.material.dispose(); material.dispose(); field.dispose(); }
  });
});
