import { roomContainsPoint } from './roomOutline';
import { getMapObjectAabbs, getMapPlayerMetrics, sampleTerrainHeight, type EditableMap, type MapObject } from './map';
import { isPointInsideWaterBody } from './mapWater';
import {
  foundationBoundary,
  foundationContainsLocalPoint,
  foundationWalkHeight,
  type MapFoundation
} from './mapFoundation';

/** Gap under a deck that a player simply steps over; anything between this and body height is a crawl trap. */
const STEP_TOLERANCE = 0.45;
/** Capsule play collision only climbs surfaces up to 30 degrees and has no ledge step-up. */
const WALKABLE_TAN = Math.tan(30 * Math.PI / 180);
/** Fraction of a deck's underside that may sit in the crawl band before the deck is reported. */
const CRAWL_FRACTION = 0.3;
/** Fraction of a deck's top that terrain may cover before the deck is reported as buried. */
const BURIED_FRACTION = 0.1;
/** Ignore small seams and single stair risers when checking the continuous walk surface. */
const RAMP_INTRUSION_METERS = 0.3;

export interface FoundationAccessReport {
  /** Decks and free-standing foundations with no walkable chain of cells back to the ground. */
  unreachable: string[];
  /** Decks whose underside is mostly too low to walk under but too high to step onto: a crawl trap. */
  lowClearance: string[];
  /** Decks with terrain poking through their walk surface. */
  buried: string[];
  /** Worst sampled terrain protrusion near each outdoor flight's axis, not a proof of blockage. */
  rampIntrusions: Array<{ id: string; x: number; z: number; meters: number }>;
  /** No clear standing spot on three sampled approaches to a new straight flight. */
  unsafeLandings: Array<{ id: string; end: 'low' | 'high'; x: number; z: number; reason: 'unsupported' | 'blocked' | 'narrow' }>;
  /** Share of each deck's footprint by what lies under it: standing room, crawl gap, or terrain above the top. */
  decks: Record<string, { walkUnder: number; crawl: number; buried: number }>;
  /** Walkable surfaces the walk stepped between, as id pairs; 'ground' is the terrain or room floor. */
  links: Array<[string, string]>;
}

interface Surface {
  id: string;
  object: MapObject;
  foundation: MapFoundation;
  bounds: [number, number, number, number];
}

interface Layer {
  y: number;
  /** Index into surfaces, or -1 for terrain. */
  surface: number;
}

/**
 * Grid walk over terrain and foundation tops, starting at the spawn point. Each cell keeps the layers
 * with a player's height of headroom; neighbouring layers connect when the rise is no steeper than the
 * 30 degree walk limit, so steep hillsides, ledges and ramps that end under a slab all block.
 * shortcut: model objects are not obstacles and jumping is not modelled; upgrade to a capsule walk if
 * buildings start hiding real dead ends.
 */
export function measureFoundationAccess(map: EditableMap): FoundationAccessReport {
  const surfaces: Surface[] = map.objects
    .filter((object) => object.visible && object.foundation)
    .map((object) => {
      const outline = foundationWorldBoundary(object);
      const xs = outline.map(([x]) => x);
      const zs = outline.map(([, z]) => z);
      return {
        id: object.id, object, foundation: object.foundation!,
        bounds: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as [number, number, number, number]
      };
    })
    .filter((surface) => Number.isFinite(surface.bounds[0]));
  const report: FoundationAccessReport = { unreachable: [], lowClearance: [], buried: [], rampIntrusions: [], unsafeLandings: [], decks: {}, links: [] };
  const links = new Set<string>();
  if (!surfaces.length) return report;
  const { height, radius } = getMapPlayerMetrics(map);
  if (map.sceneMode === 'outdoor') checkFlightLandings(map, surfaces, radius, height, report);
  const minX = -map.box.size[0] / 2;
  const minZ = -map.box.size[2] / 2;
  const maxX = map.box.size[0] / 2;
  const maxZ = map.box.size[2] / 2;
  const cell = Math.max(0.4, Math.max(maxX - minX, maxZ - minZ) / 240);
  const maxRise = cell * WALKABLE_TAN + 0.05;
  const cols = Math.ceil((maxX - minX) / cell);
  const rows = Math.ceil((maxZ - minZ) / cell);
  const cells: Layer[][] = new Array(cols * rows);
  // Indoors the floor ends at the (possibly irregular) wall outline.
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const underside = surfaces.map(() => ({ cells: 0, walkUnder: 0, crawl: 0, buried: 0 }));
  const intrusions: FoundationAccessReport['rampIntrusions'] = [];

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const x = minX + (col + 0.5) * cell;
      const z = minZ + (row + 0.5) * cell;
      if (room && !roomContainsPoint(room, x, z)) {
        cells[row * cols + col] = [];
        continue;
      }
      const terrainY = sampleTerrainHeight(map, x, z);
      const hits: Array<{ index: number; top: number; bottom: number; inside: boolean }> = [];
      surfaces.forEach((surface, index) => {
        const [x0, z0, x1, z1] = surface.bounds;
        if (x < x0 - radius || x > x1 + radius || z < z0 - radius || z > z1 + radius) return;
        const local = toLocal(surface.object, x, z);
        // Slabs within one capsule radius still hit the player's head; only exact cover gives a floor.
        if (!foundationContainsLocalPoint(surface.foundation, local[0], local[1], radius / localScale(surface))) return;
        const inside = foundationContainsLocalPoint(surface.foundation, local[0], local[1]);
        const top = worldWalkHeight(surface, x, z);
        const deck = surface.foundation.support === 'deck';
        hits.push({ index, top, bottom: deck ? top - surface.foundation.thickness : -Infinity, inside });
        // Solid flights hide the terrain layer in this graph but not in the collision world.
        // Reuse the bounded grid. Ignore bank cuts along the sides of a wide flight.
        if (inside && map.sceneMode === 'outdoor' && surface.foundation.top !== 'level') {
          const meters = terrainY - top;
          const tolerance = surface.foundation.walkSurface === 'continuous' ? radius * 0.25 : RAMP_INTRUSION_METERS;
          if (meters > (intrusions[index]?.meters ?? tolerance)) {
            const angle = surface.foundation.slopeDirection;
            const offset = Math.abs(local[0] * Math.cos(angle) - local[1] * Math.sin(angle));
            if (offset * localScale(surface) <= Math.max(radius, cell * Math.SQRT1_2)) {
              intrusions[index] = { id: surface.id, x, z, meters };
            }
          }
        }
        if (deck && inside) {
          const gap = top - surface.foundation.thickness - terrainY;
          const stats = underside[index];
          stats.cells += 1;
          if (gap >= height) stats.walkUnder += 1;
          else if (gap > STEP_TOLERANCE) stats.crawl += 1;
          if (terrainY > top + 0.05) stats.buried += 1;
        }
      });
      const candidates: Layer[] = hits.filter((hit) => hit.inside).map((hit) => ({ y: hit.top, surface: hit.index }));
      if (!hits.some((hit) => hit.inside && hit.bottom === -Infinity)) candidates.push({ y: terrainY, surface: -1 });
      // A layer is standable only when no other slab cuts into the player's body above it.
      cells[row * cols + col] = candidates.filter((layer) => !hits.some((hit) => (
        hit.index !== layer.surface && hit.top > layer.y + maxRise && hit.bottom < layer.y + height
      )));
    }
  }

  const visited = cells.map((layers) => layers.map(() => false));
  const queue: Array<[number, number]> = [];
  const spawns = map.spawnPoints.length ? map.spawnPoints : [[0, sampleTerrainHeight(map, 0, 0), 0] as const];
  for (const [x, y, z] of spawns) {
    const col = Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / cell)));
    const row = Math.min(rows - 1, Math.max(0, Math.floor((z - minZ) / cell)));
    const index = row * cols + col;
    let best = -1;
    cells[index].forEach((layer, layerIndex) => {
      if (best < 0 || Math.abs(layer.y - y) < Math.abs(cells[index][best].y - y)) best = layerIndex;
    });
    if (best >= 0 && !visited[index][best]) {
      visited[index][best] = true;
      queue.push([index, best]);
    }
  }
  const reached = new Set<number>();
  for (let head = 0; head < queue.length; head += 1) {
    const [index, layerIndex] = queue[head];
    const layer = cells[index][layerIndex];
    if (layer.surface >= 0) reached.add(layer.surface);
    const col = index % cols;
    const row = (index - col) / cols;
    for (const [nc, nr] of [[col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1]]) {
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const next = nr * cols + nc;
      cells[next].forEach((other, otherIndex) => {
        if (Math.abs(other.y - layer.y) > maxRise) return;
        if (other.surface !== layer.surface) links.add(Math.min(other.surface, layer.surface) + ',' + Math.max(other.surface, layer.surface));
        if (visited[next][otherIndex]) return;
        visited[next][otherIndex] = true;
        queue.push([next, otherIndex]);
      });
    }
  }

  for (const key of links) {
    const [a, b] = key.split(',').map(Number);
    report.links.push([a < 0 ? 'ground' : surfaces[a].id, surfaces[b].id]);
  }
  surfaces.forEach((surface, index) => {
    if (intrusions[index]) report.rampIntrusions.push(intrusions[index]);
    const stats = underside[index];
    if (surface.foundation.support === 'deck' && stats.cells > 0) {
      const share = (count: number) => Math.round(count / stats.cells * 100) / 100;
      report.decks[surface.id] = { walkUnder: share(stats.walkUnder), crawl: share(stats.crawl), buried: share(stats.buried) };
      if (stats.crawl / stats.cells >= CRAWL_FRACTION) report.lowClearance.push(surface.id);
      if (stats.buried / stats.cells >= BURIED_FRACTION) report.buried.push(surface.id);
    }
    // Building plinths (linked to the models they carry) are not meant to be walked onto; only report free surfaces.
    if (!reached.has(index) && (surface.foundation.support === 'deck' || surface.foundation.linkedObjectIds.length === 0)) {
      report.unreachable.push(surface.id);
    }
  });
  return report;
}

/** Local clearance check, independent of the coarser flood fill. Test the three lanes separately
 * so a post at one edge doesn't veto an otherwise open stair. No prop or terrain edits. */
function checkFlightLandings(
  map: EditableMap, surfaces: Surface[], radius: number, height: number, report: FoundationAccessReport
) {
  const flights = surfaces.filter(s => s.foundation.walkSurface === 'continuous' && s.foundation.top !== 'level'
    && s.foundation.shape === 'rounded-rectangle' && s.foundation.slopeDirection === 0);
  if (!flights.length) return;
  const props = new Set(map.objects.filter(o => !o.foundation && o.behavior?.locomotion !== 'air').map(o => o.id));
  const boxes = getMapObjectAabbs(map).filter(b => props.has(b.objectId));
  const tolerance = radius * 0.25;
  for (const {id, object, foundation} of flights) {
    const {rotation, scale, size} = object.transform;
    const sin = Math.sin(rotation[1]), cos = Math.cos(rotation[1]);
    const span = foundation.width * scale[0] * size[0] / 2 - radius;
    // Sample the same apron and side lanes as the game probe. Keep the whole capsule off the seam.
    const apron = Math.max(0.7, radius + 0.25);
    const lane = Math.max(0, span - 0.08) * 0.85;
    for (const sign of [-1, 1]) {
      const [edgeX, edgeZ] = toWorld(object, 0, sign * foundation.depth / 2);
      const y = object.transform.position[1] + foundationWalkHeight(foundation, 0, sign * foundation.depth / 2) * scale[1] * size[1];
      const x = edgeX + sign * sin * apron;
      const z = edgeZ + sign * cos * apron;
      let supported = false;
      const clear = span >= 0 && [0, -lane, lane].some(offset => {
        const cx = x + offset * cos, cz = z - offset * sin;
        if (Math.abs(cx) + radius > map.box.size[0] / 2 || Math.abs(cz) + radius > map.box.size[2] / 2) return false;
        if (map.waterBodies.some(w => y <= w.level + 0.02 && isPointInsideWaterBody(w, cx, cz, map))) return false;
        const ground = sampleTerrainHeight(map, cx, cz);
        let floor = Math.abs(ground - y) <= tolerance;
        let blocked = ground > y + tolerance;
        for (const surface of surfaces) {
          if (surface.id === id) continue;
          const [x0,z0,x1,z1] = surface.bounds;
          if (cx < x0-radius || cx > x1+radius || cz < z0-radius || cz > z1+radius) continue;
          const top = foundationSurfaceHeightAt(surface.object, cx, cz);
          if (top !== null && Math.abs(top - y) <= tolerance) floor = true;
          const [lx,lz] = toLocal(surface.object, cx, cz);
          if (!foundationContainsLocalPoint(surface.foundation, lx, lz, radius / localScale(surface))) continue;
          const level = top ?? worldWalkHeight(surface, cx, cz);
          const bottom = surface.foundation.support === 'deck' ? level - surface.foundation.thickness : -Infinity;
          if (level > y + tolerance && bottom < y + height) blocked = true;
        }
        if (!floor) return false;
        supported = true;
        return !blocked && !boxes.some(({min,max}) => max[1] > y + tolerance && min[1] < y + height
          && Math.max(0, min[0]-cx, cx-max[0])**2 + Math.max(0, min[2]-cz, cz-max[2])**2 < radius**2);
      });
      if (!clear) report.unsafeLandings.push({ id, end: sign < 0 ? 'low' : 'high', x, z,
        reason: span < 0 ? 'narrow' : supported ? 'blocked' : 'unsupported' });
    }
  }
}

/** Walkable top height of a foundation object at a world XZ point, or null when the point is off its footprint. */
export function foundationSurfaceHeightAt(object: MapObject, x: number, z: number): number | null {
  if (!object.foundation) return null;
  const [lx, lz] = toLocal(object, x, z);
  if (!foundationContainsLocalPoint(object.foundation, lx, lz)) return null;
  const { position, scale, size } = object.transform;
  return position[1] + foundationWalkHeight(object.foundation, lx, lz) * scale[1] * size[1];
}

/** World XZ outline of a foundation object. */
export function foundationWorldBoundary(object: MapObject): Array<[number, number]> {
  return object.foundation ? foundationBoundary(object.foundation).map(([x, z]) => toWorld(object, x, z)) : [];
}

// shortcut: uses the object's own transform and ignores parentId; foundations are emitted unparented today.
function toWorld(object: MapObject, x: number, z: number): [number, number] {
  const { position, rotation, scale, size } = object.transform;
  const sx = x * scale[0] * size[0];
  const sz = z * scale[2] * size[2];
  const cos = Math.cos(rotation[1]);
  const sin = Math.sin(rotation[1]);
  return [position[0] + sx * cos + sz * sin, position[2] - sx * sin + sz * cos];
}

function toLocal(object: MapObject, x: number, z: number): [number, number] {
  const { position, rotation, scale, size } = object.transform;
  const dx = x - position[0];
  const dz = z - position[2];
  const cos = Math.cos(rotation[1]);
  const sin = Math.sin(rotation[1]);
  return [
    (dx * cos - dz * sin) / Math.max(1e-6, scale[0] * size[0]),
    (dx * sin + dz * cos) / Math.max(1e-6, scale[2] * size[2])
  ];
}

function localScale(surface: Surface): number {
  const { scale, size } = surface.object.transform;
  return Math.max(1e-6, Math.min(scale[0] * size[0], scale[2] * size[2]));
}

function worldWalkHeight(surface: Surface, x: number, z: number): number {
  const [lx, lz] = toLocal(surface.object, x, z);
  const { position, scale, size } = surface.object.transform;
  return position[1] + foundationWalkHeight(surface.foundation, lx, lz) * scale[1] * size[1];
}
