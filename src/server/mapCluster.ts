import { getMapBounds, type EditableMap, type MapObjectAabb } from '../shared/map';
import { mapGuidePolyline } from '../shared/mapGuide';

export const CLUSTER_API_PROMPT = `api.cluster({center:[x,z],radius,passage,formation:'courtyard'|'cluster',groupId?,items:[{assetId,dimensions:[width,height,depth],name?},...]}) returns placement references in input order. Prefer it for a related ground-level group of 2–12 objects. 'cluster' fixes the first item at center and turns companions toward it. 'courtyard' faces items toward an open center. Choose a generous outer radius in metres including the footprints and minimum edge gap (passage) between members. Declare routes first. Bounded seeded search avoids earlier footprints, routes and boundaries. If cluster_no_fit, move the center, increase radius, or split the group. Use place for exact positions.`;

export interface ClusterInput {
  center: [number, number];
  radius: number;
  passage: number;
  formation: 'cluster' | 'courtyard';
  groupId?: string;
  items: { name?: string; assetId?: string; dimensions: [number, number, number] }[];
}

// Circumscribed discs keep the requested gap even when models turn to face the center.
export function solveCluster(
  input: ClusterInput,
  map: EditableMap,
  occupied: MapObjectAabb[],
  segmentDistance: (x: number, z: number, a: [number, number], b: [number, number]) => number
) {
  const validVector = (v: number[], n: number) => Array.isArray(v) && v.length === n && Array.from(v).every(Number.isFinite);
  if (!input || !validVector(input.center, 2) || !Number.isFinite(input.radius) || input.radius <= 0
    || !Number.isFinite(input.passage) || input.passage < 0 || !['cluster','courtyard'].includes(input.formation)
    || !Array.isArray(input.items) || input.items.length < 2 || input.items.length > 12
    || Array.from(input.items).some(item => !item || !validVector(item.dimensions, 3) || item.dimensions.some(d => d <= 0))) {
    throw new Error('invalid_map_code_cluster');
  }
  const { center: [cx, cz], radius, passage, items } = input;
  const court = input.formation === 'courtyard';
  const room = map.sceneMode === 'indoor' ? map.room : null;
  const bounds = getMapBounds(map);
  const routes = map.guides.map(guide => ({ points: mapGuidePolyline(guide), half: guide.width / 2 }));
  const placed: { x: number; z: number; r: number; rotationY: number }[] = [];
  const phase = (map.seed * 0.61803398875 + cx * 0.13 + cz * 0.37) * 2 * Math.PI;
  for (const [i, item] of items.entries()) {
    const [w, h, d] = item.dimensions;
    const r = Math.hypot(w, d) / 2;
    const anchor = !court && i === 0;
    const min = anchor ? 0 : court ? radius * 0.2 + r : placed[0].r + passage + r;
    const max = radius - r;
    const heading = phase + (court ? i * 2 * Math.PI / items.length : i * 2.39996323);
    for (let k = 0; min <= max && k < (anchor ? 1 : 72); k++) {
      // Try the desired sector first, then alternate clockwise and counterclockwise offsets.
      const angle = heading + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 36;
      const distance = anchor ? 0 : min + (max - min) * (court ? 1 - k % 3 * 0.35 : k % 3 * 0.4);
      const x = cx + Math.sin(angle) * distance, z = cz + Math.cos(angle) * distance;
      if (x-r < bounds.minX || x+r > bounds.maxX || z-r < bounds.minZ || z+r > bounds.maxZ) continue;
      if (room && (Math.abs(x-room.position[0])+r > room.size[0]/2 || Math.abs(z-room.position[2])+r > room.size[2]/2 || h > room.size[1])) continue;
      if (placed.some(p => Math.hypot(x-p.x,z-p.z) + 1e-8 < r+p.r+passage)) continue;
      if (occupied.some(b => Math.hypot(Math.max(b.min[0]-x,0,x-b.max[0]), Math.max(b.min[2]-z,0,z-b.max[2])) < r+passage)) continue;
      if (routes.some(({points,half}) => points.some((p,j) => j > 0 && segmentDistance(x,z,points[j-1],p) < half+r))) continue;
      placed.push({ x, z, r, rotationY: anchor ? 0 : Math.atan2(cx-x,cz-z) });
      break;
    }
    if (placed.length === i) throw new Error(`cluster_no_fit:item=${i},center=${cx},${cz},radius=${radius}. Move center, enlarge radius or split group.`);
  }
  return placed;
}
