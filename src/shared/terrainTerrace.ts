import type { MapTerrain } from './map';

/**
 * Voxel terrace terrain: raw heights stay smooth in data (brushes and generators keep working), but every
 * consumer reads them as discrete flat levels split by vertical walls. Outlines follow midpoint marching
 * squares, so edges are straight or 45° chamfers, never the sawtooth of a quantised heightfield.
 */
export const TERRACE_STEP = 1;

interface TerraceField {
  terrain: MapTerrain;
  box: { size: [number, number, number] };
}

export function isTerraceTerrain(map: TerraceField): boolean {
  return map.terrain.style === 'terrace';
}

/** Levels sit half a step off sea level so ground never coincides with a y=0 water plane. */
export function terraceLevelHeight(level: number): number {
  return (level + 0.5) * TERRACE_STEP;
}

function rawLevel(terrain: MapTerrain, x: number, z: number): number {
  return Math.floor((terrain.heights[z * terrain.resolutionX + x] ?? 0) / TERRACE_STEP);
}

/** A vertex whose four neighbours agree on another level is noise, not a platform; it joins them. */
export function terraceVertexLevel(terrain: MapTerrain, x: number, z: number): number {
  const own = rawLevel(terrain, x, z);
  let shared: number | undefined;
  for (const [nx, nz] of [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]]) {
    if (nx < 0 || nz < 0 || nx >= terrain.resolutionX || nz >= terrain.resolutionZ) continue;
    const level = rawLevel(terrain, nx, nz);
    if (shared === undefined) shared = level;
    else if (shared !== level) return own;
  }
  return shared ?? own;
}

function median(a: number, b: number, c: number): number {
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/** Cell corners in order (0,0),(1,0),(1,1),(0,1); inner[i] is the central-diamond quarter next to corner i. */
function cellLevels(terrain: MapTerrain, x: number, z: number): { corner: number[]; inner: number[] } {
  const corner = [
    terraceVertexLevel(terrain, x, z),
    terraceVertexLevel(terrain, x + 1, z),
    terraceVertexLevel(terrain, x + 1, z + 1),
    terraceVertexLevel(terrain, x, z + 1)
  ];
  const inner = corner.map((level, i) => median(level, corner[(i + 3) % 4], corner[(i + 1) % 4]));
  return { corner, inner };
}

export function sampleTerraceHeight(map: TerraceField, x: number, z: number): number {
  const terrain = map.terrain;
  const [width, , depth] = map.box.size;
  const gx = Math.min(Math.max((x + width / 2) / width, 0), 1) * (terrain.resolutionX - 1);
  const gz = Math.min(Math.max((z + depth / 2) / depth, 0), 1) * (terrain.resolutionZ - 1);
  const ix = Math.min(terrain.resolutionX - 2, Math.floor(gx));
  const iz = Math.min(terrain.resolutionZ - 2, Math.floor(gz));
  const u = gx - ix;
  const v = gz - iz;
  const { corner, inner } = cellLevels(terrain, ix, iz);
  if (u + v < 0.5) return terraceLevelHeight(corner[0]);
  if (1 - u + v < 0.5) return terraceLevelHeight(corner[1]);
  if (2 - u - v < 0.5) return terraceLevelHeight(corner[2]);
  if (u + 1 - v < 0.5) return terraceLevelHeight(corner[3]);
  return terraceLevelHeight(inner[u < 0.5 ? (v < 0.5 ? 0 : 3) : (v < 0.5 ? 1 : 2)]);
}

export interface TerraceMesh {
  /** Flat top triangles, upward wound, as xyz triples. */
  tops: number[];
  /** Vertical wall triangles, wound to face the lower side. */
  walls: number[];
  /** Height of the terrace top each wall vertex belongs to (one entry per wall vertex). */
  wallTops: number[];
}

type P2 = readonly [number, number];

export function buildTerraceMesh(map: TerraceField, includeCell?: (x: number, z: number) => boolean): TerraceMesh {
  const terrain = map.terrain;
  const [width, , depth] = map.box.size;
  const stepX = width / Math.max(1, terrain.resolutionX - 1);
  const stepZ = depth / Math.max(1, terrain.resolutionZ - 1);
  const mesh: TerraceMesh = { tops: [], walls: [], wallTops: [] };
  const top = (a: P2, b: P2, c: P2, level: number): void => {
    const y = terraceLevelHeight(level);
    // Upward normal in a right-handed Y-up frame needs (c-a)x(b-a) to point +y.
    const flip = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
    const [p, q] = flip ? [c, b] : [b, c];
    mesh.tops.push(a[0], y, a[1], p[0], y, p[1], q[0], y, q[1]);
  };
  const wall = (a: P2, b: P2, levelA: number, levelB: number, sideA: P2, sideB: P2): void => {
    if (levelA === levelB) return;
    const high = terraceLevelHeight(Math.max(levelA, levelB));
    const low = terraceLevelHeight(Math.min(levelA, levelB));
    const lowSide = levelA < levelB ? sideA : sideB;
    // Face the lower terrace: the quad normal (-dz, dx) must point toward lowSide.
    const nx = -(b[1] - a[1]);
    const nz = b[0] - a[0];
    const [s, e] = nx * (lowSide[0] - a[0]) + nz * (lowSide[1] - a[1]) > 0 ? [a, b] : [b, a];
    mesh.walls.push(s[0], high, s[1], s[0], low, s[1], e[0], low, e[1], s[0], high, s[1], e[0], low, e[1], e[0], high, e[1]);
    mesh.wallTops.push(high, high, high, high, high, high);
  };
  for (let z = 0; z < terrain.resolutionZ - 1; z += 1) {
    for (let x = 0; x < terrain.resolutionX - 1; x += 1) {
      const px = -width / 2 + x * stepX;
      const pz = -depth / 2 + z * stepZ;
      if (includeCell && !includeCell(px + stepX / 2, pz + stepZ / 2)) continue;
      const { corner, inner } = cellLevels(terrain, x, z);
      const p: P2[] = [[px, pz], [px + stepX, pz], [px + stepX, pz + stepZ], [px, pz + stepZ]];
      if (corner.every((level) => level === corner[0])) {
        top(p[0], p[1], p[2], corner[0]);
        top(p[0], p[2], p[3], corner[0]);
        continue;
      }
      const mid = (i: number): P2 => [(p[i][0] + p[(i + 1) % 4][0]) / 2, (p[i][1] + p[(i + 1) % 4][1]) / 2];
      const m = [mid(0), mid(1), mid(2), mid(3)];
      const c: P2 = [px + stepX / 2, pz + stepZ / 2];
      const centroid = (a: P2, b: P2, d: P2): P2 => [(a[0] + b[0] + d[0]) / 3, (a[1] + b[1] + d[1]) / 3];
      for (let i = 0; i < 4; i += 1) {
        const before = m[(i + 3) % 4];
        const after = m[i];
        top(p[i], after, before, corner[i]);
        top(c, before, after, inner[i]);
        wall(before, after, corner[i], inner[i], centroid(p[i], after, before), centroid(c, before, after));
        const next = (i + 1) % 4;
        wall(c, after, inner[i], inner[next], centroid(c, before, after), centroid(c, after, m[next]));
      }
    }
  }
  return mesh;
}
