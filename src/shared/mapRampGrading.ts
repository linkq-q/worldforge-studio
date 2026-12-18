import { getMapPlayerMetrics, sampleTerrainHeight, terrainPointAt, type EditableMap, type MapObjectAabb } from './map';
import { foundationWalkHeight, normalizeMapFoundation, type MapFoundation } from './mapFoundation';
import { distanceToWater } from './mapWater';
import { isTerraceTerrain, terraceVertexLevel } from './terrainTerrace';
import type { Vec3 } from './protocol';

interface Flight {
  referenceId: string;
  position: Vec3;
  rotationY: number;
  name: string;
  foundation?: MapFoundation;
}

/** Generation only. Change the new slots in place and return one exact height-field snapshot
 * for the same transaction. Never brush a whole disk around either end of a narrow flight. */
export function gradeOutdoorFlights(
  map: EditableMap,
  flights: Flight[],
  boxes: MapObjectAabb[],
  maxAngle: number,
  notes: string[]
) {
  const { resolutionX: nx, resolutionZ: nz } = map.terrain;
  const stepX = map.box.size[0] / (nx - 1),
    stepZ = map.box.size[2] / (nz - 1);
  const cell = Math.max(stepX, stepZ);
  const terrace = isTerraceTerrain(map);
  const apron = Math.max(0.7, getMapPlayerMetrics(map).radius + 0.25);
  const tan = Math.tan((maxAngle * Math.PI) / 180);
  let terrain = map.terrain;
  for (const flight of flights) {
    const f = flight.foundation;
    if (!f || f.walkSurface !== 'continuous' || f.support !== 'solid' || f.top === 'level') continue;
    const half = f.depth / 2,
      radius = f.width / 2;
    const [cx, cy, cz] = flight.position;
    const ux = Math.sin(flight.rotationY),
      uz = Math.cos(flight.rotationY);
    const oldLow = cy + foundationWalkHeight(f, 0, -half),
      oldHigh = cy + foundationWalkHeight(f, 0, half);
    if (oldHigh - oldLow < 0.1) continue;
    const pad = Math.min(2, Math.max(cell, apron));
    // Steep merging can affect a neighbour one cell away, then a two-vertex island can merge.
    const range = half + radius + pad + cell * 3;
    const near = boxes.filter(
      (b) =>
        b.objectId !== flight.referenceId &&
        b.min[0] <= cx + range &&
        b.max[0] >= cx - range &&
        b.min[2] <= cz + range &&
        b.max[2] >= cz - range
    );
    const protectedAt = (x: number, z: number, margin: number) =>
      near.some(
        (b) => x >= b.min[0] - margin && x <= b.max[0] + margin && z >= b.min[2] - margin && z <= b.max[2] + margin
      ) || distanceToWater(map, x, z) <= (margin ? Math.hypot(stepX, stepZ) : 0);
    const endHeight = (sign: number, old: number) => {
      const x = cx + sign * ux * (half + apron),
        z = cz + sign * uz * (half + apron);
      if (protectedAt(x, z, 0)) return old;
      const y = sampleTerrainHeight(map, x, z);
      return Math.abs(y - old) <= 0.51 ? y : old;
    };
    let low = endHeight(-1, oldLow),
      high = endHeight(1, oldHigh);
    if (high - low < 0.1 || high - low > f.depth * tan + 1e-6) {
      low = oldLow;
      high = oldHigh;
    }
    const slope = (high - low) / f.depth;
    if (low !== oldLow || high !== oldHigh) {
      flight.position = [cx, f.top === 'steps' ? low : (low + high) / 2, cz];
      const stepCount = Math.min(24, Math.max(2, Math.round((high - low) / 0.2) + 1));
      flight.foundation = normalizeMapFoundation({
        ...f,
        slope,
        maxThickness: high - low + 0.6,
        stepCount,
        stepHeight: (high - low) / (stepCount - 1)
      });
      notes.push(`${flight.name} 地面端按实际标高对齐（${low.toFixed(2)} 至 ${high.toFixed(2)} 米）。`);
    }
    // Only ground-connected flights may touch terrain. A crossing or elevated walkway remains intact.
    const lowGround =
      Math.abs(low - sampleTerrainHeight(map, cx - ux * (half + apron), cz - uz * (half + apron))) <= 0.11;
    const highGround =
      Math.abs(high - sampleTerrainHeight(map, cx + ux * (half + apron), cz + uz * (half + apron))) <= 0.11;
    if ((!lowGround && !highGround) || cell > 2 || f.depth > 128) continue;
    const x0 = Math.max(0, Math.floor((cx - range) / stepX + (nx - 1) / 2)),
      x1 = Math.min(nx - 1, Math.ceil((cx + range) / stepX + (nx - 1) / 2));
    const z0 = Math.max(0, Math.floor((cz - range) / stepZ + (nz - 1) / 2)),
      z1 = Math.min(nz - 1, Math.ceil((cz + range) / stepZ + (nz - 1) / 2));
    const ocean = Math.max(-Infinity, ...map.waterBodies.filter((w) => w.type === 'ocean').map((w) => w.level));
    const coast = (ix: number, iz: number, goal: number) => {
      if (ocean === -Infinity) return false;
      if (goal <= ocean + 0.02) return true;
      // The adjacent cells share this vertex, including their sloping or chamfered coastline.
      for (let z = Math.max(0, iz - 1); z <= Math.min(nz - 1, iz + 1); z++)
        for (let x = Math.max(0, ix - 1); x <= Math.min(nx - 1, ix + 1); x++) {
          if ((terrace ? terraceVertexLevel(terrain, x, z) + 0.5 : terrain.heights[z * nx + x]) <= ocean + 0.02)
            return true;
        }
      return false;
    };
    const changes = new Map<number, number>();
    for (let iz = z0; iz <= z1; iz++)
      for (let ix = x0; ix <= x1; ix++) {
        const [x, , z] = terrainPointAt(map, ix, iz);
        const across = (x - cx) * uz - (z - cz) * ux;
        const along = (x - cx) * ux + (z - cz) * uz;
        if (Math.abs(across) > radius + 1e-6 || Math.abs(along) > half + pad + 1e-6) continue;
        const index = iz * nx + ix,
          raw = terrain.heights[index];
        const surface = terrace ? Math.floor(raw) + 0.5 : raw;
        let goal: number;
        if (along < -half || along > half) {
          if (along < 0 ? !lowGround : !highGround) continue;
          goal = along < 0 ? low : high;
          if (Math.abs(goal - surface) > 1.01) continue;
        } else {
          const ceiling = low + (along + half) * slope;
          goal = terrace ? Math.floor(ceiling - 0.5 + 0.01) + 0.5 : ceiling;
          if (goal >= surface - 0.01 || surface - goal > 2.01) continue;
        }
        if (Math.abs(surface - goal) < 0.01 || protectedAt(x, z, cell) || coast(ix, iz, goal)) continue;
        changes.set(index, terrace ? Math.floor(goal) : goal);
      }
    if (!changes.size) continue;
    const trial = { ...terrain, heights: terrain.heights.slice() };
    for (const [i, h] of changes) trial.heights[i] = h;
    // Terrace levels can merge neighbouring shelves. Reject spillover instead of widening the cut.
    let safe = true;
    if (terrace)
      for (let iz = z0; iz <= z1 && safe; iz++)
        for (let ix = x0; ix <= x1; ix++) {
          const level = terraceVertexLevel(trial, ix, iz);
          if (level === terraceVertexLevel(terrain, ix, iz)) continue;
          const [x, , z] = terrainPointAt(map, ix, iz);
          if (
            Math.abs((x - cx) * uz - (z - cz) * ux) > radius + 1e-6 ||
            Math.abs((x - cx) * ux + (z - cz) * uz) > half + pad + 1e-6 ||
            protectedAt(x, z, cell) ||
            coast(ix, iz, level + 0.5)
          ) {
            safe = false;
            break;
          }
        }
    if (!safe) continue;
    terrain = trial;
    notes.push(`${flight.name} 在坡宽内局部整平 ${changes.size} 个地形点。`);
  }
  return terrain === map.terrain ? undefined : terrain;
}
