import { getMapPlayerMetrics, sampleTerrainHeight, type EditableMap, type MapObject } from './map';
import {
  foundationBoundary,
  foundationContainsLocalPoint,
  foundationWalkHeight,
  type MapFoundation
} from './mapFoundation';

/** Height a walker can step between adjacent surfaces without jumping. */
const STEP_TOLERANCE = 0.45;
const EDGE_SAMPLE_SPACING = 0.5;

export interface FoundationAccessReport {
  /** Decks and free-standing foundations with no walkable chain of edges back to the ground. */
  unreachable: string[];
  /** Decks whose underside is too low to walk under but too high to be ignored: a crawl trap. */
  lowClearance: string[];
}

interface Surface {
  id: string;
  object: MapObject;
  foundation: MapFoundation;
}

/**
 * Walkable-surface graph over foundations: two surfaces connect where an edge sample of one lies on
 * the other (or on terrain) within step height. Ground is the root. Deterministic and cheap; it does
 * not replace a capsule walk, it tells the planner which upper levels have no way up at all.
 */
export function measureFoundationAccess(map: EditableMap): FoundationAccessReport {
  const surfaces: Surface[] = map.objects
    .filter((object) => object.visible && object.foundation)
    .map((object) => ({ id: object.id, object, foundation: object.foundation! }));
  const { height } = getMapPlayerMetrics(map);
  const groundLinked = new Set<string>();
  const links = new Map<string, Set<string>>(surfaces.map((surface) => [surface.id, new Set()]));

  for (const surface of surfaces) {
    for (const [x, z, outX, outZ] of edgeSamples(surface)) {
      const y = worldWalkHeight(surface, x, z);
      if (Math.abs(sampleTerrainHeight(map, outX, outZ) - y) <= STEP_TOLERANCE) groundLinked.add(surface.id);
      for (const other of surfaces) {
        if (other === surface) continue;
        for (const [px, pz] of [[x, z], [outX, outZ]]) {
          const local = toLocal(other.object, px, pz);
          if (!foundationContainsLocalPoint(other.foundation, local[0], local[1], 0.05)) continue;
          if (Math.abs(worldWalkHeight(other, px, pz) - y) > STEP_TOLERANCE) continue;
          links.get(surface.id)!.add(other.id);
          links.get(other.id)!.add(surface.id);
        }
      }
    }
  }

  const reached = new Set(groundLinked);
  const queue = [...groundLinked];
  while (queue.length) {
    for (const next of links.get(queue.shift()!) ?? []) {
      if (!reached.has(next)) {
        reached.add(next);
        queue.push(next);
      }
    }
  }

  const lowClearance = surfaces.filter((surface) => surface.foundation.support === 'deck' && edgeSamples(surface)
    .some(([x, z]) => {
      const gap = worldWalkHeight(surface, x, z) - surface.foundation.thickness - sampleTerrainHeight(map, x, z);
      return gap > STEP_TOLERANCE && gap < height + 0.2;
    }))
    .map((surface) => surface.id);

  // Building plinths (linked to the models they carry) are not meant to be walked onto; only report free surfaces.
  const unreachable = surfaces.filter((surface) => !reached.has(surface.id)
    && (surface.foundation.support === 'deck' || surface.foundation.linkedObjectIds.length === 0));
  return { unreachable: unreachable.map((surface) => surface.id), lowClearance };
}

/** World XZ outline of a foundation object. */
export function foundationWorldBoundary(object: MapObject): Array<[number, number]> {
  return object.foundation ? foundationBoundary(object.foundation).map(([x, z]) => toWorld(object, x, z)) : [];
}

/** World [x, z, outsideX, outsideZ] samples along a surface's outline; outside is 0.35 m beyond the edge. */
function edgeSamples(surface: Surface): Array<[number, number, number, number]> {
  const boundary = foundationBoundary(surface.foundation);
  if (boundary.length < 3) return [];
  const area = boundary.reduce((sum, [x, z], index) => {
    const [nx, nz] = boundary[(index + 1) % boundary.length];
    return sum + x * nz - nx * z;
  }, 0);
  const outward = area > 0 ? -1 : 1;
  const samples: Array<[number, number, number, number]> = [];
  for (let index = 0; index < boundary.length; index += 1) {
    const [ax, az] = boundary[index];
    const [bx, bz] = boundary[(index + 1) % boundary.length];
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 1e-6) continue;
    const nx = (bz - az) / length * outward;
    const nz = -(bx - ax) / length * outward;
    const count = Math.max(1, Math.ceil(length / EDGE_SAMPLE_SPACING));
    for (let step = 0; step < count; step += 1) {
      const t = (step + 0.5) / count;
      // Pull the on-edge sample slightly inside so it reads this surface's own height.
      const lx = ax + (bx - ax) * t - nx * 0.05;
      const lz = az + (bz - az) * t - nz * 0.05;
      const [x, z] = toWorld(surface.object, lx, lz);
      const [outX, outZ] = toWorld(surface.object, lx + nx * 0.4, lz + nz * 0.4);
      samples.push([x, z, outX, outZ]);
    }
  }
  return samples;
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

function worldWalkHeight(surface: Surface, x: number, z: number): number {
  const [lx, lz] = toLocal(surface.object, x, z);
  const { position, scale, size } = surface.object.transform;
  return position[1] + foundationWalkHeight(surface.foundation, lx, lz) * scale[1] * size[1];
}
