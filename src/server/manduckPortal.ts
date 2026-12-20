import type { EditableMap } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { ManduckZone } from '../shared/manduckPlan';
import { roomContainsPoint } from '../shared/roomOutline';
import type { FloorBox } from './manduckFurnish';

type Point = [number, number];

/** Only for implicit ground-floor anchors. Reserved walking spaces are not obstacles. */
export function portalFor(
  zone: ManduckZone,
  center: Point,
  toward: Point,
  occupied: FloorBox[],
  room: NonNullable<EditableMap['room']>
): Point | undefined {
  const { radius, height } = MANDUCK_STANDING;
  const floor = room.position[1];
  if (Math.abs(zone.y - floor) > 0.05 || room.size[1] - room.wallThickness < height) return;
  const [cx, cz] = center;
  const near = occupied.filter(
    (b) =>
      (b.ceiling === undefined || b.ceiling < floor + height) &&
      Math.abs(b.x - cx) <= b.dx + 3 + 3 * radius &&
      Math.abs(b.z - cz) <= b.dz + 3 + 3 * radius
  );
  const free = (x: number, z: number) =>
    roomContainsPoint(room, x, z, radius) &&
    !near.some((b) => Math.abs(x - b.x) < b.dx + radius && Math.abs(z - b.z) < b.dz + radius);
  const inside = (x: number, z: number) =>
    Math.abs(x - zone.x) <= zone.width / 2 && Math.abs(z - zone.z) <= zone.depth / 2;
  if (inside(cx, cz) && free(cx, cz)) return [cx, cz];

  // Search at 12.5 cm intervals. Prefer the nearest site with a clear first stride.
  let best: Point | undefined,
    distance = Infinity,
    remaining = Infinity;
  for (let i = -24; i <= 24; i++)
    for (let j = -24; j <= 24; j++) {
      const d = i * i + j * j;
      if (d > 24 * 24 || d > distance) continue;
      const x = cx + i / 8,
        z = cz + j / 8;
      if (!inside(x, z) || !free(x, z)) continue;
      const dx = toward[0] - x,
        dz = toward[1] - z,
        length = Math.hypot(dx, dz);
      if (distance === d && length >= remaining) continue;
      if (length) {
        const step = Math.min(radius, length / 2) / length;
        if (!free(x + dx * step, z + dz * step) || !free(x + dx * 2 * step, z + dz * 2 * step)) continue;
      }
      best = [x, z];
      distance = d;
      remaining = length;
    }
  return best;
}

/** Route an implicit indoor leg through the shared frontage. Crossing the
 * narrow zone on its own axis leaves the middle of adjacent rooms usable.
 * Keep both planned points and never replace the author's own route. */
export function sharedFrontage(
  a: ManduckZone,
  b: ManduckZone,
  p: Point,
  q: Point,
  width: number,
  occupied: FloorBox[],
  room: NonNullable<EditableMap['room']>,
  fromWatch = false
): Point | undefined {
  const floor = room.position[1];
  const descending = fromWatch && a.y > floor + 2;
  if (
    (!descending && Math.abs(a.y - floor) > 0.1) ||
    Math.abs(b.y - floor) > 0.1 ||
    Math.min(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1])) < width
  )
    return;
  const r = Math.max(width / 2, MANDUCK_STANDING.radius);
  const inside = (u: ManduckZone, k: Point) =>
    Math.abs(u.x - k[0]) <= u.width / 2 - r && Math.abs(u.z - k[1]) <= u.depth / 2 - r;
  if (!inside(a, p) || !inside(b, q)) return;
  const nearX = Math.abs(Math.abs(a.x - b.x) - (a.width + b.width) / 2) < 0.32;
  const nearZ = Math.abs(Math.abs(a.z - b.z) - (a.depth + b.depth) / 2) < 0.32;
  if (nearX === nearZ) return;
  const axis = nearX ? 1 : 0;
  const valid = (t: number) =>
    [a, b].every((u) => Math.abs(t - (axis ? u.z : u.x)) <= (axis ? u.depth : u.width) / 2 - r);
  const atP = !descending && valid(p[axis]),
    atQ = valid(q[axis]);
  // If both turns are arbitrary, a diagonal is still a good shortcut.
  if (atP === atQ) return;
  const turn: Point = nearX === atP ? [q[0], p[1]] : [p[0], q[1]];
  if (!roomContainsPoint(room, ...turn, r)) return;
  const clear = (v: Point) => {
    const x = (v[0] + turn[0]) / 2,
      z = (v[1] + turn[1]) / 2;
    const dx = Math.abs(v[0] - x) + MANDUCK_STANDING.radius,
      dz = Math.abs(v[1] - z) + MANDUCK_STANDING.radius;
    return !occupied.some(
      (o) =>
        (o.ceiling === undefined || o.ceiling < floor + MANDUCK_STANDING.height) &&
        Math.abs(o.x - x) < o.dx + dx &&
        Math.abs(o.z - z) < o.dz + dz
    );
  };
  if (clear(p) && clear(q)) return turn;
}
