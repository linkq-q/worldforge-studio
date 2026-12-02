import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import { regionContains } from '../shared/mapDesignRelations';
import { mapGuidePolyline } from '../shared/mapGuide';
import { terrainSlopeDegrees } from '../shared/mapTerrainAnalysis';
import { waterBoundaryPoints } from '../shared/mapWater';
import type { VisualZoneRegion } from '../shared/visualDirection';
import type { DraftFootprint } from './outdoorDraftPlacement';

type Destination = { kind: 'entrance' | 'activity'; name: string; x: number; z: number; reachable: boolean };
type Decision = { kind: 'junction' | 'entrance'; x: number; z: number; distanceMeters: number };
const approach = 3;
const round = (value: number) => Math.round(value * 10) / 10;
const neighbours = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;

/** Approximate authored ground circulation, including short unpainted approaches. This is a plan review, not a navmesh. */
export function measureOutdoorDraftCirculation(map: EditableMap, models: readonly DraftFootprint[]) {
  const [width, , depth] = map.box.size;
  const spawn = map.spawnPoints[0];
  const routes = map.guides.filter(g => g.tags.some(tag => ['route', 'road', 'circulation'].includes(tag)))
    .map(g => ({ id: g.id, width: g.width, points: mapGuidePolyline(g), cells: new Set<number>(), useful: false, bridge: g.tags.includes('bridge') }));
  // Elevated decks cannot be distinguished from obstacles using ground footprints alone.
  if (!spawn || map.sceneMode !== 'outdoor' || map.world || routes.some(r => r.bridge) || Math.max(width, depth) > 224) return;
  const step = Math.max(0.5, width / 224, depth / 224);
  const cols = Math.ceil(width / step), rows = Math.ceil(depth / step), cells = cols * rows;
  const xAt = (i: number) => (i % cols + 0.5) * step - width / 2;
  const zAt = (i: number) => (Math.floor(i / cols) + 0.5) * step - depth / 2;
  const cellAt = (x: number, z: number) => {
    const col = Math.floor((x + width / 2) / step), row = Math.floor((z + depth / 2) / step);
    return col < 0 || row < 0 || col >= cols || row >= rows ? -1 : row * cols + col;
  };
  const road = new Uint8Array(cells), clear = new Uint8Array(cells).fill(1);
  let budget = 4_000_000;
  function scan(x0: number, z0: number, x1: number, z1: number, fn: (i: number, x: number, z: number) => void) {
    const left = Math.max(0, Math.floor((x0 + width / 2) / step)), right = Math.min(cols - 1, Math.floor((x1 + width / 2) / step));
    const bottom = Math.max(0, Math.floor((z0 + depth / 2) / step)), top = Math.min(rows - 1, Math.floor((z1 + depth / 2) / step));
    budget -= Math.max(0, right - left + 1) * Math.max(0, top - bottom + 1);
    if (budget < 0) return;
    for (let row = bottom; row <= top; row++) {
      for (let col = left; col <= right; col++) {
        const i = row * cols + col;
        fn(i, xAt(i), zAt(i));
      }
    }
  }
  for (const r of routes) {
    const radius = r.width / 2 - map.playerRadius;
    if (radius <= 0) continue;
    for (let j = 1; j < r.points.length; j++) {
      const [x, z] = r.points[j - 1], [u, v] = r.points[j];
      const dx = u - x, dz = v - z, length = dx * dx + dz * dz;
      if (!length) continue;
      // Widen sub-cell centrelines just enough to keep a traversable diagonal sampled.
      const half = Math.max(step * 0.72, radius);
      scan(Math.min(x, u) - half, Math.min(z, v) - half, Math.max(x, u) + half, Math.max(z, v) + half, (i, px, pz) => {
        const t = Math.max(0, Math.min(1, ((px - x) * dx + (pz - z) * dz) / length));
        if ((px - x - t * dx) ** 2 + (pz - z - t * dz) ** 2 <= half * half) {
          road[i] = 1;
          r.cells.add(i);
        }
      });
    }
  }
  for (const m of models) {
    const c = Math.cos(m.yaw), s = Math.sin(m.yaw), w = m.width / 2 + map.playerRadius, d = m.depth / 2 + map.playerRadius;
    const sx = Math.abs(c) * w + Math.abs(s) * d, sz = Math.abs(s) * w + Math.abs(c) * d;
    scan(m.x - sx, m.z - sz, m.x + sx, m.z + sz, (i, x, z) => {
      if (Math.abs((x - m.x) * c - (z - m.z) * s) <= w && Math.abs((x - m.x) * s + (z - m.z) * c) <= d) clear[i] = 0;
    });
  }
  const seas = map.waterBodies.filter(w => w.type === 'ocean');
  const waters = map.waterBodies.filter(w => w.type !== 'ocean').map(w => ({ kind: 'polygon' as const, points: waterBoundaryPoints(w) }));
  budget -= cells * waters.reduce((n, w) => n + w.points.length, 1);
  if (budget < 0) return;
  for (let i = 0; i < cells; i++) {
    if (!clear[i]) continue;
    const x = xAt(i), z = zAt(i);
    if (terrainSlopeDegrees(map, x, z) > 30 || seas.some(w => sampleTerrainHeight(map, x, z) <= w.level + 0.02)
      || waters.some(w => regionContains(w, x, z))) clear[i] = 0;
  }
  // Bucketed Dijkstra. Cardinal edges cost ten, diagonals fourteen, and the body cannot cut through a corner.
  function flood(seeds: number[], roadOnly: boolean, maxMeters: number, initial?: Float64Array) {
    const dist = new Float64Array(cells).fill(Infinity), owner = new Int32Array(cells).fill(-1);
    const buckets: number[][] = [];
    for (const i of seeds) {
      if (i < 0 || !clear[i]) continue;
      const cost = initial?.[i] ?? 0;
      dist[i] = cost;
      owner[i] = i;
      (buckets[cost] ??= []).push(i);
    }
    for (let cost = 0; cost < buckets.length; cost++) {
      for (const i of buckets[cost] ?? []) {
        if (dist[i] !== cost) continue;
        const col = i % cols;
        for (const [dx, dz] of neighbours) {
          if (col + dx < 0 || col + dx >= cols) continue;
          const k = i + dz * cols + dx;
          const next = cost + (dx && dz ? 14 : 10);
          if (k < 0 || k >= cells || !clear[k] || (roadOnly && !road[k]) || next >= dist[k] || next * step / 10 > maxMeters) continue;
          if (dx && dz && (!clear[i + dx] || !clear[i + dz * cols])) continue;
          dist[k] = next;
          owner[k] = owner[i];
          (buckets[next] ??= []).push(k);
        }
      }
    }
    return { dist, owner };
  }
  const start = flood([cellAt(spawn[0], spawn[2])], false, approach);
  const entry: number[] = [];
  for (let i = 0; i < cells; i++) if (road[i] && Number.isFinite(start.dist[i])) entry.push(i);
  const network = flood(entry, true, Infinity, start.dist);
  const reached: number[] = [];
  for (let i = 0; i < cells; i++) if (Number.isFinite(network.dist[i])) reached.push(i);
  let entryHeading: { x: number; z: number; expectedYawDegrees: number; facingDot: number } | null = null;
  const edgeDistance = Math.min(width / 2 - Math.abs(spawn[0]), depth / 2 - Math.abs(spawn[2]));
  if (edgeDistance <= 4) {
    let sumX = 0, sumZ = 0, count = 0;
    for (const i of reached) {
      const dx = xAt(i) - spawn[0], dz = zAt(i) - spawn[2], radius = Math.hypot(dx, dz);
      if (radius < 3 || radius > 6 || network.dist[i] * step / 10 > 7) continue;
      sumX += dx / radius;
      sumZ += dz / radius;
      count++;
    }
    const length = Math.hypot(sumX, sumZ);
    if (count >= 3 && length / count >= 0.85) {
      const x = sumX / length, z = sumZ / length;
      // Three's play camera looks down local -Z, while generated asset doors face +Z.
      const dot = -Math.sin(map.spawnYaw) * x - Math.cos(map.spawnYaw) * z;
      const expectedYawDegrees = (Math.round(Math.atan2(-x, -z) * 180 / Math.PI) + 360) % 360;
      entryHeading = { x, z, expectedYawDegrees, facingDot: Math.max(-1, Math.min(1, dot)) };
    }
  }
  const spawnFacesAway = !!entryHeading && entryHeading.facingDot < -0.5;
  const lastMile = flood(reached, false, approach);
  const destinations: Destination[] = [], decisions: Decision[] = [];
  function destination(kind: Destination['kind'], name: string, x: number, z: number, samples: number[]) {
    budget -= samples.length * (routes.length + 1);
    if (budget < 0) return;
    let nearest = -1, cost = Infinity;
    for (const i of samples) {
      if (i < 0 || lastMile.owner[i] < 0) continue;
      const roadCell = lastMile.owner[i];
      const via = network.dist[roadCell] + lastMile.dist[i];
      if (via < cost) {
        cost = via;
        nearest = i;
      }
      for (const r of routes) if (r.cells.has(roadCell)) r.useful = true;
    }
    const reachable = nearest >= 0;
    destinations.push({ kind, name, x: round(x), z: round(z), reachable });
    if (kind === 'entrance' && reachable) decisions.push({ kind, x: round(x), z: round(z), distanceMeters: round(cost * step / 10) });
  }
  for (const m of models.filter(m => m.structure && m.width * m.depth >= 25)) {
    const offset = m.depth / 2 + map.playerRadius + step / 2;
    const x = m.x + Math.sin(m.yaw) * offset, z = m.z + Math.cos(m.yaw) * offset;
    destination('entrance', m.name, x, z, [cellAt(x, z)]);
  }
  const areas: { name: string; region: VisualZoneRegion }[] = [];
  for (const g of map.designSemantics.groups) if (g.region && (g.spatialRole === 'urban-fabric' || g.spatialRole === 'landmark-ensemble')) {
    areas.push({ name: g.name, region: g.region });
  }
  // Main-mode plans often name real fields and yards via surface calls, without separate design groups.
  for (const zone of map.visualSemantics.zones) if (zone.region && !zone.tags.includes('clear') && zone.tags.some(t => t === 'soil' || t === 'settlement')
    && zone.region.kind !== 'path' && zone.id.startsWith('code:')) areas.push({ name: zone.id.slice(5), region: zone.region });
  for (const { name, region } of areas) {
    budget -= cells * (region.kind === 'circle' ? 1 : region.points.length);
    if (budget < 0) return;
    const samples: number[] = [];
    let sx = 0, sz = 0;
    for (let i = 0; i < cells; i++) {
      if (!regionContains(region, xAt(i), zAt(i))) continue;
      samples.push(i);
      sx += xAt(i);
      sz += zAt(i);
    }
    if (samples.length * step ** 2 < 12 || samples.length > cells * 0.65 || !models.some(m => regionContains(region, m.x, m.z))) continue;
    destination('activity', name, sx / samples.length, sz / samples.length, samples);
  }
  if (budget < 0) return;
  const disconnectedRoutes = routes.filter(r => {
    let reachedArea = 0, missedArea = 0;
    for (const i of r.cells) {
      if (!clear[i]) continue;
      if (network.dist[i] < Infinity) reachedArea++;
      else missedArea++;
    }
    return !reachedArea || missedArea * step ** 2 > 4;
  }).map(r => r.id);
  // A junction needs three distinct outgoing arms and multiple routes serving a destination.
  // Test positions where those guide footprints meet. A decorative short spur contributes no arm.
  const useful = routes.filter(r => r.useful || entry.some(i => r.cells.has(i)));
  const seen = new Uint16Array(cells);
  for (const r of useful) {
    for (const cell of r.cells) if (network.dist[cell] < Infinity) seen[cell]++;
  }
  for (const cell of reached) {
    if (seen[cell] < 2) continue;
    const x = xAt(cell), z = zAt(cell), angles: number[] = [];
    for (const r of useful) if (r.cells.has(cell)) {
      for (let j = 1; j < r.points.length; j++) {
        const a = r.points[j - 1], b = r.points[j], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        if (!len) continue;
        // Intersect edges with a 3m ring around the candidate to suppress small kinks and guide caps.
        const along = ((x - a[0]) * dx + (z - a[1]) * dz) / len;
        const side = ((x - a[0]) * dz - (z - a[1]) * dx) / len;
        if (Math.abs(side) > 3) continue;
        const half = Math.sqrt(9 - side * side);
        for (const t of [along - half, along + half]) if (t >= 0 && t <= len) {
          const u = a[0] + dx * t / len, v = a[1] + dz * t / len, near = cellAt(u, v);
          if (near < 0 || !Number.isFinite(lastMile.dist[near])) continue;
          const angle = Math.atan2(v - z, u - x);
          if (!angles.some(other => Math.cos(angle - other) > 0.8)) angles.push(angle);
        }
      }
      budget -= r.points.length;
      if (budget < 0) return;
    }
    if (angles.length >= 3) decisions.push({ kind: 'junction', x: round(x), z: round(z), distanceMeters: round(network.dist[cell] * step / 10) });
  }
  decisions.sort((a, b) => a.distanceMeters - b.distanceMeters);
  const firstDecision = decisions[0] ?? null;
  const introduction = firstDecision?.distanceMeters ?? reached.reduce((n, i) => Math.max(n, network.dist[i] * step / 10), 0);
  const openingLimitMeters = round(Math.min(18, Math.max(10, Math.min(width, depth) * 0.24)));
  const openingExcessMeters = destinations.length >= 2 ? Math.max(0, round(introduction - openingLimitMeters)) : 0;
  const unreachableDestinations = destinations.filter(d => !d.reachable);
  // A short open courtyard or a solitary cabin can work without a drawn path.
  const missingRoutePlan = !routes.length && destinations.length >= 2
    && destinations.some(d => Math.hypot(d.x - spawn[0], d.z - spawn[2]) > 8);
  // A planar return loop encloses off-road space. Wide junctions or roads blocked by a crate do not count.
  const rim: number[] = [], visited = new Uint8Array(cells);
  for (let i = 0; i < cells; i++) if (i < cols || i >= cells - cols || i % cols === 0 || i % cols === cols - 1) rim.push(i);
  function outsideRoad(seeds: number[]) {
    const queue: number[] = [];
    function add(i: number) {
      if (visited[i] || network.dist[i] !== Infinity) return;
      visited[i] = 1;
      queue.push(i);
    }
    for (const i of seeds) add(i);
    let interior = 0;
    for (let n = 0; n < queue.length; n++) {
      const i = queue[n], col = i % cols;
      if (!road[i]) interior++;
      if (col) add(i - 1);
      if (col < cols - 1) add(i + 1);
      if (i >= cols) add(i - cols);
      if (i < cells - cols) add(i + cols);
    }
    return interior * step ** 2;
  }
  outsideRoad(rim);
  let hasReturnLoop = false;
  for (let i = 0; i < cells; i++) {
    if (!visited[i] && network.dist[i] === Infinity && outsideRoad([i]) >= 12) {
      hasReturnLoop = true;
      break;
    }
  }
  return {
    routeCount: routes.length, spawnConnected: entry.length > 0, destinationCount: destinations.length, destinations,
    unreachableCount: unreachableDestinations.length, unreachableDestinations, disconnectedRoutes, firstDecision,
    openingLimitMeters, openingExcessMeters, hasReturnLoop, missingRoutePlan, entryHeading, spawnFacesAway
  };
}

export type OutdoorDraftCirculation = NonNullable<ReturnType<typeof measureOutdoorDraftCirculation>>;

export function needsOutdoorCirculationReview(m: OutdoorDraftCirculation): boolean {
  return m.routeCount ? !m.spawnConnected || m.spawnFacesAway || m.disconnectedRoutes.length > 0 || m.unreachableCount > 0 || m.openingExcessMeters > 0
    : m.missingRoutePlan;
}

export function compareOutdoorDraftCirculation(before: OutdoorDraftCirculation, after: OutdoorDraftCirculation): 'improved' | 'retained' | 'regressed' {
  // Keep established stops. An inaccessible facility may move farther to acquire its first connection.
  const remaining = [...after.destinations];
  for (const d of [...before.destinations].sort((a, b) => Number(b.reachable) - Number(a.reachable))) {
    const sameFacility = (n: Destination) => n.kind === d.kind && n.name === d.name;
    let i = remaining.findIndex(n => sameFacility(n) && (!d.reachable || n.reachable)
      && (d.kind === 'activity' || Math.hypot(n.x - d.x, n.z - d.z) <= 2));
    if (i < 0 && !d.reachable) i = remaining.findIndex(n => sameFacility(n) && n.reachable);
    if (i < 0) return 'regressed';
    remaining.splice(i, 1);
  }
  const comparableOpening = before.spawnConnected && before.destinationCount >= 2 && after.destinationCount >= 2;
  if ((before.spawnConnected && !after.spawnConnected) || after.unreachableCount > before.unreachableCount
    || (before.entryHeading && !before.spawnFacesAway && after.spawnFacesAway)
    || after.disconnectedRoutes.some(id => !before.disconnectedRoutes.includes(id))
    || (comparableOpening && after.openingExcessMeters > before.openingExcessMeters + 1)) return 'regressed';
  if (after.unreachableCount < before.unreachableCount
    || (before.spawnFacesAway && after.entryHeading && after.entryHeading.facingDot > 0.5)
    || (after.destinations.some(d => d.reachable) && ((!before.spawnConnected && after.spawnConnected)
      || (after.routeCount >= before.routeCount && after.disconnectedRoutes.length < before.disconnectedRoutes.length)))
    || (comparableOpening && after.openingExcessMeters + 1 < before.openingExcessMeters)) return 'improved';
  return 'retained';
}
