import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MapAsset } from '../shared/map';
import { MANDUCK_SCENE_LIBRARY } from '../shared/manduckLibrary';

let cached: Map<string, MapAsset> | undefined;
const legacy = new Map<string, MapAsset>();
let stockRevision: Record<string,MapAsset> | undefined;
function stockedDisplays() {
  if (stockRevision) return stockRevision;
  const bytes=readFileSync(new URL('../../assets/manduck/displays-v2.json.gz', import.meta.url));
  stockRevision=JSON.parse(gunzipSync(bytes).toString('utf8')) as Record<string,MapAsset>;
  return stockRevision;
}
function catalog() {
  if (cached) return cached;
  const compressed = readFileSync(new URL('../../assets/manduck/scene-v1.json.gz', import.meta.url));
  const { assets }: { assets: MapAsset[] } = JSON.parse(gunzipSync(compressed).toString('utf8'));
  const displays = readFileSync(new URL('../../assets/manduck/displays-v1.json.gz', import.meta.url));
  const stock: MapAsset[] = JSON.parse(gunzipSync(displays).toString('utf8')).assets;
  if (!stock.length || !assets.length || !stock.every(a => a.tags?.includes('stocked')))
    throw new Error('manduck_library_empty');
  const buildings=readFileSync(new URL('../../assets/manduck/buildings-v1.json.gz', import.meta.url));
  const buildingParts:MapAsset[]=JSON.parse(gunzipSync(buildings).toString('utf8')).assets;
  const subjects=readFileSync(new URL('../../assets/manduck/subjects-v1.json.gz', import.meta.url));
  const features:MapAsset[]=JSON.parse(gunzipSync(subjects).toString('utf8')).assets;
  assets.push(...stock,...buildingParts,...features);
  if (new Set(assets.map(a => a.id.slice(6, 14))).size !== assets.length || assets.some((a) => a.libraryId !== MANDUCK_SCENE_LIBRARY || !a.modelJson))
    throw new Error('manduck_library_invalid');
  // Workshop stair + railing modules in coordinated finishes. Replaced parts stay
  // addressable by their original IDs, outside the new-generation catalogue.
  const modules = readFileSync(new URL('../../assets/manduck/gallery-v2.json.gz', import.meta.url));
  const revised: Record<string, MapAsset> = JSON.parse(gunzipSync(modules).toString('utf8'));
  const flights = readFileSync(new URL('../../assets/manduck/gallery-v3.json.gz', import.meta.url));
  const landings: Record<string, MapAsset> = JSON.parse(gunzipSync(flights).toString('utf8'));
  const returns = readFileSync(new URL('../../assets/manduck/gallery-v4.json.gz', import.meta.url));
  const handrails: Record<string, MapAsset> = JSON.parse(gunzipSync(returns).toString('utf8'));
  const revisions=[revised,landings,handrails,stockedDisplays()];
  const entries = assets.map(original => {
    let a=original;
    for (const update of revisions) {
      if (!update[a.id]) continue;
      legacy.set(a.id,a);
      a=update[a.id];
    }
    return [a.id,a] as const;
  });
  if (new Set(entries.map(([id])=>id.slice(6,14))).size!==entries.length)
    throw Error('manduck_library_short_id_collision');
  cached = new Map(entries);
  return cached;
}


type SetIds = {versions:string[]; loose:string[]};
let displaySets: { assets:Map<string,MapAsset>; sets:Map<string,SetIds> } | undefined;

function arrangements() {
  if (displaySets) return displaySets;
  const bytes = readFileSync(new URL('../../assets/manduck/display-sets-v1.json.gz', import.meta.url));
  const data: {assets:MapAsset[]; sets:Record<string,SetIds>} = JSON.parse(gunzipSync(bytes).toString('utf8'));
  // Retain every original variation by ID. Only the current frames and
  // variations take part in new layouts. Loose items are version-independent.
  const changes=stockedDisplays();
  const upgrade=(id:string)=>changes[id]?.id ?? id;
  const original=data.assets.slice();
  for (const asset of original) if (changes[asset.id]) data.assets.push(changes[asset.id]);
  const assets = new Map(data.assets.map(a=>[a.id,a]));
  const sets = new Map(Object.entries(data.sets).map(([base,{versions,loose}])=>
    [upgrade(base),{versions:versions.map(upgrade),loose}] as const));
  if (assets.size!==data.assets.length || data.assets.some(a=>a.libraryId!==MANDUCK_SCENE_LIBRARY || !a.modelJson ||
    catalog().has(a.id) || legacy.has(a.id))) throw Error('manduck_display_collision');
  for (const [base,ids] of sets) {
    if (!catalog().get(base)?.tags?.includes('stocked') || !ids.versions.length ||
      ids.versions.some(id=>!assets.get(id)?.tags?.includes('stocked')) ||
      ids.loose.some(id=>!assets.has(id))) throw Error('manduck_display_incomplete');
  }
  displaySets={assets,sets};
  return displaySets;
}

// Keep the planner's short list compact. Alternatives remain addressable by
// their immutable IDs for previews, saved maps and previous gallery exports.
export function bundledDisplaySet(id:string) {
  if (!catalog().get(id)?.tags?.includes('stocked')) return;
  const {sets,assets}=arrangements();
  const set=sets.get(id);
  if (!set) return;
  const get=(key:string)=>structuredClone(assets.get(key)!);
  return {versions:set.versions.map(get),loose:set.loose.map(get)};
}

export function bundledSceneAsset(id: string): MapAsset | undefined {
  if (!/^asset-[a-f0-9]{8}-[a-f0-9]{8}-md1$/.test(id)) return;
  const entry = catalog().get(id) ?? legacy.get(id) ?? arrangements().assets.get(id);
  return entry && structuredClone(entry);
}

export function manduckSceneLibrary(): MapAsset[] {
  return structuredClone([...catalog().values()]);
}
