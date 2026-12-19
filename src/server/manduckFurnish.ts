import { getSpawnPoints, sampleTerrainHeight, type EditableMap } from '../shared/map';
import { roomContainsPoint } from '../shared/roomOutline';
import { mapGuidePolyline } from '../shared/mapGuide';
import { footprintClass } from '../shared/assetPlacementSize';
import { manduckWaterTest, mediumRange, type ManduckZone } from '../shared/manduckPlan';
import type { Vec3 } from '../shared/protocol';
import { groundPortalLine, openingsFor, preserveRoomAccess, type ManduckSpace } from './manduckSpace';

type Point = [number, number];
interface PlacementChecks {
  explicitCount: boolean;
  space?: ManduckSpace;
  physical?: FloorBox[];
  workAreas?: FloorBox[];
}
export interface FurnishInput {
  zone: string;
  pattern?: 'stall' | 'aisle' | 'yard' | 'island' | 'wall';
  companions?: string[];
  items?: string[];
  sets?: { host: string; companions?: string[]; backs?: string[] }[];
  signature?: string;
  goods?: string[];
  backs?: string[];
  maxBackings?: number;
  count?: number;
}
export interface Furnishing {
  assetId: string;
  dimensions: Vec3;
  backing?: boolean;
  /** Absent for shared partners. An empty set cannot match any front. */
  hosts?: string[];
  detail?: number;
  remaining?: number;
  priorUses?: number;
  signature?: boolean;
  portalOnly?: boolean;
  role?: string;
  fixed?: boolean;
  companion?: boolean;
}
interface Site {
  assetId: string;
  position: Point;
  rotationY: number;
  companion?: boolean;
  backing?: boolean;
}
export interface FloorBox {
  x: number;
  z: number;
  dx: number;
  dz: number;
  ceiling?: number;
  deck?: { top: number; outline: Point[] };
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

/** A moved prop must still obey the same room envelope as its host group. */
export function indoorFurnitureClearance(room: NonNullable<EditableMap['room']>) {
  const doors: FloorBox[] = [];
  for (const opening of room.openings) {
    if (opening.kind !== 'door') continue;
    const along = opening.wall === 'north' || opening.wall === 'south';
    const sign = opening.wall === 'north' || opening.wall === 'west' ? -1 : 1;
    const half = opening.width / 2 + .45;
    const run = .9 + room.wallThickness;
    doors.push({
      x: room.position[0] + (along ? opening.offset : sign*(room.size[0]/2-run)),
      z: room.position[2] + (along ? sign*(room.size[2]/2-run) : opening.offset),
      dx: along ? half : run, dz: along ? run : half
    });
  }
  return (x: number, z: number, dx: number, dz: number, height: number) => {
    if (height + room.wallThickness > room.size[1]) return false;
    if (doors.some(b => Math.abs(x - b.x) < dx + b.dx && Math.abs(z - b.z) < dz + b.dz)) return false;
    for (const u of [-dx, dx]) for (const v of [-dz, dz])
      if (!roomContainsPoint(room, x + u, z + v, .04)) return false;
    return true;
  };
}

/** Conservative area budget for floor-level groups. Clip to the room interior
 * and subtract cut rectangles (including the outside half of each chamfer).
 * Rotated footprints use their full reservation boxes. Overlapping reservations
 * may overcount, which can only reject an optional group. */
function floorBudget(room: NonNullable<EditableMap['room']>, zone: ManduckZone, occupied: FloorBox[]) {
  const [cx, y, cz] = room.position;
  const [w, , d] = room.size;
  const left = Math.max(zone.x - zone.width / 2, cx - w / 2 + room.wallThickness);
  const right = Math.min(zone.x + zone.width / 2, cx + w / 2 - room.wallThickness);
  const north = Math.max(zone.z - zone.depth / 2, cz - d / 2 + room.wallThickness);
  const south = Math.min(zone.z + zone.depth / 2, cz + d / 2 - room.wallThickness);
  const overlap = (x: number, z: number, dx: number, dz: number) =>
    Math.max(0, Math.min(x + dx, right) - Math.max(x - dx, left)) *
    Math.max(0, Math.min(z + dz, south) - Math.max(z - dz, north));
  let area = Math.max(0, right - left) * Math.max(0, south - north);
  for (const cut of room.cuts ?? []) {
    const x = cx + (cut.corner.endsWith('w') ? -1 : 1) * (w - cut.x) / 2;
    const z = cz + (cut.corner.startsWith('n') ? -1 : 1) * (d - cut.z) / 2;
    area -= overlap(x, z, cut.x / 2 + room.wallThickness, cut.z / 2 + room.wallThickness);
  }
  let budget = area * zone.cover;
  for (const b of occupied) {
    if (b.ceiling !== undefined && b.ceiling > y + 1.8) continue;
    budget -= overlap(b.x, b.z, b.dx, b.dz);
  }
  return budget;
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
  reserveWork?: (box: FloorBox) => void,
  report?: (message: string) => void,
  options?: PlacementChecks
) {
  const max = mediumRange(zone.target[1]).mediumMax;
  const footprint = options?.space?.zones.get(zone.id) ?? zone;
  // Only reconcile a conflict between two explicit intents: the requested
  // number of primary pieces and the floor coverage. Never invent a group.
  if (options?.explicitCount && map.sceneMode === 'indoor' && map.room &&
    Math.abs(zone.y - map.room.position[1]) <= .5 && zone.cover >= .1 && max > 0 &&
    existing < max + 2 && requested + existing > max) {
    const roomLeft = floorBudget(map.room, zone, occupied);
    const medium = new Set(candidates.filter(c =>
      footprintClass(c.dimensions[0], c.dimensions[2]) === 'medium').map(c => c.assetId));
    // Probe at most two additional units across all calls in this zone. Stage
    // each proposal locally so a rejected option leaves no phantom reservations.
    for (let cap = Math.min(existing + requested, max + 2); cap > Math.max(max, existing); cap--) {
      if (roomLeft < 4 * (cap - existing) || !medium.size) continue;
      const boxes = [...occupied], work: FloorBox[] = [], notes: string[] = [];
      const sites = solveZone(map, zone, candidates, boxes, pattern, requested, existing, spawn,
        maxBackings, b => work.push(b), s => notes.push(s), cap, options);
      const hosts = sites.filter(s => !s.backing && !s.companion && medium.has(s.assetId)).length;
      if (!hosts || hosts + existing <= max || sites.filter(s => medium.has(s.assetId)).length + existing > max + 2) continue;
      const added = boxes.slice(occupied.length);
      const area = added.reduce((sum, b) => sum + 4 * b.dx * b.dz, 0);
      if (area > roomLeft) continue;
      occupied.push(...added);
      for (const box of work) reserveWork?.(box);
      report?.(zone.name + ' 按明确组数与覆盖预算放置 ' + hosts + '/' + requested +
        ' 个主体，超出原中件上限 ' + (hosts + existing - max) + ' 个。整组投影 ' +
        area.toFixed(1) + ' ㎡，放置前余量 ' + roomLeft.toFixed(1) + ' ㎡。' + notes.join(''));
      return sites;
    }
  }
  return solveZone(map, footprint, candidates, occupied, pattern, requested, existing, spawn,
    maxBackings, reserveWork, report, max, options);
}

function solveZone(
  map: EditableMap,
  zone: ManduckZone,
  candidates: Furnishing[],
  occupied: FloorBox[],
  pattern: FurnishInput['pattern'],
  requested: number,
  existing: number,
  spawn: Point | undefined,
  maxBackings: number,
  reserveWork: ((box: FloorBox) => void) | undefined,
  report: ((message: string) => void) | undefined,
  mediumCap: number,
  checks?: PlacementChecks
) {
  const output: Site[] = [], backs: Site[] = [];
  const valid = candidates.filter(c => c.dimensions.every(n => n > 0 && Number.isFinite(n)) &&
    !['anchor', 'structure', 'terrain'].includes(c.role ?? ''));
  const partitions: Site[] = [];
  const compatible = (part:Furnishing, host:string) => !part.hosts || part.hosts.includes(host);
  const shelves = valid.filter(c => c.backing && !c.portalOnly);
  const specific = (a:Furnishing,b:Furnishing) => Number(!!b.hosts)-Number(!!a.hosts);
  const sides = valid.filter(c => !c.portalOnly && c.companion && footprintClass(c.dimensions[0],c.dimensions[2]) === 'small');
  const fronts = valid.filter(c => !c.portalOnly && !c.backing && !c.companion && c.role !== 'detail' && c.role !== 'seat');
  const dedicatedPattern = pattern === 'island' || pattern === 'wall';
  const orderedRoom = map.sceneMode === 'indoor' && map.room && checks?.space &&
    Math.abs(zone.y - map.room.position[1]) < .5 && pattern !== 'wall';
  if (orderedRoom && pattern === 'aisle') {
    // Benches explicitly included as fronts can form a waiting row. A single
    // loose chair still stays a companion and never takes a cabinet's place.
    fronts.push(...valid.filter(c => !c.backing && !c.companion && c.role === 'seat' && c.dimensions[0] >= 1.6));
  }
  let items = fronts.filter(({ dimensions:[w,,d] }) => footprintClass(w,d) === 'medium');
  const shallowRow = !items.length && (pattern === 'aisle' || pattern === 'stall');
  if (shallowRow) {
    // A run of upright cabinets or work surfaces can form a usable edge even if
    // each unit has a small footprint. Loose props must not qualify by area alone.
    items = fronts.filter(({ dimensions: [w, h, d], role }) => {
      const frontage = Math.max(w, d), thickness = Math.min(w, d);
      if (w * d < 1 || w * d >= 4 || frontage < 1.5 || thickness < .4) return false;
      const upright = h >= 1.4;
      const worktop = h >= .65 && (role === 'host' || (pattern === 'stall' && (shelves.length || sides.length)));
      return upright || worktop || (role === 'seat' && h >= .55);
    });
  }
  // A compact station may belong to the same programme as a much larger table.
  // Keep the original scale and only fall back to real, full-height furniture.
  const stations = orderedRoom && zone.target[0] ? fronts.filter(item => {
    const [w,h,d] = item.dimensions;
    if (items.includes(item) || w*d >= 4 || h < .55) return false;
    return item.signature ? w*d >= .32 : item.role === 'seat' || w*d >= 1.5 && (w >= 1.6 || item.role === 'host');
  }) : [];
  if (!items.length && stations.length) items = stations.splice(0);
  // Spend the small-item allowance only when the row has no real medium fronts.
  const compactRow = shallowRow && items.length > 0;
  const limit = Math.min(64, requested, compactRow ? zone.target[0] : mediumCap - existing);
  if (limit <= 0) {
    if (requested > 0) report?.(zone.name + (compactRow ? ' 未规划小件位置，未追加浅柜。' : ' 已达中型物件上限，未追加主件。'));
    return output;
  }
  const notes:string[] = compactRow ? ['无中型候选，使用原尺寸浅柜或操作台，未计入中型'] : [];
  if (!items.length && dedicatedPattern) {
    // Narrow upright cabinets often occupy less than 4 square metres. Report true area.
    items = fronts.filter(({dimensions:[w,h,d]}) => w*d >= .75 && w*d < 4 && h >= .55);
    if (items.length) notes.push('缺少中型主件，使用原尺寸小型家具，未计入中型');
  }
  if (!items.length) {
    const areas = fronts.map(c => c.dimensions[0] * c.dimensions[2]);
    const reason = areas.length
      ? '候选占地 ' + Math.min(...areas).toFixed(2) + '–' + Math.max(...areas).toFixed(2) + ' ㎡，中型需 4 至不足 25 ㎡'
      : '未提供可作主体的候选资产';
    report?.(zone.name + ' 缺少合适的中型主体资产，' + reason + '，未放置 ' + limit + ' 组。');
    return output;
  }
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const floor = (x:number, z:number) => room ? room.position[1] : sampleTerrainHeight(map, x, z);
  const indoors = room ? indoorFurnitureClearance(room) : undefined;
  const { boundaries, wet } = manduckWaterTest(map);
  const lanes = map.guides.map((g) => ({ line: mapGuidePolyline(g, 48), radius: Math.max(g.width / 2, 0.75) }));
  const starts: Point[] = spawn ? [spawn] : getSpawnPoints(map).map(([x, , z]): Point => [x, z]);
  const portalLanes = room && checks?.space && checks.physical
    ? lanes.map((lane,i) => ({
      ...lane, line: groundPortalLine(checks.space!, map.guides[i].id, lane.line, checks.physical!, room.position[1])
    })) : lanes;
  const portals = room && checks?.space ? openingsFor(checks.space,zone,portalLanes) : [];
  const passage = portals.map(p=>p.opening);
  const keepAccess = room && checks?.physical
    ? preserveRoomAccess(room,checks.physical,[
      ...starts, ...passage.map((b): Point => [b.x,b.z])
    ],checks.workAreas??[])
    : undefined;
  let rejected = 0;
  function admit(bodies:FloorBox[], work?:FloorBox[]) {
    if (!keepAccess || keepAccess(bodies,work)) return true;
    rejected++;
    return false;
  }
  const width = zone.width,
    depth = zone.depth;
  // Only recover a floor buried below the whole sampled terrain. A requested upper storey
  // must never fall back onto the ground just because no platform was built.
  let groundY = zone.y;
  if (!room && sampleTerrainHeight(map, zone.x, zone.z) > zone.y + 1.25) {
    const levels: number[] = [];
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      levels.push(sampleTerrainHeight(map, zone.x + i * width / 5, zone.z + j * depth / 5));
    }
    if (levels.every(y => y > zone.y + .65)) groundY = levels.sort((a, b) => a - b)[12];
  }
  const alongX = pattern === 'aisle' && !orderedRoom ? width < depth : width >= depth;
  const corridor = pattern === 'aisle' || pattern === 'stall';
  const workspaces: FloorBox[] = [...passage];
  // Share each opening with later calls (including loose ground items) once.
  for (const b of passage) {
    const reserved = checks?.workAreas?.some(a => a.x===b.x && a.z===b.z && a.dx===b.dx && a.dz===b.dz);
    if (!reserved) reserveWork?.(b);
  }
  const clear = (x: number, z: number, dx: number, dz: number, height: number,
    use: 'normal' | 'approach' | 'singleRow' | 'portal' = 'normal', joined?:FloorBox) => {
    if (use === 'normal' && !orderedRoom && corridor && (alongX ? Math.abs(z - zone.z) < dz + 1 : Math.abs(x - zone.x) < dx + 1))
      return false;
    if (
      Math.abs(x - zone.x) + dx > width / 2 ||
      Math.abs(z - zone.z) + dz > depth / 2 ||
      Math.abs(x) + dx > map.box.size[0] / 2 - 0.1 ||
      Math.abs(z) + dz > map.box.size[2] / 2 - 0.1
    )
      return false;
    const y = floor(x, z);
    if (
      occupied.some(
        (b) =>
          b !== joined && Math.abs(x - b.x) < dx + b.dx + 0.18 &&
          Math.abs(z - b.z) < dz + b.dz + 0.18 &&
          (b.ceiling === undefined || y + height + 0.15 > b.ceiling)
      )
    )
      return false;
    if (starts.some((p) => Math.abs(p[0] - x) < dx + 1 && Math.abs(p[1] - z) < dz + 1)) return false;
    if (workspaces.some(b => Math.abs(x - b.x) < dx + b.dx && Math.abs(z - b.z) < dz + b.dz))
      return false;
    if (
      use !== 'approach' && (use === 'portal' ? portalLanes : lanes).some(({ line, radius }) =>
        line.some((p, i) => i > 0 && crossesFloorBox(x, z, dx + radius, dz + radius, line[i - 1], p))
      )
    )
      return false;
    if (Math.abs(y - groundY) > 1.25) return false;
    if (indoors) return indoors(x,z,dx,dz,height);
    if (boundaries.some(line => line.some((p,i) =>
      crossesFloorBox(x,z,dx,dz,line[(i || line.length)-1],p)))) return false;
    for (const u of [-dx, 0, dx])
      for (const v of [-dz, 0, dz]) {
        if (
          Math.abs(sampleTerrainHeight(map, x + u, z + v) - y) > 0.32 ||
          wet(x + u, z + v)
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
  const companions: Site[] = [];
  const usageOf = (item: Furnishing) => usage.get(item.assetId) ?? 0;
  // Give an unused variant a head start without forcing an entire room to use it.
  // Periodic unranked trials still let a smaller or fixed-orientation model fit.
  const preference = (item: Furnishing) => usageOf(item) + Math.min(2, item.priorUses ?? 0);
  const hasPrior = valid.some(item => item.priorUses);
  const pick = (pool: Furnishing[], index: number, trial: number) => {
    const base = pool[index % pool.length];
    if (!hasPrior || trial % 5 === 4) return base;
    return pool.reduce((best, item) =>
      item.role === base.role && usageOf(item) < (item.remaining ?? Infinity) &&
      preference(item) < preference(best) ? item : best, base);
  };
  const repeatsDetail = (item: Furnishing, x: number, z: number) => {
    if (usageOf(item) >= (item.remaining ?? Infinity)) return true;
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
    if (item.portalOnly) partitions.push({ ...site, backing: true });
    else if (item.companion) companions.push({ ...site, companion:true });
    else if (item.backing) backs.push({ ...site, backing: true });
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
  const wantsSide = (host:string) => candidates.some(c=>c.companion && compatible(c,host) && c.assetId!==host);
  const sideCount = pattern === 'island' ? 2 : 1;
  const finish = () => {
    if (output.length < requested) notes.push('主件 ' + output.length + '/' + requested +
      (output.length === limit ? '，已达区域上限' : '，同区可用位置或净空不足'));
    const expected = output.filter(s=>wantsSide(s.assetId)).length * sideCount;
    if (companions.length < expected)
      notes.push('配件 ' + companions.length + '/' + expected +
        (sides.length ? '，保留通行与主体' : '，缺少合适的小件'));
    if (rejected && output.length < requested) notes.push('预留已连通的入口和工作位，放弃可能断路或未能验证的组合');
    if (notes.length) report?.(zone.name + ' ' + notes.join('，') + '。');
    return output.concat(backs, companions, partitions);
  };
  // Try opposing companion slots on the same axis. Since neither member crosses the
  // host or the free flank, the whole group can be tested before reserving any part.
  const sideSlots = (host:FloorBox, hostId:string, yaw:number, count:number, front?:number) => {
    const slots: {item:Furnishing; box:FloorBox; angle:number}[] = [];
    if (!sides.length) return slots;
    const horizontal = Math.abs(Math.sin(yaw)) > Math.SQRT1_2;
    const direction = (horizontal ? Math.sin(yaw) : Math.cos(yaw)) < 0 ? -1 : 1;
    const picked = (item:Furnishing) => usageOf(item)+slots.filter(s=>s.item.assetId===item.assetId).length;
    const scoreSide = (item:Furnishing) => picked(item) + Math.min(2,item.priorUses ?? 0) + (item.role==='seat'?0:1);
    for (const sign of [direction,-direction]) {
      if (slots.length >= count) break;
      const inward = horizontal ? -sign*Math.PI/2 : sign > 0 ? Math.PI : 0;
      for (const item of [...sides].sort((a,b)=>specific(a,b) || scoreSide(a)-scoreSide(b))) {
        if (!compatible(item,hostId) || item.assetId === hostId) continue;
        if (picked(item) >= (item.remaining ?? Infinity)) continue;
        // Loose, finely detailed accessories need breathing space; leave
        // explicit kits and purposeful rows of chairs alone.
        if (orderedRoom && !item.hosts && item.role==='prop' && (item.detail ?? 0)>=.5 &&
            sides.length>1 && picked(item)>=Math.max(2,Math.ceil(limit/2))) continue;
        // Chairs face the worktop. A freestanding partner faces the aisle on
        // the same frontage, or outward when placed back to back.
        let angle = inward;
        if (front!==undefined && item.role!=='seat') {
          const onEnd = Math.abs(Math.sin(yaw-front)) > Math.SQRT1_2;
          angle = onEnd ? front : horizontal ? sign*Math.PI/2 : sign>0 ? 0 : Math.PI;
        }
        if (item.fixed && angle !== 0) continue;
        const [w,h,d] = item.dimensions;
        const turned = Math.abs(Math.sin(angle)) > Math.SQRT1_2;
        const dx = (turned ? d : w)/2, dz = (turned ? w : d)/2;
        if (horizontal ? dz > host.dz : dx > host.dx) continue;
        const x = host.x + (horizontal ? sign*(host.dx+dx+.24) : 0);
        const z = host.z + (horizontal ? 0 : sign*(host.dz+dz+.24));
        if (!clear(x,z,dx,dz,h) || Math.abs(floor(x,z)-floor(host.x,host.z)) > .25) continue;
        slots.push({item, box:{x,z,dx,dz},angle});
        break;
      }
    }
    return slots;
  };
  const placePortals = () => {
    // Use the zone's own eligible scenery as jambs. The approach is reserved
    // independently, so a missing screen cannot erase the planned passage.
    for (const link of portals) {
      if (link.a !== zone.id || link.edge === 'open') continue;
      const screens = valid.filter(c => c.role === 'screen' && !c.companion && !c.hosts && !c.signature &&
        c.dimensions[1] >= 1.55 && c.dimensions[2] <= 1.75 && c.dimensions[0] >= 1 &&
        (c.portalOnly || c.backing || items.includes(c) ||
          (zone.target[0] > 0 && c.dimensions[0]*c.dimensions[2] >= .75 && c.dimensions[0]*c.dimensions[2] < 4)));
      const { alongX, facing, center, radius, start, end } = link;
      const yaw = alongX ? (facing === 1 ? Math.PI : 0) : -facing*Math.PI/2;
      const flanks = link.edge === 'door' ? [-1,1] : [end-center >= center-start ? 1 : -1];
      let placed = 0;
      for (const flank of flanks) {
        screens.sort((a,b) => Number(!!b.portalOnly)-Number(!!a.portalOnly) || preference(a)-preference(b));
        // Preserve the aperture while trying nearby stretches clear of a crossing,
        // a spawn or a turn. A single screen can switch sides, a doorway cannot.
        const sides = link.edge === 'screen' ? [flank,-flank] : [flank];
        search: for (const side of sides) for (const item of screens) {
          if (!item.portalOnly && (item.backing ? backs.length >= maxBackings : output.length >= limit)) continue;
          if (item.fixed && yaw !== 0) continue;
          const [w,h,d] = item.dimensions;
          for (const offset of [0,.4,.8,1.2,1.6,2,2.4]) {
            const u = center + side*(radius + .24 + offset + w/2);
            if (u-w/2 < start || u+w/2 > end) break;
            for (const inset of [.1,.55]) {
              const v = link.axis - facing*(link.gap/2 + d/2 + inset);
              const b = alongX ? {x:u,z:v,dx:w/2,dz:d/2} : {x:v,z:u,dx:d/2,dz:w/2};
              if (repeatsDetail(item,b.x,b.z) || !clear(b.x,b.z,b.dx,b.dz,h,'portal') || !admit([b])) continue;
              add(item,b,yaw);
              // Continue one module at most, never filling more than half the edge.
              // Only this neighbour may touch. All other setbacks remain in force.
              if (link.edge === 'screen' && item.portalOnly && end-start >= 4*w && usageOf(item) < (item.remaining ?? Infinity)) {
                const next = alongX ? {...b,x:b.x+side*w} : {...b,z:b.z+side*w};
                if (u+side*w >= start+w/2 && u+side*w <= end-w/2 &&
                  clear(next.x,next.z,next.dx,next.dz,h,'portal',b) && admit([next])) add(item,next,yaw);
              }
              placed++;
              break search;
            }
          }
        }
      }
      if (placed<flanks.length) notes.push('通往 '+link.b+' 的隔断实放 '+placed+'/'+flanks.length+'，缺少适配的屏风或安全位置');
    }
  };
  if (orderedRoom) {
    // A partition offered for this doorway is not another wall of cabinets.
    // Explicit pairs can still ask for this part as their working backdrop.
    const backRow = shelves.filter(c=>c.hosts || !valid.some(j=>j.portalOnly && j.assetId===c.assetId));
    // An indoor group has one local frontage. The long axis holds the members
    // of each row; the other axis separates rows and their clear working sides.
    // Try whole stations before falling back to hosts with fewer accessories.
    const island = pattern === 'island';
    const pool = [...items,...stations];
    const metric = (i:number) => items.map(c=>c.dimensions[i]).sort((a,b)=>a-b)[Math.floor(items.length/2)];
    const pitch = metric(0) + (island ? 1.55 : .95);
    const rowDepth = metric(2);
    const placeRows = (axis:boolean, coarse:boolean, primary?:Furnishing) => {
      const U = (axis ? width : depth)/2, V = (axis ? depth : width)/2;
      const at = (u:number, v:number, w:number, d:number):FloorBox => axis
        ? {x:zone.x+u,z:zone.z+v,dx:w/2,dz:d/2}
        : {x:zone.x+v,z:zone.z+u,dx:d/2,dz:w/2};
      const offset = Math.min(V-rowDepth/2-.38, Math.max(rowDepth/2+1.12,V*(corridor ? .35 : .48)));
      const lines = [offset,-offset,0];
      for (let v=V-rowDepth/2-.34; v>.3; v-=coarse ? rowDepth+1.8 : .7) {
        if (!lines.some(t=>Math.abs(t-v)<.22)) lines.push(v,-v);
      }
      const step = coarse ? pitch : Math.max(.55,U/30);
      const columns = Math.max(1, Math.min(60, Math.floor((2*U+.1)/step)));
      const sites = Array.from({length:columns}, (_,i)=>(i-(columns-1)/2)*step)
        .sort((a,b)=>Math.abs(a)-Math.abs(b));
      // Intersecting routes can leave a usable pocket inside the hall while
      // the first row only fits against an outer wall. Probe the centre and
      // four sides of a possible central spawn, with the same access tests.
      const rows = lines.map(v=>({v,columns:sites}));
      if (primary && coarse && room && lanes.length>1) {
        const x = room.position[0]-zone.x, z = room.position[2]-zone.z;
        if (Math.abs(x)<width/2 && Math.abs(z)<depth/2) {
          const u = axis ? x : z, v = axis ? z : x;
          const du = primary.dimensions[0]/2+1.05, dv = primary.dimensions[2]/2+1.05;
          rows.unshift({v,columns:[u,u-du,u+du]},{v:v-dv,columns:[u]},{v:v+dv,columns:[u]});
        }
      }
      let tested = 0;
      for (const {v,columns:positionsInRow} of rows) {
        const sign = v > 0 ? 1 : -1;
        const yaw = axis ? (sign>0 ? Math.PI : 0) : -sign*Math.PI/2;
        positions: for (const u of positionsInRow) {
          if (output.length >= limit || ++tested>1600) return;
          // A compact worktop can break a run of identical medium fronts.
          // Keep the medium preference until the alternatives have been used.
          const rank = (c:Furnishing) => (stations.includes(c) ? 1.75 : 0) + preference(c) + (c.detail ?? 0);
          for (const item of primary ? [primary] : pool.sort((a,b)=>rank(a)-rank(b))) {
            if (stations.includes(item) && !item.signature) {
              if (coarse && items.some(c=>usageOf(c)<Math.min(2,c.remaining ?? Infinity))) continue;
              if (usageOf(item)>=Math.max(2,Math.ceil(limit/2)) ||
                (item.priorUses ?? 0) >= 3 && usageOf(item) >= 2) continue;
            }
            const [w,h,d] = item.dimensions;
            if (item.fixed && yaw!==0 || Math.abs(u)+w/2>U || Math.abs(v)+d/2>V) continue;
            const host = at(u,v,w,d);
            if (repeatsDetail(item,host.x,host.z) || !clear(host.x,host.z,host.dx,host.dz,h)) continue;
            const usable = (b:FloorBox) => clear(b.x,b.z,b.dx,b.dz,1.8,'approach');
            let shelf: {item:Furnishing; box:FloorBox} | undefined;
            let work: FloorBox | undefined;
            if (corridor && backs.length < maxBackings) {
              for (const second of [...backRow].sort((a,b)=>specific(a,b) || preference(a)-preference(b))) {
                if (!compatible(second,item.assetId) || second.assetId===item.assetId || second.fixed && yaw!==0 ||
                    usageOf(second)>=(second.remaining ?? Infinity)) continue;
                const [sw,sh,sd] = second.dimensions;
                const back = at(u,v+sign*(d/2+1.35+sd/2),sw,sd);
                if (!clear(back.x,back.z,back.dx,back.dz,sh)) continue;
                const gap = at(u,v+sign*(d/2+.675),Math.min(w,sw),1.35);
                if (!usable(gap)) continue;
                shelf = {item:second,box:back};
                work = gap;
                break;
              }
            }
            if (!work) {
              const front = at(u,v-sign*(d/2+.62),Math.min(1.6,w),1.2);
              const ends = [1,-1].map(end=>at(u+end*(w/2+.62),v,1.2,Math.min(d,1.6)));
              work = (island ? [...ends,front] : [front,...ends]).find(usable);
            }
            if (!work) continue;
            const outside = (a:FloorBox,b:FloorBox) => Math.abs(a.x-b.x)>=a.dx+b.dx || Math.abs(a.z-b.z)>=a.dz+b.dz;
            const slotsAt = (angle:number) => sideSlots(host,item.assetId,angle,2,yaw)
              .filter(s=>outside(s.box,work!) && (!shelf || outside(s.box,shelf.box)) &&
                !(s.item.role==='seat' && (item.role==='seat' || fronts.some(f=>f.assetId===s.item.assetId)))).slice(0,sideCount);
            let slots = slotsAt(yaw);
            if (!slots.length && !island) slots = slotsAt(yaw+Math.PI/2);
            const bodies = shelf ? [host,shelf.box] : [host];
            if (!admit([...bodies,...slots.map(s=>s.box)],[work])) {
              if (!slots.length || !admit(bodies,[work])) continue;
              slots.length=0;
            }
            add(item,host,yaw);
            if (shelf) add(shelf.item,shelf.box,yaw);
            workspaces.push(work);
            reserveWork?.({...work});
            for (const slot of slots) add(slot.item,slot.box,slot.angle);
            if (primary) return;
            continue positions;
          }
        }
      }
    };
    // Search the whole legal row set before spending the only free position
    // on a substitute or a visual partition. Passage reservations already apply.
    const primary = pool.find(c=>c.signature);
    if (primary) {
      placeRows(alongX,true,primary);
      if (!output.length) placeRows(alongX,false,primary);
      if (!output.length) placeRows(!alongX,false,primary);
    }
    placePortals();
    placeRows(alongX,true);
    if (output.length<limit) placeRows(alongX,false);
    if (output.length<limit) placeRows(!alongX,false);
    return finish();
  }
  placePortals();
  if (dedicatedPattern) {
    const wall = pattern === 'wall';
    const bestRole = wall ? 'screen' : 'host';
    // Favour the requested function and rotate through the other available models.
    const ordered = [...items].sort((a,b) => Number(b.role === bestRole)-Number(a.role === bestRole) ||
      (a.detail ?? 0)-(b.detail ?? 0));
    const inset = (room?.wallThickness ?? 0)+.1;
    const wallSize = room?.size ?? [width,0,depth];
    const [cx,,cz] = room?.position ?? [zone.x,0,zone.z];
    const starts = [
      Math.max(zone.x - width / 2, cx - wallSize[0] / 2 + inset),
      Math.max(zone.z - depth / 2, cz - wallSize[2] / 2 + inset)
    ];
    // Advance each frontage separately. Give other available walls a turn after
    // two units. The later scattered trials can still reach past a doorway.
    const cursor = [starts[0], starts[1], starts[0], starts[1]];
    for (let trial = 0; trial < 640 && output.length < limit; trial++) {
      const item = pick(ordered, output.length + Math.floor(trial/8), trial);
      const [w,h,d] = item.dimensions;
      const n = seed%8191 + trial;
      const inRow = wall && trial < 80 && limit > 1;
      const side = item.fixed ? 0 : (inRow ? Math.floor(trial / 2) : trial) % 4;
      const along = side%2===0;
      const yaw = [0,Math.PI/2,Math.PI,-Math.PI/2][side];
      const sign = side < 2 ? -1 : 1;
      const dx = (along?w:d)/2, dz = (along?d:w)/2;
      let x = zone.x + (fraction(n*.754877666)-.5) * (width-2*dx);
      let z = zone.z + (fraction(n*.569840291)-.5) * (depth-2*dz);
      if (inRow) {
        if (along) x = cursor[side] + dx;
        else z = cursor[side] + dz;
        cursor[side] += w + .22;
      }
      if (wall) {
        if (along) z = cz+sign*(wallSize[2]/2-dz-inset);
        else x = cx+sign*(wallSize[0]/2-dx-inset);
      }
      if (repeatsDetail(item,x,z) || !clear(x,z,dx,dz,h)) continue;
      const host = {x,z,dx,dz};
      const slots = wall ? [] : sideSlots(host,item.assetId,yaw,sideCount);
      if (!wall && wantsSide(item.assetId) && slots.length < (trial<96 ? 2 : 1) && trial<224) continue;
      // Islands get a 1.2 m side approach. A wall cabinet needs a clear strip in front.
      const across = wall ? !along : along;
      const offset = (across ? dx : dz) + .6;
      const signs = wall ? [-sign] : [1,-1];
      const work = signs.map(s => ({
        x:x + (across ? offset*s : 0), z:z + (across ? 0 : offset*s),
        dx:across ? .6 : dx, dz:across ? dz : .6
      })).find(b => clear(b.x,b.z,b.dx,b.dz,1.8,'approach') &&
        Math.abs(floor(b.x,b.z)-floor(x,z)) <= .25);
      if (!work) continue;
      if (!admit([host,...slots.map(s=>s.box)],[work])) {
        if (!slots.length || !admit([host],[work])) continue;
        slots.length=0;
      }
      add(item, host, yaw);
      workspaces.push(work);
      reserveWork?.({...work});
      for (const slot of slots) add(slot.item, slot.box, slot.angle);
    }
    // Place accessories only at the free ends of the finished row. Never use
    // the cabinet fronts or consume frontage still needed by a primary unit.
    if (wall && sides.length) for (const [i, host] of hostBoxes.entries()) {
      for (const slot of sideSlots(host, output[i].assetId, output[i].rotationY + Math.PI / 2, 1)) if (admit([slot.box])) add(slot.item, slot.box, slot.angle);
    }
    return finish();
  }
  // Only opt-in shop or shelf rows get a backing. A pair shares a line and facing,
  // with a standing-height work strip between each front and its own cabinet.
  const budget = Math.min(limit, Math.floor(maxBackings), compactRow ? zone.target[0] - limit : limit);
  if (corridor && shelves.length && budget > 0) {
    const span = alongX ? width : depth, half = (alongX ? depth : width) / 2;
    const box = (u: number, v: number, w: number, d: number): FloorBox => ({
      x: zone.x + (alongX ? u : v), z: zone.z + (alongX ? v : u),
      dx: (alongX ? w : d) / 2, dz: (alongX ? d : w) / 2
    });
    const usable = (b: FloorBox, h: number) => clear(b.x, b.z, b.dx, b.dz, h);
    const level = (b: FloorBox) => floor(b.x, b.z);
    const gap = 1.35;
    const fit = (item: Furnishing, u: number, line: number, adjacentShelf?: string) => {
      const [w, h, d] = item.dimensions;
      const rotated = !alongX || line > 0;
      if (item.fixed && rotated) return;
      const host = box(u, line, w, d);
      if (repeatsDetail(item, host.x, host.z) || !usable(host, h)) return;
      const score = (b: Furnishing) => Math.abs(b.dimensions[0] - w) + preference(b) + (b.detail ?? 0);
      // Neither member is committed yet. Prefer a different cabinet on the second frontage.
      const ranked = [...shelves].sort((a, b) =>
        specific(a,b) || Number(a.assetId === adjacentShelf) - Number(b.assetId === adjacentShelf) || score(a) - score(b));
      for (const shelf of ranked) {
        if (!compatible(shelf,item.assetId) || shelf.assetId===item.assetId || usageOf(shelf) >= (shelf.remaining ?? Infinity)) continue;
        if (shelf.fixed && rotated) continue;
        const [sw, sh, sd] = shelf.dimensions;
        const back = box(u, line + Math.sign(line) * (d / 2 + gap + sd / 2), sw, sd);
        const work = box(u, line + Math.sign(line) * (d + gap) / 2, Math.min(w, sw), gap);
        if (!usable(back, sh) || !clear(work.x, work.z, work.dx, work.dz, 1.8, 'approach') ||
            Math.abs(level(host) - level(back)) > .25 || Math.abs(level(host) - level(work)) > .25) continue;
        return { item, host, shelf, back, work, width: Math.max(w, sw) };
      }
    };
    // Sweep at most 32 × 32 cells when scattered trials miss narrow shelves along a lane.
    const columns = Math.min(32, Math.ceil(span)), rows = Math.min(32, Math.ceil(2 * half));
    const compact = items.reduce((a, b) => a.dimensions[0] + a.dimensions[2] <= b.dimensions[0] + b.dimensions[2] ? a : b);
    for (let trial = 0; trial < 160 + columns * rows && backs.length < budget && output.length < limit; trial++) {
      const n = (seed % 8191) + trial, cell = trial - 160;
      const u = cell < 0 ? (fraction(n * .754877666) - .5) * span : ((cell % columns + .5) / columns - .5) * span;
      const line = cell < 0 ? (trial % 2 ? 1 : -1) * (2 + fraction(n * .414213562) * Math.max(0, half - 5))
        : ((Math.floor(cell / columns) + .5) / rows - .5) * 2 * half;
      const side = Math.sign(line);
      const yaw = alongX ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2;
      const first = fit(pick(items, n, trial), u, line) ?? (cell >= 0 ? fit(compact, u, line) : undefined);
      if (!first) continue;
      const row = [first];
      if (backs.length + 1 < budget && output.length + 1 < limit) {
        const score = (b: Furnishing) => preference(b) + (b.detail ?? 0);
        const options = families > 1 ? items.filter(b => b.assetId !== first.item.assetId) : items;
        const next = options.reduce((a, b) => score(a) <= score(b) ? a : b);
        const offset = (first.width + next.dimensions[0]) / 2 + .85;
        const second = fit(next, u + offset, line, first.shelf.assetId) ?? fit(next, u - offset, line, first.shelf.assetId);
        if (second && offset >= (first.width + second.width) / 2 + .18 &&
            Math.abs(level(first.host) - level(second.host)) <= .25) row.push(second);
        else if (trial < 96) continue;
      }
      for (const { item, host, shelf, back, work } of row) {
        if (!admit([host,back],[work])) continue;
        add(item, host, yaw);
        add(shelf, back, yaw);
        workspaces.push(work);
        reserveWork?.({ ...work });
      }
    }
  }
  const groupGap = Math.min(6, .32 * Math.sqrt((width * depth) / (Math.ceil(limit / 3) + 1)));
  for (let trial = 0; trial < 288 && output.length < limit; trial++) {
    const item = pick(items, seed + output.length + Math.floor(trial / 7), trial);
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
    const yaw = item.fixed ? 0 : Math.atan2(Math.sin(angle), Math.cos(angle));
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
    if (admit([{x,z,dx,dz}])) add(item, { x, z, dx, dz }, yaw);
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
      const first = pick(items, i + seed, i);
      for (const item of first === compact ? [first] : [first, compact]) {
        if (repeatsDetail(item, x, z)) continue;
        const [w, h, d] = item.dimensions;
        for (const along of [alongX, !alongX]) {
          if (item.fixed && !along) continue;
          const dx = (along ? w : d) / 2, dz = (along ? d : w) / 2;
          if (!clear(x, z, dx, dz, h)) continue;
          const face = facing(x, z);
          const rotationY = along ? (Math.cos(face) < 0 ? Math.PI : 0) : (Math.sin(face) < 0 ? -1 : 1) * Math.PI / 2;
          if (!admit([{x,z,dx,dz}])) continue;
          add(item, { x, z, dx, dz }, item.fixed ? 0 : rotationY);
          continue nextSite;
        }
      }
    }
  }
  // Orthogonal fits can still use narrow strips between grid samples.
  for (let trial = 0; trial < 512 && output.length < limit; trial++) {
    const side = (trial + seed) % 2 === 0 ? 1 : -1;
    const axis = corridor ? (trial < 240 ? alongX : !alongX) : trial % 4 < 2;
    const item = pick(items, seed + output.length + Math.floor(trial / 7), trial);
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
    if (item.fixed && (!axis || side > 0)) continue;
    if (!admit([{x,z,dx,dz}])) continue;
    add(item, { x, z, dx, dz }, axis ? (side === 1 ? Math.PI : 0) : (-Math.PI / 2) * side);
  }
  // A centred 2 m corridor can leave neither side deep enough for one cabinet.
  // Shift only this synthetic corridor. Every authored guide still excludes solids.
  if (room && pattern === 'stall' && !output.length && !compactRow && zone.cover >= .1) {
    const span = alongX ? width : depth;
    const half = (alongX ? depth : width) / 2;
    const inset = room.wallThickness + .06;
    const eligible = items.filter(({ dimensions: [, , d] }) => d + 2 + inset * 2 <= half * 2);
    if (!eligible.length) return finish();
    const front = half - inset - Math.max(...eligible.map(item => item.dimensions[2]));
    const at = (u: number, v: number, du: number, dv: number): FloorBox => alongX
      ? { x: zone.x + u, z: zone.z + v, dx: du, dz: dv }
      : { x: zone.x + v, z: zone.z + u, dx: dv, dz: du };
    const bands: {side: number; start: number; end: number}[] = [];
    const outward = (alongX ? zone.z - room.position[2] : zone.x - room.position[0]) < 0 ? -1 : 1;
    const n = Math.min(256, Math.ceil(span / .25));
    const step = span / n;
    for (const side of [outward, -outward]) {
      let start = 0;
      for (let i = 0; i <= n; i++) {
        const b = at((i + .5) * step - span / 2, side * (front - 1), step / 2, 1);
        if (i < n && clear(b.x, b.z, b.dx, b.dz, 1.8, 'approach')) continue;
        if (i > start) bands.push({side, start: start * step - span / 2, end: i * step - span / 2});
        start = i + 1;
      }
    }
    for (const {side, start, end} of bands.sort((a,b) => (b.end-b.start) - (a.end-a.start))) {
      const yaw = alongX ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2;
      let first = end, last = start;
      for (let u = start; u < end && output.length < limit;) {
        let advance = step;
        for (let i = 0; i < eligible.length; i++) {
          const item = eligible[(seed + output.length + i) % eligible.length];
          const [w, h, d] = item.dimensions;
          if (u + w > end || (item.fixed && yaw !== 0)) continue;
          const b = at(u + w/2, side * (front + d/2), w/2, d/2);
          if (repeatsDetail(item,b.x,b.z) || !clear(b.x,b.z,b.dx,b.dz,h,'singleRow')) continue;
          if (!admit([b],[at(u+w/2, side*(front-1), w/2, 1)])) continue;
          add(item, b, yaw);
          first = Math.min(first, u);
          last = u + w;
          advance = w + .22;
          break;
        }
        u += advance;
      }
      if (output.length) {
        reserveWork?.(at((first + last)/2, side * (front - 1), (last - first)/2, 1));
        notes.push('居中双排放不下，改用单侧陈列，柜前连续保留 2 米净宽');
        return finish();
      }
    }
  }
  if (sides.length) for (const [i,host] of hostBoxes.entries()) {
    if (compactRow && output.length + backs.length + companions.length >= zone.target[0]) break;
    const yaw = output[i].rotationY;
    const slots = sideSlots(host,output[i].assetId,yaw,1);
    if (!room && !slots.length) slots.push(...sideSlots(host,output[i].assetId,yaw+Math.PI/2,1));
    for (const slot of slots) if (admit([slot.box])) add(slot.item,slot.box,slot.angle);
  }
  return finish();
}
