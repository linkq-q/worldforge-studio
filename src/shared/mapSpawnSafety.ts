import {
  PLAYER_MAX_WALKABLE_SLOPE,
  getMapPlayerMetrics,
  getMapBounds,
  getMapObjectAabbs,
  getRoomShellAabbs,
  getTerrainCliffAabbs,
  sampleTerrainHeight,
  type EditableMap
} from './map';
import { terrainSlopeDegrees } from './mapTerrainAnalysis';
import { distanceToWater, isPointInsideWaterBody } from './mapWater';
import { isPointInsidePlayableArea } from './mapLayout';
import { roomContainsPoint } from './roomOutline';

/** footY defaults to the terrain; pass a deck height to test a spawn standing on a raised floor. */
export function isSpawnPositionSafe(map: EditableMap, x: number, z: number, footY?: number): boolean {
  const bounds = getMapBounds(map);
  const { radius, height } = getMapPlayerMetrics(map);
  const terrainY = sampleTerrainHeight(map, x, z);
  const feet = footY ?? terrainY;
  const onTerrain = feet <= terrainY + 0.1;
  if (x < bounds.minX + radius || x > bounds.maxX - radius) return false;
  if (z < bounds.minZ + radius || z > bounds.maxZ - radius) return false;
  if (!isPointInsidePlayableArea(map.layout, map.box.size, x, z)) return false;
  if (map.sceneMode === 'indoor' && map.room?.cuts?.length && !roomContainsPoint(map.room, x, z, radius)) return false;
  for (let index = 0; index < 8; index += 1) {
    const angle = index / 8 * Math.PI * 2;
    if (!isPointInsidePlayableArea(
      map.layout,
      map.box.size,
      x + Math.cos(angle) * radius,
      z + Math.sin(angle) * radius
    )) return false;
  }
  if (onTerrain && map.waterBodies.length) {
    // Shore clearance is horizontal. Low, flat islands can be entirely dry even
    // when their elevation above sea level is less than the character radius.
    const margin = radius + 0.2;
    if (distanceToWater(map, x, z) <= margin) return false;
    for (const sea of map.waterBodies) {
      if (sea.type !== 'ocean') continue;
      if (isPointInsideWaterBody(sea, x, z, map)) return false;
      for (let i = 0; i < 16; i++) {
        const angle = i * Math.PI / 8;
        const dx = Math.cos(angle), dz = Math.sin(angle);
        if (isPointInsideWaterBody(sea, x + dx * radius, z + dz * radius, map) ||
            isPointInsideWaterBody(sea, x + dx * margin, z + dz * margin, map)) return false;
      }
    }
  }
  if (onTerrain && terrainSlopeDegrees(map, x, z) > PLAYER_MAX_WALKABLE_SLOPE) return false;
  const roomWalls = getRoomShellAabbs(map).filter((obstacle) => (
    !obstacle.objectId.includes(':floor:') && !obstacle.objectId.includes(':ceiling:')
  ));
  const objects = getMapObjectAabbs(map);
  // Off the terrain the feet need a floor: some object top within step height of footY.
  if (!onTerrain && !objects.some((box) => (
    x >= box.min[0] && x <= box.max[0] && z >= box.min[2] && z <= box.max[2] && Math.abs(box.max[1] - 0.05 - feet) <= 0.35
  ))) return false;
  return ![...objects, ...getTerrainCliffAabbs(map), ...roomWalls].some((obstacle) => {
    // Floors under the feet and decks above the head do not block.
    if (obstacle.max[1] <= feet + 0.35 || obstacle.min[1] >= feet + height) return false;
    const closestX = clamp(x, obstacle.min[0], obstacle.max[0]);
    const closestZ = clamp(z, obstacle.min[2], obstacle.max[2]);
    return Math.hypot(x - closestX, z - closestZ) < radius + 0.1;
  });
}

export function findSafeSpawnPosition(map: EditableMap, requestedX: number, requestedZ: number): [number, number] {
  const bounds = getMapBounds(map);
  const { radius: playerRadius } = getMapPlayerMetrics(map);
  const terrainStep = Math.max(
    1,
    Math.min(
      map.box.size[0] / Math.max(1, map.terrain.resolutionX - 1),
      map.box.size[2] / Math.max(1, map.terrain.resolutionZ - 1)
    )
  );
  const maxRadius = Math.min(map.box.size[0], map.box.size[2]) / 3;
  for (let radius = 0; radius <= maxRadius; radius += terrainStep) {
    const candidateCount = radius === 0 ? 1 : Math.max(8, Math.ceil(Math.PI * 2 * radius / terrainStep));
    for (let index = 0; index < candidateCount; index += 1) {
      const angle = candidateCount === 1 ? 0 : index / candidateCount * Math.PI * 2;
      const x = clamp(
        requestedX + Math.cos(angle) * radius,
        bounds.minX + playerRadius,
        bounds.maxX - playerRadius
      );
      const z = clamp(
        requestedZ + Math.sin(angle) * radius,
        bounds.minZ + playerRadius,
        bounds.maxZ - playerRadius
      );
      if (isSpawnPositionSafe(map, x, z)) return [x, z];
    }
  }
  return [
    clamp(requestedX, bounds.minX + playerRadius, bounds.maxX - playerRadius),
    clamp(requestedZ, bounds.minZ + playerRadius, bounds.maxZ - playerRadius)
  ];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
