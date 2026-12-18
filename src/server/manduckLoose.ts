import { getSpawnPoints, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { mapGuidePolyline } from '../shared/mapGuide';
import { waterBoundaryContainsPoint, waterBoundaryPoints } from '../shared/mapWater';
import { crossesFloorBox, type FloorBox } from './manduckFurnish';

type Point = [number, number];

// The same search order for every call, with no random draws from the planner.
const offsets: Point[] = [];
for (let i = -24; i <= 24; i++) for (let j = -24; j <= 24; j++) {
  if (i * i + j * j <= 24 * 24) offsets.push([i / 8, j / 8]);
}
offsets.sort(([x, z], [u, v]) => x * x + z * z - u * u - v * v);

/** Return a ground-level center within 3 m, preserving the prop's full footprint. */
export function findLooseSite(
  map: EditableMap, box: FloorBox, height: number, blocked: FloorBox[], spawn?: Point
): Point | undefined {
  const { dx, dz } = box;
  const ground = sampleTerrainHeight(map, box.x, box.z);
  const starts = spawn ? [spawn] : getSpawnPoints(map).map(([x, , z]) => [x, z]);
  const water = map.waterBodies.map(waterBoundaryPoints);
  const lanes = map.guides.map(g => ({ line: mapGuidePolyline(g, 48), radius: Math.max(g.width / 2, .75) }));
  const nearby = blocked.filter(b =>
    Math.abs(box.x - b.x) < dx + b.dx + 3.18 && Math.abs(box.z - b.z) < dz + b.dz + 3.18
  );
  for (const [u, v] of offsets) {
    const x = box.x + u, z = box.z + v;
    if (Math.abs(x) + dx > map.box.size[0] / 2 - .1 || Math.abs(z) + dz > map.box.size[2] / 2 - .1) continue;
    if (starts.some(([a, b]) => Math.abs(a - x) < dx + 1 && Math.abs(b - z) < dz + 1)) continue;
    const y = sampleTerrainHeight(map, x, z);
    if (Math.abs(y - ground) > .32) continue;
    if (nearby.some(b => Math.abs(x - b.x) < dx + b.dx + .18 && Math.abs(z - b.z) < dz + b.dz + .18 &&
      (b.ceiling === undefined || y + height + .15 > b.ceiling))) continue;
    if (lanes.some(({ line, radius }) => line.some((p, i) =>
      i > 0 && crossesFloorBox(x, z, dx + radius, dz + radius, line[i - 1], p)))) continue;
    if (water.some(line => waterBoundaryContainsPoint(line, x, z) ||
      line.some((p, i) => crossesFloorBox(x, z, dx, dz, line[(i || line.length) - 1], p)))) continue;
    let low = y, high = y;
    for (const a of [-dx, 0, dx]) for (const b of [-dz, 0, dz]) {
      const h = sampleTerrainHeight(map, x + a, z + b);
      low = Math.min(low, h);
      high = Math.max(high, h);
    }
    if (high - low <= .32 && high <= ground + .32 && low >= ground - .32) return [x, z];
  }
}
