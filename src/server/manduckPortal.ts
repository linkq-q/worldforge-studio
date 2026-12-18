import type { EditableMap } from '../shared/map';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import type { ManduckZone } from '../shared/manduckPlan';
import { roomContainsPoint } from '../shared/roomOutline';
import type { FloorBox } from './manduckFurnish';

type Point = [number, number];

/** Only for implicit ground-floor anchors. Reserved walking spaces are not obstacles. */
export function portalFor(
  zone: ManduckZone, center: Point, toward: Point, occupied: FloorBox[], room: NonNullable<EditableMap['room']>
): Point | undefined {
  const { radius, height } = MANDUCK_STANDING;
  const floor = room.position[1];
  if (Math.abs(zone.y - floor) > .05 || room.size[1] - room.wallThickness < height) return;
  const [cx, cz] = center;
  const near = occupied.filter(b => (b.ceiling === undefined || b.ceiling < floor + height) &&
    Math.abs(b.x - cx) <= b.dx + 3 + 3 * radius && Math.abs(b.z - cz) <= b.dz + 3 + 3 * radius);
  const free = (x: number, z: number) => roomContainsPoint(room, x, z, radius) &&
    !near.some(b => Math.abs(x - b.x) < b.dx + radius && Math.abs(z - b.z) < b.dz + radius);
  const inside = (x: number, z: number) =>
    Math.abs(x - zone.x) <= zone.width / 2 && Math.abs(z - zone.z) <= zone.depth / 2;
  if (inside(cx, cz) && free(cx, cz)) return [cx, cz];

  // Search at 12.5 cm intervals. Prefer the nearest site with a clear first stride.
  let best: Point | undefined, distance = Infinity, remaining = Infinity;
  for (let i = -24; i <= 24; i++) for (let j = -24; j <= 24; j++) {
    const d = i*i + j*j;
    if (d > 24*24 || d > distance) continue;
    const x = cx + i/8, z = cz + j/8;
    if (!inside(x, z) || !free(x, z)) continue;
    const dx = toward[0] - x, dz = toward[1] - z, length = Math.hypot(dx, dz);
    if (distance === d && length >= remaining) continue;
    if (length) {
      const step = Math.min(radius, length / 2) / length;
      if (!free(x + dx*step, z + dz*step) || !free(x + dx*2*step, z + dz*2*step)) continue;
    }
    best = [x, z];
    distance = d;
    remaining = length;
  }
  return best;
}
