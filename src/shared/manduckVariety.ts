import type { MapAsset } from './map';
import { assetKit, assetSlots, assetSpatialRole } from './mapAssetMetadata';

/** A kit divider is cover, but it cannot satisfy a furnishing quota. Keep
 * ordinary screens, standalone buildings and furniture in the count. */
export function isBuildingModule(asset: MapAsset) {
  return assetSlots(asset).length>0 || (!!assetKit(asset) && !!asset.libraryId &&
    (assetSpatialRole(asset)==='screen' || /隔断|隔墙|屏风|partition|divider/i.test(asset.name)));
}

/** Reference bands, never a request to change the creator's spending limit. */
export function varietyBudget(mode: 'indoor'|'outdoor', area: number, reusable: number, novel: number) {
  const [min,max] = mode==='indoor' ? (area<900 ? [35,55] : [75,110]) :
    (area<2700 ? [55,85] : [80,110]);
  const available = reusable + novel;
  return {min,max,available,shortfall:Math.max(0,min-available)};
}

type Placed = { assetId?:string|null; designGroupId?:string };
export function sharedUses(zone:string, placed:readonly Placed[], assetId:string) {
  return placed.reduce((score,p)=>p.assetId!==assetId ? score : score+(p.designGroupId===zone?1:3),0);
}

interface Member { id:string; name:string; zone?:string }
export function varietyStats(items: Member[]) {
  const used = new Map<string,number>();
  const families = new Map<string, Set<string|undefined>>();
  const local = new Map<string,Set<string>>();
  for(const {id,name,zone} of items){
    used.set(id,(used.get(id)??0)+1);
    // Estimate only. IDs remain the source of truth for instance counts.
    const key=name.trim().toLowerCase().replace(/[\s_#-]*[0-9０-９]+$/u,'').trim() || id;
    if(!families.has(key)) families.set(key,new Set());
    families.get(key)!.add(zone);
    if(zone){
      if(!local.has(zone)) local.set(zone,new Set());
      local.get(zone)!.add(key);
    }
  }
  const zones=[...local].map(([id,keys])=>({id,families:keys.size,
    exclusive:[...keys].filter(key=>families.get(key)!.size===1).length}));
  const counts=[...used.values()].sort((a,b)=>b-a);
  const topShare=counts.slice(0,5).reduce((a,b)=>a+b,0)/Math.max(1,items.length);
  return {kinds:used.size,families:families.size,instances:items.length,topShare,
    exclusive:zones.reduce((n,z)=>n+z.exclusive,0),zones};
}

/** A bulky repeated silhouette may span neighbouring pockets. Keep a sparse
 * inventory usable, and never ration authored rows of construction pieces. */
export function sharedLimit(zone:string, placed:readonly Placed[], id:string, alternatives:number) {
  if(alternatives<3) return;
  const others=new Set(placed.filter(p=>p.assetId===id && p.designGroupId && p.designGroupId!==zone)
    .map(p=>p.designGroupId));
  if(others.size>=2) return 0;
  if(others.size===1) return 2;
}
