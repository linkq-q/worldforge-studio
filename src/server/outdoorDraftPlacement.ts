import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import { regionContains } from '../shared/mapDesignRelations';
import { mapGuidePolyline } from '../shared/mapGuide';
import { terrainSlopeDegrees } from '../shared/mapTerrainAnalysis';
import { waterBoundaryPoints } from '../shared/mapWater';
import { foundationWorldBoundary } from '../shared/mapFoundationAccess';
import type { VisualZoneRegion } from '../shared/visualDirection';
import { roomContainsPoint } from '../shared/roomOutline';

const UNASSIGNED_ALLOWANCE = 0.15;
const SPARSE_GROUND_ALLOWANCE = 0.26;
// Indoor targets are inferred from the shipped hAIde-seek alchemy workshop (about 1% of floor >3 m from furniture).
const INDOOR_ALLOWANCE = { open: 0.10, sparse: 0.20, gap: 4 };

export interface DraftFootprint {
  x: number;
  z: number;
  width: number;
  depth: number;
  yaw: number;
  name: string;
  structure: boolean;
}

/** A sampled top-down comparison of two grayboxes on the same map, not a collider bake. */
export function measureOutdoorDraft(map: EditableMap, models: DraftFootprint[], referenceCount: number) {
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const allowance = room ? INDOOR_ALLOWANCE : { open: UNASSIGNED_ALLOWANCE, sparse: SPARSE_GROUND_ALLOWANCE, gap: 5 };
  const [width, , depth] = map.box.size;
  const step = Math.max(0.5, width / 128, depth / 128);
  const cols = Math.ceil(width / step), rows = Math.ceil(depth / step);
  const cells = rows * cols;
  const occupied = new Uint32Array(cells), nearModel = new Uint8Array(cells), nearFootprint = new Uint8Array(cells);
  const mediumReach = new Uint8Array(cells), corridor = new Uint8Array(cells);
  const anchors: DraftFootprint[] = [];
  const familyArea = new Map<string, number>();
  const mix = { small: 0, medium: 0, large: 0 };
  let outside = 0;
  // Oversized or extremely dense scenes keep their original preview.
  let remainingSamples = 3_000_000;
  function sampleRect(x: number, z: number, w: number, d: number, yaw: number, visit: (index: number, distanceSquared: number) => void, margin = 0) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const rx = (w * Math.abs(c) + d * Math.abs(s)) / 2 + margin;
    const rz = (w * Math.abs(s) + d * Math.abs(c)) / 2 + margin;
    const x0 = Math.max(0, Math.floor((x - rx + width / 2) / step));
    const x1 = Math.min(cols - 1, Math.floor((x + rx + width / 2) / step));
    const z0 = Math.max(0, Math.floor((z - rz + depth / 2) / step));
    const z1 = Math.min(rows - 1, Math.floor((z + rz + depth / 2) / step));
    remainingSamples -= Math.max(0, x1 - x0 + 1) * Math.max(0, z1 - z0 + 1);
    if (remainingSamples < 0) return false;
    for (let iz = z0; iz <= z1; iz++) {
      for (let ix = x0; ix <= x1; ix++) {
        const dx = (ix + 0.5) * step - width / 2 - x, dz = (iz + 0.5) * step - depth / 2 - z;
        const edgeX = Math.max(0, Math.abs(c * dx - s * dz) - w / 2);
        const edgeZ = Math.max(0, Math.abs(s * dx + c * dz) - d / 2);
        const distanceSquared = edgeX * edgeX + edgeZ * edgeZ;
        if (distanceSquared <= margin * margin) visit(iz * cols + ix, distanceSquared);
      }
    }
    return Math.abs(x) + rx > width / 2 + 0.01 || Math.abs(z) + rz > depth / 2 + 0.01;
  }
  for (const model of models) {
    const { x, z, width: w, depth: d, yaw } = model;
    const area = w * d;
    const tier = area >= 25 ? 'large' : area >= 4 ? 'medium' : 'small';
    mix[tier]++;
    familyArea.set(model.name, Math.max(area, familyArea.get(model.name) ?? 0));
    if (sampleRect(x, z, w, d, yaw, i => { occupied[i]++; })) outside++;
    // Small props should not claim the same two-metre band as a building or a tree.
    sampleRect(x, z, w, d, yaw, (i, distanceSquared) => {
      nearModel[i] = 1;
      if (distanceSquared <= area / 4) nearFootprint[i] = 1;
    }, 2);
    if (tier === 'medium') sampleRect(x, z, w, d, yaw, i => { mediumReach[i] = 1; }, 3);
    if (tier === 'large' && model.structure) {
      anchors.push(model);
      // Asset convention puts the entrance on local +Z. Reserve its central approach.
      const offset = d / 2 + 1;
      sampleRect(x + Math.sin(yaw) * offset, z + Math.cos(yaw) * offset, 1.5, 2, yaw, i => { corridor[i] = 1; });
    }
    if (remainingSamples < 0) return;
  }
  for (const guide of map.guides) {
    if (!guide.tags.some(tag => tag === 'route' || tag === 'circulation' || tag === 'road')) continue;
    const points = mapGuidePolyline(guide);
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1], [xx, zz] = points[i];
      sampleRect((x + xx) / 2, (z + zz) / 2, guide.width, Math.hypot(xx - x, zz - z),
        Math.atan2(xx - x, zz - z), j => { corridor[j] = 1; });
      if (remainingSamples < 0) return;
    }
  }
  const reserves: VisualZoneRegion[] = map.visualSemantics.zones
    .filter(zone => zone.tags.includes('clear'))
    .map(zone => zone.region ?? { kind: 'circle', x: zone.center[0], z: zone.center[1], radius: zone.radius });
  for (const group of map.designSemantics.groups) {
    if (group.spatialRole === 'open-space' && group.region) reserves.push(group.region);
  }
  // Outdoors, ground under a deck is deliberate covered space; indoors it is ordinary floor that needs furniture.
  for (const object of map.objects) {
    if (!room && object.visible && object.foundation?.support === 'deck') reserves.push({ kind: 'polygon', points: foundationWorldBoundary(object) });
  }
  // Keep a 1.6 x 2.4 m landing clear inside every door.
  for (const opening of room?.openings ?? []) {
    if (opening.kind !== 'door') continue;
    const [rx, , rz] = room!.position, [rw, , rd] = room!.size;
    const along = opening.wall === 'north' || opening.wall === 'south';
    const x = along ? rx + opening.offset : rx + (opening.wall === 'east' ? rw / 2 - 1.2 : -rw / 2 + 1.2);
    const z = along ? rz + (opening.wall === 'south' ? rd / 2 - 1.2 : -rd / 2 + 1.2) : rz + opening.offset;
    const hw = Math.max(0.8, opening.width / 2 + 0.3), hd = 1.2;
    const [ex, ez] = along ? [hw, hd] : [hd, hw];
    reserves.push({ kind: 'polygon', points: [[x - ex, z - ez], [x + ex, z - ez], [x + ex, z + ez], [x - ex, z + ez]] });
  }
  for (const [x, , z] of map.spawnPoints) {
    reserves.push({ kind: 'circle', x, z, radius: Math.max(1, map.playerRadius * 2) });
  }
  let oceanLevel = -Infinity;
  for (const water of map.waterBodies) {
    if (water.type === 'ocean') oceanLevel = Math.max(oceanLevel, water.level);
    else reserves.push({ kind: 'polygon', points: waterBoundaryPoints(water) });
  }
  if (cells * reserves.reduce((sum, r) => sum + (r.kind === 'circle' ? 1 : r.points.length), 0) > remainingSamples) return;
  const blocked = new Uint8Array(cells), gapsMask = new Uint8Array(cells), usableMask = new Uint8Array(cells);
  const sparseMask = new Uint8Array(cells);
  let covered = 0, empty = 0, stacked = 0, usable = 0, unassigned = 0, sparse = 0;
  for (let i = 0; i < cells; i++) {
    const x = (i % cols + 0.5) * step - width / 2, z = (Math.floor(i / cols) + 0.5) * step - depth / 2;
    const reserved = corridor[i] || (room !== null && !roomContainsPoint(room, x, z, -room.wallThickness / 2))
      || reserves.some(region => regionContains(region, x, z))
      || (oceanLevel !== -Infinity && sampleTerrainHeight(map, x, z) <= oceanLevel + 0.02)
      || terrainSlopeDegrees(map, x, z) > 25;
    if (!reserved) {
      usableMask[i] = 1;
      usable++;
      if (!nearModel[i]) { gapsMask[i] = 1; unassigned++; }
      if (!nearFootprint[i]) { sparseMask[i] = 1; sparse++; }
    }
    if (occupied[i]) covered++;
    if (!nearModel[i]) empty++;
    if (occupied[i] > 1) stacked += occupied[i] - 1;
    if (reserved && occupied[i]) blocked[i] = 1;
  }
  const isolated = [];
  for (const anchor of anchors) {
    let served = false;
    sampleRect(anchor.x, anchor.z, anchor.width, anchor.depth, anchor.yaw, i => { if (mediumReach[i]) served = true; });
    if (remainingSamples < 0) return;
    if (!served) isolated.push({ name: anchor.name, x: anchor.x, z: anchor.z });
  }
  const gaps = largestEmptySquares(gapsMask, cols, rows, step, width, depth);
  const unassignedFraction = usable ? unassigned / usable : 0;
  const sparseGroundFraction = usable ? sparse / usable : 0;
  const sparseAreas = largestEmptySquares(sparseMask, cols, rows, step, width, depth);
  const deficits = {
    large: room ? 0 : Math.max(0, Math.floor(width * depth * 5 / 3600) - mix.large),
    medium: room ? 0 : Math.max(0, Math.ceil(referenceCount / 5) - mix.medium),
    small: Number(!mix.small),
    isolated: isolated.length,
    open: Math.max(0, unassignedFraction - allowance.open),
    largestGap: Math.max(0, (gaps[0]?.side ?? 0) - allowance.gap),
    sparseGround: Math.max(0, sparseGroundFraction - allowance.sparse)
  };
  return { allowance, mix, deficits, coverage: covered / cells, openFraction: empty / cells, outside, stacked, blocked,
    unassignedFraction, gaps, usableAreaM2: usable * step * step, sparseGroundFraction, sparseAreas,
    familyArea, isolatedAnchors: isolated.slice(0, 8), usableMask, nearModel, nearFootprint };
}

/** Find a few disjoint empty squares. Each DP entry is the largest square ending at that cell. */
function largestEmptySquares(mask: Uint8Array, cols: number, rows: number, step: number, width: number, depth: number) {
  const gaps: { x: number; z: number; side: number }[] = [];
  const sizes = new Uint16Array((rows + 1) * (cols + 1));
  for (let n = 0; n < 6; n++) {
    let best = 0, endX = 0, endZ = 0;
    for (let z = 1; z <= rows; z++) {
      for (let x = 1; x <= cols; x++) {
        const i = z * (cols + 1) + x;
        sizes[i] = mask[(z - 1) * cols + x - 1] ? 1 + Math.min(sizes[i - 1], sizes[i - cols - 1], sizes[i - cols - 2]) : 0;
        if (sizes[i] > best) { best = sizes[i]; endX = x; endZ = z; }
      }
    }
    if (best * step < 2) break;
    gaps.push({ x: (endX - best / 2) * step - width / 2, z: (endZ - best / 2) * step - depth / 2, side: best * step });
    for (let z = endZ - best; z < endZ; z++) mask.fill(0, z * cols + endX - best, z * cols + endX);
  }
  return gaps;
}

export type OutdoorDraftMeasurement = NonNullable<ReturnType<typeof measureOutdoorDraft>>;

export function improvesOutdoorDraft(before: OutdoorDraftMeasurement, after: OutdoorDraftMeasurement, routeImproved = false): boolean {
  // Indoor furniture sets (chairs tucked under tables, crates against counters) overlap on the floor by design;
  // real interpenetration is left to map lint and colliders.
  const indoor = before.allowance === INDOOR_ALLOWANCE;
  if (after.outside > before.outside || (!indoor && after.stacked > before.stacked)
    || after.blocked.some((blocked, i) => blocked > before.blocked[i])
    || (!routeImproved && after.coverage < Math.min(0.30, before.coverage))
    || before.usableAreaM2 - after.usableAreaM2 > Math.max(4, before.usableAreaM2 * 0.08)) return false;
  for (const [family, area] of before.familyArea) {
    const revisedArea = after.familyArea.get(family);
    if (revisedArea === undefined || (!indoor && revisedArea > area * 1.5)) return false;
  }
  const deficits = { ...after.deficits };
  if (before.usableMask.some((usable, i) => usable !== after.usableMask[i])) {
    // Widening a road removes ground from the denominator. Require actual object
    // coverage on the previous usable ground before attributing a gain to placement.
    let usable = 0, empty = 0, sparse = 0;
    for (let i = 0; i < before.usableMask.length; i++) {
      if (!before.usableMask[i]) continue;
      usable++;
      if (!after.nearModel[i]) empty++;
      if (!after.nearFootprint[i]) sparse++;
    }
    if (usable) {
      deficits.open = Math.max(deficits.open, empty / usable - before.allowance.open);
      deficits.sparseGround = Math.max(deficits.sparseGround, sparse / usable - before.allowance.sparse);
    }
    if (!routeImproved && !before.nearModel.some((covered, i) => covered !== after.nearModel[i])
      && !before.nearFootprint.some((covered, i) => covered !== after.nearFootprint[i])) return false;
  }
  const keys = Object.keys(before.deficits) as (keyof typeof before.deficits)[];
  if (routeImproved) {
    if (after.coverage + 0.005 < before.coverage || after.openFraction > before.openFraction + 0.005) return false;
    return keys.every(key => {
      const tolerance = key === 'largestGap' ? 0.5 : key === 'open' || key === 'sparseGround' ? 0.005 : 0;
      return deficits[key] <= before.deficits[key] + tolerance;
    });
  }
  if (before.deficits.open - deficits.open + 1e-9 < Math.min(0.04, before.deficits.open * 0.5)
    || before.deficits.sparseGround - deficits.sparseGround + 1e-9 < Math.min(0.02, before.deficits.sparseGround * 0.35)) return false;
  if (!before.deficits.open && before.deficits.largestGap > 0 && deficits.largestGap >= before.deficits.largestGap) return false;
  return keys.every(key => deficits[key] <= before.deficits[key]) && keys.some(key => deficits[key] < before.deficits[key]);
}
