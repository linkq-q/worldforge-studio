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

/** Areas (m²) of 4-connected same-height patches clear of the map edge (which may cut any patch short), sampled every 0.25 m. */
function levelRegionAreas(map: ReturnType<typeof terraceMap>): number[] {
  const [w, , d] = map.box.size;
  const s = 0.25;
  const nx = Math.floor(w / s);
  const nz = Math.floor(d / s);
  const h = Array.from({ length: nx * nz }, (_, i) => sampleTerrainHeight(map, -w / 2 + (i % nx + 0.5) * s, -d / 2 + (Math.floor(i / nx) + 0.5) * s));
  const seen = new Uint8Array(nx * nz);
  const areas: number[] = [];
  for (let i = 0; i < h.length; i += 1) {
    if (seen[i]) continue;
    seen[i] = 1;
    const stack = [i];
    let count = 0;
    let edge = false;
    while (stack.length) {
      const j = stack.pop()!;
      count += 1;
      const x = j % nx;
      if (x === 0 || x === nx - 1 || j < nx || j >= h.length - nx) edge = true;
      for (const k of [x > 0 ? j - 1 : -1, x < nx - 1 ? j + 1 : -1, j - nx, j + nx]) {
        if (k >= 0 && k < h.length && !seen[k] && h[k] === h[j]) { seen[k] = 1; stack.push(k); }
      }
    }
    if (!edge) areas.push(count * s * s);
  }
  return areas;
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

  it('merges steep slopes into wide ledges and keeps saddles whole', () => {
    // ~1.6 m per grid step with cross noise: plain 1 m levels leave interleaved sub-cell shards.
    const map = terraceMap((x, z) => 20 + x * 1.1 + Math.sin(z * 1.3 + x * 0.4) * 1.2);
    expect(Math.min(...levelRegionAreas(map))).toBeGreaterThanOrEqual(1);
    // Saddle: two high corners on one diagonal; the centre joins them instead of a pinwheel.
    const saddle = terraceMap(() => 0.2);
    const { resolutionX } = saddle.terrain;
    const cx = Math.floor(resolutionX / 2);
    for (const [x, z] of [[cx, cx], [cx + 1, cx + 1], [cx - 1, cx], [cx + 2, cx + 1], [cx, cx - 1], [cx + 1, cx + 2]]) saddle.terrain.heights[z * resolutionX + x] = 1.2;
    const cell = saddle.box.size[0] / (resolutionX - 1);
    const centre = -saddle.box.size[0] / 2 + (cx + 0.5) * cell;
    expect(sampleTerrainHeight(saddle, centre, centre)).toBe(terraceLevelHeight(1));
  });

  it('leaves legacy maps smooth', () => {
    const map = terraceMap((x) => x * 0.1);
    delete map.terrain.style;
    expect(sampleTerrainHeight(map, 0.25, 0)).toBeCloseTo(0.025, 2);
  });
});
