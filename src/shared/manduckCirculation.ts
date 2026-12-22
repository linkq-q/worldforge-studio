import {
  getRoomShellAabbs,
  PLAYER_MAX_WALKABLE_SLOPE,
  sampleTerrainHeight,
  type EditableMap,
  type MapObjectAabb
} from './map';
import { assetSlots } from './mapAssetMetadata';
import { fitBoundsToBox, foundationBoundary, foundationVisualSkinBox, foundationWalkHeight } from './mapFoundation';
import { foundationSurfaceHeightAt, foundationWorldBoundary } from './mapFoundationAccess';
import { mapGuidePolyline, sampleMapGuide, type MapGuideSample } from './mapGuide';
import { isPointInsidePlayableArea } from './mapLayout';
import { terrainSlopeDegrees } from './mapTerrainAnalysis';
import { modelSideRailBoxes } from './modelBounds';
import { buildTerraceMesh, isTerraceTerrain } from './terrainTerrace';
import { MANDUCK_STANDING } from './manduckGameplay';
import { mapApproaches } from './manduckEntrances';
import type { ManduckPlan, ManduckZone } from './manduckPlan';
import type { Vec3 } from './protocol';
import { roomContainsPoint } from './roomOutline';

interface Issue {
  at: Vec3;
  reason: string;
  objectId?: string;
}

interface Trace {
  id: string;
  planned: Vec3[];
  path: Vec3[];
  state: 'candidate' | 'unknown' | 'blocked';
  issue?: Issue;
  visible: boolean[];
  length: number;
  exposed?: number;
}

export interface ManduckCirculation {
  size: [number, number];
  zones: Pick<ManduckZone, 'id' | 'name' | 'x' | 'z' | 'width' | 'depth' | 'y'>[];
  watch: { at: Vec3; valid: boolean; reason?: string };
  routes: Trace[];
  ignoredRoutes?: string[];
  /** Clear approach strips only. A raised sill may still require a jump. */
  approaches?: {id:string; at:Vec3; sill:number; open:boolean; blocker?:string}[];
  comparisons: { fast: string; hide: string; sameEnds: boolean; inverted?: boolean }[];
}

const { height, radius } = MANDUCK_STANDING;
const maxSlope = Math.tan((PLAYER_MAX_WALKABLE_SLOPE * Math.PI) / 180);
const round = (n: number) => Math.round(n * 1000) / 1000;
const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const horizontal = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);
const within = (z: ManduckZone, p: Vec3) => Math.abs(p[0] - z.x) <= z.width / 2 && Math.abs(p[2] - z.z) <= z.depth / 2;

interface Layer {
  y: number;
  stair: boolean;
  flight: boolean;
  id?: string;
}
interface Node {
  p: Vec3;
  layer: Layer;
  cost: number;
  previous?: Node;
}

export type WalkObstacle = MapObjectAabb & { wall?: [Vec3, Vec3] };

// The authored corridor and free navigation must see the same fitted rails
// and terrace walls. Do not add them to the editor's source collider list.
export function withWalkGeometry(map: EditableMap, source: MapObjectAabb[]) {
  const boxes: WalkObstacle[] = [...source];
  // Terrace wall quads have two triangles. The first and third vertices of
  // each first triangle give opposite corners, including diagonal chamfers.
  if (map.sceneMode==='outdoor' && isTerraceTerrain(map)) {
    const {walls}=buildTerraceMesh(map);
    for (let i=0; i<walls.length; i+=18) {
      const x=walls[i],y=walls[i+1],z=walls[i+2],u=walls[i+6],low=walls[i+7],v=walls[i+8];
      boxes.push({objectId:'__terrain__',min:[Math.min(x,u),low,Math.min(z,v)],
        max:[Math.max(x,u),y,Math.max(z,v)],wall:[[x,y,z],[u,y,v]]});
    }
  }
  // Continuous flights use the fitted model rails in addition to their walk mesh.
  for (const o of map.objects) {
    if (!o.visible || o.foundation?.walkSurface!=='continuous' || !o.assetId) continue;
    const model=map.assets?.find(a=>a.id===o.assetId)?.modelJson;
    const rail=modelSideRailBoxes(model);
    const skin=rail && foundationVisualSkinBox(o.foundation,model);
    if (!rail || !skin) continue;
    const fit=fitBoundsToBox(rail.bounds,skin);
    const {position,scale,size,rotation}=o.transform;
    const cos=Math.cos(rotation[1]),sin=Math.sin(rotation[1]);
    for (const corners of rail.parts) {
      const min:Vec3=[Infinity,Infinity,Infinity], max:Vec3=[-Infinity,-Infinity,-Infinity];
      for (const p of corners) {
        const [x,y,z]=p.map((v,i)=>(v*fit.scale[i]+fit.offset[i])*scale[i]*size[i]);
        const q=[x*cos+z*sin,y,z*cos-x*sin];
        for (let i=0;i<3;i++) {
          min[i]=Math.min(min[i],q[i]+position[i]);
          max[i]=Math.max(max[i],q[i]+position[i]);
        }
      }
      boxes.push({objectId:o.id+'#rail',min,max});
    }
  }
  return boxes;
}

function touchedEdge(x:number,z:number,a:Vec3,end:Vec3,clearance:number) {
  const vx=end[0]-a[0], vz=end[2]-a[2];
  const t=Math.max(0,Math.min(1,((x-a[0])*vx+(z-a[2])*vz)/(vx*vx+vz*vz || 1)));
  const d2=(a[0]+vx*t-x)**2+(a[2]+vz*t-z)**2;
  if (d2>=clearance**2) return;
  return { y:a[1]+(end[1]-a[1])*t, d2 };
}

export function buildManduckProbe(map: EditableMap, boxes: WalkObstacle[], wet: (x: number, z: number) => boolean, padding = 0) {
  const clearance = radius + padding;
  const room = map.sceneMode === 'indoor' ? map.room : undefined;
  const [width, , depth] = map.box.size;
  const structures = new Map(map.objects.filter((o) => o.visible && o.foundation).map((o) => [o.id, o]));
  // Sample the actual perimeter, not the whole bounding rectangle. The low
  // approach stays open while the side of a rotated flight blocks a capsule.
  const edges = new Map<string, Vec3[]>();
  for (const o of structures.values()) {
    const f = o.foundation!;
    if (f.top==='level') continue;
    const world = foundationWorldBoundary(o);
    const {position,scale,size} = o.transform;
    edges.set(o.id,foundationBoundary(f).map(([x,z],i):Vec3=>[
      world[i][0], position[1]+foundationWalkHeight(f,x,z)*scale[1]*size[1], world[i][1]
    ]));
  }
  const byAsset = new Map(map.assets?.map((a) => [a.id, assetSlots(a)]));
  const surfaces = new Map(
    map.objects
      .filter((o) => o.visible && !o.foundation)
      .map((o) => [o.id, o.bridgePart === 'span' ? ['deck'] : byAsset.get(o.assetId ?? '')])
  );
  const blockers: WalkObstacle[] = room ? [...boxes, ...getRoomShellAabbs(map)] : boxes;
  // Lazily cull distant boxes once per tile. Retain original IDs instead of merging them.
  const tiles = new Map<string, WalkObstacle[]>();
  const outside = (x: number, z: number) =>
    Math.abs(x) > width / 2 - radius ||
    Math.abs(z) > depth / 2 - radius ||
    !!(room && !roomContainsPoint(room, x, z, radius)) ||
    !isPointInsidePlayableArea(map.layout, map.box.size, x, z);
  function probe(x: number, z: number, exteriorOf?:string) {
    const ground = room?.position[1] ?? sampleTerrainHeight(map, x, z);
    let reason = '缺少落脚面',
      objectId: string | undefined;
    const layers: Layer[] = [];
    if (outside(x, z)) return { layers, reason: '越出可站立区域', objectId, ground };
    const tx = 4 * Math.floor(x / 4),
      tz = 4 * Math.floor(z / 4),
      k = tx + ',' + tz;
    let tile = tiles.get(k);
    if (!tile) {
      tile = blockers.filter(
        (b) =>
          b.min[0] < tx + 4 + clearance && b.max[0] > tx - clearance && b.min[2] < tz + 4 + clearance && b.max[2] > tz - clearance
      );
      tiles.set(k, tile);
    }
    const occupied: Array<{ min: number; max: number; id: string; foot?: number }> = [];
    const tops: Layer[] = [];
    const used = new Set<string>();
    if (!wet(x, z)) tops.push({ y: ground, stair: false, flight: false });
    else reason = '水面缺少桥面';
    for (const b of tile) {
      // Door probes are entirely outside this facade in local coordinates.
      // A rotated object's coarse world AABB can extend into its own lane.
      if (exteriorOf && b.objectId===exteriorOf) continue;
      const dx = Math.max(0, b.min[0] - x, x - b.max[0]),
        dz = Math.max(0, b.min[2] - z, z - b.max[2]);
      if (dx * dx + dz * dz >= clearance ** 2) continue;
      if (b.wall) {
        const hit=touchedEdge(x,z,b.wall[0],b.wall[1],clearance);
        if (!hit) continue;
        // The capsule rounds away from a terrace edge near the foot. A flat
        // cylinder would block the final approach on an otherwise clear ramp.
        const foot=clearance-Math.sqrt(clearance**2-hit.d2);
        occupied.push({min:b.min[1],max:hit.y,id:b.objectId,foot});
        continue;
      }
      const id = b.objectId,
        structure = structures.get(id);
      if (structure) {
        if (used.has(id)) continue;
        used.add(id);
        const f = structure.foundation!,
          top = foundationSurfaceHeightAt(structure, x, z);
        const { scale, size } = structure.transform;
        if (top === null) {
          // At a landing edge the capsule may already touch the next slab.
          if (f.top === 'level') occupied.push({ min: b.min[1], max: b.max[1] - 0.05, id });
          const points = edges.get(id);
          if (points) {
            for (const [i,a] of points.entries()) {
              const y=touchedEdge(x,z,a,points[(i+1)%points.length],clearance)?.y;
              if (y===undefined) continue;
              occupied.push({min:f.support==='deck'? y-f.thickness*scale[1]*size[1]:b.min[1],max:y,id});
            }
          }
          continue;
        }
        const flight = f.top !== 'level';
        occupied.push({ min: f.support === 'deck' ? top - f.thickness * scale[1] * size[1] : -Infinity, max: top, id });
        tops.push({ y: top, stair: false, flight, id });
      } else {
        const slots = surfaces.get(id),
          stair = !!slots?.some((s) => s === 'stairs' || s === 'ramp');
        occupied.push({ min: b.min[1], max: b.max[1], id });
        // Existing tagged model floors, including the original alchemy mezzanines.
        // Use actual top faces, not visual height (which includes rails).
        if (
          (stair || slots?.includes('deck') || slots?.includes('platform')) &&
          !dx &&
          !dz &&
          Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) >= radius * 2 &&
          (!stair || b.max[1] - b.min[1] < height)
        )
          tops.push({ y: b.max[1], stair, flight: false, id });
      }
    }
    for (const layer of tops) {
      if (layer.y < ground - 0.05 || layers.some((l) => Math.abs(l.y - layer.y) < 0.001)) continue;
      const hit = occupied.find(
        (b) =>
          b.min < layer.y + height - 0.001 &&
          b.max > layer.y + Math.max((b.foot??0)+0.05, layer.flight ? radius * maxSlope + 0.055 : layer.stair && b.id === layer.id ? 0.45 : 0.05)
      );
      if (hit) {
        objectId = hit.id;
        reason = hit.min > layer.y ? '头顶净空不足' : '侧面碰撞或落点被占';
      } else layers.push(layer);
    }
    return { layers, reason, objectId, ground };
  }
  return { probe, outside };
}

type Probe = ReturnType<typeof buildManduckProbe>['probe'];

function canStep(a: Layer, b: Layer, run: number, destination: Layer[]) {
  const dy = b.y - a.y;
  if (Math.abs(dy) <= maxSlope * run + 0.05) return true;
  if (dy > 0) return b.stair && dy <= 0.45;
  if ((a.stair || b.stair) && -dy <= 0.45) return true;
  // An open mezzanine permits a one-way drop. A cliff or a flight losing
  // contact with the next tread is not a continuous walk down the guide.
  return !!a.id && !a.flight && !a.stair && dy < -0.5 &&
    !destination.some((l) => l.y > b.y + 0.05 && l.y <= a.y + 0.05);
}

// A turn makes adjacent lateral samples fan apart. Insert an angular
// bisector for the local retry rather than extending the permitted step.
function sampleTurns(points: MapGuideSample[]) {
  const result: MapGuideSample[] = [];
  for (const [i, p] of points.entries()) {
    const a = points[i - 1];
    if (a && a.tangentX * p.tangentX + a.tangentZ * p.tangentZ < 0.999) {
      const dx = a.tangentX + p.tangentX, dz = a.tangentZ + p.tangentZ;
      const len = Math.hypot(dx, dz);
      if (len > 1e-6) result.push({
        ...p, x: (a.x + p.x) / 2, z: (a.z + p.z) / 2,
        tangentX: dx / len, tangentZ: dz / len
      });
    }
    result.push(p);
  }
  return result;
}

// A bounded forward search within the guide's own corridor. Do not seek a
// distant alternate street and present it as fulfilment of this route.
function traceGuide(points: MapGuideSample[], start: ManduckZone, end: ManduckZone, probe: Probe, interior: Probe, sideSteps: number) {
  let prev: Node[] = [];
  let issue: Issue | undefined;
  for (const [i, s] of points.entries()) {
    const next: Node[] = [];
    const first = i === 0,
      last = i === points.length - 1;
    const count = first || last ? 0 : sideSteps;
    for (let n = 0; n <= 2 * count; n++) {
      const side = 0.35 * Math.ceil(n / 2) * (n % 2 ? -1 : 1);
      const x = s.x + s.tangentZ * side,
        z = s.z - s.tangentX * side;
      const { layers, ground, reason, objectId } = (first || last ? probe : interior)(x, z);
      const anchor = first ? start : last ? end : undefined;
      if (!n)
        issue = {
          at: [x, anchor?.y ?? ground, z],
          reason: !layers.length ? reason : anchor ? '端点缺少同层支撑或无法接入' : '高差、跨层或转角不连续',
          ...(!layers.length && objectId ? { objectId } : {})
        };
      for (const layer of layers) {
        if (anchor && Math.abs(layer.y - anchor.y) > height / 2) continue;
        const p: Vec3 = [x, layer.y, z];
        if (first) {
          next.push({ p, layer, cost: 0 });
          continue;
        }
        let best: Node | undefined;
        for (const prior of prev) {
          const d = horizontal(p, prior.p);
          if (d > 0.57 || !canStep(prior.layer, layer, d, layers)) continue;
          const cost = prior.cost + distance(p, prior.p) + Math.abs(side) * 0.02;
          if (best && cost >= best.cost) continue;
          const mid = interior((x + prior.p[0]) / 2, (z + prior.p[2]) / 2);
          if (!mid.layers.some((m) => canStep(prior.layer, m, d / 2, mid.layers) && canStep(m, layer, d / 2, layers))) continue;
          best = { p, layer, cost, previous: prior };
        }
        if (best) next.push(best);
      }
    }
    if (!next.length) break;
    prev = next;
    issue = undefined;
  }
  let node: Node | undefined = prev.sort((a, b) => a.cost - b.cost)[0];
  const path: Vec3[] = [];
  while (node) {
    path.push(node.p);
    node = node.previous;
  }
  return { path: path.reverse(), issue };
}

export function measureManduckCirculation(
  map: EditableMap,
  plan: ManduckPlan,
  boxes: MapObjectAabb[],
  wet: (x: number, z: number) => boolean,
  seen: (p: Vec3) => boolean
): ManduckCirculation {
  const geometry = withWalkGeometry(map, boxes);
  const { probe, outside } = buildManduckProbe(map, geometry, wet);
  const { probe: interior } = buildManduckProbe(map, geometry, wet, 0.03);
  const approaches = mapApproaches(map).map(lane=>{
    const {x,z,nx,nz,y,half,sill,id}=lane;
    let blocker:string|undefined;
    const gap=Math.max(0,half-radius-.1);
    const open=[0,-gap,gap].some(u=>[-.45,0,.45].every(v=>{
      const test=probe(x+nx*v-nz*u,z+nz*v+nx*u,id);
      if(test.layers.some(l=>Math.abs(l.y-y)<.25)) return true;
      blocker ??= test.objectId;
      return false;
    }));
    return {id,at:[round(x),round(y),round(z)] as Vec3,sill:round(sill),open,...(!open && blocker ? {blocker}:{})};
  });
  const at = plan.watch,
    observation = probe(at[0], at[2]);
  const support = observation.layers.find((l) => Math.abs(l.y - at[1]) <= 0.1);
  const steep =
    support &&
    !support.id &&
    map.sceneMode !== 'indoor' &&
    terrainSlopeDegrees(map, at[0], at[2]) > PLAYER_MAX_WALKABLE_SLOPE;
  const valid = !!support && !steep;
  const reason = steep ? '观察位地形过陡' : observation.layers.length ? '观察位标高没有支撑' : observation.reason;
  const watch = { at, valid, ...(!valid ? { reason } : {}) };
  const zones = plan.zones.map(({ id, name, x, z, width, depth, y }) => ({ id, name, x, z, width, depth, y }));
  const routes = plan.routes.map((run): Trace => {
    const trace: Trace = { id: run.id, state: 'unknown', planned: [], path: [], visible: [], length: 0 };
    const guide = map.guides.find((g) => g.id === run.id);
    const a = plan.zones.find((z) => z.id === run.from)!,
      b = plan.zones.find((z) => z.id === run.to)!;
    const line = guide ? mapGuidePolyline(guide, 1025) : [];
    const length = line.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - line[i - 1][0], p[1] - line[i - 1][1]) : 0), 0);
    if (!guide || !length) {
      trace.issue = { at: [a.x, a.y, a.z], reason: '缺少有效引导线' };
      return trace;
    }
    trace.planned = line.map(([x, z]) => [x, map.room?.position[1] ?? sampleTerrainHeight(map, x, z), z]);
    if (length > 256 || line.length > 1024) {
      trace.issue = { at: trace.planned[0], reason: '超过单线采样预算' };
      return trace;
    }
    const points = sampleMapGuide(guide, { spacing: 0.36 });
    if (!points.length) {
      trace.issue = { at: [a.x, a.y, a.z], reason: '引导线没有有效长度' };
      return trace;
    }
    const last = line.at(-1)!,
      sample = points.at(-1)!;
    if (Math.hypot(last[0] - sample.x, last[1] - sample.z) > 0.0001) points.push({ ...sample, x: last[0], z: last[1] });
    for (const [anchor, p] of [
      [a, trace.planned[0]],
      [b, trace.planned.at(-1)!]
    ] as const) {
      if (outside(p[0], p[2])) {
        trace.state = 'blocked';
        trace.issue = { at: p, reason: '固定端点在站姿可用范围外' };
        return trace;
      }
      if (!within(anchor, p)) {
        trace.issue = { at: p, reason: '端点不在指定区域' };
        return trace;
      }
    }
    const startsAtWatch=run.kind==='cut' && valid && horizontal(trace.planned[0],at)<.01;
    const start=startsAtWatch ? {...a,y:at[1]} : a;
    if (startsAtWatch) trace.planned[0][1]=at[1];
    let result = traceGuide(points, start, b, probe, interior, 0);
    if (result.issue)
      result = traceGuide(sampleTurns(points), start, b, probe, interior, Math.min(6, Math.ceil((guide.width / 2 + radius) / 0.35)));
    if (result.issue) trace.issue = result.issue;
    else {
      let cursor = 0;
      for (const id of run.via ?? []) {
        const via = plan.zones.find((z) => z.id === id)!;
        while (
          cursor < result.path.length &&
          !(within(via, result.path[cursor]) && Math.abs(result.path[cursor][1] - via.y) <= height / 2)
        )
          cursor++;
        if (cursor === result.path.length) {
          trace.issue = { at: [via.x, via.y, via.z], reason: '未按顺序经过必经区或对应楼层 · ' + via.name };
          break;
        }
        cursor++;
      }
      if (!trace.issue) trace.state = 'candidate';
    }
    trace.path = result.path.map((p) => p.map(round) as Vec3);
    trace.length = round(result.path.reduce((sum, p, i) => sum + (i ? distance(p, result.path[i - 1]) : 0), 0));
    if (valid) {
      trace.visible = result.path.map(seen);
      if (trace.state === 'candidate')
        trace.exposed = round(trace.visible.filter(Boolean).length / trace.visible.length);
    }
    return trace;
  });
  const comparisons: ManduckCirculation['comparisons'] = [];
  for (const [i, fast] of plan.routes.entries())
    if (fast.kind === 'fast') {
      for (const [j, hide] of plan.routes.entries()) {
        if (hide.kind !== 'hide' || hide.from !== fast.from || hide.to !== fast.to) continue;
        const a = routes[i],
          b = routes[j];
        const sameEnds =
          !!a.planned.length &&
          !!b.planned.length &&
          horizontal(a.planned[0], b.planned[0]) <= radius &&
          horizontal(a.planned.at(-1)!, b.planned.at(-1)!) <= radius;
        comparisons.push({
          fast: fast.id,
          hide: hide.id,
          sameEnds,
          ...(sameEnds && a.exposed !== undefined && b.exposed !== undefined ? { inverted: b.exposed > a.exposed } : {})
        });
      }
    }
  return { size: [map.box.size[0], map.box.size[2]], zones, watch, routes, comparisons, approaches, ignoredRoutes: plan.ignoredRoutes };
}
