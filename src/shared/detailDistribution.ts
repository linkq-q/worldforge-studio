import type { EditableMap, MapAsset, MapObject, WorldTransform } from './map';
import { MANDUCK_STANDING } from './manduckGameplay';
import type { Aabb } from './modelBounds';
import type { Vec3 } from './protocol';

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
  const shapes = new Map<string, string>();
  const known = new Map<string, string>();
  // Clones and simple recolours may have different ids. Treat identical
  // arrangements of parts at centimetre precision as one silhouette.
  function shape(id: string) {
    const cached = shapes.get(id);
    if (cached) return cached;
    const asset = assets.get(id);
    if (!asset) return id;
    const parts = geometry(asset).parts;
    // A lone box may just be a proxy for any design of the same size.
    if (parts.length < 2) return asset.libraryId || id;
    const signature = parts.map(p =>
      [...p.min, ...p.max].map(x => Math.round(x * 100)).join(',')
    ).sort().join('|');
    const key = known.get(signature) ?? id;
    known.set(signature, key);
    shapes.set(id, key);
    return key;
  }
  function remember(o: MapObject, position: Vec3) {
    if (o.assetId && o.parentId) entries.set(o.id, { parent:o.parentId, shape:shape(o.assetId), position });
  }
  for (const o of map.objects) {
    if (!o.visible || !o.parentId) continue;
    const p = worlds.get(o.id);
    if (p) remember(o, p.position);
  }

  // Rank permitted choices with the nearest visible repeats first in cost.
  // Equal costs retain the seeded random order. Blank patches are useful too.
  function cost(host: string, id: string, omit?: string) {
    const kind = shape(id);
    const p = worlds.get(host)?.position;
    if (!p) return Infinity;
    let score = 0;
    for (const [key,e] of entries) {
      if (key === omit || e.shape !== kind) continue;
      if (e.parent === host) score += 100;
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
    const kind = shape(id);
    let copies = 0, mixed = false;
    for (const [key,e] of entries) {
      if (key === omit) continue;
      if (e.shape !== kind) {
        if (e.parent === host) mixed = true;
        continue;
      }
      const dy = Math.abs(e.position[1]-y), d = Math.hypot(e.position[0]-x, e.position[2]-z);
      if (e.parent === host) {
        if (++copies > 1 || (dy < .35 && d < .52)) return false;
      } else if (dy < MANDUCK_STANDING.height && d < separation) return false;
    }
    return !copies || mixed;
  }
  function canLeave(o: MapObject) {
    let first: string | undefined, count = 0;
    for (const [key,e] of entries) {
      if (key === o.id || e.parent !== o.parentId) continue;
      if (first && first !== e.shape) return true;
      first = e.shape;
      count++;
    }
    return count < 2;
  }
  return { remember, cost, allows, shape, canLeave };
}
