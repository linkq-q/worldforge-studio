import { getSpawnPoints, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { mapGuidePolyline } from '../shared/mapGuide';
import { manduckWaterTest, type ManduckZone } from '../shared/manduckPlan';
import { crossesFloorBox, indoorFurnitureClearance, type FloorBox } from './manduckFurnish';

type Point = [number, number];

// The same search order for every call, with no random draws from the planner.
const offsets: Point[] = [];
for (let i = -24; i <= 24; i++) for (let j = -24; j <= 24; j++) {
  if (i * i + j * j <= 24 * 24) offsets.push([i / 8, j / 8]);
}
offsets.sort(([x, z], [u, v]) => x * x + z * z - u * u - v * v);
const wider:Point[]=offsets.map(([x,z])=>[x*2,z*2]);

/** Return a ground-level center within 3 m (6 m for a medium flight blocker), preserving the prop's full footprint. */
export function findLooseSite(
  map: EditableMap, box: FloorBox, height: number, blocked: FloorBox[], spawn?: Point, zone?: ManduckZone, flightBlocker=false
): Point | undefined {
  const { dx, dz } = box;
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const indoors = room ? indoorFurnitureClearance(room) : undefined;
  const ground = room?.position[1] ?? sampleTerrainHeight(map, box.x, box.z);
  const starts = spawn ? [spawn] : getSpawnPoints(map).map(([x, , z]) => [x, z]);
  const { boundaries, wet } = manduckWaterTest(map);
  const lanes = map.guides.map(g => ({ line: mapGuidePolyline(g, 48), radius: Math.max(g.width / 2, .75) }));
  const reach=flightBlocker?6.18:3.18;
  const nearby = blocked.filter(b =>
    Math.abs(box.x - b.x) < dx + b.dx + reach && Math.abs(box.z - b.z) < dz + b.dz + reach
  );
  candidate: for (const [u, v] of (flightBlocker?wider:offsets)) {
    const x = box.x + u, z = box.z + v;
    if (zone && (Math.abs(x - zone.x) + dx > zone.width / 2 || Math.abs(z - zone.z) + dz > zone.depth / 2)) continue;
    if (Math.abs(x) + dx > map.box.size[0] / 2 - .1 || Math.abs(z) + dz > map.box.size[2] / 2 - .1) continue;
    if (starts.some(([a, b]) => Math.abs(a - x) < dx + 1 && Math.abs(b - z) < dz + 1)) continue;
    const y = room?.position[1] ?? sampleTerrainHeight(map, x, z);
    if (Math.abs(y - ground) > .32) continue;
    if (nearby.some(b => Math.abs(x - b.x) < dx + b.dx + .18 && Math.abs(z - b.z) < dz + b.dz + .18 &&
      (b.ceiling === undefined || y + height + .15 > b.ceiling))) continue;
    if (lanes.some(({ line, radius }) => line.some((p, i) =>
      i > 0 && crossesFloorBox(x, z, dx + radius, dz + radius, line[i - 1], p)))) continue;
    if (indoors) {
      if (indoors(x, z, dx, dz, height)) return [x, z];
      continue;
    }
    if (boundaries.some(line =>
      line.some((p, i) => crossesFloorBox(x, z, dx, dz, line[(i || line.length) - 1], p)))) continue;
    let low = y, high = y;
    for (const a of [-dx, 0, dx]) for (const b of [-dz, 0, dz]) {
      if (wet(x + a, z + b)) continue candidate;
      const h = sampleTerrainHeight(map, x + a, z + b);
      low = Math.min(low, h);
      high = Math.max(high, h);
    }
    if (high - low <= .32 && high <= ground + .32 && low >= ground - .32) return [x, z];
  }
}
