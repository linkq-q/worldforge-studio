import type { EditableMap, MapObjectAabb } from './map';
import { buildManduckProbe, withWalkGeometry } from './manduckCirculation';
import { MANDUCK_STANDING } from './manduckGameplay';
import type { Vec3 } from './protocol';

export function targetPlayers(value?: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 16 ? value : 8;
}

// A conservative proxy for standing space beside cover. Test clear approach and
// headroom, not the number of model meshes or the number of individual chairs.
// A spot is not a guarantee that a moving hunter will fail to notice the player.
export function measureCoverReserve(
  map: EditableMap,
  boxes: MapObjectAabb[],
  eligible: Set<string>,
  wet: (x: number, z: number) => boolean,
  zoneAt: (p: Vec3) => string | undefined,
  target?: number
) {
  const players = targetPlayers(target),
    hiders = players - 1,
    r = MANDUCK_STANDING.radius;
  const { probe } = buildManduckProbe(map, withWalkGeometry(map, boxes), wet);
  const selected: Vec3[] = [],
    used = new Set<string>(),
    zones = new Set<string>();
  const outsideSpawn = (p: Vec3) =>
    !map.spawnPoints?.some((s) => Math.hypot(s[0] - p[0], s[1] - p[1], s[2] - p[2]) < 1.6);
  const approach = ([x, y, z]: Vec3, nx: number, nz: number) => {
    for (const [u, v] of [
      [nx, nz],
      [nz, -nx],
      [-nz, nx]
    ]) {
      if ([0.45, 0.95].every((d) => probe(x + u * d, z + v * d).layers.some((layer) => Math.abs(layer.y - y) < 0.25)))
        return true;
    }
    return false;
  };
  for (const { min, max, objectId } of boxes) {
    if (!eligible.has(objectId) || used.has(objectId) || max[1] - min[1] < 0.7) continue;
    for (const [nx, nz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ]) {
      const axis = nx ? 2 : 0;
      if (max[axis] - min[axis] < 2 * r) continue;
      const x = nx ? (nx > 0 ? max[0] : min[0]) + nx * (r + 0.16) : (max[0] + min[0]) / 2;
      const z = nz ? (nz > 0 ? max[2] : min[2]) + nz * (r + 0.16) : (max[2] + min[2]) / 2;
      const layer = probe(x, z).layers.find(
        (l) => !l.stair && !l.flight && min[1] <= l.y + 0.45 && max[1] >= l.y + 0.95
      );
      if (!layer) continue;
      const p: Vec3 = [x, layer.y, z];
      const zone = zoneAt(p);
      if (
        !zone ||
        !outsideSpawn(p) ||
        selected.some((q) => Math.hypot(x - q[0], p[1] - q[1], z - q[2]) < 2) ||
        !approach(p, nx, nz)
      )
        continue;
      used.add(objectId);
      selected.push(p);
      zones.add(zone);
      break;
    }
  }
  return { players, hiders, spaces: selected.length, zones: zones.size, margin: selected.length - hiders };
}
