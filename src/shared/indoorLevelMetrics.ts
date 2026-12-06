import { firstMapRayHitDistance, getMapObjectAabbs, getMapPlayerMetrics, type EditableMap } from './map';
import { foundationSurfaceHeightAt, foundationWorldBoundary, measureFoundationAccess } from './mapFoundationAccess';
import { roomContainsPoint } from './roomOutline';
import type { Vec3 } from './protocol';

/**
 * Multi-level circulation and cross-level sightlines for one indoor room.
 * Targets are inferred from level-design practice (Dormans cycles, Hullett choke points and split levels),
 * not measured against shipped maps; treat findings as diagnostics, never as automatic repairs.
 */
export interface IndoorLevelMetrics {
  /** Walkable regions reached from spawn: the floor plus each deck and stair or ramp. */
  regions: number;
  connections: number;
  /** Independent loops, E - V + C. On this graph every loop changes level through at least two connectors. */
  loops: number;
  /** Decks reachable by only one connector. */
  deadEnds: string[];
  /** Regions whose removal disconnects the level (articulation points other than the floor). */
  cutRegions: string[];
  /** Stairs or ramps narrower than two player diameters. */
  narrowConnectors: string[];
  /** Per deck: share of floor samples a player standing on it can see, and share of floor samples that can see a hider on it. */
  sightlines: Array<{ id: string; name: string; overlook: number; exposure: number }>;
}

const OVERLOOK_RANGE: [number, number] = [0.15, 0.4];
const MAX_DEAD_END_SHARE = 0.3;

export function measureIndoorLevel(map: EditableMap): IndoorLevelMetrics | undefined {
  const room = map.sceneMode === 'indoor' ? map.room : null;
  if (!room) return;
  // Building plinths carry models and are not walked on; every other foundation is a floor, deck, stair or ramp.
  const walkable = map.objects.filter((object) => object.visible && object.foundation && !object.foundation.linkedObjectIds.length);
  if (!walkable.length) return;
  const byId = new Map(walkable.map((object) => [object.id, object]));
  const access = measureFoundationAccess(map);
  const unreachable = new Set(access.unreachable);
  const nodes = ['ground', ...walkable.filter((object) => !unreachable.has(object.id)).map((object) => object.id)];
  const index = new Map(nodes.map((id, i) => [id, i]));
  const adjacency = nodes.map(() => new Set<number>());
  for (const [a, b] of access.links) {
    const i = index.get(a), j = index.get(b);
    if (i === undefined || j === undefined || i === j) continue;
    adjacency[i].add(j);
    adjacency[j].add(i);
  }
  const edges = adjacency.reduce((sum, set) => sum + set.size, 0) / 2;
  const { articulation, components } = articulationPoints(adjacency);
  const isConnector = (id: string) => byId.get(id)?.foundation?.top !== 'level';
  const name = (id: string) => byId.get(id)?.name ?? id;
  const decks = nodes.filter((id) => id !== 'ground' && !isConnector(id));
  const { radius } = getMapPlayerMetrics(map);
  const boxes = getMapObjectAabbs(map);
  return {
    regions: nodes.length,
    connections: edges,
    loops: edges - nodes.length + components,
    deadEnds: decks.filter((id) => adjacency[index.get(id)!].size <= 1).map(name),
    cutRegions: [...articulation].filter((i) => i !== 0).map((i) => name(nodes[i])),
    narrowConnectors: nodes.filter((id) => id !== 'ground' && isConnector(id)
      && Math.min(byId.get(id)!.foundation!.width, byId.get(id)!.foundation!.depth) * Math.abs(byId.get(id)!.transform.scale[0]) < radius * 4).map(name),
    sightlines: decks.map((id) => ({ id, name: name(id), ...deckSightlines(map, byId.get(id)!, boxes) }))
  };
}

/** Plain Tarjan over a small undirected graph; returns cut vertices and the component count. */
function articulationPoints(adjacency: Set<number>[]) {
  const order = new Array<number>(adjacency.length).fill(-1);
  const low = new Array<number>(adjacency.length).fill(0);
  const articulation = new Set<number>();
  let time = 0, components = 0;
  const visit = (u: number, parent: number) => {
    order[u] = low[u] = time++;
    let children = 0;
    for (const v of adjacency[u]) {
      if (order[v] < 0) {
        children++;
        visit(v, u);
        low[u] = Math.min(low[u], low[v]);
        if (parent >= 0 && low[v] >= order[u]) articulation.add(u);
      } else if (v !== parent) low[u] = Math.min(low[u], order[v]);
    }
    if (parent < 0 && children > 1) articulation.add(u);
  };
  for (let u = 0; u < adjacency.length; u++) if (order[u] < 0) { components++; visit(u, -1); }
  return { articulation, components };
}

/**
 * Collider rays between eye points near the deck edge and a 2 m floor grid.
 * shortcut: deck slabs occlude as axis-aligned boxes, so L-shaped decks over-occlude; upgrade to polygon slabs if that skews results.
 */
function deckSightlines(map: EditableMap, deck: EditableMap['objects'][number], boxes: ReturnType<typeof getMapObjectAabbs>) {
  const room = map.room!;
  const { eyeHeight } = getMapPlayerMetrics(map);
  const hider = 0.8;
  const boundary = foundationWorldBoundary(deck);
  const cx = boundary.reduce((sum, [x]) => sum + x, 0) / boundary.length;
  const cz = boundary.reduce((sum, [, z]) => sum + z, 0) / boundary.length;
  const step = Math.max(1, Math.ceil(boundary.length / 12));
  const deckPoints: Vec3[] = [];
  for (let i = 0; i < boundary.length; i += step) {
    const [bx, bz] = boundary[i];
    const length = Math.hypot(cx - bx, cz - bz) || 1;
    const x = bx + (cx - bx) / length * 0.6, z = bz + (cz - bz) / length * 0.6;
    const top = foundationSurfaceHeightAt(deck, x, z);
    if (top !== null) deckPoints.push([x, top, z]);
  }
  const floorY = room.position[1];
  const floor: Array<[number, number]> = [];
  for (let x = room.position[0] - room.size[0] / 2 + 1; x < room.position[0] + room.size[0] / 2; x += 2) {
    for (let z = room.position[2] - room.size[2] / 2 + 1; z < room.position[2] + room.size[2] / 2; z += 2) {
      if (roomContainsPoint(room, x, z, 0.3) && foundationSurfaceHeightAt(deck, x, z) === null) floor.push([x, z]);
    }
  }
  if (!deckPoints.length || !floor.length) return { overlook: 0, exposure: 0 };
  const clear = (from: Vec3, to: Vec3) => {
    const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const length = Math.hypot(...d);
    if (length < 0.01) return true;
    const hit = firstMapRayHitDistance(from, [d[0] / length, d[1] / length, d[2] / length], map, length - 0.05, boxes);
    return hit === null;
  };
  let overlook = 0, exposure = 0;
  for (const [x, z] of floor) {
    if (deckPoints.some(([px, py, pz]) => clear([px, py + eyeHeight, pz], [x, floorY + hider, z]))) overlook++;
    if (deckPoints.some(([px, py, pz]) => clear([x, floorY + eyeHeight, z], [px, py + hider, pz]))) exposure++;
  }
  const round = (value: number) => Math.round(value / floor.length * 100) / 100;
  return { overlook: round(overlook), exposure: round(exposure) };
}

export function indoorLevelFindings(metrics: IndoorLevelMetrics): string[] {
  const findings: string[] = [];
  const decks = metrics.sightlines.length;
  if (decks && metrics.loops < 1) findings.push('楼层之间没有环路：上下层只能原路返回，追逃缺少绕圈路线，建议给主要夹层加第二部楼梯、坡道或可跳下的边');
  if (decks && metrics.deadEnds.length / decks > MAX_DEAD_END_SHARE) findings.push(`${metrics.deadEnds.length}/${decks} 个平台只有一个出入口（${metrics.deadEnds.slice(0, 4).join('、')}），死胡同偏多`);
  if (metrics.cutRegions.length) findings.push(`${metrics.cutRegions.slice(0, 4).join('、')} 是唯一通道，被堵住会切断部分楼层`);
  if (metrics.narrowConnectors.length) findings.push(`${metrics.narrowConnectors.slice(0, 4).join('、')} 宽度不足两人并行`);
  for (const line of metrics.sightlines) {
    if (line.overlook < OVERLOOK_RANGE[0]) findings.push(`${line.name} 俯瞰下层仅 ${Math.round(line.overlook * 100)}%，高处视野被遮挡`);
    else if (line.overlook > OVERLOOK_RANGE[1]) findings.push(`${line.name} 俯瞰下层达 ${Math.round(line.overlook * 100)}%，下层缺少遮挡`);
  }
  return findings;
}

export function formatIndoorLevel(metrics: IndoorLevelMetrics): string {
  const sight = metrics.sightlines.map((line) => `${line.name} 俯瞰 ${Math.round(line.overlook * 100)}%/被看 ${Math.round(line.exposure * 100)}%`).join('，');
  return `立体动线：${metrics.regions} 个可走区域、${metrics.connections} 处连接、${metrics.loops} 个跨层环路，死胡同平台 ${metrics.deadEnds.length} 个，唯一通道 ${metrics.cutRegions.length} 处。${sight ? '跨层视线（碰撞盒估算）：' + sight + '。' : ''}`;
}
