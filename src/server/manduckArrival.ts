import { buildManduckProbe, withWalkGeometry } from '../shared/manduckCirculation';
import { MANDUCK_STANDING } from '../shared/manduckGameplay';
import { manduckWaterTest, type ManduckPlan } from '../shared/manduckPlan';
import {
  firstMapRayHitDistance, getMapObjectAabbs, getRoomShellAabbs, getSpawnPoints,
  PLAYER_MAX_WALKABLE_SLOPE, sampleTerrainHeight, type EditableMap
} from '../shared/map';
import { assetSpatialRole } from '../shared/mapAssetMetadata';
import type { Vec3 } from '../shared/protocol';

const sector = Math.PI / 12;
const slope = Math.tan(PLAYER_MAX_WALKABLE_SLOPE * Math.PI / 180);
const maxDepth = 14;
const fan = [-3, -2, -1, 0, 1, 2, 3];
type Ray = { depth: number; obstacle?: '地形' | '实物' | '边界'; landmark?: boolean };

// Read-only. The caller owns first-generation and user-pinned spawn/heading checks.
// A short straight walk is evidence about the first steps, not a complete route test.
export function reviewManduckArrival(map: EditableMap, plan?: ManduckPlan, fromRoute = false) {
  if (map.world || map.sceneMode === 'mixed' || !map.spawnPoints.length || !Number.isFinite(map.spawnYaw)) return;
  const [x, y, z] = getSpawnPoints(map)[0];
  const originalYaw = map.spawnYaw;
  const eye: Vec3 = [x, y + MANDUCK_STANDING.eyeHeight, z];
  const objects = getMapObjectAabbs(map);
  const boxes = map.room ? [...objects, ...getRoomShellAabbs(map)] : objects;
  const { wet } = manduckWaterTest(map);
  const { probe, outside } = buildManduckProbe(map, withWalkGeometry(map, objects), wet);
  const anchors = new Set(map.assets?.filter(a => assetSpatialRole(a) === 'anchor').map(a => a.id));
  const focused = new Set(map.designSemantics.focuses.filter(f => f.reveal === 'visible').map(f => f.objectId));
  for (const o of map.objects) if (o.assetId && anchors.has(o.assetId)) focused.add(o.id);
  const landmarks = objects.filter(b => focused.has(b.objectId));
  const guides = map.guides.filter(g => !plan || plan.routes.some(r => r.id === g.id));
  const exits: number[] = [];
  let bend: number | undefined;
  for (const guide of guides) {
    const [start, next, beyond] = guide.points;
    if (!next || Math.hypot(start[0] - x, start[1] - z) > 4) continue;
    const heading = Math.atan2(x - next[0], z - next[1]);
    exits.push(heading);
    // A straight first leg parallel to the wall can show only the end
    // wall. Frame the two legs together, without moving either endpoint.
    if (!fromRoute || !map.room || !beyond || Math.cos(heading-originalYaw)<.98 ||
        (plan && !plan.routes.some(r=>r.kind==='fast' && r.id===guide.id))) continue;
    const room=map.room;
    const edge=(u:number,v:number)=>Math.max(
      Math.abs(u-room.position[0])/room.size[0],Math.abs(v-room.position[2])/room.size[2]);
    const aim=Math.atan2(x-beyond[0],z-beyond[1]);
    if (edge(x,z)>.29 && edge(...next) >= edge(x,z)-.04 && edge(...beyond)<edge(x,z)-.08 &&
        Math.cos(heading-aim)<.7 && Math.cos(heading-aim)>-.35) bend=aim;
  }

  // A central 90° fan. Cache shared rays across candidate headings.
  const rays = new Map<number, Ray>();
  function trace(yaw: number): Ray {
    const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
    const direction: Vec3 = [dx, 0, dz];
    const hit = firstMapRayHitDistance(eye, direction, map, maxDepth, boxes);
    let previous = y;
    for (let d = .5; d <= (hit ?? maxDepth); d += .5) {
      const u = x + dx * d, v = z + dz * d;
      if (outside(u, v)) return { depth: d, obstacle: d <= 5 ? '边界' : undefined };
      if (map.sceneMode === 'indoor') continue;
      const ground = sampleTerrainHeight(map, u, v);
      if (ground >= eye[1]) {
        // Broad, steep terrace faces can fill the view across a plaza. A gentle rise cannot.
        return { depth: d, obstacle: d <= 11 && ground - previous > .5 ? '地形' : undefined };
      }
      previous = ground;
    }
    if (hit === null) return { depth: maxDepth };
    // Exclude a single thin rail at eye level.
    if (hit <= 4 && [-.3, .3].every(h =>
      firstMapRayHitDistance([x, eye[1] + h, z], direction, map, hit + .4, boxes) !== null))
      return { depth: hit, obstacle: '实物' };
    return { depth: hit, landmark: firstMapRayHitDistance(eye, direction, map, maxDepth, landmarks) === hit };
  }

  function walkAhead(yaw: number) {
    let feet = y;
    for (let i = 1; i <= 20; i++) {
      const d = i * .3;
      const { layers } = probe(x - Math.sin(yaw) * d, z - Math.cos(yaw) * d);
      const next = layers.find(l => Math.abs(l.y - feet) <= (l.stair ? .45 : slope * .3 + .05));
      if (!next) return (i - 1) * .3;
      feet = next.y;
    }
    return 6;
  }

  // A tall pillar can fall between two horizontal samples. Estimate the share
  // of the near view it covers at several elevations, not just at eye level.
  const nearby = boxes.filter(b => b.max[1] > y + .35 && b.min[1] < y + 4 &&
    b.min[0] < x + 4 && b.max[0] > x - 4 && b.min[2] < z + 4 && b.max[2] > z - 4);
  const columns = new Map<number, number>();
  const pitches = [-.43, -.28, -.12, 0, .14, .3, .47];
  function foreground(turn: number) {
    let full = 0, middle = 0;
    for (let i = -6; i <= 6; i++) {
      const key = (turn * 2 + i + 48) % 48;
      if (!columns.has(key)) {
        const a = originalYaw + key * sector / 2;
        const dx = -Math.sin(a), dz = -Math.cos(a);
        columns.set(key, pitches.filter(rise =>
          firstMapRayHitDistance(eye, [dx, rise, dz], map, 4, nearby) !== null).length);
      }
      const hits = columns.get(key)!;
      full += hits;
      if (Math.abs(i) <= 2) middle += hits;
    }
    return { foreground: full / (13 * pitches.length), middle: middle / (5 * pitches.length) };
  }

  function measure(turn: number) {
    const a = originalYaw + turn * sector;
    const yaw = turn ? Math.atan2(Math.sin(a), Math.cos(a)) : originalYaw;
    const view = fan.map(i => {
      const key = (i + turn + 24) % 24;
      if (!rays.has(key)) rays.set(key, trace(originalYaw + key * sector));
      return rays.get(key)!;
    });
    const center = view[3].obstacle;
    const blocked = view.filter(r => r.obstacle).length / view.length;
    const depth = view.reduce((n, r) => n + r.depth, 0) / view.length;
    const walk = walkAhead(yaw);
    const landmark = view.some(r => r.landmark);
    const route = exits.some(exit => Math.cos(yaw - exit) > Math.cos(sector * 2));
    const offshore = map.sceneMode === 'outdoor' && [6, 9, 12].filter(d =>
      wet(x - Math.sin(yaw) * d, z - Math.cos(yaw) * d)).length >= 2;
    return { yaw, center, blocked, depth, walk, landmark, route, offshore, ...foreground(turn) };
  }

  const original = measure(0);
  let selected = original;
  const pillar = original.center === '实物' && original.walk < 3 && original.middle >= 1 / 3 &&
    [-.5, .5].some(i => trace(originalYaw + i * sector).obstacle === '实物');
  const terrace = original.center === '地形' &&
    [-1, 1].some(i => trace(originalYaw + i * sector).obstacle === '地形');
  const wall = !!original.center && (original.blocked >= 5 / 7 || pillar || terrace);
  // An overhanging tabletop can block the first step while leaving the horizon clear.
  // Require a broad surface below eye level, with depth on the same solid (not a rail).
  const near = !wall && original.walk <= .6 ? objects.filter(b =>
    b.max[1] > y + .55 && b.max[1] < eye[1] && b.min[0] < x + 1.5 && b.max[0] > x - 1.5 &&
    b.min[2] < z + 1.5 && b.max[2] > z - 1.5) : [];
  const low = fan.map(i => near.some(b => {
    const a = originalYaw + i * sector;
    let hits = 0;
    for (const d of [.6, .8, 1, 1.2, 1.4]) {
      const u = x - Math.sin(a) * d, v = z - Math.cos(a) * d;
      if (u >= b.min[0] && u <= b.max[0] && v >= b.min[2] && v <= b.max[2] && ++hits === 2) return true;
    }
    return false;
  }));
  const lowHits = low.filter(Boolean).length;
  // A gap between a canopy and its counter may admit a single eye-level
  // ray while the two surfaces together fill the central field of view.
  const enclosed = original.middle >= .6 && original.foreground >= .55 && original.depth < 6;
  const crowded = !original.center && original.walk < 1.5 && (enclosed ||
    (original.foreground >= .35 && original.middle >= 1 / 3 && original.blocked >= 2 / 7));
  const severe = wall || crowded || (low[3] && lowHits >= 4);
  if (!severe && bend!==undefined && !original.landmark) {
    let best=-Infinity;
    for (let tick=1; tick<48; tick++) {
      const turn=(tick%2 ? 1 : -1)*Math.ceil(tick/2)/2;
      const alignment=Math.cos(originalYaw+turn*sector-bend);
      if (alignment<.74) continue;
      const view=measure(turn);
      // Two shelving runs can frame both sides while the middle of the
      // aisle is entirely clear. Do not trade a better view for a tighter gap.
      const framed=view.middle<.1 && view.walk>=4.5 && view.depth>original.depth+1 &&
        view.foreground<original.foreground && view.blocked<=original.blocked;
      if (view.walk<3 || view.depth<Math.max(6,original.depth*.70) ||
          view.center || (!framed && (view.foreground>.32 || view.middle>.2 || view.blocked>2/7))) continue;
      const score=alignment*5+view.depth*.16+view.walk*.22+Number(view.landmark)-view.foreground*4;
      if (score>best) {selected=view;best=score}
    }
  }
  if (severe) {
    let best = -Infinity;
    // If a generated heading points out of the arena, a small turn just
    // frames the boundary. Prefer a clear view into the playable space.
    const outward = map.sceneMode === 'outdoor' &&
      outside(x - Math.sin(originalYaw) * 5, z - Math.cos(originalYaw) * 5);
    const inward = Math.atan2(x, z);
    // At a blocked automatic entrance a clear view back to the door can win
    // on depth alone. Compare direction in room proportions, so the long
    // side of a narrow hall cannot dominate. At its centre this vanishes.
    const room = fromRoute && map.sceneMode === 'indoor' ? map.room : undefined;
    const rx = room ? 2 * (x - room.position[0]) / room.size[0] : 0;
    const rz = room ? 2 * (z - room.position[2]) / room.size[2] : 0;
    // At a counter the way out can be almost parallel to its edge.
    const minDepth = wall ? original.depth + 1 : Math.max(6, original.depth * .8);
    for (let tick = 1; tick < 48; tick++) {
      const turn = (tick % 2 ? 1 : -1) * Math.ceil(tick / 2) / 2;
      const view = measure(turn);
      if (view.center || view.blocked > 2 / 7 || view.walk < 3 || view.depth < minDepth || view.middle > .25) continue;
      // Favour a small turn once the safe, open view is established.
      const direction = outward ? 3 * Math.cos(view.yaw - inward) :
        -Math.abs(turn) * .45 - Math.max(0, Math.abs(turn) - 6) * 1.5;
      const intoHall = rx * Math.sin(view.yaw) + rz * Math.cos(view.yaw);
      const score = view.depth * .25 + view.walk * .3 + Number(view.landmark) * 2 + Number(view.route) + direction
        + 2 * intoHall
        - view.foreground * 4 - view.middle * 5
        - Math.max(0, Math.min(original.walk, 4.5) - view.walk) * .85 - Number(view.offshore) * 2;
      if (score > best) { selected = view; best = score; }
    }
  }
  const changed = selected !== original;
  const partial = changed && selected.foreground >= .35;
  const describe = (v: typeof original) => '眼高遮挡' + Math.round(v.blocked * 7) + '/7，近景遮挡采样' +
    Math.round(v.foreground * 100) + '%，平均视深' + v.depth.toFixed(1) +
    '米，直行探测' + v.walk.toFixed(1) + '米' + (v.landmark ? '，可见地标' : '') + (v.route ? '，朝向动线' : '');
  const reason = changed && !severe ? '沿墙起步，兼顾转角后的活动' : wall ? '出生正对' + original.center : low[3] && lowHits >= 4 ?
    '出生点前方的台面挡住起步（' + lowHits + '/7）' : crowded ? '出生近景遮挡且起步受阻' : '出生视野检查';
  const message = reason + '，' + describe(original) +
    (changed ? '。原地转向' + Math.round(selected.yaw / sector * 150) / 10 + '°，' + describe(selected) +
      (partial ? '。仍有明显近景遮挡，建议人工检查入口两侧。' : '') :
      severe ? '。没有明显更安全开阔的方向，保留原朝向。' : '。保留原朝向。');
  return { originalYaw, yaw: selected.yaw, changed, partial, message, original, selected, severe };
}
