import {
  firstMapRayHitDistance, getMapObjectAabbs, getMapPlayerMetrics, getObjectWorldTransforms,
  getSpawnPoints, sampleTerrainHeight, type EditableMap
} from './map';
import type { Vec3 } from './protocol';
import { isPerimeterId } from './manduckPerimeter';

// Game defaults from hAIde-seek's DEFAULT_PLAYER_BODY, in metres.
export const MANDUCK_STANDING = { height: 1.8, radius: 0.45, eyeHeight: 1.55 } as const;

type Probe = { x: number; z: number; meanMeters: number; longestMeters: number; toward: [number, number] };
export interface ManduckGameplay {
  spawn: Probe | null;
  mostOpen: Probe | null;
  nearbySameAsset: number;
  visibleModels: number;
  peerRadiusMeters: number;
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Horizontal collider rays at standing eye height. Neither optical visibility nor proof of navigability. */
export function measureManduckGameplay(
  map: EditableMap,
  placeholderDimensions?: ReadonlyMap<string, Vec3>,
  fitToDimensionsObjectIds?: ReadonlySet<string>,
  player: Pick<ReturnType<typeof getMapPlayerMetrics>, 'eyeHeight' | 'height'> = getMapPlayerMetrics(map)
): ManduckGameplay | undefined {
  if (map.world || map.sceneMode === 'mixed' || map.objects.length > 2048) return;
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const [cx, floor, cz] = room?.position ?? [0, 0, 0];
  const [width, , depth] = room?.size ?? map.box.size;
  const { eyeHeight, height } = player;
  const preview = manduckPreviewMap(map, placeholderDimensions, fitToDimensionsObjectIds);
  const objects = preview.objects;
  const boxes = getMapObjectAabbs(preview);
  if (boxes.length > 8192) return;
  function probe(x: number, y: number, z: number): Probe | null {
    const origin: Vec3 = [x, y + eyeHeight, z];
    if (Math.abs(x - cx) >= width / 2 || Math.abs(z - cz) >= depth / 2
      || boxes.some(b => origin.every((v, i) => v >= b.min[i] && v <= b.max[i]))) return null;
    let sum = 0, longest = 0;
    let toward: [number, number] = [x, z];
    const rays = 16;
    for (let i = 0; i < rays; i++) {
      const angle = i * 2 * Math.PI / rays, dx = Math.cos(angle), dz = Math.sin(angle);
      const limit = Math.min((width / 2 - Math.sign(dx) * (x - cx)) / Math.abs(dx),
        (depth / 2 - Math.sign(dz) * (z - cz)) / Math.abs(dz));
      const distance = firstMapRayHitDistance(origin, [dx, 0, dz], preview, limit, boxes) ?? limit;
      sum += distance;
      if (distance > longest) {
        longest = distance;
        toward = [round(x + dx * distance), round(z + dz * distance)];
      }
    }
    return { x: round(x), z: round(z), meanMeters: round(sum / rays), longestMeters: round(longest), toward };
  }

  const spawn = probe(...getSpawnPoints(preview)[0]);
  let mostOpen = spawn;
  for (const u of [-0.25, 0, 0.25]) for (const v of [-0.25, 0, 0.25]) {
    const x = cx + width * u, z = cz + depth * v;
    const point = probe(x, room ? floor : sampleTerrainHeight(preview, x, z), z);
    if (point && (!mostOpen || point.meanMeters > mostOpen.meanMeters)) mostOpen = point;
  }

  // Same-model neighbours indicate repetition only. Crops and buildings may not be playable disguises.
  const world = getObjectWorldTransforms(preview);
  const families = new Map<string, Vec3[]>();
  let visibleModels = 0, nearbySameAsset = 0;
  const peerRadiusMeters = round(height * 3);
  for (const o of objects) {
    if (!o.visible || !o.assetId || o.foundation || isPerimeterId(o.id)) continue;
    const peers = families.get(o.assetId) ?? [];
    peers.push(world.get(o.id)!.position);
    families.set(o.assetId, peers);
    visibleModels++;
  }
  for (const peers of families.values()) {
    for (const p of peers) {
      if (peers.some(q => q !== p && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) <= peerRadiusMeters)) nearbySameAsset++;
    }
  }
  return { spawn, mostOpen, nearbySameAsset, visibleModels, peerRadiusMeters };
}

/** Discovery placeholders carry declared dimensions instead of unit cubes so collider rays see their real size. */
export function manduckPreviewMap(
  map: EditableMap,
  placeholderDimensions?: ReadonlyMap<string, Vec3>,
  fitToDimensionsObjectIds?: ReadonlySet<string>
): EditableMap {
  const objects = map.objects.map(o => {
    const size = o.assetId && placeholderDimensions?.get(o.assetId);
    return size && !fitToDimensionsObjectIds?.has(o.id) && o.transform.size.every(v => Math.abs(v - 1) <= 0.05)
      ? { ...o, transform: { ...o.transform, size } } : o;
  });
  return { ...map, objects };
}

export function formatManduckGameplay(report: ManduckGameplay): string {
  const { spawn, mostOpen, nearbySameAsset, visibleModels, peerRadiusMeters } = report;
  const entry = spawn
    ? `出生点眼高平均视距约 ${spawn.meanMeters} 米，朝 (${spawn.toward.join(', ')}) 最远约 ${spawn.longestMeters} 米`
    : '出生点眼高采样受阻，请检查出生位置';
  const open = mostOpen && mostOpen !== spawn ? `。最开阔采样点 (${mostOpen.x}, ${mostOpen.z}) 平均约 ${mostOpen.meanMeters} 米` : '';
  return `${entry}${open}（碰撞盒估算）。${visibleModels} 件中有 ${nearbySameAsset} 件在 ${peerRadiusMeters} 米内有同款，仅供伪装布局参考。`;
}
