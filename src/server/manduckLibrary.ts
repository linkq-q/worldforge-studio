import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MapAsset } from '../shared/map';
import { inspectModelSpace, type ModelColliderBox } from '../shared/modelBounds';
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
  const approved=readFileSync(new URL('../../assets/manduck/curated12.json.gz', import.meta.url));
  const curated:MapAsset[]=JSON.parse(gunzipSync(approved).toString('utf8')).assets;
  // Saved maps use full IDs. The planner keeps the short codes for the reviewed editions.
  const previous=readFileSync(new URL('../../assets/manduck/everyday-v1.json.gz', import.meta.url));
  for(const old of JSON.parse(gunzipSync(previous).toString('utf8')).assets as MapAsset[])legacy.set(old.id,old);
  const everyday=readFileSync(new URL('../../assets/manduck/everyday-v2.json.gz', import.meta.url));
  const additions:MapAsset[]=JSON.parse(gunzipSync(everyday).toString('utf8')).assets;
  assets.push(...stock,...buildingParts,...features,...curated,...additions);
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
// Reviewed, independently removable subtrees. Keys include the revision:
// a replacement mesh must declare its own groups before it can vary.
const fixtureContents = new Map<string,string[]>([
  ['asset-ff345fd1-83283509-md1',['bike_0','bike_2','bike_4']],
  ['asset-b8694637-0d14e14f-md1',['cobalt','ivory']],
  ['asset-398d82ec-396fa09a-md1',['stroller_0','stroller_1']],
  ['asset-0d2e0b26-e09904c4-md1',['ball_0','ball_1','ball_2']],
  ['asset-22c55796-bfee2f57-md1',['mount01_paddle','mount02_paddle','mount03_ball','mount04_rope']],
  ['asset-813fbfaf-fd34ead2-md1',['mount01_noodle','mount02_noodle','mount03_noodle','mount04_noodle','mount05_noodle']],
  ['asset-85d05175-33928d43-md1',['mount_bottle_0','mount_bottle_1','mount_bottle_2','mount_bottle_3']],
  ['asset-72ce11e0-3264eff8-md1',['bottle_0','bottle_1','bottle_2','bottle_3']],
]);
export const fixtureCount=(id:string)=>fixtureContents.get(id)?.length ?? 0;
let displaySets: { assets:Map<string,MapAsset>; sets:Map<string,SetIds> } | undefined;

// Thin a reviewed display by whole stock groups. Frame, anchor and reserved
// hiding space stay fixed. Stable derived IDs also work on a cold map reload.
type Fill = 'light'|'medium';
function editionId(id:string, fill:string) {
  const hex=createHash('sha256').update('shelf-fill-v1:'+id+':'+fill).digest('hex');
  return 'asset-'+hex.slice(0,8)+'-'+hex.slice(8,16)+'-md1';
}
function shelfEdition(base:MapAsset, fill:Fill) {
  const model=base.modelJson as {nodes:{id:string;parent?:string;mesh?:unknown}[]};
  const groups=model.nodes.filter(n=>/^stock_\d{3}$/.test(n.id));
  if (groups.length<4) return;
  const id=editionId(base.id,fill);
  const ordered=groups.map(n=>({n,key:editionId(id+n.id,fill)})).sort((a,b)=>a.key<b.key?-1:1);
  const removed=new Set(ordered.slice(Math.round(groups.length*(fill==='light'?.44:.73))).map(g=>g.n.id));
  return withoutGroups(base,id,removed);
}

function withoutGroups(base:MapAsset,id:string,removed:Set<string>) {
  const model=base.modelJson as {nodes:{id:string;parent?:string;mesh?:unknown}[]};
  // Some trays include another transform for each bottle. Walk down the
  // hierarchy even when children precede their parent in the source file.
  for (const parent of removed) {
    for (const n of model.nodes) if (n.parent===parent) removed.add(n.id);
  }
  const nodes=model.nodes.filter(n=>!removed.has(n.id));
  const live=new Set(nodes.map(n=>n.id));
  if (nodes.some(n=>n.parent&&!live.has(n.parent))) throw Error('manduck_display_parent');
  const plan=base.colliderPlan;
  const boxes=plan.boxes.filter(b=>!b.sourceNodeId || live.has(b.sourceNodeId));
  const sourceMeshCount=nodes.filter(n=>n.mesh).length;
  const groups=fixtureContents.get(base.id);
  if (groups && plan.fallbackUsed) {
    // A single envelope for the full fixture would still block vacated slots.
    // Measure the fixed shell and each remaining group in the new local frame.
    const parents=new Map(nodes.map(n=>[n.id,n.parent]));
    const bounds=new Map<string,ModelColliderBox>();
    for (const p of inspectModelSpace({...model,nodes}).parts) {
      let root=p.nodeId;
      while (root && !groups.includes(root)) root=parents.get(root);
      const key=root ?? 'frame';
      const box=bounds.get(key);
      if (!box) bounds.set(key,{min:p.min,max:p.max,sourceNodeId:root??p.nodeId});
      else for (let i=0;i<3;i++) {
        box.min[i]=Math.min(box.min[i],p.min[i]);
        box.max[i]=Math.max(box.max[i],p.max[i]);
      }
    }
    return {...base,id,modelJson:{...model,nodes},colliderPlan:{...plan,boxes:[...bounds.values()],
      fallbackUsed:false,sourceMeshCount,candidateCount:bounds.size}};
  }
  const candidateCount=plan.candidateCount-(plan.boxes.length-boxes.length);
  return {...base,id,modelJson:{...model,nodes},colliderPlan:{...plan,boxes,sourceMeshCount,candidateCount}};
}

export function displayWithFill(asset:MapAsset,fill:Fill):MapAsset {
  return bundledSceneAsset(editionId(asset.id,fill)) ?? asset;
}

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
    const frame=catalog().get(base)!;
    if (!frame.tags?.includes('carry-inside')) continue;
    for (const a of [frame,...ids.versions.map(id=>assets.get(id)!)]) {
      for (const fill of ['light','medium'] as const) {
        const edition=shelfEdition(a,fill);
        if (!edition) continue;
        if (assets.has(edition.id)||legacy.has(edition.id)||catalog().has(edition.id)) throw Error('manduck_display_collision');
        assets.set(edition.id,edition);
      }
    }
  }
  for (const [base,groups] of fixtureContents) {
    const frame=catalog().get(base);
    if (!frame) continue;
    const versions:string[]=[];
    // Keep one or more pieces. Shift the openings as well as changing the count.
    for (const count of new Set([1,groups.length-1])) {
      for (let i=0;i<groups.length;i++) {
        const removed=new Set(groups.filter((_,j)=>(j+groups.length-i)%groups.length<count));
        const id=editionId(base,'contents:'+Array.from(removed).join(','));
        const variant=withoutGroups(frame,id,removed);
        if (!variant.colliderPlan.boxes.length) continue;
        if (assets.has(id)||legacy.has(id)||catalog().has(id)) throw Error('manduck_display_collision');
        assets.set(id,variant);
        versions.push(id);
      }
    }
    if (versions.length) sets.set(base,{versions,loose:[]});
  }
  displaySets={assets,sets};
  return displaySets;
}

// Keep the planner's short list compact. Alternatives remain addressable by
// their immutable IDs for previews, saved maps and previous gallery exports.
export function bundledDisplaySet(id:string) {
  if (!fixtureCount(id) && !catalog().get(id)?.tags?.includes('stocked')) return;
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
