import { zoneTones, type ZoneTones } from './manduckPropLook';
import { siteFinish, type SiteFinish } from './manduckGround';
import { isBuildingModule, varietyBudget, varietyStats } from './manduckVariety';
import {
  getMapAssetLocalBounds,
  getMapObjectAabbs,
  getMapObjectVisualAabbs,
  getObjectWorldTransforms,
  getRoomShellAabbs,
  firstMapRayHitDistance,
  sampleTerrainHeight,
  type EditableMap
} from './map';
import { footprintClass } from './assetPlacementSize';
import { normalizeMapDesignSemantics } from './mapDesign';
import { foundationSurfaceHeightAt } from './mapFoundationAccess';
import { mapGuidePolyline, sampleMapGuide } from './mapGuide';
import { isPointInsideWaterBody, waterBoundaryContainsPoint, waterBoundaryPoints } from './mapWater';
import { MANDUCK_STANDING } from './manduckGameplay';
import { isPerimeterId } from './manduckPerimeter';
import { measureCoverReserve } from './manduckCapacity';
import { measureManduckCirculation, type ManduckCirculation } from './manduckCirculation';
import type { Vec3 } from './protocol';

export interface ManduckZone {
  id: string;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  y: number;
  target: Vec3;
  cover: number;
}
interface Run {
  id: string;
  kind: 'fast' | 'hide' | 'cut';
  from: string;
  to: string;
  via?: string[];
}
export interface ManduckPlan {
  lead?: string;
  ground?: SiteFinish;
  tones?: ZoneTones;
  idea: string;
  zones: ManduckZone[];
  routes: Run[];
  watch: Vec3;
  ignoredRoutes: string[];
  clear?: string[];
  links?: {a:string; b:string; edge:'open'|'screen'|'door'}[];
}
export type ManduckPlanReport = Omit<ReturnType<typeof measureManduckPlan>, 'circulation' | 'reserve'> & {
  reserve?:ReturnType<typeof measureCoverReserve>;
  circulation?: ManduckCirculation;
};

const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z][a-zA-Z0-9_-]{0,31}$/.test(v);
const coordinate = (v: number) => Number.isFinite(v) && Math.abs(v) <= 4096;

/** Share the same non-executable parsing with the stock shortlist. */
export function readManduckBrief(text?: string) {
  if (!text || !text.includes('{')) return;
  const source=text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try {
    return JSON.parse(source);
  } catch {
    if (text.length>2000) return;
    // Read one signed numeric offset in an array. Skip quoted strings, never
    // evaluate expressions, and run the full schema checks below as usual.
    const clean=source.replace(/"(?:[^"\\]|\\.)*"|([,[])\s*(-?\d+(?:\.\d+)?)\s*([+-])\s*(\d+(?:\.\d+)?)\s*(?=[,\]])/g,
      (token,start,a,op,b)=>start ? start+String(Number(a)+(op==='+'?1:-1)*Number(b)) : token);
    if (clean===source) return;
    try { return JSON.parse(clean); } catch { return; }
  }
}

/** This is optional context. A historical text brief must remain replayable without a second call. */
export function parseManduckPlan(text?: string): ManduckPlan | undefined {
  if (!text || text.length > 2000) return;
  const data=readManduckBrief(text);
  if (
    !data ||
    typeof data.idea !== 'string' ||
    !data.idea.trim() ||
    !Array.isArray(data.zones) ||
    data.zones.length < 2 ||
    data.zones.length > 10 ||
    !Array.isArray(data.routes) ||
    data.routes.length < 2 ||
    data.routes.length > 32 ||
    !Array.isArray(data.watch) ||
    data.watch.length !== 3 ||
    !data.watch.every(coordinate)
  )
    return;
  const zones: ManduckZone[] = [],
    routes: Run[] = [],
    ignoredRoutes: string[] = [];
  for (const row of data.zones) {
    if (!Array.isArray(row)) return;
    // A blank row carries no spatial intent. Any partially specified zone
    // must still pass all checks, including route and link references below.
    if (row.length === 0 || (row.length === 1 && typeof row[0] === 'string' && !row[0].trim())) continue;
    // Some plans use a 3D centre [x,y,z,w,d] next to the separate floor.
    // Only discard an exactly redundant elevation. Conflicts are ambiguous.
    const rect = row[2];
    const bounds = Array.isArray(rect) && rect.length === 5 && rect[1] === row[3]
      ? [rect[0], rect[2], rect[3], rect[4]] : rect;
    const nested =
      row.length === 6 && Array.isArray(bounds) && bounds.length === 4 && Array.isArray(row[4]) && row[4].length === 3;
    if (!nested && row.length !== 11) return;
    const [key, name, x, z, width, depth, y, s, m, l, cover] = nested
      ? [row[0], row[1], ...bounds, row[3], ...row[4], row[5]]
      : row;
    if (
      !id(key) ||
      zones.some((a) => a.id === key) ||
      typeof name !== 'string' ||
      !name.trim() ||
      ![x, z, width, depth, y].every(coordinate) ||
      width <= 0 ||
      depth <= 0 ||
      ![s, m, l].every((n) => Number.isInteger(n) && n >= 0 && n <= 2048) ||
      !Number.isFinite(cover) ||
      cover < 0 ||
      cover > 100
    )
      return;
    zones.push({ id: key, name: name.slice(0, 48), x, z, width, depth, y, target: [s, m, l], cover: cover / 100 });
  }
  if (zones.length < 2) return;
  const zoneIds = (list: unknown): list is string[] => Array.isArray(list) && list.length <= zones.length
    && list.every(item => zones.some(z => z.id === item)) && new Set(list).size === list.length;
  if (data.clear !== undefined && !zoneIds(data.clear)) return;
  const links: NonNullable<ManduckPlan['links']> = [];
  if (data.links !== undefined) {
    if (!Array.isArray(data.links) || data.links.length > zones.length) return;
    for (const link of data.links) {
      if (!Array.isArray(link) || link.length !== 3) return;
      const [a,b,edge] = link;
      if (!zoneIds([a,b]) || !['open','screen','door'].includes(edge) ||
        links.some(l=>l.a===a && l.b===b || l.a===b && l.b===a)) return;
      links.push({a,b,edge});
    }
  }
  for (const row of data.routes) {
    if (!Array.isArray(row) || (row.length !== 4 && row.length !== 5)) return;
    const [key, kind, source, to, stops] = row;
    // The brief names watch as the start of an optional interception.
    // An authored zone called watch always has priority over this alias.
    const lookout=source==='watch' && !zones.some(z=>z.id===source);
    const from=lookout ? zoneAt(zones,data.watch as Vec3)?.id : source;
    if (lookout && id(key) && (!from || from===to || kind!=='cut')) {
      ignoredRoutes.push(key);
      continue;
    }
    // A lone copy of the destination contributes no via point.
    const via=Array.isArray(stops) && stops.length===1 && stops[0]===to ? [] : stops;
    // A route may return to a corridor after visiting the floor above it.
    // Unlike a set of zone IDs, the visit sequence carries information.
    if (via !== undefined && (!Array.isArray(via) || via.length > zones.length * 2 ||
      via.some((stop,i) => stop === from || stop === to || stop === via[i-1] || !zones.some(z => z.id === stop)))) return;
    if (!id(key) || from === to || ![from, to].every((z) => zones.some((a) => a.id === z))) return;
    if (!['fast', 'hide', 'cut'].includes(kind)) {
      ignoredRoutes.push(key);
      continue;
    }
    const routeId = key.toLowerCase();
    if (routes.some((r) => r.id === routeId)) return;
    routes.push({ id: routeId, kind, from, to, ...(via ? {via} : {}) });
  }
  if (routes.length < 2) return;
  const tones=zoneTones(data.tones,zones);
  const ground=siteFinish(data.ground);
  const lead = typeof data.lead==='string' && zones.some(z=>z.id===data.lead && z.cover>0) &&
    !(Array.isArray(data.clear) && data.clear.includes(data.lead)) ? data.lead : undefined;
  return { idea: data.idea.trim(), zones, routes, watch: data.watch, ignoredRoutes, ...(lead?{lead}:{}), ...(ground?{ground}:{}), ...(tones?{tones}:{}), ...(links.length ? {links} : {}), ...(data.clear ? {clear:data.clear} : {}) };
}

export function zoneContains(zone: ManduckZone, x: number, z: number) {
  return Math.abs(x - zone.x) <= zone.width / 2 && Math.abs(z - zone.z) <= zone.depth / 2;
}

export function zoneAt(zones: ManduckZone[], [x, y, z]: Vec3, group?: string) {
  const inside = zones.filter((a) => zoneContains(a, x, z));
  return (
    inside.find((a) => a.id === group) ??
    inside.sort((a, b) => Math.abs(y - a.y) - Math.abs(y - b.y) || a.width * a.depth - b.width * b.depth)[0]
  );
}

export function mediumRange(target: number) {
  return { mediumMin: Math.ceil(target * 0.8), mediumMax: Math.floor(target * 1.2) };
}

export function manduckGroups(plan: ManduckPlan, size: Vec3) {
  return normalizeMapDesignSemantics(
    {
      intent: plan.idea,
      groups: plan.zones.map(({ id, name, x, z, width, depth, cover }) => {
        const dx = width / 2,
          dz = depth / 2;
        return {
          id,
          name,
          intent: name,
          spatialRole: cover < 0.1 ? 'open-space' : 'urban-fabric',
          region: {
            kind: 'polygon',
            points: [
              [x - dx, z - dz],
              [x + dx, z - dz],
              [x + dx, z + dz],
              [x - dx, z + dz]
            ]
          },
          guideIds: plan.routes.filter((r) => r.from === id || r.to === id || r.via?.includes(id)).map((r) => r.id),
          entryGuideIds: plan.routes.filter((r) => r.to === id).map((r) => r.id),
          exitGuideIds: plan.routes.filter((r) => r.from === id).map((r) => r.id)
        };
      })
    },
    size
  );
}

export const MANDUCK_ROUTE_CRITERIA =
  '端点须落在指定区域，标高偏差不超过半个身高。暴露按猎人和路线眼高之间的地形与碰撞盒估算，中心线阻挡仍需实走确认。';

/** Only trace rays not already blocked by a collider. Cap work on long sightlines. */
function terrainBlocksSight(map: EditableMap, origin: Vec3, delta: Vec3) {
  const steps = Math.min(128, Math.ceil(Math.hypot(delta[0], delta[2]) / 0.5));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (sampleTerrainHeight(map, origin[0] + delta[0] * t, origin[2] + delta[2] * t) >= origin[1] + delta[1] * t)
      return true;
  }
  return false;
}

/** Oceans flood low terrain, not every point inside their rendering rectangle.
 * Cache only the actual polygon shores used by lake and river footprint tests. */
export function manduckWaterTest(map: EditableMap) {
  const oceans = map.waterBodies.filter(w => w.type === 'ocean');
  const boundaries = map.waterBodies.filter(w => w.type !== 'ocean').map(waterBoundaryPoints);
  // Most proposed stations are far from shore. Cull whole polygons before
  // testing each edge, retaining the boundary predicate's inclusive tolerance.
  const lakes=boundaries.map(points=>{
    const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
    return {points,loX:Math.min(...xs)-1e-6,hiX:Math.max(...xs)+1e-6,
      loZ:Math.min(...zs)-1e-6,hiZ:Math.max(...zs)+1e-6};
  });
  const wet = (x: number, z: number) => oceans.some(w => isPointInsideWaterBody(w, x, z, map)) ||
    lakes.some(p => x>=p.loX && x<=p.hiX && z>=p.loZ && z<=p.hiZ && waterBoundaryContainsPoint(p.points,x,z));
  return { boundaries, wet };
}

/** Area is sampled on dry ground. Route exposure is a line-of-sight estimate, never a navmesh verdict. */
export function measureManduckPlan(map: EditableMap, plan: ManduckPlan, candidates?: ReadonlySet<string>, playerCount?:number) {
  const body = MANDUCK_STANDING;
  const findings = plan.ignoredRoutes.map((key) => key + ' 未指定快线、绕行或拦截用途，未参与追逃评估。');
  const transforms = getObjectWorldTransforms(map);
  const visible = map.objects.filter((o) => o.visible && !isPerimeterId(o.id));
  const solids = visible.filter((o) => o.foundation);
  const models = visible.filter((o) => o.assetId && !o.foundation);
  const ids = new Set(models.map((o) => o.id));
  const visual = getMapObjectVisualAabbs(map).filter((b) => ids.has(b.objectId));
  const boxes = getMapObjectAabbs(map);
  const obstacles = boxes.filter((b) => ids.has(b.objectId));
  const { wet } = manduckWaterTest(map);
  const [w, , d] = map.box.size;
  const sizes = new Map((map.assets ?? []).map((a) => [a.id, getMapAssetLocalBounds(a)]));
  // Geometry above includes rails, posts and screens for coverage, occlusion and travel.
  const modules = new Set(map.assets?.filter(isBuildingModule).map(a=>a.id));
  const members = models.filter(o=>!modules.has(o.assetId!)).map((o) => {
    const { position, scale } = transforms.get(o.id)!;
    const b = sizes.get(o.assetId!);
    const kind = footprintClass(scale[0] * (b ? b.max[0] - b.min[0] : 1), scale[2] * (b ? b.max[2] - b.min[2] : 1));
    return { zone: zoneAt(plan.zones, position, o.designGroupId), position, kind, asset: o.assetId };
  });
  const ratio = (n: number, total: number) => (total ? Math.round((1000 * n) / total) / 1000 : 0);
  const zones = plan.zones.map((zone) => {
    const { id, name, target } = zone;
    const { mediumMin, mediumMax } = mediumRange(target[1]);
    const actual: Vec3 = [0, 0, 0];
    const local = members.filter((m) => m.zone === zone);
    let nearTwins = 0;
    for (const item of local) {
      actual[item.kind === 'small' ? 0 : item.kind === 'medium' ? 1 : 2]++;
      if (
        local.some(
          (p) =>
            item !== p &&
            item.asset === p.asset &&
            Math.hypot(...p.position.map((v, i) => v - item.position[i])) <= body.height * 3
        )
      )
        nearTwins++;
    }
    const left = Math.max(-w / 2, zone.x - zone.width / 2),
      right = Math.min(w / 2, zone.x + zone.width / 2);
    const back = Math.max(-d / 2, zone.z - zone.depth / 2),
      front = Math.min(d / 2, zone.z + zone.depth / 2);
    const columns = Math.min(48, Math.ceil(right - left)),
      rows = Math.min(48, Math.ceil(front - back));
    const intersects = (b: (typeof boxes)[number]) =>
      b.min[0] <= right && b.max[0] >= left && b.min[2] <= front && b.max[2] >= back;
    // A gallery and the furniture below it can share the same XZ rectangle.
    // Only the part intersecting this floor's standing band contributes indoors.
    const floorY = map.sceneMode === 'indoor' ? zone.y : undefined;
    const footprints = visual.filter(b => intersects(b) && (floorY === undefined ||
        (b.max[1] > floorY + 0.02 && b.min[1] < floorY + body.height))),
      blockers = obstacles.filter(intersects);
    let dry = 0,
      covered = 0,
      eye = 0;
    for (let i = 0; i < columns; i++)
      for (let j = 0; j < rows; j++) {
        const x = left + ((i + 0.5) * (right - left)) / columns,
          z = back + ((j + 0.5) * (front - back)) / rows;
        if (wet(x, z)) continue;
        dry++;
        const y = (floorY ?? sampleTerrainHeight(map, x, z)) + body.eyeHeight;
        const on = (b: (typeof boxes)[number]) => x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2];
        if (footprints.some(on)) covered++;
        if (blockers.some((b) => y >= b.min[1] && y <= b.max[1] && on(b))) eye++;
      }
    const coverage = ratio(covered, dry);
    if (actual[1] < mediumMin || actual[1] > mediumMax)
      findings.push(name + '实际中件 ' + actual[1] + '，期望 ' + mediumMin + '–' + mediumMax + '。');
    if (!dry) findings.push(name + '没有可统计的干地。');
    else if (coverage + 0.05 < zone.cover) findings.push(name + '模型覆盖低于规划，请结合通路检查留白。');
    return {
      id,
      name,
      target,
      actual,
      mediumMin,
      mediumMax,
      coverage,
      ...(floorY === undefined ? {} : { floorY }),
      coverTarget: zone.cover,
      eyeCoverage: ratio(eye, dry),
      nearTwins,
      dry
    };
  });
  const watch: Vec3 = [plan.watch[0], plan.watch[1] + body.eyeHeight, plan.watch[2]];
  // Clip the candidate boxes to the sight segment's bounds before testing rays.
  // Do not merge these boxes: edge occlusion must match the original colliders.
  const occluders = map.room ? [...boxes, ...getRoomShellAabbs(map)] : boxes;
  const isVisible = ([x, y, z]: Vec3) => {
    const v: Vec3 = [x - watch[0], y + body.eyeHeight - watch[1], z - watch[2]];
    const dist = Math.hypot(...v);
    if (dist < 0.1) return true;
    const minX = Math.min(watch[0], x), maxX = Math.max(watch[0], x);
    const minZ = Math.min(watch[2], z), maxZ = Math.max(watch[2], z);
    const minY = Math.min(watch[1], y + body.eyeHeight), maxY = Math.max(watch[1], y + body.eyeHeight);
    const near = occluders.filter(({min, max}) => max[0] >= minX && min[0] <= maxX &&
      max[2] >= minZ && min[2] <= maxZ && max[1] >= minY && min[1] <= maxY);
    return firstMapRayHitDistance(watch, v.map((t) => t / dist) as Vec3, map, dist - 0.05, near) === null &&
      !terrainBlocksSight(map, watch, v);
  };
  const circulation = measureManduckCirculation(map, plan, boxes, wet, isVisible);
  const obstructions=circulation.approaches?.filter(a=>!a.open) ?? [];
  if (obstructions.length) {
    const label=(id:string)=>map.objects.find(o=>o.id===id)?.name ?? '场景边界';
    for (const a of obstructions.slice(0,5)) findings.push(
      label(a.id)+' 门前站位不足（'+a.at[0]+'，'+a.at[2]+'）'+(a.blocker?'，请核查'+label(a.blocker):'，请核查落脚面'));
  }
  if (!circulation.watch.valid) findings.push(circulation.watch.reason + '，不比较观察点可见比例。');
  for (const [i, trace] of circulation.routes.entries()) {
    const run = plan.routes[i];
    const start = trace.path[0] ?? trace.planned[0];
    if (run.kind === 'cut' && start) {
      const gap = Math.hypot(...start.map((v, axis) => v - plan.watch[axis]));
      if (gap > body.radius) findings.push(run.id + ' 拦截起点距观察位 ' + gap.toFixed(1) + ' 米，未计抵达起点的路程。');
    }
    if (trace.issue) findings.push(run.id + ' ' + (trace.state === 'blocked' ? '断开' : '待核实') + ' · ' + trace.issue.reason);
  }
  const routes = plan.routes.map((run) => {
    const guide = map.guides.find((g) => g.id === run.id);
    const line = guide ? mapGuidePolyline(guide) : [];
    const length = line.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0);
    const points = guide && length > 0 ? sampleMapGuide(guide, { spacing: Math.max(0.65, length / 128) }) : [];
    const a = plan.zones.find((z) => z.id === run.from)!,
      b = plan.zones.find((z) => z.id === run.to)!;
    // A guide sampler may drop the last point when its final segment is very short.
    const end = line.at(-1),
      last = points.at(-1);
    if (end && last && Math.hypot(last.x - end[0], last.z - end[1]) > 0.0001)
      points.push({ ...last, x: end[0], z: end[1] });
    let linked =
      !!points.length &&
      zoneContains(a, points[0].x, points[0].z) &&
      zoneContains(b, points.at(-1)!.x, points.at(-1)!.z);
    let blocked = 0,
      seen = 0,
      prevY = a.y,
      low = Infinity,
      high = -Infinity;
    for (const [i, { x, z }] of points.entries()) {
      const ground = sampleTerrainHeight(map, x, z);
      // Solid ramps replace the ground. A deck can be walked under, so follow the closest layer.
      let y = ground,
        onStructure = false;
      const decks: Array<{ top: number; bottom: number }> = [];
      for (const object of solids) {
        const top = foundationSurfaceHeightAt(object, x, z);
        if (top === null || top < ground - 0.05) continue;
        if (object.foundation!.support === 'deck') {
          const { scale, size } = object.transform;
          decks.push({ top, bottom: top - object.foundation!.thickness * scale[1] * size[1] });
        } else {
          y = Math.max(y, top);
          onStructure = true;
        }
      }
      const base = y;
      for (const { top } of decks) {
        if (top >= base && (Math.abs(top - prevY) < Math.abs(y - prevY) || (top >= y && top - base <= 0.45))) {
          y = top;
          onStructure = true;
        }
      }
      const lowCeiling = decks.some((d) => d.top > y + 0.02 && d.bottom < y + body.height);
      if (
        (i === 0 && Math.abs(y - a.y) > body.height / 2) ||
        (i === points.length - 1 && Math.abs(y - b.y) > body.height / 2)
      )
        linked = false;
      const step = i ? Math.abs(y - prevY) : 0;
      prevY = y;
      low = Math.min(low, y);
      high = Math.max(high, y);
      if (
        (wet(x, z) && !onStructure) ||
        lowCeiling ||
        step > 0.65 ||
        obstacles.some(
          (o) =>
            x > o.min[0] - body.radius &&
            x < o.max[0] + body.radius &&
            z > o.min[2] - body.radius &&
            z < o.max[2] + body.radius &&
            o.max[1] > y + 0.2 &&
            o.min[1] < y + body.height
        )
      )
        blocked++;
      if (isVisible([x, y, z])) seen++;
    }
    if (!linked) findings.push(run.id + ' 路线缺失或端点与指定区域、标高不符。');
    if (blocked) findings.push(run.id + ' 中心线有 ' + blocked + ' 处疑似阻挡样点。');
    return {
      ...run,
      linked,
      length: +length.toFixed(2),
      blocked,
      samples: points.length,
      exposed: ratio(seen, points.length),
      rise: points.length ? +(high - low).toFixed(2) : 0
    };
  });
  for (const pair of circulation.comparisons) {
    const label = pair.fast + ' / ' + pair.hide;
    if (!pair.sameEnds) {
      findings.push(label + ' 端点不同，不作直接比较。');
      continue;
    }
    const fast = circulation.routes.find(r => r.id === pair.fast)!;
    const hide = circulation.routes.find(r => r.id === pair.hide)!;
    if (fast.state !== 'candidate' || hide.state !== 'candidate') continue;
    if (fast.length >= hide.length) findings.push(label + ' 快线没有缩短路程。');
    if (hide.exposed !== undefined && fast.exposed !== undefined && hide.exposed >= fast.exposed)
      findings.push(label + ' 绕行线没有减少观察点可见比例。');
  }
  if (!circulation.comparisons.length) findings.push('缺少同起终点的快慢两条路线。');
  if (!routes.some((r) => r.kind === 'cut')) findings.push('未指定猎人拦截路线。');
  const names = new Map(map.assets?.map(a=>[a.id,a.name]));
  const stats = varietyStats(members.map(m=>({id:m.asset!,name:names.get(m.asset!)??m.asset!,zone:m.zone?.id})));
  const indoor = map.sceneMode === 'indoor';
  const area = indoor && map.room ? map.room.size[0]*map.room.size[2] : w*d;
  const {min,max} = varietyBudget(indoor?'indoor':'outdoor',area,stats.kinds,0);
  const selected = new Set(candidates);
  for (const id of modules) selected.delete(id);
  for (const member of members) selected.add(member.asset!);
  const variety = {...stats,min,max,excludedModules:models.length-members.length,
    ...(candidates ? {candidateKinds:selected.size} : {})};
  if(stats.kinds<min) findings.push('实际用款低于同尺寸参考下限 '+(min-stats.kinds)+' 种。优先为缺少独有设施的区补足不同主体，勿加密散件。');
  const shared=plan.zones.filter(z=>!plan.clear?.includes(z.id) && z.target.some(Boolean)
    && !stats.zones.find(item=>item.id===z.id)?.exclusive);
  if(shared.length) findings.push('缺少独有款的分区（按名称估计）：'+shared.map(z=>z.name).join('、'));
  const coverObjects = new Set(models.filter(o=>!o.parentId && !modules.has(o.assetId!)).map(o=>o.id));
  const reserve = measureCoverReserve(map,boxes,coverObjects,wet,p=>zoneAt(plan.zones,p)?.id,playerCount);
  if (reserve.margin<0) findings.push('邻近掩体的独立站位少于按一名猎鸭估算的躲鸭人数，建议检查场内遮挡。');
  return { zones, routes, findings, circulation, variety, reserve, unassigned: members.filter((m) => !m.zone).length };
}
