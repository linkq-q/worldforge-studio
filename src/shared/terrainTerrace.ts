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

function rawHeight(terrain: MapTerrain, x: number, z: number): number {
  const cx = Math.min(terrain.resolutionX - 1, Math.max(0, x));
  const cz = Math.min(terrain.resolutionZ - 1, Math.max(0, z));
  return terrain.heights[cz * terrain.resolutionX + cx] ?? 0;
}

const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

/**
 * Levels merged per step on steep ground. Once the slope climbs a level per grid step, 1 m ledges get narrower
 * than half a cell and their 45° outlines interleave into sawtooth shards; merging 2, 4 or 8 levels turns them into
 * cliffs with ledges at least one cell wide. Measured over the 3×3 neighbourhood so a cliff band shares one factor.
 */
function steepFactor(terrain: MapTerrain, x: number, z: number): number {
  const { heights, resolutionX, resolutionZ } = terrain;
  let min = Infinity;
  let max = -Infinity;
  for (let pz = Math.max(0, z - 1); pz <= Math.min(resolutionZ - 1, z + 1); pz += 1) {
    for (let px = Math.max(0, x - 1); px <= Math.min(resolutionX - 1, x + 1); px += 1) {
      const h = heights[pz * resolutionX + px] ?? 0;
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }
  // The 3×3 range spans two grid steps.
  const levelsPerStep = (max - min) / 2 / TERRACE_STEP;
  return levelsPerStep <= 1 ? 1 : levelsPerStep <= 2 ? 2 : levelsPerStep <= 4 ? 4 : 8;
}

function coarseLevel(terrain: MapTerrain, x: number, z: number): number {
  const factor = steepFactor(terrain, x, z);
  return Math.floor(Math.floor(rawHeight(terrain, x, z) / TERRACE_STEP) / factor) * factor;
}

/** Same-level patches up to this many vertices are noise (spikes, pits, slivers) and join their surroundings. */
const MIN_REGION_VERTICES = 2;

/** Final level of a grid vertex: steep merging, then tiny patches absorbed by the level that borders them most. */
export function terraceVertexLevel(terrain: MapTerrain, x: number, z: number): number {
  const inside = (px: number, pz: number) => px >= 0 && pz >= 0 && px < terrain.resolutionX && pz < terrain.resolutionZ;
  const own = coarseLevel(terrain, x, z);
  // Fast path (almost every vertex): two same-level neighbours already make the patch bigger than noise.
  let same = 0;
  if (x > 0 && coarseLevel(terrain, x - 1, z) === own) same += 1;
  if (x < terrain.resolutionX - 1 && coarseLevel(terrain, x + 1, z) === own) same += 1;
  if (same < MIN_REGION_VERTICES && z > 0 && coarseLevel(terrain, x, z - 1) === own) same += 1;
  if (same < MIN_REGION_VERTICES && z < terrain.resolutionZ - 1 && coarseLevel(terrain, x, z + 1) === own) same += 1;
  if (same >= MIN_REGION_VERTICES) return own;
  const region = new Set([z * terrain.resolutionX + x]);
  const queue: Array<[number, number]> = [[x, z]];
  const contacts = new Map<number, number>();
  while (queue.length) {
    const [px, pz] = queue.pop()!;
    for (const [dx, dz] of NEIGHBOURS) {
      const nx = px + dx;
      const nz = pz + dz;
      if (!inside(nx, nz)) continue;
      const key = nz * terrain.resolutionX + nx;
      if (region.has(key)) continue;
      const level = coarseLevel(terrain, nx, nz);
      if (level !== own) {
        contacts.set(level, (contacts.get(level) ?? 0) + 1);
        continue;
      }
      region.add(key);
      if (region.size > MIN_REGION_VERTICES) return own;
      queue.push([nx, nz]);
    }
  }
  let best = own;
  let bestCount = 0;
  for (const [level, count] of contacts) {
    const closer = Math.abs(level - own) < Math.abs(best - own) || (Math.abs(level - own) === Math.abs(best - own) && level < best);
    if (count > bestCount || (count === bestCount && closer)) {
      best = level;
      bestCount = count;
    }
  }
  return best;
}

function median(a: number, b: number, c: number): number {
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
}

/** Cell corners in order (0,0),(1,0),(1,1),(0,1); inner[i] is the central-diamond quarter next to corner i. */
function cellLevels(level: (x: number, z: number) => number, x: number, z: number): { corner: number[]; inner: number[] } {
  const corner = [level(x, z), level(x + 1, z), level(x + 1, z + 1), level(x, z + 1)];
  const inner = corner.map((level, i) => median(level, corner[(i + 3) % 4], corner[(i + 1) % 4]));
  // Saddle: alternating quarters would leave a pinwheel of shards; the high diagonal takes the whole centre.
  if (inner[0] === inner[2] && inner[1] === inner[3] && inner[0] !== inner[1]) inner.fill(Math.max(inner[0], inner[1]));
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
  const { corner, inner } = cellLevels((vx, vz) => terraceVertexLevel(terrain, vx, vz), ix, iz);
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
  const grid = new Int32Array(terrain.resolutionX * terrain.resolutionZ);
  for (let z = 0; z < terrain.resolutionZ; z += 1) {
    for (let x = 0; x < terrain.resolutionX; x += 1) grid[z * terrain.resolutionX + x] = terraceVertexLevel(terrain, x, z);
  }
  const gridLevel = (x: number, z: number) => grid[z * terrain.resolutionX + x];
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
      const { corner, inner } = cellLevels(gridLevel, x, z);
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
