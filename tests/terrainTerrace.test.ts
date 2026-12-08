import { describe, expect, it } from 'vitest';
import { createEmptyMap, normalizeMap, sampleTerrainHeight } from '../src/shared/map';
import { buildTerraceMesh, terraceLevelHeight } from '../src/shared/terrainTerrace';

function terraceMap(height: (x: number, z: number) => number) {
  const map = createEmptyMap('terrace', 'terrace-test', [24, 20, 24]);
  const { resolutionX, resolutionZ } = map.terrain;
  map.terrain.heights = Array.from({ length: resolutionX * resolutionZ }, (_, index) => (
    height(index % resolutionX / (resolutionX - 1) * 24 - 12, Math.floor(index / resolutionX) / (resolutionZ - 1) * 24 - 12)
  ));
  map.terrain.style = 'terrace';
  return map;
}

describe('terrace terrain', () => {
  it('reads a diagonal hill as flat levels split by vertical, 0°/45° walls', () => {
    const map = terraceMap((x, z) => Math.max(0, 6 - Math.hypot(x, z) * 0.6));
    const mesh = buildTerraceMesh(map);
    const levels = new Set<number>();
    for (let index = 1; index < mesh.tops.length; index += 3) levels.add(mesh.tops[index]);
    for (const y of levels) expect(Number.isInteger(y - 0.5)).toBe(true);
    expect(levels.size).toBeGreaterThan(3);
    for (let index = 0; index < mesh.walls.length; index += 18) {
      const quad = mesh.walls.slice(index, index + 18);
      // Each wall's first two vertices share x/z (vertical edge); its run is axis-aligned or diagonal.
      expect(quad[0]).toBeCloseTo(quad[3]);
      expect(quad[2]).toBeCloseTo(quad[5]);
      const dx = Math.abs(quad[6] - quad[0]);
      const dz = Math.abs(quad[8] - quad[2]);
      expect(dx < 1e-6 || dz < 1e-6 || Math.abs(dx - dz) < 1e-6).toBe(true);
    }
    // A plateau top is perfectly flat, not interpolated.
    expect(sampleTerrainHeight(map, 0.3, 0.2)).toBe(sampleTerrainHeight(map, -0.4, 0.1));
    expect(sampleTerrainHeight(map, 0, 0)).toBe(terraceLevelHeight(5));
    expect(sampleTerrainHeight(map, 11, 11)).toBe(terraceLevelHeight(0));
  });

  it('drops single-vertex spikes and keeps the flag through normalisation', () => {
    const map = terraceMap(() => 0.2);
    map.terrain.heights[Math.floor(map.terrain.heights.length / 2)] = 3.4;
    expect(buildTerraceMesh(map).walls).toHaveLength(0);
    const loaded = normalizeMap(JSON.parse(JSON.stringify(map)));
    expect(loaded.terrain.style).toBe('terrace');
    expect(sampleTerrainHeight(loaded, 0, 0)).toBe(0.5);
  });

  it('leaves legacy maps smooth', () => {
    const map = terraceMap((x) => x * 0.1);
    delete map.terrain.style;
    expect(sampleTerrainHeight(map, 0.25, 0)).toBeCloseTo(0.025, 2);
  });
});
