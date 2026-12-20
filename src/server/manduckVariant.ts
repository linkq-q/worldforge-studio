import type { MapAsset } from '../shared/map';
import { assetSpatialRole } from '../shared/mapAssetMetadata';
import { footprintClass } from '../shared/assetPlacementSize';
import type { Vec3 } from '../shared/protocol';

export function familyName(name:string) {
  return name.normalize('NFKC').toLowerCase().trim().replace(/[·\s_#-]*(?:变体|款式|variant)?[\s_#-]*\d+$/u,'').trim();
}

/** Explicit botanical tags outrank name fallback. Equipment made of wood
 * and vehicles carrying a crop must never inherit its planting pattern. */
export function plantingRow(name:string,tags:readonly string[]) {
  const base=familyName(name);
  if (/车|品架|支架|木架|桌|板凳|柜|架$|棚$|围栏|栅栏|灯$|工具|货垛|喷雾|水壶|装饰|路牌|标牌|[机箱筐桶袋篮]$/.test(base)) return false;
  return tags.some(t=>/^(?:planting|tree|fruit-tree|crop|sapling|orchard|作物|果树|树木)$/.test(t)) ||
    /(?:[子桃橘橙枣柿梨果杏松杉榆柳杨桦椰橡棕]树|白桦木|果木|树苗|树丛|菜畦|植株|麦田|茶畦|作物垄|菜苗|笋苗|卜苗|水稻|稻垄|[菜卜麦薯]垄|瓜藤|葡萄藤|豆蔓|瓜蔓|玉米行|种植行)$/.test(base);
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

/** Separation only for auto-furnishing. Authored runs and paired seats are intentional. */
export function furnishingGap(name:string, tags:readonly string[], role:string, detail:number, paired:boolean) {
  if (tags.includes('repeatable') || role==='seat' ||
    /围栏|篱笆|排栅|栏杆|垄|种植行|苗圃|林带|树丛|树林|稻田|果树|作物|护栏|栅栏|hedge|fence|orchard|crop/i.test(name)) return 0;
  if (tags.includes('rare') || /(?:汽车|拖拉机|雪地车|观星仪|星象仪|切割机|起重机|雕塑|雕像|vehicle|statue|sculpture)/i.test(name)) return 10;
  if (paired) return detail>=.35 ? 4 : 2.4;
  if (/摊|铺|工作台|货垛|工台|机器|仪器|货棚|货车|kiosk|stall|machine/i.test(name)) return 7.2;
  return detail>=.25 ? 5.4 : role==='screen' ? 3.6 : 3;
}

export function stallDisplayCount(index:number, hosts:number, detail:number) {
  if(detail>=.25) return index===0?1:0;
  return hosts<=2 || index%3===0 ? 2 : 0;
}
