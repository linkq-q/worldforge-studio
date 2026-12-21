import type { EditableMap, MapAsset, MapObject, WorldTransform } from './map';
import { MANDUCK_STANDING } from './manduckGameplay';
import type { Aabb } from './modelBounds';
import type { Vec3 } from './protocol';

// Compare front, side and top silhouettes in a scale-free frame. Small trim,
// a new paint job or a different split into boxes should not buy another slot.
// A single box often stands in for an unavailable model. Use only its ID.
function silhouettes(parts: readonly Aabb[]) {
  if (parts.length < 2) return;
  const count = 20;
  const min = [0, 1, 2].map(i => Math.min(...parts.map(p => p.min[i])));
  const size = min.map((start,i) => Math.max(...parts.map(p => p.max[i])) - start);
  if (!size.every(v => v > 0 && Number.isFinite(v))) return;
  const masks = [0, 1, 2].map(() => new Uint8Array(count * count));
  const grid = (v: Vec3) => v.map((x,i) => Math.round((x - min[i]) / size[i] * count));
  for (const part of parts) {
    const lo = grid(part.min), hi = grid(part.max);
    for (let a = 0; a < 3; a++) {
      const b = (a+1) % 3;
      for (let y = lo[b]; y < hi[b]; y++)
        masks[a].fill(1, y*count + lo[a], y*count + hi[a]);
    }
  }
  return { size, masks };
}

function overlaps(a: Uint8Array, b: Uint8Array) {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i] & b[i];
    either += a[i] | b[i];
  }
  return either ? both/either : 0;
}

// Count the visible arrangement, including neighbours just across zone
// boundaries and earlier requests for another surface of the same object.
const separation = 6 * MANDUCK_STANDING.radius; // three body widths
const vicinity = 2 * separation;
type Entry = { parent: string; shape: string; position: Vec3 };

export function detailDistribution(
  map: EditableMap, worlds: ReadonlyMap<string, WorldTransform>, assets: ReadonlyMap<string, MapAsset>,
  geometry: (asset: MapAsset) => { parts: readonly Aabb[] }
) {
  const entries = new Map<string, Entry>();
  const shapes = new Map<string, ReturnType<typeof silhouettes>>();
  const comparisons = new Map<string, boolean>();
  function shape(id: string) {
    if (!shapes.has(id)) {
      const asset = assets.get(id);
      shapes.set(id, asset && silhouettes(geometry(asset).parts));
    }
    return shapes.get(id);
  }
  // Artist variants can share a named attachment even when the brim,
  // spacing or trim changes. This is a hint, never sufficient on its own.
  function mount(id: string) {
    const model = assets.get(id)?.modelJson as { nodes?: {id?:string; mesh?:unknown}[] } | undefined;
    return model?.nodes?.find(n=>!n.mesh && /^mount\d+_\w+/.test(n.id ?? ''))?.id;
  }
  function same(a: string, b: string) {
    if (a === b) return true;
    const key = a < b ? a+'\0'+b : b+'\0'+a;
    const known = comparisons.get(key);
    if (known !== undefined) return known;
    const p = shape(a), q = shape(b);
    let similar = false;
    if (p && q) {
      const ratios = p.size.map((v,i) => v/q.size[i]);
      const aspect = Math.max(...ratios) / Math.min(...ratios);
      const match = Math.min(...p.masks.map((mask,i) => overlaps(mask, q.masks[i])));
      similar = match >= .97 || (aspect <= 1.25 && match >= .92) ||
        (aspect <= 1.5 && match >= .81 && !!mount(a) && mount(a) === mount(b));
    }
    comparisons.set(key, similar);
    return similar;
  }
  function remember(o: MapObject, position: Vec3) {
    if (o.assetId && o.parentId) entries.set(o.id, { parent:o.parentId, shape:o.assetId, position });
  }
  for (const o of map.objects) {
    if (!o.visible || !o.parentId) continue;
    const p = worlds.get(o.id);
    if (p) remember(o, p.position);
  }

  // Rank permitted choices with the nearest visible repeats first in cost.
  // Equal costs retain the seeded random order. Blank patches are useful too.
  function cost(host: string, id: string, omit?: string) {
    const p = worlds.get(host)?.position;
    if (!p) return Infinity;
    let score = 0;
    for (const [key,e] of entries) {
      if (key === omit || !same(id, e.shape)) continue;
      if (e.parent === host) return Infinity;
      const d = Math.hypot(p[0]-e.position[0], p[2]-e.position[2]);
      if (d < vicinity && Math.abs(p[1] - (worlds.get(e.parent)?.position[1] ?? e.position[1])) < MANDUCK_STANDING.height)
        score += 10 * (1 - d/vicinity);
      if (mapZone.get(host) === mapZone.get(e.parent)) score += .25;
      score += .05;
    }
    return score;
  }
  const mapZone = new Map(map.objects.map(o => [o.id, o.designGroupId]));
  function allows(host: string, id: string, x: number, y: number, z: number, omit?: string) {
    for (const [key,e] of entries) {
      if (key === omit || !same(id, e.shape)) continue;
      if (e.parent === host) return false;
      if (Math.abs(e.position[1]-y) < MANDUCK_STANDING.height &&
          Math.hypot(e.position[0]-x, e.position[2]-z) < separation) return false;
    }
    return true;
  }
  function canLeave(o: MapObject) {
    let first: string | undefined, count = 0;
    for (const [key,e] of entries) {
      if (key === o.id || e.parent !== o.parentId) continue;
      if (first && !same(first, e.shape)) return true;
      first = e.shape;
      count++;
    }
    return count < 2;
  }
  return { remember, cost, allows, same, canLeave };
}
