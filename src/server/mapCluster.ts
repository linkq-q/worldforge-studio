import { getMapBounds, sampleTerrainHeight, type EditableMap, type MapObjectAabb } from '../shared/map';
import { isPointInsidePlayableArea } from '../shared/mapLayout';
import { isNearWater } from '../shared/mapWater';
import { mapGuidePolyline } from '../shared/mapGuide';

export const CLUSTER_API_PROMPT = `api.cluster({center:[x,z],radius,passage,formation:'courtyard'|'cluster',groupId?,items:[{assetId,dimensions?:[width,height,depth],name?},...]}) returns placement references in input order. Omit dimensions to use asset size; set them only for a custom fit. Prefer it for a related ground-level group of 2–12 objects. 'cluster' fixes the first item at center and turns companions toward it. 'courtyard' faces items toward an open center. Choose a generous outer radius in metres including the footprints and minimum edge gap (passage) between members. Declare routes first. For item disc r=hypot(width,depth)/2, cluster radius must exceed first r + passage + 2 × largest companion r; courtyard radius at least 2.5 × largest r. Use dry open ground clear of all prior footprints and routes. Outdoor clusters can expand or shift a few metres to fit; split crowded groups. Use place for exact positions.`;

export interface ClusterInput {
  center: [number, number];
  radius: number;
  passage: number;
  formation: 'cluster' | 'courtyard';
  groupId?: string;
  items: { name?: string; assetId?: string; dimensions?: [number, number, number] }[];
}

// Circumscribed discs keep the requested gap even when models turn to face the center.
export function solveCluster(
  input: ClusterInput,
  map: EditableMap,
  occupied: MapObjectAabb[],
  segmentDistance: (x: number, z: number, a: [number, number], b: [number, number]) => number,
  onAdjustment?: (note: string) => void,
  sizing?: {
    measure: (assetId: string) => [number, number, number] | undefined;
    unavailable?: (assetId: string) => boolean;
    onNoFit?: (reason: string) => void;
  }
) {
  const validVector = (v: number[], n: number) => Array.isArray(v) && v.length === n && Array.from(v).every(Number.isFinite);
  if (!input || !validVector(input.center, 2) || !Number.isFinite(input.radius) || input.radius <= 0
    || !Number.isFinite(input.passage) || input.passage < 0 || !['cluster','courtyard'].includes(input.formation)
    || !Array.isArray(input.items) || input.items.length < 2 || input.items.length > 12) {
    throw new Error('invalid_map_code_cluster');
  }
  if (sizing?.onNoFit && input.items.some(t => typeof t?.assetId==='string' && sizing.unavailable?.(t.assetId))) {
    sizing.onNoFit('有成员缺失');
    return [];
  }
  const { center: [cx, cz], radius, passage } = input;
  const items = Array.from(input.items, item => {
    const dimensions = item?.dimensions === undefined && typeof item?.assetId === 'string'
      ? sizing?.measure(item.assetId) : item?.dimensions;
    if (!dimensions || !validVector(dimensions, 3) || dimensions.some(d => d <= 0)) {
      throw new Error('invalid_map_code_cluster');
    }
    return { dimensions };
  });
  const court = input.formation === 'courtyard';
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const adaptive = map.sceneMode === 'outdoor';
  const bounds = getMapBounds(map);
  const routes = map.guides.map(guide => ({ points: mapGuidePolyline(guide), half: guide.width / 2 }));
  const phase = (map.seed * 0.61803398875 + cx * 0.13 + cz * 0.37) * 2 * Math.PI;
  const radii = items.map(({ dimensions: [w,,d] }) => Math.hypot(w, d) / 2);
  // A companion must fit between the central disc (or empty court) and the outer edge.
  const minimum = court ? 2.5 * Math.max(...radii) : radii[0] + passage + 2 * Math.max(...radii.slice(1));
  const limit = adaptive ? radius + Math.min(3, Math.max(1.5, radius)) : radius;
  const required = radius >= minimum ? radius : Math.min(limit, Math.ceil(minimum * 100) / 100);
  const sizes = adaptive ? [...new Set([required, Math.min(limit, required * 1.2), limit])].filter(r => r >= minimum) : [radius];
  const originalOrder = items.map((_, i) => i);
  const largeFirst = [...originalOrder].sort((a,b) => !court && (a === 0 || b === 0) ? a-b : radii[b]-radii[a]);
  let failed = 0;
  const rejected = { boundary: 0, member: 0, occupied: 0, route: 0, water: 0 };

  function attempt(x0: number, z0: number, outer: number, alternate: boolean) {
    const placed: { x: number; z: number; r: number; rotationY: number }[] = [];
    const reach = outer + passage;
    const nearby = occupied.filter(b => b.min[0] <= x0+reach && b.max[0] >= x0-reach && b.min[2] <= z0+reach && b.max[2] >= z0-reach);
    for (const i of alternate ? largeFirst : originalOrder) {
      const r = radii[i];
      const anchor = !court && i === 0;
      const min = anchor ? 0 : court ? outer * 0.2 + r : radii[0] + passage + r;
      const max = outer - r;
      const heading = phase + (alternate ? Math.PI / 3 : 0) + (court ? i * 2 * Math.PI / items.length : i * 2.39996323);
      for (let k = 0; min <= max + 1e-8 && k < (anchor ? 1 : 72); k++) {
        const angle = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 36;
        const distance = anchor ? 0 : min + (max - min) * (court ? 1 - k % 3 * 0.35 : k % 3 * 0.4);
        const x = x0 + Math.sin(angle) * distance, z = z0 + Math.cos(angle) * distance;
        if (x-r < bounds.minX || x+r > bounds.maxX || z-r < bounds.minZ || z+r > bounds.maxZ
          || (room && (Math.abs(x-room.position[0])+r > room.size[0]/2 || Math.abs(z-room.position[2])+r > room.size[2]/2 || items[i].dimensions[1] > room.size[1]))
          || (adaptive && !isPointInsidePlayableArea(map.layout, map.box.size, x, z))) { rejected.boundary++; continue; }
        if (placed.some(p => Math.hypot(x-p.x,z-p.z) + 1e-8 < r+p.r+passage)) { rejected.member++; continue; }
        // Outdoor groups sit on terrain. An upper floor only blocks them when
        // the item or a standing player would run out of headroom underneath.
        const top = adaptive ? sampleTerrainHeight(map, x, z) + Math.max(1.8, items[i].dimensions[1]) + .15 : Infinity;
        if (nearby.some(b => b.min[1] < top && Math.hypot(Math.max(b.min[0]-x,0,x-b.max[0]), Math.max(b.min[2]-z,0,z-b.max[2])) < r+passage)) { rejected.occupied++; continue; }
        if (routes.some(({points,half}) => points.some((p,j) => j > 0 && segmentDistance(x,z,points[j-1],p) < half+r))) { rejected.route++; continue; }
        if (adaptive && isNearWater(map, x, z, 0)) { rejected.water++; continue; }
        placed[i] = { x, z, r, rotationY: anchor ? 0 : Math.atan2(x0-x,z0-z) };
        break;
      }
      if (!placed[i]) { failed = i; return; }
    }
    return placed;
  }

  // Retain the original seeded solution whenever possible. Try the same pivot before
  // searching concentric rings. Size, order of returned references and passage never change.
  const travel = Math.min(8, map.box.size[0] / 8, map.box.size[2] / 8);
  if (minimum <= limit && Number.isFinite(minimum)) {
    for (let ring = 0; ring <= (adaptive ? 10 : 0); ring++) {
      const shift = travel * ring / 10;
      const steps = ring === 0 ? 1 : 24;
      for (const outer of sizes) {
        if (outer > limit) continue;
        for (let j = 0; j < steps; j++) {
          const angle = j * 2 * Math.PI / steps;
          const x = cx + Math.cos(angle) * shift, z = cz + Math.sin(angle) * shift;
          const initial = attempt(x, z, outer, false);
          const result = initial ?? (adaptive && (failed !== 0 || court) ? attempt(x, z, outer, true) : undefined);
          if (!result) continue;
          if (shift || outer !== radius || !initial) onAdjustment?.(`物件组 ${input.groupId || input.center.join(',')} ${initial ? '' : '重新排布，'}平移 ${shift.toFixed(2)} 米，半径 ${radius} → ${outer.toFixed(2)} 米`);
          return result;
        }
      }
    }
  }
  const cause = minimum > limit ? 'radius' : Object.entries(rejected).sort((a,b) => b[1]-a[1])[0][0];
  if (sizing?.onNoFit) {
    const reason = cause === 'radius'
      ? `可用半径 ${radius} 米，整组至少需要 ${Math.ceil(minimum * 100) / 100} 米`
      : ({ boundary:'超出边界', member:'组内间距不足', occupied:'已有物件占位', route:'与通道冲突', water:'水面占位' }[cause] ?? '没有足够净空');
    sizing.onNoFit(reason);
    return [];
  }
  throw new Error(`cluster_no_fit:item=${failed},center=${cx},${cz},radius=${radius},minimum=${Math.ceil(minimum * 100) / 100},cause=${cause}. Choose a clear center away from footprints, routes and water, enlarge radius or split group.`);
}
