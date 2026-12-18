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
  backs?: string[];
  maxBackings?: number;
  count?: number;
}
export interface Furnishing {
  assetId: string;
  dimensions: Vec3;
  backing?: boolean;
  detail?: number;
}
interface Site {
  assetId: string;
  position: Point;
  rotationY: number;
  backing?: boolean;
}
export interface FloorBox {
  x: number;
  z: number;
  dx: number;
  dz: number;
  ceiling?: number;
}

// Separating-axis test against a guide segment widened by the reserved path radius.
export function crossesFloorBox(x: number, z: number, dx: number, dz: number, a: Point, b: Point) {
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
  spawn?: Point,
  maxBackings = 0,
  reserveWork?: (box: FloorBox) => void
) {
  const output: Site[] = [], backs: Site[] = [];
  const valid = candidates.filter(c => c.dimensions.every(n => n > 0 && Number.isFinite(n)));
  const shelves = valid.filter(c => c.backing);
  const items = valid.filter(
    ({ backing, dimensions: [w, , d] }) => !backing && footprintClass(w, d) === 'medium'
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
  const workspaces: FloorBox[] = [];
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
    if (workspaces.some(b => Math.abs(x - b.x) < dx + b.dx && Math.abs(z - b.z) < dz + b.dz))
      return false;
    if (
      lanes.some(({ line, radius }) =>
        line.some((p, i) => i > 0 && crossesFloorBox(x, z, dx + radius, dz + radius, line[i - 1], p))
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
  const usage = new Map<string, number>();
  const families = new Set(items.map(i => i.assetId)).size;
  const maxCopies = Math.ceil(limit * Math.max(.4, 1.25 / families));
  const hostBoxes: FloorBox[] = [];
  const usageOf = (item: Furnishing) => usage.get(item.assetId) ?? 0;
  const repeatsDetail = (item: Furnishing, x: number, z: number) => {
    if ((!item.detail && !shelves.length) || families <= 1) return false;
    if (usageOf(item) >= maxCopies) return true;
    // Worktops already show many small pieces from above at detail 0.25–0.5.
    return (item.detail ?? 0) >= .25 && output.some(o => o.assetId === item.assetId &&
      Math.hypot(x - o.position[0], z - o.position[1]) < 5.4);
  };
  const add = (item: Furnishing, box: FloorBox, rotationY: number) => {
    occupied.push(box);
    usage.set(item.assetId, usageOf(item) + 1);
    const site: Site = { assetId: item.assetId, position: [box.x, box.z], rotationY };
    if (item.backing) backs.push({ ...site, backing: true });
    else {
      hostBoxes.push(box);
      output.push(site);
    }
  };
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
  // Only opt-in shop or shelf rows get a backing. A pair shares a line and facing,
  // with a standing-height work strip between each front and its own cabinet.
  const budget = Math.min(limit, Math.floor(maxBackings));
  if (corridor && shelves.length && budget > 0) {
    const span = alongX ? width : depth, half = (alongX ? depth : width) / 2;
    const box = (u: number, v: number, w: number, d: number): FloorBox => ({
      x: zone.x + (alongX ? u : v), z: zone.z + (alongX ? v : u),
      dx: (alongX ? w : d) / 2, dz: (alongX ? d : w) / 2
    });
    const usable = (b: FloorBox, h: number) => clear(b.x, b.z, b.dx, b.dz, h);
    const level = (b: FloorBox) => sampleTerrainHeight(map, b.x, b.z);
    const gap = 1.35;
    const fit = (item: Furnishing, u: number, line: number, adjacentShelf?: string) => {
      const [w, h, d] = item.dimensions;
      const host = box(u, line, w, d);
      if (repeatsDetail(item, host.x, host.z) || !usable(host, h)) return;
      const score = (b: Furnishing) => Math.abs(b.dimensions[0] - w) + usageOf(b) + (b.detail ?? 0);
      // Neither member is committed yet. Prefer a different cabinet on the second frontage.
      const ranked = [...shelves].sort((a, b) =>
        Number(a.assetId === adjacentShelf) - Number(b.assetId === adjacentShelf) || score(a) - score(b));
      for (const shelf of ranked) {
        const [sw, sh, sd] = shelf.dimensions;
        const back = box(u, line + Math.sign(line) * (d / 2 + gap + sd / 2), sw, sd);
        const work = box(u, line + Math.sign(line) * (d + gap) / 2, Math.min(w, sw), gap);
        if (!usable(back, sh) || !usable(work, 1.8) ||
            Math.abs(level(host) - level(back)) > .25 || Math.abs(level(host) - level(work)) > .25) continue;
        return { item, host, shelf, back, work, width: Math.max(w, sw) };
      }
    };
    // Sweep at most 32 × 32 cells when scattered trials miss narrow shelves along a lane.
    const columns = Math.min(32, Math.ceil(span)), rows = Math.min(32, Math.ceil(2 * half));
    const compact = items.reduce((a, b) => a.dimensions[0] + a.dimensions[2] <= b.dimensions[0] + b.dimensions[2] ? a : b);
    for (let trial = 0; trial < 160 + columns * rows && backs.length < budget; trial++) {
      const n = (seed % 8191) + trial, cell = trial - 160;
      const u = cell < 0 ? (fraction(n * .754877666) - .5) * span : ((cell % columns + .5) / columns - .5) * span;
      const line = cell < 0 ? (trial % 2 ? 1 : -1) * (2 + fraction(n * .414213562) * Math.max(0, half - 5))
        : ((Math.floor(cell / columns) + .5) / rows - .5) * 2 * half;
      const side = Math.sign(line);
      const yaw = alongX ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2;
      const first = fit(items[n % items.length], u, line) ?? (cell >= 0 ? fit(compact, u, line) : undefined);
      if (!first) continue;
      const row = [first];
      if (backs.length + 1 < budget) {
        const score = (b: Furnishing) => usageOf(b) + (b.detail ?? 0);
        const options = families > 1 ? items.filter(b => b.assetId !== first.item.assetId) : items;
        const next = options.reduce((a, b) => score(a) <= score(b) ? a : b);
        const offset = (first.width + next.dimensions[0]) / 2 + .85;
        const second = fit(next, u + offset, line, first.shelf.assetId) ?? fit(next, u - offset, line, first.shelf.assetId);
        if (second && offset >= (first.width + second.width) / 2 + .18 &&
            Math.abs(level(first.host) - level(second.host)) <= .25) row.push(second);
        else if (trial < 96) continue;
      }
      for (const { item, host, shelf, back, work } of row) {
        add(item, host, yaw);
        add(shelf, back, yaw);
        workspaces.push(work);
        reserveWork?.({ ...work });
      }
    }
  }
  const groupGap = Math.min(6, .32 * Math.sqrt((width * depth) / (Math.ceil(limit / 3) + 1)));
  for (let trial = 0; trial < 288 && output.length < limit; trial++) {
    const item = items[(seed + output.length + Math.floor(trial / 7)) % items.length];
    const [w, h, d] = item.dimensions;
    const n = (seed % 8191) + trial, u = fraction(n * .754877666), v = fraction(n * .569840291);
    // Alternate pairs and trios so separate groups can break up different open pockets.
    const groupIndex = (output.length % 5) % 3;
    const anchor = groupIndex && trial % 7 !== 6 ? hostBoxes[output.length - groupIndex] : undefined;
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
    if (repeatsDetail(item, x, z) || !clear(x, z, dx, dz, h)) continue;
    add(item, { x, z, dx, dz }, yaw);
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
        if (repeatsDetail(item, x, z)) continue;
        const [w, h, d] = item.dimensions;
        for (const along of [alongX, !alongX]) {
          const dx = (along ? w : d) / 2, dz = (along ? d : w) / 2;
          if (!clear(x, z, dx, dz, h)) continue;
          const face = facing(x, z);
          const rotationY = along ? (Math.cos(face) < 0 ? Math.PI : 0) : (Math.sin(face) < 0 ? -1 : 1) * Math.PI / 2;
          add(item, { x, z, dx, dz }, rotationY);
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
    if (repeatsDetail(item, x, z) || !clear(x, z, dx, dz, h)) continue;
    add(item, { x, z, dx, dz }, axis ? (side === 1 ? Math.PI : 0) : (-Math.PI / 2) * side);
  }
  return output.concat(backs);
}
