import type { MapAsset } from '../shared/map';
import { assetPlacementSize, footprintClass } from '../shared/assetPlacementSize';
import { assetKit, assetSlots, assetSpatialRole } from '../shared/mapAssetMetadata';

// The same, explicit library tags feed the catalogue and the execution pass.
// Never infer purpose from a prop's material, prompt or the map's title.
export function manduckStock(assets:readonly MapAsset[], generated?:ReadonlyMap<string,readonly MapAsset[]>) {
  const groups=new Map<string,MapAsset[]>();
  const excluded=new Set<string>();
  for(const family of generated?.values()??[]) for(const a of family) if (a) excluded.add(a.id);
  for(const a of assets) {
    const meta=a.libraryMetadata;
    if(excluded.has(a.id) || meta?.enabled===false || meta?.analysisStatus==='pending' ||
      meta?.landmark || meta?.repeatable===false || a.light || assetKit(a) || assetSlots(a).length) continue;
    const tags=[...a.tags??[],...meta?.tags??[]];
    const uses=[...new Set(tags.filter(t=>/^use-[a-z][a-z0-9-]{0,28}$/.test(t)))];
    const role=assetSpatialRole(a);
    if(uses.length!==1 || !['host','screen','seat','prop','detail'].includes(role) ||
      tags.some(t=>t==='rare'||t==='landmark'||t==='role-anchor'||t==='role-structure')) continue;
    const {dimensions:[w,,d]}=assetPlacementSize(a);
    const size=footprintClass(w,d);
    if(size==='large') continue;
    const key=uses[0].slice(4)+'.'+size[0].toUpperCase()+role;
    const list=groups.get(key)??[];
    list.push(a);
    groups.set(key,list);
  }
  for(const [key,items] of groups) {
    if(items.length<3 || items.length>32) groups.delete(key);
    else items.sort((a,b)=>a.id.localeCompare(b.id));
  }
  return groups;
}

export function selectStock(groups:ReturnType<typeof manduckStock>, key:string, words?:string) {
  const list=groups.get(key);
  if(!list || words!==undefined && typeof words!=='string') return [];
  const terms=words?.trim().split(/[\s,，、]+/).filter(Boolean).slice(0,16);
  return list.filter(a=>!terms || terms.some(t=>a.name.includes(t))).map(a=>a.id);
}
