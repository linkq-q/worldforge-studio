import { getObjectWorldTransforms, type EditableMap, type MapObjectAabb, type WorldTransform } from './map';
import { inspectModelSpace, type Aabb } from './modelBounds';
import { buildManduckProbe, withWalkGeometry } from './manduckCirculation';
import { MANDUCK_STANDING } from './manduckGameplay';
import type { Vec3 } from './protocol';

export function targetPlayers(value?: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 16 ? value : 8;
}

// Collision prioritizes bulky pieces. A cabinet may lose its back panel in that
// reduction, while a single fallback hull can fill an entirely empty frame.
function coverShape(model: unknown) {
  const { localBounds, parts } = inspectModelSpace(model);
  const nodes = (model as { nodes?: { id?: string; tags?: { tag?: string; value?: string }[] }[] })?.nodes;
  const glass = new Set(Array.isArray(nodes) ? nodes.filter(n => Array.isArray(n.tags)
    && n.tags.some(t => t?.tag === 'base' && t.value === 'glass')).map(n => n.id) : []);
  return { bounds: localBounds, parts, panels: parts.filter(p => !glass.has(p.nodeId)) };
}

// Adjacent panels can share a silhouette. At every break in their vertical
// spans, the full body width must still be backed by nearby solid pieces.
function screens(panels: Aabb[], axis: 0 | 2, left: number, right: number, low: number, high: number) {
  const strip = panels.filter(p => p.max[axis] > left && p.min[axis] < right && p.max[1] > low && p.min[1] < high);
  const cuts = new Set([low]);
  for (const p of strip) if (p.max[1] < high - 1e-6) cuts.add(p.max[1]);
  for (const y of cuts) {
    let edge = left;
    for (const { min, max } of strip) {
      if (min[axis] > edge + 1e-6) break;
      if (min[1] <= y + 1e-6 && max[1] > y + 1e-6) edge = Math.max(edge, max[axis]);
      if (edge >= right - 1e-6) break;
    }
    if (edge < right - 1e-6) return false;
  }
  return true;
}

const r = MANDUCK_STANDING.radius;
const identity: WorldTransform = { position:[0,0,0], scale:[1,1,1], rotation:[0,0,0] };

// Project in the model's own frame so a rotated shelf does not gain a thick,
// solid corner. Standing and approach are still checked in world space.
function* faces(bounds: Aabb, panels: Aabb[], transform: WorldTransform) {
  const { position:[px,py,pz], rotation:[pitch,yaw,roll], scale } = transform;
  if (pitch || roll || scale.some(n => n <= 0)) return;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const { min, max } = bounds;
  if ((max[1] - min[1]) * scale[1] < .7) return;
  for (const normal of [0,2] as const) {
    const axis = normal === 0 ? 2 : 0, half = r / scale[axis];
    const mid = (max[axis] + min[axis]) / 2;
    const range = mid - min[axis] - half;
    if (range < -1e-6) continue;
    const span = range - .14 / scale[axis];
    for (const sign of [1,-1]) {
      const nx = sign * (normal === 0 ? c : s), nz = sign * (normal === 0 ? -s : c);
      const edge = sign > 0 ? max[normal] : min[normal];
      const near = panels.filter(p => (sign > 0 ? edge - p.max[normal] : p.min[normal] - edge)
        * scale[normal] <= MANDUCK_STANDING.height).sort((a,b) => a.min[axis] - b.min[axis]);
      if (!near.length) continue;
      for (const along of span > half ? [mid, mid - span, mid + span] : [mid]) {
        const u = (normal === 0 ? edge : along) * scale[0], v = (normal === 2 ? edge : along) * scale[2];
        const x = px + u * c + v * s + nx * (r + .16), z = pz - u * s + v * c + nz * (r + .16);
        yield { x,z,nx,nz, backed(y:number) {
          const low = (y - py + .45) / scale[1], high = (y - py + .95) / scale[1];
          return min[1] <= low && max[1] >= high && screens(near, axis, along-half, along+half, low, high);
        } };
      }
    }
  }
}

// Reject positions where thin shelves, legs or ledges omitted by the
// movement approximation would cut into the standing capsule. Keep the
// opening under canopies: the overall bounds only prune distant checks.
function standingScene(map: EditableMap, boxes: MapObjectAabb[], eligible: Set<string>) {
  const transforms = getObjectWorldTransforms(map);
  const assets = new Map(map.assets?.map(a => [a.id,a]));
  const objects = new Map(map.objects.map(o => [o.id,o]));
  const shapes = new Map<string, ReturnType<typeof coverShape>>();
  const checked = new Set<string>();
  const candidates: {objectId:string; sides:ReturnType<typeof faces>}[] = [];
  const contacts: ((x:number,y:number,z:number)=>boolean)[] = [];
  for (const box of boxes) {
    const { objectId } = box;
    if (checked.has(objectId)) continue;
    const t = transforms.get(objectId);
    const object = objects.get(objectId);
    const asset = !object?.foundation && object?.assetId && assets.get(object.assetId);
    if (!asset || !t) {
      if (eligible.has(objectId)) candidates.push({objectId,sides:faces(box,[box],identity)});
      continue;
    }
    let shape = shapes.get(asset.id);
    if (!shape) {
      shape = coverShape(asset.modelJson);
      shapes.set(asset.id,shape);
    }
    const {bounds,panels,parts} = shape;
    if (!bounds) {
      if (eligible.has(objectId)) candidates.push({objectId,sides:faces(box,[box],identity)});
      continue;
    }
    checked.add(objectId);
    if (eligible.has(objectId)) candidates.push({objectId, sides:faces(bounds,panels,t)});
    const {position:[px,py,pz],rotation:[pitch,yaw,roll],scale:[sx,sy,sz]}=t;
    if (pitch || roll || Math.min(sx,sy,sz)<=0) continue;
    const c=Math.cos(yaw), s=Math.sin(yaw), height=MANDUCK_STANDING.height;
    const reach = Math.hypot(bounds.max[0]*sx,bounds.max[2]*sz)+r;
    contacts.push((x,y,z)=>{
      if (Math.abs(x-px)>reach || Math.abs(z-pz)>reach || y>=py+bounds.max[1]*sy || y+height<=py) return false;
      const u = (x-px)*c-(z-pz)*s, v = (x-px)*s+(z-pz)*c;
      const intersects = ({min,max}:Aabb) => {
        const dx=Math.max(0,min[0]*sx-u,u-max[0]*sx), dz=Math.max(0,min[2]*sz-v,v-max[2]*sz);
        const dy=Math.max(0,py+min[1]*sy-(y+height-r),y+r-(py+max[1]*sy));
        return dx*dx+dy*dy+dz*dz < r*r-1e-6;
      };
      return intersects(bounds) && parts.some(intersects);
    });
  }
  return {candidates, free:(x:number,y:number,z:number)=>!contacts.some(test=>test(x,y,z))};
}

// A conservative proxy for standing space beside cover. Test clear approach and
// headroom, not the number of model meshes or the number of individual chairs.
// A spot is not a guarantee that a moving hunter will fail to notice the player.
export function measureCoverReserve(
  map: EditableMap,
  boxes: MapObjectAabb[],
  eligible: Set<string>,
  wet: (x: number, z: number) => boolean,
  zoneAt: (p: Vec3) => string | undefined,
  target?: number
) {
  const players = targetPlayers(target),
    hiders = players - 1;
  const { probe } = buildManduckProbe(map, withWalkGeometry(map, boxes), wet);
  const {candidates,free} = standingScene(map,boxes,eligible);
  const selected: Vec3[] = [],
    used = new Set<string>(),
    zones = new Set<string>();
  const outsideSpawn = (p: Vec3) =>
    !map.spawnPoints?.some((s) => Math.hypot(s[0] - p[0], s[1] - p[1], s[2] - p[2]) < 1.6);
  const approach = ([x, y, z]: Vec3, nx: number, nz: number) => {
    for (const [u, v] of [
      [nx, nz],
      [nz, -nx],
      [-nz, nx]
    ]) {
      if ([0.45, 0.95].every(d => {
        const a=x+u*d, b=z+v*d;
        return probe(a,b).layers.some(l => Math.abs(l.y-y) < .25 && free(a,l.y,b));
      }))
        return true;
    }
    return false;
  };
  for (const {objectId,sides} of candidates) {
    if (used.has(objectId)) continue;
    candidate: for (const {x,z,nx,nz,backed} of sides) {
      for (const layer of probe(x,z).layers) {
        if (layer.stair || layer.flight || !backed(layer.y)) continue;
        const p: Vec3 = [x,layer.y,z], zone = zoneAt(p);
        if (!zone || !outsideSpawn(p) || !free(x,layer.y,z) || selected.some(q => Math.hypot(x-q[0],p[1]-q[1],z-q[2]) < 2)
          || !approach(p,nx,nz)) continue;
        used.add(objectId);
        selected.push(p);
        zones.add(zone);
        break candidate;
      }
    }
  }
  return { players, hiders, spaces: selected.length, zones: zones.size, margin: selected.length - hiders };
}
