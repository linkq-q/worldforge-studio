import { inspectModelSpace, modelRampFace, type Aabb } from './modelBounds';

export const MAP_FOUNDATION_SHAPES = ['capsule', 'rounded-rectangle', 'polygon', 'path'] as const;
export const MAP_FOUNDATION_TOPS = ['level', 'slope', 'steps'] as const;
/** solid: the body reaches down to terrain. deck: a slab of `thickness` with open, walkable space underneath. */
export const MAP_FOUNDATION_SUPPORTS = ['solid', 'deck'] as const;

export type MapFoundationShape = typeof MAP_FOUNDATION_SHAPES[number];
export type MapFoundationTop = typeof MAP_FOUNDATION_TOPS[number];
export type MapFoundationSupport = typeof MAP_FOUNDATION_SUPPORTS[number];

export interface MapFoundation {
  shape: MapFoundationShape;
  top: MapFoundationTop;
  /** New generated flights opt in. Historical skinned foundations keep their fitted mesh collision. */
  walkSurface?: 'continuous';
  /** New modular structures only. Older maps have no family and are never auto-swapped. */
  kit?: string;
  kitFinish?: 'pigment' | 'surface';
  /** Generated gallery. Share the room's finish only on the actual upper surface. */
  roomFloor?: true;
  support?: MapFoundationSupport;
  /** Missing on historical decks, which always had terrain posts. */
  posts?: 'none' | 'corners' | 'terrain';
  width: number;
  depth: number;
  thickness: number;
  maxThickness: number;
  cornerRadius: number;
  points: Array<[number, number]>;
  curve: 'polyline' | 'catmull-rom';
  closed: boolean;
  slope: number;
  slopeDirection: number;
  stepHeight: number;
  stepCount: number;
  material: string;
  linkedObjectIds: string[];
}

export function normalizeMapFoundation(value: unknown): MapFoundation | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const input = value as Partial<MapFoundation>;
  if (!MAP_FOUNDATION_SHAPES.includes(input.shape as MapFoundationShape)) return undefined;
  const shape = input.shape as MapFoundationShape;
  const width = clamp(finite(input.width, 4), 0.2, 512);
  const depth = clamp(finite(input.depth, width), 0.2, 512);
  const points = Array.isArray(input.points)
    ? input.points.slice(0, 96).flatMap((point): Array<[number, number]> => (
      Array.isArray(point) && point.length >= 2
      && Number.isFinite(Number(point[0])) && Number.isFinite(Number(point[1]))
        ? [[Number(point[0]), Number(point[1])]] : []
    ))
    : [];
  return {
    shape,
    top: MAP_FOUNDATION_TOPS.includes(input.top as MapFoundationTop) ? input.top as MapFoundationTop : 'level',
    ...((input.kitFinish === 'pigment' || input.kitFinish === 'surface') && input.kit ? { kitFinish:input.kitFinish } : {}),
    ...(typeof input.kit === 'string' && /^kit-[a-z0-9][a-z0-9_-]{0,43}$/.test(input.kit) ? { kit: input.kit } : {}),
    ...(input.walkSurface === 'continuous' && (input.top === 'steps' || input.top === 'slope')
      ? { walkSurface: 'continuous' as const } : {}),
    support: input.support === 'deck' ? 'deck' : 'solid',
    ...(input.roomFloor===true && input.support==='deck' && input.top==='level' ? {roomFloor:true as const} : {}),
    ...(input.support === 'deck' && (input.posts === 'none' || input.posts === 'corners' || input.posts === 'terrain')
      ? {posts:input.posts} : {}),
    width,
    depth,
    thickness: clamp(finite(input.thickness, 0.45), 0.1, 4),
    maxThickness: clamp(finite(input.maxThickness, 4), 0.1, 16),
    cornerRadius: clamp(finite(input.cornerRadius, Math.min(width, depth) * 0.18), 0, Math.min(width, depth) / 2),
    points,
    curve: input.curve === 'catmull-rom' ? 'catmull-rom' : 'polyline',
    closed: input.closed === true,
    slope: clamp(finite(input.slope, 0.08), 0, 1),
    slopeDirection: wrapAngle(finite(input.slopeDirection, 0)),
    stepHeight: clamp(finite(input.stepHeight, 0.25), 0.05, 2),
    stepCount: clamp(Math.round(finite(input.stepCount, 3)), 1, 24),
    material: typeof input.material === 'string' && input.material.trim()
      ? input.material.trim().slice(0, 48) : 'concrete',
    linkedObjectIds: Array.isArray(input.linkedObjectIds)
      ? [...new Set(input.linkedObjectIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))].slice(0, 64)
      : []
  };
}

export function foundationBoundary(foundation: MapFoundation): Array<[number, number]> {
  if (foundation.shape === 'path') return pathBoundary(foundation);
  if (foundation.shape === 'polygon' && foundation.points.length >= 3) return foundation.points.map(clonePoint);
  const halfWidth = foundation.width / 2;
  const halfDepth = foundation.depth / 2;
  const radius = foundation.shape === 'capsule'
    ? Math.min(halfWidth, halfDepth)
    : Math.min(foundation.cornerRadius, halfWidth, halfDepth);
  return roundedRectangleBoundary(halfWidth, halfDepth, radius);
}

export function foundationTopHeight(foundation: MapFoundation, x: number, z: number): number {
  const projected = x * Math.sin(foundation.slopeDirection) + z * Math.cos(foundation.slopeDirection);
  if (foundation.top === 'slope') return projected * foundation.slope;
  if (foundation.top === 'steps') {
    const [min, max] = foundationStepRange(foundation);
    const step = clamp(Math.floor((projected - min) / (max - min) * foundation.stepCount), 0, foundation.stepCount - 1);
    return step * foundation.stepHeight;
  }
  return 0;
}

export interface DeckPanel {
  box: Aabb;
  /** Front and rear edge Z at the left and right ends. Only present along slanted edges. */
  trim?: [number, number, number, number];
  /** Crop narrow infill instead of compressing all the board's detailing into it. */
  crop?: [number, number];
}

/** A sweep between consecutive vertex X positions gives exact trapezoids, including
 * separated runs on either side of a stairwell. Split bays at the model's own scale.
 * No stored child objects or overlapping floor collider are needed. */
export function foundationDeckPanels(f: MapFoundation, model: Aabb): DeckPanel[] | undefined {
  if (!isPanelDeck(f)) return;
  const ring = foundationBoundary(f);
  const xs = ring.map(p => p[0]).sort((a,b) => a-b).filter((x,i,a) => !i || x-a[i-1] > 1e-5);
  const width = Math.max(.5, model.max[0] - model.min[0]);
  const depth = Math.max(.5, model.max[2] - model.min[2]);
  const result: DeckPanel[] = [];
  for (let i = 1; i < xs.length; i++) {
    const start = xs[i-1], end = xs[i], mid = (start + end) / 2;
    const crossings = ring.flatMap(([x,z], j) => {
      const [u,v] = ring[(j+1)%ring.length];
      return (x < mid) === (u < mid) ? [] : [(at: number) => z + (at-x)*(v-z)/(u-x)];
    }).sort((a,b) => a(mid)-b(mid));
    const columns = clamp(Math.round((end-start)/width), 1, 24);
    for (let k = 1; k < crossings.length; k += 2) {
      const front = crossings[k-1], back = crossings[k];
      const rows = clamp(Math.round((back(mid)-front(mid))/depth), 1, 24);
      for (let c = 0; c < columns; c++) {
        const x0 = start+(end-start)*c/columns, x1 = start+(end-start)*(c+1)/columns;
        const z = (x: number, row: number) => front(x)+(back(x)-front(x))*row/rows;
        for (let row = 0; row < rows; row++) {
          const a = z(x0,row), b = z(x1,row), c0 = z(x0,row+1), d = z(x1,row+1);
          if (Math.max(c0-a,d-b) < 1e-5) continue;
          const panel: DeckPanel = {box:{min:[x0,-f.thickness,Math.min(a,b)],max:[x1,0,Math.max(c0,d)]}};
          if (Math.abs(a-b) + Math.abs(c0-d) > 1e-5) panel.trim = [a,b,c0,d];
          const sx = width/(x1-x0), sz = depth/Math.max(c0-a,d-b);
          if (sx > 1.35 || sz > 1.35) panel.crop = [sx > 1.35 ? sx : 1, sz > 1.35 ? sz : 1];
          result.push(panel);
        }
      }
    }
  }
  return result.length ? result : undefined;
}

function isPanelDeck(f: MapFoundation): boolean {
  return !!f.kit && f.top === 'level' && f.support === 'deck' && f.shape !== 'path';
}

/** A single fitted model cannot express panel cutouts or continuous stairs.
 * Undefined sends both the editor and the game to buildFoundationGeometry(..., true). */
export function foundationSkinBox(foundation: MapFoundation): Aabb | undefined {
  if (isPanelDeck(foundation) || (foundation.walkSurface === 'continuous' && foundation.top !== 'level')) return undefined;
  return foundationVisualSkinBox(foundation);
}

/** Visual slot fit, independent of collision. A flight skin is authored rising toward local +Z. */
export function foundationVisualSkinBox(foundation: MapFoundation, modelJson?: unknown): Aabb | undefined {
  // shortcut: path foundations (sea walls) keep procedural geometry; skin them per segment if a library needs it.
  if (foundation.shape === 'path') return undefined;
  const points = foundationBoundary(foundation);
  if (points.length < 3) return undefined;
  const tops = points.map(([x, z]) => foundationTopHeight(foundation, x, z));
  const minTop = Math.min(...tops);
  const bottom = foundation.support === 'deck' ? minTop - foundation.thickness
    : foundation.top === 'level' ? -foundation.maxThickness : minTop;
  const slot: Aabb = {
    min: [Math.min(...points.map((point) => point[0])), bottom, Math.min(...points.map((point) => point[1]))],
    max: [Math.max(...points.map((point) => point[0])), Math.max(...tops), Math.max(...points.map((point) => point[1]))]
  };
  if (modelJson && foundation.walkSurface === 'continuous' && foundation.top === 'steps') fitTreadHeights(slot, modelJson);
  if (modelJson && foundation.kit && foundation.walkSurface === 'continuous' && foundation.top === 'slope') {
    const face=modelRampFace(modelJson);
    if (face) for (const axis of [1,2]) {
      const scale=(slot.max[axis]-slot.min[axis])/(face.high[axis]-face.low[axis]);
      slot.min[axis]+=(face.bounds.min[axis]-face.low[axis])*scale;
      slot.max[axis]+=(face.bounds.max[axis]-face.high[axis])*scale;
    }
  }
  return slot;
}

/** Fit broad, ascending tread tops to the walking line. A rail is allowed to extend above the slot.
 * Sparse, flat, descending or irregular models keep the existing full-bounds fit. */
function fitTreadHeights(slot: Aabb, modelJson: unknown): void {
  const { localBounds, parts } = inspectModelSpace(modelJson);
  if (!localBounds) return;
  const wide = parts.filter(p => p.flatBoxTop && p.min[0] <= localBounds.min[0] / 2 && p.max[0] >= localBounds.max[0] / 2);
  const samples: Array<{ y: number; t: number }> = [];
  for (let i = 0; i < 32; i++) {
    const t = (i + 0.5) / 32;
    const z = localBounds.min[2] + t * (localBounds.max[2] - localBounds.min[2]);
    let y = -Infinity;
    for (const p of wide) if (z >= p.min[2] && z <= p.max[2]) y = Math.max(y, p.max[1]);
    if (Number.isFinite(y)) samples.push({y, t});
  }
  const height = localBounds.max[1] - localBounds.min[1];
  if (samples.length < 22 || height < 0.01 || samples.at(-1)!.y - samples[0].y < height * 0.4) return;
  // Least-squares t = a*y + b. Match the centre of each tread, not the steep riser.
  const meanY = samples.reduce((sum,p) => sum + p.y, 0) / samples.length;
  const meanT = samples.reduce((sum,p) => sum + p.t, 0) / samples.length;
  const a = samples.reduce((sum,p) => sum + (p.y - meanY) * (p.t - meanT), 0)
    / samples.reduce((sum,p) => sum + (p.y - meanY) ** 2, 0);
  const b = meanT - a * meanY;
  if (!(a > 0) || samples.some(p => Math.abs(a * p.y + b - p.t) > 0.12)) return;
  const rise = slot.max[1] - slot.min[1];
  slot.min[1] += b * rise;
  // Authored flights end on the floor edge, a half-step past the
  // sampled centre. Only pin that terminal board, never an old rail.
  const landing = wide.find(p => p.nodeId === 'wf-landing-tread' &&
    Math.abs(p.max[2] - localBounds.max[2]) < .001 && p.max[1] > .5 * height);
  const scale = landing ? (1 - b) / landing.max[1] : a;
  slot.max[1] = slot.min[1] + scale * height * rise;
}

/** Scale and offset that map a model's bounds onto a target box, per axis. */
export function fitBoundsToBox(model: Aabb, box: Aabb): { scale: [number, number, number]; offset: [number, number, number] } {
  const scale = [0, 1, 2].map((axis) => (box.max[axis] - box.min[axis]) / Math.max(0.000001, model.max[axis] - model.min[axis])) as [number, number, number];
  return { scale, offset: [0, 1, 2].map((axis) => box.min[axis] - model.min[axis] * scale[axis]) as [number, number, number] };
}

/** Height a walker follows: stairs are walked as the ramp through their treads, like most game stairs. */
export function foundationWalkHeight(foundation: MapFoundation, x: number, z: number): number {
  if (foundation.top !== 'steps') return foundationTopHeight(foundation, x, z);
  const [min, max] = foundationStepRange(foundation);
  const projected = x * Math.sin(foundation.slopeDirection) + z * Math.cos(foundation.slopeDirection);
  return clamp((projected - min) / (max - min), 0, 1) * (foundation.stepCount - 1) * foundation.stepHeight;
}

/** Local XZ point inside the outline, or within `tolerance` of its edge. */
export function foundationContainsLocalPoint(foundation: MapFoundation, x: number, z: number, tolerance = 0): boolean {
  const boundary = foundationBoundary(foundation);
  if (boundary.length < 3) return false;
  if (pointInPolygon(boundary, x, z)) return true;
  if (tolerance <= 0) return false;
  return boundary.some((start, index) => {
    const end = boundary[(index + 1) % boundary.length];
    return segmentDistance(x, z, start, end) <= tolerance;
  });
}

export function foundationStepRange(foundation: MapFoundation): [number, number] {
  const sin = Math.sin(foundation.slopeDirection);
  const cos = Math.cos(foundation.slopeDirection);
  const projections = foundationBoundary(foundation).map(([x, z]) => x * sin + z * cos);
  const min = projections.length > 0 ? Math.min(...projections) : -0.05;
  const max = projections.length > 0 ? Math.max(...projections) : 0.05;
  return max - min >= 0.1 ? [min, max] : [min, min + 0.1];
}

export function foundationLocalColliderBoxes(foundation: MapFoundation): Aabb[] {
  if (foundation.shape === 'path') {
    const points = foundationPathPoints(foundation);
    if (points.length < 2) return [];
    const padding = foundation.width / 2;
    const segmentCount = foundation.closed ? points.length : points.length - 1;
    return Array.from({ length: segmentCount }, (_, index): Aabb => {
      const start = points[index];
      const end = points[(index + 1) % points.length];
      const middle: [number, number] = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
      const top = Math.max(
        foundationTopHeight(foundation, start[0], start[1]),
        foundationTopHeight(foundation, end[0], end[1]),
        foundationTopHeight(foundation, middle[0], middle[1]),
        0
      );
      return {
        min: [Math.min(start[0], end[0]) - padding, foundationBottom(foundation, start, end, middle), Math.min(start[1], end[1]) - padding],
        max: [Math.max(start[0], end[0]) + padding, top + 0.05, Math.max(start[1], end[1]) + padding]
      };
    });
  }
  const points = foundationBoundary(foundation);
  if (points.length < 3) return [];
  if (foundation.shape === 'polygon') return polygonColliderBoxes(foundation, points);
  const minX = Math.min(...points.map((point) => point[0]));
  const maxX = Math.max(...points.map((point) => point[0]));
  const minZ = Math.min(...points.map((point) => point[1]));
  const maxZ = Math.max(...points.map((point) => point[1]));
  const top = Math.max(...points.map(([x, z]) => foundationTopHeight(foundation, x, z)), 0);
  return [{ min: [minX, foundationBottom(foundation, ...points), minZ], max: [maxX, top + 0.05, maxZ] }];
}

function foundationBottom(foundation: MapFoundation, ...points: Array<[number, number]>): number {
  if (foundation.support !== 'deck') return -foundation.maxThickness;
  return Math.min(...points.map(([x, z]) => foundationTopHeight(foundation, x, z))) - foundation.thickness;
}

// shortcut: polygon outlines become merged grid strips (cell ≤ extent/48), so edges may overhang by half a cell; use exact meshes where that matters.
function polygonColliderBoxes(foundation: MapFoundation, points: Array<[number, number]>): Aabb[] {
  const minX = Math.min(...points.map((point) => point[0]));
  const maxX = Math.max(...points.map((point) => point[0]));
  const minZ = Math.min(...points.map((point) => point[1]));
  const maxZ = Math.max(...points.map((point) => point[1]));
  const cell = Math.max(0.25, Math.max(maxX - minX, maxZ - minZ) / 48);
  const columns = Math.max(1, Math.ceil((maxX - minX) / cell));
  const rows = Math.max(1, Math.ceil((maxZ - minZ) / cell));
  const boxes: Aabb[] = [];
  let previousRow: Aabb[] = [];
  for (let row = 0; row < rows; row += 1) {
    const z0 = minZ + row * cell;
    const z1 = Math.min(maxZ, z0 + cell);
    const centerZ = (z0 + z1) / 2;
    const currentRow: Aabb[] = [];
    let start = -1;
    for (let column = 0; column <= columns; column += 1) {
      const inside = column < columns && pointInPolygon(points, minX + (column + 0.5) * cell, centerZ);
      if (inside && start < 0) start = column;
      if (inside || start < 0) continue;
      const x0 = minX + start * cell;
      const x1 = Math.min(maxX, minX + column * cell);
      const top = Math.max(0, ...[[x0, z0], [x1, z0], [x0, z1], [x1, z1]]
        .map(([x, z]) => foundationTopHeight(foundation, x, z)));
      const bottom = foundationBottom(foundation, [x0, z0], [x1, z0], [x0, z1], [x1, z1]);
      const above = previousRow.find((box) => box.min[0] === x0 && box.max[0] === x1
        && box.max[1] === top + 0.05 && box.min[1] === bottom);
      if (above) {
        above.max[2] = z1;
        currentRow.push(above);
      } else {
        const box: Aabb = { min: [x0, bottom, z0], max: [x1, top + 0.05, z1] };
        boxes.push(box);
        currentRow.push(box);
      }
      start = -1;
    }
    previousRow = currentRow;
  }
  return boxes;
}

function pointInPolygon(points: Array<[number, number]>, x: number, z: number): boolean {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [xi, zi] = points[index];
    const [xj, zj] = points[previous];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function segmentDistance(x: number, z: number, start: [number, number], end: [number, number]): number {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const t = clamp(((x - start[0]) * dx + (z - start[1]) * dz) / Math.max(1e-9, dx * dx + dz * dz), 0, 1);
  return Math.hypot(x - start[0] - dx * t, z - start[1] - dz * t);
}

function roundedRectangleBoundary(halfWidth: number, halfDepth: number, radius: number): Array<[number, number]> {
  if (radius <= 0.001) return [
    [-halfWidth, -halfDepth], [halfWidth, -halfDepth],
    [halfWidth, halfDepth], [-halfWidth, halfDepth]
  ];
  const points: Array<[number, number]> = [];
  const corners: Array<[number, number, number]> = [
    [halfWidth - radius, -halfDepth + radius, -Math.PI / 2],
    [halfWidth - radius, halfDepth - radius, 0],
    [-halfWidth + radius, halfDepth - radius, Math.PI / 2],
    [-halfWidth + radius, -halfDepth + radius, Math.PI]
  ];
  for (const [cx, cz, start] of corners) {
    for (let step = 0; step <= 4; step += 1) {
      const angle = start + step * Math.PI / 8;
      points.push([cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius]);
    }
  }
  return points;
}

function pathBoundary(foundation: MapFoundation): Array<[number, number]> {
  const points = foundationPathPoints(foundation);
  if (points.length < 2) return [];
  const half = foundation.width / 2;
  const left: Array<[number, number]> = [];
  const right: Array<[number, number]> = [];
  for (let index = 0; index < points.length; index += 1) {
    const previous = points[index === 0 ? (foundation.closed ? points.length - 1 : 0) : index - 1];
    const next = points[index === points.length - 1 ? (foundation.closed ? 0 : points.length - 1) : index + 1];
    const dx = next[0] - previous[0];
    const dz = next[1] - previous[1];
    const length = Math.hypot(dx, dz) || 1;
    const nx = -dz / length * half;
    const nz = dx / length * half;
    left.push([points[index][0] + nx, points[index][1] + nz]);
    right.push([points[index][0] - nx, points[index][1] - nz]);
  }
  return [...left, ...right.reverse()];
}

function foundationPathPoints(foundation: MapFoundation): Array<[number, number]> {
  return foundation.curve === 'catmull-rom' && foundation.points.length >= 3
    ? smoothPathPoints(foundation.points, foundation.closed)
    : foundation.points;
}

function smoothPathPoints(points: Array<[number, number]>, closed: boolean): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  const segmentCount = closed ? points.length : points.length - 1;
  const at = (index: number): [number, number] => closed
    ? points[(index % points.length + points.length) % points.length]
    : points[Math.max(0, Math.min(points.length - 1, index))];
  for (let segment = 0; segment < segmentCount; segment += 1) {
    const p0 = at(segment - 1);
    const p1 = at(segment);
    const p2 = at(segment + 1);
    const p3 = at(segment + 2);
    for (let step = 0; step < 8; step += 1) {
      const t = step / 8;
      const t2 = t * t;
      const t3 = t2 * t;
      const sample = (axis: 0 | 1) => 0.5 * ((2 * p1[axis]) + (-p0[axis] + p2[axis]) * t
        + (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * t2
        + (-p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis]) * t3);
      result.push([sample(0), sample(1)]);
    }
  }
  if (!closed) result.push(clonePoint(points[points.length - 1]));
  return result;
}

function finite(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function wrapAngle(value: number): number {
  const tau = Math.PI * 2;
  return ((value + Math.PI) % tau + tau) % tau - Math.PI;
}

function clonePoint(point: [number, number]): [number, number] {
  return [point[0], point[1]];
}

export const DECK_POST_SIZE = 0.28;
const POST_SPACING = 3;
const POST_INSET = 0.3;

/** Local post centres used both for deck geometry and furniture clearance. */
export function deckPostCenters(foundation: MapFoundation, ring = foundationBoundary(foundation)): [number, number][] {
  if (foundation.posts === 'none') return [];
  const count = ring.length;
  if (count < 3) return [];
  const area = ring.reduce((sum, [x, z], index) => {
    const [nx, nz] = ring[(index + 1) % count];
    return sum + x * nz - nx * z;
  }, 0);
  const inward = area > 0 ? 1 : -1;
  const normal = (a: [number, number], b: [number, number]): [number, number] => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / length * inward, (b[0] - a[0]) / length * inward];
  };
  const turns = ring.map((point, index) => {
    const previous = ring[(index - 1 + count) % count];
    const next = ring[(index + 1) % count];
    const a = Math.atan2(point[1] - previous[1], point[0] - previous[0]);
    const b = Math.atan2(next[1] - point[1], next[0] - point[0]);
    return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  });
  let corners = ring.map((_, index) => index).filter((index) => turns[index] > Math.PI / 4);
  // Curved outlines (capsules, rounded paths) have no sharp corners: space posts evenly from vertex 0.
  if (corners.length < 2) corners = [0];
  const posts: Array<[number, number]> = [];
  corners.forEach((corner, cornerIndex) => {
    const end = corners[(cornerIndex + 1) % corners.length];
    const chain: Array<[number, number]> = [ring[corner]];
    for (let index = (corner + 1) % count; ; index = (index + 1) % count) {
      chain.push(ring[index]);
      if (index === end) break;
    }
    const lengths = chain.slice(1).map((point, index) => Math.hypot(point[0] - chain[index][0], point[1] - chain[index][1]));
    const total = lengths.reduce((sum, value) => sum + value, 0);
    const segments = foundation.posts === 'corners' ? (corners.length === 1 ? 4 : 1)
      : Math.max(1, Math.ceil(total / POST_SPACING));
    for (let segment = 0; segment < segments; segment += 1) {
      let distance = total * segment / segments;
      let edge = 0;
      while (edge < lengths.length - 1 && distance > lengths[edge]) distance -= lengths[edge++];
      const a = chain[edge];
      const b = chain[edge + 1];
      const t = lengths[edge] > 0 ? distance / lengths[edge] : 0;
      let [nx, nz] = normal(a, b);
      if (segment === 0 && edge === 0) {
        // Corner posts sit on the bisector of both edges.
        const previous = ring[(corner - 1 + count) % count];
        const [px, pz] = normal(previous, a);
        const length = Math.hypot(nx + px, nz + pz) || 1;
        [nx, nz] = [(nx + px) / length, (nz + pz) / length];
      }
      posts.push([a[0] + (b[0] - a[0]) * t + nx * POST_INSET, a[1] + (b[1] - a[1]) * t + nz * POST_INSET]);
    }
  });
  return posts;
}
