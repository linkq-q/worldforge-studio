import type { MapRoom, RoomWall } from './map';

export const ROOM_CORNERS = ['nw', 'ne', 'se', 'sw'] as const;
export type RoomCorner = typeof ROOM_CORNERS[number];

/** Removes one corner of the bounding box: a diagonal chamfer or a rectangular notch. */
export interface MapRoomCut {
  corner: RoomCorner;
  kind: 'chamfer' | 'notch';
  /** Extent cut from the corner along X and along Z, in metres. */
  x: number;
  z: number;
}

// Four notched corners: varied L/T/cross-like halls without fractal jaggedness.
export const MAX_ROOM_OUTLINE_SIDES = 12;

type Point = [number, number];

// Corner sign and the cardinal walls it joins, walking nw → ne → se → sw.
const CORNER_SIGNS: Record<RoomCorner, Point> = { nw: [-1, -1], ne: [1, -1], se: [1, 1], sw: [-1, 1] };

/** Keeps at most one cut per corner, at most MAX_ROOM_OUTLINE_SIDES outline sides, and ≥ 20% of each side as straight bounding wall. */
export function normalizeRoomCuts(value: unknown, width: number, depth: number): MapRoomCut[] {
  if (!Array.isArray(value)) return [];
  const result: MapRoomCut[] = [];
  let sides = 4;
  for (const raw of value.slice(0, 4)) {
    if (!raw || typeof raw !== 'object') continue;
    const corner = (raw as MapRoomCut).corner;
    if (!ROOM_CORNERS.includes(corner) || result.some((cut) => cut.corner === corner)) continue;
    const kind = (raw as MapRoomCut).kind === 'chamfer' ? 'chamfer' : 'notch';
    const added = kind === 'chamfer' ? 1 : 2;
    if (sides + added > MAX_ROOM_OUTLINE_SIDES) continue;
    const extent = (input: unknown, side: number) => {
      const number = typeof input === 'number' && Number.isFinite(input) ? input : side * 0.3;
      return Math.round(Math.min(side * 0.4, Math.max(Math.min(1.2, side * 0.4), number)) * 100) / 100;
    };
    result.push({ corner, kind, x: extent((raw as MapRoomCut).x, width), z: extent((raw as MapRoomCut).z, depth) });
    sides += added;
  }
  return result;
}

/** Room-local outline [x, z] around the floor centre, wall centre-lines excluded (outer face of the shell). */
export function roomLocalOutline(room: Pick<MapRoom, 'size' | 'cuts'>): Point[] {
  const halfWidth = room.size[0] / 2;
  const halfDepth = room.size[2] / 2;
  const points: Point[] = [];
  for (const corner of ROOM_CORNERS) {
    const [sx, sz] = CORNER_SIGNS[corner];
    const cut = room.cuts?.find((item) => item.corner === corner);
    const x = sx * halfWidth;
    const z = sz * halfDepth;
    if (!cut) {
      points.push([x, z]);
      continue;
    }
    // nw/se are reached along a Z wall, ne/sw along an X wall.
    const alongX: Point = [x - sx * cut.x, z];
    const alongZ: Point = [x, z - sz * cut.z];
    const inner: Point = [x - sx * cut.x, z - sz * cut.z];
    const [first, last] = corner === 'ne' || corner === 'sw' ? [alongX, alongZ] : [alongZ, alongX];
    points.push(first);
    if (cut.kind === 'notch') points.push(inner);
    points.push(last);
  }
  return points;
}

/** World-space [x, z] outline of the room footprint. */
export function roomOutline(room: Pick<MapRoom, 'position' | 'size' | 'cuts'>): Point[] {
  return roomLocalOutline(room).map(([x, z]) => [room.position[0] + x, room.position[2] + z]);
}

/** Floor area of the footprint polygon in square metres. */
export function roomFloorArea(room: Pick<MapRoom, 'position' | 'size' | 'cuts'>): number {
  return polygonArea(roomOutline(room));
}

export function polygonArea(points: ReadonlyArray<readonly [number, number]>): number {
  let twice = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x0, z0] = points[index];
    const [x1, z1] = points[(index + 1) % points.length];
    twice += x0 * z1 - x1 * z0;
  }
  return Math.abs(twice) / 2;
}

export function roomHasCuts(room: Pick<MapRoom, 'cuts'> | null | undefined): boolean {
  return Boolean(room?.cuts?.length);
}

/** True when (x, z) is inside the walkable floor and at least `margin` metres from the inner wall faces. */
export function roomContainsPoint(room: Pick<MapRoom, 'position' | 'size' | 'cuts' | 'wallThickness'>, x: number, z: number, margin = 0): boolean {
  const outline = roomOutline(room);
  if (!pointInOutline(outline, x, z)) return false;
  const clearance = room.wallThickness + margin;
  return outline.every((start, index) => segmentDistance([x, z], start, outline[(index + 1) % outline.length]) >= clearance - 1e-6);
}

/** Nearest point that satisfies roomContainsPoint, falling back to the input when the room is too tight. */
export function clampPointIntoRoom(
  room: Pick<MapRoom, 'position' | 'size' | 'cuts' | 'wallThickness'>,
  x: number,
  z: number,
  margin = 0
): Point {
  if (roomContainsPoint(room, x, z, margin)) return [x, z];
  const outline = roomOutline(room);
  const push = room.wallThickness + margin + 0.01;
  let best: Point | null = null;
  let bestDistance = Infinity;
  const consider = (candidate: Point) => {
    const distance = Math.hypot(candidate[0] - x, candidate[1] - z);
    if (distance < bestDistance && roomContainsPoint(room, candidate[0], candidate[1], margin)) {
      best = candidate;
      bestDistance = distance;
    }
  };
  for (let index = 0; index < outline.length; index += 1) {
    const start = outline[index];
    const end = outline[(index + 1) % outline.length];
    const [px, pz] = closestOnSegment([x, z], start, end);
    const inward = inwardNormal(outline, start, end);
    consider([px + inward[0] * push, pz + inward[1] * push]);
    // Concave corners need both walls' clearance at once.
    for (let other = 0; other < outline.length; other += 1) {
      if (other === index) continue;
      const otherInward = inwardNormal(outline, outline[other], outline[(other + 1) % outline.length]);
      consider([px + (inward[0] + otherInward[0]) * push, pz + (inward[1] + otherInward[1]) * push]);
    }
  }
  return best ?? [x, z];
}

export interface RoomOutlineEdge {
  start: Point;
  end: Point;
  /** Unit normal pointing into the room. */
  inward: Point;
  /** Cardinal wall whose finish this edge uses. */
  surface: RoomWall;
  /** True when the edge lies on the bounding wall that owns door/window openings. */
  bounding: boolean;
}

export function roomOutlineEdges(room: Pick<MapRoom, 'position' | 'size' | 'cuts'>): RoomOutlineEdge[] {
  const outline = roomOutline(room);
  const halfWidth = room.size[0] / 2;
  const halfDepth = room.size[2] / 2;
  return outline.map((start, index) => {
    const end = outline[(index + 1) % outline.length];
    const inward = inwardNormal(outline, start, end);
    // The room lies south of a north wall, so a +Z inward normal is a "north" surface.
    const surface: RoomWall = Math.abs(inward[1]) >= Math.abs(inward[0])
      ? (inward[1] > 0 ? 'north' : 'south')
      : (inward[0] < 0 ? 'east' : 'west');
    const coordinate = surface === 'north' || surface === 'south' ? start[1] - room.position[2] : start[0] - room.position[0];
    const boundary = surface === 'north' ? -halfDepth : surface === 'south' ? halfDepth : surface === 'east' ? halfWidth : -halfWidth;
    const axisAligned = Math.abs(inward[0]) < 1e-6 || Math.abs(inward[1]) < 1e-6;
    return { start, end, inward, surface, bounding: axisAligned && Math.abs(coordinate - boundary) < 1e-6 };
  });
}

/** Wall-local interval [uMin, uMax] of a cardinal wall left after corner cuts (u = x for north/south, z for east/west). */
export function roomWallSpan(room: Pick<MapRoom, 'size' | 'cuts'>, wall: RoomWall): [number, number] {
  const horizontal = wall === 'north' || wall === 'south';
  const half = (horizontal ? room.size[0] : room.size[2]) / 2;
  const corners: [RoomCorner, RoomCorner] = wall === 'north' ? ['nw', 'ne'] : wall === 'south' ? ['sw', 'se'] : wall === 'east' ? ['ne', 'se'] : ['nw', 'sw'];
  const extent = (corner: RoomCorner) => {
    const cut = room.cuts?.find((item) => item.corner === corner);
    return cut ? (horizontal ? cut.x : cut.z) : 0;
  };
  return [-half + extent(corners[0]), half - extent(corners[1])];
}

function inwardNormal(outline: Point[], start: Point, end: Point): Point {
  const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
  const normal: Point = [-(end[1] - start[1]) / length, (end[0] - start[0]) / length];
  const mid: Point = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  return pointInOutline(outline, mid[0] + normal[0] * 0.01, mid[1] + normal[1] * 0.01) ? normal : [-normal[0], -normal[1]];
}

function pointInOutline(points: Point[], x: number, z: number): boolean {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const [xi, zi] = points[index];
    const [xj, zj] = points[previous];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function closestOnSegment(point: Point, start: Point, end: Point): Point {
  const dx = end[0] - start[0];
  const dz = end[1] - start[1];
  const lengthSquared = dx * dx + dz * dz;
  const amount = lengthSquared <= 1e-9 ? 0 : Math.min(1, Math.max(0, ((point[0] - start[0]) * dx + (point[1] - start[1]) * dz) / lengthSquared));
  return [start[0] + dx * amount, start[1] + dz * amount];
}

function segmentDistance(point: Point, start: Point, end: Point): number {
  const [x, z] = closestOnSegment(point, start, end);
  return Math.hypot(point[0] - x, point[1] - z);
}
