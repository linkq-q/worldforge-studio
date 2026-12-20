import { buildRoomShellSegments, type MapObjectAabb, type MapRoom, type RoomWall } from '../shared/map';
import type { ManduckZone } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';

export interface HangingRequest {
  zone: string;
  assetId: string;
  wall?: RoomWall;
  count?: number;
}

// Use the same solid wall rectangles as the renderer. An adjacent wing,
// a diagonal cut and a painted-over opening are never a mounting surface.
export function hangingSites(
  room: MapRoom,
  zone: ManduckZone,
  req: HangingRequest,
  [width, height, depth]: Vec3,
  occupied: MapObjectAabb[]
) {
  const sites: { position: Vec3; rotationY: number }[] = [];
  if (width < 0.1 || height < 0.1 || depth <= 0 || depth > 0.85) return sites;
  const count = Math.min(3, Math.max(1, Math.floor(req.count ?? 1)));
  const candidates: {
    wall: string;
    rotationY: number;
    u: number;
    mid: number;
    span: number;
    cost: number;
    box: MapObjectAabb;
    position: Vec3;
  }[] = [];
  for (const s of buildRoomShellSegments({ room })) {
    if (
      s.rotationY !== undefined ||
      s.surface === 'floor' ||
      s.surface === 'ceiling' ||
      (req.wall && s.surface !== req.wall)
    )
      continue;
    const horizontal = s.surface === 'north' || s.surface === 'south';
    const rotationY =
      s.surface === 'north' ? 0 : s.surface === 'south' ? Math.PI : s.surface === 'east' ? -Math.PI / 2 : Math.PI / 2;
    const [x, , z] = s.center;
    const distance = horizontal ? Math.abs(z - zone.z) - zone.depth / 2 : Math.abs(x - zone.x) - zone.width / 2;
    if (distance > 1.25) continue;
    const mid = horizontal ? zone.x - room.position[0] : zone.z - room.position[2];
    const span = (horizontal ? zone.width : zone.depth) / 2;
    const lo = Math.max(s.uMin + 0.25, mid - span) + width / 2;
    const hi = Math.min(s.uMax - 0.25, mid + span) - width / 2;
    const minHeight = Math.max(zone.y + 2.05, room.position[1] + s.yMin + 0.15);
    const maxHeight = room.position[1] + s.yMax - height - 0.2;
    if (lo > hi || minHeight > maxHeight) continue;
    const y = Math.max(minHeight, Math.min(maxHeight, zone.y + Math.min(3.8, room.size[1] * 0.28)));
    const offset = (room.wallThickness + depth) / 2 + 0.015;
    const dx = horizontal ? width / 2 : depth / 2,
      dz = horizontal ? depth / 2 : width / 2;
    const slots = Math.min(50, Math.max(1, Math.ceil((hi - lo) / 0.65)));
    for (let i = 0; i <= slots; i++) {
      const u = lo + ((hi - lo) * i) / slots;
      const cx = horizontal ? room.position[0] + u : x + Math.sin(rotationY) * offset;
      const cz = horizontal ? z + Math.cos(rotationY) * offset : room.position[2] + u;
      const box = { objectId: 'wall', min: [cx - dx, y, cz - dz] as Vec3, max: [cx + dx, y + height, cz + dz] as Vec3 };
      const cost = Math.abs(u - mid) + Math.abs(y - zone.y - 2.7) * 3 + Math.max(0, distance);
      candidates.push({ wall: s.surface, rotationY, u, mid, span, cost, box, position: [cx, y, cz] as Vec3 });
    }
  }
  const fitted: typeof candidates = [];
  for (let k = 0; k < count; k++) {
    const score = (p: (typeof candidates)[number]) =>
      p.cost * 0.1 +
      Math.abs(p.u - p.mid - ((k - (count - 1) / 2) * 2 * p.span) / count) +
      (fitted.length && p.wall !== fitted[0].wall ? 20 : 0);
    const best = candidates
      .filter(
        (p) =>
          !occupied.some((b) => b.min.every((v, i) => v < p.box.max[i] + 0.16 && b.max[i] > p.box.min[i] - 0.16)) &&
          !fitted.some(
            (q) => Math.hypot(q.position[0] - p.position[0], q.position[2] - p.position[2]) < Math.max(4, width + 1.5)
          )
      )
      .sort((a, b) => score(a) - score(b))[0];
    if (!best) break;
    fitted.push(best);
    occupied.push(best.box);
    sites.push({ position: best.position, rotationY: best.rotationY });
  }
  return sites;
}
