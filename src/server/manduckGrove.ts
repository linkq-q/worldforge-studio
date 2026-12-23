import { mapGuidePolyline } from '../shared/mapGuide';
import { riverPathSamples } from '../shared/mapWater';
import type { EditableMap } from '../shared/map';
import { inspectModelSpace } from '../shared/modelBounds';
import type { Vec3 } from '../shared/protocol';

type Point = [number, number];
export interface GroveLine {
  points: Point[];
  width: number;
  scatter?: boolean;
}
type Zone = { x: number; z: number; width: number; depth: number };

/** Rank the shoulders of a single declared line. The caller checks the full
 * rotated footprint against the zone, path, water, reservations and budget. */
export function groveSites(zone: Zone, line: GroveLine, seed: number, span = 3.25) {
  const sites: { x: number; z: number; rotationY: number; rank: number }[] = [];
  if (
    ![zone.x, zone.z, zone.width, zone.depth, line.width, seed, span].every(Number.isFinite) ||
    line.width < 0 ||
    span <= 0 ||
    zone.width < 1.5 ||
    zone.depth < 1.5 ||
    line.points.length > 256 ||
    line.points.some((p) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))
  )
    return [];
  const size = Math.min(4, Math.max(1.75, span)),
    half = line.width / 2;
  if (line.scatter) {
    // Seeded low-discrepancy order: even a small accepted prefix spans
    // the district. The normal crown, trunk, guide and water tests still run.
    for (let i=1;i<=256;i++) {
      const u=(Math.abs(seed%101)/101+i*.754877666)%1-.5;
      const v=(Math.abs(seed%79)/79+i*.569840291)%1-.5;
      sites.push({x:zone.x+u*(zone.width-1.5),z:zone.z+v*(zone.depth-1.5),
        rotationY:Math.PI/2*((seed+i)%4),rank:i});
    }
    return sites;
  }
  const phase = (Math.abs(seed) % 37) / 37,
    period = size * 7.2;
  let length = 0;
  const segments = line.points.slice(1).flatMap(([a, b], i) => {
    const [x, z] = line.points[i],
      d = Math.hypot(a - x, b - z);
    if (d < 0.001) return [];
    const arc = length;
    length += d;
    return [{ x, z, u: (a - x) / d, v: (b - z) / d, d, arc }];
  });
  if (!segments.length) return [];
  const step = Math.max(0.625, zone.width / 66, zone.depth / 66);
  for (let i = 0; i * step <= zone.width - 1.5; i++) {
    const x = zone.x - zone.width / 2 + 0.75 + i * step;
    for (let j = 0; j * step <= zone.depth - 1.5; j++) {
      const z = zone.z - zone.depth / 2 + 0.75 + j * step;
      let best = Infinity,
        angle = 0,
        arc = 0,
        side = 0;
      // The nearest segment also protects the inside of a sharp bend.
      for (const a of segments) {
        const dx = x - a.x,
          dz = z - a.z,
          t = Math.min(a.d, Math.max(0, dx * a.u + dz * a.v));
        const ox = a.u * t - dx,
          oz = a.v * t - dz,
          dist = ox * ox + oz * oz;
        if (dist >= best) continue;
        best = dist;
        arc = a.arc + t;
        side = dx * a.v - dz * a.u;
        angle = Math.atan2(ox, oz);
      }
      // A round end cap is not a shoulder. Keep the approach clear even
      // when the nearest candidate lies beyond the last point of a trail.
      if ((arc <= .001 || arc >= length-.001) && Math.abs(side) < half+.75) continue;
      const offset = Math.sqrt(best) - half;
      if (offset < 0.75 || offset > size * 3.6) continue;
      // Stagger pockets on the two sides; vary their setback instead of
      // growing two parallel rows at a fixed distance from the path.
      const p = arc / period + phase + (side < 0 ? 0.43 : 0);
      const burst = Math.abs(p - Math.round(p)) * period;
      const setback = size * (1.3 + 0.65 * Math.sin(p * 4.4 + Math.sign(side)));
      const rank = Math.hypot(1.05 * burst, offset - setback) + 0.08 * offset;
      const snap = Math.round(angle / (Math.PI / 2)) * (Math.PI / 2);
      const rotationY = Math.floor(x / step + z / step) % 5 === 0 ? angle : snap;
      sites.push({ x, z, rotationY, rank });
    }
  }
  sites.sort((a, b) => a.rank - b.rank);
  if (sites.length <= 384) return sites;
  // Keep the best pockets and sample the rest. A steep or occupied pocket
  // must not consume every trial before we reach a safe shoulder further on.
  const picks = sites.slice(0, 64);
  for (let i = 0; i < 320; i++) picks.push(sites[64 + Math.floor((i * (sites.length - 64)) / 320)]);
  return picks;
}

export interface GroveTrunk {
  min: Point;
  max: Point;
  width: number;
  depth: number;
  crown: number;
}

/** Only for tagged trees. A broad base, two trunks or an uncertain contact
 * must keep the ordinary full-footprint terrain test. */
export function groveTrunk(model: unknown, dimensions: Vec3): GroveTrunk | undefined {
  const [width, height, depth] = dimensions;
  if (!dimensions.every((v) => v > 0 && Number.isFinite(v))) return;
  const { localBounds: bounds, parts } = inspectModelSpace(model);
  if (!bounds || parts.length < 2) return;
  const scale = dimensions.map((v, i) => v / (bounds.max[i] - bounds.min[i]));
  if (!scale.every((v) => v > 0 && Number.isFinite(v))) return;
  const roots = parts.filter((p) => p.min[1] * scale[1] < 0.1);
  if (roots.length !== 1 || !roots[0].flatBoxTop) return;
  const foot = roots[0],
    top = foot.max[1] * scale[1];
  const min: Point = [foot.min[0] * scale[0], foot.min[2] * scale[2]];
  const max: Point = [foot.max[0] * scale[0], foot.max[2] * scale[2]];
  let crown = height;
  for (const p of parts) if (p !== foot) crown = Math.min(crown, p.min[1] * scale[1]);
  if (
    crown < 0.65 ||
    top < crown ||
    min.some((v, i) => v > 0 || max[i] < 0 || max[i] - v > Math.min(0.85, top / 2, (i === 0 ? width : depth) * 0.45))
  )
    return;
  return { min, max, width, depth, crown };
}

/** Centre contact is guaranteed by the root footprint above and terrain
 * snapping. Check root tilt and the lowest crown over the entire rotated tree. */
export function groveGround(
  trunk: GroveTrunk,
  x: number,
  z: number,
  yaw: number,
  floor: (x: number, z: number) => number
) {
  const { min, max, width, depth, crown } = trunk;
  const y = floor(x, z),
    c = Math.cos(yaw),
    s = Math.sin(yaw);
  const rise = (u: number, v: number) => floor(x + c * u + s * v, z + c * v - s * u) - y;
  for (const u of [min[0], 0, max[0]])
    for (const v of [min[1], 0, max[1]]) {
      if (!(Math.abs(rise(u, v)) <= 0.095)) return false;
    }
  const ceiling = Math.min(1.1, crown - 0.32);
  for (let i = -2; i <= 2; i++)
    for (let j = -2; j <= 2; j++) {
      if (!(Math.abs(rise((i * width) / 4, (j * depth) / 4)) <= ceiling)) return false;
    }
  return true;
}
// A grove follows a single authored line. Avoid choosing arbitrarily if a
// water reference, guide and activity run happen to use the same name.
export function groveLine(
  map: EditableMap,
  id: string,
  runs: (GroveLine & { id: string })[],
  waterId: string,
  surfaceId?: string
): GroveLine | undefined {
  if (!id) return;
  const lines: GroveLine[] = runs.filter((r) => r.id === id);
  // Only resolve surfaces authored by this script. A route can also paint
  // a path of its own, which must not become a second, ambiguous axis.
  if (surfaceId) {
    const region = map.visualSemantics.zones.find((z) => z.id === surfaceId)?.region;
    if (region?.kind === 'path') lines.push({ points: region.points, width: region.width });
  }
  const guide = map.guides.find((g) => g.id === id);
  if (guide) lines.push({ points: mapGuidePolyline(guide, 48), width: guide.width });
  const river = map.waterBodies.find((w) => w.id === waterId && w.type === 'river');
  if (river) {
    const riverPoints = riverPathSamples(river);
    lines.push({
      points: riverPoints.map((p) => p.point),
      width: riverPoints.reduce((w, p) => Math.max(w, p.width), 0)
    });
  }
  if (lines.length === 1) return lines[0];
}

export function grovePlant(name: string, tags: string[], family?:string): 'tree' | 'other' | undefined {
  if (/(?:柜|家具|操作台|桌|椅|木材堆|托盘|花盆|商品|车|篱笆|招牌|工具|玩具|bench|crate|cart|plank|table)/i.test(name))
    return;
  // The family key is available even before a new model exists. Use its
  // final noun only. A "tree-sign" is a sign, not a tree.
  const noun=family?.split(/[-_\s]+/).pop();
  const words = name + ' ' + tags.join(' ')+' '+(noun??'');
  if (
    /(?:树|云杉|桦木|松木林|雪松|青松|松柏|矮松|冷杉|松林|针叶林|\btree\b|\bpine\b|fir tree|spruce|birch)/i.test(words)
  )
    return 'tree';
  if (/(?:石块|块石|雪石|雪岩|山石|岩石|岩簇|矮岩|石堆|灌木|苇丛|竹丛|花丛|boulder|\brock\b|shrub|bush)/i.test(words))
    return 'other';
}
