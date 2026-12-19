import type { MapAsset } from '../shared/map';
import { assetSpatialRole } from '../shared/mapAssetMetadata';
import { footprintClass } from '../shared/assetPlacementSize';
import type { Vec3 } from '../shared/protocol';

export function familyName(name:string) {
  return name.normalize('NFKC').toLowerCase().trim().replace(/[·\s_#-]*(?:变体|款式|variant)?[\s_#-]*\d+$/u,'').trim();
}

/** Only apply to a repeat chosen by furnish. Keep position, orientation,
 * occupied footprint, height envelope and all designated landmarks. */
export function safeSibling(a:MapAsset,b:MapAsset,before:Vec3,after:Vec3) {
  if(!a.libraryId || a.libraryId!==b.libraryId || a.id===b.id || !b.modelJson) return false;
  const family=familyName(a.name);
  if(!family || family!==familyName(b.name) || a.name===b.name) return false;
  const role=assetSpatialRole(a);
  if(!['seat','host','screen','prop'].includes(role) || assetSpatialRole(b)!==role) return false;
  for(const item of [a,b]){
    const meta=item.libraryMetadata;
    if(meta?.enabled===false || meta?.analysisStatus!=='ready' || meta.landmark || meta.rotation==='fixed' ||
      meta.repeatable===false || item.light || /门|台阶|楼梯|桥|灯|路面|坡道|墙段|立柱|地板|护栏/.test(item.name) ||
      [...item.tags??[],...meta.tags??[]].some(t=>['rare','landmark','role-structure'].includes(t))) return false;
  }
  return footprintClass(before[0],before[2])===footprintClass(after[0],after[2]) &&
    after.every((v,i)=>v>0 && v<=before[i]+.0001 && v>=before[i]*.85);
}

export function stallDisplayCount(index:number, hosts:number, detail:number) {
  if(detail>=.25) return index===0?1:0;
  return hosts<=2 || index%3===0 ? 2 : 0;
}
