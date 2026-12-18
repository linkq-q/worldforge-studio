import { getSpawnPoints, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { mapGuidePolyline } from '../shared/mapGuide';
import { waterBoundaryContainsPoint, waterBoundaryPoints } from '../shared/mapWater';
import { footprintClass } from '../shared/assetPlacementSize';
import { mediumRange, type ManduckZone } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';

type Point = [number, number];
export interface FurnishInput {
  zone: string;
  pattern?: 'stall' | 'aisle' | 'yard';
  items: string[];
  goods?: string[];
  count?: number;
}
export interface Furnishing {
  assetId: string;
  dimensions: Vec3;
}
export interface FloorBox {
  x: number;
  z: number;
  dx: number;
  dz: number;
  ceiling?: number;
}

// Separating-axis test against a guide segment widened by the reserved path radius.
function crosses(x: number, z: number, dx: number, dz: number, a: Point, b: Point) {
  const u = (b[0] - a[0]) / 2,
    v = (b[1] - a[1]) / 2;
  const ox = x - a[0] - u,
    oz = z - a[1] - v;
  return (
    Math.abs(ox) < dx + Math.abs(u) &&
    Math.abs(oz) < dz + Math.abs(v) &&
    Math.abs(ox * v - oz * u) <= dx * Math.abs(v) + dz * Math.abs(u)
  );
}

/** Reserve the entrances first. Try a bounded number of sites inside this zone only.
 * A rejected site consumes neither a model nor the player's object budget. */
export function furnishZone(
  map: EditableMap,
  zone: ManduckZone,
  candidates: Furnishing[],
  occupied: FloorBox[],
  pattern: FurnishInput['pattern'],
  requested: number,
  existing: number,
  spawn?: Point
) {
  const output: Array<{ assetId: string; position: Point; rotationY: number }> = [];
  const items = candidates.filter(
    ({ dimensions: [w, h, d] }) => w > 0 && h > 0 && d > 0 && footprintClass(w, d) === 'medium'
  );
  const limit = Math.min(64, requested, mediumRange(zone.target[1]).mediumMax - existing);
  if (!items.length || limit <= 0) return output;
  const water = map.waterBodies.map(waterBoundaryPoints);
  const lanes = map.guides.map((g) => ({ line: mapGuidePolyline(g, 48), radius: Math.max(g.width / 2, 0.75) }));
  const starts = spawn ? [spawn] : getSpawnPoints(map).map(([x, , z]) => [x, z]);
  const width = zone.width,
    depth = zone.depth;
  // Only recover a floor buried below the whole sampled terrain. A requested upper storey
  // must never fall back onto the ground just because no platform was built.
  let groundY = zone.y;
  if (sampleTerrainHeight(map, zone.x, zone.z) > zone.y + 1.25) {
    const levels: number[] = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      levels.push(sampleTerrainHeight(map, zone.x + i * width / 5, zone.z + j * depth / 5));
    }
    if (levels.every(y => y > zone.y + .65)) groundY = levels.sort((a, b) => a - b)[12];
  }
  const alongX = pattern === 'aisle' ? width < depth : width >= depth;
  const corridor = pattern === 'aisle' || pattern === 'stall';
  const clear = (x: number, z: number, dx: number, dz: number, height: number) => {
    if (corridor && (alongX ? Math.abs(z - zone.z) < dz + 1 : Math.abs(x - zone.x) < dx + 1))
      return false;
    if (
      Math.abs(x - zone.x) + dx > width / 2 ||
      Math.abs(z - zone.z) + dz > depth / 2 ||
      Math.abs(x) + dx > map.box.size[0] / 2 - 0.1 ||
      Math.abs(z) + dz > map.box.size[2] / 2 - 0.1
    )
      return false;
    const y = sampleTerrainHeight(map, x, z);
    if (
      occupied.some(
        (b) =>
          Math.abs(x - b.x) < dx + b.dx + 0.18 &&
          Math.abs(z - b.z) < dz + b.dz + 0.18 &&
          (b.ceiling === undefined || y + height + 0.15 > b.ceiling)
      )
    )
      return false;
    if (starts.some((p) => Math.abs(p[0] - x) < dx + 1 && Math.abs(p[1] - z) < dz + 1)) return false;
    if (
      lanes.some(({ line, radius }) =>
        line.some((p, i) => i > 0 && crosses(x, z, dx + radius, dz + radius, line[i - 1], p))
      )
    )
      return false;
    if (Math.abs(y - groundY) > 1.25) return false;
    for (const u of [-dx, 0, dx])
      for (const v of [-dz, 0, dz]) {
        if (
          Math.abs(sampleTerrainHeight(map, x + u, z + v) - y) > 0.32 ||
          water.some((p) => waterBoundaryContainsPoint(p, x + u, z + v))
        )
          return false;
      }
    return true;
  };
  const seed = Math.abs(map.seed + zone.id.charCodeAt(0));
  // A model's front is local +Z. Face the aisle or the nearest point on a real guide.
  const facing = (x: number, z: number) => {
    if (corridor) return alongX ? Math.atan2(0, zone.z - z) : Math.atan2(zone.x - x, 0);
    let best = Infinity, yaw = Math.atan2(zone.x - x, zone.z - z);
    for (const { line } of lanes) for (let i = 1; i < line.length; i++) {
      const [ax, az] = line[i - 1], u = line[i][0] - ax, v = line[i][1] - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * u + (z - az) * v) / (u * u + v * v || 1)));
      const dx = ax + t * u - x, dz = az + t * v - z;
      const distance = dx * dx + dz * dz;
      if (distance < best) {
        best = distance;
        yaw = Math.atan2(dx, dz);
      }
    }
    return yaw;
  };
  // Start a small group inside the activity area, then try staggered neighbours on its four sides.
  // Use the full rotated footprint for both the gap and every existing clearance check.
  const fraction = (n: number) => n - Math.floor(n);
  const initial = occupied.length;
  const groupGap = Math.min(6, .32 * Math.sqrt((width * depth) / (Math.ceil(limit / 3) + 1)));
  for (let trial = 0; trial < 288 && output.length < limit; trial++) {
    const item = items[(seed + output.length + Math.floor(trial / 7)) % items.length];
    const [w, h, d] = item.dimensions;
    const n = (seed % 8191) + trial, u = fraction(n * .754877666), v = fraction(n * .569840291);
    // Alternate pairs and trios so separate groups can break up different open pockets.
    const groupIndex = (output.length % 5) % 3;
    const anchor = groupIndex && trial % 7 !== 6 ? occupied[initial + output.length - groupIndex] : undefined;
    const inset = trial < 144 ? .68 : .94;
    let x = zone.x + (u - .5) * width * inset;
    let z = zone.z + (v - .5) * depth * inset;
    if (!anchor && trial < 192) {
      const gap = groupGap * (1 - trial / 192);
      if (occupied.some(p => p.ceiling === undefined && Math.hypot(
        Math.max(0, Math.abs(p.x - x) - p.dx), Math.max(0, Math.abs(p.z - z) - p.dz)
      ) < gap)) continue;
    }
    const face = facing(anchor?.x ?? x, anchor?.z ?? z);
    const angle = trial >= 192 && trial % 2
      ? Math.round(face / (Math.PI / 2)) * (Math.PI / 2)
      : face + (fraction(n * .414213562) - .5) * (pattern === 'aisle' ? .24 : .62);
    const yaw = Math.atan2(Math.sin(angle), Math.cos(angle));
    const c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));
    const dx = (w * c + d * s) / 2, dz = (w * s + d * c) / 2;
    if (anchor) {
      const side = trial % 2 ? 1 : -1;
      const gap = groupIndex === 1 ? .36 : 1.4;
      const horizontal = trial % 4 < 2;
      x = anchor.x + (horizontal ? side * (anchor.dx + dx + gap) : (u - .5) * (anchor.dx + dx));
      z = anchor.z + (horizontal ? (v - .5) * (anchor.dz + dz) : side * (anchor.dz + dz + gap));
    }
    if (trial < 128 && (Math.abs(x - zone.x) + dx > width / 2 - 1 || Math.abs(z - zone.z) + dz > depth / 2 - 1))
      continue;
    if (!clear(x, z, dx, dz, h)) continue;
    occupied.push({ x, z, dx, dz });
    output.push({ assetId: item.assetId, position: [x, z], rotationY: yaw });
  }
  // Find interior pockets missed by group trials. Rank actual metre-scale sites by free
  // space, then test the full footprint against all reservations, including earlier picks.
  if (output.length < limit) {
    const sites: Array<{ x: number; z: number; clearance: number }> = [];
    const columns = Math.min(40, Math.ceil(width)), rows = Math.min(40, Math.ceil(depth));
    const minHalf = Math.min(...items.map(({ dimensions: [w, , d] }) => Math.min(w, d))) / 2;
    for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
      const x = zone.x + ((i + .5) / columns - .5) * width;
      const z = zone.z + ((j + .5) / rows - .5) * depth;
      const edge = Math.min(width / 2 - Math.abs(x - zone.x), depth / 2 - Math.abs(z - zone.z));
      if (edge < minHalf) continue;
      let clearance = (edge + 1) ** 2;
      for (const b of occupied) {
        if (b.ceiling !== undefined) continue;
        const dx = Math.max(0, Math.abs(x - b.x) - b.dx), dz = Math.max(0, Math.abs(z - b.z) - b.dz);
        clearance = Math.min(clearance, dx * dx + dz * dz);
        if (clearance < minHalf * minHalf) break;
      }
      if (clearance >= minHalf * minHalf) sites.push({ x, z, clearance });
    }
    const compact = items.reduce((a, b) =>
      a.dimensions[0] * a.dimensions[2] <= b.dimensions[0] * b.dimensions[2] ? a : b
    );
    nextSite: for (const [i, site] of sites.sort((a, b) => b.clearance - a.clearance).entries()) {
      if (output.length >= limit) break;
      const { x, z } = site;
      const first = items[(i + seed) % items.length];
      for (const item of first === compact ? [first] : [first, compact]) {
        const [w, h, d] = item.dimensions;
        for (const along of [alongX, !alongX]) {
          const dx = (along ? w : d) / 2, dz = (along ? d : w) / 2;
          if (!clear(x, z, dx, dz, h)) continue;
          const face = facing(x, z);
          const rotationY = along ? (Math.cos(face) < 0 ? Math.PI : 0) : (Math.sin(face) < 0 ? -1 : 1) * Math.PI / 2;
          occupied.push({ x, z, dx, dz });
          output.push({ assetId: item.assetId, position: [x, z], rotationY });
          continue nextSite;
        }
      }
    }
  }
  // Orthogonal fits can still use narrow strips between grid samples.
  for (let trial = 0; trial < 512 && output.length < limit; trial++) {
    const side = (trial + seed) % 2 === 0 ? 1 : -1;
    const axis = corridor ? (trial < 240 ? alongX : !alongX) : trial % 4 < 2;
    const item = items[(seed + output.length + Math.floor(trial / 7)) % items.length];
    const [w, h, d] = item.dimensions;
    const dx = (axis ? w : d) / 2,
      dz = (axis ? d : w) / 2;
    const span = (axis ? width : depth) - w - 0.4,
      half = (axis ? depth : width) / 2;
    if (span < 0 || half < d + 1) continue;
    const along = ((((Math.floor(trial / 2) + seed) * 0.61803398875) % 1) - 0.5) * span;
    const edge = half - d / 2 - 0.22;
    const inside = 1 + d / 2;
    // After the first frontage pass, look one or two rows inward, retaining the central passage.
    const row = Math.floor(trial / 48) % 3;
    const across = side * (pattern === 'aisle' ? inside + row * (d + 1.85) : edge - row * (d + 1.35));
    if (Math.abs(across) < inside || across * side < 0) continue;
    const x = zone.x + (axis ? along : across),
      z = zone.z + (axis ? across : along);
    if (!clear(x, z, dx, dz, h)) continue;
    occupied.push({ x, z, dx, dz });
    output.push({
      assetId: item.assetId,
      position: [x, z],
      rotationY: axis ? (side === 1 ? Math.PI : 0) : (-Math.PI / 2) * side
    });
  }
  return output;
}
