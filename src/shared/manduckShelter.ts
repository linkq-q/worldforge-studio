import { getMapObjectAabbs, getObjectWorldTransforms, transformBounds, type EditableMap, type MapAsset, type MapObjectAabb, type WorldTransform } from './map';
import { inspectModelSpace } from './modelBounds';
import { MANDUCK_STANDING } from './manduckGameplay';

type FloorBox = { x: number; z: number; dx: number; dz: number; ceiling?: number; canopy?: boolean };

/** Reserve the actual structure of a walk-through canopy on its own floor.
 * Low visual parts matter even when a compact collider only kept the roof.
 * A solid collision hull wins over a plausible-looking opening. */
export function shelterFloor(
  shell: FloorBox, yaw: number, foot: number, scale: number[], asset: MapAsset | undefined, discovering: boolean
): FloorBox[] | undefined {
  if (4 * shell.dx * shell.dz < 25 || Math.min(shell.dx, shell.dz) < 1.5 ||
      scale.some(n => !Number.isFinite(n) || n <= 0)) return;
  if (!asset) {
    // A dimension-only discovery proxy must not discard the workbench
    // request before the roof model exists. Never use this for final fitting.
    return discovering ? [{ ...shell, ceiling: Infinity, canopy: true }] : undefined;
  }
  const { parts } = inspectModelSpace(asset.modelJson);
  if (!parts.length) return;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const feet: FloorBox[] = [];
  let gap = Infinity;
  for (const {min, max} of [...parts, ...(asset.colliderPlan?.boxes ?? [])]) {
    const h = min[1] * scale[1];
    if (h > MANDUCK_STANDING.height + .3) {
      gap = Math.min(gap, h);
      continue;
    }
    const u = (min[0] + max[0]) * scale[0] / 2, v = (min[2] + max[2]) * scale[2] / 2;
    const w = (max[0] - min[0]) * scale[0] / 2, d = (max[2] - min[2]) * scale[2] / 2;
    const b = {x: shell.x + c*u + s*v, z: shell.z - s*u + c*v,
      dx: Math.abs(c)*w + Math.abs(s)*d, dz: Math.abs(s)*w + Math.abs(c)*d};
    if (feet.some(p => Math.abs(b.x-p.x) + b.dx <= p.dx && Math.abs(b.z-p.z) + b.dz <= p.dz)) continue;
    feet.push(b);
    if (feet.length > 96) return;
  }
  if (!Number.isFinite(gap)) return;
  // Require a standing-width through line. Sealed cases keep the old box.
  const blocked = (axis:'x'|'z') => feet.some(b => Math.abs(b[axis] - shell[axis]) <
    (axis === 'x' ? b.dx : b.dz) + MANDUCK_STANDING.radius + .15);
  if (blocked('x') && blocked('z')) return;
  return [{ ...shell, ceiling: foot + gap, canopy: true }, ...feet];
}

// Use the same geometry in furniture layout, table dressing, redraws and
// diagnostics. Only the envelope of an open building may be discounted.
export function shelterClearance(
  map: EditableMap, bounds: ReadonlyMap<string, MapObjectAabb>,
  assets: ReadonlyMap<string, MapAsset>, worlds?: ReadonlyMap<string, WorldTransform>
) {
  const roofs = new Map<string, FloorBox[]>();
  const partial = new Map<string,() => ReturnType<typeof transformBounds>[]>();
  for (const o of map.objects) {
    const a = o.assetId && assets.get(o.assetId);
    if (!a || o.parentId || o.foundation ||
        !(a.tags?.includes('carry-under') || a.libraryMetadata?.tags?.includes('carry-under'))) continue;
    worlds ??= getObjectWorldTransforms(map);
    const world = worlds.get(o.id), b = bounds.get(o.id);
    if (!world || !b || world.rotation[0] || world.rotation[2]) continue;
    const shell = { x:world.position[0], z:world.position[2], dx:(b.max[0]-b.min[0])/2, dz:(b.max[2]-b.min[2])/2 };
    const roof = shelterFloor(shell, world.rotation[1], world.position[1], world.scale, a, false);
    if (roof) roofs.set(o.id, roof);
    else partial.set(o.id,()=>{
      const visual=inspectModelSpace(a.modelJson).parts;
      const solid=getMapObjectAabbs({...map,objects:[o],assets:[a]});
      if (!visual.length || !solid.length || visual.length>2048) return [];
      return [...solid,...visual.map(p=>transformBounds(p,world))];
    });
  }
  const supports=new Map(map.objects.filter(o=>o.dressing && o.parentId).map(o=>[o.id,o.parentId!]));
  const pieces=new Map<string,ReturnType<typeof transformBounds>[]>();
  return (id: string, box: MapObjectAabb, gap = 0, support?: MapObjectAabb) => {
    const roof = roofs.get(id);
    // The two centre lines can both hit offset posts, even when a table
    // already fits under the canopy. Test only the new item's local volume.
    // Never use that result to certify a walking path or admit more furniture.
    const inspect=partial.get(id);
    if (inspect) {
      // During lint the saved parent is available instead of the proposed one.
      const base = support ?? bounds.get(supports.get(box.objectId) ?? '');
      if (!base) return false;
      const shell=bounds.get(id);
      if (!shell || box.max[1]>=shell.max[1] || [0,2].some(i=>box.min[i]<shell.min[i] || box.max[i]>shell.max[i] ||
          base.min[i]>=shell.max[i] || base.max[i]<=shell.min[i])) return false;
      const parts=pieces.get(id) ?? inspect();
      pieces.set(id,parts);
      return parts.length>0 && parts.every(p=>p.max.some((n,i)=>n+gap<=box.min[i] || box.max[i]+gap<=p.min[i]));
    }
    if (!roof || box.max[1] + gap >= roof[0].ceiling!) return false;
    return !roof.some(b => !b.canopy && box.max[0] + gap > b.x-b.dx && box.min[0] - gap < b.x+b.dx &&
      box.max[2] + gap > b.z-b.dz && box.min[2] - gap < b.z+b.dz);
  };
}

// A tall neighbour can overhang the edge of a canopy without touching it.
// Refine only an existing lint candidate. Check both visual parts and the
// real collision volumes, including fallback colliders on imported models.
export function separateCanopyParts(
  map: EditableMap, assets: ReadonlyMap<string, MapAsset>, leftId: string, rightId: string
) {
  const left = map.objects.find(o=>o.id===leftId), right = map.objects.find(o=>o.id===rightId);
  if (!left || !right || left.parentId || right.parentId || left.foundation || right.foundation) return false;
  const a = left.assetId && assets.get(left.assetId), b = right.assetId && assets.get(right.assetId);
  const open = (m: MapAsset) => m.tags?.includes('carry-under') || m.libraryMetadata?.tags?.includes('carry-under');
  if (!a || !b || (!open(a) && !open(b))) return false;
  const pair = { ...map, objects:[left,right], assets:[a,b] };
  const worlds = getObjectWorldTransforms(pair), boxes = getMapObjectAabbs(pair);
  const components = (id:string, model:MapAsset) => {
    const world = worlds.get(id);
    if (!world || world.rotation[0] || world.rotation[2]) return;
    const colliders = boxes.filter(box=>box.objectId===id);
    const { parts } = inspectModelSpace(model.modelJson);
    if (!colliders.length || !parts.length || parts.length>2048) return;
    return [...colliders, ...parts.map(p=>transformBounds(p,world))];
  };
  const l = components(leftId,a), r = components(rightId,b);
  if (!l || !r || l.length*r.length>250000) return false;
  return l.every(u => r.every(v => u.max.some((n,i)=> n+.02<v.min[i] || v.max[i]+.02<u.min[i])));
}
